/** Email-only output (Output_Format__c EMAIL): the merged template is the email body, no File. */
@IsTest
private class ODEmailOnlyTest {
  private static Document_Template__c emailTemplate(String body) {
    Document_Template__c t = ODTestFactory.template(
      'Payment reminder',
      'Account',
      body
    );
    update new Document_Template__c(Id = t.Id, Output_Format__c = 'EMAIL');
    return t;
  }

  private static ODGenerationService.Request req(
    Id templateId,
    Id recordId,
    List<String> emailTo
  ) {
    ODGenerationService.Request r = new ODGenerationService.Request();
    r.templateId = templateId;
    r.recordId = recordId;
    r.emailTo = emailTo;
    return r;
  }

  @IsTest
  static void sendsTheMergedTemplateAsTheBodyWithNoFile() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Reminder Co');
      insert a;
      Document_Template__c t = emailTemplate(
        '<p>Dear {{Name}}, your invoice is due.</p>'
      );
      ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
      ODEmailService.sender = f;
      ODGenerationService.Request r = req(
        t.Id,
        a.Id,
        new List<String>{ 'ap@example.com' }
      );
      r.emailSubject = 'Invoice due';

      Test.startTest();
      ODGenerationService.Result res = ODGenerationService.generate(r);
      Test.stopTest();

