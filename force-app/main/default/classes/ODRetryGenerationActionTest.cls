@IsTest
private class ODRetryGenerationActionTest {
  private static ODGenerationService.Request req(Id templateId, Id recordId) {
    ODGenerationService.Request r = new ODGenerationService.Request();
    r.templateId = templateId;
    r.recordId = recordId;
    return r;
  }

  private static Document_Generation__c row(Id generationId) {
    return [
      SELECT
        Id,
        Status__c,
        Error__c,
        Request_Json__c,
        Job_Id__c,
        Output_File_Id__c,
        Emailed_To__c
      FROM Document_Generation__c
      WHERE Id = :generationId
    ];
  }

  private static ODRetryGenerationAction.Input input(Id generationId) {
    ODRetryGenerationAction.Input i = new ODRetryGenerationAction.Input();
    i.generationId = generationId;
    return i;
  }

  @IsTest
  static void failedRowSucceedsOnRetryKeepingFileNameAndEmail() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Retry Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Retry',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      fake.fail = true;
      ODGenerationService.rendererOverride = fake;
      ODGenerationService.Request r = req(t.Id, a.Id);
      r.fileName = 'Retry Me';
      r.emailTo = new List<String>{ 'retry@example.com' };
      r.emailSubject = 'Your document';
      ODGenerationService.Result first = ODGenerationService.generate(r);
      Assert.isFalse(first.success);
      Document_Generation__c failed = row(first.generationId);
      Assert.areEqual('Failed', failed.Status__c);
      Assert.isNotNull(failed.Request_Json__c, 'a render failure is retryable');
      Assert.isTrue(failed.Request_Json__c.contains('Retry Me'));
      Assert.isTrue(failed.Request_Json__c.contains('retry@example.com'));
      Assert.isFalse(
        failed.Request_Json__c.contains('generationId'),
        failed.Request_Json__c
      );

      fake.fail = false;
      Test.startTest();
      List<ODRetryGenerationAction.Output> outs = ODRetryGenerationAction.retry(
        new List<ODRetryGenerationAction.Input>{ input(first.generationId) }
      );
      Test.stopTest();

