/**
 * Data model recursive lists (Data Models PR 14): a self relationship walked up or down to
 * `maxDepth`, as a flat depth-first list whose rows carry `{{@depth}}`. Walking up loads up to
 * five levels per query; every record is loaded once, so a loop in the data ends
 * (docs/contracts.md, Data models).
 */
@IsTest
private class ODDataRecursiveTest {
  private static ODDataModel.Definition model(String root, String nodes) {
    return ODDataModel.parse(
      '{"format":1,"root":"' + root + '","nodes":[' + nodes + ']}'
    );
  }

  private static final String ANCESTORS = '{"id":"a","kind":"recursive","path":"Parent","direction":"up","alias":"Ancestors","maxDepth":20}';
  private static final String TREE = '{"id":"t","kind":"recursive","path":"ChildAccounts","direction":"down","alias":"Tree","maxDepth":20}';
  private static final String UP_LOOP = '{{#each Ancestors}}{{@depth}}:{{Name}};{{/each}}';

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

  /** A0 (top) to A7, each the parent of the next; returns them in that order. */
  private static List<Account> chain() {
    List<Account> out = new List<Account>();
    Id parentId = null;
    for (Integer i = 0; i <= 7; i++) {
      Account a = new Account(
        Name = 'A' + i,
        ParentId = parentId,
        Industry = i <= 1 ? 'Technology' : 'Banking'
      );
      insert a;
      out.add(a);
      parentId = a.Id;
    }
    return out;
  }

  @IsTest
  static void anAccountHierarchyOfDepthSevenResolvesUp() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = chain();
      ODDataModel.Definition m = model('Account', ANCESTORS);
      ODQueryPlanner.Plan p = plan('Account', UP_LOOP, m);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual(1, p.recursives.size());
      ODQueryPlanner.RecursivePlan r = p.recursives[0];
      Assert.areEqual('ancestors', r.key);
      Assert.areEqual('ParentId', r.lookupField);
      Assert.areEqual(5, ODQueryPlanner.recursiveLevels(r));
      String soql = ODQueryPlanner.recursiveSoql(r, new Map<String, Object>());
      Assert.isTrue(
        soql.contains('Parent.Parent.Parent.Parent.Name') &&
        soql.endsWith('FROM Account WHERE Id IN :ids'),
        soql
      );
      Assert.isTrue(
        new Set<String>(p.fields).contains('ParentId'),
        String.valueOf(p.fields)
      );
      Assert.areEqual(5, ODBudget.estimate(p, 1, false).queries);

