@IsTest
private class ODTemplateTransferTest {
  private static Document_Template__c quote() {
    Document_Template__c t = ODTestFactory.template(
      'Quote',
      'Account',
      '<h1>{{Name}}</h1>'
    );
    t.Description__c = 'Customer quote';
    t.Page_Size__c = 'Letter';
    t.Orientation__c = 'Landscape';
    t.Margin_mm__c = 12.5;
    t.File_Name_Pattern__c = 'Quote {{Name}}';
    t.Preferred_Renderer__c = 'Native';
    t.Output_Format__c = 'DOCX';
    t.Email_Subject__c = 'Your quote';
    t.Email_Body__c = 'Attached.';
    update t;
    // A newer draft: the export takes the live version.
    insert new Document_Template_Version__c(
      Template__c = t.Id,
      Version_Number__c = 2,
      Status__c = 'Draft',
      Body_Html__c = '<h1>Draft</h1>',
      Css__c = ''
    );
    return t;
  }

  private static Document_Template__c block(String name, String body) {
    Document_Template__c b = new Document_Template__c(
      Name = name,
      Template_Type__c = ODContentBlocks.TEMPLATE_TYPE_BLOCK,
      Active__c = true
    );
    insert b;
    Document_Template_Version__c v = new Document_Template_Version__c(
      Template__c = b.Id,
      Version_Number__c = 1,
      Status__c = 'Published',
      Body_Html__c = body
    );
    insert v;
    b.Active_Version__c = v.Id;
    update b;
    return b;
  }

  private static String file(String templatesJson) {
    return '{"format":"open-documents-templates","formatVersion":1,"templates":' +
      templatesJson +
      '}';
  }

  private static String reasons(ODTemplateTransfer.ImportResult r) {
    return JSON.serialize(r.skipped);
  }

  @IsTest
  static void exportThenImportReproducesTheTemplates() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = quote();
      Document_Template__c b = block('Terms Block', '<p>Terms</p>');
      String json = ODTemplateController.exportTemplates(
        new List<Id>{ t.Id, b.Id, t.Id }
      );

      Map<String, Object> root = (Map<String, Object>) System.JSON.deserializeUntyped(
        json
      );
      Assert.areEqual('open-documents-templates', root.get('format'));
      Assert.areEqual(1, root.get('formatVersion'));
      List<Object> rows = (List<Object>) root.get('templates');
      Assert.areEqual(2, rows.size(), 'each template once');
      Map<String, Object> first = (Map<String, Object>) rows[0];
      Assert.areEqual('<h1>{{Name}}</h1>', first.get('bodyHtml'), 'live body');
      Assert.isTrue(first.containsKey('description'));
      Assert.isFalse(first.containsKey('docxBase64'));
      Assert.isFalse(json.contains(t.Id), 'no record Ids');
      Assert.areEqual(
        'Block',
        ((Map<String, Object>) rows[1]).get('templateType')
      );

      Test.startTest();
      ODTemplateTransfer.ImportResult r = ODTemplateController.importTemplates(
        json
      );
      Test.stopTest();

      Assert.areEqual(1, r.created.size(), reasons(r));
      Assert.areEqual(1, r.skipped.size());
      Assert.areEqual('Terms Block', r.skipped[0].name);
      Assert.isTrue(r.skipped[0].reasons[0].contains('content block'));
      ODTemplateTransfer.ImportedTemplate row = r.created[0];
      Assert.areEqual('Quote (2)', row.name);
      Assert.areEqual('Quote', row.originalName);
      Assert.areEqual(0, row.warnings.size(), String.valueOf(row.warnings));

