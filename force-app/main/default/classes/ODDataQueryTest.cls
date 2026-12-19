/**
 * $Data query nodes (Data Models PR 12): records a data model finds by criteria, not related to
 * the generated record, loaded by one query per run and correlated per record with `ref`
 * (docs/contracts.md, Data models). Query counts are asserted with Limits.getQueries().
 */
@IsTest
private class ODDataQueryTest {
  /** Terms: one Account of Type Other per Industry, the last by Name, matched on Industry. */
  private static final String TERMS =
    '{"id":"t","kind":"query","alias":"Terms","object":"Account","single":true,' +
    '"filter":{"all":[{"field":"Type","op":"eq","value":"Other"},' +
    '{"field":"Industry","op":"eq","ref":"Industry"}]},' +
    '"sort":[{"field":"Name","dir":"desc"}],"limit":1}';

  /** Partners: the first two Accounts of Type Partner by Name, the same for every record. */
  private static final String PARTNERS =
    '{"id":"p","kind":"query","alias":"Partners","object":"Account",' +
    '"filter":{"all":[{"field":"Type","op":"eq","value":"Partner"}]},' +
    '"sort":[{"field":"Name","dir":"asc"}],"limit":2}';

  private static final List<String> INDUSTRIES = new List<String>{
    'Banking',
    'Energy',
    'Retail'
  };

  private static String definition(String root, String nodes) {
    return '{"format":1,"root":"' + root + '","nodes":[' + nodes + ']}';
  }

  private static ODDataModel.Definition model(String nodes) {
    return ODDataModel.parse(definition('Account', nodes));
  }

  private static ODQueryPlanner.Plan plan(
    String body,
    ODDataModel.Definition m
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    return ODQueryPlanner.plan('Account', t.collectFieldPaths(), m);
  }

  /** Plans, resolves and renders `body` for each record with its $Data, in order. */
  private static List<String> render(
    String body,
    ODDataModel.Definition m,
    List<Id> recordIds
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
    ODQueryPlanner.Plan p = ODQueryPlanner.plan(
      'Account',
      t.collectFieldPaths(),
      m
    );
    ODDataResolver.Result r = ODDataResolver.resolve(p, new Set<Id>(recordIds));
    List<String> out = new List<String>();
    for (Id rid : recordIds) {
      out.add(
        ODMergeEngine.render(
            t,
            r.records.get(rid),
            new Map<String, Object>{
              'data' => ODMergeService.dataGlobal(r, rid)
            },
            null
          )
          .html
      );
    }
    return out;
  }

  /** Two Terms Accounts per industry (A and B) and three Partners (C, A, B). */
  private static void reference() {
    List<Account> rows = new List<Account>();
    for (String ind : INDUSTRIES) {
      rows.add(
        new Account(Name = 'T-' + ind + '-A', Type = 'Other', Industry = ind)
      );
      rows.add(
        new Account(Name = 'T-' + ind + '-B', Type = 'Other', Industry = ind)
      );
    }
    rows.add(new Account(Name = 'Partner C', Type = 'Partner'));
    rows.add(new Account(Name = 'Partner A', Type = 'Partner'));
    rows.add(new Account(Name = 'Partner B', Type = 'Partner'));
    insert rows;
  }

  /** `n` customer Accounts, their industries cycling through INDUSTRIES. */
  private static List<Account> customers(Integer n) {
    List<Account> out = new List<Account>();
    for (Integer i = 0; i < n; i++) {
      out.add(
        new Account(
          Name = 'Customer ' + String.valueOf(i).leftPad(3, '0'),
          Industry = INDUSTRIES[Math.mod(i, INDUSTRIES.size())]
        )
      );
    }
    insert out;
    return out;
  }

  private static List<Id> ids(List<SObject> rows) {
    List<Id> out = new List<Id>();
    for (SObject r : rows) {
      out.add(r.Id);
    }
    return out;
  }

  // ------------------------------------------------------------------ compiler

