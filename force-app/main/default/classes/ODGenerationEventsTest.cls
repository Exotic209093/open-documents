@IsTest
private class ODGenerationEventsTest {
  private static ODGenerationService.Request req(Id templateId, Id recordId) {
    ODGenerationService.Request r = new ODGenerationService.Request();
    r.templateId = templateId;
    r.recordId = recordId;
    return r;
  }

  /** Published events by Generation_Id__c; fails on a duplicate. */
  private static Map<Id, Document_Generation_Event__e> byGeneration() {
    Map<Id, Document_Generation_Event__e> out = new Map<Id, Document_Generation_Event__e>();
    for (Document_Generation_Event__e e : ODGenerationEvents.published) {
      Id gid = (Id) e.Generation_Id__c;
      Assert.isFalse(out.containsKey(gid), 'one event per generation: ' + gid);
      out.put(gid, e);
    }
    return out;
  }

  private static void assertDelivered() {
    Test.getEventBus().deliver();
    for (Database.SaveResult sr : ODGenerationEvents.results) {
      Assert.isTrue(sr.isSuccess(), String.valueOf(sr.getErrors()));
    }
  }

  @IsTest
  static void oneEventPerSucceededOrFailedGenerationInBulk() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(200);
      Document_Template__c t = ODTestFactory.template(
        'Event Bulk',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Integer i = 0; i < accs.size(); i++) {
        // Every fourth request names a template that does not exist.
        ODGenerationService.Request r = req(t.Id, accs[i].Id);
        if (Math.mod(i, 4) == 0) {
          r.templateId = null;
          r.templateName = 'No such template';
        }
        reqs.add(r);
      }
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Integer publishCalls = Limits.getDmlStatements();
      assertDelivered();
      Test.stopTest();

