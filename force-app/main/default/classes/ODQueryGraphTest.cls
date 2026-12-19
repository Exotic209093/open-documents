@IsTest
private class ODQueryGraphTest {
  private static ODQueryPlanner.Plan plan(String root, String source) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(source);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    return ODQueryPlanner.plan(root, t.collectFieldPaths());
  }

  private static String describeSteps(List<ODQueryGraph.Step> steps) {
    List<String> out = new List<String>();
    for (ODQueryGraph.Step s : steps) {
      out.add(
        s.id +
          ':' +
          s.level +
          ':' +
          s.kind +
          ':' +
          s.node +
          ':' +
          s.keyNode +
          ':' +
          String.join(s.subqueries, ',')
      );
    }
    return String.join(out, ' | ');
  }

  @IsTest
  static void rootOnlyPlanIsOneStep() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan('Account', '{{Name}}{{Owner.Name}}');
      Assert.areEqual(ODQueryGraph.PLAN_FORMAT, p.v);
      Assert.areEqual(1, p.steps.size());
      ODQueryGraph.Step s = p.steps[0];
      Assert.areEqual(ODQueryGraph.KIND_ROOT, s.kind);
      Assert.areEqual(0, s.level);
      Assert.areEqual('', s.node);
      Assert.isNull(s.keyNode);
      Assert.isTrue(s.subqueries.isEmpty());
      Assert.isTrue(ODQueryGraph.nodes(p).isEmpty());
    }
  }

  @IsTest
  static void childListsBecomeSubqueriesAndKeyedStepsInTreeOrder() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{#each Contacts}}{{#each Cases}}{{Subject}}{{/each}}{{#each OpportunityContactRoles}}{{Role}}{{/each}}{{/each}}' +
        '{{#each Opportunities}}{{#each OpportunityLineItems}}{{Quantity}}{{/each}}{{/each}}{{count Cases}}'
      );
      Assert.areEqual(4, p.steps.size(), describeSteps(p.steps));
      List<String> subs = new List<String>();
      for (ODQueryPlanner.ChildPlan c : p.children) {
        subs.add(c.key);
      }
      Assert.areEqual(subs, p.steps[0].subqueries, 'plan order');
      Assert.areEqual(
        new Set<String>{ 'contacts', 'opportunities', 'cases' },
        new Set<String>(subs)
      );
      List<ODQueryGraph.Step> keyed = p.steps.clone();
      keyed.remove(0);
      Assert.areEqual(
        '1:2:keyed:contacts.cases:contacts:' +
          ' | 2:2:keyed:contacts.opportunitycontactroles:contacts:' +
          ' | 3:2:keyed:opportunities.opportunitylineitems:opportunities:',
        describeSteps(keyed)
      );
      Assert.areEqual(
        describeSteps(p.steps),
        describeSteps(ODQueryGraph.compile(p)),
        'the stored steps are the compiled steps'
      );
      Map<String, ODQueryPlanner.ChildPlan> nodes = ODQueryGraph.nodes(p);
      Assert.areEqual(
        new Set<String>{
          'contacts',
          'opportunities',
          'cases',
          'contacts.cases',
          'contacts.opportunitycontactroles',
          'opportunities.opportunitylineitems'
        },
        nodes.keySet()
      );
      Assert.areEqual('Case', nodes.get('contacts.cases').objectName);
      Assert.areEqual('ContactId', nodes.get('contacts.cases').parentField);
    }
  }

  @IsTest
  static void planWithoutFormatCompilesToTheSameSteps() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}'
      );
      // A plan stored before Plan v2: no "v" and no "steps".
      Map<String, Object> raw = (Map<String, Object>) JSON.deserializeUntyped(
        JSON.serialize(p)
      );
      raw.remove('v');
      raw.remove('steps');
      ODQueryPlanner.Plan old = (ODQueryPlanner.Plan) JSON.deserialize(
        JSON.serialize(raw),
        ODQueryPlanner.Plan.class
      );
      Assert.isNull(old.v);
      Assert.isNull(old.steps);
      Assert.areEqual(
        describeSteps(p.steps),
        describeSteps(ODQueryGraph.compile(old))
      );
      Assert.areEqual(ODQueryPlanner.rootSoql(p), ODQueryPlanner.rootSoql(old));

      ODQueryPlanner.Plan back = (ODQueryPlanner.Plan) JSON.deserialize(
        JSON.serialize(p),
        ODQueryPlanner.Plan.class
      );
      Assert.areEqual(2, back.v);
      Assert.areEqual(describeSteps(p.steps), describeSteps(back.steps));
    }
  }

  @IsTest
  static void toleratesMissingChildLists() {
    ODQueryPlanner.Plan p = new ODQueryPlanner.Plan();
    p.objectName = 'Account';
    p.children = null;
    Assert.areEqual(1, ODQueryGraph.compile(p).size());
    Assert.isTrue(ODQueryGraph.nodes(p).isEmpty());

    ODQueryPlanner.ChildPlan c = new ODQueryPlanner.ChildPlan();
    c.key = 'contacts';
    c.children = null;
    p.children = new List<ODQueryPlanner.ChildPlan>{ c };
    Assert.areEqual(1, ODQueryGraph.compile(p).size());
    Assert.areEqual(1, ODQueryGraph.nodes(p).size());
  }

  @IsTest
  static void storedStepsNeverChangeWhatIsQueried() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Tamper', 2);
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{#each Contacts}}{{LastName}}{{/each}}'
      );
      ODDataResolver.Result clean = ODDataResolver.resolve(
        p,
        new Set<Id>{ a.Id }
      );
      ODQueryGraph.Step bogus = new ODQueryGraph.Step();
      bogus.id = 0;
      bogus.level = 2;
      bogus.kind = ODQueryGraph.KIND_KEYED;
      bogus.node = 'contacts.bogus';
      bogus.keyNode = 'contacts';
      p.steps = new List<ODQueryGraph.Step>{ bogus };
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(p, new Set<Id>{ a.Id });
      Assert.areEqual(1, Limits.getQueries() - q0);
      Assert.areEqual(JSON.serialize(clean.records), JSON.serialize(r.records));
    }
  }

  /**
   * A three-level tree folds: the keyed step for the second level carries the third as a
   * subquery, so 3 levels cost 2 queries. compile with a lower maxLevel leaves deeper levels out,
   * and a stored tree deeper than MAX_LEVELS is not queried below it.
   */
  @IsTest
  static void thirdLevelFoldsIntoTheKeyedStep() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = new List<Account>();
      for (Integer i = 0; i < 3; i++) {
        accounts.add(new Account(Name = 'Deep ' + i));
      }
      insert accounts;
      List<Contact> contacts = new List<Contact>();
      for (Account a : accounts) {
        contacts.add(new Contact(LastName = 'C ' + a.Name, AccountId = a.Id));
      }
      insert contacts;
      List<Case> cases = new List<Case>();
      for (Contact c : contacts) {
        cases.add(new Case(Subject = 'S ' + c.LastName, ContactId = c.Id));
      }
      insert cases;
      List<CaseComment> comments = new List<CaseComment>();
      for (Case c : cases) {
        comments.add(new CaseComment(ParentId = c.Id, CommentBody = 'one'));
        comments.add(new CaseComment(ParentId = c.Id, CommentBody = 'two'));
      }
      insert comments;

      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}' +
        '{{#each CaseComments}}{{CommentBody}}{{/each}}{{/each}}{{/each}}'
      );
      List<ODQueryGraph.Step> steps = ODQueryGraph.compile(p);
      Assert.areEqual(
        '0:0:root::null:contacts | 1:2:keyed:contacts.cases:contacts:contacts.cases.casecomments',
        describeSteps(steps)
      );
      Assert.areEqual(describeSteps(p.steps), describeSteps(steps));

      List<ODQueryGraph.Step> shallow = ODQueryGraph.compile(p, 2);
      Assert.areEqual(
        '0:0:root::null:contacts | 1:2:keyed:contacts.cases:contacts:',
        describeSteps(shallow)
      );
      Assert.areEqual(
        '0:0:root::null:',
        describeSteps(ODQueryGraph.compile(p, 0)),
        'below 1, only the root fields'
      );

      Set<Id> ids = new Map<Id, Account>(accounts).keySet();
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(p, ids);
      Assert.areEqual(2, Limits.getQueries() - q0, 'three levels, two queries');
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
      for (Id aid : ids) {
        List<Object> cs = (List<Object>) r.records.get(aid).get('contacts');
        Assert.areEqual(1, cs.size());
        Map<String, Object> kase = (Map<String, Object>) ((List<Object>) ((Map<String, Object>) cs[0])
          .get('cases'))[0];
        Assert.areEqual(
          2,
          ((List<Object>) kase.get('casecomments')).size(),
          String.valueOf(kase)
        );
      }
    }
  }

  /** A stored tree deeper than MAX_LEVELS (an edited Query_Tree__c) stops at MAX_LEVELS. */
  @IsTest
  static void deeperStoredTreesStopAtMaxLevels() {
    ODQueryPlanner.Plan p = new ODQueryPlanner.Plan();
    p.objectName = 'Account';
    p.fields = new List<String>{ 'Id' };
    List<ODQueryPlanner.ChildPlan> level = p.children;
    for (Integer i = 1; i <= ODQueryGraph.MAX_LEVELS + 3; i++) {
      ODQueryPlanner.ChildPlan c = new ODQueryPlanner.ChildPlan();
      c.relationshipName = 'ChildAccounts';
      c.key = 'childaccounts';
      c.objectName = 'Account';
      c.parentField = 'ParentId';
      c.fields = new List<String>{ 'Id', 'ParentId' };
      level.add(c);
      level = c.children;
    }
    List<ODQueryGraph.Step> steps = ODQueryGraph.compile(p);
    // Root (levels 0 and 1), then keyed steps at 2, 4, 6, 8 (each with the next level as a
    // subquery) and 10.
    Assert.areEqual(6, steps.size(), describeSteps(steps));
    Integer deepest = 0;
    for (ODQueryGraph.Step s : steps) {
      deepest = Math.max(deepest, s.level + (s.subqueries.isEmpty() ? 0 : 1));
    }
    Assert.areEqual(ODQueryGraph.MAX_LEVELS, deepest);
    Assert.isTrue(steps[5].subqueries.isEmpty(), 'level 11 is not fetched');
  }

  /** A node with more than 20 child lists fetches the first 20 as subqueries; the rest are keyed. */
  @IsTest
  static void subqueriesStopAtTwentyPerQuery() {
    ODQueryPlanner.Plan p = new ODQueryPlanner.Plan();
    p.objectName = 'Account';
    p.fields = new List<String>{ 'Id' };
    for (Integer i = 0; i < 22; i++) {
      ODQueryPlanner.ChildPlan c = new ODQueryPlanner.ChildPlan();
      c.relationshipName = 'Rel' + i;
      c.key = 'rel' + i;
      p.children.add(c);
    }
    List<ODQueryGraph.Step> steps = ODQueryGraph.compile(p);
    Assert.areEqual(3, steps.size());
    Assert.areEqual(ODQueryGraph.MAX_SUBQUERIES, steps[0].subqueries.size());
    Assert.areEqual('rel20', steps[1].node);
    Assert.areEqual(1, steps[1].level);
    Assert.areEqual('', steps[1].keyNode);
    Assert.areEqual('rel21', steps[2].node);
  }
}
