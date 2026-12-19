/**
 * Polymorphic lookups (Data Models PR 7): a field through What, Who or Owner loads for every
 * object the lookup can point to that has it, with TYPEOF in the query that owns the lookup, and
 * {{typeOf}} names the object a lookup points to. Query counts are asserted with
 * Limits.getQueries().
 */
@IsTest
private class ODPolymorphicLookupsTest {
  private static ODQueryPlanner.Plan plan(String root, String source) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(source);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    return ODQueryPlanner.plan(root, t.collectFieldPaths());
  }

  private static String mergeHtml(String body, String root, Id recordId) {
    return ODMergeService.mergeDraft(body, '', root, recordId).html;
  }

  private static ODQueryPlanner.PolyPlan poly(
    List<ODQueryPlanner.PolyPlan> polys,
    String key
  ) {
    for (
      ODQueryPlanner.PolyPlan pp : polys == null
        ? new List<ODQueryPlanner.PolyPlan>()
        : polys
    ) {
      if (pp.key == key) {
        return pp;
      }
    }
    return null;
  }

  private static ODQueryPlanner.TypePlan type(
    ODQueryPlanner.PolyPlan pp,
    String objectName
  ) {
    for (ODQueryPlanner.TypePlan t : pp.types) {
      if (t.objectName == objectName) {
        return t;
      }
    }
    return null;
  }

  private class Fixture {
    Account acct;
    Opportunity opp;
    Task onOpp;
    Task onAcct;
    Task onNothing;
  }

  private static Fixture tasks() {
    Fixture f = new Fixture();
    f.acct = new Account(Name = 'Poly Account', Industry = 'Energy');
    insert f.acct;
    f.opp = new Opportunity(
      Name = 'Poly Deal',
      StageName = 'Prospecting',
      CloseDate = Date.newInstance(2026, 12, 19),
      Amount = 1234,
      AccountId = f.acct.Id
    );
    insert f.opp;
    f.onOpp = new Task(Subject = 'On deal', WhatId = f.opp.Id);
    f.onAcct = new Task(Subject = 'On account', WhatId = f.acct.Id);
    f.onNothing = new Task(Subject = 'On nothing');
    insert new List<Task>{ f.onOpp, f.onAcct, f.onNothing };
    return f;
  }

  // ------------------------------------------------------------------ fields through a lookup

  @IsTest
  static void fieldLoadsForTheObjectsThatHaveIt() {
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = tasks();
      String body = '<b>{{What.Amount}}</b><i>{{What.Industry}}</i><u>{{What.Name}}</u><s>{{typeOf What}}</s>';
      ODQueryPlanner.Plan p = plan('Task', body);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      ODQueryPlanner.PolyPlan what = poly(p.polys, 'what');
      Assert.isNotNull(what, JSON.serialize(p));
      Assert.areEqual('What', what.relationshipName);
      // The Name fields move from the plain fields into the TYPEOF.
      Assert.isFalse(p.fields.contains('What.Name'), String.valueOf(p.fields));
      Assert.areEqual(new List<String>{ 'Id', 'Name' }, what.elseFields);
      ODQueryPlanner.TypePlan opp = type(what, 'Opportunity');
      Assert.isNotNull(opp, JSON.serialize(what));
      Assert.isTrue(opp.fields.contains('Amount'), String.valueOf(opp.fields));
      Assert.isTrue(opp.fields.contains('Name'), String.valueOf(opp.fields));
      Assert.isTrue(
        type(what, 'Account').fields.contains('Industry'),
        JSON.serialize(what)
      );
      String soql = ODQueryPlanner.rootSoql(p);
      Assert.isTrue(soql.contains('TYPEOF What WHEN Account THEN '), soql);
      Assert.isTrue(soql.contains(' ELSE Id, Name END'), soql);
      Assert.areEqual(1, p.steps.size());

      Set<Id> ids = new Set<Id>{ f.onOpp.Id, f.onAcct.Id, f.onNothing.Id };
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(p, ids);
      Assert.areEqual(p.steps.size(), Limits.getQueries() - q0, 'queries');
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
      Map<String, Object> onOpp = (Map<String, Object>) r.records.get(
          f.onOpp.Id
        )
        .get('what');
      Assert.areEqual('Opportunity', onOpp.get('@type'));
      Assert.areEqual(1234, (Decimal) onOpp.get('amount'));

      String deal = mergeHtml(body, 'Task', f.onOpp.Id);
      Assert.isTrue(deal.contains('<i></i>'), deal);
      Assert.isTrue(deal.contains('<u>Poly Deal</u>'), deal);
      Assert.isTrue(deal.contains('<s>Opportunity</s>'), deal);
      Assert.isFalse(deal.contains('<b></b>'), deal);
      Assert.isTrue(deal.contains('1,234'), deal);
      String acct = mergeHtml(body, 'Task', f.onAcct.Id);
      Assert.isTrue(acct.contains('<b></b>'), acct);
      Assert.isTrue(acct.contains('<i>Energy</i>'), acct);
      Assert.isTrue(acct.contains('<u>Poly Account</u>'), acct);
      Assert.isTrue(acct.contains('<s>Account</s>'), acct);
      String none = mergeHtml(body, 'Task', f.onNothing.Id);
      Assert.isTrue(none.contains('<b></b><i></i><u></u><s></s>'), none);
    }
  }

  @IsTest
  static void nameFieldsAloneStayPlain() {
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = tasks();
      ODQueryPlanner.Plan p = plan(
        'Task',
        '{{What.Name}} {{Owner.Email}} {{typeOf What}}'
      );
      Assert.isNull(p.polys, JSON.serialize(p.polys));
      Assert.isTrue(p.fields.contains('What.Name'), String.valueOf(p.fields));
      Assert.isTrue(p.fields.contains('Owner.Email'), String.valueOf(p.fields));
      Assert.isFalse(ODQueryPlanner.rootSoql(p).contains('TYPEOF'));
      // typeOf still names the object, from the lookup's Id.
      String html = mergeHtml('<s>{{typeOf What}}</s>', 'Task', f.onOpp.Id);
      Assert.isTrue(html.contains('<s>Opportunity</s>'), html);
    }
  }

  @IsTest
  static void aFieldNoObjectHasUsesNameAsBefore() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Task',
        '{{What.No_Such_Field_Anywhere__c}}'
      );
      Assert.isNull(p.polys);
      Assert.isTrue(p.fields.contains('What.Name'), String.valueOf(p.fields));
      Assert.areEqual(1, p.warnings.size());
      Assert.isTrue(
        p.warnings[0].contains('can point to more than one object'),
        p.warnings[0]
      );
    }
  }

  @IsTest
  static void lookupsInsideTheBranchFollowEachType() {
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = tasks();
      String body = '<b>{{What.Account.Name}}</b><i>{{What.Account.Owner.Name}}</i>';
      ODQueryPlanner.Plan p = plan('Task', body);
      ODQueryPlanner.TypePlan opp = type(poly(p.polys, 'what'), 'Opportunity');
      Assert.isTrue(
        opp.fields.contains('Account.Owner.Name'),
        String.valueOf(opp.fields)
      );
      String html = mergeHtml(body, 'Task', f.onOpp.Id);
      Assert.isTrue(html.contains('<b>Poly Account</b>'), html);
      Assert.isFalse(html.contains('<i></i>'), html);
      // An Account has no Account lookup: blank.
      String acct = mergeHtml(body, 'Task', f.onAcct.Id);
      Assert.isTrue(acct.contains('<b></b><i></i>'), acct);
    }
  }

  @IsTest
  static void longPathsPastTheLookupReRootPerType() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> chain = new List<Account>();
      for (Integer i = 0; i < 6; i++) {
        chain.add(new Account(Name = 'Up ' + i));
      }
      insert chain;
      for (Integer i = 0; i < 5; i++) {
        chain[i].ParentId = chain[i + 1].Id;
      }
      update chain;
      Opportunity opp = new Opportunity(
        Name = 'Deep',
        StageName = 'Prospecting',
        CloseDate = Date.newInstance(2026, 12, 19),
        AccountId = chain[0].Id
      );
      insert opp;
      Task t = new Task(Subject = 'Deep', WhatId = opp.Id);
      insert t;
      // What + Account + 5 Parents: the branch loads four lookups, a re-root the rest.
      String path = 'What.Account.Parent.Parent.Parent.Parent.Parent.Name';
      ODQueryPlanner.Plan p = plan('Task', '<b>{{' + path + '}}</b>');
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      ODQueryPlanner.TypePlan oppType = type(
        poly(p.polys, 'what'),
        'Opportunity'
      );
      Assert.isTrue(
        oppType.fields.contains('Account.Parent.Parent.Parent.Id'),
        String.valueOf(oppType.fields)
      );
      Assert.areEqual(1, oppType.reroots.size());
      String via = 'what:opportunity.account.parent.parent.parent';
      ODQueryGraph.Step reroot;
      for (ODQueryGraph.Step s : p.steps) {
        if (s.via == via) {
          reroot = s;
        }
      }
      Assert.isNotNull(reroot, JSON.serialize(p.steps));
      Assert.areEqual(ODQueryGraph.KIND_REROOT, reroot.kind);
      Assert.isTrue(
        ODQueryGraph.reroots(p).containsKey(ODQueryGraph.rerootKey('', via))
      );

      // Only the Opportunity branch has records to load: 2 queries.
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(p, new Set<Id>{ t.Id });
      Assert.areEqual(2, Limits.getQueries() - q0, 'queries');
      Map<String, Object> cur = r.records.get(t.Id);
      Object value;
      for (String seg : path.toLowerCase().split('\\.')) {
        value = cur.get(seg);
        if (value instanceof Map<String, Object>) {
          cur = (Map<String, Object>) value;
        }
      }
      Assert.areEqual('Up 5', value);
      String html = mergeHtml('<b>{{' + path + '}}</b>', 'Task', t.Id);
      Assert.isTrue(html.contains('<b>Up 5</b>'), html);
    }
  }

  @IsTest
  static void aLookupAfterLookupsIsReRootedAtTheRecordBeforeIt() {
    System.runAs(ODTestFactory.adminUser()) {
      Case parent = new Case(Subject = 'Parent case', Status = 'New');
      insert parent;
      Case child = new Case(
        Subject = 'Child case',
        Status = 'New',
        ParentId = parent.Id
      );
      insert child;
      update new User(Id = UserInfo.getUserId(), Department = 'Poly Dept');
      String body = '<b>{{Parent.Owner.Department}}</b><i>{{Parent.Owner.Name}}</i><s>{{typeOf Parent.Owner}}</s>';
      ODQueryPlanner.Plan p = plan('Case', body);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.isTrue(p.fields.contains('Parent.Id'), String.valueOf(p.fields));
      Assert.isTrue(
        p.fields.contains('Parent.Owner.Name'),
        String.valueOf(p.fields)
      );
      Assert.areEqual(1, p.reroots.size());
      Assert.areEqual('Parent', p.reroots[0].path);
      ODQueryPlanner.PolyPlan owner = poly(p.reroots[0].polys, 'owner');
      Assert.isNotNull(owner, JSON.serialize(p.reroots[0]));
      Assert.isTrue(
        type(owner, 'User').fields.contains('Department'),
        JSON.serialize(owner)
      );
      String rerootSoql = ODQueryPlanner.rerootSoql(p.reroots[0]);
      Assert.isTrue(
        rerootSoql.contains('TYPEOF Owner WHEN User THEN'),
        rerootSoql
      );
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(
        p,
        new Set<Id>{ child.Id }
      );
      Assert.areEqual(2, Limits.getQueries() - q0, 'queries');
      Map<String, Object> parentMap = (Map<String, Object>) r.records.get(
          child.Id
        )
        .get('parent');
      Map<String, Object> ownerMap = (Map<String, Object>) parentMap.get(
        'owner'
      );
      // Merged into the Name record the root query loaded, now typed User.
      Assert.areEqual('User', ownerMap.get('@type'));
      Assert.areEqual('Poly Dept', ownerMap.get('department'));
      Assert.isNotNull(ownerMap.get('name'));

      String html = mergeHtml(body, 'Case', child.Id);
      Assert.isTrue(html.contains('<b>Poly Dept</b>'), html);
      Assert.isFalse(html.contains('<i></i>'), html);
      Assert.isTrue(html.contains('<s>User</s>'), html);
    }
  }

  @IsTest
  static void anObjectWithoutNameGetsItsNameField() {
    System.runAs(ODTestFactory.adminUser()) {
      Case c = new Case(Subject = 'Named', Status = 'Working');
      insert c;
      String caseNumber = [SELECT CaseNumber FROM Case WHERE Id = :c.Id]
      .CaseNumber;
      Task t = new Task(Subject = 'On case', WhatId = c.Id);
      insert t;
      String body = '<b>{{What.Name}}</b><i>{{What.Status}}</i>';
      ODQueryPlanner.Plan p = plan('Task', body);
      ODQueryPlanner.TypePlan caseType = type(poly(p.polys, 'what'), 'Case');
      Assert.areEqual('CaseNumber', caseType.nameField);
      String html = mergeHtml(body, 'Task', t.Id);
      Assert.isTrue(html.contains('<b>' + caseNumber + '</b>'), html);
      Assert.isTrue(html.contains('<i>Working</i>'), html);
    }
  }

  // ------------------------------------------------------------------ lists

  @IsTest
  static void typeOfWorksInSubqueriesAndKeyedSteps() {
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = tasks();
      Contact c = new Contact(LastName = 'Poly', AccountId = f.acct.Id);
      insert c;
      insert new Task(Subject = 'Call', WhoId = c.Id, WhatId = f.opp.Id);
      String body =
        '{{#each Tasks}}[{{Subject}}:{{typeOf What}}:{{What.Industry}}]{{/each}}' +
        '{{#each Contacts}}{{#each Tasks}}<p>{{What.Amount}}|{{typeOf}}</p>{{/each}}{{/each}}';
      ODQueryPlanner.Plan p = plan('Account', body);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Map<String, ODQueryPlanner.ChildPlan> nodes = ODQueryGraph.nodes(p);
      Assert.isNotNull(poly(nodes.get('tasks').polys, 'what'));
      Assert.isNotNull(poly(nodes.get('contacts.tasks').polys, 'what'));
      Assert.isTrue(ODQueryPlanner.rootSoql(p).contains('TYPEOF What'));
      String keyed = ODQueryPlanner.keyedSoql(
        nodes.get('contacts.tasks'),
        null
      );
      Assert.isTrue(keyed.contains('WHEN Opportunity THEN Id, Amount'), keyed);
      Integer q0 = Limits.getQueries();
      ODDataResolver.resolve(p, new Set<Id>{ f.acct.Id });
      Assert.areEqual(p.steps.size(), Limits.getQueries() - q0);
      String html = mergeHtml(body, 'Account', f.acct.Id);
      Assert.isTrue(html.contains('[On account:Account:Energy]'), html);
      Assert.isTrue(html.contains('|Task</p>'), html);
      Assert.isTrue(html.contains('1,234'), html);
    }
  }

  // ------------------------------------------------------------------ helper

  @IsTest
  static void typeOfTakesNoneOrOneArgument() {
    Assert.isTrue(ODTemplateCompiler.compile('{{typeOf}}').isValid());
    Assert.isTrue(
      ODTemplateCompiler.compile(
          '{{#if (eq (typeOf What) "Opportunity")}}x{{/if}}'
        )
        .isValid()
    );
    ODTemplateCompiler.Template bad = ODTemplateCompiler.compile(
      '{{typeOf What Who}}'
    );
    Assert.isFalse(bad.isValid());
    Assert.isTrue(
      String.valueOf(bad.errors)
        .contains('Helper "typeOf" takes 0 to 1 arguments'),
      String.valueOf(bad.errors)
    );
    Map<String, Object> helpers = (Map<String, Object>) ODTemplateCompiler.grammar()
      .get('helpers');
    Assert.areEqual(
      new List<Object>{ 0, 1 },
      (List<Object>) helpers.get('typeOf')
    );
    // Plain data: the record's type, the object of a Name record's Id, or blank.
    Map<String, Object> data = new Map<String, Object>{
      '@type' => 'Opportunity',
      'account' => new Map<String, Object>{ '@type' => 'Account' },
      'what' => new Map<String, Object>{
        '@type' => 'Name',
        'id' => ODTestFactory.fakeId(Contract.SObjectType)
      },
      'plain' => new Map<String, Object>{ 'name' => 'x' }
    };
    String html = ODMergeEngine.render(
        ODTemplateCompiler.compile(
          '{{typeOf}}/{{typeOf Account}}/{{typeOf What}}/{{typeOf Plain}}/{{typeOf Missing}}'
        ),
        data
      )
      .html;
    Assert.areEqual('Opportunity/Account/Contract//', html);
  }

  // ------------------------------------------------------------------ fields the user can't read

  /**
   * #494: a Name field copied into a WHEN branch can be one the running user can't read
   * (Contract Name in a default org). The branch leaves it out, so the user-mode query runs.
   */
  @IsTest
  static void nameFieldsTheUserCantReadStayOutOfTheBranch() {
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = tasks();
      String body = '<b>{{What.Name}}</b><i>{{What.Account.Name}}</i>';
      ODQueryPlanner.Plan p = plan('Task', body);
      String soql = ODQueryPlanner.rootSoql(p);
      Assert.isTrue(soql.contains('TYPEOF What WHEN '), soql);
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(
        p,
        new Set<Id>{ f.onOpp.Id, f.onAcct.Id }
      );
      Assert.areEqual(p.steps.size(), Limits.getQueries() - q0, 'queries');
      Assert.areEqual(0, ODDataResolver.fallbackQueries, 'fallback');
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
      String deal = mergeHtml(body, 'Task', f.onOpp.Id);
      Assert.isTrue(deal.contains('<b>Poly Deal</b>'), deal);
      Assert.isTrue(deal.contains('<i>Poly Account</i>'), deal);
    }
  }

  @IsTest
  static void aBranchFieldTheUserCantReadIsLeftOutWithAWarning() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Phone' },
      null
    );
    System.runAs(new User(Id = UserInfo.getUserId())) {
      PermissionSet ps = new PermissionSet(
        Name = 'OD_Test_Task_What',
        Label = 'OD Test Task What'
      );
      insert ps;
      insert new FieldPermissions(
        ParentId = ps.Id,
        SobjectType = 'Task',
        Field = 'Task.WhatId',
        PermissionsRead = true
      );
      insert new PermissionSetAssignment(
        AssigneeId = u.Id,
        PermissionSetId = ps.Id
      );
    }
    Account a = new Account(
      Name = 'Poly Account',
      Phone = '555',
      Industry = 'Energy',
      OwnerId = u.Id
    );
    insert a;
    Task onAcct = new Task(
      Subject = 'On account',
      WhatId = a.Id,
      OwnerId = u.Id
    );
    Task onNothing = new Task(Subject = 'On nothing', OwnerId = u.Id);
    insert new List<Task>{ onAcct, onNothing };
    System.runAs(u) {
      String warning = 'You don\'t have access to Account.Industry, so it was left blank.';

      // Industry is left out of the query, and the branch stays for Phone.
      ODQueryPlanner.Plan p = plan(
        'Task',
        '{{What.Phone}}{{What.Industry}}{{typeOf What}}'
      );
      String soql = ODQueryPlanner.rootSoql(p);
      Assert.isTrue(soql.contains('WHEN Account THEN '), soql);
      Assert.isTrue(soql.contains('Phone'), soql);
      Assert.isFalse(soql.contains('Industry'), soql);
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(
        p,
        new Set<Id>{ onAcct.Id, onNothing.Id }
      );
      Assert.areEqual(p.steps.size(), Limits.getQueries() - q0, 'queries');
      Map<String, Object> what = (Map<String, Object>) r.records.get(onAcct.Id)
        .get('what');
      Assert.areEqual('Account', what.get('@type'));
      Assert.areEqual('555', what.get('phone'));
      Assert.isFalse(what.containsKey('industry'), String.valueOf(what));
      Assert.areEqual(new List<String>{ warning }, r.warnings);

      // No field left: the branch loads the Id, so the lookup still has its object type.
      p = plan('Task', '{{What.Industry}}');
      soql = ODQueryPlanner.rootSoql(p);
      Assert.isTrue(soql.contains('WHEN Account THEN Id'), soql);
      Assert.isFalse(soql.contains('Industry'), soql);
      q0 = Limits.getQueries();
      r = ODDataResolver.resolve(p, new Set<Id>{ onAcct.Id });
      Assert.areEqual(p.steps.size(), Limits.getQueries() - q0, 'queries');
      what = (Map<String, Object>) r.records.get(onAcct.Id).get('what');
      Assert.areEqual('Account', what.get('@type'));
      Assert.isFalse(what.containsKey('industry'), String.valueOf(what));
      Assert.areEqual(new List<String>{ warning }, r.warnings);

      // A row whose lookup points nowhere has nothing to warn about.
      r = ODDataResolver.resolve(p, new Set<Id>{ onNothing.Id });
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
      Assert.areEqual(0, ODDataResolver.fallbackQueries, 'fallback');
    }
  }

  // ------------------------------------------------------------------ stored plans

  @IsTest
  static void aStoredPlanCantAddObjectsOrFields() {
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = tasks();
      ODQueryPlanner.Plan p = plan('Task', '{{What.Amount}}');
      ODQueryPlanner.PolyPlan what = poly(p.polys, 'what');
      ODQueryPlanner.TypePlan bad = new ODQueryPlanner.TypePlan();
      bad.objectName = 'Account WHERE Name != null';
      bad.fields = new List<String>{ 'Id' };
      what.types.add(bad);
      ODQueryPlanner.TypePlan badFields = new ODQueryPlanner.TypePlan();
      badFields.objectName = 'Contract';
      badFields.fields = new List<String>{ 'Id, (SELECT Id FROM Contacts)' };
      what.types.add(badFields);
      ODQueryPlanner.TypePlan missing = new ODQueryPlanner.TypePlan();
      missing.objectName = 'No_Such_Object__c';
      missing.fields = new List<String>{ 'Id' };
      what.types.add(missing);
      String soql = ODQueryPlanner.rootSoql(p);
      Assert.isFalse(soql.contains('WHERE Name'), soql);
      Assert.isFalse(soql.contains('Contract'), soql);
      Assert.isFalse(soql.contains('No_Such_Object__c'), soql);
      ODDataResolver.Result r = ODDataResolver.resolve(
        p,
        new Set<Id>{ f.onOpp.Id }
      );
      Assert.areEqual(
        1234,
        (Decimal) ((Map<String, Object>) r.records.get(f.onOpp.Id).get('what'))
          .get('amount')
      );
    }
  }

  @IsTest
  static void aDraftPlanWithTypeOfIsPlannedAgain() {
    System.runAs(ODTestFactory.adminUser()) {
      Fixture f = tasks();
      String body = '<b>{{What.Amount}}</b>';
      ODQueryPlanner.Plan p = plan('Task', body);
      // A caller's plan with TYPEOF branches is never trusted: the draft is planned again.
      poly(p.polys, 'what').types[0].fields.add('Name');
      ODMergeService.MergeResult res = ODMergeService.mergeDraft(
        body,
        '',
        'Task',
        f.onOpp.Id,
        JSON.serialize(p)
      );
      Assert.isTrue(res.html.contains('1,234'), res.html);
      Assert.isFalse(
        ODMergeService.draftPlanCovers(
          p,
          'Task',
          ODTemplateCompiler.compile(body).collectFieldPaths()
        )
      );
    }
  }
}
