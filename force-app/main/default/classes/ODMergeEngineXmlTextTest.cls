/** ODMergeEngine.Options.xmlText: output for Word XML parts. HTML mode is covered by ODMergeEngineTest. */
@IsTest
private class ODMergeEngineXmlTextTest {
  private static final String VT = String.fromCharArray(
    new List<Integer>{ 11 }
  );

  private static ODMergeEngine.Output xml(
    String source,
    Map<String, Object> data
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(source);
    System.assert(t.isValid(), String.valueOf(t.errors));
    ODMergeEngine.Options opts = new ODMergeEngine.Options();
    opts.xmlText = true;
    return ODMergeEngine.render(t, data, null, opts);
  }

  private static ODMergeEngine.Output html(
    String source,
    Map<String, Object> data
  ) {
    return ODMergeEngine.render(
      ODTemplateCompiler.compile(source),
      data,
      null,
      null
    );
  }

  @IsTest
  static void isOffByDefault() {
    Assert.isFalse(new ODMergeEngine.Options().xmlText);
  }

  @IsTest
  static void removesControlCharactersXmlForbids() {
    System.runAs(ODTestFactory.adminUser()) {
      String forbidden = String.fromCharArray(
        new List<Integer>{ 1, 8, 11, 12, 14, 31 }
      );
      Map<String, Object> data = new Map<String, Object>{
        'name' => 'A' +
        VT +
        'B',
        'description' => 'x' +
        forbidden +
        '\ty\r\nz'
      };
      ODMergeEngine.Output o = xml(
        '<w:t>{{Name}}|{{Description}}|{{{Name}}}</w:t>',
        data
      );
      Assert.areEqual('<w:t>AB|x\ty\r\nz|AB</w:t>', o.html);

      // HTML mode keeps the value as it is.
      Assert.areEqual(
        '<p>A' + VT + 'B</p>',
        html('<p>{{Name}}</p>', data).html
      );
    }
  }

  @IsTest
  static void tripleBraceIsEscapedTextWithOneWarningPerPath() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'description' => '<b>Bold</b> & "q"',
        'name' => 'Acme'
      };
      ODMergeEngine.Output o = xml(
        '<w:t>{{{Description}}} {{{Description}}} {{{Name}}}</w:t>',
        data
      );
      String escaped = '&lt;b&gt;Bold&lt;/b&gt; &amp; &quot;q&quot;';
      Assert.areEqual(
        '<w:t>' + escaped + ' ' + escaped + ' Acme</w:t>',
        o.html
      );
      Assert.areEqual(2, o.warnings.size(), String.valueOf(o.warnings));
      Assert.isTrue(
        o.warnings.contains(
          '{{{Description}}} was printed as text, because a Word template can\'t hold HTML.'
        ),
        String.valueOf(o.warnings)
      );
      Assert.isTrue(
        o.warnings.contains(
          '{{{Name}}} was printed as text, because a Word template can\'t hold HTML.'
        ),
        String.valueOf(o.warnings)
      );

      // HTML mode still sanitises and keeps the markup, with no warning.
      ODMergeEngine.Output h = html('{{{Description}}}', data);
      Assert.isTrue(h.html.contains('<b>Bold</b>'), h.html);
      Assert.isTrue(h.warnings.isEmpty(), String.valueOf(h.warnings));
    }
  }

  @IsTest
  static void chartPrintsNothingWithAWarning() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'lines' => new List<Object>{
          new Map<String, Object>{ 'name' => 'A', 'amount' => 10 }
        }
      };
      String tag = '{{chart Lines "bar" "Name" "Amount"}}';
      ODMergeEngine.Output o = xml('<w:t>[' + tag + ']</w:t>', data);
      Assert.areEqual('<w:t>[]</w:t>', o.html);
      Assert.areEqual(
        new List<String>{
          'The chart helper prints HTML, which a Word template can\'t hold, so it was left out.'
        },
        o.warnings
      );
      Assert.isTrue(html('<p>' + tag + '</p>', data).html.contains('<svg'));
    }
  }

  @IsTest
  static void htmlHelpersPrintNothingWithAWarningNamingTheHelper() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'logo' => 'https://example.com/logo.png',
        'name' => 'Acme'
      };
      for (String helper : new List<String>{ 'image', 'qr', 'barcode' }) {
        String arg = helper == 'image' ? 'Logo' : 'Name';
        ODMergeEngine.Output o = xml(
          '<w:t>[{{' + helper + ' ' + arg + '}}]</w:t>',
          data
        );
        Assert.areEqual('<w:t>[]</w:t>', o.html, helper);
        Assert.areEqual(
          new List<String>{
            'The ' +
            helper +
            ' helper prints HTML, which a Word template can\'t hold, so it was left out.'
          },
          o.warnings,
          helper
        );

        ODMergeEngine.Output h = html(
          '<p>{{' + helper + ' ' + arg + '}}</p>',
          data
        );
        Assert.isTrue(h.html.contains('<img'), helper + ': ' + h.html);
      }
    }
  }

  @IsTest
  static void linesKeepsLineBreaksAsText() {
    System.runAs(ODTestFactory.adminUser()) {
      ODMergeEngine.Output o = xml(
        '<w:t>{{lines Description}}</w:t>',
        new Map<String, Object>{ 'description' => 'a & b\r\nc\rd' }
      );
      Assert.areEqual('<w:t>a &amp; b\nc\nd</w:t>', o.html);
      Assert.isTrue(o.warnings.isEmpty(), String.valueOf(o.warnings));
    }
  }
}
