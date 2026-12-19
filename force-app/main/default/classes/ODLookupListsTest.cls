/**
 * Lists on looked-up records (Data Models PR 4): `{{#each Account.Contacts}}` from an
 * Opportunity, and inside loops. One keyed query on the looked-up records' Ids for the whole run;
 * query counts are asserted with Limits.getQueries().
 */
@IsTest
private class ODLookupListsTest {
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
      'LOOKUPLIST|' + label + '|' + ids.size() + '|' + m.queries + '|' + m.rows
    );
    Assert.areEqual(expectedQueries, m.queries, label + ': queries');
    return m;
  }

  private static List<Object> listAt(Map<String, Object> m, String path) {
    Object cur = m;
    for (String seg : path.split('\\.')) {
      cur = ((Map<String, Object>) cur).get(seg);
    }
    return (List<Object>) cur;
  }

  /** `accounts` Accounts with `contactsEach` Contacts, and `opps` Opportunities spread over them. */
  private static List<Opportunity> opportunities(
    Integer accounts,
    Integer contactsEach,
    Integer opps
  ) {
    List<Account> accs = new List<Account>();
    for (Integer i = 0; i < accounts; i++) {
      accs.add(new Account(Name = 'Acc ' + i));
    }
    insert accs;
    List<Contact> contacts = new List<Contact>();
    for (Account a : accs) {
      for (Integer i = 0; i < contactsEach; i++) {
        contacts.add(
          new Contact(LastName = a.Name + ' c' + i, AccountId = a.Id)
        );
      }
    }
    insert contacts;
    List<Opportunity> out = new List<Opportunity>();
    for (Integer i = 0; i < opps; i++) {
      out.add(
        new Opportunity(
          Name = 'Opp ' + i,
          AccountId = accs[Math.mod(i, accounts)].Id,
          StageName = 'Prospecting',
          CloseDate = Date.today().addDays(10)
        )
      );
    }
    insert out;
    return out;
  }

  private static final String ACCOUNT_CONTACTS = '<h1>{{Name}}</h1>{{#each Account.Contacts}}<c>{{LastName}} of {{../Name}}</c>{{else}}<none/>{{/each}}';

  // ------------------------------------------------------------------ from the root

  @IsTest
  static void listOnALookedUpRecordIsOneKeyedQuery() {
    System.runAs(ODTestFactory.adminUser()) {
      Opportunity o = opportunities(1, 3, 1)[0];
      ODQueryPlanner.Plan p = plan('Opportunity', ACCOUNT_CONTACTS);
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Assert.isTrue(p.fields.contains('Account.Id'), String.valueOf(p.fields));
      Assert.areEqual(1, p.children.size());
      Assert.areEqual('account.contacts', p.children[0].key);
      Assert.areEqual('Account', p.children[0].via);
      Assert.areEqual(2, p.steps.size());
      Assert.isTrue(p.steps[0].subqueries.isEmpty(), 'never a subquery');
      Assert.areEqual('account.contacts', p.steps[1].node);
      Assert.areEqual('', p.steps[1].keyNode);
      Assert.areEqual('account', p.steps[1].via);

      Measured m = resolve(
        'Opportunity > Account.Contacts',
        p,
        new Set<Id>{ o.Id },
        2
      );
      Assert.areEqual(1 + 3, m.rows);
      Assert.areEqual(
        3,
        listAt(m.result.records.get(o.Id), 'account.contacts').size()
      );

      String html = ODMergeService.mergeDraft(
          ACCOUNT_CONTACTS,
          '',
          'Opportunity',
          o.Id
        )
        .html;
      Assert.isTrue(html.contains('<c>Acc 0 c0 of Opp 0</c>'), html);
      Assert.isTrue(html.contains('<c>Acc 0 c2 of Opp 0</c>'), html);

      // No Account: the loop's else branch, and no query for the list.
      Opportunity orphan = new Opportunity(
        Name = 'Orphan',
        StageName = 'Prospecting',
        CloseDate = Date.today()
      );
      insert orphan;
      resolve('No Account', p, new Set<Id>{ orphan.Id }, 1);
      String none = ODMergeService.mergeDraft(
          ACCOUNT_CONTACTS,
          '',
          'Opportunity',
          orphan.Id
        )
        .html;
      Assert.isTrue(none.contains('<none/>'), none);
    }
  }

  @IsTest
  static void sharedAccountsAreFetchedOnceInBulk() {
    System.runAs(ODTestFactory.adminUser()) {
      // 200 Opportunities over 10 Accounts with 3 Contacts each.
      List<Opportunity> opps = opportunities(10, 3, 200);
      ODQueryPlanner.Plan p = plan('Opportunity', ACCOUNT_CONTACTS);
      Set<Id> ids = new Map<Id, Opportunity>(opps).keySet();
      Measured m = resolve('Account.Contacts, bulk', p, ids, 2);
      Assert.areEqual(200 + 10 * 3, m.rows, 'each Account\'s Contacts once');
      for (Id oid : ids) {
        Assert.areEqual(
          3,
          listAt(m.result.records.get(oid), 'account.contacts').size()
        );
      }
      Measured one = resolve(
        'Account.Contacts, 1 record',
        p,
        new Set<Id>{ opps[0].Id },
        2
      );
      Assert.areEqual(1 + 3, one.rows);
    }
  }

  // ------------------------------------------------------------------ inside loops

  @IsTest
  static void listsOnLookedUpRecordsInsideLoopsAndBelowThem() {
    System.runAs(ODTestFactory.adminUser()) {
      Opportunity o = opportunities(1, 2, 1)[0];
      List<Contact> contacts = [
        SELECT Id, LastName
        FROM Contact
        WHERE Account.Name = 'Acc 0'
        ORDER BY LastName
      ];
      List<Case> cases = new List<Case>();
      for (Contact c : contacts) {
        cases.add(
          new Case(Subject = 'Case of ' + c.LastName, ContactId = c.Id)
        );
        insert new OpportunityContactRole(
          OpportunityId = o.Id,
          ContactId = c.Id,
          Role = 'Buyer'
        );
      }
      insert cases;
      List<CaseComment> comments = new List<CaseComment>();
      for (Case c : cases) {
        comments.add(new CaseComment(ParentId = c.Id, CommentBody = 'note'));
      }
      insert comments;

      // Inside a loop: each contact role's Contact's Cases (keyed on the roles' Contact Ids).
      String inLoop =
        '{{#each OpportunityContactRoles}}<r>{{Role}}</r>' +
        '{{#each Contact.Cases}}<s>{{Subject}} / {{../Role}}</s>{{/each}}{{/each}}';
      ODQueryPlanner.Plan p1 = plan('Opportunity', inLoop);
      Assert.isTrue(p1.warnings.isEmpty(), String.valueOf(p1.warnings));
      Measured m1 = resolve(
        'Roles > Contact.Cases',
        p1,
        new Set<Id>{ o.Id },
        2
      );
      Assert.areEqual(1 + 2 + 2, m1.rows);
      String html1 = ODMergeService.mergeDraft(inLoop, '', 'Opportunity', o.Id)
        .html;
      Assert.isTrue(html1.contains('<s>Case of Acc 0 c0 / Buyer</s>'), html1);

      // Below a list on a looked-up record: its child lists fold into the same keyed step.
      String below =
        '{{#each Account.Contacts}}{{#each Cases}}{{#each CaseComments}}' +
        '<m>{{CommentBody}} {{../Subject}}</m>{{/each}}{{/each}}{{/each}}';
      ODQueryPlanner.Plan p2 = plan('Opportunity', below);
      Assert.isTrue(p2.warnings.isEmpty(), String.valueOf(p2.warnings));
      Assert.areEqual(3, p2.steps.size());
      Assert.areEqual(
        new List<String>{ 'account.contacts.cases' },
        p2.steps[1].subqueries
      );
      Measured m2 = resolve(
        'Account.Contacts > Cases > CaseComments',
        p2,
        new Set<Id>{ o.Id },
        3
      );
      Assert.areEqual(1 + 2 + 2 + 2, m2.rows);
      String html2 = ODMergeService.mergeDraft(below, '', 'Opportunity', o.Id)
        .html;
      Assert.isTrue(html2.contains('<m>note Case of Acc 0 c1</m>'), html2);

      // Two lists on the same looked-up record share its Id.
      ODQueryPlanner.Plan p3 = plan(
        'Opportunity',
        '{{#each Account.Contacts}}{{LastName}}{{/each}}{{#each Account.Opportunities}}{{Name}}{{/each}}'
      );
      Assert.areEqual(3, p3.steps.size());
      Measured m3 = resolve('Two lists on Account', p3, new Set<Id>{ o.Id }, 3);
      Map<String, Object> acc = (Map<String, Object>) m3.result.records.get(
          o.Id
        )
        .get('account');
      Assert.areEqual(2, ((List<Object>) acc.get('contacts')).size());
      Assert.areEqual(1, ((List<Object>) acc.get('opportunities')).size());
    }
  }

  @IsTest
  static void wordTemplatesGetTheSameLists() {
    System.runAs(ODTestFactory.adminUser()) {
      Opportunity o = opportunities(1, 2, 1)[0];
      String w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      String document =
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
        '<w:document xmlns:w="' +
        w +
        '"><w:body><w:p><w:r><w:t>' +
        '{{#each Account.Contacts}}[{{LastName}}]{{/each}}' +
        '</w:t></w:r></w:p><w:sectPr/></w:body></w:document>';
      Compression.ZipWriter writer = new Compression.ZipWriter();
      writer.addEntry(
        '[Content_Types].xml',
        Blob.valueOf('<Types><Default Extension="xml"/></Types>')
      );
      writer.addEntry(ODDocxPackage.DOCUMENT_PART, Blob.valueOf(document));
      writer.addEntry(
        'word/styles.xml',
        Blob.valueOf('<w:styles xmlns:w="' + w + '"/>')
      );
      ODDocxMerge.Result r = ODDocxMerge.fill(
        writer.getArchive(),
        'Opportunity',
        o.Id
      );
      Compression.ZipReader reader = new Compression.ZipReader(r.docx);
      String xml = reader.extract(reader.getEntry(ODDocxPackage.DOCUMENT_PART))
        .toString();
      Assert.isTrue(xml.contains('[Acc 0 c0]'), xml);
      Assert.isTrue(xml.contains('[Acc 0 c1]'), xml);
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
    }
  }

  // ------------------------------------------------------------------ warnings

  @IsTest
  static void badContextsAreLocatedLoopWarnings() {
    System.runAs(ODTestFactory.adminUser()) {
      String body =
        '{{#each Account.Contactz}}{{Name}}{{/each}}\n' +
        '{{#each Account}}{{Name}}{{/each}}\n' +
        '{{#each Account.Contacts}}{{Emial}}{{/each}}\n' +
        '{{#each Account.' +
        'Parent.'.repeat(50) +
        'Contacts}}{{Name}}{{/each}}';
      List<ODNativeCompat.Warning> ws = ODTemplateLint.fieldWarnings(
        body,
        'Opportunity'
      );
      Assert.areEqual(4, ws.size(), String.valueOf(ws));
      assertWarning(
        ws[0],
        'relationship',
        1,
        9,
        '"Contactz" is not a child relationship of Account.'
      );
      assertWarning(
        ws[1],
        'relationship',
        2,
        9,
        '"Account" is not a child relationship of Opportunity.'
      );
      assertWarning(
        ws[2],
        'field',
        3,
        29,
        'field "Emial" doesn\'t exist on Contact'
      );
      assertWarning(
        ws[3],
        'relationship',
        4,
        9,
        'goes through more than 50 lookups'
      );

      // A polymorphic lookup can't own a list (until polymorphic lookups load, PR 7).
      ODQueryPlanner.Plan poly = plan(
        'Task',
        '{{#each What.Contacts}}{{Name}}{{/each}}'
      );
      Assert.isTrue(
        poly.warnings[0].contains('can point to more than one object'),
        String.valueOf(poly.warnings)
      );
      Assert.isTrue(poly.children.isEmpty());
    }
  }

  private static void assertWarning(
    ODNativeCompat.Warning w,
    String feature,
    Integer line,
    Integer column,
    String text
  ) {
    Assert.areEqual(feature, w.feature, w.message);
    Assert.areEqual(line, w.line, w.message);
    Assert.areEqual(column, w.column, w.message);
    Assert.isTrue(w.message.contains(text), w.message);
  }

  // ------------------------------------------------------------------ access

  @IsTest
  static void restrictedUserIsStrippedOnLookedUpLists() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Phone', 'ParentId' },
      null
    );
    Account parent = new Account(Name = 'Parent', OwnerId = u.Id);
    insert parent;
    List<Account> kids = new List<Account>();
    for (Integer i = 0; i < 3; i++) {
      kids.add(
        new Account(
          Name = 'Sibling ' + i,
          Description = 'hidden',
          ParentId = parent.Id,
          OwnerId = u.Id
        )
      );
    }
    insert kids;
    // Siblings: the parent's child accounts, seen from one of them.
    ODQueryPlanner.Plan p = plan(
      'Account',
      '{{#each Parent.ChildAccounts}}{{Name}}{{Description}}{{/each}}'
    );
    System.runAs(u) {
      ODQueryPlanner.rowCap();
      Integer q0 = Limits.getQueries();
      ODDataResolver.Result r = ODDataResolver.resolve(
        p,
        new Set<Id>{ kids[0].Id }
      );
      Assert.areEqual(2, Limits.getQueries() - q0);
      Assert.areEqual(
        new List<String>{
          'You don\'t have access to Account.Description, so it was left blank.'
        },
        r.warnings
      );
      List<Object> siblings = listAt(
        r.records.get(kids[0].Id),
        'parent.childaccounts'
      );
      Assert.areEqual(3, siblings.size());
      for (Object o : siblings) {
        Assert.isFalse(((Map<String, Object>) o).containsKey('description'));
      }
    }
  }

  // ------------------------------------------------------------------ caller plans and describe

  @IsTest
  static void draftPlansWithLookupListsAreReusedAndChecked() {
    System.runAs(ODTestFactory.adminUser()) {
      Opportunity o = opportunities(1, 2, 1)[0];
      ODMergeService.MergeResult first = ODMergeService.mergeDraft(
        ACCOUNT_CONTACTS,
        '',
        'Opportunity',
        o.Id
      );
      Integer q0 = Limits.getQueries();
      ODMergeService.MergeResult again = ODMergeService.mergeDraft(
        ACCOUNT_CONTACTS,
        '',
        'Opportunity',
        o.Id,
        first.plan
      );
      Assert.areEqual(first.html, again.html);
      Assert.areEqual(2, Limits.getQueries() - q0, 'the passed plan is used');

      ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
        ACCOUNT_CONTACTS
      );
      for (String bad : new List<String>{ 'via', 'key' }) {
        ODQueryPlanner.Plan tampered = (ODQueryPlanner.Plan) JSON.deserialize(
          first.plan,
          ODQueryPlanner.Plan.class
        );
        if (bad == 'via') {
          tampered.children[0].via = 'Account WHERE Id != null';
          tampered.children[0].key = 'account where id != null.contacts';
        } else {
          tampered.children[0].key = 'contacts';
        }
        Assert.isFalse(
          ODMergeService.draftPlanCovers(
            tampered,
            'Opportunity',
            t.collectFieldPaths()
          ),
          bad
        );
      }
    }
  }

  @IsTest
  static void describeGivesListsUnderLookupsTheirPath() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, ODTemplateController.FieldNode> byApi = new Map<String, ODTemplateController.FieldNode>();
      for (
        ODTemplateController.FieldNode n : ODTemplateController.describeFields(
          'Opportunity.Account'
        )
      ) {
        byApi.put(n.apiName, n);
      }
      Assert.areEqual('Account.Contacts', byApi.get('Contacts').path);
      Assert.isTrue(byApi.get('Contacts').isChild);
      Assert.areEqual('Account.Name', byApi.get('Name').path);
      // From the root, a child list's path is its name, as before.
      for (
        ODTemplateController.FieldNode n : ODTemplateController.describeFields(
          'Account'
        )
      ) {
        if (n.apiName == 'Contacts') {
          Assert.areEqual('Contacts', n.path);
        }
      }
      // Fields of a list under a lookup are relative to the loop.
      for (
        ODTemplateController.FieldNode n : ODTemplateController.describeFields(
          'Opportunity.Account.Contacts'
        )
      ) {
        if (n.apiName == 'LastName') {
          Assert.areEqual('LastName', n.path);
        }
      }
    }
  }
}
