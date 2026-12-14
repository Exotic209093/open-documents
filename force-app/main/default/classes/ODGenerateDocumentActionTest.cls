@IsTest
private class ODGenerateDocumentActionTest {
  @IsTest
  static void generatesForTwoHundredRecordsInBulk() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(200);
      ODTestFactory.template('Invoice', 'Account', '<h1>{{Name}}</h1>');
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      ODGenerationService.rendererOverride = fake;
      List<ODGenerateDocumentAction.Input> inputs = new List<ODGenerateDocumentAction.Input>();
      for (Account a : accs) {
        ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
        i.templateName = 'Invoice';
        i.recordId = a.Id;
        inputs.add(i);
      }
      Test.startTest();
      List<ODGenerateDocumentAction.Output> outs = ODGenerateDocumentAction.generate(
        inputs
      );
      Test.stopTest();
      Assert.areEqual(200, outs.size());
      for (ODGenerateDocumentAction.Output o : outs) {
        Assert.isTrue(o.success, o.message);
        Assert.isNotNull(o.contentDocumentId);
        Assert.isNotNull(o.contentVersionId);
        Assert.isNotNull(o.generationId);
        Assert.isTrue(o.downloadUrl.contains(o.contentDocumentId));
      }
      Assert.areEqual(200, fake.calls);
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
  static void nativeRenderWithFileNameAndNoAttach() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Action Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
      i.templateId = t.Id;
      i.recordId = a.Id;
      i.fileName = 'Welcome';
      i.attachToRecord = false;
      ODGenerateDocumentAction.Output o = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ i }
      )[0];
      Assert.isTrue(o.success, o.message);
      ContentVersion cv = [
        SELECT PathOnClient, FirstPublishLocationId
        FROM ContentVersion
        WHERE Id = :o.contentVersionId
      ];
      Assert.areEqual('Welcome.pdf', cv.PathOnClient);
      Assert.areNotEqual(a.Id, cv.FirstPublishLocationId);

      ODGenerateDocumentAction.Input bad = new ODGenerateDocumentAction.Input();
      bad.templateName = 'Missing';
      bad.recordId = a.Id;
      ODGenerateDocumentAction.Output failed = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ bad }
      )[0];
      Assert.isFalse(failed.success);
      Assert.isTrue(failed.message.contains('was not found'));
    }
  }

  @IsTest
  static void generatesAndEmails() {
    if (!ODTestFactory.canSendEmail()) {
      // This org has email switched off (common in sandboxes). The switched-off path is
      // covered by ODEmailServiceTest.deliverabilityOffReturnsReadableMessage.
      return;
    }
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Flow Mail');
      insert a;
      ODTestFactory.template('Flow letter', 'Account', '<p>{{Name}}</p>');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
      i.templateName = 'Flow letter';
      i.recordId = a.Id;
      i.emailTo = new List<String>{ 'flow@example.com' };
      i.emailSubject = 'From Flow';
      i.emailBody = 'Body text';
      Test.startTest();
      ODGenerateDocumentAction.Output o = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ i }
      )[0];
      Integer invocations = Limits.getEmailInvocations();
      Test.stopTest();
      Assert.isTrue(o.success, o.message);
      Assert.isTrue(o.emailed, o.message);
      Assert.areEqual(1, invocations);
      Assert.isTrue(
        o.message.contains('Emailed to flow@example.com'),
        o.message
      );
    }
  }

  @IsTest
  static void passesLocaleAndLanguage() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Locale Co', AnnualRevenue = 1234);
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Locale Letter',
        'Account',
        '<p>{{number AnnualRevenue 2}}</p>'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerateDocumentAction.Input ok = new ODGenerateDocumentAction.Input();
      ok.templateId = t.Id;
      ok.recordId = a.Id;
      ok.locale = 'de_DE';
      ok.language = 'de';
      ODGenerateDocumentAction.Input bad = new ODGenerateDocumentAction.Input();
      bad.templateId = t.Id;
      bad.recordId = a.Id;
      bad.locale = 'not a locale';
      List<ODGenerateDocumentAction.Output> outs = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ ok, bad }
      );
      Assert.isTrue(outs[0].success, outs[0].message);
      Assert.isFalse(outs[1].success);
      Assert.isTrue(outs[1].message.contains('is not valid'), outs[1].message);
    }
  }
}
