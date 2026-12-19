/**
 * Data model junctions (Data Models PR 14, part 2): a junction list's rows are the records they
 * show (`rowAs`), each with the junction row under `{{link.…}}`, optionally distinct; lists on
 * those records load as lists on looked-up records (docs/contracts.md, Data models).
 */
@IsTest
private class ODDataJunctionTest {
  private static ODDataModel.Definition model(String nodes) {
    return ODDataModel.parse(
      '{"format":1,"root":"Opportunity","nodes":[' + nodes + ']}'
    );
  }

  private static String buyers(String extra) {
    return '{"id":"j","kind":"junction","path":"OpportunityContactRoles","rowAs":"Contact","alias":"Buyers",' +
      '"sort":[{"field":"Role","dir":"asc"}]' +
      extra +
      '}';
  }

  private static ODQueryPlanner.Plan plan(
    String body,
    ODDataModel.Definition m
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    return ODQueryPlanner.plan('Opportunity', t.collectFieldPaths(), m);
  }

  private static String render(
    String body,
    ODDataModel.Definition m,
    Id recordId
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    ODQueryPlanner.Plan p = ODQueryPlanner.plan(
      'Opportunity',
      t.collectFieldPaths(),
      m
    );
    ODDataResolver.Result r = ODDataResolver.resolve(
      p,
      new Set<Id>{ recordId }
    );
    return ODMergeEngine.render(t, r.records.get(recordId)).html;
  }

  /** An opportunity whose roles are Adams (Decision Maker, Economic Buyer) and Baker (Evaluator). */
  private static Opportunity deal(List<Contact> people) {
    Account a = new Account(Name = 'Buyer Co');
    insert a;
    Opportunity o = new Opportunity(
      Name = 'Deal',
      AccountId = a.Id,
      StageName = 'Prospecting',
      CloseDate = Date.today()
    );
    insert o;
    Contact adams = new Contact(LastName = 'Adams', AccountId = a.Id);
    Contact baker = new Contact(LastName = 'Baker', AccountId = a.Id);
    insert new List<Contact>{ adams, baker };
    people.add(adams);
    people.add(baker);
    insert new List<OpportunityContactRole>{
      new OpportunityContactRole(
        OpportunityId = o.Id,
        ContactId = adams.Id,
        Role = 'Decision Maker'
      ),
      new OpportunityContactRole(
        OpportunityId = o.Id,
        ContactId = baker.Id,
        Role = 'Evaluator'
      ),
      new OpportunityContactRole(
        OpportunityId = o.Id,
        ContactId = adams.Id,
        Role = 'Economic Buyer'
      )
    };
    return o;
  }

  @IsTest
  static void aJunctionShowsTheRecordWithItsLink() {
    System.runAs(ODTestFactory.adminUser()) {
      Opportunity o = deal(new List<Contact>());
      String body = '{{#each Buyers}}{{LastName}} ({{link.Role}});{{/each}}';
      ODDataModel.Definition m = model(buyers(''));
      ODQueryPlanner.Plan p = plan(body, m);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      ODQueryPlanner.ChildPlan c = p.children[0];
      Assert.areEqual('OpportunityContactRoles', c.relationshipName);
      Assert.areEqual('Contact', c.rowAs);
      Assert.isFalse(c.distinct);
      Set<String> fields = new Set<String>(c.fields);
      Assert.isTrue(
        fields.containsAll(
          new List<String>{ 'Contact.Id', 'Contact.LastName', 'Role' }
        ),
        String.valueOf(c.fields)
      );

      Integer q0 = Limits.getQueries();
      Assert.areEqual(
        'Adams (Decision Maker);Adams (Economic Buyer);Baker (Evaluator);',
        render(body, m, o.Id)
      );
      Assert.areEqual(
        1,
        Limits.getQueries() - q0,
        'the junction rows come with the record'
      );
      Assert.areEqual(
        'Adams (Decision Maker);Baker (Evaluator);',
        render(body, model(buyers(',"distinct":true')), o.Id)
      );
      // Only link fields: the record is still loaded to stand for the row.
      Assert.areEqual(
        'Decision Maker;Economic Buyer;Evaluator;',
        render('{{#each Buyers}}{{link.Role}};{{/each}}', m, o.Id)
      );
      Assert.areEqual('3', render('{{count Buyers}}', m, o.Id));
    }
  }

