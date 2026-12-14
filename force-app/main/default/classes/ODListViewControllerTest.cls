@IsTest
private class ODListViewControllerTest {
  @IsTest
  static void opensTheComponentWithTheSelectedRecords() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      ApexPages.StandardSetController ctl = new ApexPages.StandardSetController(
        accs
      );
      ctl.setSelected(new List<Account>{ accs[0], accs[2] });
      Test.setCurrentPage(Page.ODListViewGenerateAccount);
      ODListViewController ext = new ODListViewController(ctl);
      Assert.areEqual('Account', ext.objectApiName);
      Assert.areEqual(2, ext.recordCount);
      Assert.isNull(ext.message);
      Assert.isTrue(
        ext.targetUrl.startsWith(
          '/lightning/cmp/c__odBulkGenerate?c__objectApiName=Account&c__recordIds=' +
            accs[0].Id +
            ',' +
            accs[2].Id
        ),
        ext.targetUrl
      );
      Assert.isTrue(ext.listUrl.startsWith('/lightning/o/Account/list'));
      Assert.areEqual(
        'c__odBulkGenerate',
        ODListViewController.componentName()
      );
    }
  }

  @IsTest
  static void explainsAnEmptySelection() {
    System.runAs(ODTestFactory.adminUser()) {
      ApexPages.StandardSetController ctl = new ApexPages.StandardSetController(
        ODTestFactory.accounts(2)
      );
      ODListViewController ext = new ODListViewController(ctl);
      Assert.areEqual(0, ext.recordCount);
      Assert.isNull(ext.targetUrl);
      Assert.isTrue(ext.message.startsWith('Select at least one record'));
      Assert.areEqual('/lightning/o/Account/list', ext.listUrl);
    }
  }

  @IsTest
  static void refusesMoreThanTheCap() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Opportunity> opps = new List<Opportunity>();
      for (Integer i = 0; i <= ODGenerateController.MAX_BATCH_RECORDS; i++) {
        opps.add(
          new Opportunity(
            Id = Id.valueOf('006' + String.valueOf(i + 1).leftPad(12, '0'))
          )
        );
      }
      ApexPages.StandardSetController ctl = new ApexPages.StandardSetController(
        new List<Opportunity>()
      );
      ctl.setSelected(opps);
      ODListViewController ext = new ODListViewController(ctl);
      Assert.areEqual('Opportunity', ext.objectApiName);
      Assert.isNull(ext.targetUrl);
      Assert.areEqual(
        'Select at most 2,000 records at a time. You selected 2,001.',
        ext.message
      );
    }
  }
}
