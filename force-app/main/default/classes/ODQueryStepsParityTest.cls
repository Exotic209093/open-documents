/**
 * Parity of the step engine (ODQueryGraph + ODDataResolver) with the resolver it replaced
 * (Plan v2, Data Models PR 1). `Legacy` below is the previous ODDataResolver.resolve, kept
 * verbatim as the reference. Every case resolves the same plan with both and asserts the same
 * data trees and warnings, and equal or fewer SOQL queries and rows. Query counts are also
 * asserted against fixed values, so the counts in the pull request are checked here.
 */
@IsTest
private class ODQueryStepsParityTest {
  // ------------------------------------------------------------------ the previous resolver

  private class Legacy {
    ODDataResolver.Result resolve(ODQueryPlanner.Plan plan, Set<Id> recordIds) {
      Long t0 = System.currentTimeMillis();
      ODDataResolver.Result res = new ODDataResolver.Result();
      if (recordIds == null || recordIds.isEmpty()) {
        return res;
      }
      Set<String> warned = new Set<String>();
      Integer cap = ODQueryPlanner.rowCap();
      List<SObject> rows = query(
        ODQueryPlanner.rootSoql(plan),
        new Map<String, Object>{ 'ids' => recordIds },
        plan.objectName,
        res,
        warned
      );
      Map<String, Map<Id, Map<String, Object>>> levelOneById = new Map<String, Map<Id, Map<String, Object>>>();
      for (ODQueryPlanner.ChildPlan c : plan.children) {
        if (!c.children.isEmpty()) {
          levelOneById.put(c.key, new Map<Id, Map<String, Object>>());
        }
      }
      for (SObject row : rows) {
        Map<String, Object> m = ODDataResolver.toMap(row);
        for (ODQueryPlanner.ChildPlan c : plan.children) {
          List<Object> kids = new List<Object>();
          if (m.containsKey(c.key)) {
            Integer i = 0;
            Map<Id, Map<String, Object>> index = levelOneById.get(c.key);
            for (SObject child : row.getSObjects(c.relationshipName)) {
              if (i == cap) {
                addWarning(
                  res,
                  warned,
                  'Only the first ' +
                    cap.format() +
                    ' ' +
                    c.relationshipName +
                    ' rows are included.'
                );
                break;
              }
              Map<String, Object> cm = ODDataResolver.toMap(child);
              kids.add(cm);
              if (index != null) {
                index.put(child.Id, cm);
              }
              i++;
            }
          }
          m.put(c.key, kids);
        }
        res.records.put(row.Id, m);
      }
      for (ODQueryPlanner.ChildPlan c : plan.children) {
        Map<Id, Map<String, Object>> parents = levelOneById.get(c.key);
        if (parents == null) {
          continue;
        }
        for (ODQueryPlanner.ChildPlan g : c.children) {
          loadGrandchildren(g, parents, res, warned, cap);
        }
      }
      res.queryMs = (Integer) (System.currentTimeMillis() - t0);
      return res;
    }

    void loadGrandchildren(
      ODQueryPlanner.ChildPlan g,
      Map<Id, Map<String, Object>> parents,
      ODDataResolver.Result res,
      Set<String> warned,
      Integer cap
    ) {
      for (Map<String, Object> pm : parents.values()) {
        pm.put(g.key, new List<Object>());
      }
      if (parents.isEmpty()) {
        return;
      }
      Integer remaining = Limits.getLimitQueryRows() - Limits.getQueryRows();
      Integer lim = Math.max(
        1,
        Math.min(remaining, Math.min(50000, cap * parents.size() + 1))
      );
      List<SObject> rows = query(
        ODQueryPlanner.grandchildSoql(g),
        new Map<String, Object>{
          'parentIds' => parents.keySet(),
          'lim' => lim
        },
        g.objectName,
        res,
        warned
      );
      if (rows.size() >= lim) {
        addWarning(
          res,
          warned,
          'Some ' +
            g.relationshipName +
            ' rows were left out because of query limits.'
        );
      }
      String parentKey = g.parentField.toLowerCase();
      for (SObject row : rows) {
        Map<String, Object> m = ODDataResolver.toMap(row);
        Object pid = m.get(parentKey);
        Map<String, Object> parent = pid == null ? null : parents.get((Id) pid);
        if (parent == null) {
          continue;
        }
        List<Object> kids = (List<Object>) parent.get(g.key);
        if (kids.size() >= cap) {
          addWarning(
            res,
            warned,
            'Only the first ' +
              cap.format() +
              ' ' +
              g.relationshipName +
              ' rows are included.'
          );
          continue;
        }
        kids.add(m);
      }
    }

