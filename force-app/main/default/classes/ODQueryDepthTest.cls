/**
 * Deeper data shapes (Data Models PRs 3–5): loops nested up to ten levels. Query counts are
 * asserted with Limits.getQueries(), for one record and in bulk, and printed as DEPTH| debug lines
 * for the pull request.
 */
@IsTest
private class ODQueryDepthTest {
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
      'DEPTH|' +
        label +
        '|' +
        ids.size() +
        '|' +
        ODQueryGraph.compile(p).size() +
        '|' +
        m.queries +
        '|' +
        m.rows
    );
    Assert.areEqual(expectedQueries, m.queries, label + ': queries');
    return m;
  }

  /** `{{#each ChildAccounts}}` nested `levels` deep, printing Name at every level. */
  private static String childAccountLoops(Integer levels, String innerField) {
    String open = '';
    String close = '';
    for (Integer i = 0; i < levels; i++) {
      open += '{{#each ChildAccounts}}<l' + (i + 1) + '>{{Name}}';
      close = '</l' + (i + 1) + '>{{/each}}' + close;
    }
    return '{{Name}}' + open + (innerField == null ? '' : innerField) + close;
  }

  /** A chain of `size` accounts, each the parent of the next; returns them in order. */
  private static List<Account> accountChain(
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
    for (Integer i = 1; i < size; i++) {
      chain[i].ParentId = chain[i - 1].Id;
    }
    update chain;
    return chain;
  }

  /** Accounts, each with one Contact, one Case for it and two comments on the Case. */
  private static List<Account> accountsWithCaseComments(Integer n) {
    List<Account> accounts = new List<Account>();
    for (Integer i = 0; i < n; i++) {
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
      comments.add(
        new CaseComment(ParentId = c.Id, CommentBody = 'one ' + c.Subject)
      );
      comments.add(
        new CaseComment(ParentId = c.Id, CommentBody = 'two ' + c.Subject)
      );
    }
    insert comments;
    return accounts;
  }

  private static final String FOUR_LEVELS =
    '<h1>{{Name}}</h1>{{#each Contacts}}<c>{{LastName}}</c>{{#each Cases}}<s>{{Subject}}</s>' +
    '{{#each CaseComments}}<m>{{CommentBody}} ({{../Subject}})</m>{{/each}}{{/each}}{{/each}}';

  // ------------------------------------------------------------------ four levels

  @IsTest
  static void fourLevelsResolveInTwoQueries() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = accountsWithCaseComments(1);
      ODQueryPlanner.Plan p = plan('Account', FOUR_LEVELS);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual(2, p.steps.size());
      Assert.areEqual(
        new List<String>{ 'contacts.cases.casecomments' },
        p.steps[1].subqueries
      );
      Measured m = resolve(
        'Account > Contacts > Cases > CaseComments',
        p,
        new Set<Id>{ accounts[0].Id },
        2
      );
      Assert.areEqual(5, m.rows);
      Map<String, Object> rec = m.result.records.get(accounts[0].Id);
      Map<String, Object> contact = (Map<String, Object>) ((List<Object>) rec.get(
        'contacts'
      ))[0];
      Map<String, Object> kase = (Map<String, Object>) ((List<Object>) contact.get(
        'cases'
      ))[0];
      List<Object> comments = (List<Object>) kase.get('casecomments');
      Assert.areEqual(2, comments.size(), String.valueOf(kase));

      ODMergeService.MergeResult r = ODMergeService.mergeDraft(
        FOUR_LEVELS,
        '',
        'Account',
        accounts[0].Id
      );
      Assert.isTrue(
        r.html.contains('<m>one S C Deep 0 (S C Deep 0)</m>'),
        r.html
      );
      Assert.isTrue(r.html.contains('<m>two S C Deep 0'), r.html);
    }
  }

  @IsTest
  static void fourLevelsInBulkStayAtTwoQueries() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = accountsWithCaseComments(200);
      ODQueryPlanner.Plan p = plan('Account', FOUR_LEVELS);
      Set<Id> ids = new Map<Id, Account>(accounts).keySet();
      Measured m = resolve('Four levels, bulk', p, ids, 2);
      Assert.areEqual(
        200 * 5,
        m.rows,
        'one row per record per level, 2 comments'
      );
      Assert.areEqual(200, m.result.records.size());

      List<Id> fifty = new List<Id>();
      for (Integer i = 0; i < 50; i++) {
        fifty.add(accounts[i].Id);
      }
      ODMergeService.Source src = new ODMergeService.Source();
      src.bodyHtml = FOUR_LEVELS;
      src.css = '';
      src.rootObject = 'Account';
      Integer q0 = Limits.getQueries();
      Map<Id, ODMergeService.MergeResult> merged = ODMergeService.mergeMany(
        src,
        fifty
      );
      Integer mergeQueries = Limits.getQueries() - q0;
      Assert.areEqual(50, merged.size());
      for (Integer i = 0; i < 50; i++) {
        String html = merged.get(fifty[i]).html;
        Assert.isTrue(
          html.contains('<m>two S C Deep ' + i + ' (S C Deep ' + i + ')</m>'),
          html
        );
      }
      // The merge adds its own queries (settings, $User, $Org): the data is still 2.
      Assert.isTrue(mergeQueries <= 2 + 5, 'merge queries: ' + mergeQueries);
    }
  }

  // ------------------------------------------------------------------ ten levels

  @IsTest
  static void tenLevelsResolveInSixQueries() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> chain = accountChain('Chain', 11, null);
      ODQueryPlanner.Plan p = plan('Account', childAccountLoops(10, null));
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual(6, p.steps.size());
      Measured m = resolve(
        'ChildAccounts, 10 levels',
        p,
        new Set<Id>{ chain[0].Id },
        6
      );
      Assert.areEqual(11, m.rows);
      // Walk down: level i holds account i.
      Map<String, Object> cur = m.result.records.get(chain[0].Id);
      for (Integer i = 1; i <= 10; i++) {
        List<Object> kids = (List<Object>) cur.get('childaccounts');
        Assert.areEqual(1, kids.size(), 'level ' + i);
        cur = (Map<String, Object>) kids[0];
        Assert.areEqual('Chain ' + i, cur.get('name'));
      }
      Assert.isFalse(cur.containsKey('childaccounts'), 'no 11th level');

      String html = ODMergeService.mergeDraft(
          childAccountLoops(10, null),
          '',
          'Account',
          chain[0].Id
        )
        .html;
      Assert.isTrue(html.contains('<l10>Chain 10</l10>'), html);

      // Shallower depths: 1 + floor(levels / 2) queries.
      Map<Integer, Integer> expected = new Map<Integer, Integer>{
        1 => 1,
        2 => 2,
        3 => 2,
        4 => 3,
        5 => 3
      };
      for (Integer levels : expected.keySet()) {
        resolve(
          'ChildAccounts, ' + levels + ' levels',
          plan('Account', childAccountLoops(levels, null)),
          new Set<Id>{ chain[0].Id },
          expected.get(levels)
        );
      }
    }
  }

  @IsTest
  static void tenLevelsInBulkDoNotAddQueries() {
    System.runAs(ODTestFactory.adminUser()) {
      // 20 chains of 11 accounts: 220 records, 20 of them roots.
      List<Account> all = new List<Account>();
      for (Integer c = 0; c < 20; c++) {
        for (Integer i = 0; i < 11; i++) {
          all.add(new Account(Name = 'B' + c + ' ' + i));
        }
      }
      insert all;
      Set<Id> roots = new Set<Id>();
      for (Integer c = 0; c < 20; c++) {
        roots.add(all[c * 11].Id);
        for (Integer i = 1; i < 11; i++) {
          all[c * 11 + i].ParentId = all[c * 11 + i - 1].Id;
        }
      }
      update all;
      ODQueryPlanner.Plan p = plan('Account', childAccountLoops(10, null));
      Measured one = resolve(
        'ChildAccounts, 10 levels, 1 chain',
        p,
        new Set<Id>{ all[0].Id },
        6
      );
      Measured many = resolve(
        'ChildAccounts, 10 levels, 20 chains',
        p,
        roots,
        6
      );
      Assert.areEqual(11, one.rows);
      Assert.areEqual(220, many.rows);
      // Every root (all 200 records of the run as roots: the queries are the same).
      Set<Id> everything = new Map<Id, Account>(all).keySet();
      Measured wide = resolve(
        'ChildAccounts, 10 levels, 220 roots',
        p,
        everything,
        6
      );
      Assert.areEqual(220, wide.result.records.size());
    }
  }

  // ------------------------------------------------------------------ limits and warnings

  @IsTest
  static void eleventhLevelIsAWarningAtItsTag() {
    System.runAs(ODTestFactory.adminUser()) {
      String body = childAccountLoops(11, null);
      ODQueryPlanner.Plan p = plan('Account', body);
      Assert.areEqual(1, p.pathWarnings.size(), String.valueOf(p.warnings));
      Assert.isTrue(p.pathWarnings[0].isLoop);
      Assert.isTrue(
        p.warnings[0]
          .startsWith('Loops can be nested at most ten levels deep.'),
        p.warnings[0]
      );
      Assert.areEqual(6, p.steps.size(), 'the first ten levels still load');

      List<ODNativeCompat.Warning> ws = ODTemplateLint.fieldWarnings(
        body,
        'Account'
      );
      Assert.areEqual(1, ws.size(), String.valueOf(ws));
      Assert.areEqual('relationship', ws[0].feature);
      Assert.areEqual(1, ws[0].line);
      // At the 11th loop's relationship name.
      Integer at = 0;
      for (Integer i = 0; i < 11; i++) {
        at = body.indexOf('{{#each ChildAccounts}}', at) + 1;
      }
      Assert.areEqual(at - 1 + '{{#each '.length() + 1, ws[0].column);

      // A child list used as a value at level ten can't load: it would be level eleven.
      ODQueryPlanner.Plan tooDeep = plan(
        'Account',
        childAccountLoops(10, '{{#if ChildAccounts}}x{{/if}}')
      );
      Assert.isTrue(
        String.join(tooDeep.warnings, ' ').contains('nested too deeply'),
        String.valueOf(tooDeep.warnings)
      );
    }
  }

  @IsTest
  static void truncationWarnsAtEveryLevel() {
    System.runAs(ODTestFactory.adminUser()) {
      // Root > 4 children > each 4 children > each 4 children: levels 1 (subquery), 2 (keyed)
      // and 3 (subquery of the keyed step) all exceed a cap of 3.
      Account root = new Account(Name = 'Top');
      insert root;
      List<Account> level = new List<Account>{ root };
      for (Integer depth = 1; depth <= 3; depth++) {
        List<Account> next = new List<Account>();
        for (Account parent : level) {
          for (Integer i = 0; i < 4; i++) {
            next.add(
              new Account(Name = 'L' + depth + ' ' + i, ParentId = parent.Id)
            );
          }
        }
        insert next;
        level = next;
      }
      ODQueryPlanner.childRowCap = 3;
      Measured m = resolve(
        'Capped at 3, three levels',
        plan('Account', childAccountLoops(3, null)),
        new Set<Id>{ root.Id },
        2
      );
      String all = String.join(m.result.warnings, ' | ');
      Assert.isTrue(
        all.contains('Only the first 3 ChildAccounts rows are included.'),
        all
      );
      List<Object> first = (List<Object>) m.result.records.get(root.Id)
        .get('childaccounts');
      Assert.areEqual(3, first.size(), 'level 1, a subquery of the root');
      for (Object o1 : first) {
        // Level 2, keyed: at most 3 per parent.
        List<Object> second = (List<Object>) ((Map<String, Object>) o1)
          .get('childaccounts');
        Assert.isTrue(second.size() <= 3 && second.size() > 0, 'level 2');
        for (Object o2 : second) {
          // Level 3, a subquery of the keyed step: 3 of 4 per parent.
          List<Object> third = (List<Object>) ((Map<String, Object>) o2)
            .get('childaccounts');
          Assert.areEqual(3, third.size(), 'level 3');
        }
      }

      // Distinct relationships warn separately at the keyed level and its subquery level: 4
      // Cases on one Contact, each with 4 comments.
      Account a = new Account(Name = 'Capped cases');
      insert a;
      Contact ct = new Contact(LastName = 'Capped', AccountId = a.Id);
      insert ct;
      List<Case> cases = new List<Case>();
      for (Integer i = 0; i < 4; i++) {
        cases.add(new Case(Subject = 'More ' + i, ContactId = ct.Id));
      }
      insert cases;
      List<CaseComment> comments = new List<CaseComment>();
      for (Case c : cases) {
        for (Integer i = 0; i < 4; i++) {
          comments.add(new CaseComment(ParentId = c.Id, CommentBody = 'x' + i));
        }
      }
      insert comments;
      Measured w = resolve(
        'Capped at 3, cases and comments',
        plan('Account', FOUR_LEVELS),
        new Set<Id>{ a.Id },
        2
      );
      all = String.join(w.result.warnings, ' | ');
      Assert.isTrue(all.contains('Only the first 3 Cases rows'), all);
      Assert.isTrue(all.contains('Only the first 3 CaseComments rows'), all);
    }
  }

  @IsTest
  static void restrictedUserIsStrippedAtDeeperLevels() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Phone', 'ParentId' },
      null
    );
    List<Account> chain = accountChain('Restricted', 4, u.Id);
    ODQueryPlanner.Plan p = plan(
      'Account',
      childAccountLoops(3, '{{Description}}')
    );
    System.runAs(u) {
      ODQueryPlanner.rowCap();
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(
        p,
        new Set<Id>{ chain[0].Id }
      );
      // Each step's user-mode query throws (not counted) and its retry counts: 2 steps.
      Assert.areEqual(2, Limits.getQueries() - q0);
      Assert.areEqual(
        new List<String>{
          'You don\'t have access to Account.Description, so it was left blank.'
        },
        r.warnings
      );
      Map<String, Object> cur = r.records.get(chain[0].Id);
      for (Integer depth = 1; depth <= 3; depth++) {
        cur = (Map<String, Object>) ((List<Object>) cur.get(
          'childaccounts'
        ))[0];
        Assert.areEqual('Restricted ' + depth, cur.get('name'));
        Assert.isFalse(cur.containsKey('description'), String.valueOf(cur));
      }
    }
  }

  // ------------------------------------------------------------------ past the subquery limit

  @IsTest
  static void childListsPastTheSubqueryLimitLoadFromKeyedSteps() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = accountsWithCaseComments(2);
      List<Opportunity> opps = new List<Opportunity>();
      for (Account a : accounts) {
        opps.add(
          new Opportunity(
            Name = 'O ' + a.Name,
            AccountId = a.Id,
            StageName = 'Prospecting',
            CloseDate = Date.today()
          )
        );
      }
      insert opps;
      Case parent = [SELECT Id FROM Case WHERE Subject = 'S C Deep 0'];
      insert new Case(Subject = 'Follow-up', ParentId = parent.Id);

      // One subquery per query, so the second list of the root and of a keyed node (level 2)
      // each get a keyed step of their own, as the 21st list would.
      ODQueryGraph.subqueryLimit = 1;
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}' +
          '{{#each CaseComments}}{{CommentBody}}{{/each}}' +
          '{{#each Cases}}{{Subject}}{{/each}}{{/each}}{{/each}}' +
          '{{#each Opportunities}}{{Name}}{{/each}}'
      );
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.areEqual(4, p.steps.size());
      Assert.areEqual(new List<String>{ 'contacts' }, p.steps[0].subqueries);
      Assert.areEqual('opportunities', p.steps[1].node);
      Assert.areEqual('', p.steps[1].keyNode);
      Assert.areEqual(1, p.steps[1].level);
      Assert.areEqual('contacts.cases', p.steps[2].node);
      Assert.areEqual(
        new List<String>{ 'contacts.cases.casecomments' },
        p.steps[2].subqueries
      );
      Assert.areEqual('contacts.cases.cases', p.steps[3].node);
      Assert.areEqual('contacts.cases', p.steps[3].keyNode);

      Measured m = resolve(
        'Lists past the subquery limit',
        p,
        new Set<Id>{ accounts[0].Id, accounts[1].Id },
        4
      );
      Assert.isTrue(
        m.result.warnings.isEmpty(),
        String.valueOf(m.result.warnings)
      );
      for (Integer i = 0; i < 2; i++) {
        Map<String, Object> rec = m.result.records.get(accounts[i].Id);
        List<Object> oppRows = (List<Object>) rec.get('opportunities');
        Assert.areEqual(1, oppRows.size(), String.valueOf(rec));
        Assert.areEqual(
          'O Deep ' + i,
          ((Map<String, Object>) oppRows[0]).get('name')
        );
        Map<String, Object> contact = (Map<String, Object>) ((List<Object>) rec.get(
          'contacts'
        ))[0];
        Map<String, Object> kase = (Map<String, Object>) ((List<Object>) contact.get(
          'cases'
        ))[0];
        Assert.areEqual(
          2,
          ((List<Object>) kase.get('casecomments')).size(),
          String.valueOf(kase)
        );
        List<Object> followUps = (List<Object>) kase.get('cases');
        Assert.areEqual(i == 0 ? 1 : 0, followUps.size(), String.valueOf(kase));
      }
    }
  }

  // ------------------------------------------------------------------ caller plans

  @IsTest
  static void draftPlansUpToTenLevelsAreReused() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> chain = accountChain('Draft', 11, null);
      String body = childAccountLoops(10, null);
      ODMergeService.MergeResult first = ODMergeService.mergeDraft(
        body,
        '',
        'Account',
        chain[0].Id
      );
      String planJson = first.plan;
      Assert.isNotNull(planJson);
      Integer q0 = Limits.getQueries();
      ODMergeService.MergeResult again = ODMergeService.mergeDraft(
        body,
        '',
        'Account',
        chain[0].Id,
        planJson
      );
      Assert.areEqual(first.html, again.html);
      Assert.areEqual(6, Limits.getQueries() - q0, 'the passed plan is used');
    }
  }
}
