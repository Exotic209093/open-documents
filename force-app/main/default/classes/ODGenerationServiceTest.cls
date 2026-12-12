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
      Document_Template__c broken = ODTestFactory.template(
        'Broken',
        'Account',
        '{{Name}}'
      );
      update new Document_Template_Version__c(
        Id = [
          SELECT Active_Version__c
          FROM Document_Template__c
          WHERE Id = :broken.Id
        ]
        .Active_Version__c,
        Body_Html__c = '{{#if Name}}'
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
      for (Integer i = 0; i < expected.size(); i++) {
        Assert.isFalse(rs[i].success, 'request ' + i);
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
      Assert.isNull(rs[4].contentDocumentId);
      Assert.isTrue(rs[4].success);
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
}
