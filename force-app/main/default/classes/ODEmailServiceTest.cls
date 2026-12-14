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
}
