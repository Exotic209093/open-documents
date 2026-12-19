/**
 * Invocable action for Flow and Agentforce: generates a document from an Open Documents template
 * for a record, saves it to the record's Files and optionally emails it.
 */
public with sharing class ODGenerateDocumentAction {
  public class Input {
    @InvocableVariable(
      label='Template Name'
      description='Name of the Open Documents template to use, for example "Quote". Use this or Template Id, or a pack instead. Find names with the Find Document Templates action.'
    )
    public String templateName;

    @InvocableVariable(
      label='Template Id'
      description='Id of the Document_Template__c record to use. Use this or Template Name.'
    )
    public Id templateId;

    @InvocableVariable(
      label='Pack Name'
      description='Name of a document pack to generate instead of a template, for example "Proposal pack". A pack is several templates generated together for the same record: each makes its own file, in the pack\'s order. Use this or Pack Id, and leave Template Name and Template Id blank. File Name and the email inputs can\'t be used with a pack.'
    )
    public String packName;

    @InvocableVariable(
      label='Pack Id'
      description='Id of the Document_Pack__c to generate instead of a template. Use this or Pack Name, and leave Template Name and Template Id blank.'
    )
    public Id packId;

    @InvocableVariable(
      label='Record Id'
      description='Id of the record to generate the document for. It must be a record of the template\'s (or pack\'s) object, for example an Opportunity Id for an Opportunity template.'
      required=true
    )
    public Id recordId;

    @InvocableVariable(
      label='File Name'
      description='Optional file name, without the folder. Not used for a pack: each part uses its template\'s file name pattern. Leave blank to use the template\'s file name pattern. ".pdf" or ".docx" is added to match the format.'
    )
    public String fileName;

    @InvocableVariable(
      label='Attach To Record'
      description='True (default) saves the file to the record\'s Files. False saves it only to the running user\'s files.'
    )
    public Boolean attachToRecord;

    @InvocableVariable(
      label='Email To'
      description='Optional email addresses to send the generated document to, as an attachment, at most 100. Leave empty to only save the file. Example: ["jane@example.com"]. The email comes from the template\'s From address when one is set. Admins can limit recipient domains or switch off email from automation; the message then says why nothing was sent.'
    )
    public List<String> emailTo;

    @InvocableVariable(
      label='Email Cc'
      description='Optional CC addresses for the email, at most 25. Example: ["accounts@example.com"]. Used only when Email To is set. Admins can limit which domains documents may be emailed to.'
    )
    public List<String> emailCc;

    @InvocableVariable(
      label='Email Bcc'
      description='Optional BCC addresses for the email, at most 25. Recipients don\'t see them. Used only when Email To is set.'
    )
    public List<String> emailBcc;

    @InvocableVariable(
      label='Email Subject'
      description='Optional email subject. Leave blank to use the template\'s Email Subject (merged with the record), or the file name if the template has none. Used only when Email To is set.'
    )
    public String emailSubject;

    @InvocableVariable(
      label='Email Body'
      description='Optional email message, as HTML or plain text. Leave blank to use the template\'s Email Body (merged with the record). Used only when Email To is set.'
    )
    public String emailBody;

    @InvocableVariable(
      label='Locale'
      description='Optional locale for dates, numbers, currency and percentages in the document, for example "de_DE" for 14.12.2026 and 1.234,50 €, or "en_US" for 12/14/2026 and $1,234.50. Also accepts "de-DE" or just "de". Leave blank to use the running user\'s locale.'
    )
    public String locale;

    @InvocableVariable(
      label='Language'
      description='Optional language code, for example "de" or "fr", for templates that choose their text by language with {{$Language}}. Leave blank to use the language of Locale, or the running user\'s language when Locale is blank too. It does not change date or number formats.'
    )
    public String language;

    @InvocableVariable(
      label='Watermark'
      description='Optional text drawn diagonally across every page, for example "DRAFT" for a document that is not approved yet. At most 50 characters. Leave blank for no watermark.'
    )
    public String watermark;

    @InvocableVariable(
      label='Format'
      description='Optional output format: "PDF" or "DOCX" (a Word file). Leave blank to use the template\'s output format. A Word template makes DOCX with no renderer; a PDF from a Word template needs the hosted renderer and otherwise fails with Error Code PDF_NEEDS_RENDERER. An HTML template makes DOCX only with the hosted renderer, otherwise a PDF with a warning. Find a template\'s type and format with Find Document Templates.'
    )
    public String format;
  }

  public class Output {
    @InvocableVariable(
      label='Success'
      description='True when the document was generated or queued for generation.'
    )
    public Boolean success;

    @InvocableVariable(
      label='Status'
      description='Outcome as a fixed value: "Succeeded" (the file is saved and its Ids are set), "Queued" (the document will be generated in the background; the file Ids are blank until then, and a Document Generation Event is published when it finishes) or "Failed" (see Error Code and Message).'
    )
    public String status;

    @InvocableVariable(
      label='Error Code'
      description='Why generation failed, as a fixed code, blank unless Status is "Failed". Fix the request: INVALID_REQUEST, INVALID_LOCALE, TEMPLATE_NOT_FOUND, WRONG_OBJECT, RECORD_NOT_FOUND, PDF_NEEDS_RENDERER (a PDF was asked for from a Word template: ask for DOCX). Fix the setup or access: TEMPLATE_NO_ACCESS, TEMPLATE_INACTIVE, NO_PUBLISHED_VERSION, HOSTED_NOT_CONFIGURED, MERGE_FAILED (the template has errors). Try again later: RENDER_FAILED, SAVE_FAILED, QUEUE_FAILED.'
    )
    public String errorCode;

    @InvocableVariable(
      label='Warnings'
      description='Problems that did not stop the document, one per item: for example a child list cut off at the row limit, a field the user cannot read (left blank), a Word request that produced a PDF, or an email that could not be sent. Empty when there are none.'
    )
    public List<String> warnings;

    @InvocableVariable(
      label='Content Document Id'
      description='Id of the generated file (ContentDocument). Blank if generation failed or was queued. For a pack, the first part\'s file; Content Document Ids lists them all.'
    )
    public Id contentDocumentId;

    @InvocableVariable(
      label='Content Document Ids'
      description='For a pack: the Id (ContentDocument) of every part\'s file, in the pack\'s order. Parts that failed or were queued are left out. For a template: just its file, or empty.'
    )
    public List<Id> contentDocumentIds;

    @InvocableVariable(
      label='Content Version Id'
      description='Id of the generated file version (ContentVersion).'
    )
    public Id contentVersionId;

    @InvocableVariable(
      label='Download URL'
      description='Link that downloads the generated file for a signed-in user.'
    )
    public String downloadUrl;

    @InvocableVariable(
      label='Generation Id'
      description='Id of the Document_Generation__c record that logs this generation, its status and timings.'
    )
    public Id generationId;

    @InvocableVariable(
      label='Message'
      description='What happened, in plain language: the file name, any warnings, whether the email was sent, or why generation failed.'
    )
    public String message;

    @InvocableVariable(
      label='Emailed'
      description='True when the document was also emailed to the Email To addresses.'
    )
    public Boolean emailed;
  }

  @InvocableMethod(
    label='Generate Document'
    description='Generates a document (PDF, or a Word file: always from a Word template, and from an HTML template with the hosted renderer) from an Open Documents template for a record and saves it to the record\'s Files. Can also email it. Returns the file Id and a download link. Give a pack instead of a template to generate each of its templates as a separate file.'
    category='Open Documents'
  )
  public static List<Output> generate(List<Input> inputs) {
    List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
    Map<Integer, Output> refused = new Map<Integer, Output>();
    for (Input i : inputs) {
      Boolean pack = i.packId != null || String.isNotBlank(i.packName);
      if (pack && (i.templateId != null || String.isNotBlank(i.templateName))) {
        Output bad = new Output();
        bad.success = false;
        bad.status = ODGenerationService.STATUS_FAILED;
        bad.errorCode = ODGenerationService.ERR_INVALID_REQUEST;
        bad.message = 'Give a template or a pack, not both.';
        bad.warnings = new List<String>();
        bad.contentDocumentIds = new List<Id>();
        bad.emailed = false;
        refused.put(reqs.size() + refused.size(), bad);
        continue;
      }
      ODGenerationService.Request r = new ODGenerationService.Request();
      r.templateId = i.templateId;
      r.templateName = i.templateName;
      r.packId = i.packId;
      r.packName = i.packName;
      r.recordId = i.recordId;
      r.fileName = i.fileName;
      r.attachToRecord = i.attachToRecord != false;
      r.emailTo = i.emailTo;
      r.emailCc = i.emailCc;
      r.emailBcc = i.emailBcc;
      r.emailSubject = i.emailSubject;
      r.emailBody = i.emailBody;
      r.locale = i.locale;
      r.language = i.language;
      r.watermark = i.watermark;
      r.format = i.format;
      reqs.add(r);
    }
    List<Output> outs = new List<Output>();
    List<ODGenerationService.Result> results = reqs.isEmpty()
      ? new List<ODGenerationService.Result>()
      : ODGenerationService.generateAll(reqs);
    Integer next = 0;
    for (Integer n = 0; n < inputs.size(); n++) {
      if (refused.containsKey(n)) {
        outs.add(refused.get(n));
        continue;
      }
      ODGenerationService.Result res = results[next++];
      Output o = new Output();
      o.success = res.success;
      o.status = res.status;
      o.errorCode = res.errorCode;
      o.warnings = res.warnings;
      o.contentDocumentId = res.contentDocumentId;
      o.contentDocumentIds = res.contentDocumentIds != null
        ? res.contentDocumentIds
        : (res.contentDocumentId == null
            ? new List<Id>()
            : new List<Id>{ res.contentDocumentId });
      o.contentVersionId = res.contentVersionId;
      o.downloadUrl = res.downloadUrl;
      o.generationId = res.generationId;
      o.message = res.message;
      o.emailed = res.emailed;
      outs.add(o);
    }
    return outs;
  }
}
