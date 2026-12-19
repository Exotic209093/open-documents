@IsTest
private class ODBulkRunTest {
  private static void parallelJobs(Integer n) {
    ODSettings.testOverride = new Document_Settings__mdt(
      Bulk_Parallel_Jobs__c = n
    );
  }

  private static List<Id> accountIds(Integer n) {
    List<Id> ids = new List<Id>();
    for (Account a : ODTestFactory.accounts(n)) {
      ids.add(a.Id);
    }
    return ids;
  }

  private static Document_Template__c template() {
    ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
    return ODTestFactory.template('Bulk run', 'Account', '<p>{{Name}}</p>');
  }

  private static Integer jobs(String jobType) {
    return [
      SELECT COUNT()
      FROM AsyncApexJob
      WHERE
        JobType = :jobType
        AND ApexClass.Name IN ('ODGenerationJob', 'ODBatchGenerate')
    ];
  }

  @IsTest
  static void sliceCountHonoursSettingMinimumSliceAndQueueableLimit() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(10, ODBulkRun.sliceCount(1000, 10, 50));
      Assert.areEqual(2, ODBulkRun.sliceCount(60, 10, 50), '25 a slice');
      Assert.areEqual(1, ODBulkRun.sliceCount(49, 10, 50));
      Assert.areEqual(0, ODBulkRun.sliceCount(24, 10, 50));
      Assert.areEqual(1, ODBulkRun.sliceCount(1000, 1, 50));
      Assert.areEqual(3, ODBulkRun.sliceCount(500, 10, 3), 'fallback');
      Assert.areEqual(10, ODBulkRun.sliceCount(2000, 10, 50), '200 a slice');
      Assert.areEqual(1, ODBulkRun.sliceCount(2001, 10, 50), 'over 200');
      Assert.areEqual(1, ODBulkRun.sliceCount(1000, 10, 3), 'over 200');
      Assert.areEqual(0, ODBulkRun.sliceCount(1000, 10, 0));
      Assert.areEqual(0, ODBulkRun.sliceCount(1000, 10, -1));
    }
  }

  @IsTest
  static void splitKeepsOrderAndEveryIdOnce() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Id> ids = new List<Id>();
      for (Integer i = 0; i < 101; i++) {
        ids.add(ODTestFactory.fakeId(Account.SObjectType));
      }
      List<List<Id>> slices = ODBulkRun.split(ids, 4);
      Assert.areEqual(4, slices.size());
      List<Integer> sizes = new List<Integer>();
      List<Id> joined = new List<Id>();
      for (List<Id> s : slices) {
        sizes.add(s.size());
        joined.addAll(s);
      }
      Assert.areEqual(new List<Integer>{ 26, 25, 25, 25 }, sizes);
      Assert.areEqual(ids, joined);
    }
  }

  @IsTest
  static void parallelSlicesGenerateEveryRecordOnce() {
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(3);
      List<Id> ids = accountIds(75);
      Document_Template__c t = template();
      Test.startTest();
      Id first = ODBulkRun.start(t.Id, ids);
      Assert.areEqual(3, Limits.getQueueableJobs());
      Test.stopTest();
      Assert.areEqual(
        'ODGenerationJob',
        [SELECT ApexClass.Name FROM AsyncApexJob WHERE Id = :first]
        .ApexClass.Name
      );
      Assert.areEqual(3, jobs('Queueable'));
      Assert.areEqual(0, jobs('BatchApex'));
      Set<String> generated = new Set<String>();
      for (Document_Generation__c g : [
        SELECT Record_Id__c
        FROM Document_Generation__c
        WHERE Status__c = 'Succeeded'
      ]) {
        Assert.isTrue(generated.add(g.Record_Id__c), 'generated twice');
      }
      Assert.areEqual(75, generated.size());
      Assert.areEqual(75, [SELECT COUNT() FROM Document_Generation__c]);
    }
  }

  // The records go, so the slice's job runs and saves Failed rows. A job that dies on a governor
  // limit can't be made in a test (the limit exception fails the test itself); ODBulkRun keeps
  // slices to MAX_SLICE_RECORDS so they stay well inside the limits, and ODGenerationJobTest
  // covers the finalizer for a dead job's Queued rows.
  @IsTest
  static void failingSliceDoesNotStopTheOthers() {
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(3);
      List<Id> ids = accountIds(75);
      Document_Template__c t = template();
      Test.startTest();
      ODBulkRun.start(t.Id, ids);
      // Every record of the second slice is gone before its job runs.
      List<Account> gone = new List<Account>();
      for (Integer i = 25; i < 50; i++) {
        gone.add(new Account(Id = ids[i]));
      }
      delete gone;
      Test.stopTest();
      Assert.areEqual(
        50,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded'
        ]
      );
      Assert.areEqual(
        25,
        [SELECT COUNT() FROM Document_Generation__c WHERE Status__c = 'Failed']
      );
      Assert.areEqual(
        3,
        [
          SELECT COUNT()
          FROM AsyncApexJob
          WHERE ApexClass.Name = 'ODGenerationJob' AND Status = 'Completed'
        ]
      );
    }
  }

  @IsTest
  static void usesFewerSlicesWhenFewQueueableJobsAreLeft() {
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(10);
      List<Id> ids = accountIds(75);
      Document_Template__c t = template();
      Test.startTest();
      Integer leave = 2;
      while (
        Limits.getLimitQueueableJobs() - Limits.getQueueableJobs() > leave
      ) {
        System.enqueueJob(
          new ODGenerationJob(new List<ODGenerationService.Request>())
        );
      }
      Integer before = Limits.getQueueableJobs();
      ODBulkRun.start(t.Id, ids);
      Assert.areEqual(before + leave, Limits.getQueueableJobs());
      Test.stopTest();
      Assert.areEqual(
        75,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded'
        ]
      );
    }
  }

  // These check which job started, not its run: a test runs one batch execute.
  private static void assertBatchStarted(Id jobId) {
    Assert.areEqual(0, Limits.getQueueableJobs());
    AsyncApexJob j = [
      SELECT JobType, ApexClass.Name
      FROM AsyncApexJob
      WHERE Id = :jobId
    ];
    Assert.areEqual('BatchApex', j.JobType);
    Assert.areEqual('ODBatchGenerate', j.ApexClass.Name);
  }

  // Aborted by the test's own user (it needs Modify All Data), or the job would run at the end
  // of the test with more records than one batch execute.
  private static void abort(Id jobId) {
    System.abortJob(jobId);
  }

  @IsTest
  static void startsOneBatchJobWhenParallelIsOff() {
    Id jobId;
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(1);
      List<Id> ids = accountIds(100);
      jobId = ODBulkRun.start(template().Id, ids);
      assertBatchStarted(jobId);
      // No scope given and no stored plan to estimate: the default.
      Assert.areEqual(ODBatchGenerate.DEFAULT_SCOPE, ODBulkRun.startedScope);
    }
    abort(jobId);
  }

  /** #518: with no scope given, the list button and the Flow action size the run from the data. */
  @IsTest
  static void sizesTheBatchFromTheTemplateWhenNoScopeIsGiven() {
    List<Id> jobIds = new List<Id>();
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(1);
      List<Id> ids = accountIds(100);
      String body = '{{Name}}';
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Bulk sized',
        'Account',
        body
      );
      Id versionId = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :t.Id
      ]
      .Id;
      update new Document_Template_Version__c(
        Id = versionId,
        Query_Tree__c = JSON.serialize(
          ODQueryPlanner.plan(
            'Account',
            ODTemplateCompiler.compile(body).collectFieldPaths()
          )
        )
      );
      update new Document_Template__c(Id = t.Id, Active_Version__c = versionId);

      jobIds.add(ODBulkRun.start(t.Id, ids));
      Assert.areEqual(
        ODBatchGenerate.ESTIMATED_MAX_SCOPE,
        ODBulkRun.startedScope
      );
      // By name, as the Flow action may give it.
      jobIds.add(ODBulkRun.start(null, 'Bulk sized', ids, null, null));
      Assert.areEqual(
        ODBatchGenerate.ESTIMATED_MAX_SCOPE,
        ODBulkRun.startedScope
      );
      // A scope the caller gives is honoured.
      jobIds.add(ODBulkRun.start(t.Id, null, ids, 7, null));
      Assert.areEqual(7, ODBulkRun.startedScope);
      // A combined PDF only still runs as one chunk.
      ODBatchGenerate.Options o = new ODBatchGenerate.Options();
      o.combinedPdf = true;
      o.perRecordFiles = false;
      jobIds.add(ODBulkRun.start(t.Id, null, ids, null, o));
      Assert.areEqual(
        ODBatchGenerate.scopeFor(null, o),
        ODBulkRun.startedScope
      );
    }
    for (Id jobId : jobIds) {
      abort(jobId);
    }
  }

  @IsTest
  static void startsOneBatchJobForConsolidatedOutput() {
    Id jobId;
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(10);
      List<Id> ids = accountIds(100);
      ODBatchGenerate.Options zip = new ODBatchGenerate.Options();
      zip.zip = true;
      jobId = ODBulkRun.start(template().Id, ids, zip);
      assertBatchStarted(jobId);
    }
    abort(jobId);
  }

  @IsTest
  static void startsOneBatchJobWhenSlicesWouldBeTooLarge() {
    Id jobId;
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(2);
      List<Id> ids = accountIds(2 * ODBulkRun.MAX_SLICE_RECORDS + 1);
      jobId = ODBulkRun.start(template().Id, ids);
      assertBatchStarted(jobId);
    }
    abort(jobId);
  }

  @IsTest
  static void slicesGenerateForATemplateGivenByName() {
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(2);
      List<Id> ids = accountIds(50);
      template();
      Test.startTest();
      Id first = ODBulkRun.start(null, 'Bulk run', ids, 100, null);
      Assert.areEqual(2, Limits.getQueueableJobs());
      Test.stopTest();
      Assert.areEqual(
        'ODGenerationJob',
        [SELECT ApexClass.Name FROM AsyncApexJob WHERE Id = :first]
        .ApexClass.Name
      );
      Assert.areEqual(
        50,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded'
        ]
      );
    }
  }

  @IsTest
  static void oneBatchJobTakesTheTemplateNameAndScope() {
    Id jobId;
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(1);
      List<Id> ids = accountIds(3);
      template();
      Test.startTest();
      jobId = ODBulkRun.start(null, 'Bulk run', ids, 100, null);
      Test.stopTest();
      assertBatchStarted(jobId);
      Assert.areEqual(
        3,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded'
        ]
      );
    }
  }

  @IsTest
  static void refusesBadOptionsBeforeAnyJobStarts() {
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(3);
      List<Id> ids = accountIds(75);
      ODBatchGenerate.Options noFiles = new ODBatchGenerate.Options();
      noFiles.perRecordFiles = false;
      try {
        ODBulkRun.start(template().Id, ids, noFiles);
        Assert.fail('expected an ODException');
      } catch (ODException e) {
        Assert.isTrue(
          e.getMessage().contains('needs a combined PDF'),
          e.getMessage()
        );
      }
      Assert.areEqual(0, jobs('Queueable'));
      Assert.areEqual(0, jobs('BatchApex'));
    }
  }

  @IsTest
  static void startsOneBatchJobBelowTwoSlices() {
    Id jobId;
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(10);
      List<Id> ids = accountIds(49);
      jobId = ODBulkRun.start(template().Id, ids);
      assertBatchStarted(jobId);
    }
    abort(jobId);
  }
}