      Assert.areEqual(200, ODGenerationEvents.published.size());
      Assert.isTrue(publishCalls < 10, 'bulk publish: ' + publishCalls);
      Map<Id, Document_Generation_Event__e> events = byGeneration();
      for (Integer i = 0; i < rs.size(); i++) {
        Document_Generation_Event__e e = events.get(rs[i].generationId);
        Assert.isNotNull(e, 'event for request ' + i);
        Assert.areEqual(String.valueOf(accs[i].Id), e.Record_Id__c);
        Assert.areEqual('Native', e.Renderer__c);
        if (Math.mod(i, 4) == 0) {
          Assert.areEqual('Failed', e.Status__c);
          Assert.isNull(e.Template_Id__c);
          Assert.isNull(e.Content_Document_Id__c);
          Assert.isTrue(e.Error__c.contains('was not found'), e.Error__c);
        } else {
          Assert.areEqual('Succeeded', e.Status__c);
          Assert.areEqual(String.valueOf(t.Id), e.Template_Id__c);
          Assert.areEqual(
            String.valueOf(rs[i].contentDocumentId),
            e.Content_Document_Id__c
          );
          Assert.isNull(e.Error__c);
        }
      }
    }
  }

  @IsTest
  static void queuedGenerationsPublishWhenTheJobFinishes() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(5);
      Document_Template__c t = ODTestFactory.template(
        'Event Queue',
        'Account',
        '{{Name}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.maxSyncDocuments = 2;
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        reqs.add(req(t.Id, a.Id));
      }
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Assert.areEqual(
        2,
        ODGenerationEvents.published.size(),
        'queued rows publish nothing yet'
      );
      ODGenerationService.maxSyncDocuments = null;
      Test.stopTest();
      assertDelivered();

      Map<Id, Document_Generation_Event__e> events = byGeneration();
      Assert.areEqual(5, events.size());
      for (ODGenerationService.Result r : rs) {
        Document_Generation_Event__e e = events.get(r.generationId);
        Assert.areEqual('Succeeded', e.Status__c);
        Assert.isNotNull(e.Content_Document_Id__c);
        Assert.areEqual(
          [
            SELECT Output_File_Id__c
            FROM Document_Generation__c
            WHERE Id = :r.generationId
          ]
          .Output_File_Id__c,
          e.Content_Document_Id__c
        );
      }
    }
  }

  @IsTest
  static void settingOffPublishesNothing() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Quiet Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Event Off',
        'Account',
        '{{Name}}'
      );
      ODSettings.testOverride = new Document_Settings__mdt(
        DeveloperName = 'Default',
        Hosted_Renderer_Enabled__c = false,
        Warn_On_Native_Fallback__c = true,
        Max_Child_Rows__c = 5000,
        Publish_Events__c = false
      );
      Assert.isFalse(ODSettings.publishEvents());
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      ODGenerationService.Result ok = ODGenerationService.generate(
        req(t.Id, a.Id)
      );
      ODGenerationService.Result bad = ODGenerationService.generate(
        req(null, a.Id)
      );
      Test.getEventBus().deliver();
      Test.stopTest();
      Assert.areEqual('Succeeded', ok.status);
      Assert.areEqual('Failed', bad.status);
      Assert.areEqual(0, ODGenerationEvents.published.size());
    }
  }

  @IsTest
  static void basicUserPublishes() {
    Account a;
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      t = ODTestFactory.template('Event User', 'Account', '{{Name}}');
    }
    User u = ODTestFactory.basicUser();
    a = new Account(Name = 'User Events', OwnerId = u.Id);
    insert a;
    System.runAs(u) {
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      ODGenerationService.Result r = ODGenerationService.generate(
        req(t.Id, a.Id)
      );
      assertDelivered();
      Test.stopTest();
      Assert.areEqual('Succeeded', r.status, r.message);
      Assert.areEqual(1, ODGenerationEvents.published.size());
      Assert.areEqual(1, ODGenerationEvents.results.size());
    }
  }

  @IsTest
  static void browserPathPublishesOnCompleteAndFail() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Browser Events');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Event Browser',
        'Account',
        '{{Name}}'
      );
      Test.startTest();
      Id done = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      ODGenerateController.CompleteResult cr = ODGenerateController.complete(
        done,
        'Browser.pdf',
        EncodingUtil.base64Encode(Blob.valueOf('%PDF-1.7 browser')),
        120,
        1
      );
      Id uploadedGen = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      ContentVersion cv = new ContentVersion(
        Title = 'Uploaded',
        PathOnClient = 'Uploaded.pdf',
        VersionData = Blob.valueOf('%PDF-1.7 uploaded')
      );
      insert cv;
      ODGenerateController.completeUploaded(uploadedGen, cv.Id, 200, 2);
      Id failed = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      ODGenerateController.fail(failed, 'Engine crashed');
      Id cancelled = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      ODGenerateController.fail(cancelled, 'Cancelled: dialog closed');
      assertDelivered();
      Test.stopTest();

      Map<Id, Document_Generation_Event__e> events = byGeneration();
      Assert.areEqual(3, events.size(), 'Cancelled publishes nothing');
      Assert.areEqual('Succeeded', events.get(done).Status__c);
      Assert.areEqual('In_Browser', events.get(done).Renderer__c);
      Assert.areEqual(String.valueOf(t.Id), events.get(done).Template_Id__c);
      Assert.areEqual(
        String.valueOf(cr.contentDocumentId),
        events.get(done).Content_Document_Id__c
      );
      Assert.areEqual('Succeeded', events.get(uploadedGen).Status__c);
      Assert.areEqual('Failed', events.get(failed).Status__c);
      Assert.areEqual('Engine crashed', events.get(failed).Error__c);
      Assert.isFalse(events.containsKey(cancelled));
    }
  }

  @IsTest
  static void forRowSkipsUnfinishedRowsAndCutsTheError() {
    System.runAs(ODTestFactory.adminUser()) {
      Id gid = ODTestFactory.fakeId(Document_Generation__c.SObjectType);
      Assert.isNull(
        ODGenerationEvents.forRow(
          new Document_Generation__c(Id = gid, Status__c = 'Queued'),
          null
        )
      );
      Assert.isNull(
        ODGenerationEvents.forRow(
          new Document_Generation__c(Id = gid, Status__c = 'Running'),
          null
        )
      );
      Assert.isNull(ODGenerationEvents.forRow(null, null));
      Document_Generation_Event__e e = ODGenerationEvents.forRow(
        new Document_Generation__c(
          Id = gid,
          Status__c = 'Failed',
          Error__c = 'x'.repeat(400),
          Output_File_Id__c = 'ignored'
        ),
        null
      );
      Assert.areEqual(255, e.Error__c.length());
      Assert.isNull(e.Content_Document_Id__c);
      ODGenerationEvents.publish(null);
      ODGenerationEvents.publish(
        new List<Document_Generation_Event__e>{ null }
      );
      Assert.areEqual(0, ODGenerationEvents.published.size());
    }
  }
}
