@IsTest
private class ODGenerationStatusRestTest {
  private static Map<String, Object> get(String tail) {
    RestRequest req = new RestRequest();
    req.requestURI = '/services/apexrest/opendocs/v1/generations/' + tail;
    req.httpMethod = 'GET';
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODGenerationStatusRest.getGeneration();
    Map<String, Object> out = (Map<String, Object>) JSON.deserializeUntyped(
      RestContext.response.responseBody.toString()
    );
    out.put('_status', RestContext.response.statusCode);
    return out;
  }

  @IsTest
  static void returnsSucceededQueuedAndFailedRows() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Status Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Status Doc',
        'Account',
        '{{Name}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.Request r = new ODGenerationService.Request();
      r.templateId = t.Id;
      r.recordId = a.Id;
      ODGenerationService.Result done = ODGenerationService.generate(r);
      Assert.areEqual('Succeeded', done.status, done.message);
      Datetime emailedAt = Datetime.now();
      update new Document_Generation__c(
        Id = done.generationId,
        Emailed_To__c = 'pat@example.com',
        Emailed_At__c = emailedAt
      );

      Map<String, Object> ok = get(done.generationId);
      Assert.areEqual(200, ok.get('_status'), String.valueOf(ok));
      Assert.areEqual(
        String.valueOf(done.generationId),
        ok.get('generationId')
      );
      Assert.areEqual('Succeeded', ok.get('status'));
      Assert.areEqual('Native', ok.get('renderer'));
      Assert.areEqual(done.durationMs, ok.get('durationMs'));
      Assert.areEqual(
        String.valueOf(done.contentDocumentId),
        ok.get('contentDocumentId')
      );
      Assert.areEqual(
        String.valueOf(done.contentVersionId),
        ok.get('contentVersionId')
      );
      Assert.areEqual(done.downloadUrl, ok.get('downloadUrl'));
      Assert.areEqual('pat@example.com', ok.get('emailedTo'));
      Assert.isNotNull(ok.get('emailedAt'));
      Assert.isTrue(ok.containsKey('error'), 'every key is present');
      Assert.isNull(ok.get('error'));

      Document_Generation__c queued = new Document_Generation__c(
        Record_Id__c = String.valueOf(a.Id),
        Renderer__c = 'Native',
        Status__c = 'Queued'
      );
      Document_Generation__c failed = new Document_Generation__c(
        Record_Id__c = String.valueOf(a.Id),
        Renderer__c = 'Hosted',
        Status__c = 'Failed',
        Error__c = 'Renderer unavailable'
      );
      insert new List<Document_Generation__c>{ queued, failed };

      Map<String, Object> q = get(queued.Id);
      Assert.areEqual(200, q.get('_status'));
      Assert.areEqual('Queued', q.get('status'));
      Assert.isNull(q.get('contentDocumentId'));
      Assert.isNull(q.get('contentVersionId'));
      Assert.isNull(q.get('downloadUrl'));

      Map<String, Object> f = get(failed.Id);
      Assert.areEqual(200, f.get('_status'));
      Assert.areEqual('Failed', f.get('status'));
      Assert.areEqual('Hosted', f.get('renderer'));
      Assert.areEqual('Renderer unavailable', f.get('error'));
    }
  }

  @IsTest
  static void anotherUsersPrivateRowIsNotFound() {
    User owner = ODTestFactory.basicUser();
    User other = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      null,
      null
    );
    Document_Generation__c mine = new Document_Generation__c(
      Renderer__c = 'Native',
      Status__c = 'Failed',
      Error__c = 'private'
    );
    System.runAs(owner) {
      insert mine;
      Assert.areEqual(200, get(mine.Id).get('_status'), 'the owner sees it');
    }
    System.runAs(other) {
      Map<String, Object> res = get(mine.Id);
      Assert.areEqual(404, res.get('_status'), String.valueOf(res));
      Assert.areEqual('GENERATION_NOT_FOUND', res.get('errorCode'));
      Assert.isFalse(String.valueOf(res).contains('private'));
    }
  }

  @IsTest
  static void rejectsIdsThatAreNotGenerations() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> blank = get('');
      Assert.areEqual(400, blank.get('_status'));
      Assert.areEqual('INVALID_REQUEST', blank.get('errorCode'));
      Assert.areEqual(400, get('not-an-id').get('_status'));
      Assert.areEqual(
        400,
        get(ODTestFactory.fakeId(Account.SObjectType)).get('_status')
      );
      Map<String, Object> missing = get(
        ODTestFactory.fakeId(Document_Generation__c.SObjectType)
      );
      Assert.areEqual(404, missing.get('_status'));
      Assert.areEqual('GENERATION_NOT_FOUND', missing.get('errorCode'));
    }
  }
}
