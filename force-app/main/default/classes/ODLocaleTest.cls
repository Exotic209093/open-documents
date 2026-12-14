@IsTest
private class ODLocaleTest {
  private static final String NBSP = '\u00A0';

  /** Records the merged HTML of every render. */
  private class CaptureRenderer implements ODRenderer {
    public List<String> htmls = new List<String>();
    public Blob render(ODMergeService.MergeResult merged) {
      htmls.add(merged.html);
      return Blob.valueOf('%PDF-1.4 capture');
    }
    public String name() {
      return 'Native';
    }
  }

  private static ODLocale loc(String code) {
    return ODLocale.resolve(code, null);
  }

  private static String expectError(String locale, String language) {
    try {
      ODLocale.resolve(locale, language);
    } catch (ODException e) {
      return e.getMessage();
    }
    Assert.fail('Expected an ODException for ' + locale + '/' + language);
    return null;
  }

  @IsTest
  static void resolvesAndNormalisesCodes() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.isNull(ODLocale.resolve(null, ' '));

      ODLocale de = ODLocale.resolve(' de-de ', null);
      Assert.areEqual('de_DE', de.code);
      Assert.areEqual('de', de.language);
      Assert.isTrue(de.formats);

      ODLocale bare = ODLocale.resolve('DE', 'EN_gb');
      Assert.areEqual('de', bare.code);
      Assert.areEqual('en', bare.language);

      ODLocale langOnly = ODLocale.resolve(null, 'FR');
      Assert.isFalse(langOnly.formats);
      Assert.areEqual(UserInfo.getLocale(), langOnly.code);
      Assert.areEqual('fr', langOnly.language);