      ODRetryGenerationAction.Output o = outs[0];
      Assert.isTrue(o.success, o.message);
      Assert.areNotEqual(
        first.generationId,
        o.generationId,
        'a finished row stays as it was; the retry is a new row'
      );
      Assert.isNotNull(o.contentDocumentId);
      Assert.isTrue(o.message.contains('Retry Me.pdf'), o.message);
      Document_Generation__c old = row(first.generationId);
      Assert.areEqual('Failed', old.Status__c);
      Assert.isNotNull(old.Error__c, 'the failed attempt keeps its error');
      Assert.isNull(old.Request_Json__c, 'retried once only');
      Document_Generation__c done = row(o.generationId);
      Assert.areEqual('Succeeded', done.Status__c);
      Assert.areEqual(
        String.valueOf(o.contentDocumentId),
        done.Output_File_Id__c
      );
      Assert.isNull(done.Request_Json__c, 'none once it succeeds');
      Assert.isNull(done.Error__c);
      ODGenerationService.Result again = ODGenerationService.retry(
        new List<Id>{ first.generationId }
      )[0];
      Assert.isFalse(again.success);
      Assert.isTrue(again.message.contains('already retried'), again.message);
      ContentVersion cv = [
        SELECT Title, PathOnClient, FirstPublishLocationId
        FROM ContentVersion
        WHERE Id = :o.contentVersionId
      ];
      Assert.areEqual('Retry Me', cv.Title);
      Assert.areEqual('Retry Me.pdf', cv.PathOnClient);
      Assert.areEqual(a.Id, cv.FirstPublishLocationId);
      if (ODTestFactory.canSendEmail()) {
        Assert.isTrue(o.emailed, o.message);
        Assert.areEqual('retry@example.com', done.Emailed_To__c);
      } else {
        // Email is switched off in this org: the send was still attempted and reported.
        Assert.isFalse(o.emailed);
        Assert.isTrue(o.message.contains('Email'), o.message);
      }
    }
  }

  @IsTest
  static void onlyRetryableRowsTheUserCanSeeAreRetried() {
    User admin = ODTestFactory.adminUser();
    User basic = ODTestFactory.basicUser();
    Id retryable;
    System.runAs(admin) {
      Account a = new Account(Name = 'Mixed');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Mixed',
        'Account',
        '{{Name}}'
      );
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      fake.fail = true;
      ODGenerationService.rendererOverride = fake;
      retryable = ODGenerationService.generate(req(t.Id, a.Id)).generationId;

      fake.fail = false;
      Id succeeded = ODGenerationService.generate(req(t.Id, a.Id)).generationId;
      // A request error (wrong record type) stores nothing.
      Id badRequest = ODGenerationService.generate(req(t.Id, t.Id))
        .generationId;
      Assert.isNull(row(badRequest).Request_Json__c);
      Assert.isNull(row(succeeded).Request_Json__c);

      List<ODGenerationService.Result> rs = ODGenerationService.retry(
        new List<Id>{
          succeeded,
          badRequest,
          null,
          ODTestFactory.fakeId(Document_Generation__c.SObjectType)
        }
      );
      Assert.areEqual(4, rs.size());
      for (ODGenerationService.Result r : rs) {
        Assert.isFalse(r.success, r.message);
      }
      Assert.isTrue(rs[0].message.contains('Only Failed'), rs[0].message);
      Assert.isTrue(rs[1].message.contains('can\'t be retried'), rs[1].message);
      Assert.isTrue(rs[2].message.contains('not found'), rs[2].message);
      Assert.isTrue(rs[3].message.contains('not found'), rs[3].message);
      Assert.areEqual('Succeeded', row(succeeded).Status__c);
      Assert.areEqual(0, ODGenerationService.retry(null).size());
    }
    System.runAs(basic) {
      // The admin's generation is private to them: user mode skips it.
      ODGenerationService.Result r = ODGenerationService.retry(
        new List<Id>{ retryable }
      )[0];
      Assert.isFalse(r.success);
      Assert.isTrue(r.message.contains('not found'), r.message);
    }
    System.runAs(admin) {
      Assert.areEqual('Failed', row(retryable).Status__c);
      List<ODGenerationService.Result> twice = ODGenerationService.retry(
        new List<Id>{ retryable, retryable }
      );
      Assert.isTrue(twice[0].success, twice[0].message);
      Assert.isFalse(twice[1].success);
      Assert.isTrue(
        twice[1].message.contains('already being retried'),
        twice[1].message
      );
    }
  }

  @IsTest
  static void queuedRowsKeepTheirRequestUntilTheJobFinishes() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Queued retry',
        'Account',
        '{{Name}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.maxSyncDocuments = 1;
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{
          req(t.Id, accs[0].Id),
          req(t.Id, accs[1].Id)
        }
      );
      ODGenerationService.maxSyncDocuments = null;
      Document_Generation__c queued = row(rs[1].generationId);
      Assert.areEqual('Queued', queued.Status__c);
      Assert.isNotNull(queued.Request_Json__c);
      Assert.isNotNull(queued.Job_Id__c, 'the job that will finish it');
      Assert.isNull(row(rs[0].generationId).Request_Json__c);

      // Its job is still pending, so it can't be retried yet.
      ODGenerationService.Result early = ODGenerationService.retry(
        new List<Id>{ queued.Id }
      )[0];
      Assert.isFalse(early.success);
      Assert.isTrue(early.message.contains('Queued'), early.message);
      Test.stopTest();

      Document_Generation__c done = row(queued.Id);
      Assert.areEqual('Succeeded', done.Status__c);
      Assert.isNull(done.Request_Json__c);
      Assert.isNull(done.Job_Id__c);
    }
  }

  @IsTest
  static void stuckQueuedRowIsRetriedThroughTheQuickAction() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Stuck');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Stuck',
        'Account',
        '{{Name}}'
      );
      ODGenerationService.Request stored = req(t.Id, a.Id);
      stored.fileName = 'Stuck file';
      Document_Generation__c g = new Document_Generation__c(
        Status__c = 'Queued',
        Renderer__c = 'Native',
        Record_Id__c = a.Id,
        Request_Json__c = JSON.serialize(stored, true)
      );
      insert g;
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.Result r = ODRetryGenerationAction.retryOne(g.Id);
      Assert.isTrue(r.success, r.message);
      Assert.isTrue(r.message.contains('Stuck file.pdf'), r.message);
      Assert.areEqual('Succeeded', row(g.Id).Status__c);

      try {
        ODRetryGenerationAction.retryOne(null);
        Assert.fail('a generation is required');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('Choose'), e.getMessage());
      }
      Assert.areEqual(0, ODRetryGenerationAction.retry(null).size());
    }
  }

  @IsTest
  static void usersCanReadButNotEditStoredRequests() {
    System.runAs(ODTestFactory.basicUser()) {
      Assert.isTrue(
        Schema.SObjectType.Document_Generation__c.fields.Request_Json__c.isAccessible()
      );
      Assert.isFalse(
        Schema.SObjectType.Document_Generation__c.fields.Request_Json__c.isUpdateable()
      );
      Assert.isFalse(
        Schema.SObjectType.Document_Generation__c.fields.Job_Id__c.isUpdateable()
      );
    }
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      t = ODTestFactory.template('User retry', 'Account', '{{Name}}');
    }
    System.runAs(ODTestFactory.basicUser()) {
      // The service still stores the request for the user's own failed generation.
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      fake.fail = true;
      ODGenerationService.rendererOverride = fake;
      Account mine = new Account(Name = 'Mine');
      insert mine;
      ODGenerationService.Result res = ODGenerationService.generate(
        req(t.Id, mine.Id)
      );
      Assert.isFalse(res.success);
      Assert.isNotNull(
        [
          SELECT Request_Json__c
          FROM Document_Generation__c
          WHERE Id = :res.generationId
          WITH USER_MODE
        ]
        .Request_Json__c
      );
    }
  }

  @IsTest
  static void unreadableStoredRequestsAreIgnored() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.isNull(ODGenerationService.parseRequest(null));
      Assert.isNull(ODGenerationService.parseRequest('not json'));
      Assert.isNull(ODGenerationService.parseRequest('{"fileName":"x"}'));
      Assert.isNotNull(
        ODGenerationService.parseRequest('{"templateName":"Quote"}')
      );
      Assert.isNull(ODGenerationService.jobId(null));
      Assert.isNull(
        ODGenerationService.jobId(new Document_Generation__c(Job_Id__c = 'x'))
      );
      Assert.areEqual(0, ODGenerationService.requeue(null));
    }
  }
}
