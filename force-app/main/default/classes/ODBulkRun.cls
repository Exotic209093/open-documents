/**
 * Starts a bulk run of one template for many records, across parallel background jobs when the
 * Bulk_Parallel_Jobs__c setting allows it.
 *
 *   Id firstJobId = ODBulkRun.start(templateId, recordIds);
 *
 * With the setting above 1 and no consolidated output, the records are split into slices of at
 * least MIN_SLICE_RECORDS and at most MAX_SLICE_RECORDS, and each slice runs as its own
 * ODGenerationJob (which chains the rest of its slice as Queued rows). Saving Files dominates bulk
 * time and only separate transactions overlap it. Otherwise it starts one ODBatchGenerate job,
 * which saves each scope's rows itself.
 *
 * Every bulk entry point starts its run here: the Generate Documents list button
 * (ODGenerateController.startBatch) and the Flow action (ODBatchGenerateAction).
 */
public with sharing class ODBulkRun {
  /** Fewest records a parallel slice holds. */
  public static final Integer MIN_SLICE_RECORDS = 25;

  /**
   * Most records a parallel slice holds. A slice's first job saves no row until it finishes, so
   * if it dies (one 1,000-record Queueable hit the CPU limit in docs/benchmarks.md) its records
   * leave no Document_Generation__c row. Slices of 200 or fewer finished every time.
   */
  public static final Integer MAX_SLICE_RECORDS = 200;

  /** The scope of the last ODBatchGenerate job this transaction started here. */
  @TestVisible
  private static Integer startedScope;

  /** Starts the run; returns the Id of the first job started. */
  public static Id start(Id templateId, List<Id> recordIds) {
    return start(templateId, recordIds, null);
  }

  /**
   * Starts the run with consolidated output options. Consolidated output needs the batch job's
   * state, so it always runs as one ODBatchGenerate job.
   */
  public static Id start(
    Id templateId,
    List<Id> recordIds,
    ODBatchGenerate.Options o
  ) {
    return start(templateId, null, recordIds, null, o);
  }

  /**
   * Starts the run for a template given by Id or, when the Id is null, by name. `scope` is the
   * records per transaction when the run is one ODBatchGenerate job (null: sized from the
   * template's data, ODBatchGenerate.estimatedScope(templateId, templateName)); parallel slices don't
   * use it. Throws ODException for options ODBatchGenerate.withOptions refuses,
   * before any job starts.
   */
  public static Id start(
    Id templateId,
    String templateName,
    List<Id> recordIds,
    Integer scope,
    ODBatchGenerate.Options o
  ) {
    List<Id> ids = recordIds == null ? new List<Id>() : recordIds;
    ODBatchGenerate batch = (templateId != null
        ? new ODBatchGenerate(templateId, ids)
        : new ODBatchGenerate(templateName, ids))
      .withOptions(o);
    Boolean consolidates = o != null && o.consolidates();
    Integer slices = consolidates
      ? 1
      : sliceCount(
          ids.size(),
          ODSettings.bulkParallelJobs(),
          Limits.getLimitQueueableJobs() - Limits.getQueueableJobs()
        );
    if (slices <= 1) {
      // No scope given: sized from the template's data, as ODBatchGenerate.run does.
      startedScope = scope == null && !(o != null && o.combinedOnly())
        ? ODBatchGenerate.estimatedScope(templateId, templateName)
        : ODBatchGenerate.scopeFor(scope, o);
      return Database.executeBatch(batch, startedScope);
    }
    Id first;
    for (List<Id> slice : split(ids, slices)) {
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Id rid : slice) {
        ODGenerationService.Request r = new ODGenerationService.Request();
        r.templateId = templateId;
        r.templateName = templateId == null ? templateName : null;
        r.recordId = rid;
        r.skipUnchanged = o != null && o.skipUnchanged == true;
        reqs.add(r);
      }
      Id jobId = System.enqueueJob(new ODGenerationJob(reqs));
      if (first == null) {
        first = jobId;
      }
    }
    return first;
  }

  /**
   * How many slices to use: at most `parallelJobs`, at most one per MIN_SLICE_RECORDS records,
   * and at most the Queueable jobs this transaction may still enqueue (`available`). Returns 1
   * (one batch job) when that many slices would hold more than MAX_SLICE_RECORDS each.
   */
  @TestVisible
  private static Integer sliceCount(
    Integer records,
    Integer parallelJobs,
    Integer available
  ) {
    Integer n = Math.max(
      0,
      Math.min(Math.min(parallelJobs, records / MIN_SLICE_RECORDS), available)
    );
    return n > 1 && records > n * MAX_SLICE_RECORDS ? 1 : n;
  }

  /** Splits `ids` in order into `slices` lists whose sizes differ by at most one. */
  @TestVisible
  private static List<List<Id>> split(List<Id> ids, Integer slices) {
    List<List<Id>> out = new List<List<Id>>();
    Integer base = ids.size() / slices;
    Integer extra = Math.mod(ids.size(), slices);
    Integer next = 0;
    for (Integer s = 0; s < slices; s++) {
      Integer size = base + (s < extra ? 1 : 0);
      List<Id> slice = new List<Id>();
      for (Integer k = next; k < next + size; k++) {
        slice.add(ids[k]);
      }
      next += size;
      out.add(slice);
    }
    return out;
  }
}
