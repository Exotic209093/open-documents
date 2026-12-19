@IsTest
private class ODGenerationServiceWordTest {
  private static Document_Template__c letter(String outputFormat) {
    Document_Template__c t = ODDocxTestData.wordTemplate(
      'Word Letter',
      'Account',
      ODDocxTestData.accountLetter(),
      'Published'
    );
    t.File_Name_Pattern__c = 'Letter {{Name}}';
    t.Output_Format__c = outputFormat;
    update t;
    return t;
  }

  private static ODGenerationService.Request request(
    Id templateId,
    Id recordId
  ) {
    ODGenerationService.Request r = new ODGenerationService.Request();
    r.templateId = templateId;
    r.recordId = recordId;
    return r;
  }

  @IsTest
  static void oneRecordMakesAWordFileWithNoRenderer() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter(ODMergeService.FORMAT_DOCX);
      Account a = ODTestFactory.accountWithContacts('Acme', 2);
      ODGenerationService.Result r = ODGenerationService.generate(
        request(t.Id, a.Id)
      );
      Assert.areEqual(
        ODGenerationService.STATUS_SUCCEEDED,
        r.status,
        r.message
      );
      Assert.isTrue(r.success);
      Assert.isTrue(r.message.contains('Letter Acme.docx'), r.message);
      ContentVersion cv = [
        SELECT PathOnClient, Title, VersionData, FirstPublishLocationId
        FROM ContentVersion
        WHERE Id = :r.contentVersionId
      ];
      Assert.areEqual('Letter Acme.docx', cv.PathOnClient);
      Assert.areEqual('Letter Acme', cv.Title);
      Assert.areEqual(a.Id, cv.FirstPublishLocationId);
      String body = ODDocxTestData.text(
        ODDocxTestData.parts(cv.VersionData).get(ODDocxPackage.DOCUMENT_PART)
      );
      Assert.isTrue(body.contains('Dear Acme,|'), body);
      Assert.isTrue(body.contains('Contact 0|'), body);
      Assert.isTrue(body.contains('Phone: 0123|'), body);
      Assert.isFalse(body.contains('{{'), body);
      Document_Generation__c g = [
        SELECT Status__c, Renderer__c, Output_Format__c, Output_File_Id__c
        FROM Document_Generation__c
        WHERE Id = :r.generationId
      ];
      Assert.areEqual('Succeeded', g.Status__c);
      Assert.areEqual(ODGenerationService.RENDERER_NATIVE, g.Renderer__c);
      Assert.areEqual(ODMergeService.FORMAT_DOCX, g.Output_Format__c);
      Assert.areEqual(r.contentDocumentId, g.Output_File_Id__c);

