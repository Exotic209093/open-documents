@IsTest
private class ODDocxMergeTest {
  private static final String W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  private static final String DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
  private static final String BOLD = '<w:rPr><w:b/></w:rPr>';
  private static final String SPECIAL = 'A < B > C & "D" \'E\'';

  private static String run(String props, String text) {
    return '<w:r>' + props + '<w:t>' + text + '</w:t></w:r>';
  }

  private static String para(String text) {
    return '<w:p>' + run('', text) + '</w:p>';
  }

  private static String cell(String text) {
    return '<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>' +
      para(text) +
      '</w:tc>';
  }

  private static String document(String body) {
    return DECLARATION +
      '<w:document xmlns:w="' +
      W +
      '"><w:body>' +
      body +
      '<w:sectPr/></w:body></w:document>';
  }

  private static String header(String text) {
    return DECLARATION +
      '<w:hdr xmlns:w="' +
      W +
      '">' +
      para(text) +
      '</w:hdr>';
  }

  /** A package with the given document and header parts, built in the test. */
  private static Blob docx(String documentXml, String headerXml) {
    Compression.ZipWriter writer = new Compression.ZipWriter();
    writer.addEntry(
      '[Content_Types].xml',
      Blob.valueOf('<Types><Default Extension="xml"/></Types>')
    );
    writer.addEntry(ODDocxPackage.DOCUMENT_PART, Blob.valueOf(documentXml));
    if (headerXml != null) {
      writer.addEntry('word/header1.xml', Blob.valueOf(headerXml));
    }
    writer.addEntry(
      'word/styles.xml',
      Blob.valueOf('<w:styles xmlns:w="' + W + '"/>')
    );
    return writer.getArchive();
  }

  /** The template used by most tests: field, parent field, conditional, row loop and header tag. */
  private static Blob template() {
    String body =
      '<w:p>' +
      run('', 'Name: {{Na') +
      run(BOLD, 'me}}') +
      '</w:p>' +
      para('Parent: {{Parent.Name}}') +
      para('{{#if Phone}}') +
      para('Phone: {{Phone}}') +
      para('{{/if}}') +
      '<w:tbl><w:tr>' +
      cell('{{#each Contacts}}{{LastName}}') +
      cell('{{Title}}{{/each}}') +
      '</w:tr></w:tbl>' +
      para('Notes: {{Description}}');
    return docx(document(body), header('Header {{Name}}'));
  }

  private static Map<String, String> parts(Blob archive) {
    Compression.ZipReader reader = new Compression.ZipReader(archive);
    Map<String, String> out = new Map<String, String>();
    for (Compression.ZipEntry e : reader.getEntries()) {
      out.put(e.getName(), reader.extract(e).toString());
    }
    return out;
  }

  /** Loads the part as XML (fails the test when it is not well-formed) and returns its text, paragraphs on lines. */
  private static String text(String xml) {
    Dom.Document doc = new Dom.Document();
    doc.load(xml);
    List<String> out = new List<String>();
    collect(doc.getRootElement(), out);
    return String.join(out, '');
  }

  private static void collect(Dom.XmlNode node, List<String> out) {
    for (Dom.XmlNode child : node.getChildElements()) {
      if (child.getNamespace() == W && child.getName() == 't') {
        out.add(child.getText());
      } else if (child.getNamespace() == W && child.getName() == 'br') {
        out.add('\n');
      } else {
        collect(child, out);
        if (child.getNamespace() == W && child.getName() == 'p') {
          out.add('|');
        }
      }
    }
  }

  private static Account account(String phone, String description) {
    Account parent = new Account(Name = 'Parent Co');
    insert parent;
    Account a = new Account(
      Name = 'Acme',
      ParentId = parent.Id,
      Phone = phone,
      Description = description
    );
    insert a;
    insert new List<Contact>{
      new Contact(LastName = 'Ada', Title = 'CEO', AccountId = a.Id),
      new Contact(LastName = 'Bea', Title = 'CFO', AccountId = a.Id)
    };
    return a;
  }