      Assert.areEqual('nb', ODLocale.resolve('nb_NO', null).language);
      Assert.isTrue(ODLocale.resolve('nb_NO', null).formats);
      Assert.isTrue(ODLocale.resolve('de_LU', null).formats);
      Assert.areNotEqual(de.key(), langOnly.key());
      Assert.areEqual('en', ODLocale.languageOf('en_US'));
      Assert.isNull(ODLocale.languageOf('???'));
      Assert.isTrue(ODLocale.supportedLanguages().contains('de'));
      Assert.isFalse(ODLocale.supportedLanguages().contains('de_CH'));
    }
  }

  @IsTest
  static void rejectsBadCodes() {
    System.runAs(ODTestFactory.adminUser()) {
      String bad = expectError('x', null);
      Assert.isTrue(bad.contains('Locale "x" is not valid'), bad);
      String unsupported = expectError('tr_TR', null);
      Assert.isTrue(unsupported.contains('is not supported'), unsupported);
      Assert.isTrue(unsupported.contains('de, en'), unsupported);
      String badLanguage = expectError('de_DE', '12');
      Assert.isTrue(
        badLanguage.contains('Language "12" is not valid'),
        badLanguage
      );
    }
  }

  @IsTest
  static void formatsNumbers() {
    System.runAs(ODTestFactory.adminUser()) {
      ODLocale us = loc('en_US');
      ODLocale de = loc('de_DE');
      Assert.areEqual('1,234,567.5', us.number(1234567.5));
      Assert.areEqual('1.234.567,5', de.number(1234567.5));
      Assert.areEqual('1,234.568', us.number(1234.56789));
      Assert.areEqual('1.234,568', de.number(1234.56789));
      Assert.areEqual('100', us.number(Decimal.valueOf('1E+2')));
      Assert.areEqual('0', de.number(-0.0001));
      Assert.areEqual('', de.number(null));

      Assert.areEqual('1,234,567.50', us.fixed(1234567.5, 2));
      Assert.areEqual('1.234.567,50', de.fixed(1234567.5, 2));
      Assert.areEqual('-1,235', us.fixed(-1234.5, 0));
      Assert.areEqual('-1.235', de.fixed(-1234.5, null));
      Assert.areEqual('0.00', us.fixed(-0.004, 2));
      Assert.areEqual('', us.fixed(null, 2));
      Assert.areEqual('1' + NBSP + '234,50', loc('fr_FR').fixed(1234.5, 2));
      Assert.areEqual('1\u2019234.50', loc('de_CH').fixed(1234.5, 2));

      // Through the merge engine's public formatters.
      Assert.areEqual(
        '1,234,567.50',
        ODMergeEngine.formatFixed(1234567.5, 2, us)
      );
      Assert.areEqual(
        '1.234.567,50',
        ODMergeEngine.formatFixed(1234567.5, 2, de)
      );
      Assert.areEqual('1.234,5', ODMergeEngine.formatNumber(1234.5, de));
      Assert.areEqual(
        (1234.5).format(),
        ODMergeEngine.formatNumber(1234.5, null)
      );
      Assert.areEqual('', ODMergeEngine.formatNumber(null, null));
    }
  }

  @IsTest
  static void formatsCurrency() {
    System.runAs(ODTestFactory.adminUser()) {
      ODLocale us = loc('en_US');
      ODLocale de = loc('de_DE');
      Assert.areEqual(
        '€1,234,567.50',
        ODMergeEngine.formatCurrency(1234567.5, 'EUR', us)
      );
      Assert.areEqual(
        '1.234.567,50 €',
        ODMergeEngine.formatCurrency(1234567.5, 'EUR', de)
      );
      Assert.areEqual(
        '$1,234,567.50',
        ODMergeEngine.formatCurrency(1234567.5, 'usd', us)
      );
      Assert.areEqual(
        '1.234.567,50 $',
        ODMergeEngine.formatCurrency(1234567.5, 'USD', de)
      );
      Assert.areEqual('-$5.00', ODMergeEngine.formatCurrency(-5, 'USD', us));
      Assert.areEqual('-5,00 €', ODMergeEngine.formatCurrency(-5, 'EUR', de));
      Assert.areEqual(
        '1.235 ¥',
        ODMergeEngine.formatCurrency(1234.5, 'JPY', de)
      );
      Assert.areEqual(
        'XYZ 1.234,50',
        ODMergeEngine.formatCurrency(1234.5, 'XYZ', de)
      );
      Assert.areEqual(
        '€ 1.234,50',
        ODMergeEngine.formatCurrency(1234.5, 'EUR', loc('nl_NL'))
      );
      Assert.areEqual(
        'CHF 1\u2019234.50',
        ODMergeEngine.formatCurrency(1234.5, 'CHF', loc('de_CH'))
      );
      Assert.areEqual('', ODMergeEngine.formatCurrency(null, 'EUR', de));
      // A language-only locale keeps the user's formats.
      Assert.areEqual(
        ODMergeEngine.formatCurrency(1234.5, 'EUR'),
        ODMergeEngine.formatCurrency(
          1234.5,
          'EUR',
          ODLocale.resolve(null, 'de')
        )
      );
    }
  }

  @IsTest
  static void formatsPercentages() {
    System.runAs(ODTestFactory.adminUser()) {
      ODLocale us = loc('en_US');
      ODLocale de = loc('de_DE');
      Assert.areEqual('12.5%', ODMergeEngine.formatPercent(12.5, null, us));
      Assert.areEqual('12,5%', ODMergeEngine.formatPercent(12.5, null, de));
      Assert.areEqual('12.50%', ODMergeEngine.formatPercent(12.5, 2, us));
      Assert.areEqual('12,50%', ODMergeEngine.formatPercent(12.5, 2, de));
      Assert.areEqual('', ODMergeEngine.formatPercent(null, 2, de));
    }
  }

  @IsTest
  static void formatsDates() {
    System.runAs(ODTestFactory.adminUser()) {
      ODLocale us = loc('en_US');
      ODLocale de = loc('de_DE');
      Date d = Date.newInstance(2026, 3, 9);
      Datetime dt = Datetime.newInstance(2026, 3, 9, 15, 4, 0);

      Assert.areEqual('3/9/2026', ODMergeEngine.formatDate(d, null, us));
      Assert.areEqual('09.03.2026', ODMergeEngine.formatDate(d, null, de));
      Assert.areEqual(
        '09/03/2026',
        ODMergeEngine.formatDate(d, '', loc('en_GB'))
      );
      Assert.areEqual(
        '3/9/2026, 3:04 PM',
        ODMergeEngine.formatDate(dt, null, us)
      );
      Assert.areEqual(
        '09.03.2026, 15:04',
        ODMergeEngine.formatDate(dt, null, de)
      );

      Assert.areEqual(
        '9 March 2026',
        ODMergeEngine.formatDate(d, 'd MMMM yyyy', us)
      );
      Assert.areEqual(
        '9 März 2026',
        ODMergeEngine.formatDate(d, 'd MMMM yyyy', de)
      );
      Assert.areEqual(
        '9 mars 2026',
        ODMergeEngine.formatDate(d, 'd MMMM yyyy', loc('fr_FR'))
      );
      Assert.areEqual(
        'Mon, 9 Mar',
        ODMergeEngine.formatDate(d, 'EEE, d MMM', us)
      );
      Assert.areEqual(
        'Montag, 9. März',
        ODMergeEngine.formatDate(d, 'EEEE, d. MMM', de)
      );
      Assert.areEqual(
        '9 de marzo',
        ODMergeEngine.formatDate(d, 'd \'de\' MMMM', loc('es_ES'))
      );
      Assert.areEqual(
        '3 o\'clock PM',
        ODMergeEngine.formatDate(dt, 'h \'o\'\'clock\' a', us)
      );
      Assert.areEqual('15:04 PM', ODMergeEngine.formatDate(dt, 'HH:mm a', de));
      Assert.areEqual(
        '2026-03-09',
        ODMergeEngine.formatDate('2026-03-09', 'yyyy-MM-dd', de)
      );
      Assert.areEqual(
        'not a date',
        ODMergeEngine.formatDate('not a date', null, de)
      );
      Assert.areEqual('42', ODMergeEngine.formatDate(42, null, de));
      Assert.areEqual('', ODMergeEngine.formatDate(null, null, de));
    }
  }

  @IsTest
  static void matchesApexFormattingForUsersInThatLocale() {
    for (String code : new List<String>{ 'en_US', 'de_DE' }) {
      User u = ODTestFactory.user(new List<String>(), null, code);
      System.runAs(u) {
        ODLocale l = loc(code);
        Date d = Date.newInstance(2026, 3, 9);
        Datetime dt = Datetime.newInstance(2026, 3, 9, 8, 5, 0);
        Assert.areEqual((1234567.5).format(), l.number(1234567.5), code);
        Assert.areEqual((1234.56789).format(), l.number(1234.56789), code);
        Assert.areEqual(
          ODMergeEngine.formatFixed(1234567.5, 2),
          l.fixed(1234567.5, 2),
          code
        );
        Assert.areEqual(
          ODMergeEngine.formatCurrency(-1234.5, 'EUR'),
          ODMergeEngine.formatCurrency(-1234.5, 'EUR', l),
          code
        );
        Assert.areEqual(
          ODMergeEngine.formatPercent(12.5, 1),
          ODMergeEngine.formatPercent(12.5, 1, l),
          code
        );
        Assert.areEqual(d.format(), l.formatDate(d, null), code);
        Assert.areEqual(dt.format(), l.formatDate(dt, null), code);
      }
    }
  }

  @IsTest
  static void mergeEngineUsesTheLocaleAndLanguage() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
        '{{N}}|{{D}}|{{number N 2}}|{{currency N "EUR"}}|{{percent P}}|' +
          '{{date D "d MMMM yyyy"}}|{{$Locale}}|{{$Language}}|' +
          '{{#if (eq $Language "de")}}Angebot{{else}}Quote{{/if}}'
      );
      Assert.isTrue(t.isValid(), String.valueOf(t.errors));
      Map<String, Object> data = new Map<String, Object>{
        'n' => 1234567.5,
        'p' => 12.5,
        'd' => Date.newInstance(2026, 3, 9)
      };
      Map<String, String> expected = new Map<String, String>{
        'en_US' => '1,234,567.5|3/9/2026|1,234,567.50|€1,234,567.50|12.5%|9 March 2026|en_US|en|Quote',
        'de_DE' => '1.234.567,5|09.03.2026|1.234.567,50|1.234.567,50 €|12,5%|9 März 2026|de_DE|de|Angebot'
      };
      for (String code : expected.keySet()) {
        ODLocale l = loc(code);
        ODMergeEngine.Options opts = new ODMergeEngine.Options();
        opts.locale = l;
        String html = ODMergeEngine.render(
            t,
            data,
            ODMergeEngine.defaultGlobals(t.globals, l),
            opts
          )
          .html;
        Assert.areEqual(expected.get(code), html, code);
      }

      // Language without a locale switches text but keeps the user's formats.
      ODLocale langOnly = ODLocale.resolve(null, 'de');
      ODMergeEngine.Options opts = new ODMergeEngine.Options();
      opts.locale = langOnly;
      String html = ODMergeEngine.render(
          t,
          data,
          ODMergeEngine.defaultGlobals(t.globals, langOnly),
          opts
        )
        .html;
      List<String> parts = html.split('\\|');
      Assert.areEqual((1234567.5).format(), parts[0]);
      Assert.areEqual(UserInfo.getLocale(), parts[6]);
      Assert.areEqual('de', parts[7]);
      Assert.areEqual('Angebot', parts[8]);

      // No request: the running user's locale and language.
      Map<String, Object> g = ODMergeEngine.defaultGlobals(
        new Set<String>{ 'locale', 'language' }
      );
      Assert.areEqual(UserInfo.getLocale(), g.get('locale'));
      Assert.areEqual(
        ODLocale.languageOf(UserInfo.getLanguage()),
        g.get('language')
      );
    }
  }

  @IsTest
  static void mergeServiceFormatsFieldsForTheLocale() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(
        Name = 'Locale Co',
        AnnualRevenue = 1234567,
        NumberOfEmployees = 1200
      );
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Locale Letter',
        'Account',
        '{{AnnualRevenue}}|{{NumberOfEmployees}}|{{$Language}}'
      );
      ODMergeService.Source src = ODMergeService.loadVersion(
        [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id]
        .Active_Version__c
      );
      for (String code : new List<String>{ 'en_US', 'de_DE' }) {
        ODLocale l = loc(code);
        ODMergeService.MergeResult r = ODMergeService.mergeShared(
            new List<ODMergeService.Source>{ src },
            new List<Id>{ a.Id },
            null,
            null,
            l
          )
          .parts.get(a.Id)[0];
        String body = r.html.substringAfter('<body>')
          .substringBefore('</body>');
        String currencyText = ODMergeEngine.formatCurrency(
          1234567,
          UserInfo.getDefaultCurrency(),
          l
        );
        Assert.areEqual(
          currencyText + '|' + l.number(1200) + '|' + l.language,
          body.trim(),
          code
        );
      }
    }
  }

  @IsTest
  static void generationRequestsCarryLocaleAndLanguage() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Locale Co', AnnualRevenue = 1234);
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Locale Quote',
        'Account',
        '<p>{{number AnnualRevenue 2}}</p>' +
        '<p>{{#if (eq $Language "de")}}Angebot{{else}}Quote{{/if}}</p>'
      );
      CaptureRenderer capture = new CaptureRenderer();
      ODGenerationService.rendererOverride = capture;
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (
        List<String> pair : new List<List<String>>{
          new List<String>{ 'de_DE', null },
          new List<String>{ 'en_US', null },
          new List<String>{ null, 'de' },
          new List<String>{ 'xx_XX', null },
          new List<String>{ 'de_DE', 'a b' }
        }
      ) {
        ODGenerationService.Request r = new ODGenerationService.Request();
        r.templateId = t.Id;
        r.recordId = a.Id;
        r.locale = pair[0];
        r.language = pair[1];
        reqs.add(r);
      }
      List<ODGenerationService.Result> results = ODGenerationService.generateAll(
        reqs
      );
      Assert.isTrue(results[0].success, results[0].message);
      Assert.isTrue(results[1].success, results[1].message);
      Assert.isTrue(results[2].success, results[2].message);
      Assert.isFalse(results[3].success);
      Assert.isTrue(
        results[3].message.contains('not supported'),
        results[3].message
      );
      Assert.isFalse(results[4].success);
      Assert.isTrue(
        results[4].message.contains('Language "a b" is not valid'),
        results[4].message
      );
      Assert.areEqual(3, capture.htmls.size());
      String joined = String.join(capture.htmls, '\n');
      Assert.isTrue(joined.contains('<p>1.234,00</p><p>Angebot</p>'), joined);
      Assert.isTrue(joined.contains('<p>1,234.00</p><p>Quote</p>'), joined);
      Assert.isTrue(
        joined.contains(
          '<p>' + ODMergeEngine.formatFixed(1234, 2) + '</p><p>Angebot</p>'
        ),
        joined
      );
      Assert.areEqual(
        2,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Failed'
        ]
      );
    }
  }

  @IsTest
  static void queuedRequestsKeepTheirLocale() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Queued Co', AnnualRevenue = 1234);
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Queued Quote',
        'Account',
        '<p>{{number AnnualRevenue 2}} {{$Language}}</p>'
      );
      CaptureRenderer capture = new CaptureRenderer();
      ODGenerationService.rendererOverride = capture;
      ODGenerationService.maxSyncDocuments = 1;
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Integer i = 0; i < 2; i++) {
        ODGenerationService.Request r = new ODGenerationService.Request();
        r.templateId = t.Id;
        r.recordId = a.Id;
        r.locale = 'de_DE';
        r.language = 'fr';
        reqs.add(r);
      }
      Test.startTest();
      List<ODGenerationService.Result> results = ODGenerationService.generateAll(
        reqs
      );
      Assert.isTrue(
        results[1].message.startsWith('Queued'),
        results[1].message
      );
      Test.stopTest();
      Assert.areEqual(2, capture.htmls.size());
      for (String html : capture.htmls) {
        Assert.isTrue(html.contains('<p>1.234,00 fr</p>'), html);
      }
    }
  }
}
