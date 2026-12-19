/**
 * Data model runtime (Data Models PR 11): a template planned with a data model loads its named
 * lists, and a list node's filter, sort and limit go into the SOQL with bound values
 * (docs/contracts.md, Data models). Templates without a model plan as before. Query counts are
 * asserted with Limits.getQueries().
 */
@IsTest
private class ODDataModelRuntimeTest {
  private static ODDataModel.Definition model(String root, String nodes) {
    return ODDataModel.parse(
      '{"format":1,"root":"' + root + '","nodes":[' + nodes + ']}'
    );
  }

  private static final String MANAGERS =
    '{"id":"m","kind":"children","path":"Contacts","alias":"Managers",' +
    '"filter":{"all":[{"field":"Title","op":"eq","value":"Manager"}]},' +
    '"sort":[{"field":"LastName","dir":"desc"}],"limit":2}';

  private static ODQueryPlanner.Plan plan(
    String root,
    String body,
    ODDataModel.Definition m
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    return ODQueryPlanner.plan(root, t.collectFieldPaths(), m);
  }

  /** Plans, resolves and renders `body` for each record, in order. */
  private static List<String> render(
    String root,
    String body,
    ODDataModel.Definition m,
    List<Id> recordIds
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
    ODQueryPlanner.Plan p = ODQueryPlanner.plan(root, t.collectFieldPaths(), m);
    ODDataResolver.Result r = ODDataResolver.resolve(p, new Set<Id>(recordIds));
    List<String> out = new List<String>();
    for (Id rid : recordIds) {
      out.add(ODMergeEngine.render(t, r.records.get(rid)).html);
    }
    return out;
  }

  private static String render(
    String root,
    String body,
    ODDataModel.Definition m,
    Id recordId
  ) {
    return render(root, body, m, new List<Id>{ recordId })[0];
  }

  private static Account account(String name, List<String> contacts) {
    Account a = new Account(Name = name);
    insert a;
    List<Contact> cs = new List<Contact>();
    for (String c : contacts) {
      List<String> parts = c.split(':');
      cs.add(
        new Contact(
          AccountId = a.Id,
          LastName = parts[0],
          Title = parts.size() > 1 ? parts[1] : null
        )
      );
    }
    insert cs;
    return a;
  }

  private static Account team() {
    return account(
      'Team',
      new List<String>{
        'Adams:Manager',
        'Baker:Manager',
        'Clark:Manager',
        'Dunn:Engineer'
      }
    );
  }