      Assert.isTrue(res.success, res.message);
      Assert.isTrue(res.emailed, res.message);
      Assert.isNull(res.contentVersionId, 'no file');
      Assert.isTrue(res.message.startsWith('Generated the email'), res.message);
      Assert.areEqual(1, f.sent.size(), 'one message');
      Messaging.SingleEmailMessage m = f.sent[0];
      Assert.isTrue(
        m.getHtmlBody().contains('Dear Reminder Co, your invoice is due.'),
        m.getHtmlBody()
      );
      Assert.isTrue(
        m.getEntityAttachments() == null || m.getEntityAttachments().isEmpty(),
        'no attachment'
      );
      Assert.areEqual('Invoice due', m.getSubject());
      Assert.areEqual(0, [SELECT COUNT() FROM ContentVersion]);
      Document_Generation__c g = [
        SELECT
          Status__c,
          Output_Format__c,
          Output_File_Id__c,
          Renderer__c,
          Emailed_To__c,
          Emailed_At__c
        FROM Document_Generation__c
        WHERE Id = :res.generationId
      ];
      Assert.areEqual('Succeeded', g.Status__c);
      Assert.areEqual('EMAIL', g.Output_Format__c);
      Assert.isNull(g.Output_File_Id__c);
      Assert.isNull(g.Renderer__c, 'nothing was rendered');
      Assert.areEqual('ap@example.com', g.Emailed_To__c);
      Assert.isNotNull(g.Emailed_At__c);
    }
  }

  @IsTest
  static void formatEmailOnARequestMakesAnyHtmlTemplateEmailOnly() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Request Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
      ODEmailService.sender = f;
      ODGenerationService.Request r = req(
        t.Id,
        a.Id,
        new List<String>{ 'ap@example.com' }
      );
      r.format = 'email';
      ODGenerationService.Result res = ODGenerationService.generate(r);
      Assert.isTrue(res.success, res.message);
      Assert.areEqual(1, f.sent.size());
      Assert.isNotNull(f.sent[0].getSubject(), 'subject from the file name');
      Assert.areEqual(0, [SELECT COUNT() FROM ContentVersion]);
    }
  }

  @IsTest
  static void missingRecipientIsAReadableError() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Nobody Co');
      insert a;
      Document_Template__c t = emailTemplate('<p>{{Name}}</p>');
      ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
      ODEmailService.sender = f;
      ODGenerationService.Result res = ODGenerationService.generate(
        req(t.Id, a.Id, new List<String>{ ' ' })
      );
      Assert.isFalse(res.success);
      Assert.areEqual(ODGenerationService.ERR_INVALID_REQUEST, res.errorCode);
      Assert.areEqual(
        ODGenerationService.EMAIL_ONLY_NEEDS_RECIPIENT,
        res.message
      );
      Assert.areEqual(0, f.calls, 'nothing sent');
    }
  }

  @IsTest
  static void anEmailLimitFailureIsLoggedAsFailed() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Limit Co');
      insert a;
      Document_Template__c t = emailTemplate('<p>{{Name}}</p>');
      ODEmailService.sender = new ODTestFactory.FakeEmailSender();
      ODEmailService.deliverabilityOverride = ODEmailService.readable(
        new EmailException('SINGLE_EMAIL_LIMIT_EXCEEDED, limit exceeded')
      );
      ODGenerationService.Result res = ODGenerationService.generate(
        req(t.Id, a.Id, new List<String>{ 'ap@example.com' })
      );
      ODEmailService.deliverabilityOverride = null;

      Assert.isFalse(res.success, res.message);
      Assert.isFalse(res.emailed);
      Assert.areEqual(ODGenerationService.ERR_EMAIL_FAILED, res.errorCode);
      Assert.isTrue(res.message.contains('daily limit'), res.message);
      Document_Generation__c g = [
        SELECT Status__c, Error__c, Emailed_To__c
        FROM Document_Generation__c
        WHERE Id = :res.generationId
      ];
      Assert.areEqual('Failed', g.Status__c);
      Assert.isTrue(g.Error__c.contains('daily limit'), g.Error__c);
      Assert.isNull(g.Emailed_To__c);
    }
  }

  @IsTest
  static void warnsAboutImagesFromSalesforceFiles() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Logo Co');
      insert a;
      Document_Template__c t = emailTemplate(
        '<img src="/sfc/servlet.shepherd/version/download/068000000000001"/><p>{{Name}}</p>'
      );
      ODEmailService.sender = new ODTestFactory.FakeEmailSender();
      ODGenerationService.Result res = ODGenerationService.generate(
        req(t.Id, a.Id, new List<String>{ 'ap@example.com' })
      );
      Assert.isTrue(res.success, res.message);
      Assert.isTrue(
        res.warnings.contains(ODGenerationService.FILES_IMAGES_WARNING),
        String.valueOf(res.warnings)
      );
    }
  }

  @IsTest
  static void cardSendsThePreparedGenerationEvenWithAutomationOff() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Card Co');
      insert a;
      Document_Template__c t = emailTemplate('<p>Hello {{Name}}</p>');
      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        null,
        false,
        false
      );
      ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
      ODEmailService.sender = f;

      List<ODGenerateController.TemplateOption> options = ODGenerateController.getTemplates(
        a.Id
      );
      Assert.areEqual('EMAIL', options[0].outputFormat);
      Map<String, Object> prepared = ODGenerateController.prepare(t.Id, a.Id);
      Id generationId = (Id) prepared.get('generationId');
      Map<String, Object> defaults = ODGenerateController.getEmailDefaults(
        generationId
      );
      Assert.areEqual(
        'Payment reminder',
        defaults.get('subject'),
        'named after the template: there is no file'
      );

      String message = ODGenerateController.sendEmailOnly(
        generationId,
        new List<String>{ 'buyer@example.com' },
        new List<String>{ 'boss@example.com' },
        'Hello'
      );
      Assert.isTrue(message.startsWith('Generated the email'), message);
      Assert.areEqual(1, f.sent.size(), 'the user sends it, not automation');
      Assert.isTrue(f.sent[0].getHtmlBody().contains('Hello Card Co'));
      Document_Generation__c g = [
        SELECT Status__c, Output_Format__c, Emailed_To__c
        FROM Document_Generation__c
        WHERE Id = :generationId
      ];
      Assert.areEqual('Succeeded', g.Status__c);
      Assert.areEqual('EMAIL', g.Output_Format__c);
      Assert.isTrue(g.Emailed_To__c.contains('buyer@example.com'));
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM Document_Generation__c],
        'the prepared row is completed, not copied'
      );

      try {
        ODGenerateController.sendEmailOnly(
          generationId,
          new List<String>{ 'buyer@example.com' },
          null,
          'Again'
        );
        Assert.fail('a sent email is not sent twice from the same row');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('already sent'), e.getMessage());
      }
      Assert.areEqual(1, f.sent.size());
    }
  }

  @IsTest
  static void automationStillRespectsTheSwitch() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Flow Co');
      insert a;
      Document_Template__c t = emailTemplate('<p>{{Name}}</p>');
      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        null,
        false,
        false
      );
      ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
      ODEmailService.sender = f;
      ODGenerationService.Result res = ODGenerationService.generate(
        req(t.Id, a.Id, new List<String>{ 'ap@example.com' })
      );
      Assert.isFalse(res.success, 'nothing was delivered');
      Assert.areEqual(ODGenerationService.ERR_EMAIL_FAILED, res.errorCode);
      Assert.areEqual(0, f.calls);
    }
  }
}
