@IsTest
private class ODNativeCompatTest {
  private static Map<String, ODNativeCompat.Warning> byFeature(
    List<ODNativeCompat.Warning> ws,
    String source
  ) {
    Map<String, ODNativeCompat.Warning> out = new Map<String, ODNativeCompat.Warning>();
    for (ODNativeCompat.Warning w : ws) {
      if (w.source == source) {
        out.put(w.feature, w);
      }
    }
    return out;
  }

  private static ODNativeCompat.Warning only(String css) {
    List<ODNativeCompat.Warning> ws = ODNativeCompat.check(
      null,
      css,
      ODNativeCompat.SEVERITY_WARNING
    );
    Assert.areEqual(1, ws.size(), css + ' -> ' + String.valueOf(ws));
    return ws[0];
  }

  @IsTest
  static void findsEveryUnsupportedFeatureInCss() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, String> cases = new Map<String, String>{
        'flexbox' => '.a { display: flex; }',
        'grid' => '.a { display:inline-grid }',
        'css-variables' => '.a { color: var(--brand); }',
        'css-math' => '.a { width: calc(100% - 10mm); }',
        'units' => '.a { margin: 0 1.5rem; }',
        'alpha-colour' => '.a { background: rgba(0, 0, 0, 0.5); }',
        'gradient' => '.a { background-image: linear-gradient(red, blue); }',
        'transform' => '.a { -webkit-transform: rotate(5deg); }',
        'shadow' => '.a { box-shadow: 0 0 2px #000; }',
        'opacity' => '.a { opacity: 0.5; }',
        'filter' => '.a { filter: grayscale(1); }',
        'border-radius' => '.a { border-top-left-radius: 2mm; }',
        'multi-column' => '.a { column-count: 2; }',
        'css3-selector' => 'tr:nth-child(even) td { background: #eee; }'
      };
      for (String feature : cases.keySet()) {
        ODNativeCompat.Warning w = only(cases.get(feature));
        Assert.areEqual(feature, w.feature, cases.get(feature));
        Assert.areEqual(ODNativeCompat.SOURCE_CSS, w.source);
        Assert.areEqual(ODNativeCompat.SEVERITY_WARNING, w.severity);
        Assert.areEqual(1, w.line);
        Assert.isTrue(w.message.contains('native renderer'), w.message);
      }
    }
  }

  @IsTest
  static void ignoresCssTheNativeRendererDraws() {
    System.runAs(ODTestFactory.adminUser()) {
      String css = String.join(
        new List<String>{
          'body { font-family: Helvetica; font-size: 10pt; color: rgb(0, 0, 0); }',
          'h1 { text-transform: uppercase; margin: 1em 0; }',
          '.row { display: table; width: 100%; }',
          '.cell { display: table-cell; float: left; }',
          'li:first-child, li + li { color: #336699; }',
          'table { grid-template-columns: none; page-break-inside: avoid; }',
          '@media print { .x { display: block; } }',
          '.a::before { content: "x"; }',
          '/* display: flex; opacity: 0.5 */',
          '.od-header { position: running(odHeader); }',
          '.mt-2rem, .w-50vw { max-width: 40mm; min-height: 2mm; }'
        },
        '\n'
      );
      List<ODNativeCompat.Warning> ws = ODNativeCompat.check(
        null,
        css,
        ODNativeCompat.SEVERITY_WARNING
      );
      Assert.isTrue(ws.isEmpty(), String.valueOf(ws));
      Assert.isTrue(
        ODNativeCompat.check(' ', '', ODNativeCompat.SEVERITY_WARNING).isEmpty()
      );
    }
  }

  @IsTest
  static void locatesTheFirstOccurrenceAndCounts() {
    System.runAs(ODTestFactory.adminUser()) {
      String css = 'p { margin: 0; }\n.a {\n  display: flex;\n}\n.b { display: inline-flex; }';
      ODNativeCompat.Warning w = only(css);
      Assert.areEqual('flexbox', w.feature);
      Assert.areEqual(3, w.line);
      Assert.areEqual(12, w.column);
      Assert.areEqual(2, w.count);
      Assert.areEqual(
        'Line 3, column 12 of the CSS: ' + w.message,
        w.toString()
      );
    }
  }

  @IsTest
  static void scansStyleAttributesAndBlocksInTheBody() {
    System.runAs(ODTestFactory.adminUser()) {
      String html = String.join(
        new List<String>{
          '<style>',
          '  .box { border-radius: 4mm; }',
          '</style>',
          '<!-- <div style="display: grid"></div> -->',
          '{{!-- <div style="opacity: 0.4"></div> --}}',
          '<p>Use display: flex and opacity: 0 in prose without a warning.</p>',
          '<div class="row" style="display:flex; gap: 2mm">',
          '  <span style=\'color: hsl(0, 0%, 20%)\'>{{Name}}</span>',
          '</div>',
          '<STYLE type="text/css">tr:last-child td { color: red; }</STYLE>'
        },
        '\n'
      );
      List<ODNativeCompat.Warning> ws = ODNativeCompat.check(
        html,
        '.x { display: grid; }',
        ODNativeCompat.SEVERITY_INFO
      );
      Map<String, ODNativeCompat.Warning> h = byFeature(
        ws,
        ODNativeCompat.SOURCE_HTML
      );
      Assert.areEqual(
        new Set<String>{
          'border-radius',
          'flexbox',
          'alpha-colour',
          'css3-selector'
        },
        h.keySet(),
        String.valueOf(ws)
      );
      Assert.areEqual(2, h.get('border-radius').line);
      Assert.areEqual(10, h.get('border-radius').column);
      Assert.areEqual(7, h.get('flexbox').line);
      Assert.areEqual(33, h.get('flexbox').column);
      Assert.areEqual(8, h.get('alpha-colour').line);
      Assert.areEqual(10, h.get('css3-selector').line);
      Assert.areEqual(ODNativeCompat.SEVERITY_INFO, h.get('flexbox').severity);
      // HTML warnings come first, in document order, then the CSS field.
      Assert.areEqual('border-radius', ws[0].feature);
      Assert.areEqual(ODNativeCompat.SOURCE_CSS, ws[ws.size() - 1].source);
      Assert.areEqual('grid', ws[ws.size() - 1].feature);
    }
  }

  @IsTest
  static void locatesQrCodesAndBarcodes() {
    System.runAs(ODTestFactory.adminUser()) {
      String html =
        '<p>{{Name}} (qr code below)</p>\n' +
        '{{!-- {{qr Id}} --}}\n' +
        '<div>{{#if Id}}{{{qr Id}}}{{/if}} {{qr (lower Name)}}</div>\n' +
        '<p>{{lower (barcode Name)}}</p>';
      Map<String, ODNativeCompat.Warning> h = byFeature(
        ODNativeCompat.check(html, null, ODNativeCompat.SEVERITY_WARNING),
        ODNativeCompat.SOURCE_HTML
      );
      Assert.areEqual(new Set<String>{ 'qr', 'barcode' }, h.keySet());
      Assert.areEqual(3, h.get('qr').line);
      Assert.areEqual(19, h.get('qr').column);
      Assert.areEqual(2, h.get('qr').count);
      Assert.areEqual(4, h.get('barcode').line);
      Assert.areEqual(13, h.get('barcode').column);
      Assert.isTrue(h.get('qr').message.contains('QR codes'));
    }
  }

  @IsTest
  static void severityFollowsThePreferredRendererAndHostedSetting() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt(
        Hosted_Renderer_Enabled__c = false
      );
      for (String r : new List<String>{ null, 'Auto', 'Hosted', 'Native' }) {
        Assert.areEqual(
          ODNativeCompat.SEVERITY_WARNING,
          ODNativeCompat.severityFor(r),
          'renderer ' + r
        );
      }
      ODSettings.testOverride = new Document_Settings__mdt(
        Hosted_Renderer_Enabled__c = true,
        Named_Credential__c = 'OD_Hosted'
      );
      for (
        String r : new List<String>{ null, 'Auto', 'In_Browser', 'Hosted' }
      ) {
        Assert.areEqual(
          ODNativeCompat.SEVERITY_INFO,
          ODNativeCompat.severityFor(r),
          'renderer ' + r
        );
      }
      Assert.areEqual(
        ODNativeCompat.SEVERITY_WARNING,
        ODNativeCompat.severityFor('native')
      );
    }
  }
}
