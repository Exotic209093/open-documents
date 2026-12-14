@IsTest
private class ODRecordSearchTest {
  @IsTest
  static void escapesReservedCharactersAndBuildsTheFindExpression() {
    System.runAs(ODTestFactory.adminUser()) {
      // SOSL escapes (\&) are escaped again for the string literal (\\&); the quote becomes \\\'.
      Assert.areEqual(
        'O\\\\\\\'Brien \\\\& Co\\\\-op',
        ODRecordSearch.escape('O\'Brien & Co-op')
      );
      Assert.areEqual(
        'a\\\\*b\\\\?\\\\(c\\\\)\\\\\\\\',
        ODRecordSearch.escape('a*b?(c)\\')
      );
      Assert.areEqual(
        '(acme* AND corp*) OR (x) OR (Smith* AND Jones*)',
        ODRecordSearch.findExpression(
          new List<String>{
            ' acme   corp ',
            'x',
            '  ',
            null,
            'Smith & Jones',
            '& -'
          }
        )
      );
      Assert.areEqual('', ODRecordSearch.findExpression(null));
      Assert.isTrue(
        ODRecordSearch.search(
            'Account',
            new List<String>{ 'Id' },
            new List<String>{ '%& ++' },
            ODRecordSearch.SCOPE_NAME,
            5
          )
          .isEmpty(),
        'punctuation only: no search'
      );
    }
  }

  @IsTest
  static void searchesInUserModeAndSortsInApex() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = new List<Account>{
        new Account(Name = 'beta', NumberOfEmployees = 5),
        new Account(Name = 'Alpha', NumberOfEmployees = 50),
        new Account(Name = 'Gamma')
      };
      insert accs;
      Test.setFixedSearchResults(
        new List<Id>{ accs[0].Id, accs[1].Id, accs[2].Id }
      );
      List<SObject> rows = ODRecordSearch.search(
        'Account',
        new List<String>{ 'Id', 'Name', 'NumberOfEmployees', 'CreatedDate' },
        new List<String>{ 'alpha', 'beta' },
        ODRecordSearch.SCOPE_NAME,
        null
      );
      Assert.areEqual(3, rows.size(), 'fixed results in tests');
      Assert.areEqual(1, Limits.getSoslQueries());

      ODRecordSearch.sortBy(rows, 'Name', false);
      Assert.areEqual('Alpha', rows[0].get('Name'));
      Assert.areEqual('beta', rows[1].get('Name'));
      ODRecordSearch.sortBy(rows, 'NumberOfEmployees', true);
      Assert.areEqual(50, rows[0].get('NumberOfEmployees'));
      Assert.isNull(rows[2].get('NumberOfEmployees'), 'blanks last');
      ODRecordSearch.sortBy(rows, 'CreatedDate', false);
      Assert.areEqual(3, rows.size());

      Assert.isTrue(
        ODRecordSearch.search(
            'Account',
            new List<String>{ 'Id' },
            new List<String>{ ' ' },
            ODRecordSearch.SCOPE_ALL,
            5
          )
          .isEmpty(),
        'no search text, no search'
      );
      Assert.areEqual(1, Limits.getSoslQueries());
    }
  }

  @IsTest
  static void detectsEncryptedFields() {
    System.runAs(ODTestFactory.adminUser()) {
      Schema.DescribeFieldResult phone = Account.Phone.getDescribe();
      Assert.areEqual(phone.isEncrypted(), ODRecordSearch.isEncrypted(phone));
      Assert.isFalse(ODRecordSearch.isEncrypted(null));
      ODRecordSearch.treatAsEncrypted = true;
      Assert.isTrue(ODRecordSearch.isEncrypted(phone));
    }
  }
}