    List<SObject> query(
      String soql,
      Map<String, Object> binds,
      String objectName,
      ODDataResolver.Result res,
      Set<String> warned
    ) {
      try {
        return Database.queryWithBinds(soql, binds, AccessLevel.USER_MODE);
      } catch (QueryException e) {
        List<Schema.DescribeSObjectResult> d = Schema.describeSObjects(
          new List<String>{ objectName },
          SObjectDescribeOptions.DEFERRED
        );
        if (d.isEmpty() || !d[0].isAccessible()) {
          throw new ODException(
            'You don\'t have access to ' + objectName + ' records.'
          );
        }
        List<SObject> raw = Database.queryWithBinds(
          soql,
          binds,
          AccessLevel.SYSTEM_MODE
        );
        SObjectAccessDecision decision;
        try {
          decision = Security.stripInaccessible(AccessType.READABLE, raw);
        } catch (NoAccessException nae) {
          throw new ODException(
            'You don\'t have access to ' + objectName + ' records.'
          );
        }
        Map<String, Set<String>> removed = decision.getRemovedFields();
        List<String> objs = new List<String>(removed.keySet());
        objs.sort();
        for (String obj : objs) {
          List<String> fields = new List<String>(removed.get(obj));
          fields.sort();
          for (String f : fields) {
            addWarning(
              res,
              warned,
              'You don\'t have access to ' +
                obj +
                '.' +
                f +
                ', so it was left blank.'
            );
          }
        }
        return decision.getRecords();
      }
    }

    void addWarning(
      ODDataResolver.Result res,
      Set<String> warned,
      String message
    ) {
      if (!warned.contains(message)) {
        warned.add(message);
        res.warnings.add(message);
      }
    }
  }

  // ------------------------------------------------------------------ comparison

  private class Outcome {
    String tree;
    List<String> warnings;
    Integer queries;
    Integer rows;
  }

  private static Outcome measure(
    ODQueryPlanner.Plan plan,
    Set<Id> ids,
    Boolean legacy
  ) {
    Integer q0 = Limits.getQueries();
    Integer r0 = Limits.getQueryRows();
    ODDataResolver.Result r = legacy
      ? new Legacy().resolve(plan, ids)
      : ODDataResolver.resolve(plan, ids);
    Outcome o = new Outcome();
    o.queries = Limits.getQueries() - q0;
    o.rows = Limits.getQueryRows() - r0;
    o.warnings = r.warnings;
    List<String> keys = new List<String>();
    for (Id rid : r.records.keySet()) {
      keys.add(String.valueOf(rid));
    }
    keys.sort();
    List<String> parts = new List<String>();
    for (String k : keys) {
      parts.add(k + '=' + canon(r.records.get((Id) k)));
    }
    o.tree = String.join(parts, '\n');
    return o;
  }

  /** A value as text with map keys sorted, so equal trees give equal text. */
  private static String canon(Object v) {
    if (v instanceof Map<String, Object>) {
      Map<String, Object> m = (Map<String, Object>) v;
      List<String> keys = new List<String>(m.keySet());
      keys.sort();
      List<String> parts = new List<String>();
      for (String k : keys) {
        parts.add(k + ':' + canon(m.get(k)));
      }
      return '{' + String.join(parts, ',') + '}';
    }
    if (v instanceof List<Object>) {
      List<String> parts = new List<String>();
      for (Object o : (List<Object>) v) {
        parts.add(canon(o));
      }
      return '[' + String.join(parts, ',') + ']';
    }
    return v == null ? 'null' : String.valueOf(v);
  }