      Document_Template__c copy = [
        SELECT
          Name,
          Root_Object__c,
          Description__c,
          Page_Size__c,
          Orientation__c,
          Margin_mm__c,
          File_Name_Pattern__c,
          Preferred_Renderer__c,
          Output_Format__c,
          Email_Subject__c,
          Email_Body__c,
          Active__c,
          Locked__c,
          Active_Version__c,
          Template_Type__c
        FROM Document_Template__c
        WHERE Id = :row.templateId
      ];
      Assert.areEqual('Account', copy.Root_Object__c);
      Assert.areEqual('Customer quote', copy.Description__c);
      Assert.areEqual('Letter', copy.Page_Size__c);
      Assert.areEqual('Landscape', copy.Orientation__c);
      Assert.areEqual(12.5, copy.Margin_mm__c);
      Assert.areEqual('Quote {{Name}}', copy.File_Name_Pattern__c);
      Assert.areEqual('Native', copy.Preferred_Renderer__c);
      Assert.areEqual('DOCX', copy.Output_Format__c);
      Assert.areEqual('Your quote', copy.Email_Subject__c);
      Assert.areEqual('Attached.', copy.Email_Body__c);
      Assert.isTrue(copy.Active__c);
      Assert.isFalse(copy.Locked__c);
      Assert.isNull(copy.Active_Version__c, 'nothing is published');
      Document_Template_Version__c v = [
        SELECT Version_Number__c, Status__c, Body_Html__c, Css__c
        FROM Document_Template_Version__c
        WHERE Template__c = :row.templateId
      ];
      Assert.areEqual(row.versionId, v.Id);
      Assert.areEqual(1, v.Version_Number__c);
      Assert.areEqual('Draft', v.Status__c);
      Assert.areEqual('<h1>{{Name}}</h1>', v.Body_Html__c);
      Assert.areEqual('body { font-size: 10pt; }', v.Css__c);
    }
  }

  @IsTest
  static void exportFallsBackToTheDraftAndRefusesWhatItCannotExport() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c draft = ODTestFactory.draftTemplate(
        'Draft only',
        'Account',
        '{{Name}} draft'
      );
      Document_Template__c empty = new Document_Template__c(
        Name = 'Empty',
        Root_Object__c = 'Account',
        Active__c = true
      );
      Document_Template__c word = new Document_Template__c(
        Name = 'Letter',
        Root_Object__c = 'Account',
        Template_Type__c = ODMergeService.TEMPLATE_TYPE_WORD
      );
      Document_Template__c restricted = new Document_Template__c(
        Name = 'Restricted',
        Root_Object__c = 'Account',
        Required_Permission__c = 'OD_No_Such_Permission'
      );
      insert new List<Document_Template__c>{ empty, word, restricted };

      List<Object> rows = (List<Object>) ((Map<String, Object>) System.JSON.deserializeUntyped(
          ODTemplateTransfer.exportTemplates(new List<Id>{ empty.Id, draft.Id })
        ))
        .get('templates');
      Assert.areEqual('Empty', ((Map<String, Object>) rows[0]).get('name'));
      Assert.areEqual('', ((Map<String, Object>) rows[0]).get('bodyHtml'));
      Assert.areEqual(
        '{{Name}} draft',
        ((Map<String, Object>) rows[1]).get('bodyHtml')
      );

      assertExportFails(new List<Id>{ word.Id }, 'Word templates');
      assertExportFails(new List<Id>{ restricted.Id }, 'Template not found');
      assertExportFails(
        new List<Id>{ ODTestFactory.fakeId(Document_Template__c.SObjectType) },
        'Template not found'
      );
      assertExportFails(new List<Id>(), 'at least one');
    }
  }

  private static void assertExportFails(List<Id> ids, String expected) {
    try {
      ODTemplateTransfer.exportTemplates(ids);
      Assert.fail('Expected ' + expected);
    } catch (ODTemplateTransfer.TransferException e) {
      Assert.isTrue(e.getMessage().contains(expected), e.getMessage());
    }
  }

  @IsTest
  static void importSuffixesClashingNamesAndSkipsInvalidEntries() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTestFactory.template('Invoice', 'Account', '{{Name}}');
      String longName = 'L'.repeat(80);
      ODTestFactory.template(longName, 'Account', '{{Name}}');
      String json = file(
        '[' +
          '{"name":"Invoice","rootObject":"Account","bodyHtml":"{{Name}}"},' +
          '{"name":"Invoice","rootObject":"account","bodyHtml":"{{Name}}"},' +
          '{"name":"' +
          longName +
          '","rootObject":"Account","bodyHtml":"{{Name}}"},' +
          '{"name":"Fresh","rootObject":"Contact","bodyHtml":"<img src=\\"/sfc/servlet.shepherd/version/download/068000000000001AAA\\">{{> Missing_Block}}"},' +
          '{"rootObject":"Account","bodyHtml":"{{Name}}"},' +
          '{"name":"Alien","rootObject":"Alien__c","bodyHtml":"{{Name}}"},' +
          '{"name":"Odd size","rootObject":"Account","pageSize":"B5","bodyHtml":"{{Name}}"},' +
          '{"name":"Broken","rootObject":"Account","bodyHtml":"{{#if Name}}"},' +
          '{"name":"No body","rootObject":"Account"},' +
          '{"name":"Word","templateType":"Word","rootObject":"Account","bodyHtml":"x"}' +
          ']'
      );
      ODTemplateTransfer.ImportResult r = ODTemplateTransfer.importTemplates(
        json
      );

      List<String> names = new List<String>();
      for (ODTemplateTransfer.ImportedTemplate row : r.created) {
        names.add(row.name);
      }
      Assert.areEqual(
        new List<String>{
          'Invoice (2)',
          'Invoice (3)',
          'L'.repeat(76) + ' (2)',
          'Fresh'
        },
        names
      );
      Assert.areEqual(80, names[2].length());
      Assert.areEqual(
        'Contact',
        [SELECT Root_Object__c FROM Document_Template__c WHERE Name = 'Fresh']
        .Root_Object__c
      );
      List<String> warnings = r.created[3].warnings;
      Assert.areEqual(2, warnings.size(), String.valueOf(warnings));
      Assert.isTrue(warnings[0].contains('068'), warnings[0]);
      Assert.isTrue(warnings[1].contains('Publish the content block'));

      Map<String, String> skipped = new Map<String, String>();
      for (ODTemplateTransfer.SkippedTemplate s : r.skipped) {
        skipped.put(s.name, String.join(s.reasons, ' | '));
      }
      Assert.areEqual(6, skipped.size(), reasons(r));
      Assert.isTrue(skipped.get('(no name)').contains('no name'));
      Assert.isTrue(skipped.get('Alien').contains('Alien__c does not exist'));
      Assert.isTrue(
        skipped.get('Odd size').contains('pageSize must be one of')
      );
      Assert.isTrue(
        skipped.get('Broken').startsWith('Line '),
        skipped.get('Broken')
      );
      Assert.isTrue(skipped.get('No body').contains('no body'));
      Assert.isTrue(skipped.get('Word').contains('can\'t be imported'));
    }
  }

  @IsTest
  static void importRefusesFilesItCannotRead() {
    System.runAs(ODTestFactory.adminUser()) {
      assertImportFails('{not json', 'not a valid');
      assertImportFails('{"templates":[]}', 'not a valid');
      assertImportFails(
        '{"format":"other","formatVersion":1,"templates":[]}',
        'not a valid'
      );
      assertImportFails(
        '{"format":"open-documents-templates","formatVersion":2,"templates":[]}',
        'newer version of Open Documents (format version 2)'
      );
      assertImportFails(file('[]'), 'no templates');
      List<String> many = new List<String>();
      for (Integer i = 0; i <= ODTemplateTransfer.MAX_TEMPLATES; i++) {
        many.add('{"name":"T' + i + '","rootObject":"Account","bodyHtml":"x"}');
      }
      assertImportFails(file('[' + String.join(many, ',') + ']'), 'at most 50');
      Assert.areEqual(0, [SELECT COUNT() FROM Document_Template__c]);
    }
  }

  private static void assertImportFails(String json, String expected) {
    try {
      ODTemplateTransfer.importTemplates(json);
      Assert.fail('Expected ' + expected);
    } catch (ODTemplateTransfer.TransferException e) {
      Assert.isTrue(e.getMessage().contains(expected), e.getMessage());
    }
  }

  @IsTest
  static void importNeedsCreateAccess() {
    System.runAs(ODTestFactory.basicUser()) {
      try {
        ODTemplateController.importTemplates(
          file('[{"name":"X","rootObject":"Account","bodyHtml":"x"}]')
        );
        Assert.fail('Expected a refusal');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('needs create access'),
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void parseReadsTheSamplesForm() {
    List<ODTemplateTransfer.Entry> entries = ODTemplateTransfer.parse(
      '[{"name":"Card","templateType":"Word","docxBase64":"UEs=","marginMm":15}]'
    );
    Assert.areEqual(1, entries.size());
    Assert.isTrue(entries[0].isWord());
    Assert.areEqual(15, entries[0].marginMm);
  }

  private static Map<String, Object> post(String action, String body) {
    RestRequest req = new RestRequest();
    req.requestURI = '/opendocs/v1/transfer/' + action;
    req.httpMethod = 'POST';
    req.requestBody = Blob.valueOf(body);
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODTemplateTransferRest.transfer();
    Map<String, Object> out = (Map<String, Object>) System.JSON.deserializeUntyped(
      RestContext.response.responseBody.toString()
    );
    out.put('status', RestContext.response.statusCode);
    return out;
  }

  @IsTest
  static void restExportsByNameAndImports() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = quote();
      Map<String, Object> exported = post('export', '{"templates":["quote"]}');
      Assert.areEqual(200, exported.get('status'));
      Assert.areEqual(1, ((List<Object>) exported.get('templates')).size());
      Assert.areEqual(
        200,
        post('export', '{"templates":["' + t.Id + '"]}').get('status')
      );

      Map<String, Object> missing = post('export', '{"templates":["Nope"]}');
      Assert.areEqual(404, missing.get('status'));
      Assert.areEqual('TEMPLATE_NOT_FOUND', missing.get('errorCode'));
      Assert.areEqual(400, post('export', '{"templates":[]}').get('status'));
      Assert.areEqual(400, post('export', '{}').get('status'));
      Assert.areEqual(404, post('other', '{}').get('status'));

      exported.remove('status');
      Map<String, Object> imported = post(
        'import',
        System.JSON.serialize(exported)
      );
      Assert.areEqual(200, imported.get('status'), String.valueOf(imported));
      List<Object> created = (List<Object>) imported.get('created');
      Assert.areEqual(
        'Quote (2)',
        ((Map<String, Object>) created[0]).get('name')
      );

      Map<String, Object> bad = post('import', '{"format":"x"}');
      Assert.areEqual(400, bad.get('status'));
      Assert.areEqual('INVALID_FILE', bad.get('errorCode'));
    }
  }

  @IsTest
  static void restImportNeedsCreateAccess() {
    System.runAs(ODTestFactory.basicUser()) {
      Map<String, Object> res = post(
        'import',
        file('[{"name":"X","rootObject":"Account","bodyHtml":"x"}]')
      );
      Assert.areEqual(403, res.get('status'));
      Assert.areEqual('NO_ACCESS', res.get('errorCode'));
    }
  }
}
