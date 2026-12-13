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
  static void storedPlanIsUsedAndStalePlanIsReplanned() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Plan Co', Phone = '123');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Plan',
        'Account',
        '{{Name}} {{Phone}}'
      );
      t = [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id];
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
}
