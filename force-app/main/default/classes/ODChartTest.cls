@IsTest
private class ODChartTest {
  private static final String BAR = '{{chart Lines "bar" "Name" "Amount"}}';

  private static Map<String, Object> row(String name, Object amount) {
    return new Map<String, Object>{ 'name' => name, 'amount' => amount };
  }

  private static Map<String, Object> data(Integer rows) {
    List<Object> lines = new List<Object>();
    for (Integer i = 1; i <= rows; i++) {
      lines.add(row('Item ' + i, i * 10));
    }
    return new Map<String, Object>{ 'lines' => lines };
  }

  private static ODMergeEngine.Output render(
    String source,
    Map<String, Object> data,
    Map<String, Object> globals
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(source);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    return ODMergeEngine.render(t, data, globals, null);
  }

  private static Integer count(String html, String part) {
    return html.countMatches(part);
  }

  @IsTest
  static void drawsABarPerRowInTheBrandColour() {
    System.runAs(ODTestFactory.adminUser()) {
      ODMergeEngine.Output o = render(
        BAR,
        data(3),
        new Map<String, Object>{
          'brand' => new Map<String, Object>{ 'primarycolor' => '#123abc' }
        }
      );
      String html = o.html;
      Assert.isTrue(html.startsWith('<div class="od-chart od-chart-bar">'));
      Assert.isTrue(html.contains(ODChart.SVG_START), html);
      Assert.areEqual(3, count(html, '<rect '), html);
      Assert.areEqual(3, count(html, 'fill="#123abc"'), html);
      Assert.isTrue(html.contains('>Item 2</text>'), html);
      // Fallback table: one row per bar, hidden until a renderer shows it.
      Assert.isTrue(
        html.contains('<table class="od-chart-table" style="display:none">')
      );
      Assert.areEqual(3, count(html, '<tr>'));
      Assert.isTrue(html.contains('<td>Item 3</td><td>30</td>'), html);
      // An accessible name with the type and values; the in-browser renderer uses it as alt text.
      Assert.isTrue(
        html.contains(
          'role="img" aria-label="Bar chart: Item 1 10; Item 2 20; Item 3 30"'
        ),
        html
      );
      Assert.isTrue(o.warnings.isEmpty(), String.valueOf(o.warnings));
    }
  }

  @IsTest
  static void drawsALineWithPoints() {
    System.runAs(ODTestFactory.adminUser()) {
      String html = render(
          '{{chart Lines "LINE" "Name" "Amount"}}',
          data(4),
          null
        )
        .html;
      Assert.isTrue(html.startsWith('<div class="od-chart od-chart-line">'));
      Assert.areEqual(1, count(html, '<polyline '), html);
      Assert.areEqual(4, count(html, '<circle '), html);
      // No brand in the globals: the default colour.
      Assert.isTrue(
        html.contains('stroke="' + ODBranding.DEFAULT_PRIMARY + '"'),
        html
      );
      Assert.areEqual(0, count(html, '<rect '), html);
    }
  }

