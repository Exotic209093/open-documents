/**
 * Data model rollups and computed values (Data Models PR 13): a rollup over a list the document
 * loads anyway is computed from those rows, with no query; otherwise one aggregate query per
 * group of rollups, where a COUNT costs one row per owner. A computed value is a tag expression
 * on the owner's row, usable in helpers like any field (docs/contracts.md, Data models).
 */
@IsTest
private class ODDataRollupTest {
  private static ODDataModel.Definition model(String root, String nodes) {
    return ODDataModel.parse(
      '{"format":1,"root":"' + root + '","nodes":[' + nodes + ']}'
    );
  }

  private static ODQueryPlanner.Plan plan(
    String root,
    String body,
    ODDataModel.Definition m
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    return ODQueryPlanner.plan(root, t.collectFieldPaths(), m);
  }

  private static String render(
    String root,
    String body,
    ODDataModel.Definition m,
    Id recordId
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    ODQueryPlanner.Plan p = ODQueryPlanner.plan(root, t.collectFieldPaths(), m);
    ODDataResolver.Result r = ODDataResolver.resolve(
      p,
      new Set<Id>{ recordId }
    );
    return ODMergeEngine.render(t, r.records.get(recordId)).html;
  }

  private static Account account(String name, Integer contacts) {
    Account a = new Account(Name = name, AnnualRevenue = 1000);
    insert a;
    List<Contact> cs = new List<Contact>();
    for (Integer i = 0; i < contacts; i++) {
      cs.add(
        new Contact(
          AccountId = a.Id,
          LastName = 'C' + String.valueOf(i).leftPad(2, '0'),
          Title = Math.mod(i, 2) == 0 ? 'Manager' : 'Engineer'
        )
      );
    }
    insert cs;
    return a;
  }

  private static void opportunities(Id accountId, List<Decimal> amounts) {
    List<Opportunity> os = new List<Opportunity>();
    for (Integer i = 0; i < amounts.size(); i++) {
      os.add(
        new Opportunity(
          AccountId = accountId,
          Name = 'O' + i,
          StageName = Math.mod(i, 2) == 0 ? 'Closed Won' : 'Prospecting',
          CloseDate = Date.today(),
          Amount = amounts[i]
        )
      );
    }
    insert os;
  }

  private static final String CONTACTS_COUNT =
    '{"id":"c","kind":"children","path":"Contacts","limit":5},' +
    '{"id":"r","kind":"rollup","alias":"ContactCount","of":"c","fn":"count"}';

  @IsTest
  static void aCountCostsOneRowPerGroup() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('Team', 30);
      ODDataModel.Definition m = model('Account', CONTACTS_COUNT);
      ODQueryPlanner.Plan p = plan('Account', '{{ContactCount}}', m);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual(1, p.rollups.size());
      ODQueryPlanner.RollupPlan rp = p.rollups[0];
      Assert.areEqual('contactcount', rp.key);
      Assert.areEqual('Contact', rp.objectName);
      Assert.areEqual('AccountId', rp.groupField);
      Assert.isNull(
        rp.listKey,
        'the list has a limit, so it is counted by a query'
      );
      Assert.areEqual(
        'SELECT AccountId k, COUNT(Id) a0 FROM Contact WHERE AccountId IN :keys GROUP BY AccountId',
        ODQueryPlanner.aggregateSoql(p.rollups, new Map<String, Object>())
      );
      List<ODQueryGraph.Step> steps = ODQueryGraph.compile(p);
      Assert.areEqual(
        ODQueryGraph.KIND_AGGREGATE,
        steps[steps.size() - 1].kind
      );
      ODBudget.Estimate e = ODBudget.estimate(p, 1, false);
      Assert.areEqual(2, e.queries);
      Assert.areEqual(2, e.rowsLikely, 'the record and one counted row');

