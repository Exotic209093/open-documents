/**
 * Invocable action for Flow (and the REST Actions API): starts a bulk run (ODBulkRun) for one
 * template and many records, optionally with a ZIP and/or one combined PDF of the run. The run is
 * one ODBatchGenerate job, or parallel ODGenerationJob slices when the Bulk_Parallel_Jobs__c
 * setting is above 1 and no ZIP or combined PDF is requested.
 */
public with sharing class ODBatchGenerateAction {
  public class Input {
    @InvocableVariable(
      label='Template Name'
      description='Name of the Open Documents template to use, for example "Contact Letter". Use this or Template Id.'
    )
    public String templateName;

    @InvocableVariable(
      label='Template Id'
      description='Id of the Document_Template__c record to use. Use this or Template Name.'
    )
    public Id templateId;

    @InvocableVariable(
      label='Record Ids'
      description='Ids of the records to generate a document for, all of the template\'s object. Each record gets its own file unless Save a File per Record is false. Up to 500 when a ZIP is requested, and up to 2,000 for a combined PDF without a ZIP.'
      required=true
    )
    public List<Id> recordIds;

    @InvocableVariable(
      label='Create ZIP'
      description='True also saves one ZIP file holding every document generated in the run. Default false.'
    )
    public Boolean zip;

    @InvocableVariable(
      label='Create Combined PDF'
      description='True also saves one PDF of all records, each record starting on a new page, in the order given. Default false.'
    )
    public Boolean combinedPdf;

    @InvocableVariable(
      label='Save a File per Record'
      description='False saves only the combined PDF, no file per record: much faster for print runs. Needs Create Combined PDF true and Create ZIP false. Each record still gets a Document Generation record, without a file. Default true.'
    )
    public Boolean perRecordFiles;

    @InvocableVariable(
      label='Skip Unchanged Records'
      description='True leaves out every record whose document would be the same as its last generated file of this template, so a repeated run only makes the documents that changed. A record whose last file was deleted is generated again. Default false.'
    )
    public Boolean skipUnchanged;

    @InvocableVariable(
      label='Link Consolidated Files To'
      description='Optional Id of the record to attach the ZIP and combined PDF to, for example a Campaign. Leave blank to save them to the running user\'s own files.'
    )
    public Id linkToId;

    @InvocableVariable(
      label='Consolidated File Name'
      description='Optional name for the ZIP and combined PDF, without extension. Leave blank for "<template name> <date and time>".'
    )
    public String fileName;

    @InvocableVariable(
      label='Batch Size'
      description='Records per batch transaction, 1 to 100. Leave blank to size the run from the template\'s data (up to 50). Larger sizes finish a run of short documents sooner; documents that don\'t fit in one transaction are finished by a background job. Ignored when Save a File per Record is false, and when the run is split across parallel jobs.'
    )
    public Integer batchSize;
  }

  public class Output {
    @InvocableVariable(
      label='Success'
      description='True when the bulk run was started. The documents are generated in the background.'
    )
    public Boolean success;

    @InvocableVariable(
      label='Job Id'
      description='Id of the background job (AsyncApexJob) generating the documents: the batch job, or the first job when the run is split across parallel jobs. Blank if the run did not start.'
    )
    public Id jobId;

    @InvocableVariable(
      label='Message'
      description='What happened, in plain language: how many records were queued, or why the run did not start.'
    )
    public String message;
  }

  @InvocableMethod(
    label='Generate Documents in Bulk'
    description='Starts a background job that generates a document from an Open Documents template for each record and saves it to the record\'s Files. Can also save one ZIP of all files and one combined PDF of all records. Each generation is logged as a Document Generation record. Pass all records in one call: each call starts its own background job or jobs, so running it once per record (for example in a record-triggered flow) can fill the Apex job queue.'
    category='Open Documents'
  )
  public static List<Output> start(List<Input> inputs) {
    List<Output> outs = new List<Output>();
    WordTemplates wordTemplates = new WordTemplates(inputs);
    for (Input i : inputs) {
      Output o = new Output();
      o.success = false;
      try {
        if (i.recordIds == null || i.recordIds.isEmpty()) {
          throw new ODException('Provide at least one record Id.');
        }
        if (i.templateId == null && String.isBlank(i.templateName)) {
          throw new ODException('Provide a template name or template Id.');
        }
        ODBatchGenerate.Options opts = new ODBatchGenerate.Options();
        opts.zip = i.zip == true;
        opts.combinedPdf = i.combinedPdf == true;
        if (opts.combinedPdf) {
          String word = wordTemplates.nameFor(i.templateId, i.templateName);
          if (word != null) {
            throw new ODException(
              'Template "' +
                word +
                '" is a Word template, so its documents are Word files and can\'t be joined into one combined PDF. Create a ZIP instead, or use an HTML template.'
            );
          }
        }
        opts.linkToId = i.linkToId;
        opts.fileName = i.fileName;
        opts.perRecordFiles = i.perRecordFiles != false;
        opts.skipUnchanged = i.skipUnchanged == true;
        o.jobId = ODBulkRun.start(
          i.templateId,
          i.templateName,
          i.recordIds,
          i.batchSize,
          opts
        );
        o.success = true;
        o.message = (opts.combinedOnly()
          ? 'Started building one combined PDF of ' +
            i.recordIds.size() +
            (i.recordIds.size() == 1 ? ' record' : ' records') +
            ' in the background.'
          : 'Started generating ' +
            i.recordIds.size() +
            (i.recordIds.size() == 1 ? ' document' : ' documents') +
            ' in the background' +
            (opts.consolidates()
              ? ', with ' +
                (opts.zip && opts.combinedPdf
                  ? 'a ZIP and a combined PDF'
                  : (opts.zip ? 'a ZIP' : 'a combined PDF')) +
                ' when they are done.'
              : '.') +
            (opts.skipUnchanged
              ? ' Records whose document is unchanged are skipped.'
              : ''));
      } catch (Exception e) {
        o.message = e.getMessage();
      }
      outs.add(o);
    }
    return outs;
  }

  /**
   * The templates of the inputs that ask for a combined PDF, read with one user-mode query for
   * all inputs. By name, an active template is preferred, then the most recently changed, and one
   * the user may use over a restricted one, as generation does.
   */
  private with sharing class WordTemplates {
    private Map<Id, Document_Template__c> byId = new Map<Id, Document_Template__c>();
    private Map<String, Document_Template__c> byName = new Map<String, Document_Template__c>();

    WordTemplates(List<Input> inputs) {
      Set<Id> ids = new Set<Id>();
      Set<String> names = new Set<String>();
      for (Input i : inputs) {
        if (i == null || i.combinedPdf != true) {
          continue;
        }
        if (i.templateId != null) {
          ids.add(i.templateId);
        } else if (String.isNotBlank(i.templateName)) {
          names.add(i.templateName.trim());
        }
      }
      if (ids.isEmpty() && names.isEmpty()) {
        return;
      }
      for (Document_Template__c t : [
        SELECT Id, Name, Template_Type__c, Required_Permission__c
        FROM Document_Template__c
        WHERE Id IN :ids OR Name IN :names
        WITH USER_MODE
        ORDER BY Active__c DESC, LastModifiedDate DESC
        LIMIT 2000
      ]) {
        byId.put(t.Id, t);
        String k = t.Name.toLowerCase();
        if (
          !byName.containsKey(k) ||
          (!ODTemplateAccess.canUse(byName.get(k)) &&
          ODTemplateAccess.canUse(t))
        ) {
          byName.put(k, t);
        }
      }
    }

    /** The name of the template the run would use when it is a Word template, else null. */
    String nameFor(Id templateId, String templateName) {
      Document_Template__c t = templateId != null
        ? byId.get(templateId)
        : (String.isBlank(templateName)
            ? null
            : byName.get(templateName.trim().toLowerCase()));
      return t != null &&
        ODMergeService.normaliseTemplateType(t.Template_Type__c) ==
        ODMergeService.TEMPLATE_TYPE_WORD
        ? t.Name
        : null;
    }
  }
}
