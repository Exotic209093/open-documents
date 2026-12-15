@IsTest
private class ODDocxPackageTest {
  private static final String DOC_XML = '<w:document><w:body><w:p><w:r><w:t>{{Name}}</w:t></w:r></w:p></w:body></w:document>';
  private static final Blob PICTURE = EncodingUtil.convertFromHex(
    '89504E470D0A1A0A0000000D49484452FF00FE01'
  );

  /** A small .docx-shaped package built in the test: text parts, headers, footers and a binary part. */
  private static Map<String, Blob> sampleParts() {
    Map<String, Blob> parts = new Map<String, Blob>();
    parts.put(
      '[Content_Types].xml',
      Blob.valueOf('<Types><Default Extension="xml"/></Types>')
    );
    parts.put('_rels/.rels', Blob.valueOf('<Relationships/>'));
    parts.put(ODDocxPackage.DOCUMENT_PART, Blob.valueOf(DOC_XML));
    parts.put(
      'word/styles.xml',
      Blob.valueOf('<w:styles>' + 'é ü 中文 '.repeat(200) + '</w:styles>')
    );
    parts.put(
      'word/footer2.xml',
      Blob.valueOf('<w:ftr>{{Owner.Name}}</w:ftr>')
    );
    parts.put('word/header1.xml', Blob.valueOf('<w:hdr>{{Id}}</w:hdr>'));
    parts.put('word/footer1.xml', Blob.valueOf('<w:ftr/>'));
    parts.put('word/headerStyles.xml', Blob.valueOf('<x/>'));
    parts.put('word/_rels/header1.xml.rels', Blob.valueOf('<Relationships/>'));
    parts.put('word/media/image1.png', PICTURE);
    return parts;
  }

  private static Blob zip(Map<String, Blob> parts) {
    Compression.ZipWriter writer = new Compression.ZipWriter();
    for (String name : parts.keySet()) {
      writer.addEntry(name, parts.get(name));
    }
    return writer.getArchive();
  }

  private static Map<String, Blob> unzip(Blob archive) {
    Compression.ZipReader reader = new Compression.ZipReader(archive);
    Map<String, Blob> out = new Map<String, Blob>();
    for (Compression.ZipEntry e : reader.getEntries()) {
      out.put(e.getName(), reader.extract(e));
    }
    return out;
  }

  private static String hex(Blob b) {
    return EncodingUtil.convertToHex(b);
  }

