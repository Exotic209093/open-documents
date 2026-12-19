/**
 * Generates one template for many records in the background.
 *
 *   Id jobId = ODBatchGenerate.run(templateId, recordIds, 10);
 *
 * Scope is clamped to 1-MAX_SCOPE (100) records per transaction. With no scope given, a run is
 * sized from the template's data, up to ESTIMATED_MAX_SCOPE (50); 10 without a plan. A chunk that
 * would pass ODGenerationService's CPU or heap budget saves the rest as Queued rows for a chained
 * ODGenerationJob, so a large scope of long documents slows down instead of failing. Allows
 * callouts for the hosted renderer.
 *
 * With Options it also builds consolidated output in finish: a ZIP of every generated file
 * and/or one combined PDF of all records (see ODConsolidatedOutput). A run with a ZIP takes up to
 * MAX_CONSOLIDATED_RECORDS records; a combined PDF without a ZIP takes up to
 * MAX_COMBINED_RECORDS, and its heap and CPU budgets leave out what does not fit. With
 * perRecordFiles false (combined PDF only) it renders and saves no file per record: execute only
 * records the Ids, and finish builds the combined PDF and one Document_Generation__c row per
 * record.
 *
 * With Options.skipUnchanged a record whose document equals its last generated file is left out
 * (ODGenerationService.Request.skipUnchanged): nothing is rendered or saved for it, and `skipped`
 * counts it.
 */