      Integer q0 = Limits.getQueries();
      Assert.areEqual(
        '1:A6;2:A5;3:A4;4:A3;5:A2;6:A1;7:A0;',
        render('Account', UP_LOOP, m, accounts[7].Id)
      );
      Assert.areEqual(
        3,
        Limits.getQueries() - q0,
        'the record, then five ancestors per query'
      );
      // maxDepth cuts the walk.
      Assert.areEqual(
        '1:A6;2:A5;',
        render(
          'Account',
          UP_LOOP,
          model('Account', ANCESTORS.replace('"maxDepth":20', '"maxDepth":2')),
          accounts[7].Id
        )
      );
      // The top record has no ancestors.
      Assert.areEqual('', render('Account', UP_LOOP, m, accounts[0].Id));
    }
  }

  @IsTest
  static void anAccountHierarchyOfDepthSevenResolvesDown() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = chain();
      Account side = new Account(Name = 'B2', ParentId = accounts[1].Id);
      insert side;
      String body = '{{#each Tree}}{{@depth}}:{{Name}};{{/each}}';
      ODDataModel.Definition m = model('Account', TREE);
      Assert.areEqual(
        '1:A1;2:A2;3:A3;4:A4;5:A5;6:A6;7:A7;2:B2;',
        render('Account', body, m, accounts[0].Id)
      );
      // maxDepth cuts the walk; children come in Id order.
      Assert.areEqual(
        '1:A2;2:A3;1:B2;',
        render(
          'Account',
          body,
          model('Account', TREE.replace('"maxDepth":20', '"maxDepth":2')),
          accounts[1].Id
        )
      );
    }
  }

  @IsTest
  static void aCycleInASelfLookupEnds() {
    System.runAs(ODTestFactory.adminUser()) {
      // Standard self lookups refuse a loop (CIRCULAR_DEPENDENCY) and this package adds no
      // custom one, so the walk is given the looped records a custom lookup could hold: One
      // reports to Two and Two to One.
      Contact c2 = new Contact(LastName = 'Two');
      insert c2;
      Contact c1 = new Contact(LastName = 'One', ReportsToId = c2.Id);
      insert c1;
      ODDataResolver.recursiveRecords = new List<SObject>{
        new Contact(Id = c1.Id, LastName = 'One', ReportsToId = c2.Id),
        new Contact(Id = c2.Id, LastName = 'Two', ReportsToId = c1.Id)
      };
      ODDataModel.Definition m = model(
        'Contact',
        '{"id":"u","kind":"recursive","path":"ReportsTo","direction":"up","alias":"Managers","maxDepth":100}'
      );
      Integer q0 = Limits.getQueries();
      Assert.areEqual(
        'Two;',
        render('Contact', '{{#each Managers}}{{LastName}};{{/each}}', m, c1.Id)
      );
      Assert.areEqual(
        1,
        Limits.getQueries() - q0,
        'only the record is queried'
      );

      // Down: X's parent is R and R's parent is X.
      Account r = new Account(Name = 'R');
      Account x = new Account(Name = 'X');
      insert new List<Account>{ r, x };
      ODDataResolver.recursiveRecords = new List<SObject>{
        new Account(Id = x.Id, Name = 'X', ParentId = r.Id),
        new Account(Id = r.Id, Name = 'R', ParentId = x.Id)
      };
      Assert.areEqual(
        'X;',
        render(
          'Account',
          '{{#each Tree}}{{Name}};{{/each}}',
          model('Account', TREE.replace('"maxDepth":20', '"maxDepth":100')),
          r.Id
        )
      );
    }
  }

  @IsTest
  static void aRecursiveListWorksInsideAListAndPastALookup() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = chain();
      Contact boss = new Contact(LastName = 'Boss', AccountId = accounts[7].Id);
      insert boss;
      Contact mid = new Contact(
        LastName = 'Mid',
        AccountId = accounts[7].Id,
        ReportsToId = boss.Id
      );
      insert mid;
      Contact low = new Contact(
        LastName = 'Low',
        AccountId = accounts[7].Id,
        ReportsToId = mid.Id
      );
      insert low;
      String body = '{{#each Contacts}}{{LastName}}<{{#each Managers}}{{@depth}}{{LastName}}{{/each}}>;{{/each}}';
      ODDataModel.Definition m = model(
        'Account',
        '{"id":"c","kind":"children","path":"Contacts","sort":[{"field":"LastName","dir":"asc"}],"nodes":[' +
        '{"id":"u","kind":"recursive","path":"ReportsTo","direction":"up","alias":"Managers"}]}'
      );
      Assert.areEqual(
        'Boss<>;Low<1Mid2Boss>;Mid<1Boss>;',
        render('Account', body, m, accounts[7].Id)
      );
      // On a contact, its account's ancestors through a parent node.
      ODDataModel.Definition onContact = model(
        'Contact',
        '{"id":"p","kind":"parent","path":"Account","nodes":[' +
          ANCESTORS +
          ']}'
      );
      ODQueryPlanner.Plan p = plan(
        'Contact',
        '{{#each Account.Ancestors}}{{Name}};{{/each}}',
        onContact
      );
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual('account', p.recursives[0].via);
      Assert.areEqual(
        'A6;A5;A4;A3;A2;A1;A0;',
        render(
          'Contact',
          '{{#each Account.Ancestors}}{{Name}};{{/each}}',
          onContact,
          low.Id
        )
      );
    }
  }

  @IsTest
  static void aFilterEndsTheWalkAtARowItLeavesOut() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = chain();
      ODDataModel.Definition m = model(
        'Account',
        TREE.replace(
          '"maxDepth":20',
          '"maxDepth":20,"filter":{"all":[{"field":"Industry","op":"eq","value":"Technology"}]}'
        )
      );
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{#each Tree}}{{Name}};{{/each}}',
        m
      );
      Map<String, Object> binds = new Map<String, Object>();
      String soql = ODQueryPlanner.recursiveSoql(p.recursives[0], binds);
      Assert.isTrue(
        soql.contains(
          'WHERE ParentId IN :ids AND ((Industry = :md0)) ORDER BY Id LIMIT :lim'
        ),
        soql
      );
      Assert.areEqual('Technology', binds.get('md0'));
      Assert.areEqual(
        'A1;',
        render('Account', '{{#each Tree}}{{Name}};{{/each}}', m, accounts[0].Id)
      );
    }
  }

  @IsTest
  static void listsInsideRecursiveRowsWarn() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{#each Ancestors}}{{#each Contacts}}{{LastName}}{{/each}}{{/each}}',
        model('Account', ANCESTORS)
      );
      Assert.isTrue(
        String.join(p.warnings, ' ')
          .contains('Lists inside "Ancestors" rows can\'t be loaded'),
        String.valueOf(p.warnings)
      );
      // @depth is blank outside a recursive list.
      Account a = new Account(Name = 'Solo');
      insert a;
      insert new Contact(LastName = 'X', AccountId = a.Id);
      Assert.areEqual(
        '[]',
        render('Account', '{{#each Contacts}}[{{@depth}}]{{/each}}', null, a.Id)
      );
    }
  }

  @IsTest
  static void generationReadsRecursiveListsFromTheStoredPlan() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = chain();
      String body = '{{Name}}:' + UP_LOOP;
      ODDataModel.Definition m = model(
        'Account',
        ANCESTORS.replace('"maxDepth":20', '"maxDepth":2')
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
      p.recursives[0].lookupField = 'ParentId FROM Account --';
      Document_Template_Version__c bad = v.clone();
      bad.Version_Number__c = 3;
      bad.Query_Tree__c = JSON.serialize(p);
      insert new List<Document_Template_Version__c>{ v, bad };
      Map<Id, ODMergeService.Source> srcs = ODMergeService.loadVersions(
        new Set<Id>{ v.Id, bad.Id }
      );
      String stored = ODMergeService.mergeMany(
          srcs.get(v.Id),
          new List<Id>{ accounts[7].Id }
        )
        .get(accounts[7].Id)
        .html;
      Assert.isTrue(
        stored.contains('A7:1:A6;2:A5;'),
        stored.substringAfter('<body>')
      );
      // A malformed stored plan is planned again (without the model, so the list is empty).
      String replanned = ODMergeService.mergeMany(
          srcs.get(bad.Id),
          new List<Id>{ accounts[7].Id }
        )
        .get(accounts[7].Id)
        .html;
      Assert.isFalse(
        replanned.contains('A6'),
        replanned.substringAfter('<body>')
      );
      ODMergeService.MergeResult draft = ODMergeService.mergeDraft(
        body,
        '',
        'Account',
        accounts[7].Id,
        JSON.serialize(plan('Account', body, m))
      );
      Assert.isFalse(draft.html.contains('A6'), draft.html);
    }
  }
}
