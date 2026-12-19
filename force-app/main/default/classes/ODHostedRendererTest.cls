@IsTest
private class ODHostedRendererTest {
  private static Integer checks = 0;

  private static ODMergeService.MergeResult merged() {
    ODMergeService.MergeResult m = new ODMergeService.MergeResult();
    m.html = '<!doctype html><html><body><p>x</p></body></html>';
    m.fileName = 'Doc.pdf';
    m.pageSize = 'Letter';
    m.orientation = 'Landscape';
    m.marginMm = 15;
    m.warnings = new List<String>();
    return m;
  }

  @IsTest
  static void postsHtmlAndPageOptionsAndReturnsPdf() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODTestFactory.HostedMock mock = new ODTestFactory.HostedMock();
      Test.setMock(HttpCalloutMock.class, mock);
      ODHostedRenderer r = new ODHostedRenderer();
      Test.startTest();
      Blob pdf = r.render(merged());
      Test.stopTest();
      Assert.areEqual('%PDF-1.7 hosted', pdf.toString());
      Assert.areEqual(3, r.lastPageCount);
      Assert.areEqual('Hosted', r.name());
      Assert.areEqual(
        'callout:OD_Renderer/v1/render',
        mock.lastRequest.getEndpoint()
      );
      Assert.areEqual('POST', mock.lastRequest.getMethod());
      Assert.areEqual(
        'application/json',
        mock.lastRequest.getHeader('Content-Type')
      );
      Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(
        mock.lastRequest.getBody()
      );
      Assert.areEqual('Letter', body.get('pageSize'));
      Assert.areEqual('Landscape', body.get('orientation'));
      Assert.areEqual(15, body.get('marginMm'));
      Assert.areEqual('Doc.pdf', body.get('fileName'));
      Assert.isTrue(((String) body.get('html')).contains('<p>x</p>'));
    }
  }

  @IsTest
  static void convertsAWordFileWithTheSameErrorRules() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODHostedSequenceMock mock = new ODHostedSequenceMock();
      mock.features = new List<String>{
        ODHostedRenderer.CONVERT_BINARY_FEATURE
      };
      mock.add(200, null).add(429, '30').add(500, null);
      mock.fail('You have uncommitted work pending. Please commit or rollback');
      Test.setMock(HttpCalloutMock.class, mock);
      Blob docx = Blob.valueOf('PK fake word file');
      ODHostedRenderer r = new ODHostedRenderer();
      Test.startTest();
      Assert.areEqual(
        '%PDF-1.7 hosted',
        r.convertDocx(docx, 'Letter.docx').toString()
      );
      Assert.areEqual(1, r.lastPageCount);
      Assert.areEqual(
        'callout:OD_Renderer' + ODHostedRenderer.CONVERT_PATH,
        mock.requests[0].getEndpoint()
      );
      Assert.areEqual(
        docx.toString(),
        mock.requests[0].getBodyAsBlob().toString()
      );
      Assert.areEqual(1, mock.healthCalls);
      try {
        r.convertDocx(docx, 'Letter.docx');
        Assert.fail('busy');
      } catch (ODHostedRenderer.RetryableException e) {
        Assert.areEqual(429, e.statusCode);
        Assert.areEqual(30, e.retryAfterSeconds);
      }
      try {
        r.convertDocx(docx, 'Letter.docx');
        Assert.fail('error');
      } catch (ODHostedRenderer.RetryableException e) {
        Assert.fail('a 500 is not retryable');
      } catch (ODException e) {
        Assert.isTrue(e.getMessage().contains('500'), e.getMessage());
      }
      try {
        r.convertDocx(docx, 'Letter.docx');
        Assert.fail('pending work');
      } catch (ODHostedRenderer.RetryableException e) {
        Assert.isTrue(e.pendingWork);
      }
      try {
        r.convertDocx(null, 'Letter.docx');
        Assert.fail('no file');
      } catch (ODException e) {
        Assert.isTrue(e.getMessage().contains('no Word file'), e.getMessage());
      }
      Test.stopTest();
      Assert.areEqual(1, mock.healthCalls, 'health is read once');
    }
  }

  @IsTest
  static void reportsServiceErrors() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODTestFactory.HostedMock mock = new ODTestFactory.HostedMock();
      mock.status = 503;
      Test.setMock(HttpCalloutMock.class, mock);
      // startTest lets callouts follow the DML that created the user.
      Test.startTest();
      assertThrows('returned 503: Engine overloaded');
      mock.body = 'plain text failure';
      assertThrows('plain text failure');
      mock.body = '{"other":1}';
      assertThrows('{"other":1}');
      mock.body = '';
      assertThrows('returned 503: Error');
      Test.stopTest();
      Assert.areEqual(4, checks, 'every check ran');
    }
  }

  @IsTest
  static void needsNamedCredential() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt(
        Hosted_Renderer_Enabled__c = true
      );
      assertThrows('no Named Credential');
      Assert.areEqual(1, checks, 'every check ran');
    }
  }

  @IsTest
  static void reportsUnreachableService() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      Test.setMock(HttpCalloutMock.class, new FailingMock());
      Test.startTest();
      assertThrows('could not be reached');
      Test.stopTest();
      Assert.areEqual(1, checks, 'every check ran');
    }
  }

  private class FailingMock implements HttpCalloutMock {
    public HTTPResponse respond(HttpRequest req) {
      throw new CalloutException('Unauthorized endpoint');
    }
  }

  private static void assertThrows(String fragment) {
    checks++;
    try {
      new ODHostedRenderer().render(merged());
      Assert.fail('expected ODException');
    } catch (ODException e) {
      Assert.isTrue(e.getMessage().contains(fragment), e.getMessage());
    }
  }

  @IsTest
  static void sendsWatermarkAndWarnsWhenTheServiceIgnoresIt() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODTestFactory.HostedMock mock = new ODTestFactory.HostedMock();
      Test.setMock(HttpCalloutMock.class, mock);
      ODHostedRenderer r = new ODHostedRenderer();
      Test.startTest();
      ODMergeService.MergeResult none = merged();
      r.render(none);
      Assert.isFalse(mock.lastRequest.getBody().contains('watermark'));
      Assert.isTrue(none.warnings.isEmpty(), String.valueOf(none.warnings));

      ODMergeService.MergeResult drawn = merged();
      drawn.watermark = 'DRAFT';
      r.render(drawn);
      Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(
        mock.lastRequest.getBody()
      );
      Assert.areEqual('DRAFT', body.get('watermark'));
      Assert.isTrue(drawn.warnings.isEmpty(), String.valueOf(drawn.warnings));

      mock.drawsWatermark = false;
      ODMergeService.MergeResult ignored = merged();
      ignored.watermark = 'DRAFT';
      r.render(ignored);
      Test.stopTest();
      Assert.areEqual(
        new List<String>{ ODHostedRenderer.WATERMARK_MISSING_WARNING },
        ignored.warnings
      );
    }
  }

  @IsTest
  static void readsLowerCasePageCountAndSendsDocxFormat() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODTestFactory.HostedMock mock = new ODTestFactory.HostedMock();
      mock.pageCountHeader = 'x-page-count';
      Test.setMock(HttpCalloutMock.class, mock);
      ODMergeService.MergeResult m = merged();
      m.fileName = 'Doc.docx';
      m.outputFormat = 'DOCX';
      ODHostedRenderer r = new ODHostedRenderer();
      Test.startTest();
      r.render(m);
      Test.stopTest();
      Assert.areEqual(3, r.lastPageCount, 'header lookup ignores case');
      Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(
        mock.lastRequest.getBody()
      );
      Assert.areEqual('docx', body.get('format'));
      Assert.isTrue(
        mock.lastRequest.getHeader('Accept').contains('wordprocessingml')
      );
    }
  }

  @IsTest
  static void busyStatusesAreRetryableWithRetryAfter() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODHostedSequenceMock mock = new ODHostedSequenceMock()
        .add(429, '30')
        .add(503, null)
        .add(504, 'Wed, 21 Oct 2026 07:28:00 GMT');
      Test.setMock(HttpCalloutMock.class, mock);
      Test.startTest();
      ODHostedRenderer.RetryableException e429 = retryable();
      ODHostedRenderer.RetryableException e503 = retryable();
      ODHostedRenderer.RetryableException e504 = retryable();
      Test.stopTest();
      Assert.areEqual(429, e429.statusCode);
      Assert.areEqual(30, e429.retryAfterSeconds);
      Assert.isFalse(e429.pendingWork);
      Assert.isTrue(
        e429.getMessage().contains('returned 429: Status 429'),
        e429.getMessage()
      );
      Assert.areEqual(503, e503.statusCode);
      Assert.isNull(e503.retryAfterSeconds);
      Assert.areEqual(504, e504.statusCode);
      Assert.isNull(e504.retryAfterSeconds, 'HTTP dates are not used');
    }
  }

  @IsTest
  static void otherStatusesAreNotRetryable() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      Test.setMock(
        HttpCalloutMock.class,
        new ODHostedSequenceMock().add(400, null).add(500, '5')
      );
      Test.startTest();
      for (Integer status : new List<Integer>{ 400, 500 }) {
        try {
          new ODHostedRenderer().render(merged());
          Assert.fail('expected ODException');
        } catch (ODHostedRenderer.RetryableException e) {
          Assert.fail(status + ' must not be retryable');
        } catch (ODException e) {
          Assert.isTrue(
            e.getMessage().contains('returned ' + status),
            e.getMessage()
          );
        }
      }
      Test.stopTest();
    }
  }

  @IsTest
  static void calloutRefusedForUncommittedWorkIsRetryable() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      Test.setMock(
        HttpCalloutMock.class,
        new ODHostedSequenceMock()
          .fail(
            'You have uncommitted work pending. Please commit or rollback before calling out'
          )
      );
      Test.startTest();
      ODHostedRenderer.RetryableException e = retryable();
      Test.stopTest();
      Assert.isTrue(e.pendingWork);
      Assert.isNull(e.statusCode);
      Assert.isTrue(
        e.getMessage().contains('after a record change'),
        e.getMessage()
      );
      Assert.isTrue(
        ODHostedRenderer.isPendingWork(
          'Callout from triggers are currently not supported.'
        )
      );
      Assert.isFalse(ODHostedRenderer.isPendingWork('Read timed out'));
      Assert.isFalse(ODHostedRenderer.isPendingWork(null));
    }
  }

  @IsTest
  static void calloutTimeUsedUpIsRetryable() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      Test.setMock(
        HttpCalloutMock.class,
        new ODHostedSequenceMock()
          .fail('Exceeded maximum time allotted for callout (120000 ms)')
      );
      Test.startTest();
      ODHostedRenderer.RetryableException e = retryable();
      Test.stopTest();
      Assert.isTrue(e.calloutTimeUsed);
      Assert.isFalse(e.pendingWork);
      Assert.isTrue(
        e.getMessage().contains('can\'t be called again in this transaction'),
        e.getMessage()
      );
    }
  }

  @IsTest
  static void parsesRetryAfterSeconds() {
    Assert.isNull(ODHostedRenderer.retryAfterSeconds(null));
    Assert.isNull(ODHostedRenderer.retryAfterSeconds(' '));
    Assert.isNull(ODHostedRenderer.retryAfterSeconds('-5'));
    Assert.areEqual(12, ODHostedRenderer.retryAfterSeconds(' 12 '));
    Assert.areEqual(999999, ODHostedRenderer.retryAfterSeconds('99999999999'));
  }

  @IsTest
  static void inlinesFilesImagesBeforeTheCallout() {
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion logo = ODFileImagesTest.png('logo');
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODTestFactory.HostedMock mock = new ODTestFactory.HostedMock();
      Test.setMock(HttpCalloutMock.class, mock);
      ODMergeService.MergeResult m = merged();
      m.html =
        '<body>' +
        ODFileImagesTest.img(ODFileImagesTest.VERSION_PATH, logo.Id) +
        ODFileImagesTest.img(
          ODFileImagesTest.DOCUMENT_PATH,
          logo.ContentDocumentId
        ) +
        '</body>';
      Test.startTest();
      new ODHostedRenderer().render(m);
      Test.stopTest();
      String body = mock.lastRequest.getBody();
      String html = (String) ((Map<String, Object>) JSON.deserializeUntyped(
          body
        ))
        .get('html');
      Assert.areEqual(2, html.countMatches('data:image/png;base64,'), html);
      Assert.isFalse(body.contains('/sfc/servlet.shepherd/'), body);
      Assert.isTrue(m.warnings.isEmpty(), String.valueOf(m.warnings));
      Assert.isTrue(
        m.html.contains('/sfc/servlet.shepherd/'),
        'the merge result keeps its links; only the request is inlined'
      );
    }
  }

  @IsTest
  static void warnsAboutEveryFilesImageLeftOut() {
    Id hidden = ODFileImagesTest.hiddenPng();
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion big = ODFileImagesTest.png('big');
      ContentVersion notes = ODFileImagesTest.textFile('notes');
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODTestFactory.HostedMock mock = new ODTestFactory.HostedMock();
      Test.setMock(HttpCalloutMock.class, mock);
      ODHostedRenderer.maxImageBytesOverride = 10;
      ODMergeService.MergeResult m = merged();
      m.warnings = null;
      m.html =
        '<body>' +
        ODFileImagesTest.img(ODFileImagesTest.VERSION_PATH, big.Id) +
        ODFileImagesTest.img(ODFileImagesTest.VERSION_PATH, notes.Id) +
        ODFileImagesTest.img(ODFileImagesTest.VERSION_PATH, hidden) +
        '</body>';
      Test.startTest();
      new ODHostedRenderer().render(m);
      Test.stopTest();
      Assert.isFalse(mock.lastRequest.getBody().contains('data:image'));
      String all = String.join(m.warnings, ' ');
      Assert.areEqual(3, m.warnings.size(), all);
      Assert.isTrue(all.contains('"big.png" (0.1 MB) is too large'), all);
      Assert.isTrue(
        all.contains('"notes.txt" is not a PNG, JPEG, GIF or BMP image'),
        all
      );
      Assert.isTrue(
        all.contains(hidden + ') was not found, or you don\'t have access'),
        all
      );
    }
  }

  private static ODHostedRenderer.RetryableException retryable() {
    try {
      new ODHostedRenderer().render(merged());
    } catch (ODHostedRenderer.RetryableException e) {
      return e;
    }
    Assert.fail('expected RetryableException');
    return null;
  }

  @IsTest
  static void headerLookupWithoutMatchIsNull() {
    HttpResponse res = new HttpResponse();
    res.setHeader('Other', 'x');
    Assert.isNull(ODHostedRenderer.header(res, 'X-Page-Count'));
    Assert.areEqual('x', ODHostedRenderer.header(res, 'other'));
  }
}
