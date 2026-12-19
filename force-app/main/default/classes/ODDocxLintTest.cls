@IsTest
private class ODDocxLintTest {
  private static final String W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  private static final String NS = ' xmlns:w="' + W + '"';
  private static final String DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
  private static final String BOLD = '<w:rPr><w:b/></w:rPr>';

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

  private static String row(String cells) {
    return '<w:tr>' + cells + '</w:tr>';
  }

  private static String table(String rows) {
    return '<w:tbl>' + rows + '</w:tbl>';
  }

  private static String document(String body) {
    return DECLARATION +
      '<w:document' +
      NS +
      '><w:body>' +
      body +
      '<w:sectPr/></w:body></w:document>';
  }

  private static String header(String body) {
    return DECLARATION + '<w:hdr' + NS + '>' + body + '</w:hdr>';
  }

  /** A package built in the test: parts by name, plus [Content_Types].xml and styles. */
  private static Blob docx(Map<String, String> partsByName) {
    Compression.ZipWriter writer = new Compression.ZipWriter();
    writer.addEntry(
      '[Content_Types].xml',
      Blob.valueOf('<Types><Default Extension="xml"/></Types>')
    );
    for (String name : partsByName.keySet()) {
      writer.addEntry(name, Blob.valueOf(partsByName.get(name)));
    }
    writer.addEntry('word/styles.xml', Blob.valueOf('<w:styles' + NS + '/>'));
    return writer.getArchive();
  }

  private static Blob body(String bodyXml) {
    return docx(
      new Map<String, String>{
        ODDocxPackage.DOCUMENT_PART => document(bodyXml)
      }
    );
  }

  private static List<ODDocxLint.Finding> lint(String bodyXml) {
    return ODDocxLint.validate(body(bodyXml), 'Account');
  }

  private static ODDocxLint.Finding only(List<ODDocxLint.Finding> found) {
    Assert.areEqual(1, found.size(), JSON.serialize(found));
    return found[0];
  }

  private static void assertFinding(
    ODDocxLint.Finding f,
    String severity,
    String code,
    String tag,
    String near,
    String part
  ) {
    String json = JSON.serialize(f);
    Assert.areEqual(severity, f.severity, json);
    Assert.areEqual(code, f.code, json);
    Assert.areEqual(tag, f.tag, json);
    Assert.areEqual(near, f.near, json);
    Assert.areEqual(part, f.part, json);
    Assert.isTrue(String.isNotBlank(f.message), json);
  }

  @IsTest
  static void validTemplateReturnsAnEmptyList() {
    System.runAs(ODTestFactory.adminUser()) {
      String bodyXml =
        '<w:p>' +
        run('', 'Name: {{Na') +
        run(BOLD, 'me}}') +
        '</w:p>' +
        para('Parent: {{Parent.Name}}') +
        para('{{#if Phone}}') +
        para('Phone: {{Phone}}') +
        para('{{else}}') +
        para('No phone') +
        para('{{/if}}') +
        table(
          row(
            cell('{{#each Contacts}}{{LastName}}') + cell('{{Title}}{{/each}}')
          )
        ) +
        para(
          '{{!-- a comment with {{#if}} in it --}}{{currency AnnualRevenue}}'
        );
      Blob file = docx(
        new Map<String, String>{
          ODDocxPackage.DOCUMENT_PART => document(bodyXml),
          'word/header1.xml' => header(para('Header {{Name}}')),
          'word/footer1.xml' => header(para('Page {{$Today}}'))
        }
      );
      List<ODDocxLint.Finding> found = ODDocxLint.validate(file, 'Account');
      Assert.areEqual(0, found.size(), JSON.serialize(found));
    }
  }