      Integer q0 = Limits.getQueries();
      Integer rows0 = Limits.getQueryRows();
      Assert.areEqual('30', render('Account', '{{ContactCount}}', m, a.Id));
      Assert.areEqual(
        2,
        Limits.getQueries() - q0,
        'the record, then the count'
      );
      Assert.areEqual(
        2,
        Limits.getQueryRows() - rows0,
        'one row for the record, one for its group'
      );
    }
  }

  @IsTest
  static void anOwnerWithNoRowsCountsZero() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('Empty', 0);
      Assert.areEqual(
        '0|',
        render(
          'Account',
          '{{ContactCount}}|{{Biggest}}',
          model(
            'Account',
            CONTACTS_COUNT +
              ',{"id":"o","kind":"children","path":"Opportunities","limit":5},' +
              '{"id":"b","kind":"rollup","alias":"Biggest","of":"o","fn":"max","field":"Amount"}'
          ),
          a.Id
        )
      );
    }
  }

  @IsTest
  static void aSumOverLoadedRowsCostsNoQuery() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('Seller', 0);
      opportunities(a.Id, new List<Decimal>{ 100, 250, 50 });
      ODDataModel.Definition m = model(
        'Account',
        '{"id":"o","kind":"children","path":"Opportunities","sort":[{"field":"Amount","dir":"asc"}]},' +
          '{"id":"t","kind":"rollup","alias":"Total","of":"o","fn":"sum","field":"Amount"},' +
          '{"id":"n","kind":"rollup","alias":"Deals","of":"o","fn":"count"},' +
          '{"id":"v","kind":"rollup","alias":"Average","of":"o","fn":"avg","field":"Amount"},' +
          '{"id":"l","kind":"rollup","alias":"Smallest","of":"o","fn":"min","field":"Amount"}'
      );
      String body = '{{#each Opportunities}}{{Name}};{{/each}}{{Total}}|{{Deals}}|{{Smallest}}|{{number Average 0}}';
      ODQueryPlanner.Plan p = plan('Account', body, m);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      for (ODQueryPlanner.RollupPlan rp : p.rollups) {
        Assert.areEqual('opportunities', rp.listKey, rp.alias);
      }
      for (ODQueryGraph.Step s : ODQueryGraph.compile(p)) {
        Assert.areNotEqual(ODQueryGraph.KIND_AGGREGATE, s.kind);
      }
      Integer q0 = Limits.getQueries();
      Assert.areEqual(
        'O2;O0;O1;400|3|50|133',
        render('Account', body, m, a.Id)
      );
      Assert.areEqual(1, Limits.getQueries() - q0, 'the list query only');

      // Without the list in the template, the sum is one aggregate query.
      q0 = Limits.getQueries();
      Assert.areEqual('400', render('Account', '{{Total}}', m, a.Id));
      Assert.areEqual(2, Limits.getQueries() - q0);
    }
  }

  @IsTest
  static void aComputedValueWorksInHelpers() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('Taxed', 0);
      ODDataModel.Definition m = model(
        'Account',
        '{"id":"x","kind":"computed","alias":"Tax","expr":"(mul AnnualRevenue 0.2)"},' +
        '{"id":"y","kind":"computed","alias":"Gross","expr":"(add AnnualRevenue Tax)"}'
      );
      String body = '{{currency Tax "USD"}}|{{currency Gross "USD"}}';
      ODQueryPlanner.Plan p = plan('Account', body, m);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual(2, p.computed.size());
      Assert.areEqual('tax', p.computed[0].key, 'dependencies come first');
      Assert.isTrue(
        new Set<String>(p.fields).contains('AnnualRevenue'),
        String.valueOf(p.fields)
      );
      ODTemplateCompiler.Template expected = ODTemplateCompiler.compile(
        '{{currency 200 "USD"}}|{{currency 1200 "USD"}}'
      );
      Assert.areEqual(
        ODMergeEngine.render(expected, new Map<String, Object>()).html,
        render('Account', body, m, a.Id)
      );
    }
  }

  @IsTest
  static void aComputedValueCanUseARollup() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('Team', 7);
      ODDataModel.Definition m = model(
        'Account',
        CONTACTS_COUNT +
        ',{"id":"d","kind":"computed","alias":"Seats","expr":"(mul ContactCount 2)"}'
      );
      Assert.areEqual('14', render('Account', '{{Seats}}', m, a.Id));
    }
  }

  @IsTest
  static void aRollupOnALookupCountsItsOwnersRows() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('Team', 4);
      Contact c = [SELECT Id FROM Contact WHERE AccountId = :a.Id LIMIT 1];
      ODDataModel.Definition m = model(
        'Contact',
        '{"id":"p","kind":"parent","path":"Account","nodes":[' +
          '{"id":"c","kind":"children","path":"Contacts","limit":50},' +
          '{"id":"r","kind":"rollup","alias":"ContactCount","of":"c","fn":"count"}]}'
      );
      ODQueryPlanner.Plan p = plan('Contact', '{{Account.ContactCount}}', m);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual('account', p.rollups[0].via);
      Assert.areEqual(
        '4',
        render('Contact', '{{Account.Name}} {{Account.ContactCount}}', m, c.Id)
          .removeStart('Team ')
      );
    }
  }

  @IsTest
  static void aDeeperRollupGroupsByThePathToTheOwner() {
    User admin = ODTestFactory.adminUser();
    // Set up as the test runner (the Standard User can't set every Case field), owned by the
    // admin so they can see the cases.
    Account a = account('Support', 4);
    List<Case> cases = new List<Case>();
    for (Contact c : [SELECT Id FROM Contact WHERE AccountId = :a.Id]) {
      for (String status : new List<String>{ 'New', 'Working' }) {
        cases.add(
          new Case(
            ContactId = c.Id,
            AccountId = a.Id,
            Status = status,
            Origin = 'Phone',
            OwnerId = admin.Id
          )
        );
      }
    }
    insert cases;
    System.runAs(admin) {
      ODDataModel.Definition m = model(
        'Account',
        '{"id":"c","kind":"children","path":"Contacts","limit":10,' +
          '"filter":{"all":[{"field":"Title","op":"eq","value":"Manager"}]},"nodes":[' +
          '{"id":"k","kind":"children","path":"Cases","limit":10,' +
          '"filter":{"all":[{"field":"Status","op":"eq","value":"New"}]}}]},' +
          '{"id":"r","kind":"rollup","alias":"OpenManagerCases","of":"k","fn":"count"}'
      );
      ODQueryPlanner.Plan p = plan('Account', '{{OpenManagerCases}}', m);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      ODQueryPlanner.RollupPlan rp = p.rollups[0];
      Assert.areEqual('Case', rp.objectName);
      Assert.areEqual('Contact.AccountId', rp.groupField);
      Map<String, Object> binds = new Map<String, Object>();
      String soql = ODQueryPlanner.aggregateSoql(p.rollups, binds);
      Assert.isTrue(soql.contains('(Status = :md'), soql);
      Assert.isTrue(soql.contains('(Contact.Title = :md'), soql);
      Assert.isTrue(soql.endsWith('GROUP BY Contact.AccountId'), soql);
      Assert.isTrue(binds.values().contains('Manager'), String.valueOf(binds));
      // Two managers, one New case each.
      Assert.areEqual('2', render('Account', '{{OpenManagerCases}}', m, a.Id));
    }
  }

  @IsTest
  static void aLimitedRollupSummarisesTheLoadedRows() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('Team', 6);
      ODDataModel.Definition m = model(
        'Account',
        '{"id":"c","kind":"children","path":"Contacts","limit":2,"sort":[{"field":"LastName","dir":"asc"}]},' +
        '{"id":"r","kind":"rollup","alias":"Shown","of":"c","fn":"count","limited":true}'
      );
      ODQueryPlanner.Plan p = plan('Account', '{{Shown}}', m);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual('contacts', p.rollups[0].listKey);
      Assert.areEqual(
        1,
        p.children.size(),
        'the list is loaded for the rollup'
      );
      Integer q0 = Limits.getQueries();
      Assert.areEqual('2', render('Account', '{{Shown}}', m, a.Id));
      Assert.areEqual(1, Limits.getQueries() - q0);
    }
  }

  @IsTest
  static void aRollupThatCantBeComputedIsBlankWithAWarning() {
    System.runAs(ODTestFactory.adminUser()) {
      account('Team', 1);
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Broken}}',
        model(
          'Account',
          '{"id":"c","kind":"children","path":"Contacts","limit":5},' +
          '{"id":"r","kind":"rollup","alias":"Broken","of":"c","fn":"sum","field":"Nope__x"}'
        )
      );
      Assert.isNull(p.rollups);
      Assert.isTrue(
        String.join(p.warnings, ' ').contains('"Broken" can\'t be computed'),
        String.valueOf(p.warnings)
      );
    }
  }

  @IsTest
  static void generationReadsRollupsFromTheStoredPlan() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('Team', 3);
      String body = '{{Name}}:{{ContactCount}}|{{Seats}}';
      ODDataModel.Definition m = model(
        'Account',
        CONTACTS_COUNT +
        ',{"id":"d","kind":"computed","alias":"Seats","expr":"(mul ContactCount 2)"}'
      );
      ODQueryPlanner.Plan p = plan('Account', body, m);
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Stored',
        'Account',
        body
      );
      Document_Template_Version__c v = new Document_Template_Version__c(
        Template__c = t.Id,
        Version_Number__c = 2,
        Status__c = 'Published',
        Body_Html__c = body,
        Query_Tree__c = JSON.serialize(p)
      );
      // A stored rollup with a name the planner would never write is planned again.
      p.rollups[0].groupField = 'AccountId) FROM Contact --';
      Document_Template_Version__c bad = v.clone();
      bad.Version_Number__c = 3;
      bad.Query_Tree__c = JSON.serialize(p);
      insert new List<Document_Template_Version__c>{ v, bad };
      Map<Id, ODMergeService.Source> srcs = ODMergeService.loadVersions(
        new Set<Id>{ v.Id, bad.Id }
      );
      String stored = ODMergeService.mergeMany(
          srcs.get(v.Id),
          new List<Id>{ a.Id }
        )
        .get(a.Id)
        .html;
      Assert.isTrue(
        stored.contains('Team:3|6'),
        stored.substringAfter('<body>')
      );
      String replanned = ODMergeService.mergeMany(
          srcs.get(bad.Id),
          new List<Id>{ a.Id }
        )
        .get(a.Id)
        .html;
      Assert.isTrue(
        replanned.contains('Team:|'),
        replanned.substringAfter('<body>')
      );
      // A caller's plan with rollups (draft preview) is planned again, without the model.
      ODMergeService.MergeResult draft = ODMergeService.mergeDraft(
        body,
        '',
        'Account',
        a.Id,
        JSON.serialize(plan('Account', body, m))
      );
      Assert.isFalse(draft.html.contains('Team:3'), draft.html);
    }
  }

  @IsTest
  static void rollupOfLoadedRowsHandlesEveryFunction() {
    List<Object> rows = new List<Object>{
      new Map<String, Object>{
        'amount' => 5,
        'd' => Date.newInstance(2026, 1, 2)
      },
      new Map<String, Object>{
        'amount' => 2.5,
        'd' => Date.newInstance(2025, 1, 2)
      },
      new Map<String, Object>{ 'amount' => null }
    };
    List<String> amount = new List<String>{ 'amount' };
    List<String> d = new List<String>{ 'd' };
    Assert.areEqual(3, ODDataResolver.rollupOf(rows, 'count', null));
    Assert.areEqual(
      7.5,
      (Decimal) ODDataResolver.rollupOf(rows, 'sum', amount)
    );
    Assert.areEqual(
      3.75,
      (Decimal) ODDataResolver.rollupOf(rows, 'avg', amount)
    );
    Assert.areEqual(2.5, ODDataResolver.rollupOf(rows, 'min', amount));
    Assert.areEqual(
      Date.newInstance(2026, 1, 2),
      ODDataResolver.rollupOf(rows, 'max', d)
    );
    Assert.areEqual(0, (Decimal) ODDataResolver.rollupOf(null, 'sum', amount));
    Assert.isNull(ODDataResolver.rollupOf(new List<Object>(), 'avg', amount));
  }
}