  @IsTest
  static void anAliasListFiltersSortsAndLimitsInTheQuery() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = team();
      ODDataModel.Definition m = model('Account', MANAGERS);
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{#each Managers}}{{LastName}};{{/each}}',
        m
      );
      Assert.areEqual(1, p.children.size());
      ODQueryPlanner.ChildPlan c = p.children[0];
      Assert.areEqual('Managers', c.alias);
      Assert.areEqual('managers', c.key);
      Assert.areEqual('Contacts', c.relationshipName);
      Assert.areEqual(2, c.rowLimit);
      Map<String, Object> binds = new Map<String, Object>();
      String soql = ODQueryPlanner.rootSoql(p, p.children, binds);
      Assert.isTrue(
        soql.contains(
          'FROM Contacts WHERE (Title = :md0) ORDER BY LastName DESC LIMIT 2)'
        ),
        soql
      );
      Assert.areEqual('Manager', binds.get('md0'));
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));

      Integer q0 = Limits.getQueries();
      Assert.areEqual(
        'Clark;Baker;',
        render('Account', '{{#each Managers}}{{LastName}};{{/each}}', m, a.Id)
      );
      Assert.areEqual(1, Limits.getQueries() - q0, 'one query');
      // The alias is a list like any other: helpers take it.
      Assert.areEqual('2', render('Account', '{{count Managers}}', m, a.Id));
    }
  }

  @IsTest
  static void aNodeWithoutAnAliasChangesItsRelationship() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = team();
      ODDataModel.Definition m = model(
        'Account',
        '{"id":"c","kind":"children","path":"Contacts","filter":{"all":[{"field":"Title","op":"ne","value":"Manager"}]}}'
      );
      Assert.areEqual(
        'Dunn;',
        render('Account', '{{#each Contacts}}{{LastName}};{{/each}}', m, a.Id)
      );
      // Without the model the same template lists every contact.
      Assert.areEqual(
        4,
        render(
            'Account',
            '{{#each Contacts}}{{LastName}};{{/each}}',
            null,
            a.Id
          )
          .countMatches(';')
      );
    }
  }

  @IsTest
  static void twoListsOnOneRelationshipUseTwoQueries() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = team();
      ODDataModel.Definition m = model('Account', MANAGERS);
      String body = '{{#each Managers}}{{LastName}};{{/each}}|{{#each Contacts}}{{LastName}};{{/each}}';
      ODQueryPlanner.Plan p = plan('Account', body, m);
      // SOQL follows a relationship once per query: the second list gets a keyed step.
      Assert.areEqual(2, p.steps.size(), JSON.serialize(p.steps));
      Integer q0 = Limits.getQueries();
      String html = render('Account', body, m, a.Id);
      Assert.areEqual(2, Limits.getQueries() - q0);
      Assert.isTrue(html.startsWith('Clark;Baker;|'), html);
      Assert.areEqual(6, html.countMatches(';'), html);
    }
  }

  @IsTest
  static void parentNodesReachListsOnLookedUpRecords() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a1 = team();
      Account a2 = account(
        'Second',
        new List<String>{ 'Evans:Manager', 'Fox:Manager' }
      );
      List<Opportunity> opps = new List<Opportunity>();
      for (Account a : new List<Account>{ a1, a2 }) {
        opps.add(
          new Opportunity(
            Name = a.Name + ' deal',
            StageName = 'Prospecting',
            CloseDate = Date.today(),
            AccountId = a.Id
          )
        );
      }
      insert opps;
      ODDataModel.Definition m = model(
        'Opportunity',
        '{"id":"a","kind":"parent","path":"Account","nodes":[' +
          '{"id":"k","kind":"children","path":"Contacts","alias":"KeyContacts",' +
          '"filter":{"all":[{"field":"Title","op":"eq","value":"Manager"}]},' +
          '"sort":[{"field":"LastName","dir":"asc"}],"limit":1}]}'
      );
      String body = '{{#each Account.KeyContacts}}{{LastName}}{{/each}}';
      ODQueryPlanner.Plan p = plan('Opportunity', body, m);
      Assert.areEqual('account.keycontacts', p.children[0].key);
      Assert.areEqual('Account', p.children[0].via);
      Integer q0 = Limits.getQueries();
      // A keyed step for both records keeps one row per account.
      List<String> html = render(
        'Opportunity',
        body,
        m,
        new List<Id>{ opps[0].Id, opps[1].Id }
      );
      Assert.areEqual(2, Limits.getQueries() - q0);
      Assert.areEqual('Adams', html[0]);
      Assert.areEqual('Evans', html[1]);
    }
  }

  @IsTest
  static void listNodesNestInsideLists() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = team();
      Contact adams = [SELECT Id FROM Contact WHERE LastName = 'Adams'];
      insert new List<Case>{
        new Case(Subject = 'Open one', Status = 'New', ContactId = adams.Id),
        new Case(Subject = 'Done', Status = 'Closed', ContactId = adams.Id)
      };
      ODDataModel.Definition m = model(
        'Account',
        '{"id":"m","kind":"children","path":"Contacts","alias":"Managers",' +
          '"filter":{"all":[{"field":"Title","op":"eq","value":"Manager"}]},' +
          '"sort":[{"field":"LastName","dir":"asc"}],"nodes":[' +
          '{"id":"o","kind":"children","path":"Cases","alias":"OpenCases",' +
          '"filter":{"all":[{"field":"Status","op":"ne","value":"Closed"}]}}]}'
      );
      Assert.areEqual(
        'Adams:Open one;Baker:;Clark:;',
        render(
          'Account',
          '{{#each Managers}}{{LastName}}:{{#each OpenCases}}{{Subject}}{{/each}};{{/each}}',
          m,
          a.Id
        )
      );
    }
  }

  @IsTest
  static void filtersBindValuesAsTheFieldsTypes() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = team();
      Contact baker = [SELECT Id FROM Contact WHERE LastName = 'Baker'];
      baker.Birthdate = Date.newInstance(1990, 6, 1);
      update baker;
      String body = '{{#each Picked}}{{LastName}};{{/each}}';
      Map<String, String> cases = new Map<String, String>{
        // in, with a group of any
        '{"any":[{"field":"LastName","op":"in","value":["Adams","Dunn"]},{"field":"Title","op":"isNull"}]}' => 'Adams;Dunn;',
        // dates and run-time values
        '{"all":[{"field":"Birthdate","op":"gte","value":"1990-01-01"},{"field":"CreatedDate","op":"lte","value":"$Now"},{"field":"Birthdate","op":"lt","value":"$Today"}]}' => 'Baker;',
        // like, notIn, notNull, a lookup path and the running user
        '{"all":[{"field":"LastName","op":"like","value":"%a%"},{"field":"LastName","op":"notIn","value":["Clark"]},{"field":"Title","op":"notNull"},{"field":"Account.Name","op":"eq","value":"Team"},{"field":"OwnerId","op":"eq","value":"$User.Id"}]}' => 'Adams;Baker;'
      };
      for (String filter : cases.keySet()) {
        ODDataModel.Definition m = model(
          'Account',
          '{"id":"p","kind":"children","path":"Contacts","alias":"Picked","filter":' +
            filter +
            ',"sort":[{"field":"LastName","dir":"asc"}]}'
        );
        Assert.areEqual(
          cases.get(filter),
          render('Account', body, m, a.Id),
          filter
        );
      }
    }
  }

  @IsTest
  static void aFilterThatCantRunLeavesTheListEmpty() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = team();
      String body = '{{#each Picked}}{{LastName}};{{/each}}';
      for (
        String bad : new List<String>{
          '{"all":[{"field":"No_Such_Field__c","op":"eq","value":"x"}]}',
          '{"all":[{"field":"Name OR Id != null","op":"eq","value":"x"}]}',
          '{"all":[{"field":"Description","op":"eq","value":"x"}]}',
          '{"all":[{"field":"Title","op":"between","value":"x"}]}',
          '{"all":[{"field":"Birthdate","op":"eq","value":"soon"}]}',
          '{"all":[{"field":"Title","op":"eq","ref":"Name"}]}',
          '{"all":[]}',
          '{"all":[{"field":"Title","op":"in","value":"Manager"}]}'
        }
      ) {
        ODDataModel.Definition m = model(
          'Account',
          '{"id":"p","kind":"children","path":"Contacts","alias":"Picked","filter":' +
            bad +
            '}'
        );
        ODQueryPlanner.Plan p = plan('Account', body, m);
        Assert.areEqual(1, p.warnings.size(), bad + ' ' + p.warnings);
        Assert.isTrue(
          p.warnings[0].startsWith('The filter on Picked can\'t run'),
          p.warnings[0]
        );
        ODDataResolver.Result r = ODDataResolver.resolve(
          p,
          new Set<Id>{ a.Id }
        );
        Assert.areEqual(
          0,
          ((List<Object>) r.records.get(a.Id).get('picked')).size(),
          bad
        );
        Assert.isTrue(
          String.join(r.warnings, ' ').contains('so the list is empty'),
          String.valueOf(r.warnings)
        );
      }
    }
  }

  @IsTest
  static void aSortThatCantRunIsLeftOut() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = team();
      ODDataModel.Definition m = model(
        'Account',
        '{"id":"p","kind":"children","path":"Contacts","alias":"Picked","sort":[{"field":"Description","dir":"asc"}]}'
      );
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{#each Picked}}{{LastName}};{{/each}}',
        m
      );
      Assert.isTrue(
        p.warnings[0].contains('so it is left unsorted'),
        String.valueOf(p.warnings)
      );
      Assert.areEqual(
        4,
        render('Account', '{{#each Picked}}{{LastName}};{{/each}}', m, a.Id)
          .countMatches(';')
      );
    }
  }

  @IsTest
  static void templatesWithoutModelNamesPlanAsBefore() {
    System.runAs(ODTestFactory.adminUser()) {
      String body = '{{Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}{{#each Opportunities}}{{Name}}{{/each}}';
      String without = JSON.serialize(plan('Account', body, null));
      Assert.areEqual(
        without,
        JSON.serialize(
          ODQueryPlanner.plan(
            'Account',
            ODTemplateCompiler.compile(body).collectFieldPaths()
          )
        )
      );
      // A model whose names the template doesn't use changes nothing.
      Assert.areEqual(
        without,
        JSON.serialize(plan('Account', body, model('Account', MANAGERS)))
      );
      // A model for another object is not used.
      ODQueryPlanner.Plan other = plan(
        'Account',
        '{{#each Managers}}{{LastName}}{{/each}}',
        model('Opportunity', MANAGERS)
      );
      Assert.isTrue(
        other.warnings[0].startsWith('The data model is for Opportunity'),
        String.valueOf(other.warnings)
      );
      Assert.isTrue(other.children.isEmpty());
    }
  }

  @IsTest
  static void listLimitsBoundTheBudget() {
    ODQueryPlanner.ChildPlan c = new ODQueryPlanner.ChildPlan();
    Assert.areEqual(ODQueryPlanner.rowCap(), ODQueryPlanner.rowsPerParent(c));
    Assert.areEqual(
      ODQueryPlanner.rowCap() + 1,
      ODQueryPlanner.subqueryLimit(c)
    );
    c.rowLimit = 5;
    Assert.areEqual(5, ODQueryPlanner.rowsPerParent(c));
    Assert.areEqual(5, ODQueryPlanner.subqueryLimit(c));
    c.rowLimit = 0;
    Assert.areEqual(ODQueryPlanner.rowCap(), ODQueryPlanner.rowsPerParent(c));
  }

  @IsTest
  static void listFiltersCantUseRef() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ODDataModel.Issue> issues = ODDataModel.validate(
        '{"format":1,"root":"Account","nodes":[{"id":"p","kind":"children","path":"Contacts","limit":5,' +
        '"filter":{"all":[{"field":"LastName","op":"eq","ref":"Name"}]}}]}'
      );
      Assert.areEqual(1, issues.size(), JSON.serialize(issues));
      Assert.areEqual('INVALID_CONDITION', issues[0].code);
      Assert.areEqual('nodes[0].filter.all[0].ref', issues[0].path);
    }
  }

  @IsTest
  static void generationReadsTheStoredPlan() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = team();
      // {{Name}}: the stored plan must also cover the file name pattern.
      String body = '{{Name}}:{{#each Managers}}{{LastName}};{{/each}}';
      ODQueryPlanner.Plan p = plan('Account', body, model('Account', MANAGERS));
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Stored',
        'Account',
        body
      );
      // A published version keeps the plan compiled with its model (pinned at publish).
      Document_Template_Version__c v = new Document_Template_Version__c(
        Template__c = t.Id,
        Version_Number__c = 2,
        Status__c = 'Published',
        Body_Html__c = body,
        Query_Tree__c = JSON.serialize(p)
      );
      insert v;
      ODMergeService.Source src = ODMergeService.loadVersions(
          new Set<Id>{ v.Id }
        )
        .get(v.Id);
      String stored = ODMergeService.mergeMany(src, new List<Id>{ a.Id })
        .get(a.Id)
        .html;
      Assert.isTrue(
        stored.contains('Clark;Baker;'),
        stored.substringAfter('<body>') + ' ' + JSON.serialize(src.plan)
      );
      // A caller's plan (draft preview) never carries data model lists: it is planned again,
      // without the model, so the alias is not a list.
      ODMergeService.MergeResult draft = ODMergeService.mergeDraft(
        body,
        '',
        'Account',
        a.Id,
        JSON.serialize(p)
      );
      Assert.isFalse(draft.html.contains('Clark'), draft.html);
    }
  }
}
