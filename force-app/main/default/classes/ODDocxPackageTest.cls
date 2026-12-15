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