  @IsTest
  static void fillsFieldsLoopsConditionsAndHeaders() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('0123', 'Fine');
      ODDocxMerge.Result r = ODDocxMerge.fill(template(), 'Account', a.Id);

      Map<String, String> out = parts(r.docx);
      String doc = out.get(ODDocxPackage.DOCUMENT_PART);
      String body = text(doc);
      Assert.isTrue(body.contains('Name: Acme|'), body);
      Assert.isTrue(body.contains('Parent: Parent Co|'), body);
      Assert.isTrue(body.contains('Phone: 0123|'), body);
      Assert.isTrue(body.contains('Ada|CEO|'), body);
      Assert.isTrue(body.contains('Bea|CFO|'), body);
      Assert.isTrue(body.contains('Notes: Fine|'), body);
      Assert.isFalse(body.contains('{{'), body);
      Assert.areEqual(2, doc.countMatches('<w:tr>'), 'one row per contact');
      Assert.isTrue(
        text(out.get('word/header1.xml')).contains('Header Acme'),
        out.get('word/header1.xml')
      );
      Assert.areEqual(
        '<w:styles xmlns:w="' + W + '"/>',
        out.get('word/styles.xml'),
        'other parts are copied'
      );
      Assert.isTrue(r.cpuMs >= 0);
      Assert.isTrue(r.heapBytes > 0);