  /**
   * Resolves with both engines and asserts parity; returns the step engine's query count, which
   * must also equal `expectedQueries`.
   */
  private static Outcome assertParity(
    String label,
    ODQueryPlanner.Plan plan,
    Set<Id> ids,
    Integer expectedQueries
  ) {
    Outcome before = measure(plan, ids, true);
    Outcome after = measure(plan, ids, false);
    Assert.areEqual(before.tree, after.tree, label + ': data trees differ');
    Assert.areEqual(before.warnings, after.warnings, label + ': warnings');
    Assert.isTrue(
      after.queries <= before.queries,
      label + ': queries ' + after.queries + ' > ' + before.queries
    );
    Assert.isTrue(
      after.rows <= before.rows,
      label + ': rows ' + after.rows + ' > ' + before.rows
    );
    Assert.areEqual(expectedQueries, before.queries, label + ': before');
    Assert.areEqual(expectedQueries, after.queries, label + ': after');
    Assert.isTrue(
      after.queries <= ODQueryGraph.compile(plan).size() + 1,
      label + ': at most one query per step (plus a user-mode retry)'
    );
    System.debug(
      LoggingLevel.INFO,
      'PARITY|' +
        label +
        '|' +
        ids.size() +
        '|' +
        before.queries +
        '|' +
        after.queries +
        '|' +
        before.rows +
        '|' +
        after.rows
    );
    return after;
  }

