@IsTest
private class ODBatchGenerateTest {
  @IsTest
  static void generatesForEveryRecord() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      Document_Template__c t = ODTestFactory.template(
        'Batch',
        'Account',
        '<p>{{Name}}</p>'
      );
      List<Id> ids = new List<Id>(new Map<Id, Account>(accs).keySet());
      Test.startTest();
      Id jobId = ODBatchGenerate.run(t.Id, ids, 50);
      Test.stopTest();
      Assert.isNotNull(jobId);
      Assert.areEqual(
        3,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded' AND Renderer__c = 'Native'
        ]
      );
      Assert.areEqual(
        'Completed',
        [SELECT Status FROM AsyncApexJob WHERE Id = :jobId].Status
      );
    }
  }

  @IsTest
  static void byTemplateNameCountsFailures() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      ODTestFactory.template('Named batch', 'Account', '{{Name}}');
      Contact wrongType = new Contact(LastName = 'Wrong');
      insert wrongType;
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODBatchGenerate job = new ODBatchGenerate(
        'Named batch',
        new List<Id>{ accs[0].Id, accs[1].Id, wrongType.Id }
      );
      Test.startTest();
      Database.executeBatch(job, 20);
      Test.stopTest();
      Assert.areEqual(
        2,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded'
        ]
      );
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM Document_Generation__c WHERE Status__c = 'Failed']
      );
    }
  }

  @IsTest
  static void clampsScope() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        ODBatchGenerate.DEFAULT_SCOPE,
        ODBatchGenerate.clampScope(null)
      );
      Assert.areEqual(1, ODBatchGenerate.clampScope(0));
      Assert.areEqual(20, ODBatchGenerate.clampScope(500));
      Assert.areEqual(7, ODBatchGenerate.clampScope(7));
      ODBatchGenerate empty = new ODBatchGenerate((Id) null, null);
      Assert.isNotNull(empty.start(null));
      empty.finish(null);
      Assert.areEqual(0, empty.succeeded);
    }
  }
}