  @IsTest
  static void unknownFieldIsReportedAtEachTag() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ODDocxLint.Finding> found = lint(
        para('Customer: {{Nmae}}') +
          table(row(cell('{{#each Contacts}}{{LastNmae}}{{/each}}'))) +
          para('Again {{Nmae}}') +
          para('{{#each Widgets}}x{{/each}}')
      );
      Assert.areEqual(4, found.size(), JSON.serialize(found));
      assertFinding(
        found[0],
        'warning',
        ODDocxLint.CODE_UNKNOWN_FIELD,
        '{{Nmae}}',
        'Customer:',
        'Body'
      );
      Assert.areEqual(
        'Field "Nmae" doesn\'t exist on Account.',
        found[0].message
      );
      Assert.areEqual('{{LastNmae}}', found[1].tag);
      Assert.isTrue(found[1].message.contains('Contact'), found[1].message);
      Assert.areEqual('{{Nmae}}', found[2].tag);
      Assert.areEqual('{{#each Widgets}}', found[3].tag);
      Assert.areEqual(ODDocxLint.CODE_UNKNOWN_FIELD, found[3].code);
    }
  }

  @IsTest
  static void blankRootObjectSkipsFields() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        0,
        ODDocxLint.validate(body(para('{{Nmae}}')), '').size()
      );
    }
  }

  @IsTest
  static void blockNotClosed() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDocxLint.Finding f = only(
        lint(para('Intro') + para('{{#if Phone}}') + para('Call us'))
      );
      assertFinding(
        f,
        'error',
        ODDocxLint.CODE_BLOCK_NOT_CLOSED,
        '{{#if Phone}}',
        'Intro',
        'Body'
      );
      Assert.areEqual('Not closed. Add {{/if}}.', f.message);
    }
  }

  @IsTest
  static void blockClosedByTheWrongEndTag() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ODDocxLint.Finding> found = lint(
        para('{{#if Phone}}A {{#unless Fax}}B{{/if}}')
      );
      Assert.isFalse(found.isEmpty());
      for (ODDocxLint.Finding f : found) {
        Assert.areEqual(
          ODDocxLint.CODE_BLOCK_NOT_CLOSED,
          f.code,
          JSON.serialize(found)
        );
      }
    }
  }

  @IsTest
  static void blockNotOpenedInHeader() {
    System.runAs(ODTestFactory.adminUser()) {
      Blob file = docx(
        new Map<String, String>{
          ODDocxPackage.DOCUMENT_PART => document(para('Body')),
          'word/header1.xml' => header(para('Header text {{/each}}'))
        }
      );
      ODDocxLint.Finding f = only(ODDocxLint.validate(file, 'Account'));
      assertFinding(
        f,
        'error',
        ODDocxLint.CODE_BLOCK_NOT_OPENED,
        '{{/each}}',
        'Header text',
        'Header'
      );
      Assert.areEqual('No {{#each}} opens it.', f.message);
    }
  }

  @IsTest
  static void blockAcrossPartsIsReportedInEachPart() {
    System.runAs(ODTestFactory.adminUser()) {
      Blob file = docx(
        new Map<String, String>{
          ODDocxPackage.DOCUMENT_PART => document(para('{{/if}}')),
          'word/footer1.xml' => header(para('{{#if Phone}}'))
        }
      );
      List<ODDocxLint.Finding> found = ODDocxLint.validate(file, 'Account');
      Assert.areEqual(2, found.size(), JSON.serialize(found));
      Assert.areEqual(ODDocxLint.CODE_BLOCK_NOT_OPENED, found[0].code);
      Assert.areEqual('Body', found[0].part);
      Assert.areEqual(ODDocxLint.CODE_BLOCK_NOT_CLOSED, found[1].code);
      Assert.areEqual('Footer', found[1].part);
    }
  }

  @IsTest
  static void blockSpansCells() {
    System.runAs(ODTestFactory.adminUser()) {
      // Two rows: the loop opens in the first row and closes in the second.
      List<ODDocxLint.Finding> found = lint(
        para('Contacts') +
          table(
            row(cell('{{#each Contacts}}{{LastName}}')) +
            row(cell('{{Title}}{{/each}}'))
          ) +
          // Text before the opening tag: the row is not repeated, the block crosses its cells.
          table(row(cell('Phone {{#if Phone}}yes') + cell('{{else}}no{{/if}}')))
      );
      Assert.areEqual(2, found.size(), JSON.serialize(found));
      assertFinding(
        found[0],
        'error',
        ODDocxLint.CODE_BLOCK_SPANS_CELLS,
        '{{#each Contacts}}',
        'Contacts',
        'Body'
      );
      Assert.areEqual(ODDocxLint.CODE_BLOCK_SPANS_CELLS, found[1].code);
      Assert.areEqual('{{#if Phone}}', found[1].tag);
      Assert.isTrue(found[1].near.endsWith('{{/each}} Phone'), found[1].near);
    }
  }

  @IsTest
  static void blockOutsideATableThatEndsInACell() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDocxLint.Finding f = only(
        lint(para('{{#if Phone}}') + table(row(cell('A{{/if}}'))))
      );
      Assert.areEqual(ODDocxLint.CODE_BLOCK_SPANS_CELLS, f.code);
      Assert.areEqual('{{#if Phone}}', f.tag);
    }
  }

  @IsTest
  static void rawTag() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDocxLint.Finding f = only(lint(para('Name: {{{Name}}}')));
      assertFinding(
        f,
        'error',
        ODDocxLint.CODE_RAW_TAG,
        '{{{Name}}}',
        'Name:',
        'Body'
      );
    }
  }

  @IsTest
  static void htmlHelpers() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ODDocxLint.Finding> found = lint(
        para('Scan {{qr Website}}') +
          para('{{#if Description}}{{lines Description}}{{/if}}') +
          para('{{default (image Website) "none"}}') +
          '<w:p><w:r><w:drawing><wp:docPr id="1" name="Logo" descr="{{image Website}}"/></w:drawing></w:r></w:p>'
      );
      Assert.areEqual(3, found.size(), JSON.serialize(found));
      assertFinding(
        found[0],
        'error',
        ODDocxLint.CODE_HTML_HELPER,
        '{{qr Website}}',
        'Scan',
        'Body'
      );
      Assert.areEqual('{{lines Description}}', found[1].tag);
      Assert.areEqual('{{default (image Website) "none"}}', found[2].tag);
      Assert.isTrue(found[2].message.startsWith('image'), found[2].message);
    }
  }

  @IsTest
  static void chartIsAnHtmlHelper() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ODDocxLint.Finding> found = lint(
        para('{{chart Contacts "bar" "LastName" "MailingLatitude"}}')
      );
      Boolean reported = false;
      for (ODDocxLint.Finding f : found) {
        reported |=
          f.code == ODDocxLint.CODE_HTML_HELPER && f.tag.startsWith('{{chart ');
      }
      Assert.isTrue(reported, JSON.serialize(found));
    }
  }

  @IsTest
  static void unsupportedPlaces() {
    System.runAs(ODTestFactory.adminUser()) {
      String box =
        '<w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent>' +
        para('{{Name}}') +
        '</w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>';
      String deleted = '<w:p><w:del><w:r><w:delText>{{Phone}}</w:delText></w:r></w:del></w:p>';
      String notes =
        '<w:footnotes' +
        NS +
        '><w:footnote w:id="1">' +
        para('See {{Website}}') +
        '</w:footnote></w:footnotes>';
      Blob file = docx(
        new Map<String, String>{
          ODDocxPackage.DOCUMENT_PART => document(box + deleted),
          'word/footnotes.xml' => notes
        }
      );
      List<ODDocxLint.Finding> found = ODDocxLint.validate(file, 'Account');
      Assert.areEqual(3, found.size(), JSON.serialize(found));
      assertFinding(
        found[0],
        'warning',
        ODDocxLint.CODE_UNSUPPORTED_PLACE,
        '{{Name}}',
        null,
        'Body'
      );
      Assert.isTrue(found[0].message.contains('text box'), found[0].message);
      Assert.areEqual('{{Phone}}', found[1].tag);
      Assert.isTrue(found[1].message.contains('deletion'), found[1].message);
      assertFinding(
        found[2],
        'warning',
        ODDocxLint.CODE_UNSUPPORTED_PLACE,
        '{{Website}}',
        null,
        'Footnotes'
      );
    }
  }

  @IsTest
  static void otherCompilerErrorsAreSyntax() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ODDocxLint.Finding> found = lint(
        para('Total {{fmt Amount}}') + para('Open {{Name')
      );
      Assert.areEqual(2, found.size(), JSON.serialize(found));
      assertFinding(
        found[0],
        'error',
        ODDocxLint.CODE_SYNTAX,
        '{{fmt Amount}}',
        'Total',
        'Body'
      );
      Assert.isTrue(found[0].message.contains('fmt'), found[0].message);
      Assert.areEqual(ODDocxLint.CODE_SYNTAX, found[1].code);
      Assert.isTrue(found[1].tag.startsWith('{{Name'), found[1].tag);
    }
  }

  @IsTest
  static void nearIsTheTextJustBeforeTheTag() {
    System.runAs(ODTestFactory.adminUser()) {
      String earlier = 'This paragraph is long enough to push the start of the text out of range.';
      ODDocxLint.Finding f = only(
        lint(
          para(earlier) +
            '<w:p>' +
            run('', 'Terms &amp; ') +
            run(BOLD, 'conditions:') +
            '<w:r><w:tab/></w:r>' +
            run('', '{{Nmae}} after') +
            '</w:p>'
        )
      );
      Assert.isTrue(f.near.length() <= ODDocxLint.NEAR_LENGTH, f.near);
      Assert.isTrue(f.near.endsWith('range. Terms & conditions:'), f.near);
      Assert.isFalse(f.near.contains('This paragraph'), f.near);
    }
  }

  @IsTest
  static void longTagsAreShortened() {
    String tag = '{{#if (and Phone Fax Website Description Industry Type Rating Site)}}';
    String xml = '<w:t>' + tag + '</w:t>';
    String shortened = ODDocxLint.tagAt(xml, 5);
    Assert.areEqual(ODDocxLint.NEAR_LENGTH, shortened.length());
    Assert.isTrue(shortened.endsWith('…'));
    Assert.isNull(ODDocxLint.nearText(xml, 5));
    Assert.isNull(ODDocxLint.partLabel(null));
    Assert.areEqual('Footer', ODDocxLint.partLabel('word/footer2.xml'));
  }

  @IsTest
  static void notAWordFileThrows() {
    System.runAs(ODTestFactory.adminUser()) {
      try {
        ODDocxLint.validate(Blob.valueOf('not a zip'), 'Account');
        Assert.fail('expected ODException');
      } catch (ODException e) {
        Assert.areEqual(ODDocxPackage.ERR_NOT_ZIP, e.getMessage());
      }
    }
  }

  @IsTest
  static void tenFindingsFitInTwoThousandCharacters() {
    System.runAs(ODTestFactory.adminUser()) {
      String filler = 'Please review the following details carefully before signing.';
      String bodyXml =
        para(filler + ' {{Nmae}}') +
        para(filler + ' {{Websiet}}') +
        para(filler + ' {{Parent.Nmae}}') +
        para(filler + ' {{{Description}}}') +
        para(filler + ' {{qr Website}}') +
        para(filler + ' {{fmt Phone}}') +
        para(filler + ' {{/unless}}') +
        table(
          row(cell(filler + ' {{#each Contacts}}{{LastName}}')) +
          row(cell('{{/each}}'))
        ) +
        para(filler) +
        para('{{#if Phone}}') +
        '<w:p><w:r><w:pict><v:textbox><w:txbxContent>' +
        para('{{Industry}}') +
        '</w:txbxContent></v:textbox></w:pict></w:r></w:p>';
      List<ODDocxLint.Finding> found = lint(bodyXml);
      Assert.areEqual(10, found.size(), JSON.serialize(found));
      Set<String> codes = new Set<String>();
      for (ODDocxLint.Finding f : found) {
        codes.add(f.code);
      }
      Assert.areEqual(8, codes.size(), JSON.serialize(found));
      String json = JSON.serialize(found);
      Assert.isTrue(json.length() < 2000, json.length() + ': ' + json);
    }
  }
}
