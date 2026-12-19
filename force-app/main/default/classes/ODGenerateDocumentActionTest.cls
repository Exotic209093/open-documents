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
        Assert.areEqual('Succeeded', o.status);
        Assert.isNull(o.errorCode);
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
      Assert.areEqual('Failed', failed.status);
      Assert.areEqual('TEMPLATE_NOT_FOUND', failed.errorCode);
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
  @IsTest
  static void passesWatermark() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Draft Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Draft Letter',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      ODGenerationService.rendererOverride = fake;
      ODGenerateDocumentAction.Input ok = new ODGenerateDocumentAction.Input();
      ok.templateId = t.Id;
      ok.recordId = a.Id;
      ok.watermark = ' DRAFT ';
      ODGenerateDocumentAction.Input tooLong = new ODGenerateDocumentAction.Input();
      tooLong.templateId = t.Id;
      tooLong.recordId = a.Id;
      tooLong.watermark = 'x'
        .repeat(ODGenerationService.MAX_WATERMARK_CHARS + 1);
      List<ODGenerateDocumentAction.Output> outs = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ ok, tooLong }
      );
      Assert.isTrue(outs[0].success, outs[0].message);
      Assert.areEqual(new List<String>{ 'DRAFT' }, fake.watermarks);
      Assert.isFalse(outs[1].success);
      Assert.areEqual('INVALID_REQUEST', outs[1].errorCode);
      Assert.isTrue(outs[1].message.contains('watermark'), outs[1].message);
    }
  }

  @IsTest
  static void overflowIsQueued() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      ODTestFactory.template('Overflow', 'Account', '<p>{{Name}}</p>');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.maxSyncDocuments = 1;
      List<ODGenerateDocumentAction.Input> inputs = new List<ODGenerateDocumentAction.Input>();
      for (Account a : accs) {
        ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
        i.templateName = 'Overflow';
        i.recordId = a.Id;
        inputs.add(i);
      }
      Test.startTest();
      List<ODGenerateDocumentAction.Output> outs = ODGenerateDocumentAction.generate(
        inputs
      );
      ODGenerationService.maxSyncDocuments = null;
      Test.stopTest();
      Assert.areEqual('Succeeded', outs[0].status);
      Assert.isNotNull(outs[0].contentDocumentId);
      for (Integer i = 1; i < outs.size(); i++) {
        Assert.isTrue(outs[i].success, outs[i].message);
        Assert.areEqual('Queued', outs[i].status);
        Assert.isNull(outs[i].errorCode);
        Assert.isNull(outs[i].contentDocumentId);
        Assert.isNotNull(outs[i].generationId);
      }
    }
  }

  @IsTest
  static void listsWarningsForAnInaccessibleField() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Phone' },
      null
    );
    Account a = new Account(
      Name = 'Hidden Co',
      Phone = '777',
      Description = 'secret',
      OwnerId = u.Id
    );
    insert a;
    System.runAs(ODTestFactory.adminUser()) {
      ODTestFactory.template(
        'Hidden field',
        'Account',
        '{{Name}} {{Phone}} [{{Description}}]'
      );
    }
    System.runAs(u) {
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
      i.templateName = 'Hidden field';
      i.recordId = a.Id;
      ODGenerateDocumentAction.Output o = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ i }
      )[0];
      Assert.areEqual('Succeeded', o.status, o.message);
      Assert.isNull(o.errorCode);
      String all = String.join(o.warnings, ' | ');
      Assert.isTrue(all.contains('Account.Description'), all);
      Assert.isFalse(all.contains('secret'));
    }
  }

  @IsTest
  static void passesCcAndBccAndFromAddressToTheEmail() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Cc Flow');
      insert a;
      ODTestFactory.template('Cc letter', 'Account', '<p>{{Name}}</p>');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
      ODEmailService.sender = f;
      ODSettings.testOverride = ODTestFactory.emailSettings(
        'billing@example.com',
        null,
        true,
        false
      );
      OrgWideEmailAddress billing = ODTestFactory.orgWide(
        'billing@example.com',
        true
      );
      ODEmailService.orgWideOverride = new List<OrgWideEmailAddress>{ billing };
      ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
      i.templateName = 'Cc letter';
      i.recordId = a.Id;
      i.emailTo = new List<String>{ 'flow@example.com' };
      i.emailCc = new List<String>{ 'manager@example.com' };
      i.emailBcc = new List<String>{ 'archive@example.com' };
      ODGenerateDocumentAction.Output o = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ i }
      )[0];
      Assert.isTrue(o.success && o.emailed, o.message);
      Assert.isTrue(
        o.message.contains(
          'Emailed to flow@example.com, manager@example.com and 1 BCC recipient from billing@example.com.'
        ),
        o.message
      );
      Messaging.SingleEmailMessage e = f.sent[0];
      Assert.areEqual(
        new List<String>{ 'flow@example.com' },
        e.getToAddresses()
      );
      Assert.areEqual(
        new List<String>{ 'manager@example.com' },
        e.getCcAddresses()
      );
      Assert.areEqual(
        new List<String>{ 'archive@example.com' },
        e.getBccAddresses()
      );
      Assert.areEqual(billing.Id, e.getOrgWideEmailAddressId());
    }
  }

  @IsTest
  static void automationSwitchStopsTheActionEmail() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Switched Flow');
      insert a;
      ODTestFactory.template('Switched letter', 'Account', '<p>{{Name}}</p>');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
      ODEmailService.sender = f;
      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        null,
        false,
        false
      );
      ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
      i.templateName = 'Switched letter';
      i.recordId = a.Id;
      i.emailTo = new List<String>{ 'agent@example.com' };
      ODGenerateDocumentAction.Output o = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ i }
      )[0];
      Assert.isTrue(o.success, 'the document is still generated');
      Assert.isNotNull(o.contentDocumentId);
      Assert.isFalse(o.emailed);
      Assert.isTrue(
        o.message.contains(ODEmailService.AUTOMATION_OFF),
        o.message
      );
      Assert.areEqual(0, f.calls);
    }
  }
}
