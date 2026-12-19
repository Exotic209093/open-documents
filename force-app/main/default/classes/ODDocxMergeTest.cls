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
    Account a;
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      a = new Account(
        Name = 'Secret',
        Phone = '555',
        Description = 'hidden',
        OwnerId = u.Id
      );
      insert a;
      t = ODTestFactory.template(
        'Html twin',
        'Account',
        '<p>{{Name}} {{Description}}</p>'
      );
    }
    System.runAs(u) {
      Blob word = docx(document(para('{{Name}} {{Description}}')), null);
      ODDocxMerge.Result r = ODDocxMerge.fill(word, 'Account', a.Id);
      ODMergeService.MergeResult html = ODMergeService.mergeVersion(
        t.Active_Version__c,
        a.Id
      );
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

  /** The first {{ }} node in the tree, depth first. */
  private static ODTemplateCompiler.Node firstVar(
    List<ODTemplateCompiler.Node> nodes
  ) {
    for (ODTemplateCompiler.Node n : nodes) {
      if (n.kind == ODTemplateCompiler.NODE_VAR) {
        return n;
      }
      if (n.body != null) {
        ODTemplateCompiler.Node found = firstVar(n.body);
        if (found != null) {
          return found;
        }
      }
    }
    return null;
  }

  @IsTest
  static void sameOutputWithAndWithoutHtmlTracking() {
    String body =
      '<w:p><w:r><w:drawing><wp:docPr id="1" name="Picture 1" descr="{{Name}}"/></w:drawing></w:r></w:p>' +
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
    String source = ODDocxNormalizer.normalise(document(body));
    Map<String, Object> data = new Map<String, Object>{
      'name' => SPECIAL,
      'parent' => new Map<String, Object>{ 'name' => 'Parent Co' },
      'phone' => '0123',
      'description' => '<b>' +
      SPECIAL +
      '</b>\nnext',
      'contacts' => new List<Object>{
        new Map<String, Object>{ 'lastname' => 'Ada', 'title' => 'CEO' },
        new Map<String, Object>{ 'lastname' => 'Bea', 'title' => 'CFO' }
      }
    };

    ODTemplateCompiler.Template tracked = ODTemplateCompiler.compile(source);
    ODTemplateCompiler.Template plain = ODTemplateCompiler.compile(
      source,
      false
    );
    Assert.isTrue(tracked.isValid(), String.valueOf(tracked.errors));
    Assert.isTrue(plain.isValid(), String.valueOf(plain.errors));
    Assert.areEqual('descr', firstVar(tracked.nodes).attr);
    Assert.isNull(firstVar(plain.nodes).attr, 'no attribute context');
    Assert.areEqual(tracked.collectFieldPaths(), plain.collectFieldPaths());

    ODMergeEngine.Output withTracking = ODMergeEngine.render(tracked, data);
    ODMergeEngine.Output withoutTracking = ODMergeEngine.render(plain, data);
    Assert.areEqual(withTracking.html, withoutTracking.html);
    Assert.areEqual(withTracking.warnings, withoutTracking.warnings);
    Assert.isTrue(
      withoutTracking.html.contains(
        'descr="A &lt; B &gt; C &amp; &quot;D&quot; &#39;E&#39;"'
      ),
      withoutTracking.html
    );
    Assert.isTrue(withoutTracking.html.contains('Ada'), withoutTracking.html);
  }

  @IsTest
  static void compilesALargeWordPartFasterWithoutHtmlTracking() {
    String paragraph =
      '<w:p w:rsidR="00A1B2C3"><w:pPr><w:pStyle w:val="Normal"/><w:spacing w:after="120"/></w:pPr>' +
      run(BOLD, 'Account {{Name}} ') +
      run('<w:rPr><w:i/></w:rPr>', 'phone {{Phone}} and ') +
      run('', 'notes {{Description}}.') +
      '</w:p>';
    List<String> paragraphs = new List<String>();
    Integer size = 0;
    while (size < 200000) {
      paragraphs.add(paragraph);
      size += paragraph.length();
    }
    String source = ODDocxNormalizer.normalise(
      document(String.join(paragraphs, ''))
    );
    Assert.isTrue(source.length() >= 200000, String.valueOf(source.length()));

    // Warm both paths so neither measurement pays for first use.
    String warm = ODDocxNormalizer.normalise(document(paragraph));
    ODTemplateCompiler.compile(warm, true);
    ODTemplateCompiler.compile(warm, false);

    // The fastest of three runs per mode, interleaved, so one slow run on a busy org doesn't decide.
    ODTemplateCompiler.Template tracked;
    ODTemplateCompiler.Template plain;
    Integer trackedMs;
    Integer plainMs;
    for (Integer i = 0; i < 3; i++) {
      Integer cpu0 = Limits.getCpuTime();
      tracked = ODTemplateCompiler.compile(source, true);
      Integer ms = Limits.getCpuTime() - cpu0;
      trackedMs = trackedMs == null ? ms : Math.min(trackedMs, ms);
      cpu0 = Limits.getCpuTime();
      plain = ODTemplateCompiler.compile(source, false);
      ms = Limits.getCpuTime() - cpu0;
      plainMs = plainMs == null ? ms : Math.min(plainMs, ms);
    }

    Assert.isTrue(tracked.isValid() && plain.isValid());
    String timings =
      'tracking on ' +
      trackedMs +
      ' ms, off ' +
      plainMs +
      ' ms (' +
      source.length() +
      ' characters)';
    System.debug(LoggingLevel.INFO, timings);
    Assert.isTrue(trackedMs > 0, timings);
    Assert.isTrue(plainMs <= trackedMs * 0.7, 'at least 30% lower: ' + timings);
  }

  @IsTest
  static void escapesTripleBracesWithoutHtmlTracking() {
    String body =
      '<w:p><w:r><w:drawing><wp:docPr id="1" name="Picture 1" descr="{{{Name}}}"/></w:drawing></w:r></w:p>' +
      para('Name: {{{Name}}}');
    String source = ODDocxNormalizer.normalise(document(body));
    ODTemplateCompiler.Template plain = ODTemplateCompiler.compile(
      source,
      false
    );
    Assert.isTrue(plain.isValid(), String.valueOf(plain.errors));
    Assert.areEqual(
      ODTemplateCompiler.NODE_VAR,
      firstVar(plain.nodes).kind,
      'compiled as an escaped tag'
    );
    ODTemplateCompiler.Template escaped = ODTemplateCompiler.compile(
      source.replace('{{{Name}}}', '{{Name}}'),
      false
    );

    Map<String, String> expected = new Map<String, String>{
      'A "B" & C' => 'A &quot;B&quot; &amp; C',
      'x" foo="y' => 'x&quot; foo=&quot;y'
    };
    for (String name : expected.keySet()) {
      Map<String, Object> data = new Map<String, Object>{ 'name' => name };
      String html = ODMergeEngine.render(plain, data).html;
      Assert.areEqual(ODMergeEngine.render(escaped, data).html, html);
      Assert.isTrue(html.contains('descr="' + expected.get(name) + '"'), html);
      Assert.isTrue(html.contains('Name: ' + expected.get(name)), html);
      Assert.isFalse(html.contains(name), html);
    }
  }

  @IsTest
  static void cachedCompilesKeepTrackingModesApart() {
    ODTemplateCompiler.clearStaticCache();
    String source = '<a href="{{Url}}">{{Name}}</a>';
    ODTemplateCompiler.Template tracked = ODTemplateCompiler.compileCached(
      'v1',
      source
    );
    ODTemplateCompiler.Template plain = ODTemplateCompiler.compileCached(
      'v1',
      source,
      false
    );
    Assert.areEqual('href', firstVar(tracked.nodes).attr);
    Assert.isNull(firstVar(plain.nodes).attr);
    Assert.isTrue(
      plain === ODTemplateCompiler.compileCached('v1', source, false),
      'plain entry cached'
    );
    Assert.isTrue(
      tracked === ODTemplateCompiler.compileCached('v1', source, true),
      'tracked entry cached'
    );
    Assert.areEqual(
      ODTemplateCompiler.orgCacheKey('v1'),
      ODTemplateCompiler.orgCacheKey('v1', true)
    );
    Assert.areEqual('odtxt4v1', ODTemplateCompiler.orgCacheKey('v1', false));
    Assert.isNull(
      firstVar(ODTemplateCompiler.compileCached(null, source, false).nodes)
        .attr,
      'no key: compiled without tracking, not cached'
    );
  }
}
