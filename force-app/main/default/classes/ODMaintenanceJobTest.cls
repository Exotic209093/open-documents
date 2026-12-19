@IsTest
private class ODMaintenanceJobTest {
  private static Document_Generation__c gen(
    String status,
    Integer minutesAgo,
    Id fileId
  ) {
    Document_Generation__c g = new Document_Generation__c(
      Status__c = status,
      Renderer__c = 'Native',
      Output_File_Id__c = fileId
    );
    insert g;
    Test.setCreatedDate(g.Id, Datetime.now().addMinutes(-minutesAgo));
    return g;
  }

  private static Map<Id, Document_Generation__c> rows() {
    return new Map<Id, Document_Generation__c>(
      [SELECT Id, Status__c, Error__c FROM Document_Generation__c]
    );
  }

  private static Id file(Id recordId) {
    ContentVersion cv = new ContentVersion(
      Title = 'Kept',
      PathOnClient = 'Kept.pdf',
      VersionData = Blob.valueOf('%PDF-1.4 kept'),
      FirstPublishLocationId = recordId
    );
    insert cv;
    return [SELECT ContentDocumentId FROM ContentVersion WHERE Id = :cv.Id]
    .ContentDocumentId;
  }

  @IsTest
  static void marksAbandonedRunningAndQueuedRowsFailed() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Maintained',
        'Account',
        '{{Name}}'
      );
      Document_Generation__c runningOld = gen('Running', 90, null);
      Document_Generation__c runningFresh = gen('Running', 5, null);
      Document_Generation__c preparedOld = gen('Prepared', 90, null);
      Document_Generation__c preparedFresh = gen('Prepared', 5, null);
      Document_Generation__c queuedOrphan = gen('Queued', 90, null);
      Document_Generation__c succeededOld = gen('Succeeded', 90, null);
      // A Queued row whose background job is still pending is left alone.
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.maxSyncDocuments = 1;
      ODGenerationService.Request r1 = new ODGenerationService.Request();
      r1.templateId = t.Id;
      r1.recordId = accs[0].Id;
      ODGenerationService.Request r2 = new ODGenerationService.Request();
      r2.templateId = t.Id;
      r2.recordId = accs[1].Id;
      Id queuedPending = ODGenerationService.generateAll(
          new List<ODGenerationService.Request>{ r1, r2 }
        )[1]
        .generationId;
      ODGenerationService.maxSyncDocuments = null;
      Test.setCreatedDate(queuedPending, Datetime.now().addMinutes(-90));
      Test.startTest();

      ODMaintenanceJob job = new ODMaintenanceJob(null, 60);
      job.process(
        [
          SELECT Id, Status__c, Job_Id__c, CreatedDate
          FROM Document_Generation__c
        ]
      );
      Map<Id, Document_Generation__c> after = rows();
      Assert.areEqual('Failed', after.get(runningOld.Id).Status__c);
      Assert.isTrue(
        after.get(runningOld.Id)
          .Error__c.startsWith('Abandoned: still Running'),
        after.get(runningOld.Id).Error__c
      );
      Assert.areEqual('Running', after.get(runningFresh.Id).Status__c);
      // A Prepared row (page closed before Generate) is cancelled, not counted as a failure.
      Assert.areEqual('Cancelled', after.get(preparedOld.Id).Status__c);
      Assert.areEqual(
        ODMaintenanceJob.CANCELLED_UNSAVED,
        after.get(preparedOld.Id).Error__c
      );
      Assert.areEqual('Prepared', after.get(preparedFresh.Id).Status__c);
      Assert.areEqual('Failed', after.get(queuedOrphan.Id).Status__c);
      Assert.isTrue(
        after.get(queuedOrphan.Id)
          .Error__c.startsWith('Abandoned: still Queued'),
        after.get(queuedOrphan.Id).Error__c
      );
      Assert.areEqual('Queued', after.get(queuedPending).Status__c);
      Assert.areEqual('Succeeded', after.get(succeededOld.Id).Status__c);
      Test.stopTest();
    }
  }

  @IsTest
  static void deletesRowsPastRetentionButNeverFiles() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Retained');
      insert a;
      Id oldFile = file(a.Id);
      Integer day = 24 * 60;
      Document_Generation__c expired = gen('Succeeded', 40 * day, oldFile);
      Document_Generation__c expiredRunning = gen('Running', 40 * day, null);
      Document_Generation__c recent = gen('Succeeded', 2 * day, null);
      Document_Generation__c recentRunning = gen('Running', 2 * day, null);

      Test.startTest();
      Database.executeBatch(new ODMaintenanceJob(30, 60));
      Test.stopTest();

      Map<Id, Document_Generation__c> after = rows();
      Assert.isFalse(after.containsKey(expired.Id), 'past retention');
      Assert.isFalse(after.containsKey(expiredRunning.Id), 'any status');
      Assert.areEqual('Succeeded', after.get(recent.Id).Status__c);
      Assert.areEqual(
        'Failed',
        after.get(recentRunning.Id).Status__c,
        'kept, but abandoned'
      );
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM ContentDocument WHERE Id = :oldFile],
        'the generated File survives'
      );
    }
  }

  @IsTest
  static void blankRetentionDeletesNothing() {
    System.runAs(ODTestFactory.adminUser()) {
      gen('Succeeded', 400 * 24 * 60, null);
      gen('Failed', 4000 * 24 * 60, null);
      ODSettings.testOverride = new Document_Settings__mdt(
        DeveloperName = 'Default',
        Generation_Retention_Days__c = null,
        Abandoned_After_Minutes__c = null
      );
      Assert.isNull(ODSettings.retentionDays());
      Assert.areEqual(60, ODSettings.abandonedAfterMinutes());
      Test.startTest();
      Database.executeBatch(new ODMaintenanceJob());
      Test.stopTest();
      Assert.areEqual(2, [SELECT COUNT() FROM Document_Generation__c]);
    }
  }

  @IsTest
  static void scheduleReturnsTheDailyCronTrigger() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.isNull(ODMaintenanceJob.scheduled());
      Document_Generation__c running = gen('Running', 120, null);
      Test.startTest();
      Id cronId = ODMaintenanceJob.schedule();
      CronTrigger ct = [
        SELECT Id, CronExpression, CronJobDetail.Name
        FROM CronTrigger
        WHERE Id = :cronId
      ];
      Assert.areEqual(ODMaintenanceJob.CRON_DAILY, ct.CronExpression);
      Assert.areEqual(ODMaintenanceJob.JOB_NAME, ct.CronJobDetail.Name);
      Assert.areEqual(cronId, ODMaintenanceJob.schedule(), 'scheduled once');
      Assert.areEqual(cronId, ODMaintenanceJob.scheduled().Id);

      // The scheduled run starts the batch with the current settings.
      ODSettings.testOverride = new Document_Settings__mdt(
        DeveloperName = 'Default',
        Abandoned_After_Minutes__c = 30
      );
      new ODMaintenanceJob().execute((SchedulableContext) null);
      Test.stopTest();
      Assert.areEqual('Failed', rows().get(running.Id).Status__c);
    }
  }
}
