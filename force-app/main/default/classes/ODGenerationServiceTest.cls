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
}
