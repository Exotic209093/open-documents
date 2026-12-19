/**
 * Golden output for the Opportunity Quote sample: merges the shipped sample (odSamples static
 * resource) against fixed in-memory data and compares a SHA-256 of the merged HTML with a stored
 * value, so a merge optimisation must keep the output byte-for-byte equal.
 *
 * Fixed inputs: the user (ODTestFactory.adminUser: en_US locale and language, Europe/London),
 * no requested locale (the default path, formats in the user's locale), USD as the default
 * currency, $Today and every other $ variable. The data covers each helper family the samples
 * use: currency, number, date and addDays, sum and count, if/else, each/else and image.
 *
 * Updating the hashes: when the output changes on purpose (the sample's HTML, or a helper's
 * formatting), run this class; each failing method's message shows the actual hash. Check the
 * new HTML first (System.debug(html) in quoteHash shows it), then paste the new hash into the
 * method's expected value and say in the pull request why the output changed. A merge
 * optimisation must not change these hashes.
 */
@IsTest
private class ODGoldenMergeTest {
  private static final String SAMPLE_NAME = 'Opportunity Quote';

  @IsTest
  static void quoteWithOneLineMatchesGoldenOutput() {
    assertGolden(
      '7791cd03af714f0a38b38cccea9c178b33f3a2d86f6fc5ac64f2c586fb6d8844',
      quoteHash(1, true)
    );
  }

  @IsTest
  static void quoteWith25LinesMatchesGoldenOutput() {
    assertGolden(
      'cbf5e133abfc5f9dbb44b704e16ca9014e834576466496a533636498e5f3e978',
      quoteHash(25, true)
    );
  }

  @IsTest
  static void quoteWith200LinesMatchesGoldenOutput() {
    assertGolden(
      '75dbd939607d3ad72c0bd944ea1edcc82c8ea146beae12bb8f195a5f64c0f576',
      quoteHash(200, true)
    );
  }

  /** No lines, no logo, no optional fields: the else branches of if and each. */
  @IsTest
  static void emptyQuoteMatchesGoldenOutput() {
    assertGolden(
      '007eb4bc689b85fe7ce01c3def54722c48a769f160029bef708ef13d5462eaf2',
      quoteHash(0, false)
    );
  }

  private static void assertGolden(String expected, String actual) {
    Assert.areEqual(
      expected,
      actual,
      'The merged Opportunity Quote changed. If that is intended, replace the expected hash ' +
        'with ' +
        actual +
        ' (see the class comment).'
    );
  }

  private static String quoteHash(Integer lines, Boolean full) {
    String html;
    System.runAs(ODTestFactory.adminUser()) {
      ODTemplateCompiler.Template t = ODTemplateCompiler.compile(sampleBody());
      Assert.isTrue(t.isValid(), String.valueOf(t.errors));
      ODMergeEngine.Options opts = new ODMergeEngine.Options();
      opts.defaultCurrency = 'USD';
      ODMergeEngine.Output o = ODMergeEngine.render(
        t,
        opportunity(lines, full),
        globals(full),
        opts
      );
      Assert.areEqual(
        0,
        o.warnings.size(),
        'Unexpected warnings: ' + o.warnings
      );
      html = o.html;
    }
    return EncodingUtil.convertToHex(
      Crypto.generateDigest('SHA-256', Blob.valueOf(html))
    );
  }

  private static String sampleBody() {
    StaticResource r = [
      SELECT Body
      FROM StaticResource
      WHERE Name = 'odSamples'
      WITH USER_MODE
      ORDER BY NamespacePrefix NULLS FIRST
      LIMIT 1
    ];
    for (Object s : (List<Object>) JSON.deserializeUntyped(r.Body.toString())) {
      Map<String, Object> sample = (Map<String, Object>) s;
      if (sample.get('name') == SAMPLE_NAME) {
        return (String) sample.get('bodyHtml');
      }
    }
    Assert.fail('The ' + SAMPLE_NAME + ' sample is missing from odSamples.');
    return null;
  }

  private static Map<String, Object> globals(Boolean full) {
    return new Map<String, Object>{
      'today' => Date.newInstance(2026, 3, 14),
      'brand' => new Map<String, Object>{
        'primarycolor' => '#0B5CAB',
        'textcolor' => '#181818',
        'logourl' => full ? 'https://example.com/logo.png' : null,
        'companyname' => 'Golden Widgets Ltd'
      },
      'org' => new Map<String, Object>{
        'name' => 'Golden Widgets Ltd',
        'street' => full ? '1 Example Street\nSuite 2' : null,
        'city' => full ? 'London' : null,
        'postalcode' => full ? 'EC1A 1AA' : null,
        'country' => full ? 'United Kingdom' : null,
        'phone' => full ? '+44 20 7946 0000' : null
      },
      'user' => new Map<String, Object>{
        'name' => 'Sam Seller',
        'title' => full ? 'Account Executive' : null
      }
    };
  }

  // Shaped like ODDataResolver output: lowercase keys, '@type' on each record, parents as maps,
  // child relationships as lists. StageName is not a standard stage, so its picklist label (which
  // an org can rename) is the stored value.
  private static Map<String, Object> opportunity(Integer lines, Boolean full) {
    List<Object> items = new List<Object>();
    Decimal amount = 0;
    for (Integer i = 1; i <= lines; i++) {
      Decimal qty = Math.mod(i, 7) + 1;
      // Every 9th line is a credit; prices reach the thousands for grouping.
      Decimal price = (Math.mod(i, 9) == 0 ? -1 : 1) * (i * 37.5 + 0.99);
      Decimal total = qty * price;
      amount += total;
      items.add(
        new Map<String, Object>{
          '@type' => 'OpportunityLineItem',
          'quantity' => qty,
          'unitprice' => price,
          'totalprice' => total,
          'description' => Math.mod(i, 3) == 0
            ? null
            : 'Line ' + i + ' notes & <details>',
          'product2' => new Map<String, Object>{
            '@type' => 'Product2',
            'name' => 'Widget ' + i,
            'productcode' => Math.mod(i, 5) == 0
              ? null
              : 'WID-' + String.valueOf(i).leftPad(4, '0')
          }
        }
      );
    }
    return new Map<String, Object>{
      '@type' => 'Opportunity',
      'name' => 'Golden Quote "Q-1" <2026>',
      'stagename' => 'Golden Review',
      'description' => full ? 'Scope & pricing\nSecond line' : null,
      'amount' => amount,
      'closedate' => Date.newInstance(2026, 4, 30),
      'owner' => new Map<String, Object>{
        '@type' => 'User',
        'name' => 'Sam Seller',
        'email' => full ? 'sam@example.com' : null,
        'phone' => full ? '+1 555 0100' : null
      },
      'account' => new Map<String, Object>{
        '@type' => 'Account',
        'name' => 'Acme & Sons',
        'billingstreet' => full ? '10 Main Street\nUnit 4' : null,
        'billingcity' => full ? 'Springfield' : null,
        'billingstate' => full ? 'IL' : null,
        'billingpostalcode' => full ? '62701' : null,
        'billingcountry' => full ? 'United States' : null
      },
      'opportunitylineitems' => items
    };
  }
}
