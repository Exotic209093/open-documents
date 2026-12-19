@IsTest
private class ODMergeServiceTest {
  @IsTest
  static void mergesPublishedVersionIntoFullDocument() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme & Co', 2);
      Document_Template__c t = ODTestFactory.template(
        'Statement',
        'Account',
        '<div class="od-header">{{Name}}</div><h1>{{Name}}</h1>{{#each Contacts}}<p>{{LastName}}</p>{{/each}}' +
        '<div class="od-footer">Page <span class="od-page"></span> of <span class="od-pages"></span></div>{{Bogus__c}}'
      );
      update new Document_Template__c(
        Id = t.Id,
        File_Name_Pattern__c = 'Statement - {{Name}} / {{BillingCity}}',
        Page_Size__c = 'Letter',
        Orientation__c = 'Landscape',
        Margin_mm__c = 12.5
      );
      t = [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id];

      ODMergeService.MergeResult r = ODMergeService.mergeVersion(
        t.Active_Version__c,
        a.Id
      );
      Assert.isTrue(
        r.html.startsWith(
          '<!doctype html><html><head><meta charset="utf-8"><style data-od-native="true">'
        ),
        r.html.left(120)
      );
      Assert.isTrue(
        r.html.contains('</style><style>'),
        'template CSS sits in its own style element after the native-only one'
      );
      Assert.isTrue(
        r.html.contains(
          '@page { size: Letter landscape; margin: 12.5mm; @top-center { content: element(odHeader); } @bottom-center { content: element(odFooter); } }'
        ),
        r.html
      );
      Assert.isTrue(
        r.html.contains('.od-header { position: running(odHeader); }')
      );
      Assert.isTrue(
        r.html.contains('.od-pages:before { content: counter(pages); }')
      );
      Assert.isTrue(
        r.html.contains('body { font-size: 10pt; }'),
        'template CSS is included'
      );
      Assert.isTrue(
        r.html.contains('<div class="od-header">Acme &amp; Co</div>'),
        'running divs stay in place'
      );
      Assert.isTrue(r.html.contains('<h1>Acme &amp; Co</h1>'));
      Assert.isTrue(
        r.html.contains('<p>Contact 0</p>') &&
        r.html.contains('<p>Contact 1</p>')
      );
      Assert.isTrue(r.html.endsWith('</body></html>'));
      Assert.areEqual('Statement - Acme & Co - London.pdf', r.fileName);
      Assert.areEqual('Letter', r.pageSize);
      Assert.areEqual('Landscape', r.orientation);
      Assert.areEqual(12.5, r.marginMm);
      Assert.areEqual(1, r.warnings.size(), String.valueOf(r.warnings));
      Assert.isTrue(r.warnings[0].contains('Bogus__c'));
      Assert.isNotNull(r.queryMs);
      Assert.isNotNull(r.mergeMs);
      Assert.isNotNull(r.cpuMs);
      Assert.isTrue(r.heapBytes > 0);
    }
  }

  @IsTest
  static void draftMergeUsesDefaultsAndRecordGlobals() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Draft Co');
      insert a;
      ODMergeService.MergeResult r = ODMergeService.mergeDraft(
        '{{Name}} {{$Record.Id}} {{$Record.Url}}',
        null,
        'Account',
        a.Id
      );
      Assert.isTrue(
        r.html.contains('@page { size: A4 portrait; margin: 20mm; }'),
        r.html
      );
      Assert.isFalse(
        r.html.contains('running('),
        'no running CSS without header or footer'
      );
      Assert.isTrue(r.html.contains(String.valueOf(a.Id)));
      Assert.isTrue(r.html.contains('/lightning/r/Account/' + a.Id + '/view'));
      Assert.areEqual('Draft Co.pdf', r.fileName);
    }
  }

  /**
   * Template Studio redraws a CSS edit from the last merge (odStudioPreview/mergedDocument.js):
   * html must be pageHead + the template CSS ("</style" in any case written "<\/style") +
   * '</style></head><body>' + the merged body + '</body></html>', and pageHead and the merged
   * body must not depend on the CSS. Checked on every shipped sample template.
   */
  @IsTest
  static void pageHeadRebuildsSampleDocumentsWithOtherCss() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Sample Co');
      insert a;
      Contact c = new Contact(LastName = 'Reader', AccountId = a.Id);
      insert c;
      Opportunity o = new Opportunity(
        Name = 'Sample deal',
        AccountId = a.Id,
        StageName = 'Prospecting',
        CloseDate = Date.today().addDays(30)
      );
      insert o;
      // Standard User can't set Case.AccountId; the Contact supplies the Account.
      Case k = new Case(Subject = 'Sample case', ContactId = c.Id);
      insert k;
      Map<String, Id> recordByObject = new Map<String, Id>{
        'Opportunity' => o.Id,
        'Account' => a.Id,
        'Contact' => c.Id,
        'Case' => k.Id
      };
      StaticResource res = [
        SELECT Body
        FROM StaticResource
        WHERE Name = :ODSampleInstaller.RESOURCE_NAME
        WITH USER_MODE
        LIMIT 1
      ];
      List<Object> samples = (List<Object>) JSON.deserializeUntyped(
        res.Body.toString()
      );
      Assert.isTrue(samples.size() >= 5, 'every sample is checked');
      // Publishes the sample content blocks, which a sample document may include.
      ODSampleInstaller.installSamples();
      String otherCss = 'h1 { color: red; } a::after { content: "</STYLE>"; }';
      String otherInDoc = 'h1 { color: red; } a::after { content: "<\\/style>"; }';
      String tail = '</body></html>';
      for (Object item : samples) {
        Map<String, Object> s = (Map<String, Object>) item;
        if (s.get('templateType') == ODMergeService.TEMPLATE_TYPE_WORD) {
          continue; // a Word sample is a .docx, with no HTML or CSS
        }
        String name = (String) s.get('name');
        if (ODContentBlocks.isBlock((String) s.get('templateType'))) {
          // A block has no stylesheet or page of its own: it merges inside a document.
          continue;
        }
        String css = (String) s.get('css');
        Assert.isFalse(String.isBlank(css), name + ' has CSS');
        Assert.isFalse(css.containsIgnoreCase('</style'), name);
        ODMergeService.MergeResult withOwn = ODMergeService.mergeDraft(
          (String) s.get('bodyHtml'),
          css,
          (String) s.get('rootObject'),
          recordByObject.get((String) s.get('rootObject'))
        );
        ODMergeService.MergeResult withOther = ODMergeService.mergeDraft(
          (String) s.get('bodyHtml'),
          otherCss,
          (String) s.get('rootObject'),
          recordByObject.get((String) s.get('rootObject'))
        );
        Assert.areEqual(withOwn.pageHead, withOther.pageHead, name);
        String start = withOwn.pageHead + css + '</style></head><body>';
        Assert.isTrue(withOwn.html.startsWith(start), name);
        Assert.isTrue(withOwn.html.endsWith(tail), name);
        String body = withOwn.html.substring(
          start.length(),
          withOwn.html.length() - tail.length()
        );
        Assert.areEqual(
          withOwn.pageHead + otherInDoc + '</style></head><body>' + body + tail,
          withOther.html,
          name
        );
      }
    }
  }

  @IsTest
  static void listHelpersRunOnQueriedChildRecords() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Helpers Co', AccountNumber = 'A-9');
      insert a;
      insert new List<Contact>{
        new Contact(LastName = 'Ames', Department = 'Sales', AccountId = a.Id),
        new Contact(
          LastName = 'Cole',
          Department = 'Support',
          AccountId = a.Id
        ),
        new Contact(LastName = 'Bell', Department = 'Sales', AccountId = a.Id),
        new Contact(LastName = 'Dunn', AccountId = a.Id)
      };
      ODMergeService.MergeResult r = ODMergeService.mergeDraft(
        '<p>{{#each (sortBy (where Contacts "Department" "Sales") "LastName" "desc")}}{{LastName}},{{/each}}</p>' +
          '<p>{{#each (groupBy (sortBy (sortBy Contacts "LastName") "Department") "Department")}}{{default Key "None"}}={{Count}}:{{#each Rows}}{{LastName}}{{/each}};{{/each}}</p>' +
          '<p>{{count (limit (where Contacts "Department" "ne" "Sales") 1)}}</p>' +
          '<p>{{concat "https://example.com/a/" AccountNumber "?n=" (count Contacts)}}</p>',
        null,
        'Account',
        a.Id
      );
      Assert.isTrue(r.html.contains('<p>Bell,Ames,</p>'), r.html);
      Assert.isTrue(
        r.html.contains('<p>Sales=2:AmesBell;Support=1:Cole;None=1:Dunn;</p>'),
        r.html
      );
      Assert.isTrue(r.html.contains('<p>1</p>'), r.html);
      Assert.isTrue(
        r.html.contains('<p>https://example.com/a/A-9?n=4</p>'),
        r.html
      );
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
    }
  }

  @IsTest
  static void queriedPicklistsPrintLabelsAndCheckboxesWords() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.template(
        'Picklist labels',
        'Account',
        '{{Name}}'
      );
      t.Preferred_Renderer__c = 'In_Browser';
      update t;
      String label;
      for (
        Schema.PicklistEntry pe : Document_Template__c.Preferred_Renderer__c.getDescribe()
          .getPicklistValues()
      ) {
        if (pe.getValue() == 'In_Browser') {
          label = pe.getLabel();
        }
      }
      ODMergeService.MergeResult r = ODMergeService.mergeDraft(
        '<p>{{Preferred_Renderer__c}}|{{value Preferred_Renderer__c}}|' +
          '{{#if (eq Preferred_Renderer__c "In_Browser")}}api{{/if}}|{{yesno Active__c "on" "off"}}|' +
          '{{yesno Locked__c "on" "off"}}|{{daysBetween CreatedDate $Today}}</p>',
        null,
        'Document_Template__c',
        t.Id
      );
      Assert.isTrue(
        r.html.contains(
          '<p>' +
            ODMergeEngine.escapeHtml(label) +
            '|In_Browser|api|on|off|0</p>'
        ),
        r.html
      );
      Assert.isTrue(r.warnings.isEmpty(), String.valueOf(r.warnings));
    }
  }

  @IsTest
  static void rejectsWrongObjectMissingRecordAndBadTemplates() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'X');
      insert a;
      assertFails(null, 'Account', null, 'Choose a record');
      assertFails('{{Name}}', 'Contact', a.Id, 'is for Contact records');
      assertFails('{{#if Name}}', 'Account', a.Id, 'template has errors');
      assertFails('{{Name}}', '', a.Id, 'no root object');
      Id missing = a.Id;
      delete a;
      assertFails('{{Name}}', 'Account', missing, 'Record not found');
      try {
        ODMergeService.loadVersion(
          ODTestFactory.fakeId(Document_Template_Version__c.SObjectType)
        );
        Assert.fail('expected ODException');
      } catch (ODException e) {
        Assert.isTrue(e.getMessage().contains('not found'));
      }
    }
  }

  private static void assertFails(
    String body,
    String root,
    Id recordId,
    String fragment
  ) {
    try {
      ODMergeService.mergeDraft(
        body == null ? '{{Name}}' : body,
        null,
        root,
        recordId
      );
      Assert.fail('expected failure: ' + fragment);
    } catch (ODException e) {
      Assert.isTrue(e.getMessage().contains(fragment), e.getMessage());
    }
  }

  @IsTest
  static void badFileNamePatternFallsBackWithWarning() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Pattern Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'P',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(
        Id = t.Id,
        File_Name_Pattern__c = '{{#if Name}}'
      );
      t = [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id];
      ODMergeService.MergeResult r = ODMergeService.mergeVersion(
        t.Active_Version__c,
        a.Id
      );
      Assert.areEqual('Pattern Co.pdf', r.fileName);
      Assert.isTrue(
        String.join(r.warnings, ' ').contains('file name pattern has errors')
      );
    }
  }

  @IsTest
  static void fileNamePatternChangedAfterPublishIsQueried() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Renamed Co', AccountNumber = 'AC-42');
      insert a;
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Pattern after publish',
        'Account',
        '<p>{{Name}}</p>'
      );
      Id versionId = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :t.Id
      ]
      .Id;
      ODTemplateController.publish(versionId);
      Assert.isFalse(
        [
            SELECT Query_Tree__c
            FROM Document_Template_Version__c
            WHERE Id = :versionId
          ]
          .Query_Tree__c.containsIgnoreCase('AccountNumber'),
        'the stored plan was built from the default {{Name}} pattern'
      );
      ODTemplateController.saveSettings(
        t.Id,
        new Map<String, Object>{
          'File_Name_Pattern__c' => 'Account {{AccountNumber}}'
        }
      );

      // Button path: the Generate card's prepare step.
      ODMergeService.MergeResult m = (ODMergeService.MergeResult) ODGenerateController.prepare(
          t.Id,
          a.Id
        )
        .get('merge');
      Assert.areEqual('Account AC-42.pdf', m.fileName);

      // Automation path: ODGenerationService (Flow, Apex, REST, batch).
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.Request r = new ODGenerationService.Request();
      r.templateId = t.Id;
      r.recordId = a.Id;
      ODGenerationService.Result res = ODGenerationService.generate(r);
      Assert.isTrue(res.success, res.message);
      Assert.areEqual(
        'Account AC-42.pdf',
        [
          SELECT PathOnClient
          FROM ContentVersion
          WHERE Id = :res.contentVersionId
        ]
        .PathOnClient
      );
    }
  }

  @IsTest
  static void fileNameCacheKeyChangesWithThePattern() {
    System.runAs(ODTestFactory.adminUser()) {
      String key = '001000000000001AAA1700000000000';
      String a = ODMergeService.fileNameCacheKey(key, 'Quote {{Name}}');
      String b = ODMergeService.fileNameCacheKey(key, 'Invoice {{Name}}');
      Assert.areNotEqual(a, b, 'different patterns, same version');
      Assert.areEqual(
        a,
        ODMergeService.fileNameCacheKey(key, 'Quote {{Name}}'),
        'stable for the same pattern'
      );
      Assert.areNotEqual(
        a,
        ODMergeService.fileNameCacheKey(key + '1', 'Quote {{Name}}'),
        'different versions, same pattern'
      );
      Assert.isTrue(a.startsWith('fn'), a);
      // Platform Cache keys are at most 50 alphanumeric characters.
      String orgKey = ODTemplateCompiler.orgCacheKey(a);
      Assert.isTrue(orgKey.length() <= 50, orgKey);
      Assert.isTrue(orgKey.isAlphanumeric(), orgKey);
      Assert.isNull(ODMergeService.fileNameCacheKey(null, 'Quote {{Name}}'));

      // Same version, pattern changed in the same transaction: the new pattern is used.
      Account acc = new Account(Name = 'Cache Co', AccountNumber = 'N-7');
      insert acc;
      Document_Template__c t = ODTestFactory.template(
        'Cache key',
        'Account',
        '{{Name}}'
      );
      t = [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id];
      Assert.areEqual(
        'Cache Co.pdf',
        ODMergeService.mergeVersion(t.Active_Version__c, acc.Id).fileName
      );
      update new Document_Template__c(
        Id = t.Id,
        File_Name_Pattern__c = 'No {{AccountNumber}}'
      );
      Assert.areEqual(
        'No N-7.pdf',
        ODMergeService.mergeVersion(t.Active_Version__c, acc.Id).fileName
      );
    }
  }

  @IsTest
  static void storedPlanCoversUnchangedFileNamePatterns() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan stored = ODQueryPlanner.plan(
        'Contact',
        ODTemplateCompiler.compile(
            '{{Name}} {{Account.Name}} {{No_Such_Field__c}} {{#each Cases}}{{CaseNumber}}{{/each}}'
          )
          .collectFieldPaths()
      );
      Map<String, Boolean> expected = new Map<String, Boolean>{
        '{{Name}}' => true,
        '{{name}} {{ACCOUNT.NAME}}' => true,
        '{{Account}}' => true, // resolves to Account.Name
        '{{No_Such_Field__c}}' => true, // already reported at publish
        '{{#each Cases}}{{CaseNumber}}{{/each}}' => true,
        '{{Title}}' => false,
        '{{Account.Phone}}' => false,
        '{{Owner}}' => false,
        '{{Other_Missing__c}}' => false,
        '{{#each Cases}}{{Subject}}{{/each}}' => false,
        '{{#each Opportunities}}{{Name}}{{/each}}' => false
      };
      for (String pattern : expected.keySet()) {
        Assert.areEqual(
          expected.get(pattern),
          ODMergeService.planCovers(
            stored,
            'Contact',
            ODTemplateCompiler.compile(pattern)
          ),
          pattern
        );
      }
    }
  }

  @IsTest
  static void storedPlanIsUsedAndStalePlanIsReplanned() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Plan Co', Phone = '123');
      insert a;
      // A draft, so the stored plan can be swapped: a published version's plan is read-only.
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Plan',
        'Account',
        '{{Name}} {{Phone}}'
      );
      t.Active_Version__c = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :t.Id
      ]
      .Id;
      ODQueryPlanner.Plan good = ODQueryPlanner.plan(
        'Account',
        ODTemplateCompiler.compile('{{Name}} {{Phone}}').collectFieldPaths()
      );
      update new Document_Template_Version__c(
        Id = t.Active_Version__c,
        Query_Tree__c = JSON.serialize(good)
      );
      Assert.isTrue(
        ODMergeService.mergeVersion(t.Active_Version__c, a.Id)
          .html.contains('Plan Co 123')
      );

      ODQueryPlanner.Plan stale = good;
      stale.fields.add('No_Such_Field__c');
      update new Document_Template_Version__c(
        Id = t.Active_Version__c,
        Query_Tree__c = JSON.serialize(stale)
      );
      ODTemplateCompiler.clearStaticCache();
      Assert.isTrue(
        ODMergeService.mergeVersion(t.Active_Version__c, a.Id)
          .html.contains('Plan Co 123'),
        'replanned'
      );

      update new Document_Template_Version__c(
        Id = t.Active_Version__c,
        Query_Tree__c = 'not json'
      );
      Assert.isTrue(
        ODMergeService.mergeVersion(t.Active_Version__c, a.Id)
          .html.contains('Plan Co 123')
      );
    }
  }

  @IsTest
  static void draftPlanCoversOnlyTheSameObjectAndPaths() {
    System.runAs(ODTestFactory.adminUser()) {
      String source = '{{Name}} {{Account.Name}} {{#each Cases}}{{CaseNumber}}{{/each}}';
      Map<String, Boolean> expected = new Map<String, Boolean>{
        source => true,
        '{{name}} {{ACCOUNT.NAME}}' => true,
        '{{#each Cases}}{{CaseNumber}}{{/each}}' => true,
        '{{Title}}' => false,
        '{{Account}}' => false, // the planner rewrites it, so plan again
        '{{#each Cases}}{{Subject}}{{/each}}' => false,
        '{{#each Opportunities}}{{Name}}{{/each}}' => false
      };
      for (String draft : expected.keySet()) {
        Assert.areEqual(
          expected.get(draft),
          ODMergeService.draftPlanCovers(
            draftPlan('Contact', source),
            'Contact',
            paths(draft)
          ),
          draft
        );
      }
      // A plan that reported a field or loop is planned again: it may exist, or be readable, by now.
      for (
        String reported : new List<String>{
          '{{Name}} {{No_Such_Field__c}}',
          '{{Name}} {{#each Nope}}{{X}}{{/each}}',
          '{{Name}} {{#each Cases}}{{Contacts}}{{/each}}'
        }
      ) {
        ODQueryPlanner.Plan p = draftPlan('Contact', reported);
        Assert.isFalse(p.pathWarnings.isEmpty(), reported);
        Assert.isFalse(
          ODMergeService.draftPlanCovers(p, 'Contact', paths(reported)),
          reported
        );
        Assert.isFalse(
          ODMergeService.draftPlanCovers(
            draftPlan('Contact', reported),
            'Contact',
            paths('{{Name}}')
          ),
          reported + ', path removed'
        );
      }
      Map<String, Set<String>> nameOnly = paths('{{Name}}');
      Assert.isFalse(
        ODMergeService.draftPlanCovers(
          draftPlan('Account', '{{Name}}'),
          'Contact',
          nameOnly
        ),
        'plan for another object'
      );
      ODQueryPlanner.Plan forged = draftPlan('Contact', '{{Name}}');
      forged.fields.add('Name FROM Contact');
      Assert.isFalse(
        ODMergeService.draftPlanCovers(forged, 'Contact', nameOnly),
        'names must be plain API names'
      );

      // Two loop levels are reused; names in a child plan must be plain; a third level, null
      // lists and null entries plan again.
      String nested = '{{Name}} {{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}';
      Assert.isTrue(
        ODMergeService.draftPlanCovers(
          draftPlan('Account', nested),
          'Account',
          paths(nested)
        ),
        'two loop levels'
      );
      for (
        String bad : new List<String>{
          'relationshipName',
          'objectName',
          'parentField',
          'childFields',
          'nullFields',
          'nullChildren',
          'nullChild',
          'eleventhLevel',
          'nullWarning',
          'nullPlanChildren'
        }
      ) {
        ODQueryPlanner.Plan p = draftPlan('Account', nested);
        ODQueryPlanner.ChildPlan contacts = p.children[0];
        ODQueryPlanner.ChildPlan cases = contacts.children[0];
        if (bad == 'relationshipName') {
          contacts.relationshipName = 'Contacts WHERE Id != null';
        } else if (bad == 'objectName') {
          cases.objectName = 'Case WHERE Id != null';
        } else if (bad == 'parentField') {
          cases.parentField = 'ContactId) OR (Id';
        } else if (bad == 'childFields') {
          cases.fields.add('(SELECT Id FROM CaseComments)');
        } else if (bad == 'nullFields') {
          contacts.fields = null;
        } else if (bad == 'nullChildren') {
          cases.children = null;
        } else if (bad == 'nullChild') {
          contacts.children.add(null);
        } else if (bad == 'eleventhLevel') {
          // Levels 3 to 11 under Cases: one more than ODQueryPlanner.MAX_LOOP_DEPTH.
          ODQueryPlanner.ChildPlan parent = cases;
          for (Integer lv = 3; lv <= 11; lv++) {
            ODQueryPlanner.ChildPlan deeper = new ODQueryPlanner.ChildPlan();
            deeper.relationshipName = 'Cases';
            deeper.key = 'cases';
            deeper.objectName = 'Case';
            deeper.parentField = 'ParentId';
            deeper.fields.add('Id');
            parent.children.add(deeper);
            parent = deeper;
          }
        } else if (bad == 'nullWarning') {
          p.pathWarnings.add(null);
        } else {
          p.children = null;
        }
        Assert.isFalse(
          ODMergeService.draftPlanCovers(p, 'Account', paths(nested)),
          bad
        );
      }
    }
  }

  @IsTest
  static void draftPreviewReusesItsPlanWhileItCoversTheDraft() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Reuse Co', Phone = '555');
      insert a;
      ODMergeService.MergeResult first = ODMergeService.mergeDraft(
        '{{Name}}',
        null,
        'Account',
        a.Id,
        null
      );
      ODQueryPlanner.Plan returned = readPlan(first.plan);
      Assert.areEqual('Account', returned.objectName);
      // Mark the plan with a field the draft doesn't use, so a result that has it used the plan.
      returned.fields.add('Website');
      String marked = JSON.serialize(returned);

      ODMergeService.MergeResult reused = ODMergeService.mergeDraft(
        '<p>{{Name}}</p>',
        null,
        'Account',
        a.Id,
        marked
      );
      Assert.isTrue(reused.html.contains('<p>Reuse Co</p>'));
      Assert.isTrue(readPlan(reused.plan).fields.contains('Website'), 'reused');

      ODMergeService.MergeResult replanned = ODMergeService.mergeDraft(
        '{{Name}} {{Phone}}',
        null,
        'Account',
        a.Id,
        marked
      );
      Assert.isTrue(replanned.html.contains('Reuse Co 555'));
      Assert.isFalse(
        readPlan(replanned.plan).fields.contains('Website'),
        'a plan that no longer covers the draft is planned again'
      );

      // A plan that reported a path is planned again, so the warning is current. (A field added,
      // or made readable, after the first preview then merges.)
      ODMergeService.MergeResult warned = ODMergeService.mergeDraft(
        '{{Name}} {{Nope__c}}',
        null,
        'Account',
        a.Id,
        null
      );
      ODQueryPlanner.Plan warnedPlan = readPlan(warned.plan);
      Assert.areEqual(1, warnedPlan.pathWarnings.size());
      warnedPlan.pathWarnings[0].message = 'Old warning';
      warnedPlan.warnings[0] = 'Old warning';
      ODMergeService.MergeResult again = ODMergeService.mergeDraft(
        '{{Name}} {{Nope__c}}',
        null,
        'Account',
        a.Id,
        JSON.serialize(warnedPlan)
      );
      Assert.isFalse(again.warnings.contains('Old warning'), 'planned again');
      Assert.isFalse(again.warnings.isEmpty(), String.valueOf(again.warnings));

      // A plan that passes the name check but no longer queries is planned again.
      ODQueryPlanner.Plan stale = readPlan(first.plan);
      stale.fields.add('No_Longer_There__c');
      ODMergeService.MergeResult restored = ODMergeService.mergeDraft(
        '{{Name}} {{No_Longer_There__c}}',
        null,
        'Account',
        a.Id,
        JSON.serialize(stale)
      );
      Assert.isTrue(restored.html.contains('Reuse Co'));
      Assert.isFalse(restored.warnings.isEmpty(), 'the planner reports it');
      Assert.isFalse(
        readPlan(restored.plan).fields.contains('No_Longer_There__c'),
        'stale plan replaced'
      );

      ODMergeService.MergeResult otherObject = ODMergeService.mergeDraft(
        '{{Name}}',
        null,
        'Account',
        a.Id,
        JSON.serialize(draftPlan('Contact', '{{Name}}'))
      );
      Assert.isTrue(otherObject.html.contains('Reuse Co'));
      Assert.areEqual(
        'Account',
        readPlan(otherObject.plan).objectName,
        'a plan for another object is replaced'
      );

      Assert.isTrue(
        ODMergeService.mergeDraft('{{Name}}', null, 'Account', a.Id, 'not json')
          .html.contains('Reuse Co')
      );
      Assert.isTrue(
        ODMergeService.mergeDraft(
            '{{Name}}',
            null,
            'Account',
            a.Id,
            '{"objectName":"Account","fields":["Id","Name"],"children":null,"pathWarnings":[null]}'
          )
          .html.contains('Reuse Co'),
        'a malformed plan is planned again'
      );
    }
  }

  private static ODQueryPlanner.Plan draftPlan(String rootObject, String body) {
    return ODQueryPlanner.plan(rootObject, paths(body));
  }

  private static Map<String, Set<String>> paths(String body) {
    return ODTemplateCompiler.compile(body).collectFieldPaths();
  }

  private static ODQueryPlanner.Plan readPlan(String planJson) {
    return (ODQueryPlanner.Plan) System.JSON.deserialize(
      planJson,
      ODQueryPlanner.Plan.class
    );
  }

  @IsTest
  static void bulkMergeSharesOneQuerySet() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(50);
      Document_Template__c t = ODTestFactory.template(
        'Bulk',
        'Account',
        '<b>{{Name}}</b>'
      );
      t = [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id];
      List<Id> ids = new List<Id>();
      for (Account a : accs) {
        ids.add(a.Id);
      }
      Integer q0 = Limits.getQueries();
      Map<Id, ODMergeService.MergeResult> rs = ODMergeService.mergeMany(
        ODMergeService.loadVersion(t.Active_Version__c),
        ids
      );
      Assert.areEqual(50, rs.size());
      Assert.isTrue(
        Limits.getQueries() - q0 <= 3,
        'queries used: ' + (Limits.getQueries() - q0)
      );
      Assert.isTrue(rs.get(accs[7].Id).html.contains('<b>Bulk 7</b>'));
    }
  }

  @IsTest
  static void cssAndFileNamesAreMadeSafe() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Css Co');
      insert a;
      ODMergeService.MergeResult r = ODMergeService.mergeDraft(
        '<p>x</p>',
        'p{}</style><script>bad()</script>',
        'Account',
        a.Id
      );
      Assert.isFalse(r.html.contains('</style><script>'), r.html);
      Assert.areEqual('a-b-c-d.pdf', ODMergeService.safeFileName('a/b\\c:d'));
      Assert.areEqual('Document.pdf', ODMergeService.safeFileName('  '));
      Assert.areEqual('Document.pdf', ODMergeService.safeFileName(null));
      Assert.areEqual('Quote.pdf', ODMergeService.safeFileName('Quote.PDF'));
      Assert.areEqual(
        'Tom & Jerry\'s.pdf',
        ODMergeService.safeFileName('<b>Tom &amp; Jerry&#39;s</b>')
      );
      Assert.areEqual(
        204,
        ODMergeService.safeFileName('x'.repeat(300)).length()
      );
      Assert.areEqual(
        '@page { size: A3 portrait; margin: 20mm; }',
        ODMergeService.pageCss(null, null, null, null).replace('A4', 'A3')
      );
    }
  }

  @IsTest
  static void fileNamesFollowTheOutputFormat() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual('Quote.docx', ODMergeService.safeFileName('Quote.docx'));
      Assert.areEqual(
        'Quote.docx',
        ODMergeService.safeFileName('Quote.pdf', 'DOCX')
      );
      Assert.areEqual(
        'Quote.pdf',
        ODMergeService.safeFileName('Quote.DOCX', 'PDF')
      );
      Assert.areEqual(
        'Document.docx',
        ODMergeService.safeFileName(null, 'docx')
      );
      Assert.areEqual('DOCX', ODMergeService.formatOf('a.DocX '));
      Assert.areEqual('PDF', ODMergeService.formatOf('a.txt'));
      Assert.areEqual('PDF', ODMergeService.formatOf(null));
      Assert.areEqual('PDF', ODMergeService.normaliseFormat('xlsx'));

      Account a = new Account(Name = 'Word Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Word',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(Id = t.Id, Output_Format__c = 'DOCX');
      t = [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id];
      ODMergeService.MergeResult r = ODMergeService.mergeVersion(
        t.Active_Version__c,
        a.Id
      );
      Assert.areEqual('Word Co.docx', r.fileName);
      Assert.areEqual('DOCX', r.outputFormat);
      Assert.areEqual('Word', r.templateName);
    }
  }

  @IsTest
  static void twentyMergesQueryUserAndOrgOnce() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accounts = new List<Account>();
      for (Integer i = 0; i < 20; i++) {
        accounts.add(new Account(Name = 'Globals Co ' + i));
      }
      insert accounts;
      ODMergeService.Source src = new ODMergeService.Source();
      src.rootObject = 'Account';
      src.templateName = 'Globals';
      src.cacheKey = 'globals20';
      src.bodyHtml = '<p>{{Name}} from {{$User.Name}} at {{$Org.Name}}</p>';

      Integer q0 = Limits.getQueries();
      for (Account a : accounts) {
        ODMergeService.MergeResult r = ODMergeService.mergeMany(
            src,
            new List<Id>{ a.Id }
          )
          .get(a.Id);
        Assert.isTrue(r.html.contains(a.Name + ' from ' + UserInfo.getName()));
      }
      Integer queries = Limits.getQueries() - q0;
      Assert.isTrue(
        queries <= 22,
        '20 record queries plus one User and one Organization query, not ' +
        queries
      );
    }
  }

  @IsTest
  static void documentLanguageAndProperties() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        'en-GB',
        ODMergeService.documentLanguage(ODLocale.resolve('en_GB', null))
      );
      Assert.areEqual(
        'de',
        ODMergeService.documentLanguage(ODLocale.resolve('de', null))
      );
      Assert.areEqual(
        'fr',
        ODMergeService.documentLanguage(ODLocale.resolve('de_CH', 'fr')),
        'a language other than the locale\'s has no region'
      );
      String userLanguage = ODMergeService.documentLanguage(null);
      Assert.isTrue(
        Pattern.matches('[a-z]{2,3}(-[A-Z]{2})?', userLanguage),
        userLanguage
      );

      ODMergeService.MergeResult m = new ODMergeService.MergeResult();
      m.fileName = ' Quote Q-1.PDF ';
      m.templateName = 'Quote';
      m.author = 'Zo\u00eb Example';
      m.language = 'de-CH';
      Assert.areEqual(
        new Map<String, String>{
          'title' => 'Quote Q-1',
          'author' => 'Zo\u00eb Example',
          'subject' => 'Quote',
          'lang' => 'de-CH'
        },
        ODMergeService.documentProperties(m)
      );
      ODMergeService.MergeResult bare = new ODMergeService.MergeResult();
      Assert.areEqual(
        new Map<String, String>{
          'author' => UserInfo.getName(),
          'lang' => userLanguage
        },
        ODMergeService.documentProperties(bare),
        'blank values are left out; author and lang fall back to the running user'
      );
      Assert.isTrue(ODMergeService.documentProperties(null).isEmpty());
    }
  }

  @IsTest
  static void mergeSharedUsesOneQuerySetForPartsAndTexts() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Shared Co', 3);
      ODMergeService.Source one = new ODMergeService.Source();
      one.rootObject = 'Account';
      one.templateName = 'One';
      one.bodyHtml = '<h1>{{Name}}</h1>';
      ODMergeService.Source two = new ODMergeService.Source();
      two.rootObject = 'account';
      two.templateName = 'Two';
      two.bodyHtml = '{{#each Contacts}}<p>{{LastName}}</p>{{/each}}{{BillingCity}}';
      two.fileNamePattern = 'Two {{Name}}';
      two.outputFormat = 'DOCX';

      Integer q0 = Limits.getQueries();
      ODMergeService.Shared s = ODMergeService.mergeShared(
        new List<ODMergeService.Source>{ one, two },
        new List<Id>{ a.Id, null },
        new Map<String, String>{
          'subject' => 'Hi {{Name}} & co',
          'bad' => '{{#if}}',
          'plain' => 'No tags'
        },
        new Map<String, String>{
          'body' => '<p>{{Name}} in {{BillingCity}}</p>'
        }
      );
      Integer queries = Limits.getQueries() - q0;
      Assert.areEqual(
        1,
        queries,
        'one root query with the Contacts subquery for both parts and texts'
      );
      List<ODMergeService.MergeResult> parts = s.parts.get(a.Id);
      Assert.areEqual(2, parts.size());
      Assert.isTrue(parts[0].html.contains('<h1>Shared Co</h1>'));
      Assert.isTrue(
        parts[1].html.contains('<p>Contact 2</p>') &&
        parts[1].html.contains('London')
      );
      Assert.areEqual('Shared Co.pdf', parts[0].fileName);
      Assert.areEqual('Two Shared Co.docx', parts[1].fileName);
      // Document properties for the renderers: the running user and their language.
      Assert.areEqual(UserInfo.getName(), parts[1].author);
      Assert.areEqual(ODMergeService.documentLanguage(null), parts[1].language);
      Assert.isNotNull(parts[1].language);
      Map<String, String> texts = s.texts.get(a.Id);
      Assert.areEqual(
        'Hi Shared Co & co',
        texts.get('subject'),
        'plain texts are not escaped'
      );
      Assert.areEqual(
        '{{#if}}',
        texts.get('bad'),
        'invalid snippets come back unmerged'
      );
      Assert.areEqual('No tags', texts.get('plain'));
      Assert.areEqual('<p>Shared Co in London</p>', texts.get('body'));

      ODMergeService.Source contactSrc = new ODMergeService.Source();
      contactSrc.rootObject = 'Contact';
      contactSrc.templateName = 'Wrong';
      contactSrc.bodyHtml = 'x';
      try {
        ODMergeService.mergeShared(
          new List<ODMergeService.Source>{ one, contactSrc },
          new List<Id>{ a.Id },
          null,
          null
        );
        Assert.fail('mixed root objects must fail');
      } catch (ODException e) {
        Assert.isTrue(e.getMessage().contains('Wrong'), e.getMessage());
      }
      ODMergeService.Source broken = new ODMergeService.Source();
      broken.rootObject = 'Account';
      broken.templateName = 'Broken';
      broken.bodyHtml = '{{#each}}';
      try {
        ODMergeService.mergeShared(
          new List<ODMergeService.Source>{ one, broken },
          new List<Id>{ a.Id },
          null,
          null
        );
        Assert.fail('template errors must fail');
      } catch (ODException e) {
        Assert.isTrue(
          e.getMessage().startsWith('Template "Broken"'),
          e.getMessage()
        );
      }
      try {
        ODMergeService.mergeShared(
          new List<ODMergeService.Source>(),
          new List<Id>(),
          null,
          null
        );
        Assert.fail('nothing to merge');
      } catch (ODException e) {
        Assert.isTrue(e.getMessage().contains('Nothing'));
      }
    }
  }

  @IsTest
  static void loadVersionsSkipsMissingVersions() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.template(
        'Loader',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(
        Id = t.Id,
        Email_Subject__c = 'Subject {{Name}}',
        Email_Body__c = 'Body'
      );
      t = [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id];
      Id missing = ODTestFactory.fakeId(
        Document_Template_Version__c.SObjectType
      );
      Map<Id, ODMergeService.Source> srcs = ODMergeService.loadVersions(
        new Set<Id>{ t.Active_Version__c, missing }
      );
      Assert.areEqual(1, srcs.size());
      ODMergeService.Source src = srcs.get(t.Active_Version__c);
      Assert.areEqual('Subject {{Name}}', src.emailSubject);
      Assert.areEqual('Body', src.emailBody);
      Assert.areEqual('PDF', src.outputFormat);
      Assert.areEqual(0, ODMergeService.loadVersions(null).size());
    }
  }
}
