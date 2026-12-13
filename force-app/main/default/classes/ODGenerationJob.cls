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
        SELECT Id
        FROM Document_Generation__c
        WHERE
          Id IN :generationIds
          AND Status__c = :ODGenerationService.STATUS_QUEUED
        WITH USER_MODE
      ];
      for (Document_Generation__c g : rows) {
        g.Status__c = ODGenerationService.STATUS_FAILED;
        g.Error__c = message.left(32000);
      }
      Database.update(rows, AccessLevel.USER_MODE);
    }
  }
}
