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

  /**
   * SOSL returns nothing in tests unless results are fixed. Searches on encrypted names use SOSL,
   * so tests fix the candidate rows; the action still filters them by the search text.
   */
  private static void fixSearch(List<SObject> rows) {
    List<Id> ids = new List<Id>();
    for (SObject r : rows) {
      ids.add(r.Id);
    }
    Test.setFixedSearchResults(ids);
  }

  @IsTest
  static void findsByNameSortedAndLimited() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = new List<Account>{
        new Account(Name = 'Acme North'),
        new Account(Name = 'Acme East'),
        new Account(Name = 'ACME West'),
        new Account(Name = 'Other Co')
      };
      insert accs;
      fixSearch(accs);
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
      fixSearch(accs);
      List<ODFindRecordsAction.Input> inputs = new List<ODFindRecordsAction.Input>();
      for (Integer i = 0; i < 200; i++) {
        inputs.add(
          input('Account', 'Find ' + String.valueOf(i).leftPad(3, '0'), 1)
        );
      }
      Integer q0 = Limits.getQueries() + Limits.getSoslQueries();
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(inputs);
      Integer queries = Limits.getQueries() + Limits.getSoslQueries() - q0;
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
      List<Account> accs = new List<Account>{
        new Account(Name = 'Alpha'),
        new Account(Name = 'Beta')
      };
      insert accs;
      fixSearch(accs);
      Integer q0 = Limits.getQueries() + Limits.getSoslQueries();
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(
        new List<ODFindRecordsAction.Input>{
          input('Account', 'Alpha', null),
          input('Account', 'Beta', null)
        }
      );
      Assert.areEqual(1, Limits.getQueries() + Limits.getSoslQueries() - q0);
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
      fixSearch(new List<Case>{ c });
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
      List<Account> accs = new List<Account>{
        new Account(Name = '100% Cotton'),
        new Account(Name = 'A_B'),
        new Account(Name = 'AxB')
      };
      insert accs;
      fixSearch(accs);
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
  static void encryptedNamesAreSearchedWithSoslAndSortedInApex() {
    System.runAs(ODTestFactory.adminUser()) {
      ODRecordSearch.treatAsEncrypted = true;
      List<Account> accs = new List<Account>{
        new Account(Name = 'Zeta Acme'),
        new Account(Name = 'acme Beta'),
        new Account(Name = 'Acme Alpha'),
        new Account(Name = 'Unrelated')
      };
      insert accs;
      fixSearch(accs);
      Integer soql0 = Limits.getQueries();
      Integer sosl0 = Limits.getSoslQueries();
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(
        new List<ODFindRecordsAction.Input>{
          input('Account', 'acme', null),
          input('Account', 'Unrelated', null),
          input('Account', 'acme', 2)
        }
      );
      Assert.areEqual(0, Limits.getQueries() - soql0, 'no SOQL on the name');
      Assert.areEqual(1, Limits.getSoslQueries() - sosl0, 'one shared search');
      List<String> names = new List<String>();
      for (ODFindRecordsAction.Match m : outs[0].matches) {
        names.add(m.name);
      }
      Assert.areEqual(
        'Acme Alpha|acme Beta|Zeta Acme',
        String.join(names, '|'),
        'filtered by the text and sorted by name in Apex'
      );
      Assert.areEqual(1, outs[1].matches.size());
      Assert.areEqual(accs[3].Id, outs[1].recordIds[0]);
      Assert.areEqual(2, outs[2].matches.size());
      Assert.isTrue(
        outs[0].message.startsWith('Found 3 Account records'),
        outs[0].message
      );
    }
  }

  @IsTest
  static void encryptedCaseSubjectsAreSearchedWithSosl() {
    System.runAs(ODTestFactory.adminUser()) {
      ODRecordSearch.treatAsEncrypted = true;
      List<Case> cs = new List<Case>{
        new Case(Subject = 'Printer jammed', Status = 'New', Origin = 'Web'),
        new Case(Subject = 'Login fails', Status = 'New', Origin = 'Web')
      };
      insert cs;
      fixSearch(cs);
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(
        new List<ODFindRecordsAction.Input>{
          input('Case', 'printer', null),
          input('Case', 'nothing here', null)
        }
      );
      Assert.areEqual(1, outs[0].matches.size(), outs[0].message);
      Assert.areEqual(cs[0].Id, outs[0].recordIds[0]);
      Assert.isTrue(
        outs[0].matches[0].name.endsWith(' Printer jammed'),
        outs[0].matches[0].name
      );
      Assert.isTrue(outs[1].matches.isEmpty());
    }
  }

  @IsTest
  static void manyEncryptedSearchTextsStayWithinTheSoslLimit() {
    System.runAs(ODTestFactory.adminUser()) {
      ODRecordSearch.treatAsEncrypted = true;
      List<Account> accs = new List<Account>();
      for (Integer i = 0; i < 30; i++) {
        accs.add(
          new Account(Name = 'Many ' + String.valueOf(i).leftPad(3, '0'))
        );
      }
      insert accs;
      fixSearch(accs);
      List<ODFindRecordsAction.Input> inputs = new List<ODFindRecordsAction.Input>();
      for (Integer i = 0; i < 500; i++) {
        inputs.add(
          input('Account', 'Many ' + String.valueOf(i).leftPad(3, '0'), 1)
        );
      }
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(inputs);
      Assert.isTrue(Limits.getSoslQueries() <= Limits.getLimitSoslQueries());
      Assert.areEqual(accs[29].Id, outs[29].recordIds[0]);
      Assert.isTrue(outs[30].matches.isEmpty());
    }
  }

  @IsTest
  static void encryptedObjectsShareTheSoslLimit() {
    System.runAs(ODTestFactory.adminUser()) {
      ODRecordSearch.treatAsEncrypted = true;
      List<Account> accs = new List<Account>();
      for (Integer i = 0; i < 30; i++) {
        accs.add(
          new Account(Name = 'Many ' + String.valueOf(i).leftPad(3, '0'))
        );
      }
      insert accs;
      Contact con = new Contact(LastName = 'Shared', AccountId = accs[0].Id);
      insert con;
      List<SObject> rows = new List<SObject>();
      rows.addAll(accs);
      rows.add(con);
      fixSearch(rows);
      // Account first with more texts than 20 queries hold at 20 each, then Contact.
      List<ODFindRecordsAction.Input> inputs = new List<ODFindRecordsAction.Input>();
      for (Integer i = 0; i < 500; i++) {
        inputs.add(
          input('Account', 'Many ' + String.valueOf(i).leftPad(3, '0'), 1)
        );
      }
      inputs.add(input('Contact', 'shared', null));
      Integer sosl0 = Limits.getSoslQueries();
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(inputs);
      Assert.isTrue(
        Limits.getSoslQueries() - sosl0 <= Limits.getLimitSoslQueries(),
        'SOSL queries: ' + Limits.getSoslQueries()
      );
      Assert.areEqual(accs[0].Id, outs[0].recordIds[0], outs[0].message);
      Assert.areEqual(accs[29].Id, outs[29].recordIds[0], outs[29].message);
      Assert.areEqual(1, outs[500].matches.size(), outs[500].message);
      Assert.areEqual(con.Id, outs[500].recordIds[0]);
    }
  }

  @IsTest
  static void noSoslLeftReturnsAMessage() {
    System.runAs(ODTestFactory.adminUser()) {
      ODRecordSearch.treatAsEncrypted = true;
      Account acc = new Account(Name = 'Spent');
      insert acc;
      fixSearch(new List<SObject>{ acc });
      Integer left = Limits.getLimitSoslQueries() - Limits.getSoslQueries();
      for (Integer i = 0; i < left - 1; i++) {
        Search.query('FIND \'spent\' IN NAME FIELDS RETURNING Account(Id)');
      }
      List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(
        new List<ODFindRecordsAction.Input>{
          input('Account', 'spent', null),
          input('Contact', 'spent', null)
        }
      );
      Assert.areEqual(
        Limits.getLimitSoslQueries(),
        Limits.getSoslQueries(),
        'the last query went to the first object'
      );
      Assert.areEqual(acc.Id, outs[0].recordIds[0], outs[0].message);
      Assert.isTrue(outs[1].matches.isEmpty());
      Assert.isTrue(outs[1].message.startsWith('Too many'), outs[1].message);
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