public with sharing class ODBatchGenerate implements Database.Batchable<Id>, Database.AllowsCallouts, Database.Stateful {
  public static final Integer DEFAULT_SCOPE = 10;
  /** Most records one execute takes. Larger chunks spend less time waiting between chunks. */
  public static final Integer MAX_SCOPE = 100;
  /**
   * Most records per transaction for a run sized from the template's data (estimatedScope),
   * when the caller gives no scope. Half of MAX_SCOPE: nearly all of its throughput
   * (docs/benchmarks.md, Batch scope), and half the records in a chunk that fails as a whole.
   */
  public static final Integer ESTIMATED_MAX_SCOPE = 50;
  /** Most records of a run that builds a ZIP (with or without a combined PDF). */
  public static final Integer MAX_CONSOLIDATED_RECORDS = 500;
  /**
   * Most records of a run that builds a combined PDF and no ZIP. The combined PDF's heap and CPU
   * budgets (ODConsolidatedOutput) decide how many of them fit.
   */
  public static final Integer MAX_COMBINED_RECORDS = ODGenerateController.MAX_BATCH_RECORDS;

  private Id templateId;
  private String templateName;
  private List<Id> recordIds;
  /** Records generated or queued, and records skipped as unchanged. */
  public Integer succeeded = 0;
  public Integer failed = 0;
  /** Records left out because their document is unchanged (Options.skipUnchanged). */
  public Integer skipped = 0;

  private Options options;
  /** Per-record outcomes, kept only when consolidated output is wanted. */
  private ODConsolidatedOutput.Tracker tracker;
  /** Document_Generation__c rows of the consolidated files, set in finish. */
  public List<Id> consolidatedGenerationIds = new List<Id>();

  /** Options for the run: consolidated output and skipping unchanged records. Every field is optional. */
  public class Options {
    /** Build a ZIP of every file generated in the run. */
    public Boolean zip = false;
    /** Build one PDF of all records, in record order. */
    public Boolean combinedPdf = false;
    /** Record to link the consolidated files to. Blank: the running user's own files. */
    public Id linkToId;
    /** Base file name, without extension. Blank: "<template name> <yyyy-MM-dd HH.mm>". */
    public String fileName;
    /**
     * False: no file per record, only the combined PDF (needs combinedPdf, not zip). Each record
     * still gets a Document_Generation__c row, without a file. Default true.
     */
    public Boolean perRecordFiles = true;
    /**
     * Leave out records whose merged document equals their newest generated file of the
     * template (ODGenerationService.Request.skipUnchanged). A ZIP still holds the existing file
     * of a skipped record, and a combined PDF every record. No effect with perRecordFiles false,
     * which generates no file per record. Default false.
     */
    public Boolean skipUnchanged = false;

    public Boolean consolidates() {
      return zip == true || combinedPdf == true;
    }

    /** True when the run builds only the combined PDF. */
    public Boolean combinedOnly() {
      return perRecordFiles == false && combinedPdf == true;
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
   * Asks for consolidated output. Throws ODException when a ZIP is wanted for more than
   * MAX_CONSOLIDATED_RECORDS records, a combined PDF alone for more than MAX_COMBINED_RECORDS, or
   * when perRecordFiles is false without a combined PDF or with a ZIP.
   */
  public ODBatchGenerate withOptions(Options o) {
    if (o != null && o.perRecordFiles == false) {
      if (o.combinedPdf != true || o.zip == true) {
        throw new ODException(
          'Turning off the file per record needs a combined PDF and no ZIP: the ZIP holds the per-record files.'
        );
      }
    }
    if (o != null && o.consolidates()) {
      Integer cap = o.zip == true
        ? MAX_CONSOLIDATED_RECORDS
        : MAX_COMBINED_RECORDS;
      if (recordIds.size() > cap) {
        throw new ODException(
          (o.zip == true ? 'A ZIP' : 'A combined PDF') +
            ' can hold at most ' +
            cap.format() +
            ' records, and this run has ' +
            recordIds.size().format() +
            '. Split the records into smaller runs' +
            (o.zip == true &&
              recordIds.size() <= MAX_COMBINED_RECORDS
              ? ', or leave the ZIP off: a combined PDF alone can hold ' +
                MAX_COMBINED_RECORDS.format() +
                '.'
              : '.')
        );
      }
      options = o;
      tracker = new ODConsolidatedOutput.Tracker();
    } else {
      // Without consolidated output only skipUnchanged is worth keeping.
      options = o != null && o.skipUnchanged == true ? o : null;
      tracker = null;
    }
    return this;
  }

  /**
   * Starts the batch with a scope clamped to 1-MAX_SCOPE; null sizes it from the data
   * (scopeFor(templateId)).
   */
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
    ODBatchGenerate job = new ODBatchGenerate(templateId, recordIds)
      .withOptions(o);
    Boolean combinedOnly = o != null && o.combinedOnly();
    return Database.executeBatch(
      job,
      scope == null && !combinedOnly ? scopeFor(templateId) : scopeFor(scope, o)
    );
  }

  public static Integer clampScope(Integer scope) {
    return scope == null
      ? DEFAULT_SCOPE
      : Math.max(1, Math.min(MAX_SCOPE, scope));
  }

  /**
   * The scope to start a run with: clampScope, or MAX_COMBINED_RECORDS for a combined PDF only
   * (execute does no work per record then, so one chunk avoids the wait between chunks).
   */
  public static Integer scopeFor(Integer scope, Options o) {
    return o != null && o.combinedOnly()
      ? MAX_COMBINED_RECORDS
      : clampScope(scope);
  }

  // Template Id, or `name:` and the lowercase name => estimatedScope's answer, for the transaction.
  private static Map<String, Integer> estimatedScopes = new Map<String, Integer>();

  /** estimatedScope(templateId, null). */
  public static Integer scopeFor(Id templateId) {
    return estimatedScope(templateId, null);
  }

  /**
   * Records per transaction for the published plan of a template given by Id or, when the Id is
   * null, by name: ODBudget's estimate for 20 records in an asynchronous transaction, clamped to
   * 1 to ESTIMATED_MAX_SCOPE. DEFAULT_SCOPE when there is no stored plan to estimate. One
   * user-mode query per template per transaction, so a bulkified caller (the Flow action) pays it
   * once for all its inputs.
   */
  public static Integer estimatedScope(Id templateId, String templateName) {
    String key = templateId != null
      ? String.valueOf(templateId)
      : 'name:' + (templateName == null ? '' : templateName.toLowerCase());
    Integer cached = estimatedScopes.get(key);
    if (cached != null) {
      return cached;
    }
    Integer scope = DEFAULT_SCOPE;
    try {
      List<Document_Template__c> ts = templateId != null
        ? [
            SELECT Active_Version__r.Query_Tree__c
            FROM Document_Template__c
            WHERE Id = :templateId
            WITH USER_MODE
            LIMIT 1
          ]
        : [
            SELECT Active_Version__r.Query_Tree__c
            FROM Document_Template__c
            WHERE Name = :templateName
            WITH USER_MODE
            ORDER BY Active__c DESC, LastModifiedDate DESC
            LIMIT 1
          ];
      String tree = ts.isEmpty()
        ? null
        : ts[0].Active_Version__r?.Query_Tree__c;
      if (String.isNotBlank(tree)) {
        ODQueryPlanner.Plan plan = (ODQueryPlanner.Plan) JSON.deserialize(
          tree,
          ODQueryPlanner.Plan.class
        );
        ODBudget.Estimate e = ODBudget.estimate(plan, 20, true);
        scope = Math.max(
          1,
          Math.min(ESTIMATED_MAX_SCOPE, e.recordsPerTransaction)
        );
      }
    } catch (Exception e) {
      scope = DEFAULT_SCOPE;
    }
    estimatedScopes.put(key, scope);
    return scope;
  }

  public Iterable<Id> start(Database.BatchableContext ctx) {
    return recordIds;
  }

  public void execute(Database.BatchableContext ctx, List<Id> scope) {
    if (options != null && options.combinedOnly()) {
      // Nothing is rendered or saved per record; finish merges them into the combined PDF.
      for (Id rid : scope) {
        tracker.addPending(rid);
      }
      return;
    }
    List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
    for (Id rid : scope) {
      ODGenerationService.Request r = new ODGenerationService.Request();
      r.templateId = templateId;
      r.templateName = templateName;
      r.recordId = rid;
      r.skipUnchanged = options != null && options.skipUnchanged == true;
      reqs.add(r);
    }
    List<ODGenerationService.Result> results = ODGenerationService.generateAll(
      reqs
    );
    for (Integer i = 0; i < results.size(); i++) {
      ODGenerationService.Result res = results[i];
      if (res.success == true) {
        succeeded++;
        if (res.status == ODGenerationService.STATUS_SKIPPED) {
          skipped++;
        }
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
    req.perRecordFiles = !options.combinedOnly();
    if (!options.combinedOnly()) {
      consolidatedGenerationIds = ODConsolidatedOutput.build(req);
      return;
    }
    try {
      consolidatedGenerationIds = ODConsolidatedOutput.build(req);
    } catch (Exception e) {
      // Nothing was saved: every record failed.
      failed += tracker.entries.size();
      throw e;
    }
    for (ODConsolidatedOutput.Entry e : tracker.entries) {
      if (e.inCombined == true) {
        succeeded++;
      } else {
        failed++;
      }
    }
  }
}
