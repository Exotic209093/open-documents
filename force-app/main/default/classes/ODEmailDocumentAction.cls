/**
 * Invocable action for Flow: emails the file of an existing Open Documents generation. Lets a
 * flow generate a document first and email it later, for example once an approval is granted.
 * Bulk-safe: one query for the generations, one for their files, one merge per template version
 * for default subjects and bodies, and one sendEmail invocation.
 */
public with sharing class ODEmailDocumentAction {
  /** The messages handed to ODEmailService in the last call, so tests can check them. */
  @TestVisible
  private static List<ODEmailService.Message> lastMessages;

  public class Input {
    @InvocableVariable(
      label='Generation Id'
      description='Id of the Document_Generation__c record whose file to email: the Generation Id output of Generate Document, or a generation found with Get Records. The generation must have finished (Status Succeeded).'
      required=true
    )
    public Id generationId;

    @InvocableVariable(
      label='Email To'
      description='Email addresses to send the file to, as an attachment. At most 100. Example: ["jane@example.com"].'
      required=true
    )
    public List<String> emailTo;

    @InvocableVariable(
      label='Email Cc'
      description='Optional CC addresses. At most 25.'
    )
    public List<String> emailCc;

    @InvocableVariable(
      label='Email Bcc'
      description='Optional BCC addresses. At most 25. Recipients don\'t see them.'
    )
    public List<String> emailBcc;

    @InvocableVariable(
      label='Email Subject'
      description='Optional email subject. Leave blank to use the template\'s Email Subject (merged with the record), or the file name if the template has none.'
    )
    public String emailSubject;

    @InvocableVariable(
      label='Email Body'
      description='Optional email message, as HTML or plain text. Leave blank to use the template\'s Email Body (merged with the record), or a one-line message if the template has none.'
    )
    public String emailBody;
  }

  public class Output {
    @InvocableVariable(
      label='Success'
      description='True when the email was sent.'
    )
    public Boolean success;

    @InvocableVariable(
      label='Message'
      description='What happened, in plain language: who the file was emailed to, or why it was not sent.'
    )
    public String message;

    @InvocableVariable(
      label='Recipients'
      description='The To and CC addresses the email was sent to, after removing blanks and duplicates. BCC addresses are not listed.'
    )
    public List<String> recipients;
  }

  @InvocableMethod(
    label='Email Generated Document'
    description='Emails the file of a document that Open Documents already generated (a Document_Generation__c record) as an attachment. Use it to email a document after a review or approval, instead of emailing it when it is generated.'
    category='Open Documents'
  )
  public static List<Output> email(List<Input> inputs) {
    List<Output> outs = new List<Output>();
    if (inputs == null || inputs.isEmpty()) {
      return outs;
    }
    Map<Id, Document_Generation__c> gens = loadGenerations(inputs);
    Map<Id, ContentVersion> files = latestFiles(gens.values());
    Map<Id, Map<String, String>> defaults = templateTexts(inputs, gens);

    List<ODEmailService.Message> msgs = new List<ODEmailService.Message>();
    List<Integer> msgIndex = new List<Integer>();
    for (Integer i = 0; i < inputs.size(); i++) {
      Input inp = inputs[i];
      Output o = new Output();
      o.success = false;
      o.recipients = new List<String>();
      outs.add(o);
      Document_Generation__c g = inp == null
        ? null
        : gens.get(inp.generationId);
      if (g == null) {
        o.message = 'Generation not found, or you don\'t have access to it.';
        continue;
      }
      ContentVersion file = String.isBlank(g.Output_File_Id__c)
        ? null
        : files.get((Id) g.Output_File_Id__c);
      if (file == null) {
        o.message = noFileMessage(g);
        continue;
      }
      Map<String, String> texts = defaults.get(g.Id);
      ODEmailService.Message m = new ODEmailService.Message();
      m.contentVersionId = file.Id;
      m.toAddresses = inp.emailTo;
      m.ccAddresses = inp.emailCc;
      m.bccAddresses = inp.emailBcc;
      m.fromAutomation = true;
      m.subject = String.isNotBlank(inp.emailSubject)
        ? inp.emailSubject
        : textOr(texts, 'subject');
      m.htmlBody = String.isNotBlank(inp.emailBody)
        ? inp.emailBody
        : textOr(texts, 'body');
      m.whatId = String.isBlank(g.Record_Id__c) ? null : (Id) g.Record_Id__c;
      m.generationId = g.Id;
      msgs.add(m);
      msgIndex.add(i);
    }
    lastMessages = msgs;
    if (!msgs.isEmpty()) {
      List<ODEmailService.Result> sent = ODEmailService.sendAll(msgs);
      for (Integer k = 0; k < sent.size(); k++) {
        Output o = outs[msgIndex[k]];
        o.success = sent[k].success;
        o.message = sent[k].message;
        o.recipients = sent[k].recipients;
      }
    }
    return outs;
  }

  private static Map<Id, Document_Generation__c> loadGenerations(
    List<Input> inputs
  ) {
    Set<Id> ids = new Set<Id>();
    for (Input inp : inputs) {
      if (inp != null && inp.generationId != null) {
        ids.add(inp.generationId);
      }
    }
    if (ids.isEmpty()) {
      return new Map<Id, Document_Generation__c>();
    }
    return new Map<Id, Document_Generation__c>(
      [
        SELECT
          Id,
          Status__c,
          Record_Id__c,
          Output_File_Id__c,
          Template_Version__c,
          Pack__c
        FROM Document_Generation__c
        WHERE Id IN :ids
        WITH USER_MODE
      ]
    );
  }

  /** Latest ContentVersion per ContentDocument Id, for the files the user can see. */
  private static Map<Id, ContentVersion> latestFiles(
    List<Document_Generation__c> gens
  ) {
    Set<Id> docIds = new Set<Id>();
    for (Document_Generation__c g : gens) {
      if (String.isNotBlank(g.Output_File_Id__c)) {
        docIds.add((Id) g.Output_File_Id__c);
      }
    }
    Map<Id, ContentVersion> out = new Map<Id, ContentVersion>();
    if (docIds.isEmpty()) {
      return out;
    }
    for (ContentVersion cv : [
      SELECT Id, ContentDocumentId, Title
      FROM ContentVersion
      WHERE ContentDocumentId IN :docIds AND IsLatest = TRUE
      WITH USER_MODE
    ]) {
      out.put(cv.ContentDocumentId, cv);
    }
    return out;
  }

  /**
   * The template's Email Subject and Email Body merged with each generation's record, keyed by
   * generation Id. Only for inputs that leave the subject or body blank; packs have none.
   */
  private static Map<Id, Map<String, String>> templateTexts(
    List<Input> inputs,
    Map<Id, Document_Generation__c> gens
  ) {
    Map<Id, Map<String, String>> out = new Map<Id, Map<String, String>>();
    Map<Id, List<Document_Generation__c>> byVersion = new Map<Id, List<Document_Generation__c>>();
    for (Input inp : inputs) {
      Document_Generation__c g = inp == null
        ? null
        : gens.get(inp.generationId);
      if (
        g == null ||
        g.Template_Version__c == null ||
        g.Pack__c != null ||
        (String.isNotBlank(inp.emailSubject) &&
        String.isNotBlank(inp.emailBody))
      ) {
        continue;
      }
      if (!byVersion.containsKey(g.Template_Version__c)) {
        byVersion.put(
          g.Template_Version__c,
          new List<Document_Generation__c>()
        );
      }
      byVersion.get(g.Template_Version__c).add(g);
    }
    if (byVersion.isEmpty()) {
      return out;
    }
    Map<Id, ODMergeService.Source> sources = ODMergeService.loadVersions(
      byVersion.keySet()
    );
    for (Id versionId : byVersion.keySet()) {
      ODMergeService.Source src = sources.get(versionId);
      if (src == null) {
        continue;
      }
      mergeTexts(src, byVersion.get(versionId), out);
    }
    return out;
  }

  private static void mergeTexts(
    ODMergeService.Source src,
    List<Document_Generation__c> gens,
    Map<Id, Map<String, String>> out
  ) {
    Map<String, String> plain = new Map<String, String>();
    Map<String, String> html = new Map<String, String>();
    List<Id> recordIds = new List<Id>();
    Set<Id> seen = new Set<Id>();
    for (Document_Generation__c g : gens) {
      // Untagged texts need no merge; tagged ones are merged below.
      out.put(
        g.Id,
        new Map<String, String>{
          'subject' => src.emailSubject,
          'body' => src.emailBody
        }
      );
      if (String.isNotBlank(g.Record_Id__c) && seen.add((Id) g.Record_Id__c)) {
        recordIds.add((Id) g.Record_Id__c);
      }
    }
    if (
      String.isNotBlank(src.emailSubject) && src.emailSubject.contains('{{')
    ) {
      plain.put('subject', src.emailSubject);
    }
    if (String.isNotBlank(src.emailBody) && src.emailBody.contains('{{')) {
      html.put('body', src.emailBody);
    }
    if (recordIds.isEmpty() || (plain.isEmpty() && html.isEmpty())) {
      return;
    }
    // Only the subject and body are merged: skip the document body and its stored plan.
    src.bodyHtml = '';
    src.cacheKey = null;
    src.plan = null;
    ODMergeService.Shared shared;
    try {
      shared = ODMergeService.mergeShared(
        new List<ODMergeService.Source>{ src },
        recordIds,
        plain,
        html
      );
    } catch (Exception e) {
      // The email still goes out, with ODEmailService's file-name subject and default body.
      for (Document_Generation__c g : gens) {
        out.put(g.Id, new Map<String, String>());
      }
      return;
    }
    for (Document_Generation__c g : gens) {
      Map<String, String> texts = String.isBlank(g.Record_Id__c)
        ? null
        : shared.texts.get((Id) g.Record_Id__c);
      Map<String, String> mine = out.get(g.Id);
      for (String key : new List<String>{ 'subject', 'body' }) {
        Boolean tagged = (key == 'subject' ? plain : html).containsKey(key);
        if (!tagged) {
          continue;
        }
        mine.put(
          key,
          texts != null && texts.containsKey(key) ? texts.get(key) : null
        );
      }
    }
  }

  private static String textOr(Map<String, String> texts, String key) {
    return texts == null ? null : texts.get(key);
  }

  private static String noFileMessage(Document_Generation__c g) {
    if (
      g.Status__c == 'Prepared' ||
      g.Status__c == 'Queued' ||
      g.Status__c == 'Running'
    ) {
      return 'This document is still being generated (status ' +
        g.Status__c +
        '). Email it once the generation has succeeded.';
    }
    if (g.Status__c == 'Failed') {
      return 'This generation failed, so there is no file to email.';
    }
    return 'This generation has no file to email, or you don\'t have access to it.';
  }
}
