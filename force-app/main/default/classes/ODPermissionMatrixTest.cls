/**
 * Runs every generation entry point as real users instead of ODTestFactory.adminUser(), whose
 * View All and Modify All hide missing grants and sharing leaks:
 *  - Open Documents User (ODTestFactory.basicUser()) can generate, email and prepare packs
 *    through every entry point.
 *  - Two Open Documents Users see only their own (Private) generations.
 *  - A Standard User without an Open Documents permission set gets a readable refusal.
 *  - Open Documents User can't change templates, and the class grants match.
 */
@IsTest
private class ODPermissionMatrixTest {
  private static final String BODY = '<h1>{{Name}}</h1>';

  /** Template, as an admin, for `rootObject` records. */
  private static Document_Template__c adminTemplate(
    String name,
    String rootObject
  ) {
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      t = ODTestFactory.template(name, rootObject, BODY);
    }
    return t;
  }

  private static Account account(String name) {
    Account a = new Account(Name = name);
    System.runAs(ODTestFactory.adminUser()) {
      insert a;
    }
    return a;
  }

  private static String pdf(String text) {
    return EncodingUtil.base64Encode(Blob.valueOf('%PDF-1.7 ' + text));
  }

  /** Succeeded generations created by the user, counted by an admin (View All). */
  private static Integer succeededBy(Id userId) {
    Integer n;
    System.runAs(ODTestFactory.adminUser()) {
      n = [
        SELECT COUNT()
        FROM Document_Generation__c
        WHERE CreatedById = :userId AND Status__c = 'Succeeded'
      ];
    }
    return n;
  }

  private static Document_Generation__c generation(Id generationId) {
    return [
      SELECT
        Status__c,
        Error__c,
        Output_File_Id__c,
        Emailed_To__c,
        Pack__c,
        CreatedById
      FROM Document_Generation__c
      WHERE Id = :generationId
      WITH USER_MODE
    ];
  }

  // ------------------------------------------------------------------ Open Documents User

  @IsTest
  static void userRunsTheInBrowserPath() {
    Document_Template__c t = adminTemplate('Browser', 'Account');
    Account a = account('Browser Co');
    User u = ODTestFactory.basicUser();
    System.runAs(u) {
      List<ODGenerateController.TemplateOption> opts = ODGenerateController.getTemplates(
        a.Id
      );
      Assert.areEqual(1, opts.size());

      // prepare + complete
      Map<String, Object> prep = ODGenerateController.prepare(t.Id, a.Id);
      Id inline = (Id) prep.get('generationId');
      ODMergeService.MergeResult m = (ODMergeService.MergeResult) prep.get(
        'merge'
      );
      Assert.isTrue(m.html.contains('<h1>Browser Co</h1>'), m.html);
      ODGenerateController.CompleteResult done = ODGenerateController.complete(
        inline,
        m.fileName,
        pdf('inline'),
        40,
        1
      );
      Document_Generation__c g = generation(inline);
      Assert.areEqual('Succeeded', g.Status__c);
      Assert.areEqual(done.contentDocumentId, g.Output_File_Id__c);
      Assert.areEqual(u.Id, g.CreatedById);

      // prepare + upload + completeUploaded links the user's own file to the record
      Id uploaded = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      ContentVersion cv = new ContentVersion(
        Title = 'big',
        PathOnClient = 'big.pdf',
        VersionData = Blob.valueOf('%PDF-1.7 big')
      );
      Database.insert(cv, AccessLevel.USER_MODE);
      ODGenerateController.CompleteResult up = ODGenerateController.completeUploaded(
        uploaded,
        cv.Id,
        900,
        40
      );
      Assert.areEqual('Succeeded', generation(uploaded).Status__c);
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM ContentDocumentLink
          WHERE
            ContentDocumentId = :up.contentDocumentId
            AND LinkedEntityId = :a.Id
          WITH USER_MODE
        ]
      );

      // prepare + fail
      Id failed = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      ODGenerateController.fail(failed, 'Engine crashed');
      g = generation(failed);
      Assert.areEqual('Failed', g.Status__c);
      Assert.areEqual('Engine crashed', g.Error__c);

      Assert.areEqual(3, ODGenerateController.getHistory(a.Id, 10).size());
      Assert.areEqual(3, ODGenerateController.getMetrics().total);
    }
  }

  @IsTest
  static void userEmailsAGeneratedDocument() {
    Document_Template__c t = adminTemplate('Letter', 'Contact');
    // A contact under an account: Contact sharing is controlled by the parent account.
    Account a = account('Letter Co');
    Contact c = new Contact(
      FirstName = 'Ann',
      LastName = 'Buyer',
      Email = 'ann@example.com',
      AccountId = a.Id
    );
    System.runAs(ODTestFactory.adminUser()) {
      insert c;
      update new Document_Template__c(
        Id = t.Id,
        Email_Subject__c = 'Letter for {{Name}}',
        Email_Body__c = '<p>Dear {{FirstName}},</p>'
      );
    }
    System.runAs(ODTestFactory.basicUser()) {
      Map<String, Object> prep = ODGenerateController.prepare(t.Id, c.Id);
      Id genId = (Id) prep.get('generationId');
      ODGenerateController.complete(
        genId,
        ((ODMergeService.MergeResult) prep.get('merge')).fileName,
        pdf('letter'),
        10,
        1
      );
      Map<String, Object> d = ODGenerateController.getEmailDefaults(genId);
      Assert.areEqual('Letter for Ann Buyer', d.get('subject'));
      Assert.areEqual('<p>Dear Ann,</p>', d.get('body'));
      List<ODGenerateController.Recipient> to = (List<ODGenerateController.Recipient>) d.get(
        'to'
      );
      Assert.isFalse(to.isEmpty(), 'no recipients suggested');
      Assert.areEqual('ann@example.com', to[0].address);
      if (!ODTestFactory.canSendEmail()) {
        // Email is switched off in this org; the defaults above still ran as the user.
        return;
      }
      Test.startTest();
      ODGenerateController.emailDocument(
        genId,
        new List<String>{ 'ann@example.com' },
        null,
        (String) d.get('subject'),
        (String) d.get('body')
      );
      Integer invocations = Limits.getEmailInvocations();
      Test.stopTest();
      Assert.areEqual(1, invocations);
      Assert.areEqual('ann@example.com', generation(genId).Emailed_To__c);
    }
  }

  @IsTest
  static void userPreparesAPack() {
    Account a = account('Pack Co');
    Document_Pack__c pack = new Document_Pack__c(
      Name = 'Welcome Pack',
      Root_Object__c = 'Account',
      Active__c = true
    );
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c one = ODTestFactory.template(
        'Part one',
        'Account',
        BODY
      );
      Document_Template__c two = ODTestFactory.template(
        'Part two',
        'Account',
        '<p>{{Name}} two</p>'
      );
      insert pack;
      insert new List<Document_Pack_Item__c>{
        new Document_Pack_Item__c(
          Pack__c = pack.Id,
          Template__c = one.Id,
          Order__c = 1
        ),
        new Document_Pack_Item__c(
          Pack__c = pack.Id,
          Template__c = two.Id,
          Order__c = 2
        )
      };
    }
    System.runAs(ODTestFactory.basicUser()) {
      Assert.areEqual(1, ODGenerateController.getPacks(a.Id).size());
      Map<String, Object> res = ODGenerateController.preparePack(pack.Id, a.Id);
      List<ODMergeService.MergeResult> parts = (List<ODMergeService.MergeResult>) res.get(
        'parts'
      );
      Assert.areEqual(2, parts.size());
      Assert.isTrue(parts[1].html.contains('Pack Co two'), parts[1].html);
      Id genId = (Id) res.get('generationId');
      ODGenerateController.complete(
        genId,
        (String) res.get('fileName'),
        pdf('joined'),
        20,
        2
      );
      Document_Generation__c g = generation(genId);
      Assert.areEqual('Succeeded', g.Status__c);
      Assert.areEqual(pack.Id, g.Pack__c);
      Assert.areEqual(
        'Welcome Pack',
        ODGenerateController.getHistory(a.Id, 5)[0].templateName
      );
    }
  }

  @IsTest
  static void userGeneratesThroughTheFlowActionAndRest() {
    Document_Template__c t = adminTemplate('Quote', 'Account');
    Account a = account('Action Co');
    User u = ODTestFactory.basicUser();
    System.runAs(u) {
      // generateNative (the Generate card's server-side button)
      Assert.isNotNull(
        ODGenerateController.generateNative(t.Id, a.Id, null).contentDocumentId
      );

      // Flow and Agentforce action
      ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
      i.templateName = 'Quote';
      i.recordId = a.Id;
      ODGenerateDocumentAction.Output o = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ i }
      )[0];
      Assert.isTrue(o.success, o.message);
      Assert.isNotNull(o.contentDocumentId);
      Assert.areEqual('Succeeded', generation(o.generationId).Status__c);

      // REST
      RestRequest req = new RestRequest();
      req.requestURI = '/services/apexrest/opendocs/v1/generate';
      req.httpMethod = 'POST';
      req.requestBody = Blob.valueOf(
        '{"templateId":"' + t.Id + '","recordId":"' + a.Id + '"}'
      );
      RestContext.request = req;
      RestContext.response = new RestResponse();
      ODGenerateRest.generate();
      Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(
        RestContext.response.responseBody.toString()
      );
      Assert.areEqual(
        200,
        RestContext.response.statusCode,
        String.valueOf(body)
      );
      Assert.areEqual(true, body.get('success'));
      Assert.isNotNull(body.get('contentDocumentId'));
    }
    Assert.areEqual(3, succeededBy(u.Id));
  }

  @IsTest
  static void userRunsABatch() {
    Document_Template__c t = adminTemplate('Batch', 'Account');
    List<Account> accs;
    System.runAs(ODTestFactory.adminUser()) {
      accs = ODTestFactory.accounts(3);
    }
    User u = ODTestFactory.basicUser();
    System.runAs(u) {
      Test.startTest();
      ODBatchGenerate.run(
        t.Id,
        new List<Id>(new Map<Id, Account>(accs).keySet()),
        10
      );
      Test.stopTest();
      Assert.areEqual(
        3,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded'
          WITH USER_MODE
        ]
      );
    }
    Assert.areEqual(3, succeededBy(u.Id));
  }

  @IsTest
  static void userCanReadEveryOpenDocumentsField() {
    List<Schema.SObjectType> types = new List<Schema.SObjectType>{
      Document_Template__c.SObjectType,
      Document_Template_Version__c.SObjectType,
      Document_Generation__c.SObjectType,
      Document_Pack__c.SObjectType,
      Document_Pack_Item__c.SObjectType
    };
    System.runAs(ODTestFactory.basicUser()) {
      List<String> missing = new List<String>();
      for (Schema.SObjectType t : types) {
        Schema.DescribeSObjectResult d = t.getDescribe();
        Assert.isTrue(d.isAccessible(), d.getName() + ' is not readable');
        for (Schema.SObjectField f : d.fields.getMap().values()) {
          Schema.DescribeFieldResult fd = f.getDescribe();
          if (fd.isCustom() && !fd.isAccessible()) {
            missing.add(d.getName() + '.' + fd.getName());
          }
        }
      }
      Assert.isTrue(
        missing.isEmpty(),
        'Open_Documents_User has no read access to: ' + missing
      );
      Assert.isTrue(Schema.SObjectType.Document_Generation__c.isCreateable());
      Assert.isTrue(Schema.SObjectType.Document_Generation__c.isUpdateable());
      Assert.isFalse(Schema.SObjectType.Document_Generation__c.isDeletable());
      Assert.isTrue(ODTemplateAccess.canGenerate());
    }
  }

  @IsTest
  static void userSeesTemplateNameAndRecordLink() {
    Document_Template__c t = adminTemplate('Named Template', 'Account');
    Account a = account('Linked Co');
    System.runAs(ODTestFactory.basicUser()) {
      Id generationId = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
      Document_Generation__c g = [
        SELECT Template_Name__c, Record_Link__c
        FROM Document_Generation__c
        WHERE Id = :generationId
        WITH USER_MODE
      ];
      Assert.areEqual('Named Template', g.Template_Name__c);
      Assert.isTrue(
        g.Record_Link__c.contains('href="/' + a.Id + '"'),
        g.Record_Link__c
      );
      Assert.isTrue(g.Record_Link__c.contains('Open record'), g.Record_Link__c);

      // No link unless Record Id is a 15- or 18-character Id: blank, a
      // path that would make a protocol-relative URL, or other free text.
      List<Document_Generation__c> unlinked = new List<Document_Generation__c>{
        new Document_Generation__c(Status__c = 'Queued'),
        new Document_Generation__c(
          Status__c = 'Queued',
          Record_Id__c = '/example.org'
        ),
        new Document_Generation__c(
          Status__c = 'Queued',
          Record_Id__c = 'not a record id'
        ),
        new Document_Generation__c(
          Status__c = 'Queued',
          Record_Id__c = '/example.org/abc'
        ),
        new Document_Generation__c(
          Status__c = 'Queued',
          Record_Id__c = String.valueOf(a.Id).left(14)
        )
      };
      Database.insert(unlinked, AccessLevel.USER_MODE);
      for (Document_Generation__c u : [
        SELECT Record_Id__c, Record_Link__c
        FROM Document_Generation__c
        WHERE Id IN :unlinked
        WITH USER_MODE
      ]) {
        Assert.isNull(u.Record_Link__c, 'Record Id: ' + u.Record_Id__c);
      }

      Document_Generation__c shortId = new Document_Generation__c(
        Status__c = 'Queued',
        Record_Id__c = String.valueOf(a.Id).left(15)
      );
      Database.insert(shortId, AccessLevel.USER_MODE);
      String shortLink = [
        SELECT Record_Link__c
        FROM Document_Generation__c
        WHERE Id = :shortId.Id
        WITH USER_MODE
      ]
      .Record_Link__c;
      Assert.isTrue(
        shortLink.contains('href="/' + String.valueOf(a.Id).left(15) + '"'),
        shortLink
      );
    }
  }

  // ------------------------------------------------------------------ two users, Private generations

  @IsTest
  static void usersSeeOnlyTheirOwnGenerations() {
    Document_Template__c t = adminTemplate('Shared', 'Account');
    Account a = account('Shared Co');
    User first = ODTestFactory.basicUser();
    User second = ODTestFactory.anotherBasicUser();
    Id firstDone;
    Id firstPrepared;
    System.runAs(first) {
      Map<String, Object> prep = ODGenerateController.prepare(t.Id, a.Id);
      firstDone = (Id) prep.get('generationId');
      ODGenerateController.complete(firstDone, 'First.pdf', pdf('1'), 5, 1);
      firstPrepared = (Id) ODGenerateController.prepare(t.Id, a.Id)
        .get('generationId');
    }
    System.runAs(second) {
      for (Integer i = 0; i < 3; i++) {
        Id genId = (Id) ODGenerateController.prepare(t.Id, a.Id)
          .get('generationId');
        ODGenerateController.complete(genId, 'Second.pdf', pdf('2'), 5, 1);
      }
      List<ODGenerateController.GenerationRow> rows = ODGenerateController.getHistory(
        a.Id,
        50
      );
      Assert.areEqual(3, rows.size());
      for (ODGenerateController.GenerationRow r : rows) {
        Assert.areEqual(second.LastName, r.createdByName);
        Assert.areEqual('Second.pdf', r.fileTitle);
      }
      ODGenerateController.Metrics m = ODGenerateController.getMetrics();
      Assert.areEqual(3, m.total);
      Assert.areEqual(3, m.slowest.size());

      // The other user's generations can't be started, completed, failed or emailed.
      expectNotFound(firstPrepared, 'complete');
      expectNotFound(firstPrepared, 'fail');
      expectNotFound(firstPrepared, 'completeUploaded');
      expectNotFound(firstPrepared, 'start');
      expectNotFound(firstDone, 'getEmailDefaults');
      expectNotFound(firstDone, 'emailDocument');
    }
    System.runAs(first) {
      List<ODGenerateController.GenerationRow> rows = ODGenerateController.getHistory(
        a.Id,
        50
      );
      // One succeeded; the one still Prepared (no file yet) is left out of history and metrics.
      Assert.areEqual(1, rows.size());
      Assert.areEqual(first.LastName, rows[0].createdByName);
      Assert.areEqual(1, ODGenerateController.getMetrics().total);
      Assert.areEqual('Prepared', generation(firstPrepared).Status__c);
    }
  }

  private static void expectNotFound(Id generationId, String method) {
    try {
      if (method == 'complete') {
        ODGenerateController.complete(generationId, 'x.pdf', pdf('x'), 1, 1);
      } else if (method == 'fail') {
        ODGenerateController.fail(generationId, 'not mine');
      } else if (method == 'completeUploaded') {
        ODGenerateController.completeUploaded(
          generationId,
          ODTestFactory.fakeId(ContentVersion.SObjectType),
          1,
          1
        );
      } else if (method == 'start') {
        ODGenerateController.start(generationId);
      } else if (method == 'getEmailDefaults') {
        ODGenerateController.getEmailDefaults(generationId);
      } else {
        ODGenerateController.emailDocument(
          generationId,
          new List<String>{ 'a@example.com' },
          null,
          's',
          'b'
        );
      }
      Assert.fail(method + ' on another user\'s generation should fail');
    } catch (AuraHandledException e) {
      Assert.isTrue(
        e.getMessage().contains('Generation not found'),
        method + ': ' + e.getMessage()
      );
    }
  }

  // ------------------------------------------------------------------ no permission set

  @IsTest
  static void userWithoutPermissionSetIsRefusedReadably() {
    Document_Template__c t = adminTemplate('Refused', 'Account');
    Account a = account('Refused Co');
    Document_Pack__c pack = new Document_Pack__c(
      Name = 'Refused Pack',
      Root_Object__c = 'Account',
      Active__c = true
    );
    System.runAs(ODTestFactory.adminUser()) {
      insert pack;
      insert new Document_Pack_Item__c(
        Pack__c = pack.Id,
        Template__c = t.Id,
        Order__c = 1
      );
    }
    String expected = ODTemplateAccess.NO_APP_ACCESS_MESSAGE;
    System.runAs(ODTestFactory.noAccessUser()) {
      Assert.isFalse(ODTemplateAccess.canGenerate());
      for (
        String method : new List<String>{
          'getTemplates',
          'prepare',
          'preparePack',
          'generateNative'
        }
      ) {
        try {
          if (method == 'getTemplates') {
            ODGenerateController.getTemplates(a.Id);
          } else if (method == 'prepare') {
            ODGenerateController.prepare(t.Id, a.Id);
          } else if (method == 'preparePack') {
            ODGenerateController.preparePack(pack.Id, a.Id);
          } else {
            ODGenerateController.generateNative(t.Id, a.Id, null);
          }
          Assert.fail(method + ' should be refused');
        } catch (AuraHandledException e) {
          Assert.areEqual(expected, e.getMessage(), method);
        }
      }

      ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
      i.templateId = t.Id;
      i.recordId = a.Id;
      ODGenerateDocumentAction.Input byName = new ODGenerateDocumentAction.Input();
      byName.templateName = 'Refused';
      byName.recordId = a.Id;
      List<ODGenerateDocumentAction.Output> outs = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ i, byName }
      );
      Assert.areEqual(2, outs.size());
      for (ODGenerateDocumentAction.Output o : outs) {
        Assert.isFalse(o.success);
        Assert.areEqual(expected, o.message);
        Assert.isNull(o.generationId);
        Assert.isNull(o.contentDocumentId);
      }
    }
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(0, [SELECT COUNT() FROM Document_Generation__c]);
    }
  }

  // ------------------------------------------------------------------ template editing

  @IsTest
  static void userCannotEditTemplates() {
    Document_Template__c t = adminTemplate('Locked down', 'Account');
    Id draftId;
    System.runAs(ODTestFactory.adminUser()) {
      draftId = ODTemplateController.saveDraft(t.Id, '<p>draft</p>', null);
    }
    System.runAs(ODTestFactory.basicUser()) {
      try {
        ODTemplateController.saveDraft(t.Id, '<p>changed</p>', null);
        Assert.fail('saveDraft should be refused');
      } catch (AuraHandledException e) {
        Assert.isTrue(String.isNotBlank(e.getMessage()));
      }
      try {
        ODTemplateController.publish(draftId);
        Assert.fail('publish should be refused');
      } catch (AuraHandledException e) {
        Assert.isTrue(String.isNotBlank(e.getMessage()));
      }
      Assert.isFalse(Schema.SObjectType.Document_Template__c.isUpdateable());
      Assert.isFalse(
        Schema.SObjectType.Document_Template_Version__c.isCreateable()
      );
      Assert.isFalse(
        Schema.SObjectType.Document_Template_Version__c.isUpdateable()
      );
    }
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template_Version__c draft = [
        SELECT Status__c, Body_Html__c
        FROM Document_Template_Version__c
        WHERE Id = :draftId
      ];
      Assert.areEqual('Draft', draft.Status__c);
      Assert.areEqual('<p>draft</p>', draft.Body_Html__c);
      Assert.areNotEqual(
        draftId,
        [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id]
        .Active_Version__c
      );
    }
  }

  // ------------------------------------------------------------------ class grants

  /** System.runAs doesn't enforce Apex class access, so check the permission set grants directly. */
  @IsTest
  static void permissionSetsGrantTheEntryPointClasses() {
    List<String> userEntryPoints = new List<String>{
      'ODGenerateController',
      'ODGenerateDocumentAction',
      'ODGenerateRest',
      'ODBatchGenerate',
      'ODEmailDocumentAction',
      'ODFindTemplatesAction',
      'ODFindRecordsAction',
      'ODDataModelsRest'
    };
    List<String> adminOnly = new List<String>{
      'ODTemplateController',
      'ODDataModelController',
      'ODSetupController',
      'ODSampleInstaller'
    };
    System.runAs(ODTestFactory.sysAdminUser()) {
      Set<String> userClasses = grantedClasses('Open_Documents_User');
      Set<String> adminClasses = grantedClasses('Open_Documents_Admin');
      for (String c : userEntryPoints) {
        Assert.isTrue(userClasses.contains(c), 'User is missing ' + c);
        Assert.isTrue(adminClasses.contains(c), 'Admin is missing ' + c);
      }
      for (String c : adminOnly) {
        Assert.isFalse(userClasses.contains(c), 'User should not have ' + c);
        Assert.isTrue(adminClasses.contains(c), 'Admin is missing ' + c);
      }
    }
  }

  private static Set<String> grantedClasses(String permissionSetName) {
    Set<Id> classIds = new Set<Id>();
    for (SetupEntityAccess sea : [
      SELECT SetupEntityId
      FROM SetupEntityAccess
      WHERE Parent.Name = :permissionSetName AND SetupEntityType = 'ApexClass'
    ]) {
      classIds.add(sea.SetupEntityId);
    }
    Set<String> names = new Set<String>();
    for (ApexClass c : [SELECT Name FROM ApexClass WHERE Id IN :classIds]) {
      names.add(c.Name);
    }
    return names;
  }
}