  private static ODQueryPlanner.Plan plan(String root, String source) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(source);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    return ODQueryPlanner.plan(root, t.collectFieldPaths());
  }

  // ------------------------------------------------------------------ data

  private static Id book;
  private static List<PricebookEntry> entries;

  /** Products and standard price book entries, created by the test runner (not the OD user). */
  private static void products() {
    List<Product2> ps = new List<Product2>{
      new Product2(Name = 'Widget', ProductCode = 'W-1', Family = 'Hardware'),
      new Product2(Name = 'Setup', ProductCode = 'S-1', Family = 'Services'),
      new Product2(Name = 'Support', Family = 'Services')
    };
    insert ps;
    book = Test.getStandardPricebookId();
    entries = new List<PricebookEntry>();
    for (Integer i = 0; i < ps.size(); i++) {
      entries.add(
        new PricebookEntry(
          Pricebook2Id = book,
          Product2Id = ps[i].Id,
          UnitPrice = 100 * (i + 1),
          IsActive = true
        )
      );
    }
    insert entries;
  }

  private class Fixture {
    Account account;
    Contact contact;
    Opportunity opportunity;
    Case caseRecord;
  }

  /** An Account with Contacts, Opportunities (with lines, roles, tasks) and Cases (with comments). */
  private static Fixture fixture(String name) {
    Fixture f = new Fixture();
    f.account = new Account(
      Name = name,
      BillingStreet = '1 High Street',
      BillingCity = 'London',
      BillingPostalCode = 'EC1A 1AA',
      BillingCountry = 'United Kingdom',
      Phone = '0123',
      Industry = 'Technology'
    );
    insert f.account;
    List<Contact> contacts = new List<Contact>{
      new Contact(
        FirstName = 'Ada',
        LastName = name + ' One',
        Email = 'ada@example.com',
        Title = 'Buyer',
        AccountId = f.account.Id,
        MailingCity = 'London'
      ),
      new Contact(LastName = name + ' Two', AccountId = f.account.Id)
    };
    insert contacts;
    f.contact = contacts[0];
    List<Opportunity> opps = new List<Opportunity>{
      new Opportunity(
        Name = name + ' renewal',
        AccountId = f.account.Id,
        StageName = 'Prospecting',
        Probability = 20,
        CloseDate = Date.today().addDays(30),
        Pricebook2Id = book,
        Description = 'Scope & pricing'
      ),
      new Opportunity(
        Name = name + ' won',
        AccountId = f.account.Id,
        StageName = 'Closed Won',
        CloseDate = Date.today().addDays(-3)
      )
    };
    insert opps;
    f.opportunity = opps[0];
    List<OpportunityLineItem> lines = new List<OpportunityLineItem>();
    for (Integer i = 0; i < entries.size(); i++) {
      lines.add(
        new OpportunityLineItem(
          OpportunityId = f.opportunity.Id,
          PricebookEntryId = entries[i].Id,
          Quantity = i + 1,
          UnitPrice = entries[i].UnitPrice,
          Description = i == 1 ? null : 'Line ' + i
        )
      );
    }
    insert lines;
    insert new OpportunityContactRole(
      OpportunityId = f.opportunity.Id,
      ContactId = f.contact.Id,
      Role = 'Decision Maker',
      IsPrimary = true
    );
    insert new Task(
      Subject = 'Call',
      WhatId = f.opportunity.Id,
      WhoId = f.contact.Id,
      ActivityDate = Date.today()
    );
    List<Case> cases = new List<Case>{
      new Case(Subject = name + ' case', ContactId = f.contact.Id),
      new Case(
        Subject = name + ' closed',
        ContactId = f.contact.Id,
        Status = 'Closed'
      )
    };
    insert cases;
    f.caseRecord = cases[0];
    insert new List<CaseComment>{
      new CaseComment(ParentId = f.caseRecord.Id, CommentBody = 'First'),
      new CaseComment(ParentId = f.caseRecord.Id, CommentBody = 'Second')
    };
    return f;
  }

  private static List<Map<String, Object>> samples() {
    StaticResource r = [
      SELECT Body
      FROM StaticResource
      WHERE Name = 'odSamples'
      WITH USER_MODE
      ORDER BY NamespacePrefix NULLS FIRST
      LIMIT 1
    ];
    List<Map<String, Object>> out = new List<Map<String, Object>>();
    for (Object s : (List<Object>) JSON.deserializeUntyped(r.Body.toString())) {
      Map<String, Object> sample = (Map<String, Object>) s;
      // HTML document samples only: a content block has no root object and no query plan of
      // its own, and a Word sample has a .docx file instead of bodyHtml.
      String sampleType = (String) sample.get('templateType');
      if (
        !ODContentBlocks.isBlock(sampleType) &&
        sampleType != ODMergeService.TEMPLATE_TYPE_WORD
      ) {
        out.add(sample);
      }
    }
    return out;
  }

  /** The body and file name pattern field paths of a sample, as publishing plans them. */
  private static ODQueryPlanner.Plan samplePlan(Map<String, Object> sample) {
    ODTemplateCompiler.Template body = ODTemplateCompiler.compile(
      (String) sample.get('bodyHtml')
    );
    Assert.isTrue(body.isValid(), sample.get('name') + ': ' + body.errors);
    Map<String, Set<String>> paths = body.collectFieldPaths();
    String pattern = (String) sample.get('fileNamePattern');
    ODTemplateCompiler.Template fileTpl = ODTemplateCompiler.compile(
      String.isBlank(pattern)
        ? ODMergeService.DEFAULT_FILE_NAME_PATTERN
        : pattern
    );
    if (fileTpl.isValid()) {
      paths.get('').addAll(fileTpl.collectFieldPaths().get(''));
    }
    return ODQueryPlanner.plan((String) sample.get('rootObject'), paths);
  }

  // ------------------------------------------------------------------ sample templates

  @IsTest
  static void everySampleTemplateResolvesIdentically() {
    products();
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = fixture('Sample Co');
      ODQueryPlanner.rowCap();
      Map<String, Id> recordFor = new Map<String, Id>{
        'opportunity' => f.opportunity.Id,
        'account' => f.account.Id,
        'contact' => f.contact.Id,
        'case' => f.caseRecord.Id
      };
      List<Map<String, Object>> all = samples();
      Assert.isTrue(all.size() >= 7, 'samples: ' + all.size());
      for (Map<String, Object> sample : all) {
        String root = ((String) sample.get('rootObject')).toLowerCase();
        Assert.isTrue(recordFor.containsKey(root), 'no fixture for ' + root);
        ODQueryPlanner.Plan p = samplePlan(sample);
        // No sample nests a loop, so every sample is one query: the root with its subqueries.
        Outcome o = assertParity(
          (String) sample.get('name'),
          p,
          new Set<Id>{ recordFor.get(root) },
          1
        );
        Assert.isTrue(o.tree.length() > 40, (String) sample.get('name'));
      }
    }
  }

  @IsTest
  static void sampleQuoteForManyOpportunitiesIsStillOneQuery() {
    products();
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Bulk Quotes');
      insert a;
      List<Opportunity> opps = new List<Opportunity>();
      for (Integer i = 0; i < 50; i++) {
        opps.add(
          new Opportunity(
            Name = 'Quote ' + i,
            AccountId = a.Id,
            StageName = 'Prospecting',
            CloseDate = Date.today().addDays(i),
            Pricebook2Id = book
          )
        );
      }
      insert opps;
      List<OpportunityLineItem> lines = new List<OpportunityLineItem>();
      for (Opportunity o : opps) {
        for (Integer i = 0; i < 2; i++) {
          lines.add(
            new OpportunityLineItem(
              OpportunityId = o.Id,
              PricebookEntryId = entries[i].Id,
              Quantity = i + 1,
              UnitPrice = entries[i].UnitPrice
            )
          );
        }
      }
      insert lines;
      ODQueryPlanner.Plan p = null;
      for (Map<String, Object> sample : samples()) {
        if (sample.get('name') == 'Opportunity Quote') {
          p = samplePlan(sample);
        }
      }
      Assert.isNotNull(p, 'Opportunity Quote sample');
      ODQueryPlanner.rowCap();
      assertParity(
        'Opportunity Quote, 1 record',
        p,
        new Set<Id>{ opps[0].Id },
        1
      );
      assertParity(
        'Opportunity Quote, 50 records',
        p,
        new Map<Id, Opportunity>(opps).keySet(),
        1
      );
    }
  }

  // ------------------------------------------------------------------ planner and resolver cases

  @IsTest
  static void twoLevelPlansResolveIdentically() {
    products();
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = fixture('Two Level');
      Account empty = new Account(Name = 'No children');
      insert empty;
      ODQueryPlanner.rowCap();
      Set<Id> one = new Set<Id>{ f.account.Id };

      assertParity(
        'Account > Contacts > Cases',
        plan(
          'Account',
          '{{Name}}{{BillingAddress.City}}{{Owner.Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}'
        ),
        one,
        2
      );
      assertParity(
        'Three second-level lists',
        plan(
          'Account',
          '{{#each Contacts}}{{Name}}{{Owner.Name}}{{#each Cases}}{{Subject}}{{../Email}}{{/each}}' +
            '{{#each OpportunityContactRoles}}{{Role}}{{Opportunity.Name}}{{/each}}{{/each}}' +
            '{{#each Opportunities}}{{Name}}{{currency Amount}}{{#each OpportunityLineItems}}{{Quantity}}{{Product2.Name}}{{/each}}{{/each}}' +
            '{{count Cases}}{{sum (where Opportunities "IsClosed" false) "Amount"}}'
        ),
        one,
        4
      );
      assertParity(
        'Second-level list with no parent rows',
        plan(
          'Account',
          '{{Name}}{{#each Contacts}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}'
        ),
        new Set<Id>{ empty.Id },
        1
      );
      assertParity(
        'Case > CaseComments',
        plan(
          'Case',
          '{{Subject}}{{Contact.Name}}{{Account.Name}}{{#each CaseComments}}{{CommentBody}}{{/each}}'
        ),
        new Set<Id>{ f.caseRecord.Id },
        1
      );
      assertParity(
        'Opportunity lines, roles and polymorphic tasks',
        plan(
          'Opportunity',
          '{{Name}}{{Owner.Name}}{{Account.Owner.Name}}{{#each OpportunityLineItems}}{{Product2.Family}}{{/each}}' +
          '{{#each OpportunityContactRoles}}{{Contact.Account.Name}}{{/each}}{{#each Tasks}}{{What.Name}}{{Who.Name}}{{/each}}'
        ),
        new Set<Id>{ f.opportunity.Id },
        1
      );
      // Planner warnings (an eleventh level, a missing relationship, a 51-lookup chain) leave
      // the rest of the plan to resolve the same way.
      ODQueryPlanner.Plan warned = plan(
        'Account',
        '{{Bogus__c}}{{#each Widgets}}{{Name}}{{/each}}' +
          '{{#each Contacts}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}' +
          '{{#each Contacts.Cases.CaseComments.A.B.C.D.E.F.G.H}}{{X}}{{/each}}' +
          '{{Owner.' +
          'Manager.'.repeat(50) +
          'Name}}'
      );
      Assert.isFalse(warned.warnings.isEmpty());
      assertParity('Plan with warnings', warned, one, 2);
    }
  }

  @IsTest
  static void truncatedListsWarnIdentically() {
    products();
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = fixture('Capped');
      List<Contact> more = new List<Contact>();
      for (Integer i = 0; i < 4; i++) {
        more.add(
          new Contact(LastName = 'Extra ' + i, AccountId = f.account.Id)
        );
      }
      insert more;
      List<Case> cases = new List<Case>();
      for (Integer i = 0; i < 4; i++) {
        cases.add(new Case(Subject = 'More ' + i, ContactId = f.contact.Id));
      }
      insert cases;
      ODQueryPlanner.childRowCap = 3;
      Outcome o = assertParity(
        'Capped at 3 rows per list',
        plan(
          'Account',
          '{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}'
        ),
        new Set<Id>{ f.account.Id },
        2
      );
      String all = String.join(o.warnings, ' ');
      Assert.isTrue(all.contains('Only the first 3 Contacts rows'), all);
    }
  }

  @IsTest
  static void strippedFieldsWarnIdentically() {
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
    System.runAs(u) {
      ODQueryPlanner.rowCap();
      Outcome o = assertParity(
        'Field stripped for a restricted user',
        p,
        new Set<Id>{ a.Id },
        // The user-mode query that throws doesn't count towards Limits.getQueries(); only the
        // system-mode retry does.
        1
      );
      Assert.isTrue(
        String.join(o.warnings, ' ').contains('Account.Description'),
        String.valueOf(o.warnings)
      );
    }
  }

  // ------------------------------------------------------------------ stored plans

  /** A Query_Tree__c value as published before Plan v2: no "v" and no "steps". */
  private static final String V1_PLAN =
    '{"objectName":"Account","fields":["Id","Name","Phone"],' +
    '"children":[{"relationshipName":"Contacts","key":"contacts","objectName":"Contact",' +
    '"parentField":"AccountId","fields":["Id","LastName"],' +
    '"children":[{"relationshipName":"Cases","key":"cases","objectName":"Case",' +
    '"parentField":"ContactId","fields":["Id","ContactId","Subject"],"children":[]}]}],' +
    '"warnings":[],"invalidPaths":[],"pathWarnings":[]}';

  @IsTest
  static void storedV1PlanResolvesIdentically() {
    products();
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = fixture('Stored');
      ODQueryPlanner.Plan v1 = (ODQueryPlanner.Plan) JSON.deserialize(
        V1_PLAN,
        ODQueryPlanner.Plan.class
      );
      Assert.isNull(v1.v);
      Assert.isNull(v1.steps);
      ODQueryPlanner.rowCap();
      Outcome o = assertParity(
        'Stored v1 plan',
        v1,
        new Set<Id>{ f.account.Id },
        2
      );
      Assert.isTrue(o.tree.contains('Stored case'), o.tree);

      // The same template planned today gives the same steps and data.
      ODQueryPlanner.Plan fresh = plan(
        'Account',
        '{{Name}}{{Phone}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}'
      );
      Assert.areEqual(
        JSON.serialize(fresh.steps),
        JSON.serialize(ODQueryGraph.compile(v1))
      );
      Assert.areEqual(
        o.tree,
        measure(fresh, new Set<Id>{ f.account.Id }, false).tree
      );

      // And a caller passing the v1 plan back (draft preview) merges with it.
      Integer q0 = Limits.getQueries();
      ODMergeService.MergeResult r = ODMergeService.mergeDraft(
        '<p>{{Name}} {{Phone}}</p>{{#each Contacts}}<i>{{LastName}}</i>{{#each Cases}}<b>{{Subject}}</b>{{/each}}{{/each}}',
        '',
        'Account',
        f.account.Id,
        V1_PLAN
      );
      Assert.areEqual(2, Limits.getQueries() - q0, 'the passed plan is used');
      Assert.isTrue(r.html.contains('<b>Stored case</b>'), r.html);
      Assert.isTrue(r.html.contains('<i>Stored One</i>'), r.html);
    }
  }

  // ------------------------------------------------------------------ bulk

  @IsTest
  static void queriesDoNotGrowWithRecordCount() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = new List<Account>();
      for (Integer i = 0; i < 200; i++) {
        accounts.add(new Account(Name = 'Bulk ' + i, BillingCity = 'Leeds'));
      }
      insert accounts;
      List<Contact> contacts = new List<Contact>();
      for (Account a : accounts) {
        contacts.add(new Contact(LastName = 'For ' + a.Name, AccountId = a.Id));
      }
      insert contacts;
      List<Case> cases = new List<Case>();
      for (Contact c : contacts) {
        cases.add(new Case(Subject = 'About ' + c.LastName, ContactId = c.Id));
      }
      insert cases;
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{BillingCity}}{{Owner.Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}{{count Contacts}}'
      );
      ODQueryPlanner.rowCap();
      Outcome oneRecord = assertParity(
        'Bulk, 1 record',
        p,
        new Set<Id>{ accounts[0].Id },
        2
      );
      Outcome manyRecords = assertParity(
        'Bulk, 200 records',
        p,
        new Map<Id, Account>(accounts).keySet(),
        2
      );
      Assert.areEqual(oneRecord.queries, manyRecords.queries);
      Assert.areEqual(
        200 * 3,
        manyRecords.rows,
        'one row per record per level'
      );
    }
  }
}
