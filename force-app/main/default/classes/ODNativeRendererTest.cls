@IsTest
private class ODNativeRendererTest {
  private static ODMergeService.MergeResult merged(String body) {
    ODMergeService.MergeResult m = new ODMergeService.MergeResult();
    m.html =
      '<!doctype html><html><head><style>p{}</style></head><body>' +
      body +
      '</body></html>';
    m.fileName = 'Test.pdf';
    m.pageSize = 'A4';
    m.orientation = 'Portrait';
    m.marginMm = 20;
    return m;
  }

  @IsTest
  static void rendersPdf() {
    System.runAs(ODTestFactory.adminUser()) {
      ODMergeService.MergeResult m = merged('<p>Hello</p>');
      m.warnings = null;
      ODNativeRenderer r = new ODNativeRenderer();
      Blob pdf = r.render(m);
      Assert.isNotNull(pdf);
      Assert.isTrue(pdf.size() > 0);
      Assert.areEqual('Native', r.name());
      Assert.isNotNull(m.warnings);
    }
  }

  @IsTest
  static void movesRunningElementsDropsQrAndWarnsOnModernCss() {
    System.runAs(ODTestFactory.adminUser()) {
      List<String> warnings = new List<String>();
      String html = ODNativeRenderer.prepareHtml(
        '<html><body class="b"><p>Body</p><div class="x od-footer y"><div>Page <span class="od-page"></span></div></div>' +
          '<div class="od-header">Head</div><img class="od-qr" src="od-qr:1" data-od-qr="v" alt="QR code">' +
          '<div style="display: flex">f</div></body></html>',
        warnings
      );
      Assert.isTrue(
        html.startsWith(
          '<html><body class="b"><div class="od-header">Head</div><div class="x od-footer y"><div>Page <span class="od-page"></span></div></div><p>Body</p>'
        ),
        html
      );
      Assert.isFalse(html.contains('od-qr'), html);
      String all = String.join(warnings, ' ');
      Assert.isTrue(all.contains('QR codes'), all);
      Assert.isTrue(all.contains('flexbox or grid'), all);

      ODSettings.testOverride = new Document_Settings__mdt(
        Warn_On_Native_Fallback__c = false
      );
      List<String> quiet = new List<String>();
      ODNativeRenderer.prepareHtml(
        '<body><div style="display:grid"></div></body>',
        quiet
      );
      Assert.isTrue(quiet.isEmpty(), 'warning can be switched off');
    }
  }

  @IsTest
  static void leavesUnbalancedOrBodylessHtmlAlone() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        '<div class="od-header">x',
        ODNativeRenderer.moveToBodyStart(
          '<div class="od-header">x',
          'od-header'
        )
      );
      Assert.areEqual(
        '<p class="od-header-like">',
        ODNativeRenderer.moveToBodyStart(
          '<p class="od-header-like">',
          'od-header'
        )
      );
      Assert.areEqual(
        '<div class="od-footer">f</div><p>a</p>',
        ODNativeRenderer.moveToBodyStart(
          '<p>a</p><div class="od-footer">f</div>',
          'od-footer'
        )
      );
      Assert.areEqual(
        '',
        ODNativeRenderer.prepareHtml(null, new List<String>())
      );
    }
  }

  @IsTest
  static void inlinesFilesImagesAsDataUris() {
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion img = new ContentVersion(
        Title = 'logo',
        PathOnClient = 'logo.png',
        VersionData = EncodingUtil.base64Decode(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
        )
      );
      ContentVersion txt = new ContentVersion(
        Title = 'notes',
        PathOnClient = 'notes.txt',
        VersionData = Blob.valueOf('hi')
      );
      insert new List<ContentVersion>{ img, txt };
      img = [
        SELECT Id, ContentDocumentId
        FROM ContentVersion
        WHERE Id = :img.Id
      ];
      txt = [SELECT Id FROM ContentVersion WHERE Id = :txt.Id];
      List<String> warnings = new List<String>();
      String html = ODNativeRenderer.prepareHtml(
        '<body><img src="/sfc/servlet.shepherd/version/download/' +
          img.Id +
          '">' +
          '<img src="/sfc/servlet.shepherd/document/download/' +
          img.ContentDocumentId +
          '">' +
          '<img src="/sfc/servlet.shepherd/version/download/' +
          txt.Id +
          '"></body>',
        warnings
      );
      Assert.areEqual(2, html.countMatches('data:image/png;base64,'), html);
      Assert.isTrue(
        String.join(warnings, ' ').contains('could not be included'),
        String.valueOf(warnings)
      );
    }
  }

  @IsTest
  static void dropsBarcodesWithWarning() {
    System.runAs(ODTestFactory.adminUser()) {
      List<String> warnings = new List<String>();
      String html = ODNativeRenderer.prepareHtml(
        '<html><body><p>x</p><img class="od-barcode" src="od-bc:1" data-od-barcode="A1" alt="Barcode"></body></html>',
        warnings
      );
      Assert.isFalse(html.contains('od-barcode'), html);
      Assert.isTrue(html.contains('<p>x</p>'));
      Assert.isTrue(
        String.join(warnings, ' ').contains('Barcodes'),
        warnings[0]
      );

      List<String> none = new List<String>();
      ODNativeRenderer.prepareHtml('<body>od-barcode in text</body>', none);
      Assert.isTrue(
        none.isEmpty(),
        'text mentioning the class is not a barcode'
      );
    }
  }
}
