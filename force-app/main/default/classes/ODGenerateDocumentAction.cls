/**
 * Invocable action for Flow and Agentforce: generates a PDF from an Open Documents template
 * for a record and saves it to the record's Files.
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
      description='Optional file name for the PDF, without the folder. Leave blank to use the template\'s file name pattern. ".pdf" is added if missing.'
    )
    public String fileName;

    @InvocableVariable(
      label='Attach To Record'
      description='True (default) saves the PDF to the record\'s Files. False saves it only to the running user\'s files.'
    )
    public Boolean attachToRecord;
  }

  public class Output {
    @InvocableVariable(
      label='Success'
      description='True when the document was generated or queued for generation.'
    )
    public Boolean success;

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
      description='Link that downloads the generated PDF for a signed-in user.'
    )
    public String downloadUrl;

    @InvocableVariable(
      label='Generation Id'
      description='Id of the Document_Generation__c record that logs this generation, its status and timings.'
    )
    public Id generationId;

    @InvocableVariable(
      label='Message'
      description='What happened, in plain language: the file name, any warnings, or why generation failed.'
    )
    public String message;
  }

  @InvocableMethod(
    label='Generate Document'
    description='Generates a PDF from an Open Documents template for a record and saves it to the record\'s Files. Returns the file Id and a download link.'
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
      reqs.add(r);
    }
    List<Output> outs = new List<Output>();
    for (
      ODGenerationService.Result res : ODGenerationService.generateAll(reqs)
    ) {
      Output o = new Output();
      o.success = res.success;
      o.contentDocumentId = res.contentDocumentId;
      o.contentVersionId = res.contentVersionId;
      o.downloadUrl = res.downloadUrl;
      o.generationId = res.generationId;
      o.message = res.message;
      outs.add(o);
    }
    return outs;
  }
}