  @IsTest
  static void compilerCollectsDataContexts() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '{{$Data.Terms.Body}} {{#each $Data.Promos}}{{Name}} {{../Name}}{{/each}}' +
        '{{count $Data.Promos}} {{sum $Data.Promos "Amount"}} {{#if $Data.Flag}}x{{/if}}' +
        '{{#each $Data.Promos}}{{#each Items__r}}{{Qty}}{{/each}}{{/each}}'
    );
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    Assert.isTrue(t.globals.contains('data'));
    Map<String, Set<String>> paths = t.collectFieldPaths();
    Assert.areEqual(new Set<String>{ 'Body' }, paths.get('$Data.Terms'));
    Assert.areEqual(
      new Set<String>{ 'Name', 'Amount' },
      paths.get('$Data.Promos')
    );
    Assert.areEqual(new Set<String>{ 'Name' }, paths.get(''));
    Assert.areEqual(new Set<String>(), paths.get('$Data.Flag'));
    Assert.areEqual(
      new Set<String>{ 'Qty' },
      paths.get('$Data.Promos.Items__r')
    );
    List<Object> globals = (List<Object>) ODTemplateCompiler.grammar()
      .get('globals');
    Assert.isTrue(globals.contains('$Data'), String.valueOf(globals));
  }

  // ------------------------------------------------------------------ planner

  @IsTest
  static void withoutAModelDataIsAWarning() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan('{{Name}} {{$Data.Terms.Name}}', null);
      Assert.isNull(p.queries);
      Assert.areEqual(1, ODQueryGraph.compile(p).size());
      Assert.areEqual(
        '$Data.Terms comes from a data model, and this template has none, so it will be empty.',
        p.warnings[0]
      );
      Assert.areEqual('$data.terms', p.pathWarnings[0].context);
      Assert.isTrue(p.pathWarnings[0].isLoop);
      List<ODNativeCompat.Warning> ws = ODTemplateLint.fieldWarnings(
        'Hi\n{{$Data.Terms.Name}}',
        'Account'
      );
      Assert.areEqual(1, ws.size());
      Assert.areEqual(2, ws[0].line);
    }
  }

  @IsTest
  static void plansAQueryStepAfterTheRest() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        '{{Name}} {{#each Contacts}}{{LastName}}{{/each}} {{$Data.Terms.Name}} {{$Data.Nope.X}}' +
        '{{#each $Data.Terms}}{{#each Contacts}}{{LastName}}{{/each}}{{/each}}',
        model(TERMS)
      );
      Assert.areEqual(1, p.queries.size());
      ODQueryPlanner.QueryPlan q = p.queries[0];
      Assert.areEqual('Terms', q.alias);
      Assert.areEqual('terms', q.key);
      Assert.areEqual('Account', q.objectName);
      Assert.isTrue(q.single);
      Assert.areEqual(1, q.rowLimit);
      Assert.isTrue(q.fields.contains('Name'), String.valueOf(q.fields));
      // The ref condition's field is loaded on the $Data rows, its path on the records.
      Assert.isTrue(q.fields.contains('Industry'), String.valueOf(q.fields));
      Assert.isTrue(p.fields.contains('Industry'), String.valueOf(p.fields));
      List<ODQueryGraph.Step> steps = ODQueryGraph.compile(p);
      Assert.areEqual(2, steps.size());
      Assert.areEqual(ODQueryGraph.KIND_QUERY, steps[1].kind);
      Assert.areEqual('$data.terms', steps[1].node);
      Assert.isTrue(
        p.warnings.contains(
          '$Data.Nope is not in the data model, so it will be empty.'
        ),
        String.valueOf(p.warnings)
      );
      Assert.isTrue(
        String.join(p.warnings, '\n')
          .contains('lists inside $Data records can\'t be loaded'),
        String.valueOf(p.warnings)
      );
      ODQueryPlanner.Plan stored = (ODQueryPlanner.Plan) JSON.deserialize(
        JSON.serialize(p),
        ODQueryPlanner.Plan.class
      );
      Assert.areEqual(2, ODQueryGraph.compile(stored).size());
      ODBudget.Estimate e = ODBudget.estimate(p, 1, false);
      Assert.areEqual(2, e.queries);
    }
  }

  @IsTest
  static void aRefNeedsEqAtTheTopLevel() {
    System.runAs(ODTestFactory.adminUser()) {
      String gt =
        '{"id":"t","kind":"query","alias":"Terms","object":"Account",' +
        '"filter":{"all":[{"field":"Industry","op":"ne","ref":"Industry"}]},"limit":5}';
      String nested =
        '{"id":"t","kind":"query","alias":"Terms","object":"Account",' +
        '"filter":{"any":[{"field":"Industry","op":"eq","ref":"Industry"}]},"limit":5}';
      String badRef =
        '{"id":"t","kind":"query","alias":"Terms","object":"Account",' +
        '"filter":{"all":[{"field":"Industry","op":"eq","ref":"Nope__c"}]},"limit":5}';
      Assert.isTrue(
        String.join(plan('{{$Data.Terms.Name}}', model(gt)).warnings, '\n')
          .contains('a ref condition uses eq')
      );
      Assert.isTrue(
        String.join(plan('{{$Data.Terms.Name}}', model(nested)).warnings, '\n')
          .contains('directly in the top-level all group')
      );
      Assert.isTrue(
        String.join(plan('{{$Data.Terms.Name}}', model(badRef)).warnings, '\n')
          .contains('Nope__c is not a field of the record')
      );
      // Fails closed: the query matches no row.
      reference();
      Account a = customers(1)[0];
      Assert.areEqual(
        '0',
        render('{{count $Data.Terms}}', model(gt), new List<Id>{ a.Id })[0]
      );
    }
  }

  // ------------------------------------------------------------------ resolver

  @IsTest
  static void twoHundredRecordsInThreeRegionsRunOneTermsQuery() {
    System.runAs(ODTestFactory.adminUser()) {
      reference();
      List<Account> cs = customers(200);
      ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
        '{{Name}}|{{$Data.Terms.Name}}'
      );
      ODQueryPlanner.Plan p = ODQueryPlanner.plan(
        'Account',
        t.collectFieldPaths(),
        model(TERMS)
      );
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(p, new Set<Id>(ids(cs)));
      // The root query and one Terms query, whatever the number of records.
      Assert.areEqual(2, Limits.getQueries() - q0);
      Assert.areEqual(200, r.records.size());
      for (Integer i = 0; i < cs.size(); i++) {
        Map<String, Object> terms = (Map<String, Object>) r.dataGlobal.get(
            cs[i].Id
          )
          .get('terms');
        // Sorted by Name descending, limit 1: the B row of the record's own industry.
        Assert.areEqual(
          'T-' + INDUSTRIES[Math.mod(i, 3)] + '-B',
          terms.get('name')
        );
      }
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
    }
  }

  @IsTest
  static void aListFollowsSortAndLimitForEveryRecord() {
    System.runAs(ODTestFactory.adminUser()) {
      reference();
      List<Account> cs = customers(3);
      List<String> out = render(
        '{{Name}}:{{#each $Data.Partners}}{{Name}};{{/each}}{{count $Data.Partners}}',
        model(PARTNERS),
        ids(cs)
      );
      Assert.areEqual('Customer 000:Partner A;Partner B;2', out[0]);
      Assert.areEqual('Customer 002:Partner A;Partner B;2', out[2]);
    }
  }

  @IsTest
  static void aRecordWithNoValueGetsNoRows() {
    System.runAs(ODTestFactory.adminUser()) {
      reference();
      Account blank = new Account(Name = 'No industry');
      insert blank;
      List<String> out = render(
        '[{{$Data.Terms.Name}}]{{#if $Data.Terms}}yes{{else}}no{{/if}}',
        model(TERMS),
        new List<Id>{ blank.Id }
      );
      Assert.areEqual('[]no', out[0]);
    }
  }

  @IsTest
  static void aRequiredSingleRecordThatIsMissingFailsTheRecord() {
    System.runAs(ODTestFactory.adminUser()) {
      reference();
      Account blank = new Account(Name = 'No industry');
      insert blank;
      Account ok = customers(1)[0];
      String required = TERMS.replace(
        '"single":true',
        '"single":true,"required":true'
      );
      ODQueryPlanner.Plan p = plan('{{$Data.Terms.Name}}', model(required));
      ODDataResolver.Result r = ODDataResolver.resolve(
        p,
        new Set<Id>{ blank.Id, ok.Id }
      );
      Assert.isTrue(r.records.containsKey(ok.Id));
      Assert.isFalse(r.records.containsKey(blank.Id));
      Assert.areEqual(
        ODDataResolver.DATA_REQUIRED_MISSING,
        r.failures.get(blank.Id).code
      );
      Assert.areEqual(
        'No record was found for $Data.Terms, which this document needs.',
        r.failures.get(blank.Id).message
      );
    }
  }

  @IsTest
  static void userModeSharingIsRespected() {
    User basic = ODTestFactory.basicUser();
    User admin = ODTestFactory.adminUser();
    Account a;
    System.runAs(admin) {
      a = new Account(Name = 'Shared');
      insert a;
      insert new Document_Generation__c(
        Status__c = 'Queued',
        Renderer__c = 'Native'
      );
    }
    System.runAs(basic) {
      insert new Document_Generation__c(
        Status__c = 'Failed',
        Renderer__c = 'Native'
      );
      String gens = '{"id":"g","kind":"query","alias":"Gens","object":"Document_Generation__c","limit":10}';
      List<String> out = render(
        '{{#each $Data.Gens}}{{Status__c}};{{/each}}',
        model(gens),
        new List<Id>{ a.Id }
      );
      // Generations are private: the user sees only their own.
      Assert.areEqual('Failed;', out[0]);
    }
  }

  @IsTest
  static void aNodeTheUserCantReadIsEmptyOrFails() {
    User none = ODTestFactory.noAccessUser();
    Account a;
    System.runAs(ODTestFactory.adminUser()) {
      a = new Account(Name = 'Locked out');
      insert a;
    }
    String gens = '{"id":"g","kind":"query","alias":"Gens","object":"Document_Generation__c","limit":10}';
    System.runAs(none) {
      ODQueryPlanner.Plan p = plan('{{count $Data.Gens}}', model(gens));
      ODDataResolver.Result r = ODDataResolver.resolve(p, new Set<Id>{ a.Id });
      Assert.isTrue(
        r.warnings.contains(
          'You don\'t have access to Document_Generation__c records, so $Data.Gens is empty.'
        ),
        String.valueOf(r.warnings)
      );
      Assert.areEqual(
        0,
        ((List<Object>) r.dataGlobal.get(a.Id).get('gens')).size()
      );
      ODQueryPlanner.Plan required = plan(
        '{{count $Data.Gens}}',
        model(gens.replace('"limit":10', '"limit":10,"required":true'))
      );
      try {
        ODDataResolver.resolve(required, new Set<Id>{ a.Id });
        Assert.fail('A required node the user can\'t read fails.');
      } catch (ODDataResolver.DataException e) {
        Assert.areEqual(ODDataResolver.DATA_NO_ACCESS, e.code);
      }
    }
  }

  @IsTest
  static void sameValueComparesAsSoqlDoes() {
    Id acc = ODTestFactory.fakeId(Account.SObjectType);
    Assert.isTrue(ODDataResolver.sameValue(acc, String.valueOf(acc).left(15)));
    Assert.isTrue(ODDataResolver.sameValue('Retail', 'retail'));
    Assert.isTrue(ODDataResolver.sameValue(1, 1.0));
    Assert.isTrue(ODDataResolver.sameValue(Date.today(), Date.today()));
    Assert.isFalse(ODDataResolver.sameValue(null, null));
    Assert.isFalse(ODDataResolver.sameValue('1x', 1));
  }

  // ------------------------------------------------------------------ end to end

  private static Id publishedBound(String body, String definition) {
    Document_Data_Model__c m = new Document_Data_Model__c(
      Name = 'Terms model',
      Root_Object__c = 'Account'
    );
    insert m;
    Document_Data_Model_Version__c mv = new Document_Data_Model_Version__c(
      Data_Model__c = m.Id,
      Version_Number__c = 1,
      Status__c = 'Published',
      Definition__c = definition
    );
    insert mv;
    Document_Template__c t = ODTestFactory.draftTemplate(
      'Terms',
      'Account',
      body
    );
    Document_Template_Version__c v = [
      SELECT Id
      FROM Document_Template_Version__c
      WHERE Template__c = :t.Id
    ];
    v.Data_Model_Version__c = mv.Id;
    update v;
    ODTemplateController.publishReviewed(v.Id, null, null, true);
    return t.Id;
  }

  @IsTest
  static void aPublishedTemplateMergesItsData() {
    System.runAs(ODTestFactory.adminUser()) {
      reference();
      Account a = customers(2)[1];
      Id templateId = publishedBound(
        '{{Name}}:{{$Data.Terms.Name}}',
        definition('Account', TERMS)
      );
      Document_Template_Version__c live = [
        SELECT Id, Query_Tree__c
        FROM Document_Template_Version__c
        WHERE Template__c = :templateId AND Status__c = 'Published'
      ];
      Assert.isTrue(
        live.Query_Tree__c.contains('"queries"'),
        live.Query_Tree__c
      );
      String html = ODMergeService.mergeVersion(live.Id, a.Id).html;
      Assert.isTrue(
        html.contains('Customer 001:T-Energy-B'),
        html.substringAfter('<body>')
      );
    }
  }

  @IsTest
  static void generationFailsARecordWhoseRequiredRecordIsMissing() {
    System.runAs(ODTestFactory.adminUser()) {
      reference();
      Account blank = new Account(Name = 'No industry');
      insert blank;
      Id templateId = publishedBound(
        '{{Name}}:{{$Data.Terms.Name}}',
        definition(
          'Account',
          TERMS.replace('"single":true', '"single":true,"required":true')
        )
      );
      ODGenerationService.Request req = new ODGenerationService.Request();
      req.templateId = templateId;
      req.recordId = blank.Id;
      ODGenerationService.Result res = ODGenerationService.generate(req);
      Assert.isFalse(res.success);
      Assert.areEqual(
        ODGenerationService.ERR_DATA_REQUIRED_MISSING,
        res.errorCode,
        res.message
      );
    }
  }
}
