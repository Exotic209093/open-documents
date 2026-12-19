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
  static void watermarkStepsEscapedLettersAlongTheDiagonal() {
    Assert.areEqual('', ODNativeRenderer.watermarkHtml(' ', 'A4', null, 20));
    String a4 = ODNativeRenderer.watermarkHtml(' DRAFT ', 'A4', null, 20);
    Assert.isTrue(a4.startsWith('<div class="od-watermark"'), a4);
    Assert.isTrue(a4.contains('position: fixed'), a4);
    Assert.isTrue(a4.contains('width: 170mm; height: 257mm'), a4);
    Assert.areEqual(5, a4.countMatches('position: absolute'), a4);
    // 136 mm of diagonal for 5 letters: 35.4 mm type, first letter bottom left, last top right.
    Assert.isTrue(a4.contains('font-size: 35.4mm'), a4);
    Assert.isTrue(a4.contains('left: 18.2mm; top: 165.2mm;">D<'), a4);
    Assert.isTrue(a4.contains('left: 127mm; top: 56.4mm;">T<'), a4);

    String landscape = ODNativeRenderer.watermarkHtml(
      'A <B',
      'letter',
      'Landscape',
      10
    );
    Assert.isTrue(
      landscape.contains('width: 259.4mm; height: 195.9mm'),
      landscape
    );
    Assert.areEqual(
      3,
      landscape.countMatches('position: absolute'),
      'spaces are skipped'
    );
    Assert.isTrue(landscape.contains('>&lt;<'), landscape);
    Assert.isFalse(landscape.contains('><<'), landscape);
    Assert.isTrue(
      ODNativeRenderer.watermarkHtml('X', 'Tabloid', null, null)
        .contains('width: 170mm; height: 257mm'),
      'unknown sizes use A4 with the default margin'
    );
    Assert.isTrue(
      ODNativeRenderer.watermarkHtml('X', 'A4', null, 20)
        .contains('font-size: 40mm'),
      'type is at most 40 mm'
    );
  }

  @IsTest
  static void rendersWatermarkOnEveryPage() {
    System.runAs(ODTestFactory.adminUser()) {
      ODMergeService.MergeResult m = merged(
        '<p style="page-break-after: always">One</p><p>Two</p>'
      );
      m.watermark = 'DRAFT';
      m.warnings = new List<String>();
      Blob pdf = new ODNativeRenderer().render(m);
      Assert.isTrue(pdf.size() > 0);
      Assert.isTrue(m.warnings.isEmpty(), String.valueOf(m.warnings));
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
  static void checksLayoutInDocumentsLongerThanARegexCanRead() {
    System.runAs(ODTestFactory.adminUser()) {
      // About 1.3 million characters: one regex over all of it ends in "Regex too complicated".
      String rows = '<tr><td>Line item</td><td>1.00</td></tr>'.repeat(32500);
      List<String> none = new List<String>();
      String plain = '<html><body><table>' + rows + '</table></body></html>';
      Assert.areEqual(plain, ODNativeRenderer.prepareHtml(plain, none));
      Assert.isTrue(none.isEmpty(), String.join(none, ' '));

      List<String> warnings = new List<String>();
      ODNativeRenderer.prepareHtml(
        '<html><body><table>' +
          rows +
          '</table><div style="display: grid">g</div></body></html>',
        warnings
      );
      Assert.isTrue(
        String.join(warnings, ' ').contains('flexbox or grid'),
        'found at the end of a long document'
      );

      // A match that lies across the end of the first slice (200,000 characters) is still found.
      Pattern flex = Pattern.compile('display\\s*:\\s*flex');
      Assert.isTrue(
        ODNativeRenderer.found(
          flex,
          'x'.repeat(199995) + 'display: flex' + 'x'.repeat(1000)
        )
      );
      Assert.isFalse(ODNativeRenderer.found(flex, 'x'.repeat(450000)));
      Assert.isFalse(ODNativeRenderer.found(flex, ''));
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
  static void leavesFilesImagesForTheEngineAndWarnsAboutUnusableOnes() {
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
      String images =
        '<img src="/sfc/servlet.shepherd/version/download/' +
        img.Id +
        '">' +
        '<img src="/sfc/servlet.shepherd/document/download/' +
        img.ContentDocumentId +
        '">';
      // Blob.toPdf loads Files URLs itself and ignores data URIs, so the URLs stay.
      List<String> warnings = new List<String>();
      String html = ODNativeRenderer.prepareHtml(
        '<body>' + images + '</body>',
        warnings
      );
      Assert.areEqual('<body>' + images + '</body>', html);
      Assert.isTrue(warnings.isEmpty(), String.valueOf(warnings));

      // A File that is not an image, or that doesn't exist, gets one warning.
      for (
        String src : new List<String>{
          '/sfc/servlet.shepherd/version/download/' + txt.Id,
          '/sfc/servlet.shepherd/version/download/' +
          ODTestFactory.fakeId(ContentVersion.SObjectType)
        }
      ) {
        warnings = new List<String>();
        ODNativeRenderer.prepareHtml(
          '<body>' + images + '<img src="' + src + '"></body>',
          warnings
        );
        Assert.areEqual(1, warnings.size(), src);
        Assert.isTrue(
          warnings[0].contains('could not be included'),
          warnings[0]
        );
      }
    }
  }

  @IsTest
  static void warnsAboutHiddenAndNonImageFilesAndKeepsTheirUrls() {
    Id hidden = ODFileImagesTest.hiddenPng();
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion notes = ODFileImagesTest.textFile('notes');
      // Blob.toPdf loads Files URLs itself, so nothing is inlined; unusable Files still warn.
      for (Id fileId : new List<Id>{ notes.Id, hidden }) {
        List<String> warnings = new List<String>();
        String body =
          '<body>' +
          ODFileImagesTest.img(ODFileImagesTest.VERSION_PATH, fileId) +
          '</body>';
        String html = ODNativeRenderer.prepareHtml(body, warnings);
        Assert.areEqual(body, html);
        Assert.areEqual(1, warnings.size(), String.valueOf(warnings));
        Assert.isTrue(
          warnings[0].contains('could not be included'),
          warnings[0]
        );
      }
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
