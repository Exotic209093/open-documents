@IsTest
private class ODFindRecordsActionTest {
  private static ODFindRecordsAction.Input input(
    String objectApiName,
    String searchText,
    Integer limitSize
  ) {
    ODFindRecordsAction.Input i = new ODFindRecordsAction.Input();
    i.objectApiName = objectApiName;
    i.searchText = searchText;
    i.limitSize = limitSize;
    return i;
  }

  @IsTest
  static void findsByNameSortedAndLimited() {
    System.runAs(ODTestFactory.adminUser()) {
      insert new List<Account>{
        new Account(Name = 'Acme North'),
        new Account(Name = 'Acme East'),
        new Account(Name = 'ACME West'),
        new Account(Name = 'Other Co')
      };
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(
        new List<ODFindRecordsAction.Input>{
          input('Account', ' acme ', null),
          input('account', 'acme', 2),
          input('Account', 'Nothing Like This', 50)
        }
      );
      Assert.areEqual(3, outs[0].matches.size());
      Assert.areEqual('Acme East', outs[0].matches[0].name);
      Assert.areEqual('Account', outs[0].matches[0].objectApiName);
      Assert.areEqual(outs[0].matches[0].recordId, outs[0].recordIds[0]);
      Assert.isTrue(
        outs[0].message.startsWith('Found 3 Account records'),
        outs[0].message
      );
      Assert.areEqual(2, outs[1].matches.size());
      Assert.areEqual(0, outs[2].matches.size());
      Assert.isTrue(
        outs[2].message.startsWith('No Account records match'),
        outs[2].message
      );
    }
  }

  @IsTest
  static void bulkTwoHundredRequestsShareQueries() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = new List<Account>();
      for (Integer i = 0; i < 200; i++) {
        accs.add(
          new Account(Name = 'Bulk Find ' + String.valueOf(i).leftPad(3, '0'))
        );
      }
      insert accs;
      List<ODFindRecordsAction.Input> inputs = new List<ODFindRecordsAction.Input>();
      for (Integer i = 0; i < 200; i++) {
        inputs.add(
          input('Account', 'Find ' + String.valueOf(i).leftPad(3, '0'), 1)
        );
      }
      Integer q0 = Limits.getQueries();
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(inputs);
      Integer queries = Limits.getQueries() - q0;
      Assert.areEqual(200, outs.size());
      for (Integer i = 0; i < 200; i++) {
        Assert.areEqual(1, outs[i].matches.size(), outs[i].message);
        Assert.areEqual(accs[i].Id, outs[i].matches[0].recordId);
        Assert.isTrue(
          outs[i].message.contains('1 Account record '),
          outs[i].message
        );
      }
      Assert.areEqual(10, queries, '20 search texts per query');
    }
  }

  @IsTest
  static void twoTextsShareOneQuery() {
    System.runAs(ODTestFactory.adminUser()) {
      insert new List<Account>{
        new Account(Name = 'Alpha'),
        new Account(Name = 'Beta')
      };
      Integer q0 = Limits.getQueries();
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(
        new List<ODFindRecordsAction.Input>{
          input('Account', 'Alpha', null),
          input('Account', 'Beta', null)
        }
      );
      Assert.areEqual(1, Limits.getQueries() - q0);
      Assert.areEqual('Alpha', outs[0].matches[0].name);
      Assert.areEqual('Beta', outs[1].matches[0].name);
    }
  }

  @IsTest
  static void casesMatchNumberAndSubject() {
    System.runAs(ODTestFactory.adminUser()) {
      Case c = new Case(
        Subject = 'Printer on fire',
        Status = 'New',
        Origin = 'Phone'
      );
      insert c;
      String num = [SELECT CaseNumber FROM Case WHERE Id = :c.Id].CaseNumber;
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(
        new List<ODFindRecordsAction.Input>{
          input('Case', 'printer', null),
          input('Case', num, null)
        }
      );
      Assert.areEqual(c.Id, outs[0].matches[0].recordId, outs[0].message);
      Assert.areEqual(num + ' Printer on fire', outs[0].matches[0].name);
      Assert.areEqual(c.Id, outs[1].matches[0].recordId, outs[1].message);
    }
  }

  @IsTest
  static void wildcardsMatchLiterally() {
    System.runAs(ODTestFactory.adminUser()) {
      insert new List<Account>{
        new Account(Name = '100% Cotton'),
        new Account(Name = 'A_B'),
        new Account(Name = 'AxB')
      };
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(
        new List<ODFindRecordsAction.Input>{
          input('Account', '%', null),
          input('Account', 'A_B', null)
        }
      );
      Assert.areEqual(
        1,
        outs[0].matches.size(),
        String.valueOf(outs[0].matches)
      );
      Assert.areEqual('100% Cotton', outs[0].matches[0].name);
      Assert.areEqual(1, outs[1].matches.size());
      Assert.areEqual('A_B', outs[1].matches[0].name);
      Assert.areEqual(
        'a\\%b\\_c\\\\',
        ODFindRecordsAction.escapeLike('a%b_c\\')
      );
    }
  }

  @IsTest
  static void rejectsMissingInputAndUnreadableObjects() {
    User noAccounts = ODTestFactory.user(new List<String>(), null, null);
    System.runAs(noAccounts) {
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(
        new List<ODFindRecordsAction.Input>{
          input('Account', 'Acme', null),
          input('No_Such_Object__c', 'x', null),
          input(' ', 'x', null),
          input('Account', '  ', null),
          null,
          input('Document_Setup_Status__c', 'x', null)
        }
      );
      Assert.isTrue(outs[0].message.contains('can\'t search'), outs[0].message);
      Assert.isTrue(
        outs[1].message.contains('does not exist'),
        outs[1].message
      );
      Assert.isTrue(outs[2].message.contains('API name'), outs[2].message);
      Assert.isTrue(
        outs[3].message.contains('text to search'),
        outs[3].message
      );
      Assert.isTrue(outs[4].message.contains('API name'), outs[4].message);
      Assert.isTrue(outs[5].message.contains('can\'t search'), outs[5].message);
      for (ODFindRecordsAction.Output o : outs) {
        Assert.isTrue(o.matches.isEmpty());
      }
    }
  }
}
