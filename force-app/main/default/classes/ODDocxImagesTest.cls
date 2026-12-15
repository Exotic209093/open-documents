@IsTest
private class ODDocxImagesTest {
  private static final String W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  private static final String NAMESPACES =
    ' xmlns:w="' +
    W +
    '" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"' +
    ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"' +
    ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"' +
    ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' +
    ' xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main"';
  private static final String RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.jpeg"/><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.svg"/></Relationships>';
  private static final String TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/></Types>';
  private static final String SVG_EXT = '<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip r:embed="rId5"/></a:ext></a:extLst>';

  /** A paragraph with a picture whose alt text (XML-escaped) is `alt`, as Word writes it. */
  private static String picture(Integer id, String alt, Boolean svg) {
    return '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="476250"/>' +
      '<wp:docPr id="' +
      id +
      '" name="Picture ' +
      id +
      '" descr="' +
      alt +
      '"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="Picture ' +
      id +
      '" descr="' +
      alt +
      '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId4">' +
      (svg ? SVG_EXT : '') +
      '</a:blip></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  }

  private static String para(String text) {
    return '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>';
  }

  private static Blob docx(String body, String headerBody) {
    return docx(body, headerBody, RELS);
  }

  private static Blob docx(String body, String headerBody, String rels) {
    Compression.ZipWriter writer = new Compression.ZipWriter();
    writer.addEntry('[Content_Types].xml', Blob.valueOf(TYPES));
    writer.addEntry(
      ODDocxPackage.DOCUMENT_PART,
      Blob.valueOf(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<w:document' +
          NAMESPACES +
          '><w:body>' +
          body +
          '<w:sectPr/></w:body></w:document>'
      )
    );
    writer.addEntry(ODDocxImages.RELS_PART, Blob.valueOf(rels));
    if (headerBody != null) {
      writer.addEntry(
        'word/header1.xml',
        Blob.valueOf('<w:hdr' + NAMESPACES + '>' + headerBody + '</w:hdr>')
      );
    }
    writer.addEntry('word/media/image1.jpeg', Blob.valueOf('template picture'));
    if (rels.contains('Target="media/od1.png"')) {
      writer.addEntry('word/media/od1.png', Blob.valueOf('earlier image'));
    }
    return writer.getArchive();
  }

  private static Map<String, Blob> parts(Blob archive) {
    Compression.ZipReader reader = new Compression.ZipReader(archive);
    Map<String, Blob> out = new Map<String, Blob>();
    for (Compression.ZipEntry e : reader.getEntries()) {
      out.put(e.getName(), reader.extract(e));
    }
    return out;
  }

  /** Fails the test when the part is not well-formed XML. */
  private static String xml(Map<String, Blob> parts, String name) {
    String text = parts.get(name).toString();
    new Dom.Document().load(text);
    return text;
  }

  private static Account account(String description) {
    Account a = new Account(Name = 'Acme', Description = description);
    insert a;
    insert new Contact(LastName = 'Ada', AccountId = a.Id);
    return a;
  }

  @IsTest
  static void replacesPicturesWithAFile() {
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion logo = ODFileImagesTest.png('logo');
      Account a = account(logo.Id);
      String body =
        para('{{Name}}') +
        picture(1, '{{image Description}}', true) +
        picture(
          2,
          '{{image &quot;' + logo.ContentDocumentId + '&quot; “Logo of ” }}',
          false
        ) +
        picture(
          3,
          '{{image Description (concat Name &quot; logo&quot;)}}',
          false
        );

      ODDocxMerge.Result r = ODDocxMerge.fill(
        docx(body, null),
        'Account',
        a.Id
      );

      Assert.areEqual(0, r.warnings.size(), String.valueOf(r.warnings));
      Map<String, Blob> out = parts(r.docx);
      Assert.areEqual(
        ODFileImagesTest.PNG_BASE64,
        EncodingUtil.base64Encode(out.get('word/media/od1.png')),
        'the File is the new part'
      );
      Assert.isFalse(
        out.containsKey('word/media/od2.png'),
        'one part for the same File'
      );
      Assert.isTrue(
        out.containsKey('word/media/image1.jpeg'),
        'other parts are copied'
      );
      String rels = xml(out, ODDocxImages.RELS_PART);
      Assert.isTrue(
        rels.contains(
          '<Relationship Id="rIdOd1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/od1.png"/>'
        ),
        rels
      );
      Assert.isTrue(rels.contains('Id="rIdOd2"'), rels);
      Assert.isTrue(rels.contains('Id="rIdOd3"'), rels);
      Assert.isTrue(rels.contains('Id="rId4"'), 'existing ones stay: ' + rels);
      String types = xml(out, '[Content_Types].xml');
      Assert.isTrue(
        types.contains('<Default Extension="png" ContentType="image/png"/>'),
        types
      );
      String doc = xml(out, ODDocxPackage.DOCUMENT_PART);
      Assert.isTrue(doc.contains('<a:blip r:embed="rIdOd1">'), doc);
      Assert.isTrue(doc.contains('<a:blip r:embed="rIdOd2">'), doc);
      Assert.isTrue(doc.contains('<a:blip r:embed="rIdOd3">'), doc);
      Assert.isFalse(doc.contains('rId4'), doc);
      Assert.isFalse(doc.contains('svgBlip'), 'the SVG version is removed');
      Assert.isFalse(doc.contains('{{'), doc);
      Assert.areEqual(2, doc.countMatches('descr=""'), 'alt text cleared');
      Assert.areEqual(
        2,
        doc.countMatches('descr="Logo of "'),
        'the second argument is the alt text: ' + doc
      );
      Assert.areEqual(2, doc.countMatches('descr="Acme logo"'), doc);
      Assert.isTrue(
        doc.contains('<wp:extent cx="952500" cy="476250"/>'),
        'same size'
      );
      Assert.isTrue(doc.contains('Acme'), doc);
    }
  }

