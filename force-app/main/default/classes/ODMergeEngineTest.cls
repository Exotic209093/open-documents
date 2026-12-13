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
}
