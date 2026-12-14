/**
 * Restarts Queued Document_Generation__c rows that no background job will finish, for example
 * after an ODGenerationJob was aborted. Schedule it every 15 or 30 minutes (docs/admin-guide.md).
 * It runs as the user who scheduled it, in user mode, so it only sees rows that user can see.
 */
public with sharing class ODGenerationSweeper implements Schedulable {
  public static final Integer DEFAULT_MINUTES = 10;
  public static final Integer MAX_ROWS = 200;

  private Integer minutes;

  public ODGenerationSweeper() {
    this(DEFAULT_MINUTES);
  }

  /** Restarts rows queued more than `minutes` ago (at least 1). */
  public ODGenerationSweeper(Integer minutes) {
    this.minutes = minutes == null || minutes < 1 ? DEFAULT_MINUTES : minutes;
  }

  public void execute(SchedulableContext ctx) {
    sweep();
  }

  /**
   * Requeues Queued rows created more than `minutes` ago, but within Abandoned_After_Minutes__c
   * (older ones are left for ODMaintenanceJob, so a job that keeps dying is not restarted
   * forever), that have a stored request and no pending job. Returns how many it requeued.
   */
  public Integer sweep() {
    Datetime now = Datetime.now();
    Datetime newest = now.addMinutes(-minutes);
    Datetime oldest = now.addMinutes(-ODSettings.abandonedAfterMinutes());
    List<Id> ids = new List<Id>();
    for (Document_Generation__c g : [
      SELECT Id
      FROM Document_Generation__c
      WHERE
        Status__c = :ODGenerationService.STATUS_QUEUED
        AND CreatedDate < :newest
        AND CreatedDate > :oldest
      WITH USER_MODE
      ORDER BY CreatedDate ASC
      LIMIT :MAX_ROWS
    ]) {
      ids.add(g.Id);
    }
    return ODGenerationService.requeue(ids);
  }
}