  @IsTest
  static void drawsAPieWithALegendAndSkipsValuesBelowOne() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> d = new Map<String, Object>{
        'lines' => new List<Object>{
          row('A', 30),
          row('Zero', 0),
          row('B', 10),
          row('Minus', -5),
          row('Blank', null)
        }
      };
      String html = render('{{chart Lines "pie" "Name" "Amount"}}', d, null)
        .html;
      Assert.isTrue(html.startsWith('<div class="od-chart od-chart-pie">'));
      Assert.areEqual(2, count(html, '<path '), html);
      Assert.isTrue(html.contains('>A (75'), html);
      Assert.isTrue(html.contains('>B (25'), html);
      Assert.isFalse(html.contains('Zero'), html);
      Assert.isFalse(html.contains('Minus'), html);
      Assert.areEqual(2, count(html, '<tr>'), html);
      // The larger slice takes the large-arc flag.
      Assert.isTrue(html.contains(' 0 1 1 '), html);
    }
  }

  @IsTest
  static void aPieReadsPastRowsWithoutAPositiveValue() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Object> lines = new List<Object>();
      for (Integer i = 1; i <= 51; i++) {
        lines.add(row('Skip ' + i, Math.mod(i, 2) == 0 ? 0 : -i));
      }
      for (Integer i = 1; i <= 9; i++) {
        lines.add(row('Slice ' + i, i));
      }
      ODMergeEngine.Output o = render(
        '{{chart Lines "pie" "Name" "Amount"}}',
        new Map<String, Object>{ 'lines' => lines },
        null
      );
      Assert.areEqual(9, count(o.html, '<path '), o.html);
      Assert.areEqual(9, count(o.html, '<tr>'), o.html);
      Assert.isFalse(o.html.contains('Skip'), o.html);
      Assert.isTrue(o.warnings.isEmpty(), String.valueOf(o.warnings));

      // More than 12 positive values after the rows without one: 12 slices and a warning.
      for (Integer i = 10; i <= 20; i++) {
        lines.add(row('Slice ' + i, i));
      }
      o = render(
        '{{chart Lines "pie" "Name" "Amount"}}',
        new Map<String, Object>{ 'lines' => lines },
        null
      );
      Assert.areEqual(ODChart.MAX_SLICES, count(o.html, '<path '), o.html);
      Assert.areEqual(1, o.warnings.size(), String.valueOf(o.warnings));
      Assert.isTrue(o.warnings[0].contains('at most 12 rows'));
    }
  }

  @IsTest
  static void drawsANearlyWholeSliceAsACircle() {
    System.runAs(ODTestFactory.adminUser()) {
      String html = render(
          '{{chart Lines "pie" "Name" "Amount"}}',
          new Map<String, Object>{
            'lines' => new List<Object>{ row('Big', 99999), row('Tiny', 1) }
          },
          null
        )
        .html;
      // The big slice's arc would start and end at the same point, which SVG skips.
      Assert.areEqual(1, count(html, '<circle '), html);
      // The tiny slice is too thin to draw but stays in the legend and the table.
      Assert.areEqual(0, count(html, '<path '), html);
      Assert.isTrue(html.contains('>Tiny ('), html);
      Assert.isTrue(html.contains('<td>Tiny</td>'), html);
    }
  }

  @IsTest
  static void drawsOneSliceAsACircle() {
    System.runAs(ODTestFactory.adminUser()) {
      String html = render(
          '{{chart Lines "pie" "Name" "Amount"}}',
          data(1),
          null
        )
        .html;
      Assert.areEqual(1, count(html, '<circle '), html);
      Assert.areEqual(0, count(html, '<path '), html);
    }
  }

  @IsTest
  static void rendersNothingForAnEmptyList() {
    System.runAs(ODTestFactory.adminUser()) {
      for (String type : ODChart.TYPES) {
        ODMergeEngine.Output o = render(
          '<p>{{chart Lines "' + type + '" "Name" "Amount"}}</p>',
          new Map<String, Object>{ 'lines' => new List<Object>() },
          null
        );
        Assert.areEqual('<p></p>', o.html, type);
        Assert.isTrue(o.warnings.isEmpty(), String.valueOf(o.warnings));
      }
      // Not a list, and a pie with no positive value.
      Assert.areEqual(
        '',
        render(BAR, new Map<String, Object>{ 'lines' => 'x' }, null).html
      );
      Assert.areEqual(
        '',
        render(
            '{{chart Lines "pie" "Name" "Amount"}}',
            new Map<String, Object>{
              'lines' => new List<Object>{ row('A', 0), row('B', -1) }
            },
            null
          )
          .html
      );
    }
  }

  @IsTest
  static void largeListsDrawTheFirstRowsWithAWarning() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> d = data(1000);
      ODMergeEngine.Output bar = render(BAR, d, null);
      Assert.areEqual(ODChart.MAX_POINTS, count(bar.html, '<rect '));
      Assert.areEqual(ODChart.MAX_POINTS, count(bar.html, '<tr>'));
      Assert.areEqual(1, bar.warnings.size(), String.valueOf(bar.warnings));
      Assert.isTrue(bar.warnings[0].contains('at most 50 rows'));
      // Labels are thinned out so they don't overlap.
      Assert.isTrue(count(bar.html, 'text-anchor="middle"') < 20, bar.html);

      ODMergeEngine.Output line = render(
        '{{chart Lines "line" "Name" "Amount"}}',
        d,
        null
      );
      Assert.areEqual(ODChart.MAX_POINTS, count(line.html, '<tr>'));
      // Too many points for markers.
      Assert.areEqual(0, count(line.html, '<circle '));

      ODMergeEngine.Output pie = render(
        '{{chart Lines "pie" "Name" "Amount"}}',
        d,
        null
      );
      Assert.areEqual(ODChart.MAX_SLICES, count(pie.html, '<path '));
      Assert.isTrue(pie.warnings[0].contains('at most 12 rows'));
    }
  }

  @IsTest
  static void negativeValuesDrawBelowTheAxis() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Double> scale = ODChart.niceScale(-30, 70);
      Assert.areEqual(-50, scale[0].intValue());
      Assert.areEqual(100, scale[1].intValue());
      Assert.areEqual(50, scale[2].intValue());
      scale = ODChart.niceScale(0, 0);
      Assert.areEqual(0, scale[0].intValue(), 'all zero still has a range');
      Assert.isTrue(scale[1] > 0);
      String html = render(
          BAR,
          new Map<String, Object>{
            'lines' => new List<Object>{ row('Up', 70), row('Down', -30) }
          },
          null
        )
        .html;
      Assert.areEqual(2, count(html, '<rect '), html);
      Assert.isTrue(html.contains('>-50</text>'), html);
    }
  }

  @IsTest
  static void escapesLabelsAndRejectsUnsafeColours() {
    System.runAs(ODTestFactory.adminUser()) {
      String html = render(
          BAR,
          new Map<String, Object>{
            'lines' => new List<Object>{ row('<script>"x"</script>', 1) }
          },
          new Map<String, Object>{
            'brand' => new Map<String, Object>{
              'primarycolor' => 'red" onload="alert(1)'
            }
          }
        )
        .html;
      Assert.isFalse(html.contains('<script>'), html);
      Assert.isFalse(html.contains('onload'), html);
      Assert.isTrue(html.contains('&lt;script&gt;'), html);
      Assert.isTrue(
        html.contains('fill="' + ODBranding.DEFAULT_PRIMARY + '"'),
        html
      );
      Assert.areEqual('rgb(1, 2, 3)', ODChart.safeColor(' rgb(1, 2, 3) '));
      Assert.areEqual('navy', ODChart.safeColor('navy'));
      Assert.areEqual(ODBranding.DEFAULT_PRIMARY, ODChart.safeColor('url(#x)'));
      Assert.areEqual('Abcd…', ODChart.cut('Abcdefgh', 5));
      Assert.areEqual('Abc', ODChart.cut('Abc', 5));
    }
  }

  @IsTest
  static void chartsAGroupByCount() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> d = new Map<String, Object>{
        'lines' => new List<Object>{
          new Map<String, Object>{ 'family' => 'Hardware' },
          new Map<String, Object>{ 'family' => 'Software' },
          new Map<String, Object>{ 'family' => 'Hardware' }
        }
      };
      String html = render(
          '{{chart (groupBy Lines "Family") "pie" "Key" "Count"}}',
          d,
          null
        )
        .html;
      Assert.isTrue(html.contains('<td>Hardware</td><td>2</td>'), html);
      Assert.isTrue(html.contains('<td>Software</td><td>1</td>'), html);
    }
  }

  @IsTest
  static void compilerChecksArgumentsAndCollectsFields() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, String> bad = new Map<String, String>{
        '{{chart "Lines" "bar" "Name" "Amount"}}' => 'needs a child list first',
        '{{chart Lines "donut" "Name" "Amount"}}' => '"bar", "line" or "pie"',
        '{{chart Lines bar "Name" "Amount"}}' => '"bar", "line" or "pie"',
        '{{chart Lines "bar" Name "Amount"}}' => 'field names in quotes',
        '{{chart Lines "bar" "Name" ""}}' => 'field names in quotes',
        '{{chart Lines "bar" "Name"}}' => 'takes 4 arguments, not 3'
      };
      for (String source : bad.keySet()) {
        List<ODTemplateCompiler.TemplateError> errors = ODTemplateCompiler.validate(
          source
        );
        Assert.areEqual(1, errors.size(), source);
        Assert.isTrue(
          errors[0].message.contains(bad.get(source)),
          source + ': ' + errors[0].message
        );
      }
      ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
        '{{chart OpportunityLineItems "bar" "Product2.Name" "TotalPrice"}}'
      );
      Assert.isTrue(t.isValid(), String.valueOf(t.errors));
      Assert.isTrue(t.globals.contains('brand'), 'loads the brand colour');
      Set<String> fields = t.collectFieldPaths().get('OpportunityLineItems');
      Assert.areEqual(
        new Set<String>{ 'Product2.Name', 'TotalPrice' },
        fields,
        'the type is not a field'
      );
    }
  }

  @IsTest
  static void nativeRendererShowsTables() {
    System.runAs(ODTestFactory.adminUser()) {
      String out = ODNativeRenderer.prepareHtml(twoCharts(), warnings(), false);
      Assert.isFalse(out.contains('<svg'), out);
      Assert.isFalse(out.contains('display:none'), out);
      Assert.areEqual(2, count(out, '<table class="od-chart-table">'));
      Assert.areEqual(1, collected.size(), String.valueOf(collected));
      Assert.isTrue(collected[0].contains('shows them as tables'));
      Assert.areEqual('<p>x</p>', ODChart.asTables('<p>x</p>'));
    }
  }

  @IsTest
  static void hostedRendererSendsSvgToAServiceThatDrawsCharts() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTestFactory.HostedMock mock = hostedMock();
      mock.features = new List<String>{ 'charts', 'later' };
      ODMergeService.MergeResult first = hostedMerge();
      ODMergeService.MergeResult second = hostedMerge();
      Test.startTest();
      new ODHostedRenderer().render(first);
      new ODHostedRenderer().render(second);
      Test.stopTest();
      String sent = sentHtml(mock);
      Assert.areEqual(2, count(sent, ODChart.SVG_START), sent);
      Assert.areEqual(
        2,
        count(sent, '<table class="od-chart-table" style="display:none">')
      );
      Assert.isTrue(first.warnings.isEmpty(), String.valueOf(first.warnings));
      Assert.isTrue(second.warnings.isEmpty(), String.valueOf(second.warnings));
      Assert.areEqual(1, mock.healthCalls, 'health is read once a transaction');
    }
  }

  @IsTest
  static void hostedRendererSendsTablesToAnOlderService() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTestFactory.HostedMock mock = hostedMock();
      ODMergeService.MergeResult m = hostedMerge();
      Test.startTest();
      new ODHostedRenderer().render(m);
      Test.stopTest();
      String sent = sentHtml(mock);
      Assert.isFalse(sent.contains('<svg'), sent);
      Assert.areEqual(2, count(sent, '<table class="od-chart-table">'));
      Assert.areEqual(
        new List<String>{ ODHostedRenderer.CHARTS_AS_TABLES_WARNING },
        m.warnings
      );
      Assert.areEqual(1, mock.healthCalls);
    }
  }

  @IsTest
  static void hostedRendererSendsTablesWhenHealthFails() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTestFactory.HostedMock mock = hostedMock();
      mock.features = new List<String>{ 'charts' };
      mock.healthStatus = 503;
      ODMergeService.MergeResult m = hostedMerge();
      ODMergeService.MergeResult plain = hostedMerge();
      plain.html = '<p>No chart</p>';
      Test.startTest();
      new ODHostedRenderer().render(plain);
      Assert.areEqual(0, mock.healthCalls, 'no chart, no health call');
      new ODHostedRenderer().render(m);
      Test.stopTest();
      Assert.isFalse(sentHtml(mock).contains('<svg'));
      Assert.areEqual(
        new List<String>{ ODHostedRenderer.CHARTS_AS_TABLES_WARNING },
        m.warnings
      );
    }
  }

  private static List<String> collected;

  private static List<String> warnings() {
    collected = new List<String>();
    return collected;
  }

  private static String twoCharts() {
    String chart = render(BAR, data(2), null).html;
    return '<html><body>' + chart + chart + '</body></html>';
  }

  private static ODTestFactory.HostedMock hostedMock() {
    ODSettings.testOverride = ODTestFactory.hostedSettings();
    ODTestFactory.HostedMock mock = new ODTestFactory.HostedMock();
    Test.setMock(HttpCalloutMock.class, mock);
    return mock;
  }

  private static ODMergeService.MergeResult hostedMerge() {
    ODMergeService.MergeResult m = new ODMergeService.MergeResult();
    m.html = twoCharts();
    m.fileName = 'Doc.pdf';
    return m;
  }

  private static String sentHtml(ODTestFactory.HostedMock mock) {
    return (String) ((Map<String, Object>) JSON.deserializeUntyped(
        mock.lastRequest.getBody()
      ))
      .get('html');
  }

  @IsTest
  static void studioWarnsThatNativeShowsATable() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ODNativeCompat.Warning> ws = ODNativeCompat.check(
        '<p>{{chart Lines "bar" "Name" "Amount"}}</p>',
        '',
        ODNativeCompat.SEVERITY_WARNING
      );
      Assert.areEqual(1, ws.size(), String.valueOf(ws));
      Assert.areEqual('chart', ws[0].feature);
      Assert.areEqual(1, ws[0].line);
      Assert.areEqual(6, ws[0].column);
      // Hosted shows charts as tables too, so a chart is never downgraded to info.
      ws = ODNativeCompat.check(
        '<p>{{chart Lines "bar" "Name" "Amount"}}{{qr Id}}</p>',
        '',
        ODNativeCompat.SEVERITY_INFO
      );
      Assert.areEqual(2, ws.size(), String.valueOf(ws));
      for (ODNativeCompat.Warning w : ws) {
        Assert.areEqual(
          w.feature == 'chart'
            ? ODNativeCompat.SEVERITY_WARNING
            : ODNativeCompat.SEVERITY_INFO,
          w.severity,
          w.feature
        );
      }
    }
  }
}
