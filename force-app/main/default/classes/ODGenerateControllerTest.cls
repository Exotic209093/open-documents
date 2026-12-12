@IsTest
private class ODGenerateControllerTest {
  @IsTest
  static void browserFlowPrepareCompleteAndHistory() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Browser Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Browser',
        'Account',
        '<h1>{{Name}}</h1>'
      );
      ODTestFactory.template('Other object', 'Contact', '{{Name}}');
      ODTestFactory.draftTemplate('Unpublished', 'Account', '{{Name}}');

      List<ODGenerateController.TemplateOption> opts = ODGenerateController.getTemplates(
        a.Id
      );
      Assert.areEqual(1, opts.size());
      Assert.areEqual('Browser', opts[0].name);
      Assert.areEqual('A4', opts[0].pageSize);
      Assert.areEqual(0, ODGenerateController.getTemplates(null).size());

      Map<String, Object> prep = ODGenerateController.prepare(t.Id, a.Id);
      Id genId = (Id) prep.get('generationId');
      ODMergeService.MergeResult m = (ODMergeService.MergeResult) prep.get(
        'merge'
      );
      Assert.isTrue(m.html.contains('<h1>Browser Co</h1>'));
      Document_Generation__c g = [
        SELECT Status__c, Renderer__c
        FROM Document_Generation__c
        WHERE Id = :genId
      ];
      Assert.areEqual('Running', g.Status__c);
      Assert.areEqual('In_Browser', g.Renderer__c);

      ODGenerateController.CompleteResult done = ODGenerateController.complete(
        genId,
        m.fileName,
        EncodingUtil.base64Encode(Blob.valueOf('%PDF-1.7 browser')),
        120,
        2
      );
      Assert.isNotNull(done.contentDocumentId);
      g = [
        SELECT
          Status__c,
          Render_ms__c,
          Page_Count__c,
          Output_File_Id__c,
          Duration_ms__c
        FROM Document_Generation__c
        WHERE Id = :genId
      ];
      Assert.areEqual('Succeeded', g.Status__c);
      Assert.areEqual(120, g.Render_ms__c);
      Assert.areEqual(2, g.Page_Count__c);
      Assert.areEqual(done.contentDocumentId, g.Output_File_Id__c);
      Assert.isTrue(g.Duration_ms__c >= 120);
      Assert.areEqual(
        a.Id,
        [
          SELECT FirstPublishLocationId
          FROM ContentVersion
          WHERE Id = :done.contentVersionId
        ]
        .FirstPublishLocationId
      );

      List<ODGenerateController.GenerationRow> rows = ODGenerateController.getHistory(
        a.Id,
        10
      );
      Assert.areEqual(1, rows.size());
      Assert.areEqual('Browser', rows[0].templateName);
      Assert.areEqual('In_Browser', rows[0].renderer);
      Assert.areEqual(done.contentDocumentId, rows[0].contentDocumentId);
      Assert.areEqual(UserInfo.getName(), rows[0].createdByName);
      Assert.areEqual(1, ODGenerateController.getHistory(a.Id, null).size());
    }
  }

  @IsTest
  static void uploadedLargeFilesAreLinked() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Upload Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Upload',
        'Account',
        '{{Name}}'
      );
      Id genId = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      ContentVersion cv = new ContentVersion(
        Title = 'big',
        PathOnClient = 'big.pdf',
        VersionData = Blob.valueOf('%PDF big')
      );
      insert cv;
      ODGenerateController.CompleteResult done = ODGenerateController.completeUploaded(
        genId,
        cv.Id,
        900,
        40
      );
      Id docId = [
        SELECT ContentDocumentId
        FROM ContentVersion
        WHERE Id = :cv.Id
      ]
      .ContentDocumentId;
      Assert.areEqual(docId, done.contentDocumentId);
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM ContentDocumentLink
          WHERE ContentDocumentId = :docId AND LinkedEntityId = :a.Id
        ]
      );
      // Calling again doesn't duplicate the link.
      ODGenerateController.completeUploaded(genId, cv.Id, 900, 40);
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM ContentDocumentLink
          WHERE ContentDocumentId = :docId AND LinkedEntityId = :a.Id
        ]
      );
      expectAuraError('not found', 'uploaded');
    }
  }

  @IsTest
  static void failAndErrors() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Fail Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Fail',
        'Account',
        '{{Name}}'
      );
      Id genId = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      ODGenerateController.fail(genId, 'Engine crashed');
      Document_Generation__c g = [
        SELECT Status__c, Error__c
        FROM Document_Generation__c
        WHERE Id = :genId
      ];
      Assert.areEqual('Failed', g.Status__c);
      Assert.areEqual('Engine crashed', g.Error__c);
      ODGenerateController.fail(genId, null);
      Assert.areEqual(
        'Unknown error',
        [SELECT Error__c FROM Document_Generation__c WHERE Id = :genId].Error__c
      );
      ODGenerateController.fail(genId, 'Cancelled: dialog closed');
      Assert.areEqual(
        'Cancelled',
        [SELECT Status__c FROM Document_Generation__c WHERE Id = :genId]
        .Status__c
      );
      Assert.areEqual(
        0,
        ODGenerateController.getMetrics().total,
        'cancelled generations are not counted'
      );

      expectAuraError('empty', 'emptyPdf');
      expectAuraError('Generation not found', 'badGeneration');
      expectAuraError('Template not found', 'badTemplate');
      expectAuraError('no published version', 'unpublished');
      ODGenerateController.maxInlinePdfBytes = 4;
      try {
        ODGenerateController.complete(
          genId,
          'x',
          EncodingUtil.base64Encode(Blob.valueOf('12345')),
          1,
          1
        );
        Assert.fail('expected size error');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('larger than 3 MB'),
          e.getMessage()
        );
      }
    }
  }

  private static void expectAuraError(String fragment, String scenario) {
    try {
      if (scenario == 'uploaded') {
        Account a = [SELECT Id FROM Account LIMIT 1];
        Document_Template__c t = [SELECT Id FROM Document_Template__c LIMIT 1];
        Id genId = (Id) ODGenerateController.prepare(t.Id, a.Id)
          .get('generationId');
        ODGenerateController.completeUploaded(
          genId,
          ODTestFactory.fakeId(ContentVersion.SObjectType),
          1,
          1
        );
      } else if (scenario == 'emptyPdf') {
        Document_Generation__c g = [
          SELECT Id
          FROM Document_Generation__c
          LIMIT 1
        ];
        ODGenerateController.complete(g.Id, 'x', '', 1, 1);
      } else if (scenario == 'badGeneration') {
        ODGenerateController.fail(
          ODTestFactory.fakeId(Document_Generation__c.SObjectType),
          'x'
        );
      } else if (scenario == 'badTemplate') {
        ODGenerateController.prepare(
          ODTestFactory.fakeId(Document_Template__c.SObjectType),
          [SELECT Id FROM Account LIMIT 1].Id
        );
      } else {
        Document_Template__c t = ODTestFactory.draftTemplate(
          'Never published',
          'Account',
          '{{Name}}'
        );
        ODGenerateController.prepare(t.Id, [SELECT Id FROM Account LIMIT 1].Id);
      }
      Assert.fail('expected AuraHandledException for ' + scenario);
    } catch (AuraHandledException e) {
      Assert.isTrue(
        e.getMessage().contains(fragment),
        scenario + ': ' + e.getMessage()
      );
    }
  }

  @IsTest
  static void generateNativeSavesTheFile() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Server Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Server',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerateController.CompleteResult r = ODGenerateController.generateNative(
        t.Id,
        a.Id
      );
      Assert.isNotNull(r.contentDocumentId);
      Assert.areEqual(
        'Native',
        [
          SELECT Renderer__c
          FROM Document_Generation__c
          WHERE Id = :r.generationId
        ]
        .Renderer__c
      );
      try {
        ODGenerateController.generateNative(t.Id, null);
        Assert.fail('expected error');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Provide the Id'),
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void metricsForTheLastThirtyDays() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.template(
        'Metrics',
        'Account',
        '{{Name}}'
      );
      t = [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id];
      List<Document_Generation__c> gs = new List<Document_Generation__c>();
      for (Integer i = 1; i <= 20; i++) {
        gs.add(
          new Document_Generation__c(
            Template_Version__c = t.Active_Version__c,
            Renderer__c = Math.mod(i, 2) == 0 ? 'Native' : 'In_Browser',
            Status__c = 'Succeeded',
            Duration_ms__c = i * 100
          )
        );
      }
      gs.add(
        new Document_Generation__c(
          Renderer__c = 'Hosted',
          Status__c = 'Failed',
          Error__c = 'x'
        )
      );
      insert gs;
      ODGenerateController.Metrics m = ODGenerateController.getMetrics();
      Assert.areEqual(21, m.total);
      Assert.areEqual(3, m.counts.size());
      Assert.areEqual(1050.0, m.averageMs);
      Assert.areEqual(1000, m.p50Ms);
      Assert.areEqual(1900, m.p95Ms);
      Assert.areEqual(5, m.slowest.size());
      Assert.areEqual(2000, m.slowest[0].durationMs);
      Assert.areEqual('Metrics', m.slowest[0].templateName);
      Assert.isFalse(m.sampled);
      Assert.areEqual(UserInfo.getOrganizationName(), m.orgName);
      Assert.areEqual(
        0,
        ODGenerateController.percentile(new List<Decimal>{ 0 }, 95)
      );
    }
  }

  @IsTest
  static void minimalAccessUserCanGenerate() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Phone' },
      null
    );
    Account a = new Account(
      Name = 'User Co',
      Phone = '777',
      Description = 'secret',
      OwnerId = u.Id
    );
    insert a;
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      t = ODTestFactory.template(
        'User doc',
        'Account',
        '{{Name}} {{Phone}} [{{Description}}]'
      );
    }
    System.runAs(u) {
      Assert.areEqual(1, ODGenerateController.getTemplates(a.Id).size());
      ODMergeService.MergeResult m = (ODMergeService.MergeResult) ODGenerateController.prepare(
          t.Id,
          a.Id
        )
        .get('merge');
      Assert.isTrue(m.html.contains('User Co 777 []'), m.html);
      Assert.isTrue(
        String.join(m.warnings, ' ').contains('Account.Description'),
        String.valueOf(m.warnings)
      );
      ODGenerateController.CompleteResult r = ODGenerateController.generateNative(
        t.Id,
        a.Id
      );
      Assert.isNotNull(r.contentDocumentId);
      Assert.areEqual(2, ODGenerateController.getHistory(a.Id, 5).size());
    }
  }

  @IsTest
  static void auraErrorKeepsDmlMessage() {
    System.runAs(ODTestFactory.adminUser()) {
      try {
        insert new Account();
      } catch (DmlException e) {
        AuraHandledException ae = ODGenerateController.auraError(e);
        Assert.isTrue(
          ae.getMessage().contains('Required fields are missing'),
          ae.getMessage()
        );
      }
      AuraHandledException original = new AuraHandledException('x');
      Assert.areEqual(original, ODGenerateController.auraError(original));
    }
  }
}