  @IsTest
  static void missingFileKeepsTheTemplatePicture() {
    Id hidden = ODFileImagesTest.hiddenPng();
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account(hidden);
      Account blank = account(null);
      String body = picture(1, '{{image Description}}', true);

      ODDocxMerge.Result r = ODDocxMerge.fill(
        docx(body, null),
        'Account',
        a.Id
      );
      Assert.areEqual(1, r.warnings.size(), String.valueOf(r.warnings));
      Assert.areEqual(
        'An image from Files (' +
          hidden +
          ') was not found, or you don\'t have access to it, so the template\'s picture was kept.',
        r.warnings[0]
      );
      Map<String, Blob> out = parts(r.docx);
      String doc = xml(out, ODDocxPackage.DOCUMENT_PART);
      Assert.isTrue(doc.contains('<a:blip r:embed="rId4">'), doc);
      Assert.isTrue(
        doc.contains('<asvg:svgBlip r:embed="rId5"/>'),
        'the template\'s picture keeps its SVG version'
      );
      Assert.isFalse(doc.contains('rIdOd'), doc);
      Assert.isFalse(out.containsKey('word/media/od1.png'));
      Assert.isFalse(
        out.get(ODDocxImages.RELS_PART).toString().contains('rIdOd'),
        'no relationship added'
      );

      r = ODDocxMerge.fill(docx(body, null), 'Account', blank.Id);
      Assert.areEqual(
        new List<String>{
          'The picture with alt text {{image Description}} has no image for this record, so the template\'s picture was kept.'
        },
        r.warnings
      );
      Assert.isTrue(
        r.docx.size() > 0 &&
        xml(parts(r.docx), ODDocxPackage.DOCUMENT_PART)
          .contains('<a:blip r:embed="rId4">')
      );
    }
  }

  @IsTest
  static void picturesInHeadersAndRepeatedBlocksAreKept() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = account('https://example.com/logo.png');
      String body =
        para('{{#each Contacts}}') +
        para('{{LastName}}') +
        picture(1, '{{image Description}}', false) +
        para('{{/each}}') +
        picture(2, '{{image Description}}', false) +
        picture(3, 'A plain picture', false);

      ODDocxMerge.Result r = ODDocxMerge.fill(
        docx(body, picture(4, '{{image Description}}', false)),
        'Account',
        a.Id
      );

      String all = String.join(r.warnings, '\n');
      Assert.areEqual(3, r.warnings.size(), all);
      Assert.isTrue(
        all.contains(
          'The picture with alt text {{image Description}} is in a header or footer, where pictures can\'t be replaced yet, so the template\'s picture was kept.'
        ),
        all
      );
      Assert.isTrue(
        all.contains(
          'The picture with alt text {{image Description}} is inside a repeated block ({{#each}}), where pictures can\'t be replaced yet, so the template\'s picture was kept.'
        ),
        all
      );
      Assert.isTrue(
        all.contains(
          'gets "https://example.com/logo.png", which is not an image from Files, so the template\'s picture was kept.'
        ),
        all
      );
      Map<String, Blob> out = parts(r.docx);
      String doc = xml(out, ODDocxPackage.DOCUMENT_PART);
      String header = xml(out, 'word/header1.xml');
      Assert.isTrue(
        header.contains('descr="&#123;&#123;image Description}}"'),
        'alt text kept as typed: ' + header
      );
      Assert.areEqual(
        2,
        doc.countMatches('descr="&#123;&#123;image Description}}"'),
        'the loop picture keeps its alt text on both elements: ' + doc
      );
      Assert.areEqual(1, doc.countMatches('Ada'), doc);
      Assert.isFalse(doc.contains('rIdOd'), doc);
      Assert.isTrue(doc.contains('descr="A plain picture"'), doc);
    }
  }

  @IsTest
  static void newIdsSkipTheTemplatesAndEachOther() {
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion logo = ODFileImagesTest.png('logo');
      Account a = account(logo.Id);
      String rels = RELS.replace(
        '</Relationships>',
        '<Relationship Id="rIdOd1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/od1.png"/></Relationships>'
      );
      String body =
        picture(1, '{{image Description}}', false) +
        picture(2, '{{image Description}}', false);

      ODDocxMerge.Result r = ODDocxMerge.fill(
        docx(body, null, rels),
        'Account',
        a.Id
      );

      Assert.areEqual(0, r.warnings.size(), String.valueOf(r.warnings));
      Map<String, Blob> out = parts(r.docx);
      String outRels = xml(out, ODDocxImages.RELS_PART);
      Assert.areEqual(1, outRels.countMatches('Id="rIdOd1"'), outRels);
      Assert.areEqual(1, outRels.countMatches('Id="rIdOd2"'), outRels);
      Assert.areEqual(1, outRels.countMatches('Id="rIdOd3"'), outRels);
      Assert.isTrue(
        outRels.contains(
          'Id="rIdOd2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/od2.png"'
        ),
        'the File gets a new part: ' + outRels
      );
      Assert.areEqual(
        'earlier image',
        out.get('word/media/od1.png').toString(),
        'the existing part is kept'
      );
      Assert.areEqual(
        ODFileImagesTest.PNG_BASE64,
        EncodingUtil.base64Encode(out.get('word/media/od2.png'))
      );
      String doc = xml(out, ODDocxPackage.DOCUMENT_PART);
      Assert.isTrue(doc.contains('<a:blip r:embed="rIdOd2">'), doc);
      Assert.isTrue(doc.contains('<a:blip r:embed="rIdOd3">'), doc);
    }
  }

  @IsTest
  static void addsOnePartPerFileAndNewContentTypes() {
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion first = ODFileImagesTest.png('first');
      ContentVersion gif = new ContentVersion(
        Title = 'third',
        PathOnClient = 'third.gif',
        VersionData = EncodingUtil.base64Decode(
          'R0lGODlhAQABAAAAACwAAAAAAQABAAACAkQBADs='
        )
      );
      insert gif;
      Account a = account(null);
      String body =
        picture(1, '{{image &quot;' + first.Id + '&quot;}}', false) +
        picture(2, '{{image &quot;' + gif.Id + '&quot;}}', false);

      ODDocxMerge.Result r = ODDocxMerge.fill(
        docx(body, null),
        'Account',
        a.Id
      );

      Assert.areEqual(0, r.warnings.size(), String.valueOf(r.warnings));
      Map<String, Blob> out = parts(r.docx);
      Assert.isTrue(out.containsKey('word/media/od1.png'), out.keySet() + '');
      Assert.isTrue(out.containsKey('word/media/od2.gif'), out.keySet() + '');
      String rels = xml(out, ODDocxImages.RELS_PART);
      Assert.isTrue(rels.contains('Target="media/od1.png"'), rels);
      Assert.isTrue(rels.contains('Target="media/od2.gif"'), rels);
      String types = xml(out, '[Content_Types].xml');
      Assert.areEqual(
        1,
        types.countMatches(
          '<Default Extension="png" ContentType="image/png"/>'
        ),
        types
      );
      Assert.areEqual(
        1,
        types.countMatches(
          '<Default Extension="gif" ContentType="image/gif"/>'
        ),
        types
      );
    }
  }

  @IsTest
  static void pictureInAFalseIfLoadsNothing() {
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion logo = ODFileImagesTest.png('logo');
      Account a = account(logo.Id);
      String body =
        para('{{#if Phone}}') +
        picture(1, '{{image Description}}', false) +
        para('{{/if}}') +
        para('{{Name}}');

      ODDocxMerge.Result r = ODDocxMerge.fill(
        docx(body, null),
        'Account',
        a.Id
      );

      Assert.areEqual(0, r.warnings.size(), String.valueOf(r.warnings));
      Map<String, Blob> out = parts(r.docx);
      String doc = xml(out, ODDocxPackage.DOCUMENT_PART);
      Assert.isFalse(doc.contains('<w:drawing>'), doc);
      Assert.isTrue(doc.contains('Acme'), doc);
      Assert.isFalse(out.containsKey('word/media/od1.png'));
      Assert.isFalse(
        xml(out, ODDocxImages.RELS_PART).contains('rIdOd'),
        'no relationship added'
      );
    }
  }

  @IsTest
  static void linkedPictureIsKept() {
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion logo = ODFileImagesTest.png('logo');
      Account a = account(logo.Id);
      String body = picture(1, '{{image Description}}', false)
        .replace('r:embed="rId4"', 'r:link="rId9"');

      ODDocxMerge.Result r = ODDocxMerge.fill(
        docx(body, null),
        'Account',
        a.Id
      );

      Assert.areEqual(
        new List<String>{
          'The picture with alt text {{image Description}} is not a picture stored in the file, so it can\'t be replaced, so the template\'s picture was kept.'
        },
        r.warnings
      );
      Map<String, Blob> out = parts(r.docx);
      String doc = xml(out, ODDocxPackage.DOCUMENT_PART);
      Assert.isTrue(doc.contains('<a:blip r:link="rId9">'), doc);
      Assert.areEqual(
        2,
        doc.countMatches('descr="&#123;&#123;image Description}}"'),
        doc
      );
      Assert.isFalse(out.containsKey('word/media/od1.png'));
    }
  }

  @IsTest
  static void readsTheFirstArgumentOfTheTag() {
    Assert.isTrue(ODDocxImages.isImageTag('{{image Logo__c}}'));
    Assert.isTrue(ODDocxImages.isImageTag(' {{image &quot;068x&quot;}} '));
    Assert.isFalse(ODDocxImages.isImageTag('{{images}}'));
    Assert.isFalse(ODDocxImages.isImageTag('{{image}}'));
    Assert.isFalse(ODDocxImages.isImageTag('Logo {{image Logo__c}}'));
    Assert.isFalse(ODDocxImages.isImageTag('{{image A}}{{image B}}'));

    Assert.areEqual(
      'Logo__c',
      ODDocxImages.firstArgument('{{image Logo__c "Alt"}}')
    );
    Assert.areEqual(
      '"068000000000001"',
      ODDocxImages.firstArgument('{{image "068000000000001"}}')
    );
    Assert.areEqual(
      '(default Logo__c "a) b")',
      ODDocxImages.firstArgument('{{image (default Logo__c "a) b") "Alt"}}')
    );
    Assert.isNull(ODDocxImages.firstArgument('{{image  }}'));
    Assert.isNull(ODDocxImages.firstArgument('{{image (open}}'));
  }

  @IsTest
  static void acceptsIdsAndFilesUrls() {
    String version = '068000000000001AAA';
    String document = '069000000000001';
    Assert.areEqual(
      '/sfc/servlet.shepherd/version/download/' + version,
      ODDocxImages.fileUrl(' ' + version + ' ')
    );
    Assert.areEqual(
      '/sfc/servlet.shepherd/document/download/' + document,
      ODDocxImages.fileUrl(document)
    );
    Assert.areEqual(
      '/sfc/servlet.shepherd/version/download/' + version,
      ODDocxImages.fileUrl(
        'https://x.my.salesforce.com/sfc/servlet.shepherd/version/download/' +
          version +
          '?operationContext=S1'
      )
    );
    Assert.isNull(ODDocxImages.fileUrl('001000000000001AAA'));
    Assert.isNull(ODDocxImages.fileUrl('https://example.com/a.png'));
    Assert.isNull(ODDocxImages.fileUrl(' '));
  }
}
