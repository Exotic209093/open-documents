@IsTest
private class ODTemplateControllerTest {
  private static Integer checks = 0;

  @IsTest
  static void createEditPublishLifecycle() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        ' Quote ',
        'opportunity',
        'Letter',
        'Landscape'
      );
      Document_Template__c t = [
        SELECT
          Name,
          Root_Object__c,
          Page_Size__c,
          Orientation__c,
          Active__c,
          Active_Version__c
        FROM Document_Template__c
        WHERE Id = :tid
      ];
      Assert.areEqual('Quote', t.Name);
      Assert.areEqual('Opportunity', t.Root_Object__c);
      Assert.areEqual('Letter', t.Page_Size__c);
      Assert.areEqual('Landscape', t.Orientation__c);
      Assert.isTrue(t.Active__c);
      Assert.isNull(t.Active_Version__c);

      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        tid
      );
      Assert.areEqual('Quote', d.template.name);
      Assert.areEqual(1, d.draft.versionNumber);
      Assert.areEqual(ODTemplateController.STARTER_BODY, d.draft.bodyHtml);
      Assert.areEqual(0, d.versions.size());

      Id draftId = ODTemplateController.saveDraft(
        tid,
        '<h1>{{Name}}</h1>{{#each OpportunityLineItems}}{{Quantity}}{{/each}}',
        'h1{}'
      );
      Assert.areEqual(d.draft.id, draftId, 'updates the existing draft');
      Id v1 = ODTemplateController.publish(draftId);
      Document_Template_Version__c pub = [
        SELECT Status__c, Published_Date__c, Query_Tree__c
        FROM Document_Template_Version__c
        WHERE Id = :v1
      ];
      Assert.areEqual('Published', pub.Status__c);
      Assert.isNotNull(pub.Published_Date__c);
      ODQueryPlanner.Plan plan = (ODQueryPlanner.Plan) JSON.deserialize(
        pub.Query_Tree__c,
        ODQueryPlanner.Plan.class
      );
      Assert.areEqual('Opportunity', plan.objectName);
      Assert.areEqual(
        'OpportunityLineItems',
        plan.children[0].relationshipName
      );
      Assert.areEqual(
        v1,
        [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :tid]
        .Active_Version__c
      );

      Id draft2 = ODTemplateController.saveDraft(
        tid,
        '<h2>{{Name}}</h2>',
        null
      );
      Assert.areNotEqual(v1, draft2, 'a new draft after publishing');
      Assert.areEqual(
        2,
        [
          SELECT Version_Number__c
          FROM Document_Template_Version__c
          WHERE Id = :draft2
        ]
        .Version_Number__c
      );
      ODTemplateController.publish(draft2);
      Assert.areEqual(
        'Archived',
        [SELECT Status__c FROM Document_Template_Version__c WHERE Id = :v1]
        .Status__c
      );

      d = ODTemplateController.getTemplate(tid);
      Assert.isNull(
        d.draft.id,
        'no draft: the editor opens on the latest version'
      );
      Assert.isNull(d.draft.versionNumber);
      Assert.areEqual('<h2>{{Name}}</h2>', d.draft.bodyHtml);
      Assert.areEqual(2, d.versions.size());
      Assert.areEqual(2, d.versions[0].versionNumber);

      List<ODTemplateController.TemplateRow> rows = ODTemplateController.listTemplates();
      Assert.areEqual(1, rows.size());
      Assert.areEqual(2, rows[0].activeVersionNumber);
      Assert.areEqual('Opportunity', rows[0].rootObject);
    }
  }

  @IsTest
  static void publishRejectsTemplateErrors() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Broken',
        'Account',
        null,
        null
      );
      Id draftId = ODTemplateController.saveDraft(
        tid,
        '{{#if Name}}\n{{bogus X}}',
        null
      );
      try {
        ODTemplateController.publish(draftId);
        Assert.fail('expected error');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Fix the template errors'),
          e.getMessage()
        );
        Assert.isTrue(
          e.getMessage().contains('Line 2, column 1'),
          e.getMessage()
        );
      }
      expectError('Version not found', 'publishMissing');
    }
  }

  @IsTest
  static void saveDraftChecksTheStamp() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Stamped',
        'Account',
        null,
        null
      );
      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        tid
      );
      Assert.isNotNull(d.draft.stamp, 'getTemplate returns the draft stamp');
      Assert.areEqual(UserInfo.getName(), d.draft.lastModifiedByName);

      // A current stamp is accepted and the result carries the new stamp.
      ODTemplateController.DraftSaveResult saved = ODTemplateController.saveDraft(
        tid,
        '<p>mine</p>',
        null,
        d.draft.stamp
      );
      Assert.areEqual(d.draft.id, saved.id);
      Assert.areEqual(1, saved.versionNumber);
      Datetime current = [
        SELECT SystemModstamp
        FROM Document_Template_Version__c
        WHERE Id = :saved.id
      ]
      .SystemModstamp;
      Assert.areEqual(current, saved.stamp);

      // A stale stamp is refused and nothing is saved.
      Datetime stale = saved.stamp.addSeconds(-30);
      try {
        ODTemplateController.saveDraft(tid, '<p>theirs</p>', null, stale);
        Assert.fail('a stale stamp must be refused');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().startsWith(ODTemplateController.DRAFT_CONFLICT + ': '),
          e.getMessage()
        );
        Assert.isTrue(
          e.getMessage()
            .contains(UserInfo.getName() + ' changed this draft at '),
          e.getMessage()
        );
      }
      Assert.areEqual(
        '<p>mine</p>',
        [
          SELECT Body_Html__c
          FROM Document_Template_Version__c
          WHERE Id = :saved.id
        ]
        .Body_Html__c
      );

      // No stamp: saves unconditionally, as before.
      Assert.areEqual(
        saved.id,
        ODTemplateController.saveDraft(tid, '<p>forced</p>', null)
      );
      Assert.areEqual(
        saved.id,
        ODTemplateController.saveDraft(tid, '<p>forced 2</p>', null, null).id
      );

      // Publishing a draft that changed since the author's stamp is refused.
      try {
        ODTemplateController.publish(saved.id, stale);
        Assert.fail('a stale draft must not be published');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().startsWith(ODTemplateController.DRAFT_CONFLICT + ': '),
          e.getMessage()
        );
      }
      Assert.areEqual(
        'Draft',
        [
          SELECT Status__c
          FROM Document_Template_Version__c
          WHERE Id = :saved.id
        ]
        .Status__c
      );
      d = ODTemplateController.getTemplate(tid);
      Assert.areEqual(
        saved.id,
        ODTemplateController.publish(saved.id, d.draft.stamp),
        'a current stamp publishes'
      );

      // After publishing there is no draft: the stamp is the published version's, and a
      // tab still holding the old draft stamp is refused instead of starting a new draft.
      d = ODTemplateController.getTemplate(tid);
      Assert.isNull(d.draft.id);
      Assert.isNotNull(d.draft.stamp);
      try {
        ODTemplateController.saveDraft(
          tid,
          '<p>old tab</p>',
          null,
          d.draft.stamp.addSeconds(-30)
        );
        Assert.fail('the published draft must not be overwritten silently');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().startsWith(ODTemplateController.DRAFT_CONFLICT),
          e.getMessage()
        );
      }
      ODTemplateController.DraftSaveResult next = ODTemplateController.saveDraft(
        tid,
        '<p>v2</p>',
        null,
        d.draft.stamp
      );
      Assert.areNotEqual(saved.id, next.id, 'a new draft after publishing');
      Assert.areEqual(2, next.versionNumber);
    }
  }

  @IsTest
  static void getVersionReturnsTheBodyAndRespectsAccess() {
    Document_Template__c t;
    Id v1;
    System.runAs(ODTestFactory.adminUser()) {
      t = ODTestFactory.template('Versioned', 'Account', '<p>one</p>');
      v1 = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :t.Id
      ]
      .Id;
      ODTemplateController.VersionDetail d = ODTemplateController.getVersion(
        v1
      );
      Assert.areEqual(v1, d.id);
      Assert.areEqual(1, d.versionNumber);
      Assert.areEqual('Published', d.status);
      Assert.areEqual('<p>one</p>', d.bodyHtml);
      Assert.areEqual('body { font-size: 10pt; }', d.css);
      Assert.areEqual(UserInfo.getName(), d.lastModifiedByName);
      try {
        ODTemplateController.getVersion(
          ODTestFactory.fakeId(Document_Template_Version__c.SObjectType)
        );
        Assert.fail('a missing version must be refused');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Version not found'),
          e.getMessage()
        );
      }
    }
    // Open Documents User can read templates, so it can read a version.
    System.runAs(ODTestFactory.basicUser()) {
      Assert.areEqual(
        '<p>one</p>',
        ODTemplateController.getVersion(v1).bodyHtml
      );
    }
    // A user without Open Documents access cannot.
    System.runAs(ODTestFactory.user(new List<String>(), null, null)) {
      try {
        ODTemplateController.getVersion(v1);
        Assert.fail('a user without access must not read the version');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Version not found'),
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void restoringAnOldVersionMakesANewDraft() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Rollback',
        'Account',
        null,
        null
      );
      Id v1 = ODTemplateController.saveDraft(tid, '<p>one</p>', 'p{}');
      ODTemplateController.publish(v1);
      ODTemplateController.publish(
        ODTemplateController.saveDraft(tid, '<p>two</p>', null)
      );
      Id v3 = ODTemplateController.saveDraft(tid, '<p>three</p>', null);
      ODTemplateController.publish(v3);

      // Restore v1 while v3 is live: the content goes into a new draft through saveDraft.
      ODTemplateController.VersionDetail old = ODTemplateController.getVersion(
        v1
      );
      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        tid
      );
      ODTemplateController.DraftSaveResult restored = ODTemplateController.saveDraft(
        tid,
        old.bodyHtml,
        old.css,
        d.draft.stamp
      );
      Assert.areEqual(4, restored.versionNumber);
      Document_Template_Version__c v4 = [
        SELECT Status__c, Body_Html__c, Css__c
        FROM Document_Template_Version__c
        WHERE Id = :restored.id
      ];
      Assert.areEqual('Draft', v4.Status__c);
      Assert.areEqual('<p>one</p>', v4.Body_Html__c);
      Assert.areEqual('p{}', v4.Css__c);
      Assert.areEqual(
        v3,
        [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :tid]
        .Active_Version__c,
        'v3 stays live until the restored draft is published'
      );

      ODTemplateController.publish(restored.id, restored.stamp);
      Assert.areEqual(
        restored.id,
        [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :tid]
        .Active_Version__c
      );
      Assert.areEqual(
        'Archived',
        [SELECT Status__c FROM Document_Template_Version__c WHERE Id = :v1]
        .Status__c,
        'the restored version itself is untouched'
      );
    }
  }

  @IsTest
  static void createAndSaveValidation() {
    System.runAs(ODTestFactory.adminUser()) {
      expectError('Give the template a name', 'noName');
      expectError('does not exist', 'badObject');
      expectError('longer than 131,072', 'longBody');
      expectError('longer than 131,072', 'longCss');
      expectError('Template not found', 'getMissing');
      Assert.areEqual(5, checks, 'every check ran');
    }
  }

  private static void expectError(String fragment, String scenario) {
    checks++;
    try {
      if (scenario == 'noName') {
        ODTemplateController.createTemplate(' ', 'Account', null, null);
      } else if (scenario == 'badObject') {
        ODTemplateController.createTemplate('X', 'Nope__c', null, null);
      } else if (scenario == 'longBody') {
        ODTemplateController.saveDraft(null, 'x'.repeat(131073), null);
      } else if (scenario == 'longCss') {
        ODTemplateController.saveDraft(null, 'x', 'x'.repeat(131073));
      } else if (scenario == 'getMissing') {
        ODTemplateController.getTemplate(
          ODTestFactory.fakeId(Document_Template__c.SObjectType)
        );
      } else if (scenario == 'publishMissing') {
        ODTemplateController.publish(
          ODTestFactory.fakeId(Document_Template_Version__c.SObjectType)
        );
      } else if (scenario == 'describeMissing') {
        ODTemplateController.describeFields('Nope__c');
      } else if (scenario == 'describeBlank') {
        ODTemplateController.describeFields(' ');
      } else if (scenario == 'describeBadRel') {
        ODTemplateController.describeFields('Account.Nope');
      } else if (scenario == 'searchMissing') {
        ODTemplateController.searchRecords('Nope__c', 'x');
      } else if (scenario == 'previewWrongObject') {
        Account a = new Account(Name = 'P');
        insert a;
        ODTemplateController.previewDraft(
          '{{Name}}',
          null,
          'Contact',
          a.Id,
          null
        );
      }
      Assert.fail('expected error for ' + scenario);
    } catch (AuraHandledException e) {
      Assert.isTrue(
        e.getMessage().contains(fragment),
        scenario + ': ' + e.getMessage()
      );
    }
  }

  @IsTest
  static void saveSettingsUpdatesWhitelistedFields() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Settings',
        'Account',
        null,
        null
      );
      ODTemplateController.saveSettings(
        tid,
        new Map<String, Object>{
          'Name' => 'Renamed',
          'Description__c' => 'About it',
          'Page_Size__c' => 'legal',
          'Orientation__c' => 'Landscape',
          'Margin_mm__c' => '12.5',
          'File_Name_Pattern__c' => 'Doc {{Name}}',
          'Preferred_Renderer__c' => 'Native',
          'Active__c' => false
        }
      );
      Document_Template__c t = [
        SELECT
          Name,
          Description__c,
          Page_Size__c,
          Orientation__c,
          Margin_mm__c,
          File_Name_Pattern__c,
          Preferred_Renderer__c,
          Active__c
        FROM Document_Template__c
        WHERE Id = :tid
      ];
      Assert.areEqual('Renamed', t.Name);
      Assert.areEqual('About it', t.Description__c);
      Assert.areEqual('Legal', t.Page_Size__c);
      Assert.areEqual('Landscape', t.Orientation__c);
      Assert.areEqual(12.5, t.Margin_mm__c);
      Assert.areEqual('Doc {{Name}}', t.File_Name_Pattern__c);
      Assert.areEqual('Native', t.Preferred_Renderer__c);
      Assert.isFalse(t.Active__c);

      ODTemplateController.saveSettings(
        tid,
        new Map<String, Object>{
          'Active__c' => 'true',
          'File_Name_Pattern__c' => '',
          'Page_Size__c' => null
        }
      );
      t = [
        SELECT Active__c, File_Name_Pattern__c, Page_Size__c
        FROM Document_Template__c
        WHERE Id = :tid
      ];
      Assert.isTrue(t.Active__c);
      Assert.isNull(t.File_Name_Pattern__c);
      Assert.isNull(t.Page_Size__c);
      ODTemplateController.saveSettings(tid, null);

      Map<Map<String, Object>, String> bad = new Map<Map<String, Object>, String>{
        new Map<String, Object>{
          'Root_Object__c' => 'Contact'
        } => 'not a template setting',
        new Map<String, Object>{ 'Name' => ' ' } => 'Give the template a name',
        new Map<String, Object>{
          'Page_Size__c' => 'A9'
        } => 'not a valid page size',
        new Map<String, Object>{
          'Margin_mm__c' => 'wide'
        } => 'margin must be a number',
        new Map<String, Object>{
          'Margin_mm__c' => 500
        } => 'margin must be a number',
        new Map<String, Object>{
          'File_Name_Pattern__c' => '{{#if Name}}'
        } => 'File name pattern'
      };
      for (Map<String, Object> settings : bad.keySet()) {
        try {
          ODTemplateController.saveSettings(tid, settings);
          Assert.fail('expected error for ' + settings);
        } catch (AuraHandledException e) {
          Assert.isTrue(
            e.getMessage().contains(bad.get(settings)),
            e.getMessage()
          );
        }
      }
    }
  }

  @IsTest
  static void validateReportsErrorsAndWarnings() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTemplateController.ValidationResult ok = ODTemplateController.validate(
        '{{Name}} {{qr Id}}',
        null,
        null
      );
      Assert.isTrue(ok.valid);
      Assert.isTrue(ok.warnings[0].message.contains('QR codes'));
      Assert.areEqual(1, ok.warnings[0].line);
      Assert.areEqual(12, ok.warnings[0].column);
      ODTemplateController.ValidationResult bad = ODTemplateController.validate(
        'ok\n {{#each}}',
        null,
        null
      );
      Assert.isFalse(bad.valid);
      Assert.areEqual(2, bad.errors[0].line);
      Assert.areEqual(2, bad.errors[0].column);
      ODTemplateController.ValidationResult tooLong = ODTemplateController.validate(
        'x'.repeat(131073),
        null,
        null
      );
      Assert.isFalse(tooLong.valid);
      Assert.areEqual('size', tooLong.warnings[0].feature);
    }
  }

  @IsTest
  static void describeFieldsWalksRelationships() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, ODTemplateController.FieldNode> byPath = index(
        ODTemplateController.describeFields('Opportunity')
      );
      Assert.areEqual('string', byPath.get('Name').type);
      Assert.areEqual('currency', byPath.get('Amount').type);
      ODTemplateController.FieldNode acc = byPath.get('AccountId');
      Assert.areEqual('reference', acc.type);
      Assert.areEqual('Account', acc.referenceTo);
      Assert.areEqual('Account', acc.relationshipName);
      ODTemplateController.FieldNode lines = byPath.get('OpportunityLineItems');
      Assert.isTrue(lines.isChild);
      Assert.areEqual('child', lines.type);
      Assert.areEqual('OpportunityLineItem', lines.referenceTo);

      Map<String, ODTemplateController.FieldNode> parent = index(
        ODTemplateController.describeFields('Opportunity.Account.Owner')
      );
      Assert.isTrue(
        parent.containsKey('Account.Owner.Email'),
        'lookup paths accumulate'
      );
      Map<String, ODTemplateController.FieldNode> child = index(
        ODTemplateController.describeFields('Opportunity.OpportunityLineItems')
      );
      Assert.isTrue(
        child.containsKey('Quantity'),
        'child paths restart inside the loop'
      );
      Map<String, ODTemplateController.FieldNode> poly = index(
        ODTemplateController.describeFields('Case')
      );
      Assert.areEqual(
        'Name',
        poly.get('OwnerId').referenceTo,
        'polymorphic lookups point at Name'
      );
      Assert.isTrue(
        index(ODTemplateController.describeFields('Case.Owner'))
          .containsKey('Owner.Name')
      );

      expectError('does not exist', 'describeMissing');
      expectError('Choose an object', 'describeBlank');
      expectError('not a relationship', 'describeBadRel');
    }
  }

  private static Map<String, ODTemplateController.FieldNode> index(
    List<ODTemplateController.FieldNode> nodes
  ) {
    Map<String, ODTemplateController.FieldNode> m = new Map<String, ODTemplateController.FieldNode>();
    for (ODTemplateController.FieldNode n : nodes) {
      m.put(n.path, n);
    }
    return m;
  }

  @IsTest
  static void searchRecordsOnEncryptedNamesUsesSosl() {
    System.runAs(ODTestFactory.adminUser()) {
      ODRecordSearch.treatAsEncrypted = true;
      List<Account> accs = new List<Account>{
        new Account(Name = 'Older Match'),
        new Account(Name = 'Newer Match')
      };
      insert accs;
      Test.setFixedSearchResults(new List<Id>{ accs[0].Id, accs[1].Id });
      Integer soql0 = Limits.getQueries();
      List<ODTemplateController.RecordOption> hits = ODTemplateController.searchRecords(
        'Account',
        ' match '
      );
      Assert.areEqual(0, Limits.getQueries() - soql0, 'no SOQL on the name');
      Assert.areEqual(1, Limits.getSoslQueries());
      Assert.areEqual(2, hits.size());
      Set<String> names = new Set<String>{ hits[0].name, hits[1].name };
      Assert.isTrue(
        names.contains('Older Match') && names.contains('Newer Match')
      );
      // A blank term lists recent records with SOQL (no filter or sort on the name).
      Assert.areEqual(
        2,
        ODTemplateController.searchRecords('Account', '').size()
      );
    }
  }

  @IsTest
  static void searchRecordsListsRecentlyViewedFirst() {
    User admin = ODTestFactory.adminUser();
    // Creating a record counts as viewing it, so another user creates them for the admin. More
    // than 20 never-viewed records share a LastModifiedDate, so only the recently viewed order
    // reliably puts the viewed one first.
    List<Account> accs = new List<Account>();
    for (Integer i = 0; i < 25; i++) {
      accs.add(
        new Account(
          Name = i == 1 ? 'Viewed Once' : 'Viewed Never ' + i,
          OwnerId = admin.Id
        )
      );
    }
    insert accs;
    System.runAs(admin) {
      // FOR VIEW stamps LastViewedDate for the running user, as opening the record page does.
      List<Account> viewed = [
        SELECT Id
        FROM Account
        WHERE Id = :accs[1].Id
        WITH USER_MODE
        FOR VIEW
      ];
      Assert.areEqual(1, viewed.size());
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM Account
          WHERE Id IN :accs AND LastViewedDate != NULL
        ],
        'only the viewed record has a LastViewedDate'
      );

      List<ODTemplateController.RecordOption> recent = ODTemplateController.searchRecords(
        'Account',
        '  '
      );
      Assert.areEqual(20, recent.size(), 'records never viewed fill the list');
      Assert.areEqual(
        'Viewed Once',
        recent[0].name,
        'a blank term lists the most recently viewed record first'
      );
      Assert.areEqual(
        20,
        ODTemplateController.searchRecords('Account', 'viewed').size(),
        'a typed search is unchanged'
      );

      // Task has no LastViewedDate, so a blank term keeps the last-modified order.
      insert new Task(Subject = 'Follow up');
      List<ODTemplateController.RecordOption> tasks = ODTemplateController.searchRecords(
        'Task',
        ''
      );
      Assert.areEqual(1, tasks.size());
      Assert.areEqual('Follow up', tasks[0].name);
    }
  }

  @IsTest
  static void searchRecordsAndObjects() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = new List<Account>{
        new Account(Name = 'Alpha One'),
        new Account(Name = 'Beta Two')
      };
      insert accs;
      // Encrypted names are searched with SOSL, which needs fixed results in tests.
      Test.setFixedSearchResults(new List<Id>{ accs[0].Id });
      insert new Case(Subject = 'Case one');
      List<ODTemplateController.RecordOption> hits = ODTemplateController.searchRecords(
        'Account',
        'alp'
      );
      Assert.areEqual(1, hits.size());
      Assert.areEqual('Alpha One', hits[0].name);
      Assert.areEqual(
        2,
        ODTemplateController.searchRecords('Account', '').size()
      );
      List<ODTemplateController.RecordOption> cases = ODTemplateController.searchRecords(
        'Case',
        null
      );
      Assert.areEqual(1, cases.size());
      Assert.isNotNull(cases[0].name, 'uses the CaseNumber name field');
      List<ODTemplateController.RecordOption> byId = ODTemplateController.searchRecords(
        'Account',
        String.valueOf(accs[1].Id)
      );
      Assert.areEqual(1, byId.size(), 'a record Id finds that record');
      Assert.areEqual('Beta Two', byId[0].name);
      Assert.areEqual(
        1,
        ODTemplateController.searchRecords(
            'Account',
            String.valueOf(accs[1].Id).left(15)
          )
          .size(),
        'a 15-character Id works too'
      );
      Assert.areEqual(
        0,
        ODTemplateController.searchRecords('Account', cases[0].id).size(),
        'an Id of another object is searched as a name'
      );
      Assert.areEqual(
        0,
        ODTemplateController.searchRecords('Account', 'zzzzzzzzzzzzzzz').size(),
        'a 15-character name that is not an Id is searched as a name'
      );
      expectError('does not exist', 'searchMissing');

      List<ODTemplateController.ObjectOption> objs = ODTemplateController.listObjects();
      Set<String> names = new Set<String>();
      for (ODTemplateController.ObjectOption o : objs) {
        names.add(o.apiName);
      }
      Assert.isTrue(
        names.contains('Account') &&
          names.contains('Opportunity') &&
          names.contains('Contact')
      );
      Assert.isFalse(names.contains('AccountHistory'));
      Assert.isFalse(names.contains('Document_Template__c'));
      for (Integer i = 1; i < objs.size(); i++) {
        Assert.isTrue(
          objs[i - 1]
            .label.toLowerCase()
            .compareTo(objs[i].label.toLowerCase()) <= 0,
          'sorted by label'
        );
      }
    }
  }

  @IsTest
  static void previewDraftMerges() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Preview Co');
      insert a;
      ODMergeService.MergeResult r = ODTemplateController.previewDraft(
        '<b>{{Name}}</b>',
        'b{}',
        'Account',
        a.Id,
        null
      );
      Assert.isTrue(r.html.contains('<b>Preview Co</b>'));
      Assert.isNotNull(r.plan, 'returns the plan for the next preview');
      ODMergeService.MergeResult again = ODTemplateController.previewDraft(
        '<i>{{Name}}</i>',
        'b{}',
        'Account',
        a.Id,
        r.plan
      );
      Assert.isTrue(again.html.contains('<i>Preview Co</i>'));
      expectError('is for Contact records', 'previewWrongObject');
    }
  }

  @IsTest
  static void templateDetailCarriesTheTemplateType() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Typed',
        'Account',
        'A4',
        'Portrait'
      );
      Assert.areEqual(
        'HTML',
        ODTemplateController.getTemplate(tid).template.templateType
      );
      update new Document_Template__c(Id = tid, Template_Type__c = null);
      Assert.areEqual(
        'HTML',
        ODTemplateController.getTemplate(tid).template.templateType
      );
      update new Document_Template__c(Id = tid, Template_Type__c = 'Word');
      Assert.areEqual(
        'Word',
        ODTemplateController.getTemplate(tid).template.templateType
      );
      try {
        ODTemplateController.saveSettings(
          tid,
          new Map<String, Object>{ 'Template_Type__c' => 'HTML' }
        );
        Assert.fail('the template type is not a setting');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('not a template setting'),
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void settingsCoverFormatAndEmail() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Mail settings',
        'Account',
        'A4',
        'Portrait'
      );
      ODTemplateController.saveSettings(
        tid,
        new Map<String, Object>{
          'Output_Format__c' => 'docx',
          'Email_Subject__c' => 'Quote {{Name}}',
          'Email_Body__c' => '<p>Hi {{Name}}</p>'
        }
      );
      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        tid
      );
      Assert.areEqual('DOCX', d.template.outputFormat);
      Assert.areEqual('Quote {{Name}}', d.template.emailSubject);
      Assert.areEqual('<p>Hi {{Name}}</p>', d.template.emailBody);

      ODTemplateController.saveSettings(
        tid,
        new Map<String, Object>{
          'Email_Subject__c' => ' ',
          'Email_Body__c' => null
        }
      );
      d = ODTemplateController.getTemplate(tid);
      Assert.isNull(d.template.emailSubject);
      Assert.isNull(d.template.emailBody);

      Map<String, String> bad = new Map<String, String>{
        'Output_Format__c' => 'XLSX',
        'Email_Subject__c' => '{{#if Name}}',
        'Email_Body__c' => 'x'.repeat(32769)
      };
      for (String k : bad.keySet()) {
        try {
          ODTemplateController.saveSettings(
            tid,
            new Map<String, Object>{ k => bad.get(k) }
          );
          Assert.fail(k + ' should be rejected');
        } catch (AuraHandledException e) {
          Assert.isTrue(String.isNotBlank(e.getMessage()), k);
        }
      }
    }
  }

  @IsTest
  static void validateWarnsAboutCssTheNativeRendererCannotDraw() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Native CSS',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODSettings.testOverride = new Document_Settings__mdt(
        Hosted_Renderer_Enabled__c = true,
        Named_Credential__c = 'OD_Hosted'
      );
      String body = '<p>{{Name}}</p>\n<div style="display: flex">x</div>';
      String css = 'h1 { color: red; }\n.a { color: var(--brand); }';

      // Auto with a hosted renderer: native is only a fallback, so the warnings are info.
      ODTemplateController.ValidationResult auto = ODTemplateController.validate(
        body,
        css,
        t.Id
      );
      Assert.isTrue(auto.valid);
      Assert.areEqual(2, auto.warnings.size(), String.valueOf(auto.warnings));
      ODNativeCompat.Warning flex = auto.warnings[0];
      Assert.areEqual('flexbox', flex.feature);
      Assert.areEqual('html', flex.source);
      Assert.areEqual(2, flex.line);
      Assert.areEqual(22, flex.column);
      Assert.areEqual('info', flex.severity);
      ODNativeCompat.Warning vars = auto.warnings[1];
      Assert.areEqual('css-variables', vars.feature);
      Assert.areEqual('css', vars.source);
      Assert.areEqual(2, vars.line);
      Assert.areEqual(13, vars.column);

      // A template that prefers Native gets full warnings.
      update new Document_Template__c(
        Id = t.Id,
        Preferred_Renderer__c = 'Native'
      );
      ODTemplateController.ValidationResult nat = ODTemplateController.validate(
        body,
        css,
        t.Id
      );
      Assert.areEqual('warning', nat.warnings[0].severity);
      Assert.areEqual('warning', nat.warnings[1].severity);

      // Without a template, severity follows the hosted setting alone.
      ODSettings.testOverride = new Document_Settings__mdt(
        Hosted_Renderer_Enabled__c = false
      );
      Assert.areEqual(
        'warning',
        ODTemplateController.validate(body, null, null).warnings[0].severity
      );
    }
  }

  @IsTest
  static void validateWarnsAboutBarcodes() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTemplateController.ValidationResult r = ODTemplateController.validate(
        '{{barcode Name}}',
        null,
        null
      );
      Assert.isTrue(r.valid);
      Assert.areEqual('barcode', r.warnings[0].feature);
      Assert.isTrue(
        r.warnings[0].message.contains('Barcodes'),
        String.valueOf(r.warnings)
      );
    }
  }

  @IsTest
  static void savesSourceWordFile() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Imported',
        'Account',
        'A4',
        'Portrait'
      );
      Id vid = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :tid
      ]
      .Id;
      Id cvId = ODTemplateController.saveSourceDocx(
        vid,
        'Letter: final?.docx',
        EncodingUtil.base64Encode(Blob.valueOf('PK word'))
      );
      ContentVersion cv = [
        SELECT ContentDocumentId, PathOnClient, Title, FirstPublishLocationId
        FROM ContentVersion
        WHERE Id = :cvId
      ];
      Assert.areEqual('Letter- final-.docx', cv.PathOnClient);
      Assert.areEqual('Letter- final-', cv.Title);
      Assert.areEqual(vid, cv.FirstPublishLocationId);
      Assert.areEqual(
        String.valueOf(cv.ContentDocumentId),
        [
          SELECT Source_Docx_Id__c
          FROM Document_Template_Version__c
          WHERE Id = :vid
        ]
        .Source_Docx_Id__c
      );
      Id second = ODTemplateController.saveSourceDocx(
        vid,
        null,
        EncodingUtil.base64Encode(Blob.valueOf('PK 2'))
      );
      ContentVersion secondCv = [
        SELECT PathOnClient, ContentDocumentId
        FROM ContentVersion
        WHERE Id = :second
      ];
      Assert.areEqual('Imported.docx', secondCv.PathOnClient);
      Assert.areEqual(
        cv.ContentDocumentId,
        secondCv.ContentDocumentId,
        're-import adds a version to the same file'
      );
      Assert.areEqual(
        2,
        [
          SELECT COUNT()
          FROM ContentVersion
          WHERE ContentDocumentId = :cv.ContentDocumentId
        ]
      );
      // A stale or invalid stored Id starts a new file.
      update new Document_Template_Version__c(
        Id = vid,
        Source_Docx_Id__c = 'not-an-id'
      );
      Id third = ODTemplateController.saveSourceDocx(
        vid,
        'n.docx',
        EncodingUtil.base64Encode(Blob.valueOf('PK 3'))
      );
      Assert.areNotEqual(
        cv.ContentDocumentId,
        [SELECT ContentDocumentId FROM ContentVersion WHERE Id = :third]
        .ContentDocumentId
      );
      update new Document_Template_Version__c(
        Id = vid,
        Source_Docx_Id__c = vid
      );
      Id fourth = ODTemplateController.saveSourceDocx(
        vid,
        'm.docx',
        EncodingUtil.base64Encode(Blob.valueOf('PK 4'))
      );
      Assert.areEqual(
        vid,
        [SELECT FirstPublishLocationId FROM ContentVersion WHERE Id = :fourth]
        .FirstPublishLocationId
      );

      ODTemplateController.maxDocxBytes = 2;
      Map<String, String> bad = new Map<String, String>{
        'empty' => '',
        '3 MB' => EncodingUtil.base64Encode(Blob.valueOf('PK big'))
      };
      for (String k : bad.keySet()) {
        try {
          ODTemplateController.saveSourceDocx(vid, 'x.docx', bad.get(k));
          Assert.fail(k);
        } catch (AuraHandledException e) {
          Assert.isTrue(e.getMessage().contains(k), e.getMessage());
        }
      }
      try {
        ODTemplateController.saveSourceDocx(
          ODTestFactory.fakeId(Document_Template_Version__c.SObjectType),
          'x.docx',
          'UEs='
        );
        Assert.fail('missing version');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('not found'), e.getMessage());
      }
    }
  }

  @IsTest
  static void validateReportsFieldWarningsForTheTemplatesRootObject() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Fields',
        'Account',
        '<p>{{Name}}</p>'
      );
      String body = '<p>{{Name}}</p>\n<p>{{Nmae}}</p>\n<div style="display: flex">x</div>';
      ODTemplateController.ValidationResult r = ODTemplateController.validate(
        body,
        null,
        t.Id
      );
      Assert.isTrue(r.valid, 'field warnings never make a template invalid');
      Assert.areEqual(2, r.warnings.size(), String.valueOf(r.warnings));
      ODNativeCompat.Warning field = r.warnings[0];
      Assert.areEqual('field', field.feature, 'field warnings come first');
      Assert.areEqual(2, field.line);
      Assert.areEqual(6, field.column);
      Assert.areEqual('warning', field.severity);
      Assert.areEqual('flexbox', r.warnings[1].feature);

      // Without a template there is no root object to check against.
      ODTemplateController.ValidationResult noRoot = ODTemplateController.validate(
        body,
        null,
        null
      );
      Assert.areEqual(1, noRoot.warnings.size());
      Assert.areEqual('flexbox', noRoot.warnings[0].feature);
    }
  }

  @IsTest
  static void validateReportsHelperArgumentsAsErrors() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Arguments',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODTemplateController.ValidationResult r = ODTemplateController.validate(
        '<p>{{Name}}</p>\n<p>{{sum Contacts LastName}}</p>',
        null,
        t.Id
      );
      Assert.isFalse(r.valid);
      Assert.areEqual(1, r.errors.size(), String.valueOf(r.errors));
      Assert.areEqual(
        'Put the field name in quotes: {{sum Contacts "LastName"}}',
        r.errors[0].message
      );
      Assert.areEqual(2, r.errors[0].line);
      Assert.areEqual(19, r.errors[0].column);
      // LastName is planned on Account as the template stands, but the error already
      // explains that tag, so there is no second message at the same place.
      for (ODNativeCompat.Warning w : r.warnings) {
        Assert.isFalse(
          w.line == 2 && w.column == 19,
          String.valueOf(r.warnings)
        );
      }
    }
  }

  @IsTest
  static void publishVersionReturnsFieldWarningsWithoutBlocking() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Warned',
        'Account',
        null,
        null
      );
      ODTemplateController.saveSettings(
        tid,
        new Map<String, Object>{
          'File_Name_Pattern__c' => '{{Name}} {{Bogus_Pattern__c}}'
        }
      );
      Id draftId = ODTemplateController.saveDraft(
        tid,
        '<h1>{{Name}}</h1>\n{{#each Contacts}}{{Emial}}{{/each}}',
        null
      );
      ODTemplateController.PublishResult res = ODTemplateController.publishVersion(
        draftId
      );
      Assert.areEqual(draftId, res.versionId);
      Assert.areEqual(2, res.warnings.size(), String.valueOf(res.warnings));
      Assert.areEqual('field', res.warnings[0].feature);
      Assert.areEqual(2, res.warnings[0].line);
      Assert.areEqual(21, res.warnings[0].column);
      Assert.isTrue(res.warnings[0].message.contains('Emial'));
      // The file name pattern is not in the body, so its warning has no position.
      Assert.isNull(res.warnings[1].line);
      Assert.isTrue(res.warnings[1].message.contains('Bogus_Pattern__c'));
      Assert.areEqual(
        'Published',
        [
          SELECT Status__c
          FROM Document_Template_Version__c
          WHERE Id = :draftId
        ]
        .Status__c
      );
      Assert.areEqual(
        draftId,
        [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :tid]
        .Active_Version__c
      );
    }
  }

  @IsTest
  static void publishRefusesHelperArgumentsOfTheWrongKind() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Slip',
        'Account',
        null,
        null
      );
      Id draftId = ODTemplateController.saveDraft(
        tid,
        '<p>{{Name}}</p>\n{{count "Contacts"}}',
        null
      );
      for (Integer i = 0; i < 2; i++) {
        try {
          if (i == 0) {
            ODTemplateController.publish(draftId);
          } else {
            ODTemplateController.publishVersion(draftId);
          }
          Assert.fail('expected error');
        } catch (AuraHandledException e) {
          Assert.isTrue(
            e.getMessage().contains('Fix the template errors'),
            e.getMessage()
          );
          Assert.isTrue(
            e.getMessage()
              .contains(
                'Line 2, column 9: Leave the quotes off the child list: {{count Contacts}}'
              ),
            e.getMessage()
          );
        }
      }
    }
  }

  @IsTest
  static void publishedVersionWithAnOldSlipStillGenerates() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Slip Co', 2);
      // Published before the argument checks existed: still merges as before.
      Document_Template__c t = ODTestFactory.template(
        'Old slip',
        'Account',
        '<h1>{{Name}}</h1><p>Contacts: {{count "Contacts"}}</p>' +
        '<p>Total: {{sum Contacts LastName}}</p><p>{{number NumberOfEmployees "x"}}</p>'
      );
      Assert.isFalse(
        ODTemplateCompiler.compile(
            [
              SELECT Body_Html__c
              FROM Document_Template_Version__c
              WHERE Id = :t.Active_Version__c
            ]
            .Body_Html__c
          )
          .lint.isEmpty(),
        'the body has argument slips'
      );
      ODMergeService.MergeResult merged = ODMergeService.mergeVersion(
        t.Active_Version__c,
        a.Id
      );
      Assert.isTrue(merged.html.contains('<h1>Slip Co</h1>'), merged.html);
      Assert.isTrue(merged.html.contains('Contacts: 0'), merged.html);

      ODGenerationService.Request req = new ODGenerationService.Request();
      req.templateId = t.Id;
      req.recordId = a.Id;
      req.renderer = 'Native';
      ODGenerationService.Result res = ODGenerationService.generate(req);
      Assert.isTrue(res.success, res.message);
      Assert.isNotNull(res.contentVersionId);
    }
  }

  /** A 1 x 1 PNG. */
  private static final String PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

  @IsTest
  static void savesTemplateImageAsFileLinkedToTemplate() {
    User reader = ODTestFactory.basicUser();
    Id tid;
    Id cvId;
    Id docId;
    System.runAs(ODTestFactory.adminUser()) {
      tid = ODTemplateController.createTemplate(
        'Letterhead',
        'Account',
        'A4',
        'Portrait'
      );
      cvId = ODTemplateController.saveTemplateImage(
        tid,
        'Letter: logo?.emf',
        PNG_BASE64
      );
      ContentVersion cv = [
        SELECT
          ContentDocumentId,
          PathOnClient,
          Title,
          FileExtension,
          FirstPublishLocationId
        FROM ContentVersion
        WHERE Id = :cvId
      ];
      Assert.areEqual('Letter- logo-.png', cv.PathOnClient);
      Assert.areEqual('Letter- logo-', cv.Title);
      Assert.areEqual('png', cv.FileExtension);
      Assert.areEqual(tid, cv.FirstPublishLocationId);
      docId = cv.ContentDocumentId;
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM ContentDocumentLink
          WHERE
            ContentDocumentId = :cv.ContentDocumentId
            AND LinkedEntityId = :tid
        ],
        'the File is linked to the template'
      );
      // A blank name still gives a usable file name.
      Id unnamed = ODTemplateController.saveTemplateImage(
        tid,
        '  ',
        PNG_BASE64
      );
      Assert.areEqual(
        'image.png',
        [SELECT PathOnClient FROM ContentVersion WHERE Id = :unnamed]
        .PathOnClient
      );
    }
    System.runAs(reader) {
      // Users who can read the template can read the image, and the native renderer finds it
      // by version and by document Id (Blob.toPdf loads the URL itself).
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM ContentVersion WHERE Id = :cvId WITH USER_MODE]
      );
      List<String> warnings = new List<String>();
      String html = ODNativeRenderer.prepareHtml(
        '<html><body><img src="/sfc/servlet.shepherd/version/download/' +
          cvId +
          '" width="120" alt="Logo"><img src="/sfc/servlet.shepherd/document/download/' +
          docId +
          '"></body></html>',
        warnings
      );
      Assert.areEqual(
        2,
        html.countMatches('src="/sfc/servlet.shepherd/'),
        html
      );
      Assert.isTrue(warnings.isEmpty(), String.valueOf(warnings));
      Assert.isTrue(
        ODFileImageController.getImage(cvId).base64.startsWith('iVBORw0KGgo'),
        'the in-browser renderer can load it'
      );
    }
  }

  @IsTest
  static void refusesBadTemplateImages() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Letterhead',
        'Account',
        'A4',
        'Portrait'
      );
      Map<String, String> bad = new Map<String, String>{
        'empty' => '',
        'not supported' => EncodingUtil.base64Encode(
          Blob.valueOf('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
        ),
        'not supported ' => 'AAAA'
      };
      for (String k : bad.keySet()) {
        try {
          ODTemplateController.saveTemplateImage(tid, 'x', bad.get(k));
          Assert.fail(k);
        } catch (AuraHandledException e) {
          Assert.isTrue(e.getMessage().contains(k.trim()), e.getMessage());
        }
      }
      ODTemplateController.maxImageBytes = 40;
      try {
        ODTemplateController.saveTemplateImage(tid, 'x', PNG_BASE64);
        Assert.fail('over the size limit');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('3 MB'), e.getMessage());
      }
      try {
        ODTemplateController.saveTemplateImage(
          ODTestFactory.fakeId(Document_Template__c.SObjectType),
          'x',
          PNG_BASE64
        );
        Assert.fail('missing template');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('not found'), e.getMessage());
      }
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId = :tid]
      );
    }
  }

  @IsTest
  static void templateImageNeedsEditAccess() {
    User reader = ODTestFactory.basicUser();
    User outsider = ODTestFactory.user(new List<String>(), null, null);
    Id tid;
    System.runAs(ODTestFactory.adminUser()) {
      tid = ODTestFactory.template('Letterhead', 'Account', '<p>{{Name}}</p>')
        .Id;
    }
    System.runAs(reader) {
      try {
        ODTemplateController.saveTemplateImage(tid, 'logo', PNG_BASE64);
        Assert.fail('read-only user');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('permission to change template'),
          e.getMessage()
        );
      }
    }
    System.runAs(outsider) {
      try {
        ODTemplateController.saveTemplateImage(tid, 'logo', PNG_BASE64);
        Assert.fail('user without access to templates');
      } catch (AuraHandledException e) {
        Assert.isNotNull(e.getMessage());
      }
    }
    Assert.areEqual(
      0,
      [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId = :tid]
    );
  }

  private static ODTemplateController.TemplateRow listedRow(Id templateId) {
    for (
      ODTemplateController.TemplateRow r : ODTemplateController.listTemplates()
    ) {
      if (r.id == templateId) {
        return r;
      }
    }
    return null;
  }

  @IsTest
  static void savesThumbnailAndReplacesIt() {
    User reader = ODTestFactory.basicUser();
    Id tid;
    Id first;
    Id second;
    System.runAs(ODTestFactory.adminUser()) {
      tid = ODTemplateController.createTemplate(
        'Gallery',
        'Account',
        'A4',
        'Portrait'
      );
      Assert.isNull(listedRow(tid).thumbnailVersionId);
      Assert.isNull(
        ODTemplateController.getTemplate(tid).template.thumbnailVersionId
      );

      first = ODTemplateController.saveThumbnail(tid, PNG_BASE64);
      ContentVersion cv = [
        SELECT ContentDocumentId, PathOnClient, FileExtension
        FROM ContentVersion
        WHERE Id = :first
      ];
      Assert.areEqual('Thumbnail.png', cv.PathOnClient);
      Assert.areEqual('png', cv.FileExtension);
      // Found through the File's link; the template record is not updated.
      Assert.isNull(
        [
          SELECT Thumbnail_Version_Id__c
          FROM Document_Template__c
          WHERE Id = :tid
        ]
        .Thumbnail_Version_Id__c
      );
      Assert.areEqual(String.valueOf(first), listedRow(tid).thumbnailVersionId);
      // Template Studio reads it to know whether the template still needs one.
      Assert.areEqual(
        String.valueOf(first),
        ODTemplateController.getTemplate(tid).template.thumbnailVersionId
      );

      // A second save is a new version of the same File, not a second File.
      second = ODTemplateController.saveThumbnail(tid, PNG_BASE64);
      Assert.areNotEqual(first, second);
      ContentVersion cv2 = [
        SELECT ContentDocumentId, IsLatest
        FROM ContentVersion
        WHERE Id = :second
      ];
      Assert.areEqual(cv.ContentDocumentId, cv2.ContentDocumentId);
      Assert.isTrue(cv2.IsLatest);
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId = :tid],
        'one File on the template'
      );
      Assert.areEqual(
        String.valueOf(second),
        listedRow(tid).thumbnailVersionId
      );
    }
    System.runAs(reader) {
      // Users who can read the template can load the thumbnail.
      ODTemplateController.TemplateRow r = listedRow(tid);
      Assert.areEqual(String.valueOf(second), r.thumbnailVersionId);
      ODFileImageController.FileImage img = ODFileImageController.getImage(
        Id.valueOf(r.thumbnailVersionId)
      );
      Assert.areEqual('image/png', img.mimeType);
      Assert.areEqual(PNG_BASE64, img.base64);
    }
  }

  @IsTest
  static void thumbnailKeepsLastEdited() {
    User owner = ODTestFactory.adminUser();
    User other = ODTestFactory.authorWithoutLockPermission();
    Id tid;
    System.runAs(owner) {
      tid = ODTestFactory.template('Gallery', 'Account', '<p>{{Name}}</p>').Id;
    }
    ODTemplateController.TemplateRow before;
    System.runAs(other) {
      before = listedRow(tid);
      ODTemplateController.saveThumbnail(tid, PNG_BASE64);
      ODTemplateController.TemplateRow after = listedRow(tid);
      Assert.isNotNull(after.thumbnailVersionId);
      Assert.areEqual(before.lastEdited, after.lastEdited);
      Assert.areEqual(before.lastEditedByName, after.lastEditedByName);
      Assert.areEqual(
        owner.Id,
        [SELECT LastModifiedById FROM Document_Template__c WHERE Id = :tid]
        .LastModifiedById,
        'the template record is not updated'
      );

      // A second save (a new version of the File) doesn't change it either.
      Id second = ODTemplateController.saveThumbnail(tid, PNG_BASE64);
      after = listedRow(tid);
      Assert.areEqual(String.valueOf(second), after.thumbnailVersionId);
      Assert.areEqual(before.lastEditedByName, after.lastEditedByName);

      // A real edit still moves it.
      ODTemplateController.saveDraft(tid, '<p>{{Name}} edited</p>', null);
      Assert.areEqual(
        [SELECT Name FROM User WHERE Id = :other.Id].Name,
        listedRow(tid).lastEditedByName
      );
    }
  }

  @IsTest
  static void ignoresOtherFilesNamedThumbnail() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTestFactory.template('Gallery', 'Account', '<p>{{Name}}</p>')
        .Id;
      ContentVersion pdf = new ContentVersion(
        Title = 'Thumbnail',
        PathOnClient = 'Thumbnail.pdf',
        VersionData = Blob.valueOf('%PDF-1.4'),
        FirstPublishLocationId = tid
      );
      insert pdf;
      Assert.isNull(listedRow(tid).thumbnailVersionId);
      Assert.isNull(
        ODTemplateController.getTemplate(tid).template.thumbnailVersionId
      );
      // Saving creates a separate image File and leaves the author's File as it was.
      Id cvId = ODTemplateController.saveThumbnail(tid, PNG_BASE64);
      Id pdfDoc = [
        SELECT ContentDocumentId
        FROM ContentVersion
        WHERE Id = :pdf.Id
      ]
      .ContentDocumentId;
      Assert.areNotEqual(
        pdfDoc,
        [SELECT ContentDocumentId FROM ContentVersion WHERE Id = :cvId]
        .ContentDocumentId
      );
      Assert.areEqual(String.valueOf(cvId), listedRow(tid).thumbnailVersionId);
      Assert.areEqual(
        String.valueOf(cvId),
        ODTemplateController.getTemplate(tid).template.thumbnailVersionId
      );
    }
  }

  @IsTest
  static void readsThumbnailsSavedInTheField() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTestFactory.template('Gallery', 'Account', '<p>{{Name}}</p>')
        .Id;
      // A thumbnail saved before saveThumbnail stopped writing the field: no File named Thumbnail.
      ContentVersion cv = new ContentVersion(
        Title = 'Old thumbnail',
        PathOnClient = 'Thumbnail.png',
        VersionData = EncodingUtil.base64Decode(PNG_BASE64),
        FirstPublishLocationId = tid
      );
      insert cv;
      update new Document_Template__c(
        Id = tid,
        Thumbnail_Version_Id__c = cv.Id
      );
      Assert.areEqual(String.valueOf(cv.Id), listedRow(tid).thumbnailVersionId);
      Assert.areEqual(
        String.valueOf(cv.Id),
        ODTemplateController.getTemplate(tid).template.thumbnailVersionId
      );
      // Saving again adds a version to that File.
      Id next = ODTemplateController.saveThumbnail(tid, PNG_BASE64);
      Id docId = [
        SELECT ContentDocumentId
        FROM ContentVersion
        WHERE Id = :cv.Id
      ]
      .ContentDocumentId;
      Assert.areEqual(
        docId,
        [SELECT ContentDocumentId FROM ContentVersion WHERE Id = :next]
        .ContentDocumentId
      );
    }
  }

  @IsTest
  static void refusesBadThumbnails() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Gallery',
        'Account',
        'A4',
        'Portrait'
      );
      // A stale Id in the field (a deleted File) is replaced by a new File.
      update new Document_Template__c(
        Id = tid,
        Thumbnail_Version_Id__c = ODTestFactory.fakeId(
          ContentVersion.SObjectType
        )
      );
      // The Studio then sees no thumbnail and takes a new one.
      Assert.isNull(
        ODTemplateController.getTemplate(tid).template.thumbnailVersionId
      );
      Map<String, String> bad = new Map<String, String>{
        'empty' => '',
        'not supported' => EncodingUtil.base64Encode(
          Blob.valueOf('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
        )
      };
      for (String k : bad.keySet()) {
        try {
          ODTemplateController.saveThumbnail(tid, bad.get(k));
          Assert.fail(k);
        } catch (AuraHandledException e) {
          Assert.isTrue(e.getMessage().contains(k), e.getMessage());
        }
      }
      ODTemplateController.maxThumbnailBytes = 40;
      try {
        ODTemplateController.saveThumbnail(tid, PNG_BASE64);
        Assert.fail('over the size limit');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('500 KB'), e.getMessage());
      }
      try {
        ODTemplateController.saveThumbnail(
          ODTestFactory.fakeId(Document_Template__c.SObjectType),
          PNG_BASE64
        );
        Assert.fail('missing template');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('not found'), e.getMessage());
      }
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId = :tid]
      );

      ODTemplateController.maxThumbnailBytes = 500 * 1024;
      Id cvId = ODTemplateController.saveThumbnail(tid, PNG_BASE64);
      Assert.areEqual(
        tid,
        [SELECT FirstPublishLocationId FROM ContentVersion WHERE Id = :cvId]
        .FirstPublishLocationId
      );
    }
  }

  @IsTest
  static void thumbnailNeedsEditAccess() {
    User reader = ODTestFactory.basicUser();
    User outsider = ODTestFactory.user(new List<String>(), null, null);
    Id tid;
    System.runAs(ODTestFactory.adminUser()) {
      tid = ODTestFactory.template('Gallery', 'Account', '<p>{{Name}}</p>').Id;
    }
    System.runAs(reader) {
      try {
        ODTemplateController.saveThumbnail(tid, PNG_BASE64);
        Assert.fail('read-only user');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('permission to change template'),
          e.getMessage()
        );
      }
    }
    System.runAs(outsider) {
      try {
        ODTemplateController.saveThumbnail(tid, PNG_BASE64);
        Assert.fail('user without access to templates');
      } catch (AuraHandledException e) {
        Assert.isNotNull(e.getMessage());
      }
    }
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId = :tid]
      );
      Assert.isNull(
        [
          SELECT Thumbnail_Version_Id__c
          FROM Document_Template__c
          WHERE Id = :tid
        ]
        .Thumbnail_Version_Id__c
      );
    }
  }

  @IsTest
  static void detectsImageTypesFromBytes() {
    Map<String, String> headers = new Map<String, String>{
      'png' => '89504e470d0a1a0a0000000d49484452',
      'jpg' => 'ffd8ffe000104a464946000101000001',
      'gif' => '47494638396101000100800000000000',
      'bmp' => '424d3a000000000000003600000028000',
      'webp' => '524946462400000057454250565038200'
    };
    for (String ext : headers.keySet()) {
      String hex = headers.get(ext).left(32);
      Assert.areEqual(
        ext,
        ODTemplateController.imageExtension(
          EncodingUtil.base64Encode(EncodingUtil.convertFromHex(hex))
        ),
        ext
      );
    }
    Assert.isNull(ODTemplateController.imageExtension('short'));
    Assert.isNull(ODTemplateController.imageExtension('!!!!!!!!!!!!!!!!!!!!'));
  }

  @IsTest
  static void emailFromAddressAndTestEmail() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'From settings',
        'Account',
        'A4',
        'Portrait'
      );
      ODTemplateController.saveSettings(
        tid,
        new Map<String, Object>{
          'Email_From_Address__c' => ' sales@example.com '
        }
      );
      Assert.areEqual(
        'sales@example.com',
        ODTemplateController.getTemplate(tid).template.emailFromAddress
      );
      try {
        ODTemplateController.saveSettings(
          tid,
          new Map<String, Object>{ 'Email_From_Address__c' => 'sales' }
        );
        Assert.fail('not an address');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('"sales"'), e.getMessage());
      }

      ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
      ODEmailService.sender = f;
      OrgWideEmailAddress sales = ODTestFactory.orgWide(
        'sales@example.com',
        true
      );
      ODEmailService.orgWideOverride = new List<OrgWideEmailAddress>{ sales };
      String message = ODTemplateController.sendTestEmail(tid, null);
      Assert.isTrue(message.contains('from sales@example.com'), message);
      Assert.areEqual(sales.Id, f.sent[0].getOrgWideEmailAddressId());
      Assert.isTrue(f.sent[0].getSubject().contains('From settings'));

      // An unsaved address from the form is tried instead; an unknown one falls back.
      message = ODTemplateController.sendTestEmail(tid, 'other@example.com');
      Assert.isTrue(message.contains('your own address'), message);
      Assert.isNull(f.sent[1].getOrgWideEmailAddressId());
      for (String bad : new List<String>{ 'nope' }) {
        try {
          ODTemplateController.sendTestEmail(tid, bad);
          Assert.fail('not an address');
        } catch (AuraHandledException e) {
          Assert.isTrue(e.getMessage().contains('"nope"'), e.getMessage());
        }
      }
      ODEmailService.deliverabilityOverride = 'Email is switched off.';
      try {
        ODTemplateController.sendTestEmail(tid, null);
        Assert.fail('nothing was sent');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('switched off'), e.getMessage());
      }
      try {
        ODTemplateController.sendTestEmail(
          ODTestFactory.fakeId(Document_Template__c.SObjectType),
          null
        );
        Assert.fail('no template');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('not found'), e.getMessage());
      }
    }
  }

  private static Map<Id, ODTemplateController.TemplateRow> rowsById() {
    Map<Id, ODTemplateController.TemplateRow> m = new Map<Id, ODTemplateController.TemplateRow>();
    for (
      ODTemplateController.TemplateRow r : ODTemplateController.listTemplates()
    ) {
      m.put(r.id, r);
    }
    return m;
  }

  @IsTest
  static void listTemplatesReportsDraftStateAndPageShape() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c live = ODTestFactory.template(
        'Live only',
        'Account',
        '<p>{{Name}}</p>'
      );
      Document_Template__c draftOnly = ODTestFactory.draftTemplate(
        'Draft only',
        'Account',
        '<p>{{Name}}</p>'
      );
      Document_Template__c liveAndDraft = ODTestFactory.template(
        'Live and draft',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODTemplateController.saveDraft(liveAndDraft.Id, '<p>v2</p>', null);
      Document_Template__c empty = new Document_Template__c(
        Name = 'No versions',
        Root_Object__c = 'Contact',
        Output_Format__c = 'DOCX',
        Page_Size__c = 'Letter',
        Orientation__c = 'Landscape'
      );
      insert empty;

      Map<Id, ODTemplateController.TemplateRow> rows = rowsById();

      ODTemplateController.TemplateRow r = rows.get(live.Id);
      Assert.isFalse(r.hasDraft, 'only a live version');
      Assert.isNull(r.draftVersionNumber);
      Assert.areEqual(1, r.activeVersionNumber);
      Assert.areEqual('PDF', r.outputFormat);
      Assert.areEqual('A4', r.pageSize);
      Assert.areEqual('Portrait', r.orientation);

      r = rows.get(draftOnly.Id);
      Assert.isTrue(r.hasDraft, 'only a draft');
      Assert.areEqual(1, r.draftVersionNumber);
      Assert.isNull(r.activeVersionNumber);

      r = rows.get(liveAndDraft.Id);
      Assert.isTrue(r.hasDraft, 'a draft on top of the live version');
      Assert.areEqual(2, r.draftVersionNumber);
      Assert.areEqual(1, r.activeVersionNumber);

      r = rows.get(empty.Id);
      Assert.isFalse(r.hasDraft, 'no versions');
      Assert.isNull(r.draftVersionNumber);
      Assert.isNull(r.activeVersionNumber);
      Assert.areEqual(r.lastModified, r.lastEdited);
      Assert.areEqual(
        UserInfo.getUserId(),
        r.lastEditedById,
        'with no versions, the template edit is the last edit'
      );
      Assert.areEqual('DOCX', r.outputFormat);
      Assert.areEqual('Letter', r.pageSize);
      Assert.areEqual('Landscape', r.orientation);
    }
  }

  @IsTest
  static void listTemplatesLastEditedFollowsTheDraftSave() {
    User author = ODTestFactory.adminUser();
    User editor = ODTestFactory.sysAdminUser();
    Document_Template__c t;
    System.runAs(author) {
      t = ODTestFactory.template('Quote', 'Account', '<p>{{Name}}</p>');
    }
    Id draftId;
    System.runAs(editor) {
      draftId = ODTemplateController.saveDraft(t.Id, '<p>v2</p>', null);
    }
    String editorName = [SELECT Name FROM User WHERE Id = :editor.Id].Name;
    Document_Template_Version__c draft = [
      SELECT LastModifiedDate
      FROM Document_Template_Version__c
      WHERE Id = :draftId
    ];
    Document_Template__c saved = [
      SELECT LastModifiedDate, LastModifiedById
      FROM Document_Template__c
      WHERE Id = :t.Id
    ];
    Assert.areEqual(
      author.Id,
      saved.LastModifiedById,
      'a draft save leaves the template record alone'
    );
    System.runAs(author) {
      ODTemplateController.TemplateRow r = rowsById().get(t.Id);
      Assert.areEqual(saved.LastModifiedDate, r.lastModified);
      Assert.areEqual(draft.LastModifiedDate, r.lastEdited);
      Assert.areEqual(editorName, r.lastEditedByName);
      Assert.areEqual(editor.Id, r.lastEditedById);
      Assert.isTrue(r.hasDraft);
      Assert.areEqual(2, r.draftVersionNumber);
    }
  }

  @IsTest
  static void listTemplatesUsesOneQueryFor200Templates() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Document_Template__c> ts = new List<Document_Template__c>();
      for (Integer i = 0; i < 200; i++) {
        ts.add(
          new Document_Template__c(
            Name = 'Bulk ' + String.valueOf(i).leftPad(3, '0'),
            Root_Object__c = 'Account'
          )
        );
      }
      insert ts;
      List<Document_Template_Version__c> vs = new List<Document_Template_Version__c>();
      for (Document_Template__c t : ts) {
        for (Integer n = 1; n <= 2; n++) {
          vs.add(
            new Document_Template_Version__c(
              Template__c = t.Id,
              Version_Number__c = n,
              Status__c = n == 1 ? 'Published' : 'Draft',
              Body_Html__c = '<p>{{Name}}</p>'
            )
          );
        }
      }
      insert vs;

      Test.startTest();
      Integer before = Limits.getQueries();
      List<ODTemplateController.TemplateRow> rows = ODTemplateController.listTemplates();
      Assert.areEqual(1, Limits.getQueries() - before, 'one query round');
      Test.stopTest();

      Assert.areEqual(200, rows.size());
      for (ODTemplateController.TemplateRow r : rows) {
        Assert.isTrue(r.hasDraft, r.name);
        Assert.areEqual(2, r.draftVersionNumber, r.name);
      }
    }
  }

  @IsTest
  static void listTemplatesLeavesOutFieldsTheUserCannotRead() {
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      t = ODTestFactory.template('Quote', 'Account', '<p>{{Name}}</p>');
      t.Description__c = 'Private notes';
      t.Output_Format__c = 'DOCX';
      update t;
      ODTemplateController.saveDraft(t.Id, '<p>v2</p>', null);
    }
    // Read on templates and their names only: no template fields, no versions.
    User reader = ODTestFactory.user(new List<String>(), null, null);
    System.runAs(new User(Id = UserInfo.getUserId())) {
      PermissionSet ps = new PermissionSet(
        Name = 'OD_Test_Template_Name_Only',
        Label = 'OD Test Template Name Only'
      );
      insert ps;
      insert new ObjectPermissions(
        ParentId = ps.Id,
        SobjectType = 'Document_Template__c',
        PermissionsRead = true
      );
      insert new FieldPermissions(
        ParentId = ps.Id,
        SobjectType = 'Document_Template__c',
        Field = 'Document_Template__c.Page_Size__c',
        PermissionsRead = true
      );
      insert new PermissionSetAssignment(
        AssigneeId = reader.Id,
        PermissionSetId = ps.Id
      );
    }
    System.runAs(reader) {
      ODTemplateController.TemplateRow r = rowsById().get(t.Id);
      Assert.isNotNull(r, 'the template is listed');
      Assert.areEqual('Quote', r.name);
      Assert.areEqual('A4', r.pageSize, 'a readable field is returned');
      Assert.isNull(r.description);
      Assert.isNull(r.outputFormat);
      Assert.isNull(r.orientation);
      Assert.isNull(r.rootObject);
      Assert.isNull(r.activeVersionNumber);
      Assert.isFalse(r.hasDraft, 'versions are not readable');
      Assert.isNull(r.draftVersionNumber);
      Assert.areEqual(r.lastModified, r.lastEdited);
    }
  }

  // ------------------------------------------------------------------ duplicateTemplate

  @IsTest
  static void duplicateCopiesSettingsAndTheDraft() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.template(
        'Quote',
        'Account',
        '<p>{{Name}}</p>'
      );
      t.Description__c = 'Customer quote';
      t.Page_Size__c = 'Letter';
      t.Orientation__c = 'Landscape';
      t.Margin_mm__c = 12;
      t.File_Name_Pattern__c = 'Quote {{Name}}';
      t.Preferred_Renderer__c = 'Native';
      t.Output_Format__c = 'DOCX';
      t.Email_Subject__c = 'Your quote';
      t.Email_Body__c = 'Hello {{Name}}';
      t.Email_From_Address__c = 'quotes@example.com';
      t.Required_Permission__c = 'OD_Test_Permission';
      update t;
      ODTemplateController.saveDraft(t.Id, '<p>v2 {{Name}}</p>', 'p { x: 1 }');

      Id copyId = ODTemplateController.duplicateTemplate(t.Id, '  Quote v2  ');
      Assert.areNotEqual(t.Id, copyId);
      ODTemplateController.TemplateDetail src = ODTemplateController.getTemplate(
        t.Id
      );
      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        copyId
      );
      Assert.areEqual('Quote v2', d.template.name);
      Assert.isFalse(d.template.active, 'the copy is inactive');
      Assert.isFalse(d.template.locked);
      Assert.isNull(d.template.activeVersionId, 'the copy is unpublished');
      Assert.areEqual('Account', d.template.rootObject);
      Assert.areEqual('Customer quote', d.template.description);
      Assert.areEqual('Letter', d.template.pageSize);
      Assert.areEqual('Landscape', d.template.orientation);
      Assert.areEqual(12, d.template.marginMm);
      Assert.areEqual('Quote {{Name}}', d.template.fileNamePattern);
      Assert.areEqual('Native', d.template.preferredRenderer);
      Assert.areEqual('DOCX', d.template.outputFormat);
      Assert.areEqual('Your quote', d.template.emailSubject);
      Assert.areEqual('Hello {{Name}}', d.template.emailBody);
      Assert.areEqual('quotes@example.com', d.template.emailFromAddress);
      Assert.areEqual('OD_Test_Permission', d.template.requiredPermission);
      Assert.isTrue(d.template.canEdit);
      Assert.isNotNull(d.draft.id, 'the copy starts with a Draft version');
      Assert.areEqual(1, d.draft.versionNumber);
      Assert.areEqual('<p>v2 {{Name}}</p>', d.draft.bodyHtml);
      Assert.areEqual('p { x: 1 }', d.draft.css);
      Assert.isTrue(d.versions.isEmpty(), 'no published versions are copied');
      Assert.areEqual(1, src.versions.size(), 'the source keeps its versions');
      Assert.isTrue(src.template.active, 'the source stays active');
    }
  }

  @IsTest
  static void duplicateWithOnlyALiveVersionCopiesIt() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.template(
        'Invoice',
        'Account',
        '<p>live</p>'
      );
      Id copyId = ODTemplateController.duplicateTemplate(t.Id, ' ');
      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        copyId
      );
      Assert.areEqual('Copy of Invoice', d.template.name);
      Assert.isNotNull(d.draft.id, 'the live content becomes a Draft');
      Assert.areEqual(1, d.draft.versionNumber);
      Assert.areEqual('<p>live</p>', d.draft.bodyHtml);
      Assert.areEqual('body { font-size: 10pt; }', d.draft.css);
      Assert.isTrue(d.versions.isEmpty());
      Assert.isFalse(d.template.active);
    }
  }

  @IsTest
  static void duplicateWithNoVersionsCopiesSettingsOnly() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = new Document_Template__c(
        Name = 'Empty',
        Root_Object__c = 'Contact',
        Active__c = true,
        Page_Size__c = 'Legal'
      );
      insert t;
      Id copyId = ODTemplateController.duplicateTemplate(
        t.Id,
        'Empty '.repeat(20)
      );
      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        copyId
      );
      Assert.areEqual(80, d.template.name.length(), 'the name is cut to 80');
      Assert.areEqual('Contact', d.template.rootObject);
      Assert.areEqual('Legal', d.template.pageSize);
      Assert.isNull(d.draft, 'a source without versions gives none');
      Assert.areEqual(
        0,
        [
          SELECT COUNT()
          FROM Document_Template_Version__c
          WHERE Template__c = :copyId
        ]
      );
    }
  }

  @IsTest
  static void duplicateNeedsReadAndCreateAccess() {
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      t = ODTestFactory.template('Private', 'Account', '<p>{{Name}}</p>');
    }
    // No Open Documents access: user mode refuses to read the source.
    System.runAs(ODTestFactory.noAccessUser()) {
      try {
        ODTemplateController.duplicateTemplate(t.Id, null);
        Assert.fail('a user without access must not duplicate');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Document_Template__c') ||
          e.getMessage().contains('Template not found'),
          e.getMessage()
        );
      }
    }
    // Open Documents User can read templates but not create them.
    System.runAs(ODTestFactory.basicUser()) {
      try {
        ODTemplateController.duplicateTemplate(t.Id, null);
        Assert.fail('a user who cannot create templates must not duplicate');
      } catch (AuraHandledException e) {
        Assert.isNotNull(e.getMessage());
      }
    }
    System.runAs(ODTestFactory.adminUser()) {
      try {
        ODTemplateController.duplicateTemplate(
          ODTestFactory.fakeId(Document_Template__c.SObjectType),
          null
        );
        Assert.fail('a missing template must be refused');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Template not found'),
          e.getMessage()
        );
      }
    }
    Assert.areEqual(
      1,
      [SELECT COUNT() FROM Document_Template__c],
      'nothing was created'
    );
  }
  @IsTest
  static void publishReviewedStoresTheNoteAndActivates() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Reviewed',
        'Account',
        null,
        null
      );
      ODTemplateController.saveSettings(
        tid,
        new Map<String, Object>{ 'Active__c' => false }
      );
      Id v1 = ODTemplateController.saveDraft(tid, '<p>{{Name}}</p>', null);
      ODTemplateController.PublishResult res = ODTemplateController.publishReviewed(
        v1,
        null,
        '  First release.  ',
        true
      );
      Assert.areEqual(v1, res.versionId);
      Document_Template_Version__c v = [
        SELECT Status__c, Publish_Note__c
        FROM Document_Template_Version__c
        WHERE Id = :v1
      ];
      Assert.areEqual('Published', v.Status__c);
      Assert.areEqual('First release.', v.Publish_Note__c);
      Document_Template__c t = [
        SELECT Active__c, Active_Version__c
        FROM Document_Template__c
        WHERE Id = :tid
      ];
      Assert.isTrue(t.Active__c, 'activate sets Active__c');
      Assert.areEqual(v1, t.Active_Version__c);

      // getTemplate lists the note with the version.
      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        tid
      );
      Assert.areEqual(1, d.versions.size());
      Assert.areEqual('First release.', d.versions[0].publishNote);

      // A blank note leaves the field empty, and activate false leaves Active__c alone.
      ODTemplateController.saveSettings(
        tid,
        new Map<String, Object>{ 'Active__c' => false }
      );
      Id v2 = ODTemplateController.saveDraft(tid, '<p>{{Name}} 2</p>', null);
      ODTemplateController.publishReviewed(v2, null, '   ', false);
      Assert.isNull(
        [
          SELECT Publish_Note__c
          FROM Document_Template_Version__c
          WHERE Id = :v2
        ]
        .Publish_Note__c
      );
      Assert.isFalse(
        [SELECT Active__c FROM Document_Template__c WHERE Id = :tid].Active__c
      );
    }
  }

  @IsTest
  static void publishReviewedRefusesALongNoteAndAStaleStamp() {
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Long note',
        'Account',
        null,
        null
      );
      Id v1 = ODTemplateController.saveDraft(tid, '<p>{{Name}}</p>', null);
      try {
        ODTemplateController.publishReviewed(
          v1,
          null,
          'x'.repeat(ODTemplateController.MAX_PUBLISH_NOTE + 1),
          false
        );
        Assert.fail('A note over the limit should be refused.');
      } catch (AuraHandledException e) {
        Assert.areEqual(
          ODTemplateController.PUBLISH_NOTE_TOO_LONG,
          e.getMessage()
        );
      }
      try {
        ODTemplateController.publishReviewed(
          v1,
          Datetime.newInstance(2000, 1, 1),
          'Stale',
          false
        );
        Assert.fail('A stale stamp should be refused.');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().startsWith(ODTemplateController.DRAFT_CONFLICT),
          e.getMessage()
        );
      }
      Assert.areEqual(
        'Draft',
        [SELECT Status__c FROM Document_Template_Version__c WHERE Id = :v1]
        .Status__c
      );
    }
  }
}
