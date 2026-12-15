/**
 * Keeps the generation log tidy (docs/contracts.md, "Retry and generation log maintenance"):
 * marks abandoned Running and Queued generations Failed, old Prepared ones (a page closed before
 * its file was saved) Cancelled, and deletes generations older than
 * Document_Settings__mdt.Generation_Retention_Days__c. Never deletes Files.
 *
 * Runs as the user who scheduled it, in user mode, so it only touches rows that user can see
 * and edit or delete (Open Documents Admin has View All and Modify All on generations).
 */
public with sharing class ODMaintenanceJob implements Schedulable, Database.Batchable<SObject> {
  public static final String JOB_NAME = 'Open Documents log maintenance';
  /** Every day at 02:00, in the scheduling user's time zone. */
  public static final String CRON_DAILY = '0 0 2 * * ?';
  public static final String ABANDONED_PREFIX = 'Abandoned: ';
  /** Error__c of a Prepared generation the job cancels. */
  public static final String CANCELLED_UNSAVED = 'Cancelled: the page closed before the document was saved.';
  public static final Integer BATCH_SIZE = 200;

  private Integer retentionDays;
  private Integer abandonedMinutes;

  /** Uses the current Document Settings. */
  public ODMaintenanceJob() {
    this(ODSettings.retentionDays(), ODSettings.abandonedAfterMinutes());
  }

  /** `retentionDays` null keeps every row; `abandonedMinutes` null uses the default. */
  public ODMaintenanceJob(Integer retentionDays, Integer abandonedMinutes) {
    this.retentionDays = retentionDays == null ||
      retentionDays < 1
      ? null
      : retentionDays;
    this.abandonedMinutes = abandonedMinutes == null ||
      abandonedMinutes < 1
      ? ODSettings.DEFAULT_ABANDONED_MINUTES
      : abandonedMinutes;
  }

  // ------------------------------------------------------------------ schedule

  /** Schedules the job daily as the running user, or returns the existing schedule. */
  public static Id schedule() {
    CronTrigger existing = scheduled();
    if (existing != null) {
      return existing.Id;
    }
    return System.schedule(JOB_NAME, CRON_DAILY, new ODMaintenanceJob());
  }

  /**
   * The CronTrigger of the scheduled job, or null. Read in system mode: it is the package's own
   * schedule, found by name, and only its timing is returned.
   */
  public static CronTrigger scheduled() {
    List<CronTrigger> rows = [
      SELECT Id, State, NextFireTime, CronExpression
      FROM CronTrigger
      WHERE CronJobDetail.Name = :JOB_NAME
      WITH SYSTEM_MODE
      ORDER BY CreatedDate DESC
      LIMIT 1
    ];
    return rows.isEmpty() ? null : rows[0];
  }

  public void execute(SchedulableContext ctx) {
    Database.executeBatch(new ODMaintenanceJob(), BATCH_SIZE);
  }

  // ------------------------------------------------------------------ batch

  public Database.QueryLocator start(Database.BatchableContext ctx) {
    Map<String, Object> binds = new Map<String, Object>{
      'stale' => new List<String>{
        ODGenerationService.STATUS_PREPARED,
        ODGenerationService.STATUS_RUNNING,
        ODGenerationService.STATUS_QUEUED
      },
      'abandonedBefore' => abandonedBefore()
    };
    String q =
      'SELECT Id, Status__c, Job_Id__c, CreatedDate FROM Document_Generation__c ' +
      'WHERE (Status__c IN :stale AND CreatedDate < :abandonedBefore)';
    if (retentionDays != null) {
      binds.put('expiredBefore', expiredBefore());
      q += ' OR CreatedDate < :expiredBefore';
    }
    return Database.getQueryLocatorWithBinds(q, binds, AccessLevel.USER_MODE);
  }

  public void execute(
    Database.BatchableContext ctx,
    List<Document_Generation__c> scope
  ) {
    process(scope);
  }

  public void finish(Database.BatchableContext ctx) {
    return;
  }

  /** Deletes expired rows and marks abandoned ones Failed. */
  @TestVisible
  private void process(List<Document_Generation__c> scope) {
    Datetime expired = retentionDays == null ? null : expiredBefore();
    Datetime abandoned = abandonedBefore();
    Set<Id> pending = ODGenerationJob.pendingJobIds(
      ODGenerationService.jobIds(scope)
    );
    List<Document_Generation__c> deletes = new List<Document_Generation__c>();
    List<Document_Generation__c> updates = new List<Document_Generation__c>();
    for (Document_Generation__c g : scope) {
      if (expired != null && g.CreatedDate < expired) {
        deletes.add(new Document_Generation__c(Id = g.Id));
      } else if (g.CreatedDate < abandoned) {
        if (g.Status__c == ODGenerationService.STATUS_PREPARED) {
          updates.add(
            new Document_Generation__c(
              Id = g.Id,
              Status__c = ODGenerationService.STATUS_CANCELLED,
              Error__c = CANCELLED_UNSAVED
            )
          );
          continue;
        }
        String error = abandonedError(g, pending);
        if (error != null) {
          updates.add(
            new Document_Generation__c(
              Id = g.Id,
              Status__c = ODGenerationService.STATUS_FAILED,
              Error__c = error
            )
          );
        }
      }
    }
    if (!updates.isEmpty()) {
      Database.update(updates, false, AccessLevel.USER_MODE);
    }
    if (!deletes.isEmpty()) {
      // Deleting a generation never deletes its File: Output_File_Id__c is only a text reference.
      Database.delete(deletes, false, AccessLevel.USER_MODE);
    }
  }

  private String abandonedError(Document_Generation__c g, Set<Id> pending) {
    if (g.Status__c == ODGenerationService.STATUS_RUNNING) {
      return ABANDONED_PREFIX +
        'still Running ' +
        abandonedMinutes +
        ' minutes after it started. The browser probably closed or lost its connection before the document was saved. Generate it again.';
    }
    if (
      g.Status__c == ODGenerationService.STATUS_QUEUED &&
      !pending.contains(ODGenerationService.jobId(g))
    ) {
      return ABANDONED_PREFIX +
        'still Queued ' +
        abandonedMinutes +
        ' minutes after it started, and no background job is running for it. Use Retry to generate it again.';
    }
    return null;
  }

  private Datetime abandonedBefore() {
    return Datetime.now().addMinutes(-abandonedMinutes);
  }

  private Datetime expiredBefore() {
    return Datetime.now().addDays(-retentionDays);
  }
}