  @IsTest
  static void aJunctionWithoutAnAliasChangesItsRelationship() {
    System.runAs(ODTestFactory.adminUser()) {
      Opportunity o = deal(new List<Contact>());
      Assert.areEqual(
        'Adams;Baker;',
        render(
          '{{#each OpportunityContactRoles}}{{LastName}};{{/each}}',
          model(
            '{"id":"j","kind":"junction","path":"OpportunityContactRoles","rowAs":"Contact","distinct":true,' +
            '"sort":[{"field":"Contact.LastName","dir":"asc"}]}'
          ),
          o.Id
        )
      );
    }
  }

  @IsTest
  static void listsOnTheShownRecordLoad() {
    User admin = ODTestFactory.adminUser();
    List<Contact> people = new List<Contact>();
    Opportunity o;
    System.runAs(admin) {
      o = deal(people);
    }
    // Set up as the test runner (the Standard User can't set every Case field), owned by the
    // admin so they can see it.
    insert new Case(
      ContactId = people[0].Id,
      Subject = 'Help',
      Status = 'New',
      Origin = 'Phone',
      OwnerId = admin.Id
    );
    System.runAs(admin) {
      String body = '{{#each Buyers}}{{LastName}}:{{#each Cases}}{{Subject}},{{/each}};{{/each}}';
      ODDataModel.Definition m = model(buyers(',"distinct":true'));
      ODQueryPlanner.Plan p = plan(body, m);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual('contact.cases', p.children[0].children[0].key);
      Integer q0 = Limits.getQueries();
      Assert.areEqual('Adams:Help,;Baker:;', render(body, m, o.Id));
      Assert.areEqual(2, Limits.getQueries() - q0);
    }
  }

  @IsTest
  static void aRowAsThatIsNotALookupWarns() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        '{{#each Buyers}}{{Role}};{{/each}}',
        model(
          '{"id":"j","kind":"junction","path":"OpportunityContactRoles","rowAs":"Nope","alias":"Buyers"}'
        )
      );
      Assert.isTrue(
        String.join(p.warnings, ' ')
          .contains('"Nope" is not a lookup on OpportunityContactRole'),
        String.valueOf(p.warnings)
      );
      Assert.isNull(p.children[0].rowAs);
    }
  }

  @IsTest
  static void junctionRowsSkipBlankRecordsAndNeverLinkBack() {
    Map<String, Object> contact = new Map<String, Object>{
      'id' => 'c1',
      'lastname' => 'Adams'
    };
    List<Object> rows = ODDataResolver.junctionRows(
      new List<Object>{
        new Map<String, Object>{ 'role' => 'A', 'contact' => contact },
        new Map<String, Object>{ 'role' => 'B' },
        new Map<String, Object>{
          'role' => 'C',
          'contact' => new Map<String, Object>{ 'id' => 'c1' }
        }
      },
      new List<String>{ 'contact' },
      true
    );
    Assert.areEqual(1, rows.size());
    Map<String, Object> link = (Map<String, Object>) ((Map<String, Object>) rows[0])
      .get('link');
    Assert.areEqual('A', link.get('role'));
    Assert.isFalse(link.containsKey('contact'));
  }

  @IsTest
  static void aCallersPlanWithAJunctionIsPlannedAgain() {
    System.runAs(ODTestFactory.adminUser()) {
      Opportunity o = deal(new List<Contact>());
      String body = '{{Name}}:{{#each Buyers}}{{LastName}};{{/each}}';
      ODMergeService.MergeResult draft = ODMergeService.mergeDraft(
        body,
        '',
        'Opportunity',
        o.Id,
        JSON.serialize(plan(body, model(buyers(''))))
      );
      Assert.isFalse(draft.html.contains('Adams'), draft.html);
    }
  }
}
