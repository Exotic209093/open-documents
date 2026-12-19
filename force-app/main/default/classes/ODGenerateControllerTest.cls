@IsTest
private class ODGenerateControllerTest {
  @IsTest
  static void authoringInfoFollowsTemplateCreateAccess() {
    Id accountId = ODTestFactory.fakeId(Account.SObjectType);
    System.runAs(ODTestFactory.adminUser()) {
      ODGenerateController.AuthoringInfo info = ODGenerateController.getAuthoringInfo(
        accountId
      );
      Assert.isTrue(info.canCreateTemplates, 'admins can author templates');
      Assert.areEqual('Account', info.objectApiName);
      Assert.areEqual(
        Account.SObjectType.getDescribe(SObjectDescribeOptions.DEFERRED)
          .getLabel(),
        info.objectLabel
      );
    }
    System.runAs(ODTestFactory.basicUser()) {
      ODGenerateController.AuthoringInfo info = ODGenerateController.getAuthoringInfo(
        accountId
      );
      Assert.isFalse(info.canCreateTemplates, 'users cannot author templates');
      Assert.areEqual('Account', info.objectApiName);
    }
    ODGenerateController.AuthoringInfo none = ODGenerateController.getAuthoringInfo(
      null
    );
    Assert.isNull(none.objectApiName);
  }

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
      Assert.areEqual('Prepared', g.Status__c);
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
      Assert.isTrue(m.fileName.endsWithIgnoreCase('.pdf'), m.fileName);
      Assert.areEqual(m.fileName, rows[0].fileTitle);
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
      Assert.areEqual(
        'big.pdf',
        ODGenerateController.getHistory(a.Id, 5)[0].fileTitle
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
      // A finished generation is read-only, so each case starts a new one.
      genId = (Id) ODGenerateController.prepare(t.Id, a.Id).get('generationId');
      ODGenerateController.fail(genId, null);
      Assert.areEqual(
        'Unknown error',
        [SELECT Error__c FROM Document_Generation__c WHERE Id = :genId].Error__c
      );
      genId = (Id) ODGenerateController.prepare(t.Id, a.Id).get('generationId');
      ODGenerateController.fail(genId, 'Cancelled: dialog closed');
      Assert.areEqual(
        'Cancelled',
        [SELECT Status__c FROM Document_Generation__c WHERE Id = :genId]
        .Status__c
      );
      Assert.areEqual(
        2,
        ODGenerateController.getMetrics().total,
        'the two failures count; cancelled generations are not counted'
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
  static void generateNativeDrawsTheCardWatermark() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Draft Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Draft',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      ODGenerationService.rendererOverride = fake;
      ODGenerateController.CompleteResult drafted = ODGenerateController.generateNative(
        t.Id,
        a.Id,
        ' DRAFT '
      );
      ODGenerateController.CompleteResult plain = ODGenerateController.generateNative(
        t.Id,
        a.Id,
        null
      );
      Assert.isNotNull(drafted.contentDocumentId);
      Assert.isNotNull(plain.contentDocumentId);
      Assert.areEqual(new List<String>{ 'DRAFT', null }, fake.watermarks);
      try {
        ODGenerateController.generateNative(
          t.Id,
          a.Id,
          'x'.repeat(ODGenerationService.MAX_WATERMARK_CHARS + 1)
        );
        Assert.fail('expected error');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('at most 50 characters'),
          e.getMessage()
        );
      }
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
        a.Id,
        null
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
        ODGenerateController.generateNative(t.Id, null, null);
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
      Assert.areEqual(1, m.failedCount);
      Assert.areEqual(10, m.recent.size());
      Assert.areEqual(UserInfo.getOrganizationName(), m.orgName);
      List<Dashboard> dashboards = [
        SELECT Id
        FROM Dashboard
        WHERE DeveloperName = :ODGenerateController.DASHBOARD_NAME
      ];
      Assert.areEqual(
        dashboards.isEmpty() ? null : dashboards[0].Id,
        m.dashboardId,
        'an administrator sees the packaged dashboard when the org has it'
      );
      Assert.areEqual(
        0,
        ODGenerateController.percentile(new List<Decimal>{ 0 }, 95)
      );
    }
  }

  @IsTest
  static void unsavedPreparedGenerationsStayOutOfMetricsAndHistory() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Closed Tab Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Closed tab',
        'Account',
        '{{Name}}'
      );
      // The Generate card prepares as soon as it opens; the tab then closes without a click.
      Id unsaved = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      Document_Pack__c pack = new Document_Pack__c(
        Name = 'Closed tab pack',
        Root_Object__c = 'Account',
        Active__c = true
      );
      insert pack;
      insert new Document_Pack_Item__c(
        Pack__c = pack.Id,
        Template__c = t.Id,
        Order__c = 1
      );
      Id unsavedPack = (Id) ODGenerateController.preparePack(pack.Id, a.Id)
        .get('generationId');
      Assert.areEqual(
        0,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = :ODGenerationService.STATUS_RUNNING
        ],
        'no Running row before Generate'
      );
      Assert.areEqual(
        2,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE
            Id IN :new List<Id>{ unsaved, unsavedPack }
            AND Status__c = :ODGenerationService.STATUS_PREPARED
        ]
      );
      Assert.areEqual(0, ODGenerateController.getHistory(a.Id, 10).size());
      ODGenerateController.Metrics m = ODGenerateController.getMetrics();
      Assert.areEqual(0, m.total);
      Assert.areEqual(0, m.counts.size());

      // Generate marks the row Running, so a generation lost after the click is not hidden.
      ODGenerateController.start(unsaved);
      Assert.areEqual(
        ODGenerationService.STATUS_RUNNING,
        [SELECT Status__c FROM Document_Generation__c WHERE Id = :unsaved]
        .Status__c
      );
      Assert.areEqual(1, ODGenerateController.getHistory(a.Id, 10).size());
      ODGenerateController.complete(
        unsaved,
        'Closed tab.pdf',
        EncodingUtil.base64Encode(Blob.valueOf('%PDF-1.7 saved')),
        10,
        1
      );
      Assert.areEqual(1, ODGenerateController.getHistory(a.Id, 10).size());
      Assert.areEqual(1, ODGenerateController.getMetrics().total);
      // A late start (it is not awaited) leaves a finished row as it is.
      ODGenerateController.start(unsaved);
      Assert.areEqual(
        ODGenerationService.STATUS_SUCCEEDED,
        [SELECT Status__c FROM Document_Generation__c WHERE Id = :unsaved]
        .Status__c
      );
      // complete also finishes a row that start never reached.
      ODGenerateController.complete(
        unsavedPack,
        'Closed tab pack.pdf',
        EncodingUtil.base64Encode(Blob.valueOf('%PDF-1.7 pack')),
        10,
        1
      );
      Assert.areEqual(
        ODGenerationService.STATUS_SUCCEEDED,
        [SELECT Status__c FROM Document_Generation__c WHERE Id = :unsavedPack]
        .Status__c
      );
    }
  }

  @IsTest
  static void metricsRecentGenerationsWithRecordNames() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Acme');
      insert a;
      Contact c = new Contact(FirstName = 'Jane', LastName = 'Doe');
      insert c;
      List<String> recordIds = new List<String>{
        null, // cancelled: left out
        c.Id,
        'not-an-id',
        null
      };
      for (Integer i = 0; i < 10; i++) {
        recordIds.add(a.Id);
      }
      List<Document_Generation__c> gs = new List<Document_Generation__c>();
      for (Integer i = 0; i < recordIds.size(); i++) {
        gs.add(
          new Document_Generation__c(
            Renderer__c = 'Native',
            Status__c = i == 0 ? 'Cancelled' : i == 1 ? 'Failed' : 'Succeeded',
            Record_Id__c = recordIds[i]
          )
        );
      }
      // Failed, but before the 30-day window: not in failedCount or recent.
      gs.add(
        new Document_Generation__c(
          Renderer__c = 'Hosted',
          Status__c = 'Failed',
          Record_Id__c = a.Id
        )
      );
      insert gs;
      Datetime now = Datetime.now();
      for (Integer i = 0; i < recordIds.size(); i++) {
        Test.setCreatedDate(gs[i].Id, now.addMinutes(-i));
      }
      Test.setCreatedDate(gs[gs.size() - 1].Id, now.addDays(-40));
      // Merged but never saved (the page closed before Generate): left out of recent too.
      Document_Generation__c prepared = new Document_Generation__c(
        Renderer__c = 'Native',
        Status__c = ODGenerationService.STATUS_PREPARED,
        Record_Id__c = a.Id
      );
      insert prepared;
      Test.setCreatedDate(prepared.Id, now.addMinutes(1));

      ODGenerateController.Metrics m = ODGenerateController.getMetrics();
      Assert.areEqual(13, m.total);
      Assert.areEqual(1, m.failedCount);
      Assert.areEqual(10, m.recent.size());
      Assert.areEqual(gs[1].Id, m.recent[0].id);
      Assert.areEqual('Failed', m.recent[0].status);
      Assert.areEqual(c.Id, m.recent[0].recordId);
      Assert.areEqual('Jane Doe', m.recent[0].recordName);
      Assert.isNull(m.recent[1].recordId, 'not an Id');
      Assert.isNull(m.recent[1].recordName);
      Assert.isNull(m.recent[2].recordId, 'blank');
      for (Integer i = 3; i < 10; i++) {
        Assert.areEqual(a.Id, m.recent[i].recordId);
        Assert.areEqual('Acme', m.recent[i].recordName);
      }
    }
  }

  @IsTest
  static void metricsRecordNameBlankWithoutRecordAccess() {
    // Open Documents User, but no access to Accounts.
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      null,
      null
    );
    Account a;
    System.runAs(ODTestFactory.adminUser()) {
      a = new Account(Name = 'Hidden Co');
      insert a;
      insert new Document_Generation__c(
        Renderer__c = 'Native',
        Status__c = 'Failed',
        Error__c = 'x',
        Record_Id__c = a.Id,
        OwnerId = u.Id
      );
    }
    System.runAs(u) {
      ODGenerateController.Metrics m = ODGenerateController.getMetrics();
      Assert.areEqual(1, m.failedCount);
      Assert.areEqual(1, m.recent.size());
      Assert.areEqual(a.Id, m.recent[0].recordId);
      Assert.isNull(m.recent[0].recordName);
      Assert.areEqual('x', m.recent[0].error);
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
        a.Id,
        null
      );
      Assert.isNotNull(r.contentDocumentId);
      Assert.areEqual(
        1,
        ODGenerateController.getHistory(a.Id, 5).size(),
        'the native file; the unsaved Prepared generation is left out'
      );
    }
  }

  @IsTest
  static void auraErrorKeepsDmlMessage() {
    System.runAs(ODTestFactory.adminUser()) {
      try {
        insert new Account();
      } catch (DmlException e) {
        Exception ae = ODGenerateController.auraError(e);
        Assert.isInstanceOfType(ae, AuraHandledException.class);
        Assert.isTrue(
          ae.getMessage().contains('Required fields are missing'),
          ae.getMessage()
        );
      }
      AuraHandledException original = new AuraHandledException('x');
      Assert.areEqual(original, ODGenerateController.auraError(original));
    }
  }

  /**
   * Apex can't create an AuraHandledException in a REST request (an uncatchable LimitException,
   * which a test can't reproduce), so there the readable error is an ODException.
   */
  @IsTest
  static void auraErrorIsAnODExceptionInARestRequest() {
    System.runAs(ODTestFactory.adminUser()) {
      RestContext.request = new RestRequest();
      try {
        insert new Account();
      } catch (DmlException e) {
        Exception re = ODGenerateController.auraError(e);
        Assert.isInstanceOfType(re, ODException.class);
        Assert.isTrue(
          re.getMessage().contains('Required fields are missing'),
          re.getMessage()
        );
      }
      ODException readable = new ODException('Readable.');
      Assert.areEqual(readable, ODGenerateController.auraError(readable));
      Exception other = ODGenerateController.auraError(
        new IllegalArgumentException('Bad argument.')
      );
      Assert.isInstanceOfType(other, ODException.class);
      Assert.areEqual('Bad argument.', other.getMessage());
    }
  }

  @IsTest
  static void templateOptionsCarryTheTemplateType() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Type Co');
      insert a;
      Document_Template__c blank = ODTestFactory.template(
        'A blank type',
        'Account',
        '{{Name}}'
      );
      Document_Template__c html = ODTestFactory.template(
        'B html type',
        'Account',
        '{{Name}}'
      );
      Document_Template__c word = ODTestFactory.template(
        'C word type',
        'Account',
        '{{Name}}'
      );
      update new List<Document_Template__c>{
        new Document_Template__c(Id = blank.Id, Template_Type__c = null),
        new Document_Template__c(Id = html.Id, Template_Type__c = 'HTML'),
        new Document_Template__c(Id = word.Id, Template_Type__c = 'Word')
      };
      List<ODGenerateController.TemplateOption> opts = ODGenerateController.getTemplates(
        a.Id
      );
      Assert.areEqual(3, opts.size());
      Assert.areEqual(blank.Id, opts[0].id);
      Assert.areEqual('HTML', opts[0].templateType);
      Assert.areEqual('HTML', opts[1].templateType);
      Assert.areEqual('Word', opts[2].templateType);
    }
  }

  @IsTest
  static void docxFilesKeepTheirTypeAndFormat() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Docx Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Docx',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(Id = t.Id, Output_Format__c = 'DOCX');
      List<ODGenerateController.TemplateOption> opts = ODGenerateController.getTemplates(
        a.Id
      );
      Assert.areEqual('DOCX', opts[0].outputFormat);

      Map<String, Object> prep = ODGenerateController.prepare(t.Id, a.Id);
      Id genId = (Id) prep.get('generationId');
      ODMergeService.MergeResult m = (ODMergeService.MergeResult) prep.get(
        'merge'
      );
      Assert.areEqual('Docx Co.docx', m.fileName);
      ODGenerateController.CompleteResult done = ODGenerateController.complete(
        genId,
        m.fileName,
        EncodingUtil.base64Encode(Blob.valueOf('PK docx bytes')),
        30,
        null
      );
      ContentVersion cv = [
        SELECT Title, PathOnClient, FileExtension
        FROM ContentVersion
        WHERE Id = :done.contentVersionId
      ];
      Assert.areEqual('Docx Co', cv.Title);
      Assert.areEqual('Docx Co.docx', cv.PathOnClient);
      Assert.areEqual('docx', cv.FileExtension);
      Document_Generation__c g = [
        SELECT Output_Format__c, Status__c
        FROM Document_Generation__c
        WHERE Id = :genId
      ];
      Assert.areEqual('DOCX', g.Output_Format__c);
      Assert.areEqual(
        'DOCX',
        ODGenerateController.getHistory(a.Id, 5)[0].outputFormat
      );

      // An uploaded .docx marks its generation DOCX too.
      Id gen2 = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      ContentVersion big = new ContentVersion(
        Title = 'big',
        PathOnClient = 'big.docx',
        VersionData = Blob.valueOf('PK big'),
        FirstPublishLocationId = a.Id
      );
      insert big;
      ODGenerateController.completeUploaded(gen2, big.Id, 10, null);
      Assert.areEqual(
        'DOCX',
        [SELECT Output_Format__c FROM Document_Generation__c WHERE Id = :gen2]
        .Output_Format__c
      );
      try {
        ODGenerateController.complete(genId, 'x.docx', '', 1, 1);
        Assert.fail('empty file');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('empty'), e.getMessage());
      }
    }
  }

  @IsTest
  static void emailDefaultsMergeTemplateAndSuggestRecipients() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Recipients Co');
      insert a;
      Contact c = new Contact(
        LastName = 'Buyer',
        FirstName = 'Ann',
        Email = 'ann@example.com',
        AccountId = a.Id
      );
      Contact c2 = new Contact(
        LastName = 'Second',
        Email = 'second@example.com',
        AccountId = a.Id
      );
      insert new List<Contact>{ c, c2 };
      Opportunity o = new Opportunity(
        Name = 'Big Deal',
        StageName = 'Prospecting',
        CloseDate = Date.today(),
        AccountId = a.Id
      );
      insert o;
      insert new OpportunityContactRole(
        OpportunityId = o.Id,
        ContactId = c2.Id,
        IsPrimary = true,
        Role = 'Decision Maker'
      );
      Document_Template__c t = ODTestFactory.template(
        'Quote mail',
        'Opportunity',
        '<p>{{Name}}</p>'
      );
      update new Document_Template__c(
        Id = t.Id,
        Email_Subject__c = 'Quote for {{Name}} & {{Account.Name}}',
        Email_Body__c = '<p>Dear {{Account.Name}},</p><p>{{Name}}</p>'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerateController.CompleteResult done = ODGenerateController.generateNative(
        t.Id,
        o.Id,
        null
      );

      Integer q0 = Limits.getQueries();
      Map<String, Object> d = ODGenerateController.getEmailDefaults(
        done.generationId
      );
      Integer queries = Limits.getQueries() - q0;
      Assert.areEqual('Quote for Big Deal & Recipients Co', d.get('subject'));
      Assert.areEqual(
        '<p>Dear Recipients Co,</p><p>Big Deal</p>',
        d.get('body')
      );
      List<ODGenerateController.Recipient> to = (List<ODGenerateController.Recipient>) d.get(
        'to'
      );
      Assert.areEqual(1, to.size(), String.valueOf(to));
      Assert.areEqual('second@example.com', to[0].address);
      Assert.isTrue(to[0].label.contains('Primary contact'), to[0].label);
      Assert.isTrue(queries <= 7, 'getEmailDefaults queries: ' + queries);

      // A Contact record suggests its own email field.
      Document_Template__c ct = ODTestFactory.template(
        'Contact letter',
        'Contact',
        '{{Name}}'
      );
      ODGenerateController.CompleteResult cDone = ODGenerateController.generateNative(
        ct.Id,
        c.Id,
        null
      );
      Map<String, Object> cd = ODGenerateController.getEmailDefaults(
        cDone.generationId
      );
      List<ODGenerateController.Recipient> cto = (List<ODGenerateController.Recipient>) cd.get(
        'to'
      );
      Assert.areEqual('ann@example.com', cto[0].address);
      Assert.isTrue(
        ((String) cd.get('subject')).contains('Ann Buyer'),
        (String) cd.get('subject')
      );
      Assert.isTrue(((String) cd.get('body')).contains('attached'));
      if (!ODTestFactory.canSendEmail()) {
        // Email is switched off in this org; the defaults above are what this test is about.
        return;
      }

      Test.startTest();
      ODGenerateController.emailDocument(
        done.generationId,
        new List<String>{ 'second@example.com' },
        null,
        (String) d.get('subject'),
        (String) d.get('body')
      );
      Integer invocations = Limits.getEmailInvocations();
      Test.stopTest();
      Assert.areEqual(1, invocations);
      Document_Generation__c g = [
        SELECT Emailed_To__c, Emailed_At__c
        FROM Document_Generation__c
        WHERE Id = :done.generationId
      ];
      Assert.areEqual('second@example.com', g.Emailed_To__c);
      Assert.isNotNull(g.Emailed_At__c);
      try {
        ODGenerateController.emailDocument(
          done.generationId,
          new List<String>(),
          null,
          's',
          'b'
        );
        Assert.fail('no recipients');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('recipient'), e.getMessage());
      }
    }
  }

  @IsTest
  static void emailWithoutFileIsRefused() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'No File Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Pending',
        'Account',
        '{{Name}}'
      );
      Id genId = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      try {
        ODGenerateController.emailDocument(
          genId,
          new List<String>{ 'a@example.com' },
          null,
          's',
          'b'
        );
        Assert.fail('no file yet');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('no file'), e.getMessage());
      }
      Map<String, Object> d = ODGenerateController.getEmailDefaults(genId);
      Assert.areEqual('Document', d.get('subject'));
    }
  }

  @IsTest
  static void packOfFiveTemplatesMergesInOneQuerySet() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Pack Co', 20);
      List<String> bodies = new List<String>{
        '<h1>{{Name}}</h1><p>{{BillingStreet}}, {{BillingCity}}</p>',
        '<table>{{#each Contacts}}<tr><td>{{@number}}</td><td>{{LastName}}</td></tr>{{/each}}</table>',
        '<p>{{Phone}} {{upper Name}}</p>{{barcode Name}}',
        '<p>{{count Contacts}} contacts for {{Name}}</p><p>{{date $Today "d MMMM yyyy"}}</p>',
        '<div class="od-footer">Page <span class="od-page"></span></div><p>{{Owner.Name}}</p>'
      };
      Document_Pack__c pack = new Document_Pack__c(
        Name = 'Welcome Pack',
        Root_Object__c = 'Account',
        Active__c = true,
        File_Name_Pattern__c = 'Welcome {{Name}}'
      );
      insert pack;
      List<Document_Pack_Item__c> items = new List<Document_Pack_Item__c>();
      for (Integer i = 0; i < bodies.size(); i++) {
        Document_Template__c t = ODTestFactory.template(
          'Part ' + i,
          'Account',
          bodies[i]
        );
        // Reverse Order__c to check the parts come back in item order, not insert order.
        items.add(
          new Document_Pack_Item__c(
            Pack__c = pack.Id,
            Template__c = t.Id,
            Order__c = 10 - i
          )
        );
      }
      update new Document_Template__c(
        Id = items[0].Template__c,
        Output_Format__c = 'DOCX'
      );
      items.add(new Document_Pack_Item__c(Pack__c = pack.Id, Order__c = 99));
      insert items;
      insert new Document_Pack__c(
        Name = 'Inactive',
        Root_Object__c = 'Account',
        Active__c = false
      );
      insert new Document_Pack__c(
        Name = 'Empty',
        Root_Object__c = 'Account',
        Active__c = true
      );

      List<ODGenerateController.PackOption> packs = ODGenerateController.getPacks(
        a.Id
      );
      Assert.areEqual(1, packs.size());
      Assert.areEqual('Welcome Pack', packs[0].name);
      Assert.areEqual(
        new List<String>{ 'Part 4', 'Part 3', 'Part 2', 'Part 1', 'Part 0' },
        packs[0].templateNames
      );
      Assert.areEqual(0, ODGenerateController.getPacks(null).size());

      Integer cpu0 = Limits.getCpuTime();
      Integer q0 = Limits.getQueries();
      Map<String, Object> res = ODGenerateController.preparePack(pack.Id, a.Id);
      Integer cpu = Limits.getCpuTime() - cpu0;
      Integer queries = Limits.getQueries() - q0;
      List<ODMergeService.MergeResult> parts = (List<ODMergeService.MergeResult>) res.get(
        'parts'
      );
      System.debug(
        LoggingLevel.ERROR,
        'PACK5 cpuMs=' +
          cpu +
          ' queries=' +
          queries +
          ' heap=' +
          Limits.getHeapSize()
      );
      Assert.areEqual(5, parts.size());
      Assert.areEqual('Part 4', parts[0].templateName);
      Assert.areEqual('Part 0', parts[4].templateName);
      Assert.isTrue(
        parts[3].html.contains('<td>20</td>') &&
        parts[3].html.contains('Contact 19')
      );
      Assert.isTrue(parts[4].html.contains('<h1>Pack Co</h1>'));
      Assert.areEqual(
        'PDF',
        parts[4].outputFormat,
        'pack parts render as PDF to be joined'
      );
      Assert.isTrue(String.join(parts[4].warnings, ' ').contains('Word'));
      Assert.areEqual('Welcome Pack Co.pdf', res.get('fileName'));
      // pack + templates + versions + one record query (Contacts as subquery, Owner as parent path) + insert
      Assert.isTrue(queries <= 5, 'preparePack queries: ' + queries);
      Assert.isTrue(cpu < 3000, 'preparePack CPU ms: ' + cpu);

      Id genId = (Id) res.get('generationId');
      Document_Generation__c g = [
        SELECT Pack__c, Status__c, Renderer__c
        FROM Document_Generation__c
        WHERE Id = :genId
      ];
      Assert.areEqual(pack.Id, g.Pack__c);
      ODGenerateController.complete(
        genId,
        (String) res.get('fileName'),
        EncodingUtil.base64Encode(Blob.valueOf('%PDF joined')),
        50,
        5
      );
      Assert.areEqual(
        'Welcome Pack',
        ODGenerateController.getHistory(a.Id, 5)[0].templateName
      );
    }
  }

  @IsTest
  static void packErrorsAreReadable() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Err Co');
      insert a;
      Document_Template__c draft = ODTestFactory.draftTemplate(
        'Draft part',
        'Account',
        '{{Name}}'
      );
      Document_Pack__c pack = new Document_Pack__c(
        Name = 'Broken Pack',
        Root_Object__c = 'Account',
        Active__c = true
      );
      Document_Pack__c contactPack = new Document_Pack__c(
        Name = 'Contact Pack',
        Root_Object__c = 'Contact',
        Active__c = true
      );
      Document_Pack__c off = new Document_Pack__c(
        Name = 'Off Pack',
        Root_Object__c = 'Account',
        Active__c = false
      );
      Document_Pack__c empty = new Document_Pack__c(
        Name = 'Empty Pack',
        Root_Object__c = 'Account',
        Active__c = true
      );
      insert new List<Document_Pack__c>{ pack, contactPack, off, empty };
      insert new Document_Pack_Item__c(
        Pack__c = pack.Id,
        Template__c = draft.Id,
        Order__c = 1
      );
      Map<Id, String> expected = new Map<Id, String>{
        pack.Id => 'unpublished',
        contactPack.Id => 'is for Contact records',
        off.Id => 'not active',
        empty.Id => 'no templates',
        ODTestFactory.fakeId(Document_Pack__c.SObjectType) => 'not found'
      };
      for (Id pid : expected.keySet()) {
        try {
          ODGenerateController.preparePack(pid, a.Id);
          Assert.fail('expected an error for ' + expected.get(pid));
        } catch (AuraHandledException e) {
          Assert.isTrue(
            e.getMessage().contains(expected.get(pid)),
            e.getMessage()
          );
        }
      }
    }
  }

  @IsTest
  static void generateCardEmailIgnoresTheAutomationSwitch() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Card Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Card letter',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(
        Id = t.Id,
        Email_From_Address__c = 'sales@example.com'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerateController.CompleteResult done = ODGenerateController.generateNative(
        t.Id,
        a.Id,
        null
      );
      ODSettings.testOverride = ODTestFactory.emailSettings(
        'billing@example.com',
        'example.com',
        false,
        false
      );
      Map<String, Object> d = ODGenerateController.getEmailDefaults(
        done.generationId
      );
      Assert.isNull(d.get('from'), 'not an org-wide address here');
      Assert.areEqual(
        '"sales@example.com" is not an Org-Wide Email Address in this org',
        d.get('fromProblem')
      );
      ODEmailService.orgWideOverride = new List<OrgWideEmailAddress>{
        ODTestFactory.orgWide('sales@example.com', true)
      };
      d = ODGenerateController.getEmailDefaults(done.generationId);
      Assert.areEqual('sales@example.com', d.get('from'));
      Assert.isNull(d.get('fromProblem'));
      ODEmailService.orgWideOverride = null;

      ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
      ODEmailService.sender = f;
      ODGenerateController.emailDocument(
        done.generationId,
        new List<String>{ 'buyer@example.com' },
        null,
        'Subject',
        'Body'
      );
      Assert.areEqual(1, f.sent.size(), 'users can still email from the card');
      try {
        ODGenerateController.emailDocument(
          done.generationId,
          new List<String>{ 'buyer@elsewhere.com' },
          null,
          'Subject',
          'Body'
        );
        Assert.fail('the domain list applies to the card too');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('"buyer@elsewhere.com"'),
          e.getMessage()
        );
      }
    }
  }
}