      Account noPhone = account(null, 'Fine');
      String other = text(
        parts(ODDocxMerge.fill(template(), 'Account', noPhone.Id).docx)
          .get(ODDocxPackage.DOCUMENT_PART)
      );
      Assert.isFalse(other.contains('Phone'), other);
      Assert.isTrue(other.startsWith('Name: Acme|Parent: Parent Co|'), other);
      Assert.isFalse(other.contains('||'), 'no empty paragraph: ' + other);
    }
  }

  @IsTest
  static void specialCharactersAndLineFeedsAreText() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('0123', SPECIAL + '\nsecond line\r\nthird');
      ODDocxMerge.Result r = ODDocxMerge.fill(template(), 'Account', a.Id);
      String doc = parts(r.docx).get(ODDocxPackage.DOCUMENT_PART);
      Assert.isTrue(
        text(doc).contains('Notes: ' + SPECIAL + '\nsecond line\nthird|'),
        text(doc)
      );
      Assert.isTrue(
        doc.contains(
          '&quot;D&quot; &#39;E&#39;</w:t><w:br/><w:t xml:space="preserve">second line</w:t><w:br/>'
        ),
        doc
      );
      Assert.isFalse(doc.contains('\r'), 'no carriage return left');
      Assert.isFalse(doc.contains('\n'), 'no line feed left');
    }
  }

  @IsTest
  static void htmlOutputIsTextOrLeftOutInXml() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('0123', '<b>Bold</b>\nnext');
      Blob word = docx(
        document(
          para('Raw: {{{Description}}}') +
            para('Lines: {{lines Description}}') +
            para('QR: [{{qr Name}}] [{{barcode Phone}}] [{{image Website}}]')
        ),
        null
      );
      ODDocxMerge.Result r = ODDocxMerge.fill(word, 'Account', a.Id);
      String body = text(parts(r.docx).get(ODDocxPackage.DOCUMENT_PART));
      Assert.isTrue(body.contains('Raw: <b>Bold</b>\nnext|'), body);
      Assert.isTrue(body.contains('Lines: <b>Bold</b>\nnext|'), body);
      Assert.isTrue(body.contains('QR: [] [] []|'), body);
      Assert.isTrue(
        r.warnings.contains(
          '{{{Description}}} was printed as text, because a Word template can\'t hold HTML.'
        ),
        String.valueOf(r.warnings)
      );
      for (String helper : new List<String>{ 'qr', 'barcode', 'image' }) {
        Assert.isTrue(
          r.warnings.contains(
            'The ' +
              helper +
              ' helper prints HTML, which a Word template can\'t hold, so it was left out.'
          ),
          String.valueOf(r.warnings)
        );
      }
    }
  }

  @IsTest
  static void lineFeedsOutsideTextAreKept() {
    String xml = '<w:p a="x\ny">\n<w:r><w:t>one\r\ntwo</w:t><w:tab/>\n</w:r></w:p>';
    Assert.areEqual(
      '<w:p a="x\ny">\n<w:r><w:t>one</w:t><w:br/><w:t xml:space="preserve">two</w:t><w:tab/>\n</w:r></w:p>',
      ODDocxMerge.breakLines(xml)
    );
    Assert.areEqual('<w:t>x</w:t>', ODDocxMerge.breakLines('<w:t>x</w:t>'));
  }

  @IsTest
  static void fieldWithoutAccessWarnsAsForHtml() {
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
    Document_Template__c t = ODTestFactory.template(
      'Html twin',
      'Account',
      '<p>{{Name}} {{Description}}</p>'
    );
    Blob word = docx(document(para('{{Name}} {{Description}}')), null);
    ODDocxMerge.Result r;
    ODMergeService.MergeResult html;
    System.runAs(u) {
      r = ODDocxMerge.fill(word, 'Account', a.Id);
      html = ODMergeService.mergeVersion(t.Active_Version__c, a.Id);
    }
    String expected = 'You don\'t have access to Account.Description, so it was left blank.';
    Assert.isTrue(
      html.warnings.contains(expected),
      String.valueOf(html.warnings)
    );
    Assert.isTrue(r.warnings.contains(expected), String.valueOf(r.warnings));
    String doc = text(parts(r.docx).get(ODDocxPackage.DOCUMENT_PART));
    Assert.isTrue(doc.startsWith('Secret |'), doc);
    Assert.isFalse(doc.contains('hidden'), doc);
  }

  @IsTest
  static void compileErrorRaisesTheFirstMessage() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('1', 'x');
      String xml = document(para('{{#if Name}}open') + para('{{Name'));
      String expected = ODTemplateCompiler.compile(
          ODDocxNormalizer.normalise(xml)
        )
        .errors[0]
        .message;
      try {
        ODDocxMerge.fill(docx(xml, null), 'Account', a.Id);
        Assert.fail('expected an ODException');
      } catch (ODException e) {
        Assert.areEqual(expected, e.getMessage());
      }
    }
  }

  @IsTest
  static void refusesBlocksAcrossPartsWrongObjectAndMissingRecord() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account(null, 'x');
      Blob across = docx(
        document(para('{{#if Phone}}') + para('Shown')),
        header('{{/if}}')
      );
      assertThrows(across, 'Account', a.Id, ODDocxMerge.ERR_PARTS);

      Contact c = [SELECT Id FROM Contact WHERE AccountId = :a.Id LIMIT 1];
      assertThrows(
        template(),
        'Account',
        c.Id,
        'This template is for Account records, not Contact.'
      );

      Id gone = a.Id;
      delete [SELECT Id FROM Contact WHERE AccountId = :a.Id];
      delete a;
      assertThrows(template(), 'Account', gone, ODDocxMerge.ERR_NO_RECORD);
      assertThrows(template(), 'Account', null, ODDocxMerge.ERR_NO_RECORD);
    }
  }

  private static void assertThrows(
    Blob file,
    String rootObject,
    Id recordId,
    String message
  ) {
    try {
      ODDocxMerge.fill(file, rootObject, recordId);
      Assert.fail('expected an ODException: ' + message);
    } catch (ODException e) {
      Assert.areEqual(message, e.getMessage());
    }
  }

  @IsTest
  static void splitsWithoutRegex() {
    String sep = ODDocxMerge.SEPARATOR;
    Assert.areEqual(
      new List<String>{ 'a', '', 'b' },
      ODDocxMerge.splitParts('a' + sep + sep + 'b', 3)
    );
    try {
      ODDocxMerge.splitParts('a', 2);
      Assert.fail('expected an ODException');
    } catch (ODException e) {
      Assert.areEqual(ODDocxMerge.ERR_PARTS, e.getMessage());
    }
  }
}
