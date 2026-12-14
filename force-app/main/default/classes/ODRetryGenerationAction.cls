/**
 * Retries Failed Open Documents generations, and Queued ones no background job will finish,
 * from their stored request (ODGenerationService.retry). Used by Flow and by the Retry quick
 * action on Document Generation records. Granted by Open Documents Admin only.
 */
public with sharing class ODRetryGenerationAction {
  public class Input {
    @InvocableVariable(
      label='Generation Id'
      description='Id of the Document_Generation__c record to retry. It must be Failed, or Queued with no background job running for it, and have a stored request (generations that failed in the renderer, while saving the file, or in the background job have one).'
      required=true
    )
    public Id generationId;
  }

  public class Output {
    @InvocableVariable(
      label='Success'
      description='True when the document was generated again, or queued again for the background job.'
    )
    public Boolean success;

    @InvocableVariable(
      label='Generation Id'
      description='Id of the Document_Generation__c record of this attempt. Retrying a Failed generation creates a new record and leaves the Failed one unchanged; a stuck Queued generation is finished on the same record.'
    )
    public Id generationId;

    @InvocableVariable(
      label='Content Document Id'
      description='Id of the generated File (ContentDocument), when the document was generated.'
    )
    public Id contentDocumentId;

    @InvocableVariable(
      label='Content Version Id'
      description='Id of the generated File version (ContentVersion), when the document was generated.'
    )
    public Id contentVersionId;

    @InvocableVariable(
      label='Download URL'
      description='Absolute link that downloads the generated File, for users who can see it.'
    )
    public String downloadUrl;

    @InvocableVariable(
      label='Emailed'
      description='True when the stored request asked for an email and the file was emailed.'
    )
    public Boolean emailed;

    @InvocableVariable(
      label='Message'
      description='What happened, in plain language: the file name generated, that it was queued again, or why it could not be retried.'
    )
    public String message;
  }

  @InvocableMethod(
    label='Retry Document Generation'
    description='Runs a failed Open Documents generation again from its stored request: same template, record, file name, renderer and email. A Failed generation stays as it was and the retry is logged on a new Document_Generation__c record; a stuck Queued one is finished on the same record.'
    category='Open Documents'
  )
  public static List<Output> retry(List<Input> inputs) {
    List<Output> outs = new List<Output>();
    if (inputs == null || inputs.isEmpty()) {
      return outs;
    }
    List<Id> ids = new List<Id>();
    for (Input inp : inputs) {
      ids.add(inp == null ? null : inp.generationId);
    }
    List<ODGenerationService.Result> results;
    try {
      results = ODGenerationService.retry(ids);
    } catch (Exception e) {
      for (Id gid : ids) {
        Output o = new Output();
        o.success = false;
        o.emailed = false;
        o.generationId = gid;
        o.message = e.getMessage();
        outs.add(o);
      }
      return outs;
    }
    for (ODGenerationService.Result r : results) {
      Output o = new Output();
      o.success = r.success;
      o.generationId = r.generationId;
      o.contentDocumentId = r.contentDocumentId;
      o.contentVersionId = r.contentVersionId;
      o.downloadUrl = r.downloadUrl;
      o.emailed = r.emailed == true;
      o.message = r.message;
      outs.add(o);
    }
    return outs;
  }

  /** For the Retry quick action: retries one generation and returns its result. */
  @AuraEnabled
  public static ODGenerationService.Result retryOne(Id generationId) {
    try {
      if (generationId == null) {
        throw new ODException('Choose a generation to retry.');
      }
      return ODGenerationService.retry(new List<Id>{ generationId })[0];
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }
}
