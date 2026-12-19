@IsTest
private class ODMergeEngineTest {
  private static String run(String source, Map<String, Object> data) {
    return output(source, data, null).html;
  }

  private static ODMergeEngine.Output output(
    String source,
    Map<String, Object> data,
    Map<String, Object> globals
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(source);
    System.assert(t.isValid(), String.valueOf(t.errors));
    return ODMergeEngine.render(t, data, globals, null);
  }

  private static Map<String, Object> row(String name, Decimal amount) {
    return new Map<String, Object>{ 'name' => name, 'amount' => amount };
  }

  @IsTest
  static void escapesEveryDoubleBraceOutput() {
    System.runAs(ODTestFactory.adminUser()) {
      String html = run(
        '<p title="{{Name}}">{{Name}}</p>',
        new Map<String, Object>{ 'name' => '<b>"A" & \'B\'</b>' }
      );
      Assert.areEqual(
        '<p title="&lt;b&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/b&gt;">&lt;b&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/b&gt;</p>',
        html
      );
      Assert.areEqual('', ODMergeEngine.escapeHtml(null));
      Assert.areEqual('plain', ODMergeEngine.escapeHtml('plain'));
    }
  }

  @IsTest
  static void sanitisesTripleBraceOutput() {
    System.runAs(ODTestFactory.adminUser()) {
      String dirty =
        '<p onclick="steal()">Hi <b>there</b></p><script>alert(1)</script><style>p{}</style>' +
        '<iframe src="x"></iframe><object data="y"></object><embed src="z">' +
        '<a href="javascript:alert(1)">a</a><a href=\' JaVaScRiPt:alert(1)\'>b</a>' +
        '<a href="&#106;avascript:alert(1)">c</a><a href="&#x6A;avascript:x">d</a>' +
        '<img src=x onerror=alert(1)><a href="vbscript:x">e</a><a href="https://ok.example/">ok</a>' +
        '<div style="width: expression(alert(1))">s</div><svg onload="x"><circle/></svg>';
      String html = run(
        '{{{Description}}}',
        new Map<String, Object>{ 'description' => dirty }
      );
      Assert.isFalse(html.containsIgnoreCase('<script'), html);
      Assert.isFalse(html.containsIgnoreCase('<style'), html);
      Assert.isFalse(html.containsIgnoreCase('<iframe'), html);
      Assert.isFalse(html.containsIgnoreCase('<object'), html);
      Assert.isFalse(html.containsIgnoreCase('<embed'), html);
      Assert.isFalse(html.containsIgnoreCase('<svg'), html);
      Assert.isFalse(html.containsIgnoreCase('onclick'), html);
      Assert.isFalse(html.containsIgnoreCase('onerror'), html);
      Assert.isFalse(html.containsIgnoreCase('javascript'), html);
      Assert.isFalse(html.containsIgnoreCase('&#106;'), html);
      Assert.isFalse(html.containsIgnoreCase('vbscript'), html);
      Assert.isFalse(html.containsIgnoreCase('expression('), html);
      Assert.isTrue(html.contains('<b>there</b>'), html);
      Assert.isTrue(html.contains('href="https://ok.example/"'), html);
      Assert.areEqual('no tags', ODMergeEngine.sanitizeHtml('no tags'));
      Assert.areEqual('', ODMergeEngine.sanitizeHtml(null));
      Assert.areEqual('<i>x</i>', ODMergeEngine.sanitizeHtml('<i>x</i>'));
    }
  }

  @IsTest
  static void sanitiserRepeatsUntilNothingIsLeft() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, String> cases = new Map<String, String>{
        'nested script' => '<p>a</p><scr<script>ipt>alert(1)</scr<script>ipt>',
        'nested close' => '<scr<script>ipt>alert(1)</scr</script>ipt>',
        'slash before onerror' => '<img/onerror=alert(1) src=x>',
        'slash before onload' => '<svg/onload=alert(1)>',
        'quote before onerror' => '<img src="x"onerror="alert(1)">',
        'entity href' => '<a href="&#106;avascript&#58;alert(1)">a</a>',
        'hex entity href' => '<a href="&#X6A;&#x61;vascript:alert(1)">a</a>',
        'named entity href' => '<a href="javascript&colon;alert(1)">a</a>',
        'tab entity href' => '<a href="java&Tab;script:alert(1)">a</a>',
        'srcdoc iframe' => '<iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe>',
        'srcdoc elsewhere' => '<p srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;">p</p>',
        'formaction' => '<button formaction="javascript:alert(1)">b</button>',
        'unclosed script' => '<p>a</p><script src=https://x.example/a.js',
        'css escape' => '<p style="background:url(java\\73 cript:alert(1))">p</p>',
        'css comment' => '<p style="width:expr/**/ession(alert(1))">p</p>',
        'html data url' => '<a href="data:text/html;base64,PHNjcmlwdD4=">a</a>'
      };
      for (String label : cases.keySet()) {
        String html = ODMergeEngine.sanitizeHtml(cases.get(label));
        String lower = html.toLowerCase();
        Assert.isFalse(lower.contains('<script'), label + ': ' + html);
        Assert.isFalse(lower.contains('<svg'), label + ': ' + html);
        Assert.isFalse(lower.contains('<iframe'), label + ': ' + html);
        Assert.isFalse(lower.contains('onerror'), label + ': ' + html);
        Assert.isFalse(lower.contains('onload'), label + ': ' + html);
        Assert.isFalse(lower.contains('srcdoc'), label + ': ' + html);
        Assert.isFalse(lower.contains('formaction'), label + ': ' + html);
        Assert.isFalse(lower.contains('javascript'), label + ': ' + html);
        Assert.isFalse(lower.contains('&#106;'), label + ': ' + html);
        Assert.isFalse(lower.contains('ession('), label + ': ' + html);
        Assert.isFalse(lower.contains('data:text/html'), label + ': ' + html);
      }
      Assert.areEqual(
        '<p>a</p>',
        ODMergeEngine.sanitizeHtml(cases.get('nested script'))
      );
      Assert.areEqual(
        '<img/ src=x>',
        ODMergeEngine.sanitizeHtml(cases.get('slash before onerror'))
      );
      Assert.areEqual(
        '<a href="#">a</a>',
        ODMergeEngine.sanitizeHtml(cases.get('entity href'))
      );

      // More nesting than the pass limit: the markup is escaped as text.
      String deep = '<scr'.repeat(12) + '<script>' + 'ipt>'.repeat(12);
      String flat = ODMergeEngine.sanitizeHtml(deep + 'alert(1)');
      Assert.isFalse(flat.containsIgnoreCase('<script'), flat);
      Assert.isTrue(flat.contains('&lt;'), flat);

