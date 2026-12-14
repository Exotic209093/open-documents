/**
 * Finishes Queued Document_Generation__c rows that did not fit in the original transaction.
 * Chains itself through ODGenerationService when the work still doesn't fit. A finalizer marks
 * the job's still-Queued rows Failed if the job dies (for example on a governor limit).
 */
public with sharing class ODGenerationJob implements Queueable, Database.AllowsCallouts {
  private List<ODGenerationService.Request> requests;

  public ODGenerationJob(List<ODGenerationService.Request> requests) {
    this.requests = requests;
  }

  /** AsyncApexJob statuses of a job that has not finished. */
  public static final Set<String> PENDING_STATUSES = new Set<String>{
    'Holding',
    'Queued',
    'Preparing',
    'Processing'
  };

  /**
   * The jobs among `jobIds` that have not finished. Reads AsyncApexJob in system mode: only the
   * status of jobs whose Ids the caller already holds (Document_Generation__c.Job_Id__c). Which
   * jobs a user can see depends on their setup permissions, and taking a job the user can't see
   * for finished would generate its documents twice.
   */
  public static Set<Id> pendingJobIds(Set<Id> jobIds) {
    Set<Id> out = new Set<Id>();
    if (jobIds == null || jobIds.isEmpty()) {
      return out;
    }
    for (AsyncApexJob j : [
      SELECT Id
      FROM AsyncApexJob
      WHERE Id IN :jobIds AND Status IN :PENDING_STATUSES
      WITH SYSTEM_MODE
    ]) {
      out.add(j.Id);
    }
    return out;
  }

  public void execute(QueueableContext ctx) {
    Set<Id> generationIds = new Set<Id>();
    for (ODGenerationService.Request r : requests) {
      if (r.generationId != null) {
        generationIds.add(r.generationId);
      }
    }
    System.attachFinalizer(new Cleanup(generationIds));
    ODGenerationService.generateAll(requests);
  }

  /** Marks still-Queued generations Failed when the job ends with an unhandled exception. */
  public with sharing class Cleanup implements Finalizer {
    private Set<Id> generationIds;

    public Cleanup(Set<Id> generationIds) {
      this.generationIds = generationIds;
    }

    public void execute(FinalizerContext ctx) {
      if (
        ctx.getResult() != ParentJobResult.UNHANDLED_EXCEPTION ||
        generationIds.isEmpty()
      ) {
        return;
      }
      Exception e = ctx.getException();
      String message =
        'Background generation stopped: ' +
        (e == null ? 'unknown error' : e.getMessage());
      List<Document_Generation__c> rows = [
        SELECT Id, Record_Id__c, Renderer__c, Template_Version__r.Template__c
        FROM Document_Generation__c
        WHERE
          Id IN :generationIds
          AND Status__c = :ODGenerationService.STATUS_QUEUED
        WITH USER_MODE
      ];
      List<Document_Generation__c> updates = new List<Document_Generation__c>();
      for (Document_Generation__c g : rows) {
        g.Status__c = ODGenerationService.STATUS_FAILED;
        g.Error__c = message.left(32000);
        updates.add(
          new Document_Generation__c(
            Id = g.Id,
            Status__c = g.Status__c,
            Error__c = g.Error__c
          )
        );
      }
      Database.update(updates, AccessLevel.USER_MODE);
      List<Document_Generation_Event__e> events = new List<Document_Generation_Event__e>();
      for (Document_Generation__c g : rows) {
        events.add(
          ODGenerationEvents.forRow(g, g.Template_Version__r?.Template__c)
        );
      }
      ODGenerationEvents.publish(events);
    }
  }
}
