@IsTest
private class ODEmailDocumentActionTest {
  /** Generates without emailing, as a flow would before an approval. */
  private static ODGenerateDocumentAction.Output generate(
    String templateName,
    Id recordId
  ) {
    ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
    i.templateName = templateName;
    i.recordId = recordId;
    ODGenerateDocumentAction.Output o = ODGenerateDocumentAction.generate(
      new List<ODGenerateDocumentAction.Input>{ i }
    )[0];
    Assert.isTrue(o.success, o.message);
    Assert.isFalse(o.emailed);
    return o;
  }

  private static ODEmailDocumentAction.Input input(Id generationId) {
    ODEmailDocumentAction.Input i = new ODEmailDocumentAction.Input();
    i.generationId = generationId;
    i.emailTo = new List<String>{ 'approved@example.com' };
    return i;
  }

  @IsTest
  static void emailsAnExistingGenerationWithTemplateTexts() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Approved Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Approval quote',
        'Account',
        '<p>{{Name}}</p>'
      );
      t.Email_Subject__c = 'Quote for {{Name}}';
      t.Email_Body__c = '<p>Dear {{Name}}, your quote is attached.</p>';
      update t;
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerateDocumentAction.Output gen = generate('Approval quote', a.Id);

      Test.startTest();
      ODEmailDocumentAction.Output o = ODEmailDocumentAction.email(
        new List<ODEmailDocumentAction.Input>{ input(gen.generationId) }
      )[0];
      Integer invocations = Limits.getEmailInvocations();
      Test.stopTest();

      ODEmailService.Message m = ODEmailDocumentAction.lastMessages[0];
      Assert.areEqual(gen.contentVersionId, m.contentVersionId);
      Assert.areEqual('Quote for Approved Co', m.subject);
      Assert.isTrue(m.htmlBody.contains('Dear Approved Co'), m.htmlBody);
      Assert.areEqual(a.Id, m.whatId);
      Assert.areEqual(gen.generationId, m.generationId);
      if (!ODTestFactory.canSendEmail()) {
        // Email is switched off in this org; the readable failure is still returned.
        Assert.isFalse(o.success);
        Assert.isNotNull(o.message);
        return;
      }
      Assert.isTrue(o.success, o.message);
      Assert.areEqual(1, invocations);
      Assert.areEqual(new List<String>{ 'approved@example.com' }, o.recipients);
      Document_Generation__c g = [
        SELECT Emailed_To__c, Emailed_At__c
        FROM Document_Generation__c
        WHERE Id = :gen.generationId
      ];
      Assert.areEqual('approved@example.com', g.Emailed_To__c);
      Assert.isNotNull(g.Emailed_At__c);
    }
  }

  @IsTest
  static void explicitSubjectBodyAndCcWin() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Explicit Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Explicit',
        'Account',
        '<p>{{Name}}</p>'
      );
      t.Email_Subject__c = 'Template subject {{Name}}';
      update t;
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerateDocumentAction.Output gen = generate('Explicit', a.Id);
      ODEmailDocumentAction.Input i = input(gen.generationId);
      i.emailCc = new List<String>{ 'manager@example.com' };
      i.emailSubject = 'Approved: your quote';
      i.emailBody = 'Signed off.';
      ODEmailDocumentAction.Output o = ODEmailDocumentAction.email(
        new List<ODEmailDocumentAction.Input>{ i }
      )[0];
      ODEmailService.Message m = ODEmailDocumentAction.lastMessages[0];
      Assert.areEqual('Approved: your quote', m.subject);
      Assert.areEqual('Signed off.', m.htmlBody);
      Assert.areEqual(new List<String>{ 'manager@example.com' }, m.ccAddresses);
      if (ODTestFactory.canSendEmail()) {
        Assert.isTrue(o.success, o.message);
        Assert.areEqual(
          new List<String>{ 'approved@example.com', 'manager@example.com' },
          o.recipients
        );
      }
    }
  }

  @IsTest
  static void noTemplateTextsFallBackToFileName() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Plain Co');
      insert a;
      ODTestFactory.template('Plain', 'Account', '<p>{{Name}}</p>');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerateDocumentAction.Output gen = generate('Plain', a.Id);
      ODEmailService.deliverabilityOverride = 'Email is off.';
      ODEmailDocumentAction.Output o = ODEmailDocumentAction.email(
        new List<ODEmailDocumentAction.Input>{ input(gen.generationId) }
      )[0];
      ODEmailService.deliverabilityOverride = null;
      Assert.isFalse(o.success);
      Assert.areEqual('Email is off.', o.message);
      Assert.areEqual(0, Limits.getEmailInvocations());
      ODEmailService.Message m = ODEmailDocumentAction.lastMessages[0];
      ContentVersion cv = [
        SELECT Title
        FROM ContentVersion
        WHERE Id = :gen.contentVersionId
      ];
      Assert.areEqual(cv.Title, m.subject);
      Assert.isNull(m.htmlBody);
    }
  }

  @IsTest
  static void bulkSendsInOneInvocation() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(10);
      Document_Template__c t = ODTestFactory.template(
        'Bulk',
        'Account',
        '<p>{{Name}}</p>'
      );
      t.Email_Subject__c = 'Document for {{Name}}';
      update t;
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<ODGenerateDocumentAction.Input> gens = new List<ODGenerateDocumentAction.Input>();
      for (Account a : accs) {
        ODGenerateDocumentAction.Input gi = new ODGenerateDocumentAction.Input();
        gi.templateName = 'Bulk';
        gi.recordId = a.Id;
        gens.add(gi);
      }
      List<ODEmailDocumentAction.Input> inputs = new List<ODEmailDocumentAction.Input>();
      for (
        ODGenerateDocumentAction.Output g : ODGenerateDocumentAction.generate(
          gens
        )
      ) {
        Assert.isTrue(g.success, g.message);
        inputs.add(input(g.generationId));
      }

      Test.startTest();
      Integer queries = Limits.getQueries();
      List<ODEmailDocumentAction.Output> outs = ODEmailDocumentAction.email(
        inputs
      );
      Integer used = Limits.getQueries() - queries;
      Integer invocations = Limits.getEmailInvocations();
      Test.stopTest();

      Assert.areEqual(10, outs.size());
      Assert.isTrue(used <= 10, 'Queries used: ' + used);
      Assert.areEqual(10, ODEmailDocumentAction.lastMessages.size());
      for (Integer k = 0; k < accs.size(); k++) {
        Assert.areEqual(
          'Document for ' + accs[k].Name,
          ODEmailDocumentAction.lastMessages[k].subject
        );
      }
      // All messages go out in one sendEmail call, or none do when the org's daily
      // single-email capacity (15 in a Developer Edition) can't take them all.
      Assert.areEqual(outs[0].success ? 1 : 0, invocations, outs[0].message);
      for (ODEmailDocumentAction.Output o : outs) {
        Assert.areEqual(outs[0].success, o.success, o.message);
        Assert.areEqual(outs[0].message.left(30), o.message.left(30));
      }
    }
  }

  @IsTest
  static void readableErrorsWithoutAFile() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Pending Co');
      insert a;
      Document_Generation__c queued = new Document_Generation__c(
        Record_Id__c = a.Id,
        Status__c = 'Queued',
        Renderer__c = 'Native'
      );
      Document_Generation__c prepared = new Document_Generation__c(
        Record_Id__c = a.Id,
        Status__c = 'Prepared',
        Renderer__c = 'In_Browser'
      );
      Document_Generation__c failed = new Document_Generation__c(
        Record_Id__c = a.Id,
        Status__c = 'Failed',
        Renderer__c = 'Native'
      );
      Document_Generation__c cancelled = new Document_Generation__c(
        Record_Id__c = a.Id,
        Status__c = 'Cancelled',
        Renderer__c = 'Native'
      );
      insert new List<Document_Generation__c>{
        queued,
        failed,
        cancelled,
        prepared
      };
      ODEmailDocumentAction.Input blankId = input(null);
      List<ODEmailDocumentAction.Output> outs = ODEmailDocumentAction.email(
        new List<ODEmailDocumentAction.Input>{
          input(queued.Id),
          input(failed.Id),
          input(cancelled.Id),
          input(ODTestFactory.fakeId(Document_Generation__c.SObjectType)),
          blankId,
          input(prepared.Id)
        }
      );
      Assert.areEqual(6, outs.size());
      for (ODEmailDocumentAction.Output o : outs) {
        Assert.isFalse(o.success);
        Assert.isTrue(o.recipients.isEmpty());
      }
      Assert.isTrue(outs[0].message.contains('still being generated'));
      Assert.isTrue(outs[1].message.contains('failed'));
      Assert.isTrue(outs[2].message.contains('no file'));
      Assert.isTrue(outs[3].message.contains('not found'));
      Assert.isTrue(outs[4].message.contains('not found'));
      Assert.isTrue(outs[5].message.contains('still being generated'));
      Assert.isTrue(outs[5].message.contains('Prepared'), outs[5].message);
      Assert.areEqual(0, Limits.getEmailInvocations());
      Assert.areEqual(
        0,
        ODEmailDocumentAction.email(new List<ODEmailDocumentAction.Input>())
          .size()
      );
    }
  }

  @IsTest
  static void otherUsersGenerationsStayPrivate() {
    Id generationId;
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Private Co');
      insert a;
      ODTestFactory.template('Private', 'Account', '<p>{{Name}}</p>');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      generationId = generate('Private', a.Id).generationId;
    }
    System.runAs(ODTestFactory.basicUser()) {
      ODEmailDocumentAction.Output o = ODEmailDocumentAction.email(
        new List<ODEmailDocumentAction.Input>{ input(generationId) }
      )[0];
      Assert.isFalse(o.success);
      Assert.isTrue(o.message.contains('not found'), o.message);
    }
  }

  @IsTest
  static void bccAndTheAutomationSwitchApply() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Bcc Approved');
      insert a;
      ODTestFactory.template('Bcc quote', 'Account', '<p>{{Name}}</p>');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerateDocumentAction.Output gen = generate('Bcc quote', a.Id);
      ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
      ODEmailService.sender = f;

      ODEmailDocumentAction.Input inp = input(gen.generationId);
      inp.emailBcc = new List<String>{ 'audit@example.com' };
      ODEmailDocumentAction.Output o = ODEmailDocumentAction.email(
        new List<ODEmailDocumentAction.Input>{ inp }
      )[0];
      Assert.isTrue(o.success, o.message);
      Assert.areEqual(new List<String>{ 'approved@example.com' }, o.recipients);
      Assert.areEqual(
        'approved@example.com',
        [
          SELECT Emailed_To__c
          FROM Document_Generation__c
          WHERE Id = :gen.generationId
        ]
        .Emailed_To__c
      );
      Assert.areEqual(
        new List<String>{ 'audit@example.com' },
        f.sent[0].getBccAddresses()
      );
      Assert.isTrue(ODEmailDocumentAction.lastMessages[0].fromAutomation);

      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        null,
        false,
        false
      );
      o = ODEmailDocumentAction.email(
        new List<ODEmailDocumentAction.Input>{ input(gen.generationId) }
      )[0];
      Assert.isFalse(o.success);
      Assert.areEqual(ODEmailService.AUTOMATION_OFF, o.message);
      Assert.areEqual(1, f.calls, 'nothing more was sent');
    }
  }
}
