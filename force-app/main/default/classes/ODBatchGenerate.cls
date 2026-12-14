/**
 * Generates one template for many records in the background.
 *
 *   Id jobId = ODBatchGenerate.run(templateId, recordIds, 10);
 *
 * Scope is clamped to 1-20 records per transaction. Allows callouts for the hosted renderer.
 *
 * With Options it also builds consolidated output in finish: a ZIP of every generated file
 * and/or one combined PDF of all records (see ODConsolidatedOutput), up to
 * MAX_CONSOLIDATED_RECORDS records per run.
 */
public with sharing class ODBatchGenerate implements Database.Batchable<Id>, Database.AllowsCallouts, Database.Stateful {
  public static final Integer DEFAULT_SCOPE = 10;
  /** Most records one run may consolidate into a ZIP or a combined PDF. */
  public static final Integer MAX_CONSOLIDATED_RECORDS = 500;

  private Id templateId;
  private String templateName;
  private List<Id> recordIds;
  public Integer succeeded = 0;
  public Integer failed = 0;

  private Options options;
  /** Per-record outcomes, kept only when consolidated output is wanted. */
  private ODConsolidatedOutput.Tracker tracker;
  /** Document_Generation__c rows of the consolidated files, set in finish. */
  public List<Id> consolidatedGenerationIds = new List<Id>();

  /** Consolidated output for the run. Every field is optional. */
  public class Options {
    /** Build a ZIP of every file generated in the run. */
    public Boolean zip = false;
    /** Build one PDF of all records, in record order. */
    public Boolean combinedPdf = false;
    /** Record to link the consolidated files to. Blank: the running user's own files. */
    public Id linkToId;
    /** Base file name, without extension. Blank: "<template name> <yyyy-MM-dd HH.mm>". */
    public String fileName;

    public Boolean consolidates() {
      return zip == true || combinedPdf == true;
    }
  }

  public ODBatchGenerate(Id templateId, List<Id> recordIds) {
    this.templateId = templateId;
    this.recordIds = recordIds == null ? new List<Id>() : recordIds;
  }

  public ODBatchGenerate(String templateName, List<Id> recordIds) {
    this.templateName = templateName;
    this.recordIds = recordIds == null ? new List<Id>() : recordIds;
  }

  /**
   * Asks for consolidated output. Throws ODException when it is wanted for more than
   * MAX_CONSOLIDATED_RECORDS records.
   */
  public ODBatchGenerate withOptions(Options o) {
    if (o != null && o.consolidates()) {
      if (recordIds.size() > MAX_CONSOLIDATED_RECORDS) {
        throw new ODException(
          'A ZIP or combined PDF can hold at most ' +
            MAX_CONSOLIDATED_RECORDS +
            ' records, and this run has ' +
            recordIds.size() +
            '. Split the records into smaller runs.'
        );
      }
      options = o;
      tracker = new ODConsolidatedOutput.Tracker();
    } else {
      options = null;
      tracker = null;
    }
    return this;
  }

  /** Starts the batch with a scope clamped to 1-20. */
  public static Id run(Id templateId, List<Id> recordIds, Integer scope) {
    return run(templateId, recordIds, scope, null);
  }

  /** Starts the batch with consolidated output options (see withOptions). */
  public static Id run(
    Id templateId,
    List<Id> recordIds,
    Integer scope,
    Options o
  ) {
    return Database.executeBatch(
      new ODBatchGenerate(templateId, recordIds).withOptions(o),
      clampScope(scope)
    );
  }

  public static Integer clampScope(Integer scope) {
    return scope == null ? DEFAULT_SCOPE : Math.max(1, Math.min(20, scope));
  }

  public Iterable<Id> start(Database.BatchableContext ctx) {
    return recordIds;
  }

  public void execute(Database.BatchableContext ctx, List<Id> scope) {
    List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
    for (Id rid : scope) {
      ODGenerationService.Request r = new ODGenerationService.Request();
      r.templateId = templateId;
      r.templateName = templateName;
      r.recordId = rid;
      reqs.add(r);
    }
    List<ODGenerationService.Result> results = ODGenerationService.generateAll(
      reqs
    );
    for (Integer i = 0; i < results.size(); i++) {
      ODGenerationService.Result res = results[i];
      if (res.success == true) {
        succeeded++;
      } else {
        failed++;
      }
      if (tracker != null) {
        tracker.add(scope[i], res);
      }
    }
  }

  public void finish(Database.BatchableContext ctx) {
    // Each document has its own Document_Generation__c row; only consolidated output is left.
    if (options == null || tracker == null) {
      return;
    }
    ODConsolidatedOutput.Request req = new ODConsolidatedOutput.Request();
    req.templateId = templateId;
    req.templateName = templateName;
    req.zip = options.zip == true;
    req.combinedPdf = options.combinedPdf == true;
    req.linkToId = options.linkToId;
    req.fileName = options.fileName;
    req.tracker = tracker;
    consolidatedGenerationIds = ODConsolidatedOutput.build(req);
  }
}
