@IsTest
private class ODEmailServiceTest {
  private static ContentVersion file(Id recordId) {
    ContentVersion cv = new ContentVersion(
      Title = 'Quote 1',
      PathOnClient = 'Quote 1.pdf',
      VersionData = Blob.valueOf('%PDF-1.7 quote'),
      FirstPublishLocationId = recordId
    );
    insert cv;
    return [
      SELECT Id, ContentDocumentId
      FROM ContentVersion
      WHERE Id = :cv.Id
    ];
  }

  @IsTest
  static void sendsAttachmentAndLogsOnGeneration() {
    if (!ODTestFactory.canSendEmail()) {
      // This org has email switched off (common in sandboxes). The switched-off path is
      // covered by ODEmailServiceTest.deliverabilityOffReturnsReadableMessage.
      return;
    }
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Mail Co');
      insert a;
      ContentVersion cv = file(a.Id);
      Document_Generation__c g = new Document_Generation__c(
        Record_Id__c = a.Id,
        Status__c = 'Succeeded',
        Renderer__c = 'Native',
        Output_File_Id__c = cv.ContentDocumentId
      );
      insert g;

      Test.startTest();
      ODEmailService.Result r = ODEmailService.send(
        cv.Id,
        new List<String>{
          'jane@example.com, JANE@example.com',
          ' ',
          'joe@example.com'
        },
        new List<String>{ 'boss@example.com' },
        'Your quote',
        'Hello\nWorld',
        a.Id
      );
      Integer invocations = Limits.getEmailInvocations();
      Test.stopTest();

      Assert.isTrue(r.success, r.message);
      Assert.areEqual(1, invocations);
      Assert.areEqual(
        new List<String>{
          'jane@example.com',
          'joe@example.com',
          'boss@example.com'
        },
        r.recipients
      );
      Assert.isTrue(
        r.message.startsWith('Emailed to jane@example.com'),
        r.message
      );
      g = [
        SELECT Emailed_To__c, Emailed_At__c
        FROM Document_Generation__c
        WHERE Id = :g.Id
      ];
      Assert.areEqual(
        'jane@example.com, joe@example.com, boss@example.com',
        g.Emailed_To__c
      );
      Assert.isNotNull(g.Emailed_At__c);
    }
  }

  @IsTest
  static void sendAllUsesOneInvocationForManyMessages() {
    if (!ODTestFactory.canSendEmail()) {
      // This org has email switched off (common in sandboxes). The switched-off path is
      // covered by ODEmailServiceTest.deliverabilityOffReturnsReadableMessage.
      return;
    }
    System.runAs(ODTestFactory.adminUser()) {
      Contact c = new Contact(LastName = 'Person', Email = 'p@example.com');
      insert c;
      List<ODEmailService.Message> msgs = new List<ODEmailService.Message>();
      for (Integer i = 0; i < 3; i++) {
        ODEmailService.Message m = new ODEmailService.Message();
        m.contentVersionId = file(c.Id).Id;
        m.toAddresses = new List<String>{ 'to' + i + '@example.com' };
        m.htmlBody = '<p>Hi</p><script>alert(1)</script>';
        m.whatId = c.Id; // a person: used as a recipient context only, not as whatId
        msgs.add(m);
      }
      Test.startTest();
      List<ODEmailService.Result> rs = ODEmailService.sendAll(msgs);
      Integer invocations = Limits.getEmailInvocations();
      Test.stopTest();
      Assert.areEqual(1, invocations);
      for (ODEmailService.Result r : rs) {
        Assert.isTrue(r.success, r.message);
      }
      Assert.areEqual(0, ODEmailService.sendAll(null).size());
    }
  }

  @IsTest
  static void validatesBeforeSending() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Invalid Co');
      insert a;
      Id cvId = file(a.Id).Id;
      List<String> tooMany = new List<String>();
      for (Integer i = 0; i <= ODEmailService.MAX_TO; i++) {
        tooMany.add('u' + i + '@example.com');
      }
      List<String> tooManyCc = new List<String>();
      for (Integer i = 0; i <= ODEmailService.MAX_CC; i++) {
        tooManyCc.add('c' + i + '@example.com');
      }
      Map<String, ODEmailService.Message> cases = new Map<String, ODEmailService.Message>{
        'There is no file' => msg(
          null,
          new List<String>{ 'a@example.com' },
          null
        ),
        'not found' => msg(
          ODTestFactory.fakeId(ContentVersion.SObjectType),
          new List<String>{ 'a@example.com' },
          null
        ),
        'at least one' => msg(cvId, new List<String>{ ' ' }, null),
        'at most 100' => msg(cvId, tooMany, null),
        'at most 25' => msg(
          cvId,
          new List<String>{ 'a@example.com' },
          tooManyCc
        ),
        '"bad" is not' => msg(cvId, new List<String>{ 'bad' }, null),
        '"worse@" is not' => msg(
          cvId,
          new List<String>{ 'a@example.com' },
          new List<String>{ 'worse@' }
        )
      };
      List<String> keys = new List<String>(cases.keySet());
      List<ODEmailService.Message> msgs = new List<ODEmailService.Message>();
      for (String k : keys) {
        msgs.add(cases.get(k));
      }
      msgs.add(null);
      List<ODEmailService.Result> rs = ODEmailService.sendAll(msgs);
      for (Integer i = 0; i < keys.size(); i++) {
        Assert.isFalse(rs[i].success);
        Assert.isTrue(
          rs[i].message.contains(keys[i]),
          keys[i] + ' -> ' + rs[i].message
        );
      }
      Assert.isFalse(rs[keys.size()].success);
      Assert.areEqual(
        0,
        Limits.getEmailInvocations(),
        'nothing valid, nothing sent'
      );
    }
  }

  private static ODEmailService.Message msg(
    Id cvId,
    List<String> to,
    List<String> cc
  ) {
    ODEmailService.Message m = new ODEmailService.Message();
    m.contentVersionId = cvId;
    m.toAddresses = to;
    m.ccAddresses = cc;
    return m;
  }

  @IsTest
  static void deliverabilityOffReturnsReadableMessage() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Off Co');
      insert a;
      Id cvId = file(a.Id).Id;
      ODEmailService.deliverabilityOverride = ODEmailService.readable(
        new EmailException('The organization is not permitted to send email')
      );
      ODEmailService.Result r = ODEmailService.send(
        cvId,
        new List<String>{ 'a@example.com' },
        null,
        null,
        null,
        a.Id
      );
      Assert.isFalse(r.success);
      Assert.isTrue(r.message.contains('Deliverability'), r.message);
      Assert.areEqual(0, Limits.getEmailInvocations());
      Assert.isFalse(ODEmailService.deliverabilityEnabled());
      ODEmailService.deliverabilityOverride = null;
      Assert.areEqual(
        ODTestFactory.canSendEmail(),
        ODEmailService.deliverabilityEnabled()
      );
    }
  }

  @IsTest
  static void readableMessagesAndBodies() {
    Assert.isTrue(
      ODEmailService.readable(
          new EmailException(
            'NO_MASS_MAIL_PERMISSION, Single email is not enabled'
          )
        )
        .contains('Deliverability')
    );
    Assert.isTrue(
      ODEmailService.readable(new EmailException('Email limit exceeded'))
        .contains('daily limit')
    );
    Assert.areEqual(
      'The email was not sent: boom',
      ODEmailService.readable(new CalloutException('boom'))
    );
    Assert.areEqual('a<br>b', ODEmailService.htmlBody('a\r\nb'));
    Assert.isTrue(ODEmailService.htmlBody(' ').contains('attached'));
    Assert.areEqual(
      '<p>x</p>',
      ODEmailService.htmlBody('<p onclick="x()">x</p>')
    );
  }

  @IsTest
  static void bodiesLoseScriptHiddenFromASinglePass() {
    System.runAs(ODTestFactory.adminUser()) {
      String body = ODEmailService.htmlBody(
        '<p>Hi</p><scr<script>ipt>alert(1)</scr<script>ipt>' +
        '<img/onerror=alert(1) src=x><a href="java&#x09;script:alert(1)">l</a>'
      );
      Assert.isTrue(body.startsWith('<p>Hi</p>'), body);
      Assert.isFalse(body.containsIgnoreCase('<script'), body);
      Assert.isFalse(body.containsIgnoreCase('onerror'), body);
      Assert.isTrue(body.contains('<a href="#">l</a>'), body);

      // A merged email body: a field value can't make a link run script.
      Account a = new Account(
        Name = 'Link Co',
        Website = 'javascript:alert(document.domain)'
      );
      insert a;
      ODMergeService.Source src = new ODMergeService.Source();
      src.rootObject = 'Account';
      src.templateName = 'Body';
      src.bodyHtml = '<p>{{Name}}</p>';
      ODMergeService.Shared s = ODMergeService.mergeShared(
        new List<ODMergeService.Source>{ src },
        new List<Id>{ a.Id },
        null,
        new Map<String, String>{
          'body' => '<p><a href="{{Website}}">{{Name}}</a></p>'
        }
      );
      Assert.areEqual(
        '<p><a href="#">Link Co</a></p>',
        ODEmailService.htmlBody(s.texts.get(a.Id).get('body'))
      );
    }
  }

  @IsTest
  static void transactionEmailLimitIsReported() {
    if (!ODTestFactory.canSendEmail()) {
      // This org has email switched off (common in sandboxes). The switched-off path is
      // covered by ODEmailServiceTest.deliverabilityOffReturnsReadableMessage.
      return;
    }
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Limit Co');
      insert a;
      Id cvId = file(a.Id).Id;
      Test.startTest();
      Integer limitCount = Limits.getLimitEmailInvocations();
      for (Integer i = 0; i < limitCount; i++) {
        ODEmailService.Result ok = ODEmailService.send(
          cvId,
          new List<String>{ 'n' + i + '@example.com' },
          null,
          'S',
          'B',
          a.Id
        );
        Assert.isTrue(ok.success, ok.message);
      }
      ODEmailService.Result r = ODEmailService.send(
        cvId,
        new List<String>{ 'over@example.com' },
        null,
        'S',
        'B',
        a.Id
      );
      Test.stopTest();
      Assert.isFalse(r.success);
      Assert.isTrue(r.message.contains('already sent'), r.message);
      Assert.areEqual(limitCount, Limits.getLimitEmailInvocations());
    }
  }

  // ------------------------------------------------- from address, BCC, activity, safeguards

  private static ODTestFactory.FakeEmailSender fakeSender() {
    ODTestFactory.FakeEmailSender f = new ODTestFactory.FakeEmailSender();
    ODEmailService.sender = f;
    return f;
  }

  private static ODEmailService.Message msgTo(Id cvId, Id whatId, String to) {
    ODEmailService.Message m = new ODEmailService.Message();
    m.contentVersionId = cvId;
    m.toAddresses = new List<String>{ to };
    m.whatId = whatId;
    return m;
  }

  @IsTest
  static void sendsFromAVerifiedOrgWideAddress() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'From Co');
      insert a;
      ContentVersion cv = file(a.Id);
      Document_Template__c t = ODTestFactory.template(
        'From template',
        'Account',
        '{{Name}}'
      );
      update new Document_Template__c(
        Id = t.Id,
        Email_From_Address__c = 'sales@example.com'
      );
      Id versionId = [
        SELECT Active_Version__c
        FROM Document_Template__c
        WHERE Id = :t.Id
      ]
      .Active_Version__c;
      Document_Generation__c g = new Document_Generation__c(
        Record_Id__c = a.Id,
        Status__c = 'Succeeded',
        Renderer__c = 'Native',
        Template_Version__c = versionId,
        Output_File_Id__c = cv.ContentDocumentId
      );
      insert g;
      ODSettings.testOverride = ODTestFactory.emailSettings(
        'billing@example.com',
        null,
        true,
        false
      );
      OrgWideEmailAddress billing = ODTestFactory.orgWide(
        'Billing@Example.com',
        true
      );
      OrgWideEmailAddress sales = ODTestFactory.orgWide(
        'sales@example.com',
        true
      );
      sales.Id = Id.valueOf(String.valueOf(billing.Id).left(14) + '1');
      ODEmailService.orgWideOverride = new List<OrgWideEmailAddress>{
        billing,
        sales
      };
      ODTestFactory.FakeEmailSender f = fakeSender();

      // No generation: the settings default applies. With a generation: its template's address.
      ODEmailService.Message plain = msgTo(cv.Id, a.Id, 'jane@example.com');
      ODEmailService.Message logged = msgTo(cv.Id, a.Id, 'joe@example.com');
      logged.generationId = g.Id;
      List<ODEmailService.Result> rs = ODEmailService.sendAll(
        new List<ODEmailService.Message>{ plain, logged }
      );

      Assert.areEqual(1, f.calls);
      Assert.isTrue(rs[0].success, rs[0].message);
      Assert.areEqual(
        'Emailed to jane@example.com from Billing@Example.com.',
        rs[0].message
      );
      Assert.areEqual(billing.Id, f.sent[0].getOrgWideEmailAddressId());
      Assert.areEqual(sales.Id, f.sent[1].getOrgWideEmailAddressId());
      Assert.isTrue(rs[1].message.contains('from sales@example.com'));
      ODEmailService.FromLine own = ODEmailService.fromLineFor(g.Id);
      Assert.areEqual('sales@example.com', own.address);
      Assert.isNull(own.problem);
      Assert.areEqual(
        'Billing@Example.com',
        ODEmailService.fromLineFor(null).address,
        'the org-wide row\'s own spelling'
      );
      Assert.areEqual(
        'joe@example.com',
        [SELECT Emailed_To__c FROM Document_Generation__c WHERE Id = :g.Id]
        .Emailed_To__c
      );
    }
  }

  @IsTest
  static void unknownOrUnverifiedAddressFallsBackToTheUser() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Fallback Co');
      insert a;
      Id cvId = file(a.Id).Id;
      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        null,
        true,
        false
      );
      ODEmailService.orgWideOverride = new List<OrgWideEmailAddress>{
        ODTestFactory.orgWide('pending@example.com', false)
      };
      ODTestFactory.FakeEmailSender f = fakeSender();
      ODEmailService.Message unknown = msgTo(cvId, a.Id, 'a@example.com');
      unknown.fromAddress = 'nobody@example.com';
      ODEmailService.Message unverified = msgTo(cvId, a.Id, 'b@example.com');
      unverified.fromAddress = 'pending@example.com';
      ODEmailService.Message own = msgTo(cvId, a.Id, 'c@example.com');
      List<ODEmailService.Result> rs = ODEmailService.sendAll(
        new List<ODEmailService.Message>{ unknown, unverified, own }
      );
      for (ODEmailService.Result r : rs) {
        Assert.isTrue(r.success, r.message);
      }
      for (Messaging.SingleEmailMessage e : f.sent) {
        Assert.isNull(e.getOrgWideEmailAddressId());
      }
      Assert.areEqual(
        'Emailed to a@example.com. The org-wide address "nobody@example.com" is not an Org-Wide Email Address in this org, so the email was sent from your own address.',
        rs[0].message
      );
      Assert.isTrue(rs[1].message.contains('is not verified yet'));
      Assert.areEqual('Emailed to c@example.com.', rs[2].message);

      // The composer's From line reports the same problem before sending.
      ODSettings.testOverride = ODTestFactory.emailSettings(
        'pending@example.com',
        null,
        true,
        false
      );
      ODEmailService.FromLine pending = ODEmailService.fromLineFor(null);
      Assert.isNull(pending.address);
      Assert.areEqual(
        '"pending@example.com" is not verified yet',
        pending.problem
      );
      ODSettings.testOverride = ODTestFactory.emailSettings(
        'nobody@example.com',
        null,
        true,
        false
      );
      Assert.areEqual(
        '"nobody@example.com" is not an Org-Wide Email Address in this org',
        ODEmailService.fromLineFor(null).problem
      );
      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        null,
        true,
        false
      );
      ODEmailService.FromLine user = ODEmailService.fromLineFor(null);
      Assert.isNull(user.address);
      Assert.isNull(user.problem);
    }
  }

  @IsTest
  static void addressTheUserMayNotUseIsSentAgainFromTheUser() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Refused Co');
      insert a;
      Id cvId = file(a.Id).Id;
      ODSettings.testOverride = ODTestFactory.emailSettings(
        'billing@example.com',
        null,
        true,
        false
      );
      ODEmailService.orgWideOverride = new List<OrgWideEmailAddress>{
        ODTestFactory.orgWide('billing@example.com', true)
      };
      ODTestFactory.FakeEmailSender f = fakeSender();
      f.refuseOrgWide = true;
      ODEmailService.Result r = ODEmailService.sendAll(
        new List<ODEmailService.Message>{ msgTo(cvId, a.Id, 'a@example.com') }
      )[0];
      Assert.isTrue(r.success, r.message);
      Assert.areEqual(2, f.calls, 'one retry from the user');
      Assert.isNull(f.sent[0].getOrgWideEmailAddressId());
      Assert.isTrue(r.message.contains('can\'t be used by you'), r.message);

      Assert.isTrue(
        ODEmailService.isSenderError('UNVERIFIED_SENDER_ADDRESS', null, 'x')
      );
      Assert.isTrue(
        ODEmailService.isSenderError(
          'INVALID_ID_FIELD',
          new List<String>{ 'orgWideEmailAddressId' },
          'x'
        )
      );
      Assert.isFalse(
        ODEmailService.isSenderError(
          'INVALID_EMAIL_ADDRESS',
          new List<String>(),
          'bad address'
        )
      );
    }
  }

  @IsTest
  static void bccIsSentAndLimited() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Bcc Co');
      insert a;
      Id cvId = file(a.Id).Id;
      ODTestFactory.FakeEmailSender f = fakeSender();
      ODEmailService.Message m = msgTo(cvId, a.Id, 'to@example.com');
      m.ccAddresses = new List<String>{ 'cc@example.com' };
      m.bccAddresses = new List<String>{ 'audit@example.com; ' };
      List<String> tooMany = new List<String>();
      for (Integer i = 0; i <= ODEmailService.MAX_BCC; i++) {
        tooMany.add('b' + i + '@example.com');
      }
      ODEmailService.Message over = msgTo(cvId, a.Id, 'to@example.com');
      over.bccAddresses = tooMany;
      List<ODEmailService.Result> rs = ODEmailService.sendAll(
        new List<ODEmailService.Message>{ m, over }
      );
      Assert.isTrue(rs[0].success, rs[0].message);
      Assert.areEqual(
        new List<String>{ 'to@example.com', 'cc@example.com' },
        rs[0].recipients
      );
      Assert.areEqual(1, rs[0].bccCount);
      Assert.isFalse(rs[0].message.contains('audit@'), rs[0].message);
      Assert.isTrue(
        rs[0].message.contains('and 1 BCC recipient'),
        rs[0].message
      );

      Assert.areEqual(
        new List<String>{ 'audit@example.com' },
        f.sent[0].getBccAddresses()
      );
      Assert.isFalse(rs[1].success);
      Assert.isTrue(rs[1].message.contains('25 BCC'), rs[1].message);
    }
  }

  @IsTest
  static void activityIsLoggedWhereSalesforceAllows() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Activity Co');
      insert a;
      Contact c = new Contact(LastName = 'Target', AccountId = a.Id);
      insert c;
      Id cvId = file(a.Id).Id;
      Document_Template__c t = ODTestFactory.template(
        'No activities',
        'Account',
        '{{Name}}'
      );
      ODTestFactory.FakeEmailSender f = fakeSender();
      List<ODEmailService.Message> msgs = new List<ODEmailService.Message>{
        msgTo(cvId, a.Id, 'a@example.com'),
        msgTo(cvId, c.Id, 'c@example.com'),
        msgTo(cvId, UserInfo.getUserId(), 'u@example.com'),
        msgTo(cvId, t.Id, 't@example.com'),
        msgTo(cvId, null, 'n@example.com')
      };

      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        null,
        true,
        false
      );
      ODEmailService.sendAll(msgs);
      for (Messaging.SingleEmailMessage e : f.sent) {
        Assert.isFalse(e.getSaveAsActivity(), 'the setting is off');
      }

      f.sent.clear();
      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        null,
        true,
        true
      );
      for (ODEmailService.Result r : ODEmailService.sendAll(msgs)) {
        Assert.isTrue(r.success, r.message);
      }
      Assert.isTrue(f.sent[0].getSaveAsActivity(), 'Account has activities');
      Assert.areEqual(a.Id, f.sent[0].getWhatId());
      Assert.isTrue(f.sent[1].getSaveAsActivity(), 'Contact is the target');
      Assert.areEqual(c.Id, f.sent[1].getTargetObjectId());
      Assert.isNull(f.sent[1].getWhatId());
      Assert.isFalse(f.sent[2].getSaveAsActivity(), 'not for Users');
      Assert.isNull(f.sent[2].getTargetObjectId());
      Assert.isFalse(
        f.sent[3].getSaveAsActivity(),
        'templates have no activities'
      );
      Assert.isFalse(f.sent[4].getSaveAsActivity(), 'no record');
    }
  }

  @IsTest
  static void allowedDomainsRefuseOtherAddresses() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Domain Co');
      insert a;
      Id cvId = file(a.Id).Id;
      ODTestFactory.FakeEmailSender f = fakeSender();
      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        'Example.com, .partner.org',
        true,
        false
      );
      ODEmailService.Message ok = msgTo(cvId, a.Id, 'A@EXAMPLE.COM');
      ok.ccAddresses = new List<String>{ 'b@eu.partner.org', 'c@partner.org' };
      ODEmailService.Message badCc = msgTo(cvId, a.Id, 'a@example.com');
      badCc.ccAddresses = new List<String>{ 'x@evil.com' };
      ODEmailService.Message badTo = msgTo(cvId, a.Id, 'y@sub.example.com');
      badTo.bccAddresses = new List<String>{ 'z@notexample.com' };
      List<ODEmailService.Result> rs = ODEmailService.sendAll(
        new List<ODEmailService.Message>{ ok, badCc, badTo }
      );
      Assert.isTrue(rs[0].success, rs[0].message);
      Assert.isFalse(rs[1].success);
      Assert.areEqual(
        'Not sent: email can only go to these domains: example.com, .partner.org. Refused: "x@evil.com".',
        rs[1].message
      );
      Assert.isFalse(rs[2].success);
      Assert.isTrue(
        rs[2].message.contains('"y@sub.example.com", "z@notexample.com"'),
        rs[2].message
      );
      Assert.areEqual(1, f.sent.size(), 'only the allowed email is sent');

      // A blank list allows any domain.
      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        ' ',
        true,
        false
      );
      Assert.isTrue(
        ODEmailService.sendAll(
            new List<ODEmailService.Message>{ msgTo(cvId, a.Id, 'x@evil.com') }
          )[0]
          .success
      );

      Assert.areEqual(
        'example.com, .partner.org',
        ODEmailService.normaliseDomains(
          ' Example.com ;@.Partner.org\nexample.com'
        )
      );
      Assert.isNull(ODEmailService.normaliseDomains(' '));
      try {
        ODEmailService.normaliseDomains('example.com, bad_domain!.com');
        Assert.fail('invalid entries are refused');
      } catch (ODException e) {
        Assert.isTrue(
          e.getMessage().contains('"bad_domain!.com"'),
          e.getMessage()
        );
      }
      Assert.isTrue(ODEmailService.domainAllowed('a@b.com', null));
      Assert.isFalse(
        ODEmailService.domainAllowed('no-at-sign', new List<String>{ 'b.com' })
      );
    }
  }

  @IsTest
  static void automationSwitchBlocksOnlyAutomation() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Switch Co');
      insert a;
      Id cvId = file(a.Id).Id;
      ODTestFactory.FakeEmailSender f = fakeSender();
      ODSettings.testOverride = ODTestFactory.emailSettings(
        null,
        null,
        false,
        false
      );
      ODEmailService.Message flow = msgTo(cvId, a.Id, 'a@example.com');
      flow.fromAutomation = true;
      ODEmailService.Message card = msgTo(cvId, a.Id, 'a@example.com');
      List<ODEmailService.Result> rs = ODEmailService.sendAll(
        new List<ODEmailService.Message>{ flow, card }
      );
      Assert.isFalse(rs[0].success);
      Assert.areEqual(ODEmailService.AUTOMATION_OFF, rs[0].message);
      Assert.isTrue(rs[1].success, rs[1].message);
      Assert.areEqual(1, f.sent.size());
    }
  }

  @IsTest
  static void testEmailGoesToTheUserFromTheAddress() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTestFactory.FakeEmailSender f = fakeSender();
      ODSettings.testOverride = ODTestFactory.emailSettings(
        'billing@example.com',
        'example.com',
        false,
        false
      );
      OrgWideEmailAddress billing = ODTestFactory.orgWide(
        'billing@example.com',
        true
      );
      ODEmailService.orgWideOverride = new List<OrgWideEmailAddress>{ billing };
      ODEmailService.Result r = ODEmailService.sendTest(null, null, null);
      Assert.isTrue(r.success, r.message);
      Assert.areEqual(
        new List<String>{ UserInfo.getUserEmail() },
        f.sent[0].getToAddresses()
      );
      Assert.areEqual(billing.Id, f.sent[0].getOrgWideEmailAddressId());
      Assert.areEqual('Open Documents test email', f.sent[0].getSubject());

      ODEmailService.deliverabilityOverride = 'Email is switched off.';
      Assert.areEqual(
        'Email is switched off.',
        ODEmailService.sendTest('x@example.com', 'S', 'B').message
      );
    }
  }
}