      String rich =
        '<h2 style="color:#336">Title</h2><p><b>Bold</b>, <i>italic</i> and <u>under</u></p>' +
        '<ul><li>one</li></ul><ol><li>two</li></ol>' +
        '<table border="1"><tr><th>H</th></tr><tr><td style="background-image:url(https://example.com/bg.png)">1</td></tr></table>' +
        '<a href="https://example.com/a?b=1&amp;c=2">web</a> <a href="mailto:a@example.com">mail</a> ' +
        '<a href="tel:+441234567890">tel</a> <a href="/lightning/r/Account/001000000000001AAA/view">rel</a>' +
        '<img src="/sfc/servlet.shepherd/version/download/068000000000001AAA" alt="f">' +
        '<img src="data:image/png;base64,AA==" alt="d">';
      Assert.areEqual(
        rich,
        ODMergeEngine.sanitizeHtml(rich),
        'normal rich text keeps its markup'
      );
    }
  }

  private static ODMergeEngine.Output merged(String source, Object value) {
    return output(source, new Map<String, Object>{ 'v' => value }, null);
  }

  @IsTest
  static void unsafeUrlsMergedIntoAttributesBecomeHash() {
    System.runAs(ODTestFactory.adminUser()) {
      String ctrl = String.fromCharArray(new List<Integer>{ 1 });
      List<String> unsafe = new List<String>{
        'javascript:alert(1)',
        ' JaVaScRiPt:alert(1)',
        'java\tscript:alert(1)',
        'java\nscript:alert(1)',
        ctrl + 'javascript:alert(1)',
        'vbscript:msgbox(1)',
        'data:text/html;base64,PHNjcmlwdD4=',
        'DATA:text/html,<script>alert(1)</script>',
        '&#106;avascript:alert(1)',
        '&#x6A;avascript&#58;alert(1)',
        'javascript&colon;alert(1)'
      };
      for (String v : unsafe) {
        ODMergeEngine.Output o = merged(
          '<a href="{{V}}">a</a><img src="{{V}}"><a href=\'{{{V}}}\'>b</a>',
          v
        );
        Assert.areEqual(
          '<a href="#">a</a><img src="#"><a href=\'#\'>b</a>',
          o.html,
          v
        );
        Assert.isTrue(
          String.join(o.warnings, ' ').contains('not a safe link'),
          String.valueOf(o.warnings)
        );
      }
      String fileUrl = '/sfc/servlet.shepherd/version/download/068000000000001AAA';
      Map<String, String> safe = new Map<String, String>{
        'https://example.com/a?b=1&c=2' => 'https://example.com/a?b=1&amp;c=2',
        'http://example.com/' => 'http://example.com/',
        'mailto:a@example.com' => 'mailto:a@example.com',
        'tel:+441234567890' => 'tel:+441234567890',
        '/lightning/r/Account/001000000000001AAA/view' => '/lightning/r/Account/001000000000001AAA/view',
        'page.html#top' => 'page.html#top',
        fileUrl => fileUrl,
        'data:image/png;base64,AA==' => 'data:image/png;base64,AA=='
      };
      for (String v : safe.keySet()) {
        ODMergeEngine.Output o = merged('<a href="{{V}}">a</a>', v);
        Assert.areEqual('<a href="' + safe.get(v) + '">a</a>', o.html, v);
        Assert.isTrue(o.warnings.isEmpty(), String.valueOf(o.warnings));
      }
    }
  }

  @IsTest
  static void attributeChecksSeeTheWholeMergedValue() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'a' => 'java',
        'b' => 'script:alert(1)',
        'path' => 'docs/a.pdf',
        'pad' => 'java' +
        '\t'.repeat(300) +
        '\n'.repeat(300),
        'rows' => new List<Object>{
          new Map<String, Object>{ 'u' => 'java' },
          new Map<String, Object>{ 'u' => 'script:x' }
        }
      };
      List<String> p = output(
          '<a href="{{A}}{{B}}">1</a>|<a href="java{{B}}">2</a>|' +
            '<a href="https://example.com/{{Path}}">3</a>|' +
            '{{#each Rows}}<a href="{{U}}">r</a>{{/each}}|' +
            '<a href="{{#if A}}{{A}}{{/if}}{{B}}">4</a>|' +
            '<a href="{{#each Rows}}{{U}}{{/each}}">5</a>|' +
            '<a href={{#each Rows}}{{U}}{{/each}}>6</a>|' +
            '<a href="{{Pad}}{{B}}">7</a>',
          data,
          null
        )
        .html.split('\\|', -1);
      Assert.areEqual('<a href="java#">1</a>', p[0]);
      Assert.areEqual('<a href="java#">2</a>', p[1]);
      Assert.areEqual('<a href="https://example.com/docs/a.pdf">3</a>', p[2]);
      Assert.areEqual(
        '<a href="java">r</a><a href="script:x">r</a>',
        p[3],
        'each value starts afresh'
      );
      Assert.areEqual('<a href="java#">4</a>', p[4]);
      Assert.areEqual(
        '<a href="java#">5</a>',
        p[5],
        'loop rows in one value are checked together'
      );
      Assert.areEqual('<a href=java#>6</a>', p[6]);
      Assert.areEqual(
        '<a href="java' + '\t'.repeat(300) + '\n'.repeat(300) + '#">7</a>',
        p[7],
        'a long earlier value is not cut short'
      );
    }
  }

  @IsTest
  static void richTextAlwaysEndsAsText() {
    System.runAs(ODTestFactory.adminUser()) {
      String source = '<div>{{{Description}}}</div><p title="{{Name}}">';
      Map<String, String> cases = new Map<String, String>{
        '<a title="' => ' href=javascript:alert(1) x',
        '<img src=x alt="' => 'x onerror=alert(1)'
      };
      for (String description : cases.keySet()) {
        String name = cases.get(description);
        ODMergeEngine.Output o = output(
          source,
          new Map<String, Object>{
            'description' => description,
            'name' => name
          },
          null
        );
        Assert.areEqual(
          '<div>&lt;' +
            description.substring(1) +
            '</div><p title="' +
            name +
            '">',
          o.html
        );
      }
      Map<String, String> sanitised = new Map<String, String>{
        'a<!-- c -->b' => 'ab',
        '<p>a</p><!-- <a title="' => '<p>a</p>&lt;!-- &lt;a title="',
        '<!DOCTYPE html><p>x</p><?xml x?>' => '<p>x</p>',
        '<textarea>x</textarea><title>y</title><plaintext>z' => 'xyz',
        'a < b <b>c</b> d<' => 'a &lt; b <b>c</b> d&lt;',
        '<p class="a>b" title=\'c\'>x</p><br/>' => '<p class="a>b" title=\'c\'>x</p><br/>',
        '<a href="x"title="y">' => '&lt;a href="x"title="y">'
      };
      for (String html : sanitised.keySet()) {
        Assert.areEqual(
          sanitised.get(html),
          ODMergeEngine.sanitizeHtml(html),
          html
        );
      }

      // In a comment, {{{ }}} is escaped so it can't end the comment early.
      Map<String, Object> data = new Map<String, Object>{
        'x' => '-->',
        'y' => 'javascript:alert(1)',
        'tag' => '!--'
      };
      Assert.areEqual(
        '<!-- --&gt; <a href="javascript:alert(1)"> -->',
        output('<!-- {{{X}}} <a href="{{Y}}"> -->', data, null).html
      );
      // A merged element name can't start a comment or other markup.
      ODMergeEngine.Output o = output('<{{Tag}} title="x">', data, null);
      Assert.areEqual('< title="x">', o.html);
      Assert.isTrue(
        String.join(o.warnings, ' ').contains('could run script'),
        String.valueOf(o.warnings)
      );
    }
  }

  @IsTest
  static void unsafeStylesMergedIntoAttributesAreLeftOut() {
    System.runAs(ODTestFactory.adminUser()) {
      List<String> unsafe = new List<String>{
        'url(javascript:alert(1))',
        'url("JavaScript:alert(1)")',
        'expression(alert(1))',
        'ex\\70ression(alert(1))',
        'e/**/xpression(alert(1))',
        '&#101;xpression(alert(1))',
        'url(java\tscript:alert(1))',
        'url(vbscript:x)',
        '-moz-binding:url(https://x.example/a.xml)',
        'url(data:text/html;base64,PHNjcmlwdD4=)'
      };
      for (String v : unsafe) {
        ODMergeEngine.Output o = merged(
          '<div style="color:red;background:{{V}}">d</div><style>.a{background:{{V}}}</style>',
          v
        );
        Assert.areEqual(
          '<div style="color:red;background:">d</div><style>.a{background:}</style>',
          o.html,
          v
        );
        Assert.isTrue(
          String.join(o.warnings, ' ').contains('could run script'),
          String.valueOf(o.warnings)
        );
      }
      for (
        String v : new List<String>{
          '#ffffff',
          'url(https://example.com/a.png)',
          'url(/sfc/servlet.shepherd/version/download/068000000000001AAA)'
        }
      ) {
        ODMergeEngine.Output o = merged(
          '<div style="background:{{V}}">d</div>',
          v
        );
        Assert.areEqual('<div style="background:' + v + '">d</div>', o.html);
        Assert.isTrue(o.warnings.isEmpty(), String.valueOf(o.warnings));
      }
    }
  }

  @IsTest
  static void valuesInScriptPositionsAreLeftOut() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'id' => '1',
        'html' => '<script>alert(1)</script>',
        'level' => '2',
        'tag' => 'script',
        'blank' => '',
        'attr' => 'nowrap',
        'event' => 'onclick',
        'sneaky' => 'a=1 onmouseover=alert(1)',
        'click' => 'nclick',
        'url' => 'x onclick=alert(1)',
        'name' => 'href',
        'quote' => '" onclick="x',
        'bad' => 'javascript:alert(1)'
      };
      List<String> p = output(
          '<p onclick="go(\'{{Id}}\')">1</p>|<p onclick="{{Blank}}">2</p>|' +
            '<iframe srcdoc="{{Html}}"></iframe>|<script>var x = "{{Id}}";</script>|' +
            '<h{{Level}}>t</h{{Level}}>|<{{Tag}}>|<td {{Attr}}>|<td {{Event}}>|' +
            '<td {{Sneaky}}>|<td o{{Click}}="{{Id}}">|<a href={{Url}}>u</a>|' +
            '<a {{Name}}="{{Bad}}">n</a>|<div on{{Blank}}click="{{Id}}">|' +
            '<a href="{{{Quote}}}">q</a>|a < {{Level}} <{{Level}}|<p title="{{Bad}}">{{Bad}}</p>',
          data,
          null
        )
        .html.split('\\|', -1);
      Assert.areEqual('<p onclick="go(\'\')">1</p>', p[0]);
      Assert.areEqual('<p onclick="">2</p>', p[1]);
      Assert.areEqual('<iframe srcdoc=""></iframe>', p[2]);
      Assert.areEqual('<script>var x = "";</script>', p[3]);
      Assert.areEqual('<h2>t</h2>', p[4], 'digits are allowed in a tag name');
      Assert.areEqual('<>', p[5]);
      Assert.areEqual('<td nowrap>', p[6]);
      Assert.areEqual('<td >', p[7]);
      Assert.areEqual('<td a&#61;1&#32;onmouseover&#61;alert(1)>', p[8]);
      Assert.areEqual('<td o="1">', p[9]);
      Assert.areEqual('<a href=x&#32;onclick&#61;alert(1)>u</a>', p[10]);
      Assert.areEqual('<a href="#">n</a>', p[11]);
      Assert.areEqual('<div onclick="">', p[12]);
      Assert.areEqual('<a href="&quot; onclick=&quot;x">q</a>', p[13]);
      Assert.areEqual('a < 2 <2', p[14]);
      Assert.areEqual(
        '<p title="javascript:alert(1)">javascript:alert(1)</p>',
        p[15],
        'text and other attributes are only escaped'
      );
    }
  }

  @IsTest
  static void plainTextMergesAreNotChecked() {
    System.runAs(ODTestFactory.adminUser()) {
      ODMergeEngine.Options opts = new ODMergeEngine.Options();
      opts.escape = false;
      ODMergeEngine.Output o = ODMergeEngine.render(
        ODTemplateCompiler.compile('<a href="{{V}}">'),
        new Map<String, Object>{ 'v' => 'javascript:x' },
        null,
        opts
      );
      Assert.areEqual('<a href="javascript:x">', o.html);
    }
  }

  @IsTest
  static void loopsWithPositionsElseAndParentContext() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'name' => 'Root',
        'items' => new List<Object>{ row('A', 1), row('B', 2), row('C', 3) },
        'empty' => new List<Object>()
      };
      String html = run(
        '{{#each Items}}[{{@index}}/{{@number}}/{{@first}}/{{@last}}:{{Name}}<{{../Name}}>]{{/each}}' +
        '{{#each Empty}}x{{else}}none{{/each}}{{#each Missing}}x{{else}}gone{{/each}}',
        data
      );
      Assert.areEqual(
        '[0/1/true/false:A<Root>][1/2/false/false:B<Root>][2/3/false/true:C<Root>]nonegone',
        html
      );
    }
  }

  @IsTest
  static void nestedLoopsReachEveryLevel() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'name' => 'Acme',
        'contacts' => new List<Object>{
          new Map<String, Object>{
            'name' => 'Ann',
            'cases' => new List<Object>{
              new Map<String, Object>{ 'subject' => 'S1' },
              new Map<String, Object>{ 'subject' => 'S2' }
            }
          },
          new Map<String, Object>{
            'name' => 'Bob',
            'cases' => new List<Object>()
          }
        }
      };
      String html = run(
        '{{#each Contacts}}{{Name}}:{{#each Cases}}{{Subject}}@{{../Name}}@{{../../Name}}#{{@number}} {{else}}no cases{{/each}};{{/each}}',
        data
      );
      Assert.areEqual('Ann:S1@Ann@Acme#1 S2@Ann@Acme#2 ;Bob:no cases;', html);
    }
  }

  @IsTest
  static void eachOverSingleRecordAndThis() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'account' => new Map<String, Object>{ 'name' => 'Acme' },
        'tags' => new List<Object>{ 'x', 'y' }
      };
      Assert.areEqual(
        'Acme|x,y,',
        run(
          '{{#each Account}}{{Name}}{{/each}}|{{#each Tags}}{{this}},{{/each}}',
          data
        )
      );
    }
  }

  @IsTest
  static void conditionsAndComparisons() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'stage' => 'Closed Won',
        'amount' => 100,
        'zero' => 0,
        'flag' => false,
        'blank' => '  ',
        'list' => new List<Object>(),
        'd1' => Date.newInstance(2026, 1, 1),
        'd2' => Date.newInstance(2026, 6, 1),
        't1' => Datetime.newInstance(2026, 1, 1, 10, 0, 0),
        't2' => Datetime.newInstance(2026, 1, 1, 11, 0, 0)
      };
      String src =
        '{{#if (eq Stage "Closed Won")}}1{{/if}}{{#if (ne Stage "Closed Lost")}}2{{/if}}' +
        '{{#if (gt Amount 99)}}3{{/if}}{{#if (gte Amount 100)}}4{{/if}}{{#if (lt Amount "101")}}5{{/if}}' +
        '{{#if (lte Amount 100.0)}}6{{/if}}{{#if (and Stage Amount)}}7{{/if}}{{#if (or Zero Flag Blank List Amount)}}8{{/if}}' +
        '{{#if (not Zero)}}9{{/if}}{{#unless Flag}}A{{/unless}}{{#if Zero}}x{{else if Blank}}y{{else if Amount}}B{{/if}}' +
        '{{#if (lt D1 D2)}}C{{/if}}{{#if (gt T2 T1)}}D{{/if}}{{#if (eq "a" "A")}}x{{else}}E{{/if}}' +
        '{{#if (lt "apple" "banana")}}F{{/if}}{{#if (eq Missing null)}}G{{/if}}{{#if (and Stage Zero)}}x{{else}}H{{/if}}' +
        '{{#if (or Zero Flag)}}x{{else}}I{{/if}}{{#if (eq "10" "10.0")}}J{{/if}}{{#if (eq "10" 10.0)}}K{{/if}}';
      Assert.areEqual('123456789ABCDEFGHIJK', run(src, data));
    }
  }

  @IsTest
  static void formattingHelpers() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'closedate' => Date.newInstance(2026, 3, 9),
        'created' => Datetime.newInstance(2026, 3, 9, 14, 5, 0),
        'iso' => '2026-03-09',
        'isotime' => '2026-03-09T14:05:00Z',
        'qty' => 1234.5,
        'discount' => 12.5,
        'amount' => -1234.5,
        'phone' => '',
        'name' => 'Acme Ltd'
      };
      String html = run(
        '{{date CloseDate "d MMMM yyyy"}}|{{date Created "yyyy-MM-dd HH:mm"}}|{{date Iso "dd/MM/yy"}}|' +
          '{{date IsoTime "yyyy"}}|{{date "not a date"}}|{{number Qty 2}}|{{number Qty 0}}|{{percent Discount}}|' +
          '{{percent Discount 2}}|{{currency Amount "USD"}}|{{currency Amount "XYZ"}}|{{currency 5 "JPY"}}|' +
          '{{default Phone "n/a"}}|{{default Name "n/a"}}|{{upper Name}}|{{lower Name}}|{{number Missing 2}}|{{currency Missing}}',
        data
      );
      List<String> parts = html.split('\\|', -1);
      Assert.areEqual('9 March 2026', parts[0]);
      Assert.areEqual('2026-03-09 14:05', parts[1]);
      Assert.areEqual('09/03/26', parts[2]);
      Assert.areEqual('2026', parts[3]);
      Assert.areEqual('not a date', parts[4]);
      Assert.areEqual(ODMergeEngine.formatFixed(1234.5, 2), parts[5]);
      Assert.areEqual(ODMergeEngine.formatFixed(1234.5, 0), parts[6]);
      Assert.areEqual((12.5).format() + '%', parts[7]);
      Assert.areEqual(ODMergeEngine.formatFixed(12.5, 2) + '%', parts[8]);
      Assert.areEqual(ODMergeEngine.formatCurrency(-1234.5, 'USD'), parts[9]);
      Assert.isTrue(parts[10].startsWith('-XYZ '), parts[10]);
      Assert.isTrue(
        parts[11].endsWith('5') && parts[11].contains('¥'),
        parts[11]
      );
      Assert.areEqual('n/a', parts[12]);
      Assert.areEqual('Acme Ltd', parts[13]);
      Assert.areEqual('ACME LTD', parts[14]);
      Assert.areEqual('acme ltd', parts[15]);
      Assert.areEqual('', parts[16]);
      Assert.areEqual('', parts[17]);
    }
  }

  @IsTest
  static void localeFormattingFollowsTheUser() {
    User us = ODTestFactory.user(new List<String>(), null, 'en_US');
    User de = ODTestFactory.user(new List<String>(), null, 'de_DE');
    String usText;
    String deText;
    System.runAs(us) {
      usText = run(
        '{{number N 2}}|{{currency N "USD"}}|{{currency N "EUR"}}|{{date D}}',
        numberData()
      );
    }
    System.runAs(de) {
      deText = run(
        '{{number N 2}}|{{currency N "USD"}}|{{currency N "EUR"}}|{{date D}}',
        numberData()
      );
    }
    Assert.areEqual(
      '1,234,567.50|$1,234,567.50|€1,234,567.50|3/9/2026',
      usText
    );
    Assert.areEqual(
      '1.234.567,50|1.234.567,50 $|1.234.567,50 €|09.03.2026',
      deText
    );
  }

  @IsTest
  static void repeatedNumbersFormatAsTheFirstTime() {
    System.runAs(ODTestFactory.adminUser()) {
      // The engine caches formatted numbers per render (#276). Values that are equal but differ
      // in scale or type, and rows in other currencies, must each keep their own text, also past
      // the cache's size limit.
      List<Object> rows = new List<Object>();
      List<Object> values = new List<Object>{ 10.5, 10.50, 10, 1234.5, -3 };
      for (Integer i = 0; i < 2100; i++) {
        Object v = i < 50
          ? values[Math.mod(i, values.size())]
          : (Object) (i + 0.25);
        rows.add(
          new Map<String, Object>{
            'v' => v,
            'currencyisocode' => Math.mod(i, 2) == 0 ? 'USD' : 'JPY'
          }
        );
      }
      String html = run(
        '{{#each Rows}}{{V}};{{number V 1}};{{currency V}};{{currency V "EUR"}}|{{/each}}',
        new Map<String, Object>{ 'rows' => rows }
      );
      List<String> out = html.split('\\|');
      Assert.areEqual(rows.size(), out.size());
      for (Integer i = 0; i < rows.size(); i++) {
        Map<String, Object> row = (Map<String, Object>) rows[i];
        Decimal d = ODMergeEngine.toDecimal(row.get('v'));
        String iso = (String) row.get('currencyisocode');
        Assert.areEqual(
          d.format() +
            ';' +
            ODMergeEngine.formatFixed(d, 1) +
            ';' +
            ODMergeEngine.formatCurrency(d, iso) +
            ';' +
            ODMergeEngine.formatCurrency(d, 'EUR'),
          out[i],
          'row ' + i
        );
      }
    }
  }

  private static Map<String, Object> numberData() {
    return new Map<String, Object>{
      'n' => 1234567.5,
      'd' => Date.newInstance(2026, 3, 9)
    };
  }

  @IsTest
  static void aggregatesAndArithmetic() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'lines' => new List<Object>{
          new Map<String, Object>{
            'total' => 10.25,
            'product' => new Map<String, Object>{ 'price' => 1 }
          },
          new Map<String, Object>{
            'total' => 20,
            'product' => new Map<String, Object>{ 'price' => 2 }
          },
          new Map<String, Object>{ 'total' => null }
        },
        'currencyisocode' => 'EUR'
      };
      String html = run(
        '{{sum Lines "Total"}}|{{count Lines}}|{{count Nothing}}|{{sum Nothing "Total"}}|{{sum Lines "Product.Price"}}|' +
          '{{currency (sum Lines "Total")}}|{{add 1 2}}|{{sub 5 7}}|{{mul 2.5 4}}|{{div 10 4}}|{{div 1 0}}|' +
          '{{round 2.345 2}}|{{round 2.5}}|{{currency (mul (sum Lines "Total") 0.2)}}|{{add Nothing 1}}|{{round Nothing}}',
        data
      );
      List<String> p = html.split('\\|', -1);
      Assert.areEqual((30.25).format(), p[0]);
      Assert.areEqual('3', p[1]);
      Assert.areEqual('0', p[2]);
      Assert.areEqual('0', p[3]);
      Assert.areEqual('3', p[4]);
      Assert.areEqual(ODMergeEngine.formatCurrency(30.25, 'EUR'), p[5]);
      Assert.areEqual('3', p[6]);
      Assert.areEqual('-2', p[7]);
      Assert.areEqual((10.0).format(), p[8]);
      Assert.areEqual((2.5).format(), p[9]);
      Assert.areEqual('', p[10]);
      Assert.areEqual((2.35).format(), p[11]);
      Assert.areEqual('3', p[12]);
      Assert.areEqual(ODMergeEngine.formatCurrency(6.05, 'EUR'), p[13]);
      Assert.areEqual('', p[14]);
      Assert.areEqual('', p[15]);
      ODMergeEngine.Output o = output(
        '{{div 1 0}}',
        new Map<String, Object>(),
        null
      );
      Assert.isTrue(String.join(o.warnings, ' ').contains('divided by zero'));
    }
  }

  @IsTest
  static void imagesAndQrCodes() {
    System.runAs(ODTestFactory.adminUser()) {
      String fileId = '068' + '0'.repeat(11) + '1';
      Map<String, Object> data = new Map<String, Object>{
        'logo' => 'https://example.com/logo.png?a=1&b=2',
        'bad' => 'javascript:alert(1)',
        'id' => 'REC-1'
      };
      String html = run(
        '{{image Logo "Logo"}}|{{image "' +
          fileId +
          'AAA"}}|{{image "' +
          fileId +
          '"}}|{{image "069' +
          fileId.substring(3) +
          'AAA"}}|' +
          '{{image "/resource/logo"}}|{{image Bad}}|{{image Missing}}|{{qr Id}}|{{qr Id}}|{{qr Missing}}|{{image "data:image/png;base64,AA=="}}',
        data
      );
      List<String> p = html.split('\\|', -1);
      Assert.areEqual(
        '<img src="https://example.com/logo.png?a=1&amp;b=2" alt="Logo">',
        p[0]
      );
      Assert.areEqual(
        '<img src="/sfc/servlet.shepherd/version/download/' +
          fileId +
          'AAA" alt="">',
        p[1]
      );
      Assert.areEqual(
        '<img src="/sfc/servlet.shepherd/version/download/' +
          fileId +
          '" alt="">',
        p[2]
      );
      Assert.areEqual(
        '<img src="/sfc/servlet.shepherd/document/download/069' +
          fileId.substring(3) +
          'AAA" alt="">',
        p[3]
      );
      Assert.areEqual('<img src="/resource/logo" alt="">', p[4]);
      Assert.areEqual('', p[5]);
      Assert.areEqual('', p[6]);
      Assert.areEqual(
        '<img class="od-qr" src="od-qr:1" data-od-qr="REC-1" alt="QR code">',
        p[7]
      );
      Assert.isTrue(p[8].contains('src="od-qr:2"'), p[8]);
      Assert.areEqual('', p[9]);
      Assert.isTrue(p[10].startsWith('<img src="data:image/png'), p[10]);
      // {{{ }}} with a helper result keeps the markup.
      Assert.areEqual(
        '<img src="https://example.com/logo.png?a=1&amp;b=2" alt="">',
        run('{{{image Logo}}}', data)
      );
    }
  }

  @IsTest
  static void globalsAndLoopVariablesOutsideLoops() {
    System.runAs(ODTestFactory.adminUser()) {
      ODBranding.themeOverride = new Map<String, String>();
      Map<String, Object> globals = ODMergeEngine.defaultGlobals(
        new Set<String>{ 'org', 'user', 'brand', 'today', 'now' }
      );
      globals.put(
        'record',
        new Map<String, Object>{ 'id' => 'x1', 'url' => 'https://h/x1' }
      );
      ODMergeEngine.Output o = output(
        '{{$Org.Name}}|{{$User.Name}}|{{$User.Email}}|{{$Brand.PrimaryColor}}|{{$Brand.TextColor}}|{{date $Today "yyyy"}}|' +
        '{{#if $Now}}now{{/if}}|{{$Record.Url}}|{{$Record.Id}}|{{@index}}|{{$Today}}',
        new Map<String, Object>(),
        globals
      );
      List<String> p = o.html.split('\\|', -1);
      Assert.areEqual(UserInfo.getOrganizationName(), p[0]);
      Assert.areEqual(UserInfo.getName(), p[1]);
      Assert.areEqual(UserInfo.getUserEmail(), p[2]);
      Assert.areEqual(ODBranding.DEFAULT_PRIMARY, p[3]);
      Assert.areEqual(ODBranding.DEFAULT_TEXT, p[4]);
      Assert.areEqual(String.valueOf(Date.today().year()), p[5]);
      Assert.areEqual('now', p[6]);
      Assert.areEqual('https://h/x1', p[7]);
      Assert.areEqual('x1', p[8]);
      Assert.areEqual('', p[9]);
      Assert.areEqual(Date.today().format(), p[10]);
      Assert.isTrue(
        String.join(o.warnings, ' ').contains('only available inside {{#each}}')
      );
      Assert.isTrue(ODMergeEngine.defaultGlobals(null).isEmpty());
    }
  }

  @IsTest
  static void userAndOrgGlobalsLoadOncePerTransaction() {
    System.runAs(ODTestFactory.adminUser()) {
      Set<String> used = new Set<String>{ 'user', 'org' };
      Integer q0 = Limits.getQueries();
      Map<String, Object> first = ODMergeEngine.defaultGlobals(used);
      Integer q1 = Limits.getQueries();
      Assert.areEqual(2, q1 - q0, 'one User and one Organization query');
      ((Map<String, Object>) first.get('user')).put('name', 'Changed');
      Map<String, Object> second = ODMergeEngine.defaultGlobals(used);
      Assert.areEqual(
        0,
        Limits.getQueries() - q1,
        'cached for the transaction'
      );
      Assert.areEqual(
        UserInfo.getName(),
        ((Map<String, Object>) second.get('user')).get('name'),
        'callers get copies'
      );
      Assert.areEqual(
        UserInfo.getOrganizationName(),
        ((Map<String, Object>) second.get('org')).get('name')
      );
      ODMergeEngine.resetGlobalsCache();
      ODMergeEngine.defaultGlobals(new Set<String>{ 'user' });
      Assert.areEqual(1, Limits.getQueries() - q1, 'reloads after a reset');
    }
  }

  @IsTest
  static void missingDataWarnsOnlyForPlainMaps() {
    System.runAs(ODTestFactory.adminUser()) {
      ODMergeEngine.Output plain = output(
        '{{Name}}{{Account.Name}}{{Name.Length}}',
        new Map<String, Object>{ 'name' => 'x' },
        null
      );
      Assert.areEqual('x', plain.html);
      Assert.isTrue(plain.missingPaths.contains('Account.Name'));
      Assert.isTrue(plain.missingPaths.contains('Name.Length'));
      Assert.isTrue(
        String.join(plain.warnings, ' ')
          .contains('{{Account.Name}} has no value')
      );

      ODMergeEngine.Output sobj = output(
        '[{{Phone}}]',
        new Map<String, Object>{ '@type' => 'Account' },
        null
      );
      Assert.areEqual('[]', sobj.html);
      Assert.isTrue(
        sobj.warnings.isEmpty(),
        'null SObject fields are not reported'
      );

      // Mixed-case keys (plain data) still resolve.
      Assert.areEqual(
        'v',
        run('{{Field}}', new Map<String, Object>{ 'Field' => 'v' })
      );
      Assert.areEqual('', run('{{x}}', null));
    }
  }

  @IsTest
  static void typedDefaultFormatting() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> opp = new Map<String, Object>{
        '@type' => 'Opportunity',
        'amount' => 1500,
        'probability' => 25,
        'closedate' => Date.newInstance(2026, 3, 9),
        'createddate' => Datetime.newInstance(2026, 3, 9, 8, 0, 0),
        'isprivate' => true,
        'billingaddress' => new Map<String, Object>{
          '@display' => '1 High St, London',
          'city' => 'London'
        },
        'account' => new Map<String, Object>{
          '@type' => 'Account',
          'name' => 'Acme'
        },
        'items' => new List<Object>{ 1, 2 },
        'big' => 7L,
        'dbl' => 1.5d,
        'int' => 3,
        'currencyisocode' => 'USD'
      };
      String html = run(
        '{{Amount}}|{{Probability}}|{{CloseDate}}|{{CreatedDate}}|{{IsPrivate}}|{{BillingAddress}}|{{BillingAddress.City}}|' +
        '{{Account}}|{{Items}}|{{Big}}|{{Dbl}}|{{Int}}|{{currency Amount}}',
        opp
      );
      List<String> p = html.split('\\|', -1);
      Assert.areEqual(ODMergeEngine.formatCurrency(1500, 'USD'), p[0]);
      Assert.areEqual('25%', p[1]);
      Assert.areEqual(Date.newInstance(2026, 3, 9).format(), p[2]);
      Assert.areEqual(Datetime.newInstance(2026, 3, 9, 8, 0, 0).format(), p[3]);
      Assert.areEqual('true', p[4]);
      Assert.areEqual('1 High St, London', p[5]);
      Assert.areEqual('London', p[6]);
      Assert.areEqual('Acme', p[7]);
      Assert.areEqual('2', p[8]);
      Assert.areEqual('7', p[9]);
      Assert.areEqual((1.5).format(), p[10]);
      Assert.areEqual('3', p[11]);
      Assert.areEqual(ODMergeEngine.formatCurrency(1500, 'USD'), p[12]);
    }
  }

  @IsTest
  static void unescapedOptionForFileNames() {
    System.runAs(ODTestFactory.adminUser()) {
      ODMergeEngine.Options opts = new ODMergeEngine.Options();
      opts.escape = false;
      ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
        '{{Name}} {{{Name}}}'
      );
      Assert.areEqual(
        'A & B A & B',
        ODMergeEngine.render(
            t,
            new Map<String, Object>{ 'name' => 'A & B' },
            null,
            opts
          )
          .html
      );
    }
  }

  @IsTest
  static void helpersHandleOddValues() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.isNull(ODMergeEngine.toDecimal(null));
      Assert.isNull(ODMergeEngine.toDecimal('abc'));
      Assert.areEqual(5, ODMergeEngine.toDecimal(5L));
      Assert.areEqual(2.5, ODMergeEngine.toDecimal(' 2.5 '));
      Assert.isNull(ODMergeEngine.toDecimal(Date.today()));
      Assert.isTrue(ODMergeEngine.truthy(new ODMergeEngine.SafeHtml('<b>')));
      Assert.isFalse(ODMergeEngine.truthy(new ODMergeEngine.SafeHtml('')));
      Assert.isTrue(ODMergeEngine.truthy(new Map<String, Object>()));
      Assert.areEqual('', ODMergeEngine.formatFixed(null, 2));
      Assert.areEqual('', ODMergeEngine.formatCurrency(null, 'USD'));
      Assert.areEqual('', ODMergeEngine.formatPercent(null, null));
      Assert.areEqual('', ODMergeEngine.formatDate(null, null));
      Assert.areEqual('5', ODMergeEngine.formatDate(5, null));
      Assert.areEqual(0, ODMergeEngine.compareValues(null, null));
      Assert.areEqual(-1, ODMergeEngine.compareValues(null, 'a'));
      ODMergeEngine.Output o = output(
        '{{date D "bad pattern Q"}}',
        new Map<String, Object>{ 'd' => Date.newInstance(2026, 1, 2) },
        null
      );
      Assert.isNotNull(o.html);
    }
  }

  /** 1,000 rows x 10 fields must compile and merge in under 3,000 ms CPU. Typical: 1,200-1,450 ms; the margin absorbs parallel test runs. */
  @IsTest
  static void performanceThousandRowsTenFields() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Object> rows = new List<Object>();
      for (Integer i = 0; i < 1000; i++) {
        rows.add(
          new Map<String, Object>{
            '@type' => 'OpportunityLineItem',
            'name' => 'Line ' + i,
            'productcode' => 'P-' + i,
            'description' => 'Item <' +
            i +
            '> & more',
            'quantity' => i + 1,
            'unitprice' => 9.99,
            'totalprice' => 9.99 * (i + 1),
            'discount' => 5,
            'servicedate' => Date.newInstance(2026, 1, 1),
            'sortorder' => i,
            'listprice' => 10
          }
        );
      }
      Map<String, Object> data = new Map<String, Object>{
        '@type' => 'Opportunity',
        'name' => 'Perf',
        'opportunitylineitems' => rows
      };
      String body =
        '<h1>{{Name}}</h1><table>{{#each OpportunityLineItems}}<tr><td>{{@number}}</td><td>{{Name}}</td><td>{{ProductCode}}</td>' +
        '<td>{{Description}}</td><td>{{number Quantity 2}}</td><td>{{currency UnitPrice}}</td><td>{{currency TotalPrice}}</td>' +
        '<td>{{percent Discount}}</td><td>{{date ServiceDate "d MMM yyyy"}}</td><td>{{SortOrder}}</td><td>{{ListPrice}}</td></tr>' +
        '{{/each}}</table><p>{{currency (sum OpportunityLineItems "TotalPrice")}}</p>';
      Integer cpu0 = Limits.getCpuTime();
      ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
      ODMergeEngine.Output o = ODMergeEngine.render(t, data, null, null);
      Integer cpu = Limits.getCpuTime() - cpu0;
      System.debug(
        LoggingLevel.INFO,
        'PERF 1000x10 compile+merge cpuMs=' +
          cpu +
          ' htmlChars=' +
          o.html.length()
      );
      Assert.isTrue(o.html.contains('Line 999'));
      Assert.areEqual(1000, o.html.countMatches('<tr>'));
      Assert.isTrue(
        cpu < 3000,
        '1,000 rows x 10 fields took ' + cpu + ' ms CPU (budget 3,000)'
      );
    }
  }

  @IsTest
  static void barcodeEmitsPlaceholderAndRejectsNonAscii() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'code' => 'AB-12 <x>',
        'other' => 'ZZ',
        'blank' => '',
        'unicode' => 'Café'
      };
      ODMergeEngine.Output o = output(
        '{{barcode Code}}|{{barcode Other}}|{{barcode Blank}}|{{barcode Unicode}}',
        data,
        null
      );
      List<String> p = o.html.split('\\|', -1);
      Assert.areEqual(
        '<img class="od-barcode" src="od-bc:1" data-od-barcode="AB-12 &lt;x&gt;" alt="Barcode">',
        p[0]
      );
      Assert.areEqual(
        '<img class="od-barcode" src="od-bc:2" data-od-barcode="ZZ" alt="Barcode">',
        p[1]
      );
      Assert.areEqual('', p[2]);
      Assert.areEqual('', p[3], 'non-ASCII renders nothing');
      Assert.isTrue(
        String.join(o.warnings, ' ').contains('ASCII'),
        String.valueOf(o.warnings)
      );
      // QR and barcode counters are independent.
      Assert.isTrue(
        run('{{qr Other}}{{barcode Other}}', data).contains('src="od-bc:1"')
      );
    }
  }

  private static Map<String, Object> line(
    String name,
    String family,
    Object amount,
    Boolean closed
  ) {
    return new Map<String, Object>{
      'name' => name,
      'family' => family,
      'amount' => amount,
      'isclosed' => closed,
      'product' => new Map<String, Object>{ 'family' => family }
    };
  }

  private static Map<String, Object> lineData() {
    return new Map<String, Object>{
      'title' => 'T',
      'pick' => 'Software',
      'currencyisocode' => 'EUR',
      'lines' => new List<Object>{
        line('A', 'Hardware', 10, false),
        line('B', 'Software', 20, true),
        line('C', 'Hardware', 30, false),
        line('D', null, 5, false),
        line('E', '', 1, false)
      }
    };
  }

  @IsTest
  static void whereFiltersChildLists() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = lineData();
      String html = run(
        '{{#each (where Lines "Family" "Hardware")}}{{Name}}{{/each}}|' +
          '{{sum (where Lines "IsClosed" false) "Amount"}}|' +
          '{{count (where Lines "Family" "ne" "Hardware")}}|' +
          '{{#each (where Lines "Amount" "gt" 10)}}{{Name}}{{/each}}|' +
          '{{#each (where Lines "Amount" "gte" 20)}}{{Name}}{{/each}}|' +
          '{{#each (where Lines "Amount" "lt" 10)}}{{Name}}{{/each}}|' +
          '{{#each (where Lines "Amount" "lte" 10)}}{{Name}}{{/each}}|' +
          '{{#each (where Lines "Family")}}{{Name}}{{/each}}|' +
          '{{#each (where Lines "Family" null)}}{{Name}}{{/each}}|' +
          '{{#each (where Lines "Product.Family" "eq" Pick)}}{{Name}}{{/each}}|' +
          '{{#each (where Lines "Family" "gt" "A")}}{{Name}}{{/each}}|' +
          '{{#each (where Missing "Family" 1)}}x{{else}}none{{/each}}|' +
          '{{#if (where Lines "Amount" "gt" 100)}}yes{{else}}no{{/if}}|' +
          '{{#each Lines}}{{Name}}:{{count (where ../Lines "Family" Family)}};{{/each}}|' +
          '{{where Lines "IsClosed" true}}|' +
          '{{#each Lines}}{{Name}}{{/each}}',
        data
      );
      List<String> p = html.split('\\|', -1);
      Assert.areEqual('AC', p[0], 'equals');
      Assert.areEqual('46', p[1], 'sum over a filtered list');
      Assert.areEqual('3', p[2], 'ne keeps blanks');
      Assert.areEqual('BC', p[3]);
      Assert.areEqual('BC', p[4]);
      Assert.areEqual('DE', p[5]);
      Assert.areEqual('ADE', p[6]);
      Assert.areEqual('ABC', p[7], 'truthy form');
      Assert.areEqual('DE', p[8], 'null equals blank');
      Assert.areEqual('B', p[9], 'lookup field and a value from the context');
      Assert.areEqual('ABC', p[10], 'ordering never matches a blank');
      Assert.areEqual('none', p[11], 'not a list: else renders');
      Assert.areEqual('no', p[12], 'empty result is falsy');
      Assert.areEqual('A:2;B:1;C:2;D:2;E:2;', p[13], 'nested in #each');
      Assert.areEqual('1', p[14], 'a list on its own shows its size');
      Assert.areEqual('ABCDE', p[15], 'the data is not changed');
    }
  }

  @IsTest
  static void sortByAndLimit() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'max' => 2,
        'lines' => new List<Object>{
          new Map<String, Object>{
            'name' => 'beta',
            'amount' => 20,
            'day' => Date.newInstance(2026, 1, 3),
            'at' => Datetime.newInstanceGmt(2026, 1, 1, 12, 0, 0),
            'flag' => true
          },
          new Map<String, Object>{
            'name' => 'Alpha',
            'amount' => null,
            'day' => Date.newInstance(2026, 1, 1),
            'at' => Datetime.newInstanceGmt(2026, 1, 1, 9, 0, 0),
            'flag' => false
          },
          new Map<String, Object>{
            'name' => 'gamma',
            'amount' => 5.5,
            'day' => null,
            'at' => null,
            'flag' => true
          },
          new Map<String, Object>{
            'name' => 'Delta',
            'amount' => 20.0,
            'day' => Date.newInstance(2026, 1, 2),
            'at' => Datetime.newInstanceGmt(2026, 1, 1, 10, 0, 0),
            'flag' => false
          }
        }
      };
      String names = '{{Name}},';
      String html = run(
        '{{#each (sortBy Lines "Name")}}' +
          names +
          '{{/each}}|' +
          '{{#each (sortBy Lines "Name" "desc")}}' +
          names +
          '{{/each}}|' +
          '{{#each (sortBy Lines "Amount")}}' +
          names +
          '{{/each}}|' +
          '{{#each (sortBy Lines "Amount" "desc")}}' +
          names +
          '{{/each}}|' +
          '{{#each (sortBy Lines "Day")}}' +
          names +
          '{{/each}}|' +
          '{{#each (sortBy Lines "At" "desc")}}' +
          names +
          '{{/each}}|' +
          '{{#each (sortBy Lines "Flag")}}' +
          names +
          '{{/each}}|' +
          '{{#each (limit (sortBy Lines "Amount" "desc") 2)}}{{@number}}.' +
          names +
          '{{/each}}|' +
          '{{#each (limit Lines Max)}}' +
          names +
          '{{/each}}|' +
          '{{count (limit Lines 0)}}{{count (limit Lines -1)}}{{count (limit Lines 99)}}{{count (limit Lines 2.7)}}{{count (limit Lines Missing)}}|' +
          '{{#each (sortBy Missing "Name")}}x{{else}}none{{/each}}|' +
          '{{#each (sortBy (where Lines "Flag" true) "Name" "desc")}}' +
          names +
          '{{/each}}|' +
          '{{#each Lines}}' +
          names +
          '{{/each}}',
        data
      );
      List<String> p = html.split('\\|', -1);
      Assert.areEqual('Alpha,beta,Delta,gamma,', p[0], 'text ignores case');
      Assert.areEqual('gamma,Delta,beta,Alpha,', p[1]);
      Assert.areEqual(
        'gamma,beta,Delta,Alpha,',
        p[2],
        'numbers, ties keep order, blanks last'
      );
      Assert.areEqual(
        'beta,Delta,gamma,Alpha,',
        p[3],
        'blanks last in desc too'
      );
      Assert.areEqual('Alpha,Delta,beta,gamma,', p[4], 'dates');
      Assert.areEqual('beta,Delta,Alpha,gamma,', p[5], 'datetimes');
      Assert.areEqual('Alpha,Delta,beta,gamma,', p[6], 'false before true');
      Assert.areEqual('1.beta,2.Delta,', p[7], 'limit of a sorted list');
      Assert.areEqual('beta,Alpha,', p[8], 'limit from a field');
      Assert.areEqual('00420', p[9]);
      Assert.areEqual('none', p[10]);
      Assert.areEqual('gamma,beta,', p[11]);
      Assert.areEqual(
        'beta,Alpha,gamma,Delta,',
        p[12],
        'the data is not changed'
      );
    }
  }

  @IsTest
  static void groupByWithSubtotals() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = lineData();
      ODMergeEngine.Output o = output(
        '{{#each (groupBy Lines "Family")}}[{{Key}}|{{Count}}|{{sum Rows "Amount"}}|{{#each Rows}}{{Name}}{{/each}}|{{../Title}}]{{/each}}#' +
          '{{count (groupBy Lines "Family")}}#' +
          '{{#each (groupBy (sortBy Lines "Family" "desc") "Product.Family")}}{{Key}},{{/each}}#' +
          '{{#each (groupBy Lines "Family")}}{{#each (sortBy Rows "Amount" "desc")}}{{Name}}{{/each}};{{/each}}#' +
          '{{#each (where (groupBy Lines "Family") "Count" "gt" 1)}}{{Key}};{{/each}}#' +
          '{{#each (groupBy Lines "Family")}}{{currency (sum Rows "Amount")}};{{/each}}#' +
          '{{#each (groupBy Missing "Family")}}x{{else}}none{{/each}}#' +
          '{{#each (groupBy Lines "Family")}}{{Family}}{{/each}}',
        data,
        null
      );
      List<String> p = o.html.split('#', -1);
      Assert.areEqual(
        '[Hardware|2|40|AC|T][Software|1|20|B|T][|2|6|DE|T]',
        p[0]
      );
      Assert.areEqual('3', p[1]);
      Assert.areEqual(
        'Software,Hardware,,',
        p[2],
        'sort first to order groups'
      );
      Assert.areEqual('CA;B;DE;', p[3]);
      Assert.areEqual('Hardware;;', p[4], 'groups can be filtered');
      Assert.areEqual(
        ODMergeEngine.formatCurrency(40, 'EUR') +
          ';' +
          ODMergeEngine.formatCurrency(20, 'EUR') +
          ';' +
          ODMergeEngine.formatCurrency(6, 'EUR') +
          ';',
        p[5]
      );
      Assert.areEqual('none', p[6]);
      Assert.areEqual('', p[7]);
      Assert.isTrue(
        String.join(o.warnings, ' ').contains('{{Family}}'),
        'only Key, Count and Rows exist on a group: ' + o.warnings
      );
    }
  }

  @IsTest
  static void concatJoinsValues() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'name' => 'INV-7',
        'amount' => 1234.5,
        'nothing' => null,
        'blank' => '',
        'closed' => false,
        'day' => Date.newInstance(2026, 3, 9),
        'lines' => new List<Object>{
          new Map<String, Object>(),
          new Map<String, Object>()
        }
      };
      String html = run(
        '{{concat "https://example.com/pay?ref=" Name}}|' +
          '{{concat "a" Nothing "b" Blank "c" Missing}}|' +
          '{{concat Amount "/" 3 "/" Closed}}|' +
          '{{concat (date Day "yyyy-MM-dd") "/" (lower Name)}}|' +
          '{{concat "<b>" Name}}|' +
          '{{qr (concat "https://example.com/pay?ref=" Name "&x=1")}}|' +
          '{{qr (concat Nothing Blank)}}|' +
          '{{image (concat "https://cdn.example.com/" Name ".png")}}|' +
          '{{image (concat Nothing)}}|' +
          '{{#if (eq (concat "INV-" 7) Name)}}match{{else}}no{{/if}}|' +
          '{{#if (concat Nothing Blank)}}x{{else}}empty{{/if}}|' +
          '{{#each Lines}}{{concat ../Name "/" @number}};{{/each}}|' +
          '{{concat Name}}',
        data
      );
      List<String> p = html.split('\\|', -1);
      Assert.areEqual('https://example.com/pay?ref=INV-7', p[0]);
      Assert.areEqual('abc', p[1], 'null, blank and missing parts are empty');
      Assert.areEqual('1234.5/3/false', p[2], 'numbers without grouping');
      Assert.areEqual('2026-03-09/inv-7', p[3]);
      Assert.areEqual('&lt;b&gt;INV-7', p[4], 'escaped on output');
      Assert.areEqual(
        '<img class="od-qr" src="od-qr:1" data-od-qr="https://example.com/pay?ref=INV-7&amp;x=1" alt="QR code">',
        p[5]
      );
      Assert.areEqual('', p[6], 'no QR code for an empty string');
      Assert.areEqual(
        '<img src="https://cdn.example.com/INV-7.png" alt="">',
        p[7]
      );
      Assert.areEqual('', p[8]);
      Assert.areEqual('match', p[9]);
      Assert.areEqual('empty', p[10]);
      Assert.areEqual('INV-7/1;INV-7/2;', p[11]);
      Assert.areEqual('INV-7', p[12]);
    }
  }

  private static Map<String, Object> dateData() {
    return new Map<String, Object>{
      'name' => 'Acme',
      'closedate' => Date.newInstance(2026, 1, 31),
      'leap' => Date.newInstance(2024, 1, 31),
      'feb29' => Date.newInstance(2024, 2, 29),
      'created' => Datetime.newInstance(2026, 6, 9, 14, 5, 0),
      'iso' => '2026-03-09',
      'nothing' => null,
      'blank' => ''
    };
  }

  @IsTest
  static void dateArithmeticAddsDaysAndMonths() {
    System.runAs(ODTestFactory.adminUser()) {
      ODMergeEngine.Output o = output(
        '{{date (addMonths CloseDate 1) "yyyy-MM-dd"}}|' +
          '{{date (addMonths Leap 1) "yyyy-MM-dd"}}|' +
          '{{date (addMonths Feb29 12) "yyyy-MM-dd"}}|' +
          '{{date (addDays Feb29 1) "yyyy-MM-dd"}}|' +
          '{{date (addDays Leap 29) "yyyy-MM-dd"}}|' +
          '{{date (addDays CloseDate -31) "yyyy-MM-dd"}}|' +
          '{{date (addMonths CloseDate -2) "yyyy-MM-dd"}}|' +
          '{{date (addDays Created 1) "yyyy-MM-dd HH:mm"}}|' +
          '{{date (addMonths Created 1) "yyyy-MM-dd HH:mm"}}|' +
          '{{date (addDays Iso 1) "yyyy-MM-dd"}}|' +
          '{{addDays CloseDate 1}}|' +
          '{{addDays Nothing 1}}|{{addDays CloseDate Nothing}}|{{date (addDays Nothing 30) "yyyy"}}|' +
          '{{addMonths Blank 1}}|{{daysBetween Nothing CloseDate}}|' +
          '{{daysBetween Leap Feb29}}|{{daysBetween Feb29 Leap}}|{{daysBetween CloseDate Created}}|' +
          '{{number (daysBetween Iso "2026-03-19") 0}}|{{add (daysBetween Leap Feb29) 1}}|' +
          '{{date (addDays CloseDate 1.9) "yyyy-MM-dd"}}|{{addDays Name 1}}',
        dateData(),
        null
      );
      List<String> p = o.html.split('\\|', -1);
      Assert.areEqual('2026-02-28', p[0], 'month end');
      Assert.areEqual('2024-02-29', p[1], 'leap year month end');
      Assert.areEqual('2025-02-28', p[2], '29 February plus a year');
      Assert.areEqual('2024-03-01', p[3]);
      Assert.areEqual('2024-02-29', p[4]);
      Assert.areEqual('2025-12-31', p[5], 'negative days');
      Assert.areEqual('2025-11-30', p[6], 'negative months');
      Assert.areEqual('2026-06-10 14:05', p[7], 'a Datetime keeps its time');
      Assert.areEqual('2026-07-09 14:05', p[8]);
      Assert.areEqual('2026-03-10', p[9], 'ISO text');
      Assert.areEqual(
        Date.newInstance(2026, 2, 1).format(),
        p[10],
        'a Date stays a Date'
      );
      for (Integer i = 11; i <= 15; i++) {
        Assert.areEqual('', p[i], 'blank in, blank out: ' + i);
      }
      Assert.areEqual('29', p[16]);
      Assert.areEqual('-29', p[17]);
      Assert.areEqual('129', p[18], 'Date to Datetime');
      Assert.areEqual(ODMergeEngine.formatFixed(10, 0), p[19]);
      Assert.areEqual('30', p[20]);
      Assert.areEqual('2026-02-01', p[21], 'decimals are dropped');
      Assert.areEqual('', p[22]);
      Assert.isTrue(
        String.join(o.warnings, ' ').contains('{{addDays}} needs a date'),
        String.valueOf(o.warnings)
      );
    }
  }

  @IsTest
  static void dateArithmeticInConditionsAgainstToday() {
    System.runAs(ODTestFactory.adminUser()) {
      String src =
        '{{#if (lt (addDays CloseDate 30) $Today)}}overdue{{else}}open{{/if}}|' +
        '{{#if (eq Created $Today)}}today{{else}}other{{/if}}|' +
        '{{#if (gt Created $Today)}}later{{else}}not later{{/if}}|' +
        '{{#if (lt $Today Created)}}before{{else}}not before{{/if}}|' +
        '{{#if (gte (addMonths CloseDate 1) "2026-02-28")}}text{{/if}}';
      Map<String, Object> march = new Map<String, Object>{
        'today' => Date.newInstance(2026, 3, 9)
      };
      Map<String, Object> june = new Map<String, Object>{
        'today' => Date.newInstance(2026, 6, 9)
      };
      Assert.areEqual(
        'overdue|other|later|before|text',
        output(src, dateData(), march).html
      );
      Map<String, Object> early = dateData();
      early.put('closedate', Date.newInstance(2026, 6, 1));
      Assert.areEqual(
        'open|today|not later|not before|text',
        output(src, early, june).html
      );
      Date day = Date.newInstance(2026, 6, 9);
      Assert.areEqual(
        0,
        ODMergeEngine.compareValues(
          day,
          Datetime.newInstance(2026, 6, 9, 23, 59, 0)
        )
      );
      Assert.areEqual(
        -1,
        ODMergeEngine.compareValues(
          day,
          Datetime.newInstance(2026, 6, 10, 0, 1, 0)
        )
      );
      Assert.areEqual(
        1,
        ODMergeEngine.compareValues(
          Datetime.newInstance(2026, 6, 10, 0, 1, 0),
          day
        )
      );
      Assert.areEqual(
        -1,
        ODMergeEngine.compareValues(
          Datetime.newInstance(2026, 6, 9, 10, 0, 0),
          Datetime.newInstance(2026, 6, 9, 11, 0, 0)
        ),
        'two Datetimes compare by instant'
      );
    }
  }

  @IsTest
  static void textHelpers() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> data = new Map<String, Object>{
        'name' => 'Acme Ltd',
        'desc' => 'Line <1>\r\nLine & 2\nLine 3\rEnd',
        'emoji' => 'ab😀cd',
        'blank' => '  ',
        'padded' => '  Acme  ',
        'lowername' => 'mary ann  smith',
        'nothing' => null,
        'amount' => 1234.5
      };
      String html = run(
        '{{truncate Name 4}}|{{truncate Name 5}}|{{truncate Name 50}}|{{truncate Name 4 "..."}}|' +
          '{{truncate Name 4 ""}}|{{truncate Emoji 3}}|{{truncate Emoji 2}}|{{truncate Emoji 4 ""}}|' +
          '{{truncate Nothing 3}}|{{truncate Name Nothing}}|{{truncate Name -1}}|{{truncate "<b>bold</b>" 3}}|' +
          '{{replace Name "Ltd" "Limited"}}|{{replace "a.b.c" "." "-"}}|{{replace Name "" "x"}}|' +
          '{{replace Name " Ltd" Nothing}}|{{replace Nothing "a" "b"}}|[{{trim Padded}}]|' +
          '{{capitalize LowerName}}|{{capitalize (lower "JOHN SMITH")}}|[{{capitalize Nothing}}]|' +
          '{{lines Desc}}|[{{lines Nothing}}]|{{{lines Desc}}}|' +
          '{{#if (trim Blank)}}x{{else}}empty{{/if}}|{{default (trim Blank) "n/a"}}|' +
          '{{default (truncate Name 4) "n/a"}}|{{#if (lines Desc)}}has{{/if}}|' +
          '{{#if (eq (replace Name " Ltd" "") "Acme")}}match{{/if}}|{{trim Amount}}|' +
          '{{upper (truncate Name 4 "")}}',
        data
      );
      List<String> p = html.split('\\|', -1);
      Assert.areEqual('Acme…', p[0]);
      Assert.areEqual(
        'Acme…',
        p[1],
        'trailing space removed before the ellipsis'
      );
      Assert.areEqual('Acme Ltd', p[2]);
      Assert.areEqual('Acme...', p[3]);
      Assert.areEqual('Acme', p[4]);
      Assert.areEqual('ab😀…', p[5], 'a surrogate pair counts as one');
      Assert.areEqual('ab…', p[6], 'a surrogate pair is never split');
      Assert.areEqual('ab😀c', p[7]);
      Assert.areEqual('', p[8]);
      Assert.areEqual('Acme Ltd', p[9]);
      Assert.areEqual('…', p[10]);
      Assert.areEqual('&lt;b&gt;…', p[11], 'escaped on output');
      Assert.areEqual('Acme Limited', p[12]);
      Assert.areEqual('a-b-c', p[13], 'literal, not a regular expression');
      Assert.areEqual('Acme Ltd', p[14]);
      Assert.areEqual('Acme', p[15]);
      Assert.areEqual('', p[16]);
      Assert.areEqual('[Acme]', p[17]);
      Assert.areEqual('Mary Ann  Smith', p[18]);
      Assert.areEqual('John Smith', p[19]);
      Assert.areEqual('[]', p[20]);
      Assert.areEqual(
        'Line &lt;1&gt;<br>Line &amp; 2<br>Line 3<br>End',
        p[21],
        'escaped, then line breaks'
      );
      Assert.areEqual('[]', p[22]);
      Assert.areEqual(p[21], p[23]);
      Assert.areEqual('empty', p[24]);
      Assert.areEqual('n/a', p[25]);
      Assert.areEqual('Acme…', p[26]);
      Assert.areEqual('has', p[27]);
      Assert.areEqual('match', p[28]);
      Assert.areEqual((1234.5).format(), p[29]);
      Assert.areEqual('ACME', p[30]);
    }
  }

  @IsTest
  static void picklistsPrintLabelsAndCompareApiValues() {
    System.runAs(ODTestFactory.adminUser()) {
      Schema.DescribeFieldResult renderer = Document_Template__c.Preferred_Renderer__c.getDescribe();
      String label;
      for (Schema.PicklistEntry pe : renderer.getPicklistValues()) {
        if (pe.getValue() == 'In_Browser') {
          label = pe.getLabel();
        }
      }
      Assert.isNotNull(label);
      String active = Document_Template__c.Active__c.getDescribe().getName();
      String locked = Document_Template__c.Locked__c.getDescribe().getName();
      Map<String, Object> data = new Map<String, Object>{
        '@type' => Document_Template__c.SObjectType.getDescribe(
            SObjectDescribeOptions.DEFERRED
          )
          .getName(),
        renderer.getName().toLowerCase() => 'In_Browser',
        active.toLowerCase() => true,
        locked.toLowerCase() => false,
        'name' => 'T'
      };
      String f = renderer.getName();
      String src =
        '{{' +
        f +
        '}}|{{value ' +
        f +
        '}}|{{#if (eq ' +
        f +
        ' "In_Browser")}}api{{/if}}|' +
        '{{#if (eq ' +
        f +
        ' "' +
        label +
        '")}}label{{else}}no{{/if}}|{{upper ' +
        f +
        '}}|' +
        '{{default ' +
        f +
        ' "x"}}|{{concat "r=" ' +
        f +
        '}}|{{{' +
        f +
        '}}}|{{lines ' +
        f +
        '}}|' +
        '{{yesno ' +
        active +
        '}}|{{yesno ' +
        locked +
        '}}|{{yesno ' +
        active +
        ' "On" "Off"}}|' +
        '{{yesno ' +
        locked +
        ' "On" "Off"}}|{{yesno Nothing "On"}}|{{' +
        active +
        '}}|' +
        '{{value Nothing}}|{{value Name}}|{{Name}}';
      String html = run(src, data);
      List<String> p = html.split('\\|', -1);
      Assert.areEqual(label, p[0], 'PicklistEntry.getLabel()');
      Assert.areNotEqual('In_Browser', p[0]);
      Assert.areEqual('In_Browser', p[1]);
      Assert.areEqual('api', p[2], 'eq compares the API value');
      Assert.areEqual('no', p[3]);
      Assert.areEqual(label.toUpperCase(), p[4]);
      Assert.areEqual(label, p[5]);
      Assert.areEqual('r=' + label, p[6]);
      Assert.areEqual(label, p[7]);
      Assert.areEqual(ODMergeEngine.escapeHtml(label), p[8]);
      Assert.areEqual('Yes', p[9]);
      Assert.areEqual('No', p[10]);
      Assert.areEqual('On', p[11]);
      Assert.areEqual('Off', p[12]);
      Assert.areEqual('No', p[13], 'blank is no; the second word defaults');
      Assert.areEqual('true', p[14], 'a checkbox alone still prints true');
      Assert.areEqual('', p[15]);
      Assert.areEqual('T', p[16]);
      Assert.areEqual('T', p[17]);
    }
  }

  @IsTest
  static void multiSelectLabelsAreJoined() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, String> labels = new Map<String, String>{
        'A' => 'Alpha',
        'B_2' => 'Beta two',
        'In_Progress' => 'In Progress'
      };
      Assert.areEqual(
        'Alpha, Beta two, Z',
        ODMergeEngine.pickLabel('multipicklist', labels, 'A;B_2;Z')
      );
      Assert.areEqual(
        'Alpha',
        ODMergeEngine.pickLabel('multipicklist', labels, 'A')
      );
      Assert.areEqual(
        'In Progress',
        ODMergeEngine.pickLabel('picklist', labels, 'In_Progress')
      );
      Assert.areEqual(
        'Retired',
        ODMergeEngine.pickLabel('picklist', labels, 'Retired'),
        'a value without an entry prints as stored'
      );
      Assert.areEqual(
        'A;B',
        ODMergeEngine.pickLabel('picklist', labels, 'A;B')
      );
      Assert.isNull(ODMergeEngine.truncateText(null, 3, '…'));
    }
  }
}
