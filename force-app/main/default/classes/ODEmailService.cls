/**
 * Emails generated documents. Each message is one Messaging.SingleEmailMessage with the File
 * attached by setEntityAttachments; all messages in a call go out in one sendEmail invocation.
 * Respects org email deliverability and the single-email limits, and returns a readable message
 * instead of throwing when they block the email. Successful sends are logged on the generation
 * (Emailed_To__c, Emailed_At__c).
 */
public with sharing class ODEmailService {
  public static final Integer MAX_TO = 100;
  public static final Integer MAX_CC = 25;
  private static final Pattern ADDRESS = Pattern.compile(
    '^[A-Za-z0-9.!#$%&\'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$'
  );
  private static final Set<String> PERSON_TYPES = new Set<String>{
    'Contact',
    'Lead',
    'User'
  };
  @TestVisible
  private static String deliverabilityOverride;

  /** One email: the File, recipients and content. */
  public class Message {
    public Id contentVersionId;
    public List<String> toAddresses;
    public List<String> ccAddresses;
    public String subject;
    public String htmlBody;
    public Id whatId;
    /** Document_Generation__c to log the email on; optional. */
    public Id generationId;
  }

  /** Outcome of one message. */
  public class Result {
    @AuraEnabled
    public Boolean success = false;
    @AuraEnabled
    public String message;
    @AuraEnabled
    public List<String> recipients = new List<String>();
  }

  /**
   * Sends one File by email and logs it on the generation that produced the File (matched by
   * its ContentDocument). Never throws for delivery problems; check Result.success.
   */
  public static Result send(
    Id contentVersionId,
    List<String> toAddresses,
    List<String> ccAddresses,
    String subject,
    String htmlBody,
    Id whatId
  ) {
    Message m = new Message();
    m.contentVersionId = contentVersionId;
    m.toAddresses = toAddresses;
    m.ccAddresses = ccAddresses;
    m.subject = subject;
    m.htmlBody = htmlBody;
    m.whatId = whatId;
    m.generationId = generationForFile(contentVersionId);
    return sendAll(new List<Message>{ m })[0];
  }

  /** Sends many emails in one sendEmail invocation. Results are in the same order. */
  public static List<Result> sendAll(List<Message> messages) {
    List<Result> results = new List<Result>();
    if (messages == null || messages.isEmpty()) {
      return results;
    }
    Set<Id> cvIds = new Set<Id>();
    for (Message m : messages) {
      if (m != null && m.contentVersionId != null) {
        cvIds.add(m.contentVersionId);
      }
    }
    Map<Id, ContentVersion> files = new Map<Id, ContentVersion>();
    if (!cvIds.isEmpty()) {
      files = new Map<Id, ContentVersion>(
        [
          SELECT Id, ContentDocumentId, Title
          FROM ContentVersion
          WHERE Id IN :cvIds
          WITH USER_MODE
        ]
      );
    }

    List<Messaging.SingleEmailMessage> emails = new List<Messaging.SingleEmailMessage>();
    List<Integer> emailIndex = new List<Integer>();
    Integer recipientCount = 0;
    for (Integer i = 0; i < messages.size(); i++) {
      Message m = messages[i];
      Result r = new Result();
      results.add(r);
      String problem = validate(m, files, r);
      if (problem != null) {
        r.message = problem;
        continue;
      }
      emails.add(build(m));
      emailIndex.add(i);
      recipientCount += r.recipients.size();
    }
    if (emails.isEmpty()) {
      return results;
    }

    String blocked = checkCapacity(recipientCount);
    if (blocked != null) {
      for (Integer i : emailIndex) {
        results[i].message = blocked;
      }
      return results;
    }

    List<Messaging.SendEmailResult> sent;
    try {
      sent = Messaging.sendEmail(emails, false);
    } catch (Exception e) {
      String msg = readable(e);
      for (Integer i : emailIndex) {
        results[i].message = msg;
      }
      return results;
    }

    List<Document_Generation__c> logs = new List<Document_Generation__c>();
    Datetime now = Datetime.now();
    for (Integer k = 0; k < sent.size(); k++) {
      Integer i = emailIndex[k];
      Result r = results[i];
      if (sent[k].isSuccess()) {
        r.success = true;
        r.message = 'Emailed to ' + String.join(r.recipients, ', ') + '.';
        if (messages[i].generationId != null) {
          logs.add(
            new Document_Generation__c(
              Id = messages[i].generationId,
              Emailed_To__c = String.join(r.recipients, ', ').left(255),
              Emailed_At__c = now
            )
          );
        }
      } else {
        List<Messaging.SendEmailError> errs = sent[k].getErrors();
        r.message =
          'The email was not sent: ' +
          (errs.isEmpty() ? 'unknown error' : errs[0].getMessage());
      }
    }
    if (!logs.isEmpty()) {
      // The email has gone; a failed log update must not turn it into an error.
      Database.update(logs, false, AccessLevel.USER_MODE);
    }
    return results;
  }

  /** True when the org can send email (Setup > Deliverability allows it). */
  public static Boolean deliverabilityEnabled() {
    return checkCapacity(1) == null;
  }

  // ------------------------------------------------------------------ helpers

  private static String validate(
    Message m,
    Map<Id, ContentVersion> files,
    Result r
  ) {
    if (m == null || m.contentVersionId == null) {
      return 'There is no file to email.';
    }
    if (!files.containsKey(m.contentVersionId)) {
      return 'The file was not found, or you don\'t have access to it.';
    }
    List<String> to = clean(m.toAddresses);
    List<String> cc = clean(m.ccAddresses);
    if (to.isEmpty()) {
      return 'Add at least one recipient.';
    }
    if (to.size() > MAX_TO) {
      return 'An email can have at most ' + MAX_TO + ' recipients.';
    }
    if (cc.size() > MAX_CC) {
      return 'An email can have at most ' + MAX_CC + ' CC recipients.';
    }
    for (String a : to) {
      if (!ADDRESS.matcher(a).matches()) {
        return '"' + a + '" is not a valid email address.';
      }
    }
    for (String a : cc) {
      if (!ADDRESS.matcher(a).matches()) {
        return '"' + a + '" is not a valid email address.';
      }
    }
    m.toAddresses = to;
    m.ccAddresses = cc;
    r.recipients.addAll(to);
    r.recipients.addAll(cc);
    if (String.isBlank(m.subject)) {
      m.subject = files.get(m.contentVersionId).Title;
    }
    return null;
  }

  private static Messaging.SingleEmailMessage build(Message m) {
    Messaging.SingleEmailMessage e = new Messaging.SingleEmailMessage();
    e.setToAddresses(m.toAddresses);
    if (!m.ccAddresses.isEmpty()) {
      e.setCcAddresses(m.ccAddresses);
    }
    e.setSubject(m.subject.replaceAll('[\\r\\n]+', ' ').trim().left(255));
    e.setHtmlBody(htmlBody(m.htmlBody));
    e.setEntityAttachments(new List<Id>{ m.contentVersionId });
    e.setSaveAsActivity(false);
    e.setUseSignature(false);
    // whatId can't be a person (Contact, Lead, User); those are recipients, not the subject.
    if (
      m.whatId != null &&
      !PERSON_TYPES.contains(String.valueOf(m.whatId.getSObjectType()))
    ) {
      e.setWhatId(m.whatId);
    }
    return e;
  }

  /** Sanitised HTML; plain text keeps its line breaks. */
  @TestVisible
  private static String htmlBody(String body) {
    if (String.isBlank(body)) {
      return '<p>Please find the document attached.</p>';
    }
    String b = body;
    if (!b.contains('<')) {
      b = b.replace('\r\n', '\n').replace('\n', '<br>');
    }
    return ODMergeEngine.sanitizeHtml(b);
  }

  private static List<String> clean(List<String> addresses) {
    List<String> out = new List<String>();
    Set<String> seen = new Set<String>();
    if (addresses == null) {
      return out;
    }
    for (String raw : addresses) {
      if (String.isBlank(raw)) {
        continue;
      }
      for (String part : raw.split('[,;]')) {
        String a = part.trim();
        if (String.isNotBlank(a) && seen.add(a.toLowerCase())) {
          out.add(a);
        }
      }
    }
    return out;
  }

  /** Null when `recipients` more single emails can go out now; otherwise why not. */
  private static String checkCapacity(Integer recipients) {
    if (deliverabilityOverride != null) {
      return deliverabilityOverride;
    }
    if (Limits.getEmailInvocations() >= Limits.getLimitEmailInvocations()) {
      return 'This transaction has already sent the most emails Salesforce allows (' +
        Limits.getLimitEmailInvocations() +
        '). Send the rest separately.';
    }
    try {
      Messaging.reserveSingleEmailCapacity(Math.max(1, recipients));
    } catch (Exception e) {
      return readable(e);
    }
    return null;
  }

  @TestVisible
  private static String readable(Exception e) {
    String msg = e.getMessage() == null ? '' : e.getMessage();
    String lower = msg.toLowerCase();
    if (
      e instanceof NoAccessException ||
      lower.contains('not permitted to send email') ||
      lower.contains('no_mass_mail_permission') ||
      lower.contains('deliverability')
    ) {
      return 'Email is switched off for this org. An admin can turn it on in Setup, under Deliverability (Access level: All email).';
    }
    if (lower.contains('limit') || lower.contains('exceeded')) {
      return 'The org has reached its daily limit for single emails. Try again tomorrow, or ask an admin.';
    }
    return 'The email was not sent: ' + msg;
  }

  private static Id generationForFile(Id contentVersionId) {
    if (contentVersionId == null) {
      return null;
    }
    List<ContentVersion> cvs = [
      SELECT ContentDocumentId
      FROM ContentVersion
      WHERE Id = :contentVersionId
      WITH USER_MODE
      LIMIT 1
    ];
    if (cvs.isEmpty()) {
      return null;
    }
    String docId = String.valueOf(cvs[0].ContentDocumentId);
    List<Document_Generation__c> gens = [
      SELECT Id
      FROM Document_Generation__c
      WHERE Output_File_Id__c = :docId
      WITH USER_MODE
      ORDER BY CreatedDate DESC
      LIMIT 1
    ];
    return gens.isEmpty() ? null : gens[0].Id;
  }
}
