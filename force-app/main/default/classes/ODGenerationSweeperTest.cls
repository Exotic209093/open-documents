@IsTest
private class ODGenerationSweeperTest {
  private static Document_Generation__c queued(
    Id templateId,
    Id recordId,
    Integer minutesAgo,
    Boolean withRequest
  ) {
    ODGenerationService.Request r = new ODGenerationService.Request();
    r.templateId = templateId;
    r.recordId = recordId;
    r.fileName = 'Swept ' + minutesAgo;
    Document_Generation__c g = new Document_Generation__c(
      Status__c = 'Queued',
      Renderer__c = 'Native',
      Record_Id__c = recordId,
      Request_Json__c = withRequest ? JSON.serialize(r, true) : null
    );
    insert g;
    Test.setCreatedDate(g.Id, Datetime.now().addMinutes(-minutesAgo));
    return g;
  }

  private static String status(Id generationId) {
    return [
      SELECT Status__c
      FROM Document_Generation__c
      WHERE Id = :generationId
    ]
    .Status__c;
  }

  @IsTest
  static void requeuesStuckQueuedRowsOlderThanTheThreshold() {
    User admin = ODTestFactory.adminUser();
    Document_Generation__c stuck;
    Document_Generation__c fresh;
    Document_Generation__c tooOld;
    Document_Generation__c noRequest;
    System.runAs(admin) {
      Account a = new Account(Name = 'Sweep Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Sweep',
        'Account',
        '{{Name}}'
      );
      stuck = queued(t.Id, a.Id, 30, true);
      fresh = queued(t.Id, a.Id, 2, true);
      tooOld = queued(t.Id, a.Id, 180, true);
      noRequest = queued(t.Id, a.Id, 30, false);
    }
    System.runAs(ODTestFactory.basicUser()) {
      // Rows the running user can't see are skipped (user mode).
      Assert.areEqual(0, new ODGenerationSweeper().sweep());
    }
    System.runAs(admin) {
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      Assert.areEqual(1, new ODGenerationSweeper(10).sweep());
      Id job = ODGenerationService.jobId(
        [SELECT Job_Id__c FROM Document_Generation__c WHERE Id = :stuck.Id]
      );
      Assert.isNotNull(job, 'the new job is recorded');
      Assert.areEqual(
        0,
        new ODGenerationSweeper(10).sweep(),
        'a row whose job is pending is left alone'
      );
      Test.stopTest();

      Assert.areEqual('Succeeded', status(stuck.Id));
      Assert.areEqual('Queued', status(fresh.Id), 'younger than the threshold');
      Assert.areEqual(
        'Queued',
        status(tooOld.Id),
        'past Abandoned After Minutes: left for the maintenance job'
      );
      Assert.areEqual('Queued', status(noRequest.Id), 'nothing to restart');
      Id fileId = [
        SELECT Output_File_Id__c
        FROM Document_Generation__c
        WHERE Id = :stuck.Id
      ]
      .Output_File_Id__c;
      Assert.areEqual(
        'Swept 30',
        [SELECT Title FROM ContentDocument WHERE Id = :fileId].Title,
        'the stored file name is kept'
      );
    }
  }

  @IsTest
  static void runsAsAScheduledJob() {
    System.runAs(ODTestFactory.adminUser()) {
      Test.startTest();
      String jobId = System.schedule(
        'OD sweeper test',
        '0 0 * * * ?',
        new ODGenerationSweeper(0)
      );
      new ODGenerationSweeper(null).execute(null);
      Test.stopTest();
      Assert.isNotNull(jobId);
    }
  }
}
