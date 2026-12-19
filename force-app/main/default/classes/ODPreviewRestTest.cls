@IsTest
private class ODPreviewRestTest {
  private static Map<String, Object> post(Map<String, Object> body) {
    RestRequest req = new RestRequest();
    req.requestURI = '/services/apexrest/opendocs/v1/preview';
    req.httpMethod = 'POST';
    req.requestBody = Blob.valueOf(JSON.serialize(body));
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODPreviewRest.preview();
    Map<String, Object> out = (Map<String, Object>) JSON.deserializeUntyped(
      RestContext.response.responseBody.toString()
    );
    out.put('_status', RestContext.response.statusCode);
    return out;
  }

  private static String warnings(Map<String, Object> res) {
    List<String> out = new List<String>();
    for (Object w : (List<Object>) res.get('w')) {
      out.add((String) w);
    }
    return String.join(out, ' | ');
  }

  @IsTest
  static void previewsPublishedTemplateWithoutSavingAnything() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Preview Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Preview Doc',
        'Account',
        '<h1>{{Name}}</h1><p>Hello &amp; welcome</p>'
      );
      Integer dml0 = Limits.getDmlStatements();
      Map<String, Object> res = post(
        new Map<String, Object>{ 'templateId' => t.Id, 'recordId' => a.Id }
      );
      Assert.areEqual(200, res.get('_status'), String.valueOf(res));
      Assert.areEqual('Preview Co\nHello & welcome', res.get('out'));
      Assert.areEqual(0, ((List<Object>) res.get('w')).size(), warnings(res));
      Assert.isNotNull(res.get('queryMs'));
      Assert.isNotNull(res.get('mergeMs'));

      Map<String, Object> html = post(
        new Map<String, Object>{
          'templateId' => t.Id,
          'recordId' => a.Id,
          'as' => 'html'
        }
      );
      Assert.areEqual(200, html.get('_status'), String.valueOf(html));
      String doc = (String) html.get('out');
      Assert.isTrue(doc.startsWith('<!doctype html>'), doc.left(40));
      Assert.isTrue(doc.contains('<h1>Preview Co</h1>'), doc);

      Assert.areEqual(dml0, Limits.getDmlStatements(), 'preview saves nothing');
    }
    Assert.areEqual(0, [SELECT COUNT() FROM ContentVersion]);
    Assert.areEqual(0, [SELECT COUNT() FROM Document_Generation__c]);
  }

  @IsTest
  static void unreadableFieldIsBlankWithWarning() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Phone' },
      null
    );
    Account a = new Account(
      Name = 'Secret',
      Phone = '555',
      Description = 'hidden',
      OwnerId = u.Id
    );
    insert a;
    System.runAs(u) {
      Map<String, Object> res = post(
        new Map<String, Object>{
          'html' => '<p>{{Name}}|{{Phone}}|{{Description}}|</p>',
          'recordId' => a.Id
        }
      );
      Assert.areEqual(200, res.get('_status'), String.valueOf(res));
      Assert.areEqual('Secret|555||', res.get('out'));
      Assert.isTrue(
        warnings(res).contains('Account.Description'),
        warnings(res)
      );
    }
    Assert.areEqual(0, [SELECT COUNT() FROM ContentVersion]);
    Assert.areEqual(0, [SELECT COUNT() FROM Document_Generation__c]);
  }

  @IsTest
  static void opportunityQuoteSampleIsUnderFourKilobytesAsText() {
    Product2 p = new Product2(Name = 'Annual licence', ProductCode = 'LIC-1');
    Product2 q = new Product2(Name = 'Onboarding', ProductCode = 'SRV-1');
    insert new List<Product2>{ p, q };
    Id book = Test.getStandardPricebookId();
    PricebookEntry pe = new PricebookEntry(
      Pricebook2Id = book,
      Product2Id = p.Id,
      UnitPrice = 1200,
      IsActive = true
    );
    PricebookEntry qe = new PricebookEntry(
      Pricebook2Id = book,
      Product2Id = q.Id,
      UnitPrice = 300,
      IsActive = true
    );
    insert new List<PricebookEntry>{ pe, qe };
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.installSamples();
      Document_Template__c t = [
        SELECT Id
        FROM Document_Template__c
        WHERE Name = 'Opportunity Quote'
        LIMIT 1
      ];
      Account a = new Account(Name = 'Quote Co', BillingCity = 'London');
      insert a;
      Opportunity o = new Opportunity(
        Name = 'Quote Co renewal',
        AccountId = a.Id,
        StageName = 'Prospecting',
        CloseDate = Date.today().addDays(30),
        Pricebook2Id = book
      );
      insert o;
      insert new List<OpportunityLineItem>{
        new OpportunityLineItem(
          OpportunityId = o.Id,
          PricebookEntryId = pe.Id,
          Quantity = 2,
          UnitPrice = 1200
        ),
        new OpportunityLineItem(
          OpportunityId = o.Id,
          PricebookEntryId = qe.Id,
          Quantity = 1,
          UnitPrice = 300
        )
      };

      Map<String, Object> res = post(
        new Map<String, Object>{
          'templateId' => t.Id,
          'recordId' => o.Id,
          'maxChars' => 100000
        }
      );
      Assert.areEqual(200, res.get('_status'), String.valueOf(res));
      String text = (String) res.get('out');
      Assert.isTrue(
        Blob.valueOf(text).size() < 4096,
        'text preview is ' + Blob.valueOf(text).size() + ' bytes'
      );
      Assert.isFalse(text.contains('<'), text);
      Assert.isTrue(text.contains('Quote Co renewal'), text);
      Assert.isTrue(text.contains('#\tItem\tQty\tUnit price\tAmount'), text);
      Assert.isTrue(text.contains('Annual licence'), text);
      Assert.isTrue(text.contains('Onboarding'), text);
    }
  }

  @IsTest
  static void convertsMarkupToReadableText() {
    String html =
      '<!doctype html><html><head><style>p{color:red}</style></head><body>' +
      '<script>var x = 1;</script><!-- note -->' +
      '<h2>Title</h2>\n  <p>One   two<br>three&nbsp;&lt;x&gt;</p>' +
      '<table><tr><th>Item</th><th>Qty</th></tr>' +
      '<tr><td>\n Pen </td><td>2</td></tr>' +
      '<tr><td></td><td>9</td></tr></table>' +
      '<ul><li>a</li><li>b</li></ul></body></html>';
    List<String> warnings = new List<String>();
    Assert.areEqual(
      'Title\nOne two\nthree <x>\nItem\tQty\nPen\t2\n\t9\n- a\n- b',
      ODPreviewRest.toText(html, warnings)
    );
    Assert.areEqual('', ODPreviewRest.toText(null, warnings));
    Assert.areEqual(0, warnings.size(), String.valueOf(warnings));
  }

  @IsTest
  static void convertsLongTablesWithinRegexLimits() {
    // Dense markup (94 KB): the block-tag expression over all of it exceeds Apex's regex limit.
    List<String> warnings = new List<String>();
    String dense = ODPreviewRest.toText(
      '<body>' + '<i>1</i><td></td>'.repeat(5500),
      warnings
    );
    Assert.areEqual(0, warnings.size(), String.valueOf(warnings));
    Assert.areEqual('1\t'.repeat(5499) + '1', dense);

    List<String> rows = new List<String>();
    for (Integer i = 0; i < 4000; i++) {
      rows.add(
        '<tr>\n  <td class="c">Item ' +
          i +
          ' &amp; more</td>\n  <td>' +
          i +
          '</td></tr>'
      );
    }
    String text = ODPreviewRest.toText(
      '<!doctype html><html><body><table>' +
        String.join(rows, '') +
        '</table></body></html>',
      warnings
    );
    Assert.isTrue(
      text.startsWith('Item 0 & more\t0\nItem 1 & more\t1\n'),
      text.left(80)
    );
    Assert.isFalse(text.contains('<'), text.right(80));
    Assert.areEqual(1, warnings.size(), String.valueOf(warnings));
    Assert.isTrue(warnings[0].contains('first 100000 characters'), warnings[0]);
  }

  @IsTest
  static void cutsTextToMaxChars() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Long Co');
      insert a;
      Map<String, Object> res = post(
        new Map<String, Object>{
          'html' => '<p>' +
          'x'.repeat(5000) +
          '</p>',
          'recordId' => a.Id
        }
      );
      Assert.areEqual(200, res.get('_status'), String.valueOf(res));
      Assert.areEqual(
        ODPreviewRest.DEFAULT_TEXT_CHARS,
        ((String) res.get('out')).length()
      );
      Assert.isTrue(
        warnings(res).contains('Cut to 4000 of 5000'),
        warnings(res)
      );

      Map<String, Object> small = post(
        new Map<String, Object>{
          'html' => '<p>{{Name}}</p>',
          'recordId' => a.Id,
          'maxChars' => 4
        }
      );
      Assert.areEqual('Long', small.get('out'));

      Map<String, Object> decimalMax = post(
        new Map<String, Object>{
          'html' => '<p>{{Name}}</p>',
          'recordId' => a.Id,
          'maxChars' => 3.0
        }
      );
      Assert.areEqual('Lon', decimalMax.get('out'), String.valueOf(decimalMax));
    }
  }

  @IsTest
  static void rejectsBadRequests() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Bad Co');
      insert a;
      Document_Template__c draft = ODTestFactory.draftTemplate(
        'Draft Only',
        'Account',
        '{{Name}}'
      );
      Document_Template__c contactDoc = ODTestFactory.template(
        'Contact Doc',
        'Contact',
        '{{Name}}'
      );
      Document_Template__c restricted = ODTestFactory.template(
        'Restricted Doc',
        'Account',
        '{{Name}}'
      );
      Document_Template__c inactive = ODTestFactory.template(
        'Inactive Doc',
        'Account',
        '{{Name}}'
      );
      update new List<Document_Template__c>{
        new Document_Template__c(
          Id = restricted.Id,
          Required_Permission__c = 'No_Such_Permission'
        ),
        new Document_Template__c(Id = inactive.Id, Active__c = false)
      };
      assertError(
        new Map<String, Object>(),
        400,
        'INVALID_REQUEST',
        'recordId'
      );
      assertError(
        new Map<String, Object>{ 'recordId' => a.Id },
        400,
        'INVALID_REQUEST',
        'templateId'
      );
      assertError(
        new Map<String, Object>{
          'recordId' => a.Id,
          'templateId' => draft.Id,
          'html' => 'x'
        },
        400,
        'INVALID_REQUEST',
        'not both'
      );
      assertError(
        new Map<String, Object>{
          'recordId' => a.Id,
          'html' => 'x',
          'as' => 'pdf'
        },
        400,
        'INVALID_REQUEST',
        '"as"'
      );
      assertError(
        new Map<String, Object>{
          'recordId' => a.Id,
          'html' => 'x',
          'maxChars' => 0
        },
        400,
        'INVALID_REQUEST',
        '"maxChars"'
      );
      assertError(
        new Map<String, Object>{
          'recordId' => a.Id,
          'html' => 'x',
          'maxChars' => 2.5
        },
        400,
        'INVALID_REQUEST',
        '"maxChars"'
      );
      assertError(
        new Map<String, Object>{
          'recordId' => a.Id,
          'html' => 'x'.repeat(ODPreviewRest.MAX_HTML_CHARS + 1)
        },
        400,
        'INVALID_REQUEST',
        '"html"'
      );
      assertError(
        new Map<String, Object>{
          'recordId' => a.Id,
          'templateId' => ODTestFactory.fakeId(Document_Template__c.SObjectType)
        },
        404,
        'TEMPLATE_NOT_FOUND',
        'not found'
      );
      assertError(
        new Map<String, Object>{
          'recordId' => ODTestFactory.fakeId(Account.SObjectType),
          'html' => '{{Name}}'
        },
        404,
        'RECORD_NOT_FOUND',
        'not found'
      );
      Map<String, Object> noAccess = assertError(
        new Map<String, Object>{
          'recordId' => a.Id,
          'templateId' => restricted.Id
        },
        422,
        'TEMPLATE_NO_ACCESS',
        'Restricted Doc'
      );
      Assert.isFalse(noAccess.containsKey('out'), String.valueOf(noAccess));
      assertError(
        new Map<String, Object>{
          'recordId' => a.Id,
          'templateId' => inactive.Id
        },
        422,
        'TEMPLATE_INACTIVE',
        'Inactive Doc'
      );
      assertError(
        new Map<String, Object>{ 'recordId' => a.Id, 'templateId' => draft.Id },
        422,
        'NO_PUBLISHED_VERSION',
        'Draft Only'
      );
      assertError(
        new Map<String, Object>{
          'recordId' => a.Id,
          'templateId' => contactDoc.Id
        },
        422,
        'WRONG_OBJECT',
        'Contact'
      );
      assertError(
        new Map<String, Object>{ 'recordId' => a.Id, 'html' => '{{#if}}' },
        422,
        'MERGE_FAILED',
        'errors'
      );
    }
  }

  private static Map<String, Object> assertError(
    Map<String, Object> body,
    Integer status,
    String code,
    String messagePart
  ) {
    Map<String, Object> res = post(body);
    Assert.areEqual(status, res.get('_status'), String.valueOf(res));
    Assert.areEqual(code, res.get('errorCode'), String.valueOf(res));
    Assert.isTrue(
      ((String) res.get('message')).contains(messagePart),
      String.valueOf(res)
    );
    return res;
  }
}
