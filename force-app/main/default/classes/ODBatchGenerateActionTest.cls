@IsTest
private class ODBatchGenerateActionTest {
  @IsTest
  static void startsARunWithConsolidatedOutput() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      ODTestFactory.template('Bulk letter', 'Account', '<p>{{Name}}</p>');
      ODBatchGenerateAction.Input i = new ODBatchGenerateAction.Input();
      i.templateName = 'Bulk letter';
      i.recordIds = new List<Id>{ accs[0].Id, accs[1].Id };
      i.zip = true;
      i.combinedPdf = true;
      i.fileName = 'Letters';
      i.batchSize = 50;
      Test.startTest();
      List<ODBatchGenerateAction.Output> outs = ODBatchGenerateAction.start(
        new List<ODBatchGenerateAction.Input>{ i }
      );
      Test.stopTest();
      Assert.isTrue(outs[0].success, outs[0].message);
      Assert.isNotNull(outs[0].jobId);
      Assert.isTrue(
        outs[0].message.contains('a ZIP and a combined PDF'),
        outs[0].message
      );
      Assert.areEqual(
        2,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Record_Count__c = 2 AND Status__c = 'Succeeded'
        ]
      );
      Assert.areEqual(
        2,
        [SELECT COUNT() FROM ContentVersion WHERE Title = 'Letters']
      );
    }
  }

  @IsTest
  static void startsACombinedPdfOnlyRun() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      ODTestFactory.template('Print letter', 'Account', '<p>{{Name}}</p>');
      ODBatchGenerateAction.Input i = new ODBatchGenerateAction.Input();
      i.templateName = 'Print letter';
      i.recordIds = new List<Id>{ accs[0].Id, accs[1].Id };
      i.combinedPdf = true;
      i.perRecordFiles = false;
      i.fileName = 'Print letters';
      ODBatchGenerateAction.Input withZip = new ODBatchGenerateAction.Input();
      withZip.templateName = 'Print letter';
      withZip.recordIds = i.recordIds;
      withZip.combinedPdf = true;
      withZip.zip = true;
      withZip.perRecordFiles = false;
      Test.startTest();
      List<ODBatchGenerateAction.Output> outs = ODBatchGenerateAction.start(
        new List<ODBatchGenerateAction.Input>{ i, withZip }
      );
      Test.stopTest();
      Assert.isTrue(outs[0].success, outs[0].message);
      Assert.areEqual(
        'Started building one combined PDF of 2 records in the background.',
        outs[0].message
      );
      Assert.isFalse(outs[1].success);
      Assert.isNull(outs[1].jobId);
      Assert.isTrue(
        outs[1].message.contains('needs a combined PDF and no ZIP'),
        outs[1].message
      );
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM ContentVersion WHERE Title = 'Print letters']
      );
      Assert.areEqual(
        2,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE
            Record_Count__c = NULL
            AND Status__c = 'Succeeded'
            AND Output_File_Id__c = NULL
        ]
      );
    }
  }

  private static void parallelJobs(Integer n) {
    ODSettings.testOverride = new Document_Settings__mdt(
      Bulk_Parallel_Jobs__c = n
    );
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
  static void splitsARunAcrossParallelJobsWhenTheSettingAllows() {
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(3);
      List<Account> accs = ODTestFactory.accounts(75);
      ODTestFactory.template('Bulk letter', 'Account', '<p>{{Name}}</p>');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODBatchGenerateAction.Input i = new ODBatchGenerateAction.Input();
      i.templateName = 'Bulk letter';
      i.recordIds = new List<Id>(new Map<Id, Account>(accs).keySet());
      i.batchSize = 5;
      Test.startTest();
      List<ODBatchGenerateAction.Output> outs = ODBatchGenerateAction.start(
        new List<ODBatchGenerateAction.Input>{ i }
      );
      Test.stopTest();
      Assert.isTrue(outs[0].success, outs[0].message);
      Assert.areEqual(
        'Started generating 75 documents in the background.',
        outs[0].message
      );
      Assert.areEqual(
        'ODGenerationJob',
        [SELECT ApexClass.Name FROM AsyncApexJob WHERE Id = :outs[0].jobId]
        .ApexClass.Name,
        'the first slice job'
      );
      Assert.areEqual(3, jobs('Queueable'));
      Assert.areEqual(0, jobs('BatchApex'));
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

  @IsTest
  static void aZipOrCombinedPdfKeepsTheRunInOneBatchJob() {
    List<Id> jobIds = new List<Id>();
    System.runAs(ODTestFactory.adminUser()) {
      parallelJobs(3);
      List<Account> accs = ODTestFactory.accounts(75);
      Document_Template__c t = ODTestFactory.template(
        'Bulk letter',
        'Account',
        '<p>{{Name}}</p>'
      );
      List<Id> ids = new List<Id>(new Map<Id, Account>(accs).keySet());
      ODBatchGenerateAction.Input zip = new ODBatchGenerateAction.Input();
      zip.templateId = t.Id;
      zip.recordIds = ids;
      zip.zip = true;
      ODBatchGenerateAction.Input combined = new ODBatchGenerateAction.Input();
      combined.templateId = t.Id;
      combined.recordIds = ids;
      combined.combinedPdf = true;
      combined.perRecordFiles = false;
      for (
        ODBatchGenerateAction.Output o : ODBatchGenerateAction.start(
          new List<ODBatchGenerateAction.Input>{ zip, combined }
        )
      ) {
        Assert.isTrue(o.success, o.message);
        Assert.areEqual(
          'ODBatchGenerate',
          [SELECT ApexClass.Name FROM AsyncApexJob WHERE Id = :o.jobId]
          .ApexClass.Name
        );
        jobIds.add(o.jobId);
      }
      Assert.areEqual(0, jobs('Queueable'));
      Assert.areEqual(2, jobs('BatchApex'));
    }
    for (Id jobId : jobIds) {
      System.abortJob(jobId);
    }
  }

  @IsTest
  static void reportsInputProblemsWithoutThrowing() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.template(
        'Plain',
        'Account',
        '<p>{{Name}}</p>'
      );
      Id fake = ODTestFactory.fakeId(Account.SObjectType);
      ODBatchGenerateAction.Input noRecords = new ODBatchGenerateAction.Input();
      noRecords.templateId = t.Id;
      ODBatchGenerateAction.Input noTemplate = new ODBatchGenerateAction.Input();
      noTemplate.recordIds = new List<Id>{ fake };
      ODBatchGenerateAction.Input overCap = new ODBatchGenerateAction.Input();
      overCap.templateId = t.Id;
      overCap.zip = true;
      overCap.recordIds = new List<Id>();
      for (Integer n = 0; n <= ODBatchGenerate.MAX_CONSOLIDATED_RECORDS; n++) {
        overCap.recordIds.add(fake);
      }
      ODBatchGenerateAction.Input plain = new ODBatchGenerateAction.Input();
      plain.templateId = t.Id;
      plain.recordIds = new List<Id>{ fake };
      Test.startTest();
      List<ODBatchGenerateAction.Output> outs = ODBatchGenerateAction.start(
        new List<ODBatchGenerateAction.Input>{
          noRecords,
          noTemplate,
          overCap,
          plain
        }
      );
      Test.stopTest();
      Assert.isFalse(outs[0].success);
      Assert.areEqual('Provide at least one record Id.', outs[0].message);
      Assert.isFalse(outs[1].success);
      Assert.areEqual(
        'Provide a template name or template Id.',
        outs[1].message
      );
      Assert.isFalse(outs[2].success);
      Assert.isNull(outs[2].jobId);
      Assert.isTrue(outs[2].message.contains('at most 500'), outs[2].message);
      Assert.isTrue(outs[3].success, outs[3].message);
      Assert.areEqual(
        'Started generating 1 document in the background.',
        outs[3].message
      );
    }
  }
}
