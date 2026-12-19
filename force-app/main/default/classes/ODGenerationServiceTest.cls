@IsTest
private class ODGenerationServiceTest {
  private static ODGenerationService.Request req(
    Id templateId,
    String templateName,
    Id recordId
  ) {
    ODGenerationService.Request r = new ODGenerationService.Request();
    r.templateId = templateId;
    r.templateName = templateName;
    r.recordId = recordId;
    return r;
  }

  @IsTest
  static void generatesWithNativeRendererAndLogs() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Native Co', 1);
      Document_Template__c t = ODTestFactory.template(
        'Native Statement',
        'Account',
        '<h1>{{Name}}</h1>'
      );
      ODGenerationService.Result res = ODGenerationService.generate(
        req(t.Id, null, a.Id)
      );
      Assert.isTrue(res.success, res.message);
      Assert.isNotNull(res.contentVersionId);
      Assert.isNotNull(res.contentDocumentId);
      Assert.isTrue(
        res.downloadUrl.endsWith(
          '/sfc/servlet.shepherd/document/download/' + res.contentDocumentId
        )
      );
      Assert.isTrue(res.message.contains('Native Co.pdf'), res.message);
      ContentVersion cv = [
        SELECT Title, PathOnClient, FirstPublishLocationId
        FROM ContentVersion
        WHERE Id = :res.contentVersionId
      ];
      Assert.areEqual('Native Co', cv.Title);
      Assert.areEqual(a.Id, cv.FirstPublishLocationId);
      Document_Generation__c g = [
        SELECT
          Status__c,
          Renderer__c,
          Record_Id__c,
          Template_Version__c,
          Duration_ms__c,
          Merge_ms__c,
          Render_ms__c,
          Output_File_Id__c
        FROM Document_Generation__c
        WHERE Id = :res.generationId
      ];
      Assert.areEqual('Succeeded', g.Status__c);
      Assert.areEqual('Native', g.Renderer__c);
      Assert.areEqual(String.valueOf(a.Id), g.Record_Id__c);
      Assert.areEqual(res.contentDocumentId, g.Output_File_Id__c);
      Assert.isTrue(g.Duration_ms__c >= g.Merge_ms__c + g.Render_ms__c);
      Assert.areEqual(res.durationMs, g.Duration_ms__c.intValue());
    }
  }

  @IsTest
  static void templateByNameFileNameAndNoAttach() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Named');
      insert a;
      ODTestFactory.template('Letter', 'Account', '{{Name}}');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.Request r = req(null, ' letter ', a.Id);
      r.fileName = 'custom name';
      r.attachToRecord = false;
      ODGenerationService.Result res = ODGenerationService.generate(r);
      Assert.isTrue(res.success, res.message);
      ContentVersion cv = [
        SELECT PathOnClient, FirstPublishLocationId
        FROM ContentVersion
        WHERE Id = :res.contentVersionId
      ];
      Assert.areEqual('custom name.pdf', cv.PathOnClient);
      Assert.areEqual(
        UserInfo.getUserId(),
        cv.FirstPublishLocationId,
        'saved to the user\'s files'
      );
    }
  }

  @IsTest
  static void storesContentHashOfMergedOutput() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Hash Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Hashed',
        'Account',
        '<p>{{Name}}</p>'
      );
      Document_Template__c timed = ODTestFactory.template(
        'Dated',
        'Account',
        '<p>{{Name}} on {{date $Today}}</p>'
      );
      Document_Template__c nowTpl = ODTestFactory.template(
        'Timed',
        'Account',
        '<p>{{Name}}{{#if $Now}} at a time{{/if}}</p>'
      );
      Document_Template__c datedName = ODTestFactory.template(
        'Dated name',
        'Account',
        '<p>{{Name}}</p>'
      );
      update new Document_Template__c(
        Id = datedName.Id,
        File_Name_Pattern__c = '{{Name}} {{date $Today}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<ODGenerationService.Result> first = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{
          req(t.Id, null, a.Id),
          req(t.Id, null, a.Id),
          req(timed.Id, null, a.Id),
          req(nowTpl.Id, null, a.Id),
          req(datedName.Id, null, a.Id)
        }
      );
      ODGenerationService.rendererOverride = new EmptyRenderer();
      ODGenerationService.Result failed = ODGenerationService.generate(
        req(t.Id, null, a.Id)
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      a.Name = 'Hash Co Renamed';
      update a;
      ODGenerationService.Result changed = ODGenerationService.generate(
        req(t.Id, null, a.Id)
      );
      Map<Id, Document_Generation__c> rows = new Map<Id, Document_Generation__c>(
        [
          SELECT Id, Status__c, Content_Hash__c
          FROM Document_Generation__c
        ]
      );
      String h1 = rows.get(first[0].generationId).Content_Hash__c;
      String h2 = rows.get(first[1].generationId).Content_Hash__c;
      Assert.areEqual('Succeeded', rows.get(first[0].generationId).Status__c);
      Assert.areEqual(64, h1.length(), 'hex SHA-256');
      Assert.areEqual(h1, h2, 'equal inputs give equal hashes');
      Assert.areNotEqual(
        h1,
        rows.get(changed.generationId).Content_Hash__c,
        'a changed field changes the hash'
      );
      Assert.isTrue(first[2].success, first[2].message);
      Assert.isNull(
        rows.get(first[2].generationId).Content_Hash__c,
        '$Today templates store no hash'
      );
      for (Integer i = 3; i < 5; i++) {
        Assert.isTrue(first[i].success, first[i].message);
        Assert.isNull(
          rows.get(first[i].generationId).Content_Hash__c,
          'a $Now body or a $Today file name stores no hash: request ' + i
        );
      }
      Assert.areEqual('Failed', rows.get(failed.generationId).Status__c);
      Assert.isNull(
        rows.get(failed.generationId).Content_Hash__c,
        'Failed rows store no hash'
      );
      String html = '<p>x</p>';
      Assert.areNotEqual(
        ODGenerationService.contentHash(html, 'PDF', 'Native'),
        ODGenerationService.contentHash(html, 'DOCX', 'Native'),
        'the output format is part of the hash'
      );
      Assert.areNotEqual(
        ODGenerationService.contentHash(html, 'PDF', 'Native'),
        ODGenerationService.contentHash(html, 'PDF', 'Hosted'),
        'the renderer is part of the hash'
      );
      Assert.areNotEqual(
        ODGenerationService.contentHash(html, 'PDF', 'Native'),
        ODGenerationService.contentHash(html, 'PDF', 'Native', 'DRAFT'),
        'the watermark is part of the hash'
      );
      Assert.areEqual(
        ODGenerationService.contentHash(html, 'PDF', 'Native'),
        ODGenerationService.contentHash(html, 'PDF', 'Native', ' '),
        'a blank watermark hashes as none'
      );
    }
  }

  @IsTest
  static void reportsEveryInputProblemAsFailedGeneration() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Problems');
      insert a;
      Contact c = new Contact(LastName = 'Wrong type');
      insert c;
      Document_Template__c active = ODTestFactory.template(
        'Active',
        'Account',
        '{{Name}}'
      );
      Document_Template__c inactive = ODTestFactory.template(
        'Inactive',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(Id = inactive.Id, Active__c = false);
      Document_Template__c draftOnly = ODTestFactory.draftTemplate(
        'Draft only',
        'Account',
        '{{Name}}'
      );
      // Inserted already broken: a published version's HTML can't be edited afterwards.
      Document_Template__c broken = ODTestFactory.template(
        'Broken',
        'Account',
        '{{#if Name}}'
      );
      Account gone = new Account(Name = 'Gone');
      insert gone;
      Id goneId = gone.Id;
      delete gone;

      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{
          req(null, null, a.Id),
          req(null, 'Nope', a.Id),
          req(inactive.Id, null, a.Id),
          req(draftOnly.Id, null, a.Id),
          req(active.Id, null, null),
          req(active.Id, null, c.Id),
          req(broken.Id, null, a.Id),
          req(active.Id, null, goneId),
          null
        }
      );
      List<String> expected = new List<String>{
        'Provide a template name',
        '"Nope" was not found',
        'is not active',
        'has no published version',
        'Provide the Id of the record',
        'is for Account records, not Contact',
        'template has errors',
        'was not found, or you don\'t have access',
        'Provide a template name'
      };
      List<String> codes = new List<String>{
        'INVALID_REQUEST',
        'TEMPLATE_NOT_FOUND',
        'TEMPLATE_INACTIVE',
        'NO_PUBLISHED_VERSION',
        'INVALID_REQUEST',
        'WRONG_OBJECT',
        'MERGE_FAILED',
        'RECORD_NOT_FOUND',
        'INVALID_REQUEST'
      };
      for (Integer i = 0; i < expected.size(); i++) {
        Assert.isFalse(rs[i].success, 'request ' + i);
        Assert.areEqual('Failed', rs[i].status, 'request ' + i);
        Assert.areEqual(codes[i], rs[i].errorCode, i + ': ' + rs[i].message);
        Assert.isNotNull(rs[i].warnings, 'warnings are never null');
        Assert.isTrue(
          rs[i].message.contains(expected[i]),
          i + ': ' + rs[i].message
        );
        Assert.isNotNull(rs[i].generationId, 'failures are logged too');
      }
      Assert.areEqual(
        expected.size(),
        [SELECT COUNT() FROM Document_Generation__c WHERE Status__c = 'Failed']
      );
      Assert.areEqual(0, ODGenerationService.generateAll(null).size());
    }
  }

  @IsTest
  static void rendererFailureIsLogged() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Fails');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'F',
        'Account',
        '{{Name}}'
      );
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      fake.fail = true;
      ODGenerationService.rendererOverride = fake;
      ODGenerationService.Result res = ODGenerationService.generate(
        req(t.Id, null, a.Id)
      );
      Assert.isFalse(res.success);
      Assert.areEqual('Fake renderer failure', res.message);
      Assert.areEqual('Failed', res.status);
      Assert.areEqual('RENDER_FAILED', res.errorCode);
      Assert.areEqual(
        'Failed',
        [
          SELECT Status__c
          FROM Document_Generation__c
          WHERE Id = :res.generationId
        ]
        .Status__c
      );
    }
  }

  @IsTest
  static void usesHostedRendererWhenConfigured() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Hosted Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'H',
        'Account',
        '{{Name}}'
      );
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      Test.setMock(HttpCalloutMock.class, new ODTestFactory.HostedMock());
      Test.startTest();
      ODGenerationService.Result res = ODGenerationService.generate(
        req(t.Id, null, a.Id)
      );
      Test.stopTest();
      Assert.isTrue(res.success, res.message);
      Document_Generation__c g = [
        SELECT Renderer__c, Page_Count__c
        FROM Document_Generation__c
        WHERE Id = :res.generationId
      ];
      Assert.areEqual('Hosted', g.Renderer__c);
      Assert.areEqual(3, g.Page_Count__c);

      // A template can still insist on the native renderer.
      update new Document_Template__c(
        Id = t.Id,
        Preferred_Renderer__c = 'Native'
      );
      ODGenerationService.Result nativeRes = ODGenerationService.generate(
        req(t.Id, null, a.Id)
      );
      Assert.areEqual(
        'Native',
        [
          SELECT Renderer__c
          FROM Document_Generation__c
          WHERE Id = :nativeRes.generationId
        ]
        .Renderer__c
      );
    }
  }

  @IsTest
  static void hostedRequestedButNotConfiguredFails() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'No host');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'NH',
        'Account',
        '{{Name}}'
      );
      ODGenerationService.Request r = req(t.Id, null, a.Id);
      r.renderer = 'Hosted';
      ODGenerationService.Result res = ODGenerationService.generate(r);
      Assert.isFalse(res.success);
      Assert.areEqual('HOSTED_NOT_CONFIGURED', res.errorCode);
      Assert.isTrue(
        res.message.contains('hosted renderer is not set up'),
        res.message
      );
    }
  }

  @IsTest
  static void overflowIsQueuedAndFinishedInBackground() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(5);
      Document_Template__c t = ODTestFactory.template(
        'Q',
        'Account',
        '{{Name}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.maxSyncDocuments = 2;
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        reqs.add(req(t.Id, null, a.Id));
      }
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Assert.isNotNull(rs[0].contentDocumentId);
      Assert.areEqual('Succeeded', rs[0].status);
      Assert.isNull(rs[0].errorCode);
      Assert.isNull(rs[4].contentDocumentId);
      Assert.isTrue(rs[4].success);
      Assert.areEqual('Queued', rs[4].status);
      Assert.isNull(rs[4].errorCode);
      Assert.isTrue(rs[4].message.startsWith('Queued'), rs[4].message);
      Assert.areEqual(
        3,
        [SELECT COUNT() FROM Document_Generation__c WHERE Status__c = 'Queued']
      );
      ODGenerationService.maxSyncDocuments = null;
      Test.stopTest();
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM Document_Generation__c WHERE Status__c = 'Queued']
      );
      Assert.areEqual(
        5,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded'
        ]
      );
      Assert.areEqual(
        5,
        [
          SELECT COUNT()
          FROM ContentDocumentLink
          WHERE LinkedEntityId IN :new Map<Id, Account>(accs).keySet()
        ]
      );
    }
  }

  @IsTest
  static void bulkTwoHundredRecordsInOneTransaction() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(200);
      Document_Template__c t = ODTestFactory.template(
        'Bulk',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      ODGenerationService.rendererOverride = fake;
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        reqs.add(req(t.Id, null, a.Id));
      }
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Integer queries = Limits.getQueries();
      Integer dml = Limits.getDmlStatements();
      Test.stopTest();
      Integer ok = 0;
      for (ODGenerationService.Result r : rs) {
        ok += r.success && r.contentDocumentId != null ? 1 : 0;
      }
      Assert.areEqual(200, ok);
      Assert.areEqual(200, fake.calls);
      Assert.isTrue(queries <= 8, 'queries: ' + queries);
      Assert.isTrue(dml <= 3, 'DML statements: ' + dml);
      Assert.areEqual(
        200,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded'
        ]
      );
    }
  }

  @IsTest
  static void downloadUrlHandlesNull() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.isNull(ODGenerationService.downloadUrl(null));
    }
  }

  @IsTest
  static void docxOnNativeFallsBackToPdfAndHostedSendsDocx() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Format Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Format',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(Id = t.Id, Output_Format__c = 'DOCX');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.Request r = req(t.Id, null, a.Id);
      r.renderer = 'Native';
      r.fileName = 'Custom.docx';
      ODGenerationService.Result res = ODGenerationService.generate(r);
      Assert.isTrue(res.success, res.message);
      Assert.isTrue(
        res.message.contains('Word (DOCX) output needs'),
        res.message
      );
      ContentVersion cv = [
        SELECT PathOnClient, Title
        FROM ContentVersion
        WHERE Id = :res.contentVersionId
      ];
      Assert.areEqual('Custom.pdf', cv.PathOnClient);
      Assert.areEqual('Custom', cv.Title);
      Assert.areEqual(
        'PDF',
        [
          SELECT Output_Format__c
          FROM Document_Generation__c
          WHERE Id = :res.generationId
        ]
        .Output_Format__c
      );
    }
  }

  @IsTest
  static void hostedRendererProducesDocx() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Hosted Docx');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Hosted Word',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(Id = t.Id, Output_Format__c = 'DOCX');
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODTestFactory.HostedMock mock = new ODTestFactory.HostedMock();
      Test.setMock(HttpCalloutMock.class, mock);
      Test.startTest();
      ODGenerationService.Result res = ODGenerationService.generate(
        req(t.Id, null, a.Id)
      );
      Test.stopTest();
      Assert.isTrue(res.success, res.message);
      Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(
        mock.lastRequest.getBody()
      );
      Assert.areEqual('docx', body.get('format'));
      Assert.areEqual('Hosted Docx.docx', body.get('fileName'));
      Assert.areEqual(
        'Hosted Docx.docx',
        [
          SELECT PathOnClient
          FROM ContentVersion
          WHERE Id = :res.contentVersionId
        ]
        .PathOnClient
      );
      Assert.areEqual(
        'DOCX',
        [
          SELECT Output_Format__c
          FROM Document_Generation__c
          WHERE Id = :res.generationId
        ]
        .Output_Format__c
      );
    }
  }

  @IsTest
  static void generatesAndEmailsInOneStep() {
    if (!ODTestFactory.canSendEmail()) {
      // This org has email switched off (common in sandboxes). The switched-off path is
      // covered by ODEmailServiceTest.deliverabilityOffReturnsReadableMessage.
      return;
    }
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      Document_Template__c t = ODTestFactory.template(
        'Mailed',
        'Account',
        '<p>{{Name}}</p>'
      );
      update new Document_Template__c(
        Id = t.Id,
        Email_Subject__c = 'Statement for {{Name}}',
        Email_Body__c = 'Hello {{Name}}\nRegards'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        ODGenerationService.Request r = req(t.Id, null, a.Id);
        r.emailTo = new List<String>{ 'ops@example.com' };
        reqs.add(r);
      }
      reqs[2].emailSubject = 'Override';
      reqs[2].emailBody = '<p>Custom</p>';
      ODGenerationService.Request noMail = req(t.Id, null, accs[0].Id);
      noMail.emailTo = new List<String>{ ' ' };
      reqs.add(noMail);
      ODGenerationService.Request badMail = req(t.Id, null, accs[1].Id);
      badMail.emailTo = new List<String>{ 'not-an-address' };
      reqs.add(badMail);

      Test.startTest();
      Integer q0 = Limits.getQueries();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Integer queries = Limits.getQueries() - q0;
      Integer invocations = Limits.getEmailInvocations();
      Test.stopTest();

      Assert.areEqual(1, invocations, 'all emails in one sendEmail call');
      for (Integer i = 0; i < 3; i++) {
        Assert.isTrue(rs[i].success && rs[i].emailed, rs[i].message);
        Assert.isTrue(
          rs[i].message.contains('Emailed to ops@example.com'),
          rs[i].message
        );
      }
      Assert.isTrue(rs[3].success);
      Assert.isFalse(rs[3].emailed, 'blank addresses mean no email');
      Assert.isTrue(rs[4].success, 'the document is still generated');
      Assert.isFalse(rs[4].emailed);
      Assert.isTrue(
        rs[4].message.contains('not a valid email address'),
        rs[4].message
      );
      Assert.isTrue(queries <= 10, 'generate + email queries: ' + queries);
      Assert.areEqual(
        3,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Emailed_To__c = 'ops@example.com'
        ]
      );
    }
  }

  @IsTest
  static void generatePackSavesOneFilePerPart() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Pack Native', 3);
      Document_Pack__c pack = new Document_Pack__c(
        Name = 'Native Pack',
        Root_Object__c = 'Account',
        Active__c = true
      );
      insert pack;
      List<Document_Pack_Item__c> items = new List<Document_Pack_Item__c>();
      for (Integer i = 0; i < 3; i++) {
        Document_Template__c t = ODTestFactory.template(
          'Native part ' + i,
          'Account',
          '<p>' + i + ' {{Name}}</p>{{#each Contacts}}{{LastName}}{{/each}}'
        );
        update new Document_Template__c(
          Id = t.Id,
          File_Name_Pattern__c = 'Part ' + i + ' {{Name}}'
        );
        items.add(
          new Document_Pack_Item__c(
            Pack__c = pack.Id,
            Template__c = t.Id,
            Order__c = i
          )
        );
      }
      insert items;
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      ODGenerationService.rendererOverride = fake;
      Integer q0 = Limits.getQueries();
      List<ODGenerationService.Result> rs = ODGenerationService.generatePack(
        pack.Id,
        a.Id
      );
      Integer queries = Limits.getQueries() - q0;
      Assert.areEqual(3, rs.size());
      for (Integer i = 0; i < 3; i++) {
        Assert.isTrue(rs[i].success, rs[i].message);
        Assert.isTrue(
          rs[i].message.contains('Part ' + i + ' Pack Native.pdf'),
          rs[i].message
        );
      }
      Assert.areEqual(3, fake.calls);
      Assert.areEqual(
        3,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Pack__c = :pack.Id AND Status__c = 'Succeeded'
        ]
      );
      Assert.isTrue(queries <= 8, 'generatePack queries: ' + queries);
      try {
        ODGenerationService.generatePack(pack.Id, null);
        Assert.fail('record required');
      } catch (ODException e) {
        Assert.isTrue(e.getMessage().contains('record'), e.getMessage());
      }
    }
  }

  @IsTest
  static void queuedRequestsKeepEmailAndPack() {
    if (!ODTestFactory.canSendEmail()) {
      // This org has email switched off (common in sandboxes). The switched-off path is
      // covered by ODEmailServiceTest.deliverabilityOffReturnsReadableMessage.
      return;
    }
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Queue mail',
        'Account',
        '{{Name}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.maxSyncDocuments = 1;
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        ODGenerationService.Request r = req(t.Id, null, a.Id);
        r.emailTo = new List<String>{ 'q@example.com' };
        r.emailSubject = 'Queued subject';
        reqs.add(r);
      }
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Assert.isTrue(rs[0].emailed, rs[0].message);
      Assert.isTrue(rs[1].message.startsWith('Queued'), rs[1].message);
      ODGenerationService.maxSyncDocuments = null;
      Test.stopTest();
      Document_Generation__c g = [
        SELECT Status__c, Emailed_To__c
        FROM Document_Generation__c
        WHERE Id = :rs[1].generationId
      ];
      Assert.areEqual('Succeeded', g.Status__c);
      Assert.areEqual(
        'q@example.com',
        g.Emailed_To__c,
        'the background job emails too'
      );
    }
  }
  /** Renderer double that returns an empty file, which ContentVersion refuses. */
  private class EmptyRenderer implements ODRenderer {
    public Blob render(ODMergeService.MergeResult merged) {
      return Blob.valueOf('');
    }
    public String name() {
      return 'Native';
    }
  }

  @IsTest
  static void watermarkIsTrimmedCheckedAndStoredForRetry() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Watermark Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Watermark',
        'Account',
        '{{Name}}'
      );
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      ODGenerationService.rendererOverride = fake;
      ODGenerationService.Request draft = req(t.Id, null, a.Id);
      draft.watermark = '  DRAFT ';
      ODGenerationService.Request blank = req(t.Id, null, a.Id);
      blank.watermark = '   ';
      ODGenerationService.Request longest = req(t.Id, null, a.Id);
      longest.watermark = 'x'.repeat(ODGenerationService.MAX_WATERMARK_CHARS);
      ODGenerationService.Request tooLong = req(t.Id, null, a.Id);
      tooLong.watermark = longest.watermark + 'x';
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{ draft, blank, longest, tooLong }
      );
      Assert.isTrue(rs[0].success, rs[0].message);
      Assert.isTrue(rs[1].success, rs[1].message);
      Assert.isTrue(rs[2].success, rs[2].message);
      Assert.areEqual('INVALID_REQUEST', rs[3].errorCode, rs[3].message);
      Assert.areEqual(
        'The watermark can be at most 50 characters.',
        rs[3].message
      );
      Assert.areEqual(
        new List<String>{ 'DRAFT', null, longest.watermark },
        fake.watermarks
      );

      fake.fail = true;
      ODGenerationService.Result failed = ODGenerationService.generate(draft);
      Assert.areEqual('RENDER_FAILED', failed.errorCode, failed.message);
      String stored = [
        SELECT Request_Json__c
        FROM Document_Generation__c
        WHERE Id = :failed.generationId
      ]
      .Request_Json__c;
      Assert.isTrue(stored.contains('"watermark":"  DRAFT "'), stored);
    }
  }

  @IsTest
  static void errorCodesForAccessLocaleAndSave() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Codes');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Codes',
        'Account',
        '{{Name}}'
      );
      Document_Template__c restricted = ODTestFactory.template(
        'Codes restricted',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(
        Id = restricted.Id,
        Required_Permission__c = 'No_Such_Permission'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.Request badLocale = req(t.Id, null, a.Id);
      badLocale.locale = 'not a locale';
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{
          req(restricted.Id, null, a.Id),
          badLocale
        }
      );
      Assert.areEqual('TEMPLATE_NO_ACCESS', rs[0].errorCode, rs[0].message);
      Assert.areEqual('INVALID_LOCALE', rs[1].errorCode, rs[1].message);

      ODGenerationService.rendererOverride = new EmptyRenderer();
      ODGenerationService.Result unsaved = ODGenerationService.generate(
        req(t.Id, null, a.Id)
      );
      Assert.isFalse(unsaved.success);
      Assert.areEqual('Failed', unsaved.status);
      Assert.areEqual('SAVE_FAILED', unsaved.errorCode, unsaved.message);
      Assert.isTrue(
        unsaved.message.startsWith('The file could not be saved'),
        unsaved.message
      );
      Assert.areEqual(
        'Failed',
        [
          SELECT Status__c
          FROM Document_Generation__c
          WHERE Id = :unsaved.generationId
        ]
        .Status__c
      );
    }
  }

  @IsTest
  static void queueFailureIsReportedWhenNoJobCanStart() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'No queue',
        'Account',
        '{{Name}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.maxSyncDocuments = 1;
      Test.startTest();
      // Use up this transaction's queueable jobs.
      while (Limits.getQueueableJobs() < Limits.getLimitQueueableJobs()) {
        System.enqueueJob(
          new ODGenerationJob(new List<ODGenerationService.Request>())
        );
      }
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{
          req(t.Id, null, accs[0].Id),
          req(t.Id, null, accs[1].Id)
        }
      );
      ODGenerationService.maxSyncDocuments = null;
      Assert.areEqual('Succeeded', rs[0].status, rs[0].message);
      Assert.isFalse(rs[1].success);
      Assert.areEqual('Failed', rs[1].status);
      Assert.areEqual('QUEUE_FAILED', rs[1].errorCode, rs[1].message);
      Document_Generation__c g = [
        SELECT Status__c, Error__c
        FROM Document_Generation__c
        WHERE Id = :rs[1].generationId
      ];
      Assert.areEqual('Failed', g.Status__c);
      Assert.isTrue(g.Error__c.contains('could not start'), g.Error__c);
      Assert.areEqual(
        2,
        ODGenerationEvents.published.size(),
        'the queue failure is announced too'
      );
      Test.stopTest();
    }
  }

  @IsTest
  static void warningsAreListedSeparately() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Warned');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Warned',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(Id = t.Id, Output_Format__c = 'DOCX');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.Request r = req(t.Id, null, a.Id);
      r.renderer = 'Native';
      ODGenerationService.Result res = ODGenerationService.generate(r);
      Assert.areEqual('Succeeded', res.status, res.message);
      String all = String.join(res.warnings, ' | ');
      Assert.isTrue(all.contains('Word (DOCX)'), all);
      for (String w : res.warnings) {
        Assert.isTrue(res.message.contains(w), 'message unchanged: ' + w);
      }
    }
  }

  private static Document_Generation__c generation(Id generationId) {
    return [
      SELECT Status__c, Error__c, Attempts__c, Renderer__c, Output_File_Id__c
      FROM Document_Generation__c
      WHERE Id = :generationId
    ];
  }

  @IsTest
  static void hostedAfterDmlIsQueuedThenSucceedsInBackground() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.template(
        'After DML',
        'Account',
        '{{Name}}'
      );
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODHostedSequenceMock mock = new ODHostedSequenceMock().add(200, null);
      Test.setMock(HttpCalloutMock.class, mock);
      Test.startTest();
      // A record change in the same transaction, as in an after-save Flow or a trigger.
      Account a = new Account(Name = 'Changed first');
      insert a;
      ODGenerationService.Result res = ODGenerationService.generate(
        req(t.Id, null, a.Id)
      );
      Assert.isTrue(res.success, res.message);
      Assert.areEqual(
        ODGenerationService.QUEUED_PENDING_WORK_MESSAGE,
        res.message
      );
      Assert.isNull(res.contentDocumentId);
      Assert.areEqual(0, mock.requests.size(), 'no callout after DML');
      Assert.areEqual('Queued', generation(res.generationId).Status__c);
      Test.stopTest();
      Document_Generation__c g = generation(res.generationId);
      Assert.areEqual('Succeeded', g.Status__c, 'error: ' + g.Error__c);
      Assert.areEqual('Hosted', g.Renderer__c);
      Assert.isNotNull(g.Output_File_Id__c);
      Assert.isNull(g.Attempts__c, 'pending work is not a busy answer');
      Assert.areEqual(1, mock.requests.size());
    }
  }

  @IsTest
  static void calloutRefusedForUncommittedWorkIsQueued() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Refused',
        'Account',
        '{{Name}}'
      );
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODHostedSequenceMock mock = new ODHostedSequenceMock()
        .fail(
          'You have uncommitted work pending. Please commit or rollback before calling out'
        )
        .add(200, null);
      Test.setMock(HttpCalloutMock.class, mock);
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{
          req(t.Id, null, accs[0].Id),
          req(t.Id, null, accs[1].Id)
        }
      );
      Assert.areEqual(1, mock.requests.size(), 'no second hosted callout');
      for (ODGenerationService.Result r : rs) {
        Assert.isTrue(r.success, r.message);
        Assert.areEqual(
          ODGenerationService.QUEUED_PENDING_WORK_MESSAGE,
          r.message
        );
      }
      Test.stopTest();
      for (ODGenerationService.Result r : rs) {
        Document_Generation__c g = generation(r.generationId);
        Assert.areEqual('Succeeded', g.Status__c, 'error: ' + g.Error__c);
        Assert.isNull(g.Error__c, 'never "could not be reached"');
      }
    }
  }

  @IsTest
  static void busyHostedRendererIsRetriedInBackground() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      Document_Template__c t = ODTestFactory.template(
        'Busy',
        'Account',
        '{{Name}}'
      );
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODHostedSequenceMock mock = new ODHostedSequenceMock()
        .add(429, '30')
        .add(200, null);
      Test.setMock(HttpCalloutMock.class, mock);
      ODGenerationService.Request nativeReq = req(t.Id, null, accs[2].Id);
      nativeReq.renderer = 'Native';
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{
          req(t.Id, null, accs[0].Id),
          req(t.Id, null, accs[1].Id),
          nativeReq
        }
      );
      Assert.areEqual(1, mock.requests.size(), 'hosted callouts stop at 429');
      Assert.areEqual(
        'Queued: the hosted renderer is busy (429), so the document will be generated in the background in about 1 minute.',
        rs[0].message
      );
      Assert.isTrue(rs[1].message.contains('busy (429)'), rs[1].message);
      Assert.isNotNull(rs[2].contentDocumentId, 'native still renders');
      Assert.areEqual(1, generation(rs[0].generationId).Attempts__c);
      Assert.isNull(
        generation(rs[1].generationId).Attempts__c,
        'only the request that was turned away counts'
      );
      Assert.areEqual('Queued', generation(rs[1].generationId).Status__c);
      Test.stopTest();
      for (Integer i = 0; i < 2; i++) {
        Document_Generation__c g = generation(rs[i].generationId);
        Assert.areEqual('Succeeded', g.Status__c, 'error: ' + g.Error__c);
        Assert.isNotNull(g.Output_File_Id__c);
      }
      Assert.areEqual(1, generation(rs[0].generationId).Attempts__c);
      Assert.areEqual(3, mock.requests.size());
    }
  }

  @IsTest
  static void usedUpCalloutTimeQueuesTheRest() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      Document_Template__c t = ODTestFactory.template(
        'Callout time',
        'Account',
        '{{Name}}'
      );
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      // The second callout finds the transaction's callout time used up.
      ODHostedSequenceMock mock = new ODHostedSequenceMock()
        .add(200, null)
        .fail('Exceeded maximum time allotted for callout (120000 ms)')
        .add(200, null);
      Test.setMock(HttpCalloutMock.class, mock);
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        reqs.add(req(t.Id, null, a.Id));
      }
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Assert.isNotNull(rs[0].contentDocumentId, rs[0].message);
      for (Integer i = 1; i < 3; i++) {
        Assert.areEqual(
          ODGenerationService.QUEUED_CALLOUT_TIME_MESSAGE,
          rs[i].message
        );
      }
      Assert.areEqual(2, mock.requests.size(), 'no third callout');
      Test.stopTest();
      for (ODGenerationService.Result r : rs) {
        Document_Generation__c g = generation(r.generationId);
        Assert.areEqual('Succeeded', g.Status__c, 'error: ' + g.Error__c);
        Assert.isNull(g.Attempts__c);
      }
    }
  }

  @IsTest
  static void hostedCalloutBudgetQueuesTheRest() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Budget',
        'Account',
        '{{Name}}'
      );
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODHostedSequenceMock mock = new ODHostedSequenceMock().add(200, null);
      Test.setMock(HttpCalloutMock.class, mock);
      ODGenerationService.hostedCalloutBudgetMs = 0;
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{
          req(t.Id, null, accs[0].Id),
          req(t.Id, null, accs[1].Id)
        }
      );
      Assert.isNotNull(rs[0].contentDocumentId, 'the first always renders');
      Assert.areEqual(
        ODGenerationService.QUEUED_CALLOUT_TIME_MESSAGE,
        rs[1].message
      );
      Assert.areEqual(1, mock.requests.size());
      Test.stopTest();
      Assert.areEqual(
        'Succeeded',
        generation(rs[1].generationId).Status__c,
        'the background job renders the rest'
      );
    }
  }

  @IsTest
  static void clientAndServerErrorsFailAtOnce() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Errors',
        'Account',
        '{{Name}}'
      );
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      Test.setMock(
        HttpCalloutMock.class,
        new ODHostedSequenceMock().add(400, null).add(500, null)
      );
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{
          req(t.Id, null, accs[0].Id),
          req(t.Id, null, accs[1].Id)
        }
      );
      Test.stopTest();
      Assert.isTrue(rs[0].message.contains('returned 400'), rs[0].message);
      Assert.isTrue(rs[1].message.contains('returned 500'), rs[1].message);
      for (ODGenerationService.Result r : rs) {
        Assert.isFalse(r.success);
        Document_Generation__c g = generation(r.generationId);
        Assert.areEqual('Failed', g.Status__c);
        Assert.isNull(g.Attempts__c);
      }
      Assert.areEqual(
        0,
        [
          SELECT COUNT()
          FROM AsyncApexJob
          WHERE ApexClass.Name = 'ODGenerationJob'
        ]
      );
    }
  }

  @IsTest
  static void lastBusyAttemptFailsTheGeneration() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Always busy');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Cap',
        'Account',
        '{{Name}}'
      );
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      Test.setMock(
        HttpCalloutMock.class,
        new ODHostedSequenceMock().add(503, null)
      );
      ODGenerationService.Request r = req(t.Id, null, a.Id);
      r.attempts = ODGenerationService.MAX_HOSTED_ATTEMPTS - 1;
      Test.startTest();
      ODGenerationService.Result res = ODGenerationService.generate(r);
      Test.stopTest();
      Assert.isFalse(res.success);
      Assert.isTrue(
        res.message.startsWith(
          'The hosted renderer was busy (503) on 5 attempts'
        ),
        res.message
      );
      Document_Generation__c g = generation(res.generationId);
      Assert.areEqual('Failed', g.Status__c);
      Assert.areEqual(5, g.Attempts__c);
    }
  }

  /** Runs `queries` SOQL queries per render, like a renderer that inlines Files images. */
  private class QueryingRenderer implements ODRenderer {
    Integer queries = 0;
    Integer calls = 0;
    public Blob render(ODMergeService.MergeResult merged) {
      calls++;
      for (Integer i = 0; i < queries; i++) {
        Integer n = [SELECT COUNT() FROM Organization];
      }
      return Blob.valueOf('%PDF-1.4 fake ' + merged.fileName);
    }
    public String name() {
      return 'Native';
    }
  }

  @IsTest
  static void soqlHeadroomQueuesTheRest() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(5);
      Document_Template__c t = ODTestFactory.template(
        'Queries',
        'Account',
        '{{Name}}'
      );
      QueryingRenderer renderer = new QueryingRenderer();
      renderer.queries = 30;
      ODGenerationService.rendererOverride = renderer;
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        reqs.add(req(t.Id, null, a.Id));
      }
      Test.startTest();
      // Five renders at 30 queries each would pass the 100-query limit.
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Integer done = 0;
      Integer queued = 0;
      for (ODGenerationService.Result r : rs) {
        Assert.isTrue(r.success, r.message);
        if (r.contentDocumentId != null) {
          done++;
        } else {
          Assert.areEqual(ODGenerationService.QUEUED_MESSAGE, r.message);
          queued++;
        }
      }
      Assert.isTrue(done >= 1, 'the first always renders');
      Assert.isTrue(queued >= 1, 'the rest wait for the background job');
      Assert.areEqual(done, renderer.calls);
      Assert.isTrue(
        Limits.getQueries() <= Limits.getLimitQueries() - 5,
        'queries: ' + Limits.getQueries()
      );
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM Document_Generation__c WHERE Status__c = 'Failed']
      );
      renderer.queries = 0;
      Test.stopTest();
      Assert.areEqual(
        5,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded'
        ]
      );
    }
  }

  @IsTest
  static void firstCalloutUsingAllCalloutTimeCountsAsBusy() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Slow',
        'Account',
        '{{Name}}'
      );
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      // The first callout alone runs out the transaction's callout time.
      ODHostedSequenceMock mock = new ODHostedSequenceMock()
        .fail('Exceeded maximum time allotted for callout (120000 ms)')
        .add(200, null);
      Test.setMock(HttpCalloutMock.class, mock);
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{
          req(t.Id, null, accs[0].Id),
          req(t.Id, null, accs[1].Id)
        }
      );
      Assert.areEqual(1, mock.requests.size());
      Assert.areEqual(
        'Queued: the hosted renderer is busy (timed out), so the document will be generated in the background in about 1 minute.',
        rs[0].message
      );
      Assert.isTrue(rs[1].message.contains('busy (timed out)'), rs[1].message);
      Assert.areEqual(1, generation(rs[0].generationId).Attempts__c);
      Assert.isNull(generation(rs[1].generationId).Attempts__c);
      Test.stopTest();
      for (ODGenerationService.Result r : rs) {
        Document_Generation__c g = generation(r.generationId);
        Assert.areEqual('Succeeded', g.Status__c, 'error: ' + g.Error__c);
      }
    }
  }

  @IsTest
  static void retryDelayFollowsRetryAfterWithinLimits() {
    Assert.areEqual(1, ODGenerationService.retryDelayMinutes(null));
    Assert.areEqual(1, ODGenerationService.retryDelayMinutes(0));
    Assert.areEqual(1, ODGenerationService.retryDelayMinutes(30));
    Assert.areEqual(1, ODGenerationService.retryDelayMinutes(60));
    Assert.areEqual(2, ODGenerationService.retryDelayMinutes(61));
    Assert.areEqual(10, ODGenerationService.retryDelayMinutes(3600));
  }
}
