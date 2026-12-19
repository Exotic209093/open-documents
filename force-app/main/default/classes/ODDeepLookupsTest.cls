/**
 * Lookup paths longer than SOQL's five hops (Data Models PR 5): re-root steps continue from the
 * hop-5 records' Ids, one query per five hops for every record in the run. Query counts are
 * asserted with Limits.getQueries().
 */
@IsTest
private class ODDeepLookupsTest {
  private static ODQueryPlanner.Plan plan(String root, String source) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(source);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    return ODQueryPlanner.plan(root, t.collectFieldPaths());
  }

  private class Measured {
    ODDataResolver.Result result;
    Integer queries;
    Integer rows;
  }

  private static Measured resolve(
    String label,
    ODQueryPlanner.Plan p,
    Set<Id> ids,
    Integer expectedQueries
  ) {
    Integer q0 = Limits.getQueries();
    Integer r0 = Limits.getQueryRows();
    Measured m = new Measured();
    m.result = ODDataResolver.resolve(p, ids);
    m.queries = Limits.getQueries() - q0;
    m.rows = Limits.getQueryRows() - r0;
    System.debug(
      LoggingLevel.INFO,
      'DEEPLOOKUP|' + label + '|' + ids.size() + '|' + m.queries + '|' + m.rows
    );
    Assert.areEqual(expectedQueries, m.queries, label + ': queries');
    return m;
  }

  /** `rel` repeated `hops` times, dotted, then `field` (if any). */
  private static String hops(String rel, Integer hops, String field) {
    List<String> segs = new List<String>();
    for (Integer i = 0; i < hops; i++) {
      segs.add(rel);
    }
    if (field != null) {
      segs.add(field);
    }
    return String.join(segs, '.');
  }

  /** `size` accounts where account i's parent is account i + 1; returns them in order. */
  private static List<Account> ancestors(
    String prefix,
    Integer size,
    Id ownerId
  ) {
    List<Account> chain = new List<Account>();
    for (Integer i = 0; i < size; i++) {
      Account a = new Account(Name = prefix + ' ' + i, Description = 'D' + i);
      if (ownerId != null) {
        a.OwnerId = ownerId;
      }
      chain.add(a);
    }
    insert chain;
    for (Integer i = 0; i < size - 1; i++) {
      chain[i].ParentId = chain[i + 1].Id;
    }
    update chain;
    return chain;
  }

  private static Object valueAt(Map<String, Object> m, String path) {
    Object cur = m;
    for (String seg : path.toLowerCase().split('\\.')) {
      if (!(cur instanceof Map<String, Object>)) {
        return null;
      }
      cur = ((Map<String, Object>) cur).get(seg);
    }
    return cur;
  }

  // ------------------------------------------------------------------ chains

  @IsTest
  static void twelveHopsResolveInThreeQueries() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> chain = ancestors('Chain', 13, null);
      String path = hops('Parent', 12, 'Name');
      ODQueryPlanner.Plan p = plan('Account', '{{' + path + '}}');
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.isTrue(
        p.fields.contains(hops('Parent', 5, 'Id')),
        String.valueOf(p.fields)
      );
      Assert.areEqual(1, p.reroots.size());
      Assert.areEqual(hops('Parent', 5, null), p.reroots[0].path);
      Assert.areEqual('Account', p.reroots[0].objectName);
      Assert.areEqual(1, p.reroots[0].reroots.size());
      Assert.isTrue(
        p.reroots[0].reroots[0].fields.contains(hops('Parent', 2, 'Name')),
        String.valueOf(p.reroots[0].reroots[0].fields)
      );
      Assert.areEqual(3, p.steps.size());
      Assert.areEqual(ODQueryGraph.KIND_REROOT, p.steps[1].kind);
      Assert.areEqual(hops('parent', 5, null), p.steps[1].via);
      Assert.areEqual(hops('parent', 10, null), p.steps[2].via);
      Assert.areEqual('', p.steps[2].keyNode);

      Measured m = resolve('12 hops', p, new Set<Id>{ chain[0].Id }, 3);
      Assert.areEqual(3, m.rows);
      Assert.areEqual(
        'Chain 12',
        valueAt(m.result.records.get(chain[0].Id), path)
      );
      String html = ODMergeService.mergeDraft(
          '<b>{{' + path + '}}</b><i>{{' + hops('Parent', 3, 'Name') + '}}</i>',
          '',
          'Account',
          chain[0].Id
        )
        .html;
      Assert.isTrue(html.contains('<b>Chain 12</b>'), html);
      Assert.isTrue(html.contains('<i>Chain 3</i>'), html);
    }
  }

  @IsTest
  static void fiftyHopsAreTenQueriesForOneRecordOrTwoHundred() {
    System.runAs(ODTestFactory.adminUser()) {
      // 51 ancestors, and 200 leaves whose parent is the first of them.
      List<Account> chain = ancestors('Up', 51, null);
      List<Account> leaves = new List<Account>();
      for (Integer i = 0; i < 200; i++) {
        leaves.add(new Account(Name = 'Leaf ' + i, ParentId = chain[0].Id));
      }
      insert leaves;
      String path = hops('Parent', 50, 'Name');
      ODQueryPlanner.Plan p = plan('Account', '{{' + path + '}}');
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual(10, p.steps.size());

      Measured one = resolve(
        '50 hops, 1 record',
        p,
        new Set<Id>{ leaves[0].Id },
        10
      );
      Assert.areEqual(10, one.rows);
      Assert.areEqual(
        'Up 49',
        valueAt(one.result.records.get(leaves[0].Id), path)
      );
      Set<Id> ids = new Map<Id, Account>(leaves).keySet();
      Measured many = resolve('50 hops, 200 records', p, ids, 10);
      Assert.areEqual(200 + 9, many.rows, 'the shared ancestors once');
      for (Id lid : ids) {
        Assert.areEqual('Up 49', valueAt(many.result.records.get(lid), path));
      }

      // One more lookup is a warning, located at the path.
      String tooLong = '{{' + hops('Parent', 51, 'Name') + '}}';
      ODQueryPlanner.Plan over = plan('Account', tooLong);
      Assert.isTrue(
        over.warnings[0].contains('goes through more than 50 lookups'),
        String.valueOf(over.warnings)
      );
      List<ODNativeCompat.Warning> ws = ODTemplateLint.fieldWarnings(
        tooLong,
        'Account'
      );
      Assert.areEqual(1, ws.size());
      Assert.areEqual('field', ws[0].feature);
      Assert.areEqual(3, ws[0].column);
    }
  }

  @IsTest
  static void pathsThroughTheSameLookupsShareOneReroot() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> chain = ancestors('Shared', 9, null);
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{' +
          hops('Parent', 6, 'Name') +
          '}}{{' +
          hops('Parent', 7, 'Name') +
          '}}{{' +
          hops('Parent', 8, 'Description') +
          '}}{{' +
          hops('Parent', 5, 'Name') +
          '}}'
      );
      Assert.areEqual(1, p.reroots.size());
      Assert.areEqual(
        new List<String>{
          'Id',
          'Parent.Name',
          'Parent.Parent.Name',
          'Parent.Parent.Parent.Description'
        },
        p.reroots[0].fields
      );
      Measured m = resolve('Shared re-root', p, new Set<Id>{ chain[0].Id }, 2);
      Map<String, Object> rec = m.result.records.get(chain[0].Id);
      Assert.areEqual('Shared 5', valueAt(rec, hops('Parent', 5, 'Name')));
      Assert.areEqual('Shared 6', valueAt(rec, hops('Parent', 6, 'Name')));
      Assert.areEqual('Shared 7', valueAt(rec, hops('Parent', 7, 'Name')));
      Assert.areEqual('D8', valueAt(rec, hops('Parent', 8, 'Description')));
    }
  }

  @IsTest
  static void longPathsInsideLoopsAndBeforeLists() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> chain = ancestors('Loop', 10, null);
      List<Account> kids = new List<Account>{
        new Account(Name = 'Kid A', ParentId = chain[0].Id),
        new Account(Name = 'Kid B', ParentId = chain[0].Id)
      };
      insert kids;

      // A 7-hop path inside a loop: re-rooted from the loop rows, one query for all of them.
      String inLoop =
        '{{#each ChildAccounts}}<k>{{Name}}:{{' +
        hops('Parent', 7, 'Name') +
        '}}</k>{{/each}}';
      ODQueryPlanner.Plan p1 = plan('Account', inLoop);
      Assert.isTrue(p1.warnings.isEmpty(), String.valueOf(p1.warnings));
      Assert.areEqual(1, p1.children[0].reroots.size());
      Assert.areEqual('childaccounts', p1.steps[1].keyNode);
      resolve('7 hops in a loop', p1, new Set<Id>{ chain[0].Id }, 2);
      String html = ODMergeService.mergeDraft(
          inLoop,
          '',
          'Account',
          chain[0].Id
        )
        .html;
      Assert.isTrue(html.contains('<k>Kid A:Loop 6</k>'), html);
      Assert.isTrue(html.contains('<k>Kid B:Loop 6</k>'), html);

      // Six lookups before a list: the sixth record's Id comes from a re-root first.
      String beforeList =
        '{{#each ' +
        hops('Parent', 6, 'ChildAccounts') +
        '}}<c>{{Name}}</c>{{/each}}';
      ODQueryPlanner.Plan p2 = plan('Account', beforeList);
      Assert.isTrue(p2.warnings.isEmpty(), String.valueOf(p2.warnings));
      Assert.areEqual(3, p2.steps.size());
      Assert.areEqual(ODQueryGraph.KIND_REROOT, p2.steps[1].kind);
      Assert.areEqual(ODQueryGraph.KIND_KEYED, p2.steps[2].kind);
      resolve('6 lookups before a list', p2, new Set<Id>{ chain[0].Id }, 3);
      String html2 = ODMergeService.mergeDraft(
          beforeList,
          '',
          'Account',
          chain[0].Id
        )
        .html;
      Assert.isTrue(html2.contains('<c>Loop 5</c>'), html2);
    }
  }

  /**
   * SOQL counts a subquery's relationship as a level, so a subquery allows four lookups: a
   * five-lookup path in a first-level loop is re-rooted (on main it failed with "more than 5
   * levels away from the root"). A keyed node keeps five lookups in its own query.
   */
  @IsTest
  static void subqueriesAllowOneLookupFewer() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> chain = ancestors('Sub', 8, null);
      Account kid = new Account(Name = 'Kid', ParentId = chain[0].Id);
      insert kid;
      Account grandkid = new Account(Name = 'Grandkid', ParentId = kid.Id);
      insert grandkid;

      String inSubquery =
        '{{#each ChildAccounts}}<k>{{' +
        hops('Parent', 5, 'Name') +
        '}}</k>{{/each}}';
      ODQueryPlanner.Plan p1 = plan('Account', inSubquery);
      Assert.areEqual(hops('Parent', 4, null), p1.children[0].reroots[0].path);
      resolve('5 hops in a subquery', p1, new Set<Id>{ chain[0].Id }, 2);
      String html = ODMergeService.mergeDraft(
          inSubquery,
          '',
          'Account',
          chain[0].Id
        )
        .html;
      Assert.isTrue(html.contains('<k>Sub 4</k>'), html);

      // Level 2 is a keyed step: five lookups stay in its query.
      String inKeyed =
        '{{#each ChildAccounts}}{{#each ChildAccounts}}<g>{{' +
        hops('Parent', 5, 'Name') +
        '}}</g>{{/each}}{{/each}}';
      ODQueryPlanner.Plan p2 = plan('Account', inKeyed);
      ODQueryPlanner.ChildPlan level2 = p2.children[0].children[0];
      Assert.isTrue(level2.reroots.isEmpty(), String.valueOf(level2.fields));
      Assert.isTrue(level2.fields.contains(hops('Parent', 5, 'Name')));
      resolve('5 hops in a keyed step', p2, new Set<Id>{ chain[0].Id }, 2);
      String html2 = ODMergeService.mergeDraft(
          inKeyed,
          '',
          'Account',
          chain[0].Id
        )
        .html;
      Assert.isTrue(html2.contains('<g>Sub 3</g>'), html2);
    }
  }

  /**
   * A subquery node re-roots one lookup earlier (at 4, 9, … 49 lookups), so 50 lookups in a
   * first-level loop need ten re-roots, one more than on the root. All ten are queried, for a
   * field path and for the lookups before a list.
   */
  @IsTest
  static void fiftyHopsInsideAFirstLevelLoop() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> chain = ancestors('Deep', 50, null);
      insert new Account(Name = 'Kid', ParentId = chain[0].Id);
      Set<Id> ids = new Set<Id>{ chain[0].Id };

      String inLoop =
        '{{#each ChildAccounts}}<k>{{' +
        hops('Parent', 50, 'Name') +
        '}}</k>{{/each}}';
      ODQueryPlanner.Plan p1 = plan('Account', inLoop);
      Assert.isTrue(p1.warnings.isEmpty(), String.valueOf(p1.warnings));
      Assert.areEqual(hops('Parent', 4, null), p1.children[0].reroots[0].path);
      Assert.areEqual(11, p1.steps.size(), 'the root step and ten re-roots');
      Assert.areEqual(ODQueryGraph.KIND_REROOT, p1.steps[10].kind);
      Assert.areEqual(hops('parent', 49, null), p1.steps[10].via);
      resolve('50 hops in a loop', p1, ids, 11);
      String html = ODMergeService.mergeDraft(
          inLoop,
          '',
          'Account',
          chain[0].Id
        )
        .html;
      Assert.isTrue(html.contains('<k>Deep 49</k>'), html);

      String beforeList =
        '{{#each ChildAccounts}}{{#each ' +
        hops('Parent', 50, 'ChildAccounts') +
        '}}<c>{{Name}}</c>{{/each}}{{/each}}';
      ODQueryPlanner.Plan p2 = plan('Account', beforeList);
      Assert.isTrue(p2.warnings.isEmpty(), String.valueOf(p2.warnings));
      Assert.areEqual(12, p2.steps.size(), 'and the keyed step of the list');
      Assert.areEqual(ODQueryGraph.KIND_KEYED, p2.steps[11].kind);
      resolve('50 lookups before a list in a loop', p2, ids, 12);
      String html2 = ODMergeService.mergeDraft(
          beforeList,
          '',
          'Account',
          chain[0].Id
        )
        .html;
      Assert.isTrue(html2.contains('<c>Deep 48</c>'), html2);
    }
  }

  // ------------------------------------------------------------------ cycles

  /**
   * User.CreatedBy is a self lookup whose chain ends in a cycle: the org's first users were
   * created by themselves (or by each other). A 12-hop path through it resolves in 3 queries
   * whatever the data, and the trees stay finite.
   */
  @IsTest
  static void selfLookupCyclesEndWithThePath() {
    Id start = ODTestFactory.adminUser().Id;
    // The expected chain, walked one record at a time.
    List<Id> chain = new List<Id>{ start };
    for (Integer i = 0; i < 12; i++) {
      chain.add(
        [SELECT CreatedById FROM User WHERE Id = :chain[i]].CreatedById
      );
    }
    Boolean cycles = new Set<Id>(chain).size() < chain.size();
    System.debug(LoggingLevel.INFO, 'CreatedBy chain repeats: ' + cycles);
    String expected = [SELECT Name FROM User WHERE Id = :chain[12]].Name;
    String path12 = hops('CreatedBy', 12, 'Name');
    String path7 = hops('CreatedBy', 7, 'Id');
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'User',
        '{{' + path12 + '}}{{' + path7 + '}}'
      );
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Measured m = resolve('CreatedBy, 12 hops', p, new Set<Id>{ start }, 3);
      Map<String, Object> rec = m.result.records.get(start);
      Assert.areEqual(expected, valueAt(rec, path12));
      Assert.areEqual(chain[7], valueAt(rec, path7));
      // The trees are finite: they serialize.
      Assert.isTrue(JSON.serialize(m.result.records).contains(expected));
    }
  }

  // ------------------------------------------------------------------ access

  @IsTest
  static void restrictedUserIsStrippedOnRerootedFields() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Phone', 'ParentId' },
      null
    );
    List<Account> chain = ancestors('Secret', 9, u.Id);
    ODQueryPlanner.Plan p = plan(
      'Account',
      '{{' +
        hops('Parent', 7, 'Name') +
        '}}{{' +
        hops('Parent', 7, 'Description') +
        '}}'
    );
    System.runAs(u) {
      ODQueryPlanner.rowCap();
      Measured m = resolve(
        'Restricted, 7 hops',
        p,
        new Set<Id>{ chain[0].Id },
        2
      );
      Assert.areEqual(
        new List<String>{
          'You don\'t have access to Account.Description, so it was left blank.'
        },
        m.result.warnings
      );
      Map<String, Object> rec = m.result.records.get(chain[0].Id);
      Assert.areEqual('Secret 7', valueAt(rec, hops('Parent', 7, 'Name')));
      Assert.isNull(valueAt(rec, hops('Parent', 7, 'Description')));
    }
  }

  // ------------------------------------------------------------------ stored and caller plans

  @IsTest
  static void storedAndCallerPlansCheckReroots() {
    System.runAs(ODTestFactory.adminUser()) {
      String body = '{{' + hops('Parent', 7, 'Name') + '}}';
      ODQueryPlanner.Plan p = plan('Account', body);
      ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
      Map<String, Set<String>> paths = t.collectFieldPaths();

      // A caller's plan is checked by name only, so a re-rooted field path is planned again.
      Assert.isFalse(ODMergeService.draftPlanCovers(p, 'Account', paths));

      // A list past five lookups is covered by the plan the caller passes back, with its
      // re-root: on the root (five lookups), and on a subquery node (four).
      for (
        String listBody : new List<String>{
          '{{#each ' +
          hops('Parent', 6, 'ChildAccounts') +
          '}}{{Name}}{{/each}}',
          '{{#each ChildAccounts}}{{#each ' +
          hops('Parent', 5, 'ChildAccounts') +
          '}}{{Name}}{{/each}}{{/each}}'
        }
      ) {
        ODQueryPlanner.Plan listPlan = plan('Account', listBody);
        Map<String, Set<String>> listPaths = ODTemplateCompiler.compile(
            listBody
          )
          .collectFieldPaths();
        Boolean onRoot = !listPlan.reroots.isEmpty();
        Assert.areEqual(
          hops('Parent', onRoot ? 5 : 4, null),
          (onRoot ? listPlan.reroots : listPlan.children[0].reroots)[0].path
        );
        String planJson = JSON.serialize(listPlan);
        Assert.isTrue(
          ODMergeService.draftPlanCovers(
            (ODQueryPlanner.Plan) JSON.deserialize(
              planJson,
              ODQueryPlanner.Plan.class
            ),
            'Account',
            listPaths
          ),
          listBody
        );

        // The same plan with a tampered re-root is never used.
        for (
          String bad : new List<String>{
            'path',
            'object',
            'field',
            'key',
            'range'
          }
        ) {
          ODQueryPlanner.Plan tampered = (ODQueryPlanner.Plan) JSON.deserialize(
            planJson,
            ODQueryPlanner.Plan.class
          );
          ODQueryPlanner.RerootPlan r = (onRoot
            ? tampered.reroots
            : tampered.children[0].reroots)[0];
          if (bad == 'path') {
            r.path = 'Parent WHERE Id != null';
            r.key = r.path.toLowerCase();
          } else if (bad == 'object') {
            r.objectName = 'Account WHERE Id != null';
          } else if (bad == 'field') {
            r.fields.add('(SELECT Id FROM Contacts)');
          } else if (bad == 'key') {
            r.key = 'other';
          } else {
            // Re-roots chained past MAX_PARENT_HOPS lookups.
            ODQueryPlanner.RerootPlan last = r;
            for (Integer i = 0; i < 10; i++) {
              ODQueryPlanner.RerootPlan next = new ODQueryPlanner.RerootPlan();
              next.path = hops('Parent', 5, null);
              next.key = next.path.toLowerCase();
              next.objectName = 'Account';
              next.fields = new List<String>{ 'Id' };
              last.reroots = new List<ODQueryPlanner.RerootPlan>{ next };
              last = next;
            }
          }
          Assert.isFalse(
            ODMergeService.draftPlanCovers(tampered, 'Account', listPaths),
            bad + ': ' + listBody
          );
        }
      }

      // A stored plan covers a file name pattern only with the re-rooted fields it needs.
      ODTemplateCompiler.Template fileTpl = ODTemplateCompiler.compile(
        '{{' + hops('Parent', 7, 'Name') + '}}'
      );
      Assert.isTrue(ODMergeService.planCovers(p, 'Account', fileTpl));
      ODTemplateCompiler.Template otherField = ODTemplateCompiler.compile(
        '{{' + hops('Parent', 7, 'Description') + '}}'
      );
      Assert.isFalse(ODMergeService.planCovers(p, 'Account', otherField));
      ODQueryPlanner.Plan shallow = plan('Account', '{{Name}}');
      Assert.isFalse(ODMergeService.planCovers(shallow, 'Account', fileTpl));
    }
  }

  /** A stored plan can't chain more re-roots than MAX_PARENT_HOPS allows. */
  @IsTest
  static void storedRerootsStopAtFiftyHops() {
    ODQueryPlanner.Plan p = new ODQueryPlanner.Plan();
    p.objectName = 'Account';
    p.fields = new List<String>{ 'Id' };
    List<ODQueryPlanner.RerootPlan> level = p.reroots;
    for (Integer i = 0; i < 15; i++) {
      ODQueryPlanner.RerootPlan r = new ODQueryPlanner.RerootPlan();
      r.path = hops('Parent', 5, null);
      r.key = r.path.toLowerCase();
      r.objectName = 'Account';
      r.fields = new List<String>{ 'Id' };
      level.add(r);
      level = r.reroots;
    }
    // Five-lookup re-roots start at 5, 10, … 45 lookups: the one at 50 is out of range.
    Integer inRange =
      ODQueryPlanner.MAX_PARENT_HOPS / ODQueryPlanner.SOQL_HOPS - 1;
    List<ODQueryGraph.Step> steps = ODQueryGraph.compile(p);
    Assert.areEqual(1 + inRange, steps.size());
    Assert.areEqual(
      hops('parent', 5 * inRange, null),
      steps[steps.size() - 1].via
    );
    Assert.areEqual(inRange, ODQueryGraph.reroots(p).size());

    // Shorter paths don't buy more queries: at most MAX_REROOT_DEPTH are chained.
    ODQueryPlanner.Plan shortPaths = new ODQueryPlanner.Plan();
    shortPaths.objectName = 'Account';
    shortPaths.fields = new List<String>{ 'Id' };
    level = shortPaths.reroots;
    for (Integer i = 0; i < 30; i++) {
      ODQueryPlanner.RerootPlan r = new ODQueryPlanner.RerootPlan();
      r.path = 'Parent';
      r.key = 'parent';
      r.objectName = 'Account';
      r.fields = new List<String>{ 'Id' };
      level.add(r);
      level = r.reroots;
    }
    Assert.areEqual(
      1 + ODQueryGraph.MAX_REROOT_DEPTH,
      ODQueryGraph.compile(shortPaths).size()
    );
    Assert.areEqual(
      ODQueryGraph.MAX_REROOT_DEPTH,
      ODQueryGraph.reroots(shortPaths).size()
    );

    // A re-root without a key (a hand-edited plan) is skipped, with those below it.
    ODQueryPlanner.Plan noKey = new ODQueryPlanner.Plan();
    noKey.objectName = 'Account';
    noKey.fields = new List<String>{ 'Id' };
    ODQueryPlanner.RerootPlan keyless = new ODQueryPlanner.RerootPlan();
    keyless.path = hops('Parent', 5, null);
    keyless.objectName = 'Account';
    keyless.fields = new List<String>{ 'Id' };
    noKey.reroots.add(keyless);
    Assert.areEqual(1, ODQueryGraph.compile(noKey).size());
    Assert.isTrue(ODQueryGraph.reroots(noKey).isEmpty());
  }

  // ------------------------------------------------------------------ grammar

  @IsTest
  static void grammarPublishesTheLimits() {
    Map<String, Object> limits = (Map<String, Object>) ODTemplateCompiler.grammar()
      .get('limits');
    Assert.areEqual(50, limits.get('maxParentHops'));
    Assert.areEqual(10, limits.get('maxLoopDepth'));
    Assert.areEqual(100, limits.get('maxModelNodes'));
    Assert.isTrue(
      JSON.serialize(ODTemplateCompiler.grammar()).length() < 4096,
      'grammar under 4 KB'
    );
  }
}