  @IsTest
  static void listsDocumentHeadersAndFooters() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDocxPackage pkg = ODDocxPackage.open(zip(sampleParts()));
      Assert.areEqual(
        new List<String>{
          'word/document.xml',
          'word/footer1.xml',
          'word/footer2.xml',
          'word/header1.xml'
        },
        pkg.partNames()
      );
      Assert.areEqual(DOC_XML, pkg.readText(ODDocxPackage.DOCUMENT_PART));
      Assert.areEqual(
        '<w:hdr>{{Id}}</w:hdr>',
        pkg.readText('word/header1.xml')
      );
      Assert.isNull(pkg.readText('word/header9.xml'));
      Assert.isTrue(pkg.hasPart('word/styles.xml'));
      Assert.isFalse(pkg.hasPart('word/header9.xml'));
    }
  }

  @IsTest
  static void roundTripCopiesUnchangedPartsByteForByte() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Blob> original = sampleParts();
      ODDocxPackage pkg = ODDocxPackage.open(zip(original));
      String filled = '<w:document><w:body><w:p><w:r><w:t>Acme &amp; Söhne</w:t></w:r></w:p></w:body></w:document>';
      pkg.putText(ODDocxPackage.DOCUMENT_PART, filled);
      Assert.areEqual(filled, pkg.readText(ODDocxPackage.DOCUMENT_PART));

      Map<String, Blob> result = unzip(pkg.toBlob());

      Assert.areEqual(original.keySet(), result.keySet());
      Assert.areEqual(
        filled,
        result.get(ODDocxPackage.DOCUMENT_PART).toString()
      );
      for (String name : original.keySet()) {
        if (name != ODDocxPackage.DOCUMENT_PART) {
          Assert.areEqual(
            hex(original.get(name)),
            hex(result.get(name)),
            name + ' should be copied unchanged'
          );
        }
      }
    }
  }

  @IsTest
  static void addsAndReplacesBinaryParts() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDocxPackage pkg = ODDocxPackage.open(zip(sampleParts()));
      Blob newPicture = EncodingUtil.convertFromHex('FFD8FFE000104A464946');
      pkg.putBinary('word/media/od1.png', PICTURE);
      pkg.putBinary('word/media/od1.png', newPicture);
      pkg.putBinary('word/media/image1.png', newPicture);
      pkg.putText('word/footer1.xml', null);
      Assert.isTrue(pkg.hasPart('word/media/od1.png'));

      Map<String, Blob> result = unzip(pkg.toBlob());

      Assert.areEqual(sampleParts().size() + 1, result.size());
      Assert.areEqual(hex(newPicture), hex(result.get('word/media/od1.png')));
      Assert.areEqual(
        hex(newPicture),
        hex(result.get('word/media/image1.png'))
      );
      Assert.areEqual('', result.get('word/footer1.xml').toString());
      Assert.areEqual(
        DOC_XML,
        result.get(ODDocxPackage.DOCUMENT_PART).toString()
      );
    }
  }

  @IsTest
  static void refusesAPartWithoutAName() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDocxPackage pkg = ODDocxPackage.open(zip(sampleParts()));
      try {
        pkg.putBinary(' ', PICTURE);
        Assert.fail('A blank part name should be refused');
      } catch (ODException e) {
        Assert.areEqual('A part of a Word file needs a name.', e.getMessage());
      }
    }
  }

  @IsTest
  static void refusesBytesThatAreNotAZip() {
    System.runAs(ODTestFactory.adminUser()) {
      for (
        Blob notZip : new List<Blob>{
          Blob.valueOf('%PDF-1.7 this is not a Word file'),
          Blob.valueOf(''),
          null
        }
      ) {
        try {
          ODDocxPackage.open(notZip);
          Assert.fail('A non-zip file should be refused');
        } catch (ODException e) {
          Assert.areEqual(ODDocxPackage.ERR_NOT_ZIP, e.getMessage());
        }
      }
    }
  }

  private static List<String> codes(List<ODDocxPackage.Problem> problems) {
    List<String> out = new List<String>();
    for (ODDocxPackage.Problem p : problems) {
      out.add(p.severity + ':' + p.code + ':' + p.part);
    }
    return out;
  }

  private static List<ODDocxPackage.Problem> check(Map<String, Blob> parts) {
    return ODDocxPackage.open(zip(parts)).check();
  }

  @IsTest
  static void checkPassesANormalWordFile() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Blob> parts = sampleParts();
      parts.put(
        '[Content_Types].xml',
        Blob.valueOf(
          '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
        )
      );
      parts.put(
        'word/_rels/document.xml.rels',
        Blob.valueOf(
          '<Relationships>' +
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
            '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/" TargetMode="External"/>' +
            '</Relationships>'
        )
      );
      Assert.areEqual(new List<String>(), codes(check(parts)));
    }
  }

  @IsTest
  static void checkRefusesAVbaProject() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Blob> parts = sampleParts();
      parts.put('word/vbaProject.bin', PICTURE);
      Assert.areEqual(
        new List<String>{ 'error:MACROS:word/vbaProject.bin' },
        codes(check(parts))
      );
    }
  }

  @IsTest
  static void checkRefusesMacroEnabledContentTypes() {
    System.runAs(ODTestFactory.adminUser()) {
      for (
        String type : new List<String>{
          'application/vnd.ms-word.document.macroEnabled.main+xml',
          'application/vnd.ms-word.template.macroEnabledTemplate.main+xml'
        }
      ) {
        Map<String, Blob> parts = sampleParts();
        parts.put(
          '[Content_Types].xml',
          Blob.valueOf(
            '<Types><Override PartName="/word/document.xml" ContentType="' +
              type +
              '"/></Types>'
          )
        );
        List<ODDocxPackage.Problem> problems = check(parts);
        Assert.areEqual(
          new List<String>{ 'error:MACROS:[Content_Types].xml' },
          codes(problems),
          type
        );
        Assert.isTrue(problems[0].message.contains('macros'));
      }
    }
  }

  @IsTest
  static void checkRefusesMoreThanTheEntryLimit() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Blob> parts = sampleParts();
      Blob empty = Blob.valueOf('');
      for (Integer i = parts.size(); i <= ODDocxPackage.MAX_ENTRIES; i++) {
        parts.put('word/media/x' + i + '.bin', empty);
      }
      Assert.areEqual(ODDocxPackage.MAX_ENTRIES + 1, parts.size());
      List<ODDocxPackage.Problem> problems = check(parts);
      Assert.areEqual(
        new List<String>{ 'error:TOO_MANY_PARTS:null' },
        codes(problems)
      );
      Assert.isTrue(problems[0].message.contains('2001'));
    }
  }

  @IsTest
  static void checkAcceptsExactlyTheEntryLimit() {
    System.runAs(ODTestFactory.adminUser()) {
      // The real limit is tested above; lowered here so the boundary costs one small zip each side.
      Map<String, Blob> parts = sampleParts();
      ODDocxPackage.maxEntries = parts.size();
      Assert.areEqual(new List<String>(), codes(check(parts)));

      parts.put('word/media/extra.bin', Blob.valueOf(''));
      Assert.areEqual(
        new List<String>{ 'error:TOO_MANY_PARTS:null' },
        codes(check(parts))
      );
    }
  }

  @IsTest
  static void checkRefusesAMergeablePartOverThePartLimit() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDocxPackage.maxPartBytes = 1000;
      Map<String, Blob> parts = sampleParts();
      // Over the limit but not a mergeable part: only the total counts it.
      parts.put('word/media/image2.png', Blob.valueOf('x'.repeat(1500)));
      parts.put(
        'word/header2.xml',
        Blob.valueOf('<w:hdr>' + 'y'.repeat(1001) + '</w:hdr>')
      );
      Assert.areEqual(
        new List<String>{ 'error:PART_TOO_LARGE:word/header2.xml' },
        codes(check(parts))
      );
    }
  }

  @IsTest
  static void checkRefusesATotalOverTheTotalLimit() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Blob> parts = sampleParts();
      Integer sampleBytes = 0;
      for (Blob b : parts.values()) {
        sampleBytes += b.size();
      }
      ODDocxPackage.maxTotalBytes = sampleBytes + 100;
      Assert.areEqual(new List<String>(), codes(check(parts)));

      parts.put('word/media/image2.png', Blob.valueOf('x'.repeat(101)));
      List<ODDocxPackage.Problem> problems = check(parts);
      Assert.areEqual(
        new List<String>{ 'error:TOO_LARGE:null' },
        codes(problems)
      );
      Assert.isTrue(problems[0].message.contains('when unpacked'));
    }
  }

  @IsTest
  static void checkWarnsAboutExternalRelationshipsOtherThanHyperlinks() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Blob> parts = sampleParts();
      parts.put(
        'word/_rels/settings.xml.rels',
        Blob.valueOf(
          '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="file:///C:/Templates/Normal.dotm" TargetMode="External"/></Relationships>'
        )
      );
      parts.put(
        'word/_rels/document.xml.rels',
        Blob.valueOf(
          '<Relationships>' +
            '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="http://example.com/a.png" TargetMode="External"/>' +
            '<Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="http://example.com/b.png" TargetMode=\'External\'/>' +
            '<Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/" TargetMode="External"/>' +
            '<Relationship Id="rId8" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>' +
            '</Relationships>'
        )
      );
      List<ODDocxPackage.Problem> problems = check(parts);
      Set<String> found = new Set<String>(codes(problems));
      Assert.areEqual(
        new Set<String>{
          'warning:EXTERNAL_LINK:word/settings.xml',
          'warning:EXTERNAL_LINK:word/document.xml'
        },
        found
      );
      for (ODDocxPackage.Problem p : problems) {
        Assert.isTrue(
          p.message.contains(
            p.part == 'word/settings.xml' ? '(attachedTemplate)' : '(image)'
          ),
          p.message
        );
      }
    }
  }

  @IsTest
  static void checkRefusesAVbaProjectUnderAnotherNameOrCase() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Blob> parts = sampleParts();
      parts.put('VBAProject.BIN', PICTURE);
      Assert.areEqual(
        new List<String>{ 'error:MACROS:VBAProject.BIN' },
        codes(check(parts))
      );

      // Named by its relationship, so only the content type gives it away.
      parts = sampleParts();
      parts.put('word/macros1.bin', PICTURE);
      parts.put(
        '[Content_Types].xml',
        Blob.valueOf(
          '<Types><Override PartName="/word/macros1.bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>'
        )
      );
      Assert.areEqual(
        new List<String>{ 'error:MACROS:[Content_Types].xml' },
        codes(check(parts))
      );
    }
  }

  @IsTest
  static void checkRefusesPartsItMustReadButThatAreTooLarge() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDocxPackage.maxMetadataBytes = 1000;
      Map<String, Blob> parts = sampleParts();
      // Padding compresses to almost nothing; a skipped part would hide the macro and the link.
      parts.put(
        '[Content_Types].xml',
        Blob.valueOf(
          '<Types>' +
            ' '.repeat(1000) +
            '<Default Extension="bin" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>'
        )
      );
      parts.put(
        'word/_rels/settings.xml.rels',
        Blob.valueOf(
          '<Relationships>' +
            ' '.repeat(1000) +
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="http://example.com/a.dotm" TargetMode="External"/></Relationships>'
        )
      );
      List<ODDocxPackage.Problem> problems = check(parts);
      Assert.areEqual(
        new Set<String>{
          'error:PART_TOO_LARGE:[Content_Types].xml',
          'error:PART_TOO_LARGE:word/_rels/settings.xml.rels'
        },
        new Set<String>(codes(problems))
      );
      Assert.areEqual(2, problems.size());
      Assert.isTrue(problems[0].message.contains('too large to check'));
    }
  }

  @IsTest
  static void checkReadsRelationshipsInAnyValidXmlForm() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Blob> parts = sampleParts();
      parts.put(
        '_rels/.rels',
        Blob.valueOf(
          '<?xml version="1.0" encoding="UTF-8"?>' +
            '<r:Relationships xmlns:r="http://schemas.openxmlformats.org/package/2006/relationships">' +
            '<r:Relationship\n\tId="rId1" Target="a>b"\n Type = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate"\tTargetMode =\n\'External\'/>' +
            '<r:Relationship Id="rId2" Target="http://example.com/x" TargetMode="External"/>' +
            '</r:Relationships>'
        )
      );
      List<ODDocxPackage.Problem> problems = check(parts);
      Assert.areEqual(
        new List<String>{ 'warning:EXTERNAL_LINK:_rels/.rels' },
        codes(problems)
      );
      Assert.isTrue(
        problems[0].message.contains('(attachedTemplate, unknown)'),
        problems[0].message
      );
    }
  }

  @IsTest
  static void checkRefusesARelationshipsPartItCannotRead() {
    System.runAs(ODTestFactory.adminUser()) {
      for (
        String rels : new List<String>{
          '<Relationships><Relationship Id="rId1" TargetMode="External"></Relationships>',
          '<!DOCTYPE r [<!ENTITY e "External">]><Relationships><Relationship Id="rId1" TargetMode="&e;"/></Relationships>'
        }
      ) {
        Map<String, Blob> parts = sampleParts();
        parts.put('word/_rels/document.xml.rels', Blob.valueOf(rels));
        Assert.areEqual(
          new List<String>{
            'error:UNREADABLE_PART:word/_rels/document.xml.rels'
          },
          codes(check(parts)),
          rels
        );
      }
    }
  }

  @IsTest
  static void refusesAZipWithoutDocumentXml() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Blob> parts = sampleParts();
      parts.remove(ODDocxPackage.DOCUMENT_PART);
      try {
        ODDocxPackage.open(zip(parts));
        Assert.fail('A zip without word/document.xml should be refused');
      } catch (ODException e) {
        Assert.areEqual(ODDocxPackage.ERR_NO_DOCUMENT, e.getMessage());
      }
    }
  }
}
