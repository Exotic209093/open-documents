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