      // A file name from the request gets the Word extension; a watermark is not drawn.
      ODGenerationService.Request named = request(t.Id, a.Id);
      named.fileName = 'Contract.pdf';
      named.watermark = 'DRAFT';
      named.renderer = ODGenerationService.RENDERER_HOSTED;
      ODGenerationService.Result second = ODGenerationService.generate(named);
      Assert.areEqual('Succeeded', second.status, second.message);
      Assert.areEqual(
        'Contract.docx',
        [
          SELECT PathOnClient
          FROM ContentVersion
          WHERE Id = :second.contentVersionId
        ]
        .PathOnClient
      );
      Assert.isTrue(
        String.join(second.warnings, ' ').contains('Watermarks'),
        String.valueOf(second.warnings)
      );
    }
  }

  @IsTest
  static void twentyRecordsShareOneCompileAndOneQuerySet() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter(ODMergeService.FORMAT_DOCX);
      List<Account> accs = ODTestFactory.accounts(21);
      Test.startTest();
      Integer q0 = Limits.getQueries();
      ODGenerationService.generate(request(t.Id, accs[20].Id));
      Integer oneRecord = Limits.getQueries() - q0;

      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Integer i = 0; i < 20; i++) {
        reqs.add(request(t.Id, accs[i].Id));
      }
      ODDocxMerge.compiles = 0;
      q0 = Limits.getQueries();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Integer twenty = Limits.getQueries() - q0;
      Test.stopTest();
      Assert.areEqual(1, ODDocxMerge.compiles, 'one compile for 20 records');
      Assert.isTrue(
        twenty <= oneRecord,
        'one query set: ' + twenty + ' queries for 20, ' + oneRecord + ' for 1'
      );
      Set<Id> files = new Set<Id>();
      for (Integer i = 0; i < 20; i++) {
        Assert.areEqual('Succeeded', rs[i].status, rs[i].message);
        files.add(rs[i].contentDocumentId);
      }
      Assert.areEqual(20, files.size());
      ContentVersion cv = [
        SELECT VersionData
        FROM ContentVersion
        WHERE Id = :rs[7].contentVersionId
      ];
      String body = ODDocxTestData.text(
        ODDocxTestData.parts(cv.VersionData).get(ODDocxPackage.DOCUMENT_PART)
      );
      Assert.isTrue(body.contains('Dear Bulk 7,|'), body);
    }
  }

  @IsTest
  static void queuesTheRestWhenTheBudgetIsUsed() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter(ODMergeService.FORMAT_DOCX);
      List<Account> accs = ODTestFactory.accounts(3);
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        reqs.add(request(t.Id, a.Id));
      }
      // No CPU left after the first file: the rest are queued.
      ODGenerationService.cpuBudgetRatio = 0;
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Assert.areEqual('Succeeded', rs[0].status, rs[0].message);
      Assert.areEqual('Queued', rs[1].status, rs[1].message);
      Assert.areEqual('Queued', rs[2].status, rs[2].message);
      Assert.isTrue(rs[1].success);
      Assert.isNull(rs[1].contentDocumentId);
      Assert.areEqual(
        2,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Queued' AND Output_Format__c = 'DOCX'
        ]
      );
      Document_Generation__c queued = [
        SELECT Request_Json__c, Job_Id__c
        FROM Document_Generation__c
        WHERE Id = :rs[1].generationId
      ];
      Assert.isNotNull(queued.Request_Json__c);
      Assert.isNotNull(queued.Job_Id__c);
    }
  }

  @IsTest
  static void pdfFromAWordTemplateNeedsARenderer() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter(ODMergeService.FORMAT_PDF);
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      ODGenerationService.Result r = ODGenerationService.generate(
        request(t.Id, a.Id)
      );
      Assert.areEqual('Failed', r.status);
      Assert.isFalse(r.success);
      Assert.areEqual(
        ODGenerationService.ERR_PDF_NEEDS_RENDERER,
        r.errorCode,
        r.message
      );
      Assert.isTrue(r.message.contains('Word template'), r.message);
      Assert.isTrue(r.message.contains('Ask for DOCX'), r.message);
      Assert.isNull(r.contentDocumentId);
      Document_Generation__c g = [
        SELECT Status__c, Output_Format__c
        FROM Document_Generation__c
        WHERE Id = :r.generationId
      ];
      Assert.areEqual('Failed', g.Status__c);
      Assert.areEqual('PDF', g.Output_Format__c);
    }
  }

  /** Hosted renderer settings and a sequence mock; health lists `features`. */
  private static ODHostedSequenceMock hosted(List<String> features) {
    ODSettings.testOverride = ODTestFactory.hostedSettings();
    ODHostedSequenceMock mock = new ODHostedSequenceMock();
    mock.features = features;
    Test.setMock(HttpCalloutMock.class, mock);
    return mock;
  }

  @IsTest
  static void pdfFromAWordTemplateIsConvertedByTheHostedRenderer() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter(ODMergeService.FORMAT_PDF);
      Account a = ODTestFactory.accountWithContacts('Acme', 2);
      ODHostedSequenceMock mock = hosted(
        new List<String>{ ODHostedRenderer.CONVERT_BINARY_FEATURE }
      );
      ODGenerationService.Request req = request(t.Id, a.Id);
      req.watermark = 'DRAFT';
      Test.startTest();
      ODGenerationService.Result r = ODGenerationService.generate(req);
      Test.stopTest();
      Assert.areEqual('Succeeded', r.status, r.message);
      Assert.isTrue(r.message.contains('Letter Acme.pdf'), r.message);
      Assert.isTrue(
        String.join(r.warnings, ' ').contains('no watermark'),
        String.valueOf(r.warnings)
      );
      // The filled Word file is the body itself.
      Assert.areEqual(1, mock.requests.size());
      HttpRequest sent = mock.requests[0];
      Assert.areEqual('callout:OD_Renderer/v1/convert', sent.getEndpoint());
      Assert.isTrue(
        sent.getHeader('Content-Type').contains('wordprocessingml'),
        sent.getHeader('Content-Type')
      );
      String body = ODDocxTestData.text(
        ODDocxTestData.parts(sent.getBodyAsBlob())
          .get(ODDocxPackage.DOCUMENT_PART)
      );
      Assert.isTrue(body.contains('Dear Acme,|'), body);
      ContentVersion cv = [
        SELECT PathOnClient, VersionData
        FROM ContentVersion
        WHERE Id = :r.contentVersionId
      ];
      Assert.areEqual('Letter Acme.pdf', cv.PathOnClient);
      Assert.areEqual('%PDF-1.7 hosted', cv.VersionData.toString());
      Document_Generation__c g = [
        SELECT Status__c, Renderer__c, Output_Format__c, Page_Count__c
        FROM Document_Generation__c
        WHERE Id = :r.generationId
      ];
      Assert.areEqual(ODGenerationService.RENDERER_HOSTED, g.Renderer__c);
      Assert.areEqual(ODMergeService.FORMAT_PDF, g.Output_Format__c);
      Assert.areEqual(1, g.Page_Count__c);
    }
  }

  @IsTest
  static void anOlderServiceGetsTheWordFileAsBase64() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter(ODMergeService.FORMAT_DOCX);
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      ODHostedSequenceMock mock = hosted(new List<String>{ 'charts' });
      ODGenerationService.Request req = request(t.Id, a.Id);
      req.format = 'PDF';
      Test.startTest();
      ODGenerationService.Result r = ODGenerationService.generate(req);
      Test.stopTest();
      Assert.areEqual('Succeeded', r.status, r.message);
      HttpRequest sent = mock.requests[0];
      Assert.areEqual('application/json', sent.getHeader('Content-Type'));
      Map<String, Object> json = (Map<String, Object>) JSON.deserializeUntyped(
        sent.getBody()
      );
      Assert.areEqual('Letter Acme.docx', json.get('fileName'));
      Blob docx = EncodingUtil.base64Decode((String) json.get('docxBase64'));
      Assert.isTrue(
        ODDocxTestData.parts(docx).containsKey(ODDocxPackage.DOCUMENT_PART)
      );
      Assert.isTrue(
        sent.getBody().length() <=
        ODHostedRenderer.convertBodyBytes(docx.size(), false)
      );
    }
  }

  @IsTest
  static void aBusyServiceOrUncommittedWorkQueuesTheConversion() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter(ODMergeService.FORMAT_PDF);
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      ODHostedSequenceMock mock = hosted(
        new List<String>{ ODHostedRenderer.CONVERT_BINARY_FEATURE }
      );
      // Busy once, then the background job's attempts succeed.
      mock.add(503, '90').add(200, null);
      Test.startTest();
      ODGenerationService.Result busy = ODGenerationService.generate(
        request(t.Id, a.Id)
      );
      Assert.areEqual('Queued', busy.status, busy.message);
      Assert.isTrue(busy.success);
      Assert.isTrue(busy.message.contains('busy (503)'), busy.message);
      Document_Generation__c g = [
        SELECT Status__c, Attempts__c, Renderer__c, Request_Json__c
        FROM Document_Generation__c
        WHERE Id = :busy.generationId
      ];
      Assert.areEqual('Queued', g.Status__c);
      Assert.areEqual(1, g.Attempts__c);
      Assert.areEqual(ODGenerationService.RENDERER_HOSTED, g.Renderer__c);
      Assert.isNotNull(g.Request_Json__c);

      // A record change earlier in the transaction: queued without a callout.
      update new Account(Id = a.Id, Description = 'changed');
      Integer calls = mock.requests.size();
      ODGenerationService.Result pending = ODGenerationService.generate(
        request(t.Id, a.Id)
      );
      // Checked before stopTest, which runs the queued background jobs.
      Assert.areEqual(calls, mock.requests.size(), 'no callout after DML');
      Assert.areEqual('Queued', pending.status, pending.message);
      Assert.isTrue(pending.message.contains('record change'), pending.message);
      Test.stopTest();
      for (Document_Generation__c done : [
        SELECT Status__c, Error__c, Output_Format__c, Attempts__c, Renderer__c
        FROM Document_Generation__c
        WHERE Id IN :new List<Id>{ busy.generationId, pending.generationId }
      ]) {
        Assert.areEqual('Succeeded', done.Status__c, String.valueOf(done));
        Assert.areEqual(ODMergeService.FORMAT_PDF, done.Output_Format__c);
      }
    }
  }

  @IsTest
  static void aPdfNeedsTheHostedRendererNotTheNativeOne() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter(ODMergeService.FORMAT_PDF);
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      ODHostedSequenceMock mock = hosted(new List<String>());
      ODGenerationService.Request req = request(t.Id, a.Id);
      req.renderer = ODGenerationService.RENDERER_NATIVE;
      Test.startTest();
      ODGenerationService.Result r = ODGenerationService.generate(req);
      Test.stopTest();
      Assert.areEqual(
        ODGenerationService.ERR_PDF_NEEDS_RENDERER,
        r.errorCode,
        r.message
      );
      Assert.areEqual(0, mock.requests.size());
    }
  }

  @IsTest
  static void aThreeMegabyteWordFileFitsInOneCallout() {
    Integer threeMb = 3 * 1024 * 1024;
    Assert.areEqual(6000000, ODHostedRenderer.calloutLimitBytes());
    Assert.areEqual(threeMb, ODHostedRenderer.convertBodyBytes(threeMb, true));
    Integer asJson = ODHostedRenderer.convertBodyBytes(threeMb, false);
    Assert.isTrue(
      asJson < ODHostedRenderer.calloutLimitBytes(),
      asJson + ' bytes as Base64 JSON'
    );
  }

  @IsTest
  static void theRequestFormatReplacesTheTemplateFormat() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter(ODMergeService.FORMAT_PDF);
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      ODGenerationService.Request docx = request(t.Id, a.Id);
      docx.format = 'docx';
      ODGenerationService.Result r = ODGenerationService.generate(docx);
      Assert.areEqual('Succeeded', r.status, r.message);
      Assert.isTrue(r.message.contains('Letter Acme.docx'), r.message);

      Document_Template__c wordDocx = letter(ODMergeService.FORMAT_DOCX);
      ODGenerationService.Request pdf = request(wordDocx.Id, a.Id);
      pdf.format = 'PDF';
      Assert.areEqual(
        ODGenerationService.ERR_PDF_NEEDS_RENDERER,
        ODGenerationService.generate(pdf).errorCode
      );

      ODGenerationService.Request bad = request(t.Id, a.Id);
      bad.format = 'RTF';
      ODGenerationService.Result refused = ODGenerationService.generate(bad);
      Assert.areEqual(
        ODGenerationService.ERR_INVALID_REQUEST,
        refused.errorCode
      );
      Assert.isTrue(refused.message.contains('PDF or DOCX'), refused.message);

      // An HTML template asked for DOCX with the native renderer still makes a PDF, with a warning.
      Document_Template__c html = ODTestFactory.template(
        'Html',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerationService.Request htmlDocx = request(html.Id, a.Id);
      htmlDocx.format = 'DOCX';
      htmlDocx.renderer = ODGenerationService.RENDERER_NATIVE;
      ODGenerationService.Result htmlResult = ODGenerationService.generate(
        htmlDocx
      );
      Assert.areEqual('Succeeded', htmlResult.status, htmlResult.message);
      Assert.isTrue(
        htmlResult.message.contains('Acme.pdf'),
        htmlResult.message
      );
      Assert.isTrue(
        String.join(htmlResult.warnings, ' ').contains('Word (DOCX)'),
        String.valueOf(htmlResult.warnings)
      );
    }
  }

  @IsTest
  static void aWordTemplateWithoutAFileFailsToMerge() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODDocxTestData.wordTemplate(
        'Empty',
        'Account',
        null,
        'Published'
      );
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      ODGenerationService.Result r = ODGenerationService.generate(
        request(t.Id, a.Id)
      );
      Assert.areEqual(ODGenerationService.ERR_MERGE_FAILED, r.errorCode);
      Assert.isTrue(r.message.contains('no Word file'), r.message);

      Document_Template__c ok = letter(ODMergeService.FORMAT_DOCX);
      ODGenerationService.Result missing = ODGenerationService.generate(
        request(ok.Id, ODTestFactory.fakeId(Account.SObjectType))
      );
      Assert.areEqual(
        ODGenerationService.ERR_RECORD_NOT_FOUND,
        missing.errorCode,
        missing.message
      );
    }
  }
}
