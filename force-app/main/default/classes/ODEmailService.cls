/**
 * Emails generated documents. Each message is one Messaging.SingleEmailMessage with the File
 * attached by setEntityAttachments; all messages in a call go out in one sendEmail invocation.
 * Respects org email deliverability and the single-email limits, and returns a readable message
 * instead of throwing when they block the email. Successful sends are logged on the generation
 * (Emailed_To__c, Emailed_At__c).
 *
 * Emails come from a verified Org-Wide Email Address when the template or Document Settings name
 * one, and fall back to the running user with a message when it can't be used. Document Settings
 * can limit recipients to allowed domains, stop automation from sending, and log each email as an
 * activity on the record.
 */
public with sharing class ODEmailService {
  public static final Integer MAX_TO = 100;
  public static final Integer MAX_CC = 25;
  public static final Integer MAX_BCC = 25;
  public static final String AUTOMATION_OFF = 'Not sent: email from automation (Flow, REST, batch and Agentforce) is switched off in the Open Documents settings.';
  private static final Pattern ADDRESS = Pattern.compile(
    '^[A-Za-z0-9.!#$%&\'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$'
  );
  private static final Pattern DOMAIN_NAME = Pattern.compile(
    '^\\.?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$'
  );
  private static final Set<String> PERSON_TYPES = new Set<String>{
    'Contact',
    'Lead',
    'User'
  };
  private static final Integer DOMAINS_SHOWN = 10;
  @TestVisible
  private static String deliverabilityOverride;
  /** Org-wide addresses to use instead of querying OrgWideEmailAddress (tests can't insert them). */
  @TestVisible
  private static List<OrgWideEmailAddress> orgWideOverride;
  /** Sends the built emails; tests replace it to see what would go out. */
  @TestVisible
  private static Sender sender = new PlatformSender();
  /** Object names that can own activities (Task.WhatId targets), loaded once when needed. */
  private static Set<String> activityTypes;

  /** One email: the File, recipients and content. */
  public class Message {
    public Id contentVersionId;
    public List<String> toAddresses;
    public List<String> ccAddresses;
    public List<String> bccAddresses;
    public String subject;
    public String htmlBody;
    public Id whatId;
    /** Document_Generation__c to log the email on; optional. */
    public Id generationId;
    /**
     * Optional From address, an Org-Wide Email Address. Blank uses the Email From Address of the
     * generation's template, then the Document Settings default; blank there too sends as the user.
     */
    public String fromAddress;
    /** True when Flow, REST, batch or Agentforce sends it, so Email_From_Automation__c applies. */
    public Boolean fromAutomation = false;
    /**
     * Email-only output: htmlBody is a whole merged HTML document (template body and CSS), sent
     * as it is with no attachment; contentVersionId may then be null. Other bodies are sanitised.
     */
    public Boolean bodyIsDocument = false;
  }

  /** Outcome of one message. */
  public class Result {
    @AuraEnabled
    public Boolean success = false;
    @AuraEnabled
    public String message;
    /** To and CC addresses. BCC addresses are left out so logs and outputs don't reveal them. */
    @AuraEnabled
    public List<String> recipients = new List<String>();
    /** How many BCC addresses the email went to. */
    @AuraEnabled
    public Integer bccCount = 0;
  }

  /** Sends built emails. The platform sender calls Messaging.sendEmail. */
  public interface Sender {
    List<Outcome> send(List<Messaging.SingleEmailMessage> emails);
  }

  /** What happened to one built email. */
  public class Outcome {
    public Boolean success = false;
    public String error;
    /** True when Salesforce refused the org-wide From address (unverified, or not allowed for the user). */
    public Boolean senderRefused = false;
  }

  /** The org-wide address behind one From address, or why it can't be used. */
  private class FromInfo {
    Id orgWideId;
    String address;
    String problem;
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
    Document_Settings__mdt settings = ODSettings.get();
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
    resolveFromAddresses(messages, settings);
    List<String> allowed = String.isBlank(settings.Email_Allowed_Domains__c)
      ? null
      : parseDomains(settings.Email_Allowed_Domains__c);
    Boolean automationAllowed = settings.Email_From_Automation__c != false;

    List<Integer> ready = new List<Integer>();
    for (Integer i = 0; i < messages.size(); i++) {
      Message m = messages[i];
      Result r = new Result();
      results.add(r);
      String problem = validate(m, files, r, automationAllowed, allowed);
      if (problem != null) {
        r.message = problem;
        continue;
      }
      ready.add(i);
    }
    deliver(messages, results, ready, settings.Email_Log_Activity__c == true);

    List<Document_Generation__c> logs = new List<Document_Generation__c>();
    Datetime now = Datetime.now();
    for (Integer i : ready) {
      Result r = results[i];
      if (r.success && messages[i].generationId != null) {
        logs.add(
          new Document_Generation__c(
            Id = messages[i].generationId,
            Emailed_To__c = String.join(r.recipients, ', ').left(255),
            Emailed_At__c = now
          )
        );
      }
    }
    if (!logs.isEmpty()) {
      // The email has gone; a failed log update must not turn it into an error.
      Database.update(logs, false, AccessLevel.USER_MODE);
    }
    return results;
  }

  /**
   * Sends a short test email, with no attachment, to the running user from `fromAddress`
   * (blank: the Document Settings default). Uses the same org-wide lookup and fallback as
   * sendAll; recipient domains and the automation switch don't apply to the user's own address.
   */
  public static Result sendTest(
    String fromAddress,
    String subject,
    String htmlBody
  ) {
    Message m = new Message();
    m.fromAddress = String.isNotBlank(fromAddress)
      ? fromAddress.trim()
      : ODSettings.get().Email_From_Address__c;
    m.toAddresses = new List<String>{ UserInfo.getUserEmail() };
    m.ccAddresses = new List<String>();
    m.bccAddresses = new List<String>();
    m.subject = String.isBlank(subject) ? 'Open Documents test email' : subject;
    m.htmlBody = htmlBody;
    Result r = new Result();
    r.recipients.addAll(m.toAddresses);
    deliver(
      new List<Message>{ m },
      new List<Result>{ r },
      new List<Integer>{ 0 },
      false
    );
    return r;
  }

  /** Who a generation's emails will come from, as the email composer shows it. */
  public class FromLine {
    /** The verified org-wide address the email will come from; null means the running user. */
    public String address;
    /** Set when an org-wide address is configured but can't be used, e.g. `"x" is not verified yet`. */
    public String problem;
  }

  /**
   * The From address for a generation's emails: its template's Email From Address, then the
   * Document Settings default, checked against OrgWideEmailAddress as sendAll checks it. An address
   * that isn't a verified org-wide address comes back as `problem`, since the email would go from
   * the user. Salesforce can still refuse a verified address for the user's profile at send time.
   */
  public static FromLine fromLineFor(Id generationId) {
    FromLine out = new FromLine();
    Message m = new Message();
    m.generationId = generationId;
    resolveFromAddresses(new List<Message>{ m }, ODSettings.get());
    if (String.isBlank(m.fromAddress)) {
      return out;
    }
    String key = m.fromAddress.trim().toLowerCase();
    FromInfo f = resolveOrgWide(new Set<String>{ key }).get(key);
    if (f.orgWideId != null) {
      out.address = f.address;
    } else {
      out.problem = '"' + f.address + '" ' + f.problem;
    }
    return out;
  }

  /** True when the text is one well-formed email address. */
  public static Boolean isAddress(String value) {
    return String.isNotBlank(value) && ADDRESS.matcher(value.trim()).matches();
  }

  /** True when the org can send email (Setup > Deliverability allows it). */
  public static Boolean deliverabilityEnabled() {
    return checkCapacity(1) == null;
  }

  /**
   * Normalises an allowed-domains setting to `example.com, .example.org` (lowercase, no blanks or
   * duplicates; commas, semicolons, spaces or new lines separate entries). Null when blank.
   * Throws ODException naming an entry that isn't a domain.
   */
  public static String normaliseDomains(String raw) {
    if (String.isBlank(raw)) {
      return null;
    }
    List<String> out = parseDomains(raw);
    for (String d : out) {
      if (!DOMAIN_NAME.matcher(d).matches()) {
        throw new ODException(
          '"' +
            d +
            '" is not a domain. Use domains such as example.com, or .example.com to allow its subdomains too.'
        );
      }
    }
    return out.isEmpty() ? null : String.join(out, ', ');
  }

  /**
   * True when the address's domain is on the list. `example.com` allows that domain only;
   * `.example.com` allows example.com and every subdomain. Case-insensitive.
   */
  public static Boolean domainAllowed(String address, List<String> allowed) {
    if (allowed == null) {
      return true;
    }
    String domain = address == null
      ? ''
      : address.substringAfterLast('@').trim().toLowerCase();
    if (String.isBlank(domain)) {
      return false;
    }
    for (String entry : allowed) {
      if (entry.startsWith('.')) {
        if (domain == entry.substring(1) || domain.endsWith(entry)) {
          return true;
        }
      } else if (domain == entry) {
        return true;
      }
    }
    return false;
  }

  // ------------------------------------------------------------------ helpers

  @TestVisible
  private static List<String> parseDomains(String raw) {
    List<String> out = new List<String>();
    Set<String> seen = new Set<String>();
    if (String.isBlank(raw)) {
      return out;
    }
    for (String part : raw.split('[,;\\s]+')) {
      String d = part.trim().toLowerCase().removeStart('@');
      if (String.isNotBlank(d) && seen.add(d)) {
        out.add(d);
      }
    }
    return out;
  }

  private static String validate(
    Message m,
    Map<Id, ContentVersion> files,
    Result r,
    Boolean automationAllowed,
    List<String> allowed
  ) {
    Boolean bodyOnly =
      m != null &&
      m.contentVersionId == null &&
      m.bodyIsDocument == true &&
      String.isNotBlank(m.htmlBody);
    if (m == null || (m.contentVersionId == null && !bodyOnly)) {
      return 'There is no file to email.';
    }
    if (m.fromAutomation == true && !automationAllowed) {
      return AUTOMATION_OFF;
    }
    if (!bodyOnly && !files.containsKey(m.contentVersionId)) {
      return 'The file was not found, or you don\'t have access to it.';
    }
    List<String> to = clean(m.toAddresses);
    List<String> cc = clean(m.ccAddresses);
    List<String> bcc = clean(m.bccAddresses);
    if (to.isEmpty()) {
      return 'Add at least one recipient.';
    }
    if (to.size() > MAX_TO) {
      return 'An email can have at most ' + MAX_TO + ' recipients.';
    }
    if (cc.size() > MAX_CC) {
      return 'An email can have at most ' + MAX_CC + ' CC recipients.';
    }
    if (bcc.size() > MAX_BCC) {
      return 'An email can have at most ' + MAX_BCC + ' BCC recipients.';
    }
    List<String> all = new List<String>(to);
    all.addAll(cc);
    all.addAll(bcc);
    for (String a : all) {
      if (!ADDRESS.matcher(a).matches()) {
        return '"' + a + '" is not a valid email address.';
      }
    }
    if (allowed != null) {
      List<String> refused = new List<String>();
      for (String a : all) {
        if (!domainAllowed(a, allowed)) {
          refused.add('"' + a + '"');
        }
      }
      if (!refused.isEmpty()) {
        return domainMessage(allowed, refused);
      }
    }
    m.toAddresses = to;
    m.ccAddresses = cc;
    m.bccAddresses = bcc;
    r.recipients.addAll(to);
    r.recipients.addAll(cc);
    r.bccCount = bcc.size();
    if (String.isBlank(m.subject)) {
      m.subject = bodyOnly
        ? 'Message from ' + UserInfo.getOrganizationName()
        : files.get(m.contentVersionId).Title;
    }
    return null;
  }

  private static String domainMessage(
    List<String> allowed,
    List<String> refused
  ) {
    List<String> shown = new List<String>();
    for (Integer i = 0; i < allowed.size() && i < DOMAINS_SHOWN; i++) {
      shown.add(allowed[i]);
    }
    String domains = String.join(shown, ', ');
    if (allowed.size() > DOMAINS_SHOWN) {
      domains += ' and ' + (allowed.size() - DOMAINS_SHOWN) + ' more';
    }
    return ('Not sent: email can only go to these domains: ' +
      domains +
      '. Refused: ' +
      String.join(refused, ', ') +
      '.')
      .left(2000);
  }

  /**
   * Fills a blank Message.fromAddress with the Email From Address of the generation's template
   * (not for packs), then the Document Settings default. One query for all messages.
   */
  private static void resolveFromAddresses(
    List<Message> messages,
    Document_Settings__mdt settings
  ) {
    Set<Id> genIds = new Set<Id>();
    for (Message m : messages) {
      if (
        m != null &&
        String.isBlank(m.fromAddress) &&
        m.generationId != null
      ) {
        genIds.add(m.generationId);
      }
    }
    Map<Id, String> byGeneration = new Map<Id, String>();
    if (!genIds.isEmpty()) {
      try {
        for (Document_Generation__c g : [
          SELECT
            Id,
            Pack__c,
            Template_Version__r.Template__r.Email_From_Address__c
          FROM Document_Generation__c
          WHERE Id IN :genIds
          WITH USER_MODE
        ]) {
          if (
            g.Pack__c == null &&
            g.Template_Version__r != null &&
            g.Template_Version__r.Template__r != null
          ) {
            byGeneration.put(
              g.Id,
              g.Template_Version__r.Template__r.Email_From_Address__c
            );
          }
        }
      } catch (Exception e) {
        // The user can't read the template's From address: the default applies.
        byGeneration.clear();
      }
    }
    for (Message m : messages) {
      if (m == null || String.isNotBlank(m.fromAddress)) {
        continue;
      }
      String own = m.generationId == null
        ? null
        : byGeneration.get(m.generationId);
      m.fromAddress = String.isNotBlank(own)
        ? own
        : settings.Email_From_Address__c;
    }
  }

  /** The verified org-wide address for each From address (lowercase key), or why it can't be used. */
  private static Map<String, FromInfo> resolveOrgWide(Set<String> addresses) {
    Map<String, FromInfo> out = new Map<String, FromInfo>();
    if (addresses.isEmpty()) {
      return out;
    }
    List<OrgWideEmailAddress> rows;
    try {
      rows = orgWideOverride != null
        ? orgWideOverride
        : [
            SELECT Id, Address, IsVerified
            FROM OrgWideEmailAddress
            WHERE Address IN :addresses
            WITH USER_MODE
          ];
    } catch (Exception e) {
      for (String a : addresses) {
        out.put(a, problem(a, 'can\'t be read with your permissions'));
      }
      return out;
    }
    for (OrgWideEmailAddress row : rows) {
      String key = row.Address == null ? null : row.Address.toLowerCase();
      if (key == null || !addresses.contains(key)) {
        continue;
      }
      FromInfo f = new FromInfo();
      f.address = row.Address;
      if (row.IsVerified == true) {
        f.orgWideId = row.Id;
      } else {
        f.problem = 'is not verified yet';
      }
      out.put(key, f);
    }
    for (String a : addresses) {
      if (!out.containsKey(a)) {
        out.put(a, problem(a, 'is not an Org-Wide Email Address in this org'));
      }
    }
    return out;
  }

  private static FromInfo problem(String address, String why) {
    FromInfo f = new FromInfo();
    f.address = address;
    f.problem = why;
    return f;
  }

  private static String fallbackNote(String address, String why) {
    return 'The org-wide address "' +
      address +
      '" ' +
      why +
      ', so the email was sent from your own address.';
  }

  /**
   * Builds and sends the ready messages in one sendEmail invocation and fills their results.
   * Emails whose org-wide From address Salesforce refuses go out once more from the user.
   */
  private static void deliver(
    List<Message> messages,
    List<Result> results,
    List<Integer> ready,
    Boolean logActivity
  ) {
    if (ready.isEmpty()) {
      return;
    }
    Set<String> fromKeys = new Set<String>();
    for (Integer i : ready) {
      if (String.isNotBlank(messages[i].fromAddress)) {
        fromKeys.add(messages[i].fromAddress.trim().toLowerCase());
      }
    }
    Map<String, FromInfo> froms = resolveOrgWide(fromKeys);

    List<Messaging.SingleEmailMessage> emails = new List<Messaging.SingleEmailMessage>();
    List<FromInfo> used = new List<FromInfo>();
    List<String> notes = new List<String>();
    Integer recipientCount = 0;
    for (Integer i : ready) {
      Message m = messages[i];
      FromInfo f = String.isBlank(m.fromAddress)
        ? null
        : froms.get(m.fromAddress.trim().toLowerCase());
      Boolean usable = f != null && f.orgWideId != null;
      used.add(usable ? f : null);
      notes.add(
        f == null || usable ? null : fallbackNote(f.address, f.problem)
      );
      emails.add(build(m, usable ? f.orgWideId : null, logActivity));
      recipientCount += results[i].recipients.size() + results[i].bccCount;
    }

    // A replaced sender (tests) sends nothing, so only the platform sender reserves capacity.
    String blocked = sender instanceof PlatformSender
      ? checkCapacity(recipientCount)
      : deliverabilityOverride;
    if (blocked != null) {
      for (Integer i : ready) {
        results[i].message = blocked;
      }
      return;
    }

    List<Outcome> sent;
    try {
      sent = sender.send(emails);
    } catch (Exception e) {
      String msg = readable(e);
      for (Integer i : ready) {
        results[i].message = msg;
      }
      return;
    }

    retryFromUser(messages, ready, sent, used, notes, logActivity);

    for (Integer k = 0; k < sent.size(); k++) {
      Result r = results[ready[k]];
      if (sent[k].success) {
        r.success = true;
        r.message =
          'Emailed to ' +
          String.join(r.recipients, ', ') +
          (r.bccCount == 0
            ? ''
            : ' and ' +
              r.bccCount +
              (r.bccCount == 1 ? ' BCC recipient' : ' BCC recipients')) +
          (used[k] == null ? '' : ' from ' + used[k].address) +
          '.' +
          (notes[k] == null ? '' : ' ' + notes[k]);
      } else {
        r.message =
          'The email was not sent: ' +
          (String.isBlank(sent[k].error) ? 'unknown error' : sent[k].error);
      }
    }
  }

  /** Sends again, from the user, the emails whose org-wide From address Salesforce refused. */
  private static void retryFromUser(
    List<Message> messages,
    List<Integer> ready,
    List<Outcome> sent,
    List<FromInfo> used,
    List<String> notes,
    Boolean logActivity
  ) {
    List<Integer> retry = new List<Integer>();
    for (Integer k = 0; k < sent.size(); k++) {
      if (!sent[k].success && sent[k].senderRefused && used[k] != null) {
        retry.add(k);
      }
    }
    if (
      retry.isEmpty() ||
      Limits.getEmailInvocations() >= Limits.getLimitEmailInvocations()
    ) {
      return;
    }
    List<Messaging.SingleEmailMessage> again = new List<Messaging.SingleEmailMessage>();
    for (Integer k : retry) {
      again.add(build(messages[ready[k]], null, logActivity));
    }
    List<Outcome> second;
    try {
      second = sender.send(again);
    } catch (Exception e) {
      return;
    }
    for (Integer j = 0; j < retry.size(); j++) {
      Integer k = retry[j];
      notes[k] = fallbackNote(used[k].address, 'can\'t be used by you');
      used[k] = null;
      sent[k] = second[j];
    }
  }

  private static Messaging.SingleEmailMessage build(
    Message m,
    Id orgWideId,
    Boolean logActivity
  ) {
    Messaging.SingleEmailMessage e = new Messaging.SingleEmailMessage();
    e.setToAddresses(m.toAddresses);
    if (m.ccAddresses != null && !m.ccAddresses.isEmpty()) {
      e.setCcAddresses(m.ccAddresses);
    }
    if (m.bccAddresses != null && !m.bccAddresses.isEmpty()) {
      e.setBccAddresses(m.bccAddresses);
    }
    e.setSubject(m.subject.replaceAll('[\\r\\n]+', ' ').trim().left(255));
    // A merged template (email-only output) is sent as it is: its values were escaped by the merge.
    e.setHtmlBody(m.bodyIsDocument == true ? m.htmlBody : htmlBody(m.htmlBody));
    if (m.contentVersionId != null) {
      e.setEntityAttachments(new List<Id>{ m.contentVersionId });
    }
    e.setUseSignature(false);
    if (orgWideId != null) {
      e.setOrgWideEmailAddressId(orgWideId);
    }
    Boolean activity = false;
    if (m.whatId != null) {
      String type = String.valueOf(m.whatId.getSObjectType());
      if (!PERSON_TYPES.contains(type)) {
        // whatId can't be a person (Contact, Lead, User); those are recipients, not the subject.
        e.setWhatId(m.whatId);
        activity = logActivity && takesActivities(type);
      } else if (logActivity && type != 'User') {
        // Contacts and Leads log the activity as the target, without becoming a recipient.
        // Salesforce refuses activities for User targets.
        e.setTargetObjectId(m.whatId);
        e.setTreatTargetObjectAsRecipient(false);
        activity = true;
      }
    }
    e.setSaveAsActivity(activity);
    return e;
  }

  /** True when records of the object can own activities (it is a Task.WhatId target). */
  @TestVisible
  private static Boolean takesActivities(String objectName) {
    if (activityTypes == null) {
      activityTypes = new Set<String>();
      for (Schema.SObjectType t : Task.WhatId.getDescribe().getReferenceTo()) {
        activityTypes.add(String.valueOf(t));
      }
    }
    return activityTypes.contains(objectName);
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

  /** True when a send error is about the org-wide From address rather than the email itself. */
  @TestVisible
  private static Boolean isSenderError(
    String statusCode,
    List<String> fields,
    String message
  ) {
    if (statusCode == 'UNVERIFIED_SENDER_ADDRESS') {
      return true;
    }
    if (fields != null) {
      for (String f : fields) {
        if (f != null && f.equalsIgnoreCase('OrgWideEmailAddressId')) {
          return true;
        }
      }
    }
    String lower = message == null ? '' : message.toLowerCase();
    return lower.contains('org-wide') ||
      lower.contains('orgwideemailaddress') ||
      lower.contains('organization-wide');
  }

  /** Sends with Messaging.sendEmail, one invocation, not all-or-nothing. */
  private class PlatformSender implements Sender {
    public List<Outcome> send(List<Messaging.SingleEmailMessage> emails) {
      List<Outcome> out = new List<Outcome>();
      for (Messaging.SendEmailResult r : Messaging.sendEmail(emails, false)) {
        Outcome o = new Outcome();
        o.success = r.isSuccess();
        if (!o.success) {
          List<Messaging.SendEmailError> errs = r.getErrors();
          if (errs.isEmpty()) {
            o.error = 'unknown error';
          } else {
            o.error = errs[0].getMessage();
            o.senderRefused = isSenderError(
              String.valueOf(errs[0].getStatusCode()),
              errs[0].getFields(),
              errs[0].getMessage()
            );
          }
        }
        out.add(o);
      }
      return out;
    }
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
