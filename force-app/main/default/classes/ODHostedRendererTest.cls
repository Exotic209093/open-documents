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
  static void headerLookupWithoutMatchIsNull() {
    HttpResponse res = new HttpResponse();
    res.setHeader('Other', 'x');
    Assert.isNull(ODHostedRenderer.header(res, 'X-Page-Count'));
    Assert.areEqual('x', ODHostedRenderer.header(res, 'other'));
  }
}
