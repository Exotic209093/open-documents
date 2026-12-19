/**
 * Invocable action for Flow and Agentforce: generates a document from an Open Documents template
 * for a record, saves it to the record's Files and optionally emails it.
 */
public with sharing class ODGenerateDocumentAction {
  public class Input {
    @InvocableVariable(
      label='Template Name'
      description='Name of the Open Documents template to use, for example "Quote". Use this or Template Id. Find names with the Find Document Templates action.'
    )
    public String templateName;

    @InvocableVariable(
      label='Template Id'
      description='Id of the Document_Template__c record to use. Use this or Template Name.'
    )
    public Id templateId;

    @InvocableVariable(
      label='Record Id'
      description='Id of the record to generate the document for. It must be a record of the template\'s object, for example an Opportunity Id for an Opportunity template.'
      required=true
    )
    public Id recordId;

    @InvocableVariable(
      label='File Name'
      description='Optional file name, without the folder. Leave blank to use the template\'s file name pattern. ".pdf" or ".docx" is added to match the format.'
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
      description='Optional output format: "PDF", "DOCX" (a Word file) or "EMAIL" (the merged template is sent as the email body with no file; Email To is required). Leave blank to use the template\'s output format. A Word template makes DOCX with no renderer; a PDF from a Word template needs the hosted renderer and otherwise fails with Error Code PDF_NEEDS_RENDERER. An HTML template makes DOCX only with the hosted renderer, otherwise a PDF with a warning. Find a template\'s type and format with Find Document Templates.'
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
      description='Why generation failed, as a fixed code, blank unless Status is "Failed". Fix the request: INVALID_REQUEST, INVALID_LOCALE, TEMPLATE_NOT_FOUND, WRONG_OBJECT, RECORD_NOT_FOUND, PDF_NEEDS_RENDERER (a PDF was asked for from a Word template: ask for DOCX). Fix the setup or access: TEMPLATE_NO_ACCESS, TEMPLATE_INACTIVE, NO_PUBLISHED_VERSION, HOSTED_NOT_CONFIGURED, MERGE_FAILED (the template has errors). Try again later: RENDER_FAILED, SAVE_FAILED, QUEUE_FAILED, EMAIL_FAILED (the email of an email-only template was not sent; Message says why).'
    )
    public String errorCode;

    @InvocableVariable(
      label='Warnings'
      description='Problems that did not stop the document, one per item: for example a child list cut off at the row limit, a field the user cannot read (left blank), a Word request that produced a PDF, or an email that could not be sent. Empty when there are none.'
    )
    public List<String> warnings;

    @InvocableVariable(
      label='Content Document Id'
      description='Id of the generated file (ContentDocument). Blank if generation failed or was queued.'
    )
    public Id contentDocumentId;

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
    description='Generates a document (PDF, or a Word file: always from a Word template, and from an HTML template with the hosted renderer) from an Open Documents template for a record and saves it to the record\'s Files. Can also email it. Returns the file Id and a download link.'
    category='Open Documents'
  )
  public static List<Output> generate(List<Input> inputs) {
    List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
    for (Input i : inputs) {
      ODGenerationService.Request r = new ODGenerationService.Request();
      r.templateId = i.templateId;
      r.templateName = i.templateName;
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
    for (
      ODGenerationService.Result res : ODGenerationService.generateAll(reqs)
    ) {
      Output o = new Output();
      o.success = res.success;
      o.status = res.status;
      o.errorCode = res.errorCode;
      o.warnings = res.warnings;
      o.contentDocumentId = res.contentDocumentId;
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
