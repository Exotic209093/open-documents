@IsTest
private class ODFindTemplatesActionTest {
  @IsTest
  static void findsActiveTemplatesByObjectRecordAndText() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Find Co');
      insert a;
      Document_Template__c inv = ODTestFactory.template(
        'Invoice',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(
        Id = inv.Id,
        Description__c = 'Monthly invoice\nwith totals'
      );
      ODTestFactory.template('Statement', 'Account', '{{Name}}');
      ODTestFactory.draftTemplate('Draft', 'Account', '{{Name}}');
      ODTestFactory.template('Letter', 'Contact', '{{Name}}');

      ODFindTemplatesAction.Input byObject = new ODFindTemplatesAction.Input();
      byObject.objectApiName = ' account ';
      ODFindTemplatesAction.Input byRecord = new ODFindTemplatesAction.Input();
      byRecord.recordId = a.Id;
      byRecord.searchText = 'MONTHLY';
      ODFindTemplatesAction.Input none = new ODFindTemplatesAction.Input();
      none.objectApiName = 'Case';
      ODFindTemplatesAction.Input empty = new ODFindTemplatesAction.Input();

      List<ODFindTemplatesAction.Output> outs = ODFindTemplatesAction.find(
        new List<ODFindTemplatesAction.Input>{
          byObject,
          byRecord,
          none,
          empty,
          null
        }
      );
      Assert.areEqual(
        new List<String>{ 'Invoice', 'Statement' },
        outs[0].templateNames
      );
      Assert.areEqual(2, outs[0].count);
      Assert.areEqual(inv.Id, outs[0].templateIds[0]);
      Assert.isTrue(
        outs[0]
          .summary.startsWith(
            'Invoice [HTML, PDF]: Monthly invoice with totals'
          ),
        outs[0].summary
      );
      Assert.areEqual(new List<String>{ 'Invoice' }, outs[1].templateNames);
      Assert.areEqual(0, outs[2].count);
      Assert.isTrue(outs[2].summary.contains('No active templates for Case'));
      Assert.isTrue(outs[3].summary.contains('Provide an object API name'));
      Assert.areEqual(0, outs[4].count);
    }
  }
}
