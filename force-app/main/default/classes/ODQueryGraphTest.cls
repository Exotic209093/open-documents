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
   * A hand-built three-level tree (an edited Query_Tree__c; the planner stops at two) runs the
   * same queries as before this engine: the third level is ignored, not queried. compile with a
   * higher maxLevel gives one keyed step per level, keyed by the level above.
   */
  @IsTest
  static void deeperStoredTreesStopAtMaxLevels() {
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
        '{{Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}'
      );
      ODQueryPlanner.ChildPlan cc = new ODQueryPlanner.ChildPlan();
      cc.relationshipName = 'CaseComments';
      cc.key = 'casecomments';
      cc.objectName = 'CaseComment';
      cc.parentField = 'ParentId';
      cc.fields = new List<String>{ 'Id', 'CommentBody', 'ParentId' };
      p.children[0].children[0].children.add(cc);

      List<ODQueryGraph.Step> steps = ODQueryGraph.compile(p);
      Assert.areEqual(2, steps.size(), describeSteps(steps));
      Assert.areEqual('contacts.cases', steps[1].node);

      List<ODQueryGraph.Step> deep = ODQueryGraph.compile(p, 3);
      Assert.areEqual(3, deep.size(), describeSteps(deep));
      Assert.areEqual(3, deep[2].level);
      Assert.areEqual('contacts.cases.casecomments', deep[2].node);
      Assert.areEqual('contacts.cases', deep[2].keyNode);

      Set<Id> ids = new Map<Id, Account>(accounts).keySet();
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(p, ids);
      Assert.areEqual(2, Limits.getQueries() - q0, 'third level not queried');
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
      for (Id aid : ids) {
        List<Object> cs = (List<Object>) r.records.get(aid).get('contacts');
        Assert.areEqual(1, cs.size());
        Map<String, Object> kase = (Map<String, Object>) ((List<Object>) ((Map<String, Object>) cs[0])
          .get('cases'))[0];
        Assert.isFalse(kase.containsKey('casecomments'), String.valueOf(kase));
      }
    }
  }
}
