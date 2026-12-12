/**
 * Generates one template for many records in the background.
 *
 *   Id jobId = ODBatchGenerate.run(templateId, recordIds, 10);
 *
 * Scope is clamped to 1-20 records per transaction. Allows callouts for the hosted renderer.
 */
public with sharing class ODBatchGenerate implements Database.Batchable<Id>, Database.AllowsCallouts, Database.Stateful {
  public static final Integer DEFAULT_SCOPE = 10;

  private Id templateId;
  private String templateName;
  private List<Id> recordIds;
  public Integer succeeded = 0;
  public Integer failed = 0;

  public ODBatchGenerate(Id templateId, List<Id> recordIds) {
    this.templateId = templateId;
    this.recordIds = recordIds == null ? new List<Id>() : recordIds;
  }

  public ODBatchGenerate(String templateName, List<Id> recordIds) {
    this.templateName = templateName;
    this.recordIds = recordIds == null ? new List<Id>() : recordIds;
  }

  /** Starts the batch with a scope clamped to 1-20. */
  public static Id run(Id templateId, List<Id> recordIds, Integer scope) {
    return Database.executeBatch(
      new ODBatchGenerate(templateId, recordIds),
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
    for (
      ODGenerationService.Result res : ODGenerationService.generateAll(reqs)
    ) {
      if (res.success == true) {
        succeeded++;
      } else {
        failed++;
      }
    }
  }

  public void finish(Database.BatchableContext ctx) {
    // Each document has its own Document_Generation__c row; nothing else to do.
    succeeded += 0;
  }
}
