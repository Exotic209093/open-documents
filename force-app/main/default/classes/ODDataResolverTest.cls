@IsTest
private class ODDataResolverTest {
  private static ODQueryPlanner.Plan plan(String root, String source) {
    return ODQueryPlanner.plan(
      root,
      ODTemplateCompiler.compile(source).collectFieldPaths()
    );
  }

  @IsTest
  static void resolvesMultiLevelTrees() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 2);
      List<Contact> cs = [
        SELECT Id
        FROM Contact
        WHERE AccountId = :a.Id
        ORDER BY LastName
      ];
      insert new List<Case>{
        // Standard User gets "fields inaccessible" when setting Case.AccountId; the Contact supplies the Account.
        new Case(Subject = 'C1', ContactId = cs[0].Id),
        new Case(Subject = 'C2', ContactId = cs[0].Id)
      };
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{BillingAddress.City}}{{Owner.Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}'
      );
      ODDataResolver.Result r = ODDataResolver.resolve(p, new Set<Id>{ a.Id });
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
      Map<String, Object> m = r.records.get(a.Id);
      Assert.areEqual('Account', m.get('@type'));
      Assert.areEqual('Acme', m.get('name'));
      Map<String, Object> addr = (Map<String, Object>) m.get('billingaddress');
      Assert.areEqual('London', addr.get('city'));
      Assert.areEqual('1 High Street, London', addr.get('@display'));
      Assert.areEqual(
        UserInfo.getName(),
        ((Map<String, Object>) m.get('owner')).get('name')
      );
      List<Object> contacts = (List<Object>) m.get('contacts');
      Assert.areEqual(2, contacts.size());
      Integer caseCount = 0;
      for (Object c : contacts) {
        caseCount += ((List<Object>) ((Map<String, Object>) c).get('cases'))
          .size();
      }
      Assert.areEqual(2, caseCount);
      Assert.isTrue(r.queryMs >= 0);

      String html = ODMergeEngine.render(
          ODTemplateCompiler.compile(
            '{{#each Contacts}}{{LastName}}:{{#each Cases}}{{Subject}}{{else}}none{{/each}};{{/each}}'
          ),
          m
        )
        .html;
      Assert.isTrue(html.contains('C1') && html.contains('none'), html);
      Assert.isTrue(ODDataResolver.resolve(p, new Set<Id>()).records.isEmpty());
    }
  }

  @IsTest
  static void keepsEveryChildRowBeyondTheFirstQueryBatch() {
    // Large subquery results arrive in batches of about 1,000 rows. Reading them through
    // getPopulatedFieldsAsMap() after other fields stopped after the first batch.
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Batchy', 1500);
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{Owner.Name}}{{#each Contacts}}{{LastName}}{{Account.Name}}{{/each}}'
      );
      ODDataResolver.Result r = ODDataResolver.resolve(p, new Set<Id>{ a.Id });
      List<Object> contacts = (List<Object>) r.records.get(a.Id)
        .get('contacts');
      Assert.areEqual(1500, contacts.size(), String.valueOf(r.warnings));
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
    }
  }

  @IsTest
  static void capsChildRowsWithWarning() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Big', 5);
      List<Contact> cs = [SELECT Id FROM Contact WHERE AccountId = :a.Id];
      List<Case> cases = new List<Case>();
      for (Integer i = 0; i < 4; i++) {
        cases.add(new Case(Subject = 'S' + i, ContactId = cs[0].Id));
      }
      insert cases;
      ODQueryPlanner.childRowCap = 3;
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}'
      );
      ODDataResolver.Result r = ODDataResolver.resolve(p, new Set<Id>{ a.Id });
      List<Object> contacts = (List<Object>) r.records.get(a.Id)
        .get('contacts');
      Assert.areEqual(3, contacts.size());
      String all = String.join(r.warnings, ' ');
      Assert.isTrue(all.contains('Only the first 3 Contacts rows'), all);
    }
  }

  @IsTest
  static void inaccessibleFieldsAreStrippedWithWarnings() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Phone' },
      null
    );
    Account a = new Account(
      Name = 'Secret',
      Phone = '555',
      Description = 'hidden',
      OwnerId = u.Id
    );
    insert a;
    ODQueryPlanner.Plan p = plan('Account', '{{Name}}{{Phone}}{{Description}}');
    ODDataResolver.Result r;
    System.runAs(u) {
      r = ODDataResolver.resolve(p, new Set<Id>{ a.Id });
    }
    Map<String, Object> m = r.records.get(a.Id);
    Assert.areEqual('Secret', m.get('name'));
    Assert.areEqual('555', m.get('phone'));
    Assert.isFalse(
      m.containsKey('description'),
      'Description must be stripped'
    );
    Assert.isTrue(
      String.join(r.warnings, ' ').contains('Account.Description'),
      String.valueOf(r.warnings)
    );
  }

  @IsTest
  static void convertsLocations() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> m = ODDataResolver.locationMap(
        Location.newInstance(51.5, -0.12)
      );
      Assert.areEqual(51.5, m.get('latitude'));
      Assert.areEqual(-0.12, m.get('longitude'));
      Assert.areEqual('51.5, -0.12', m.get('@display'));
    }
  }

  @IsTest
  static void noObjectAccessThrowsReadableError() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      null,
      null
    );
    Account a = new Account(Name = 'Nope');
    insert a;
    ODQueryPlanner.Plan p = plan('Account', '{{Name}}');
    System.runAs(u) {
      try {
        ODDataResolver.resolve(p, new Set<Id>{ a.Id });
        Assert.fail('expected ODException');
      } catch (ODException e) {
        Assert.isTrue(
          e.getMessage().contains('access to Account'),
          e.getMessage()
        );
      }
    }
  }
}
