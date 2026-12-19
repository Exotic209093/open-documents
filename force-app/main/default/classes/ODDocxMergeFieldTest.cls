/**
 * Word merge fields (MERGEFIELD) in Word templates: ODDocxNormalizer turns them into tags,
 * ODDocxLint reports each one as MERGEFIELD_CONVERTED and ODDocxMerge fills them.
 */
@IsTest
private class ODDocxMergeFieldTest {
  private static final String BOLD = '<w:rPr><w:b/></w:rPr>';
  private static final String ITALIC = '<w:rPr><w:i/></w:rPr>';

  private static String run(String props, String text) {
    return '<w:r>' + props + '<w:t>' + text + '</w:t></w:r>';
  }

  private static String tagRun(String props, String tag) {
    return '<w:r>' +
      props +
      '<w:t xml:space="preserve">' +
      tag +
      '</w:t></w:r>';
  }

  private static String simpleField(String instr, String result) {
    return '<w:fldSimple w:instr="' + instr + '">' + result + '</w:fldSimple>';
  }

  private static String fieldChar(String kind) {
    return '<w:r><w:fldChar w:fldCharType="' + kind + '"/></w:r>';
  }

  private static String instrRun(String text) {
    return '<w:r><w:instrText xml:space="preserve">' +
      text +
      '</w:instrText></w:r>';
  }

  /** A complex field: begin, the instruction runs, separate, the result runs, end. */
  private static String complexField(List<String> instr, String result) {
    List<String> out = new List<String>{ fieldChar('begin') };
    for (String piece : instr) {
      out.add(instrRun(piece));
    }
    out.add(fieldChar('separate'));
    out.add(result);
    out.add(fieldChar('end'));
    return String.join(out, '');
  }

  private static String para(String content) {
    return '<w:p>' + content + '</w:p>';
  }

  private static ODDocxNormalizer.Result normalise(String body) {
    return ODDocxNormalizer.normalise(
      'word/document.xml',
      ODDocxTestData.document(body)
    );
  }

  @IsTest
  static void simpleFieldWithSwitchesBecomesATagWithTheResultFormatting() {
    ODDocxNormalizer.Result r = normalise(
      para(
        run('', 'Dear ') +
          simpleField(
            ' MERGEFIELD  Name \\* MERGEFORMAT ',
            run(BOLD, '«Name»')
          ) +
          run('', ',')
      )
    );

    Assert.isTrue(
      r.xml.contains(
        para(run('', 'Dear ') + tagRun(BOLD, '{{Name}}') + run('', ','))
      ),
      r.xml
    );
    Assert.isFalse(r.xml.contains('fldSimple'), r.xml);
    Assert.areEqual(new List<String>{ '{{Name}}' }, r.mergeFields);
  }

  @IsTest
  static void complexFieldSplitOverRunsBecomesOneTag() {
    String bookmark = '<w:bookmarkStart w:id="1" w:name="here"/>';
    ODDocxNormalizer.Result r = normalise(
      para(
        run('', 'City: ') +
          fieldChar('begin') +
          instrRun(' MERGEFIELD Billing') +
          '<w:proofErr w:type="spellStart"/>' +
          instrRun('City \\b &quot;in &quot; \\f &quot;.&quot; ') +
          fieldChar('separate') +
          bookmark +
          run(ITALIC, '«BillingCity»') +
          fieldChar('end') +
          '<w:bookmarkEnd w:id="1"/>'
      )
    );

    Assert.isTrue(
      r.xml.contains(
        para(
          run('', 'City: ') +
            tagRun(ITALIC, '{{BillingCity}}') +
            '<w:proofErr w:type="spellStart"/>' +
            bookmark +
            '<w:bookmarkEnd w:id="1"/>'
        )
      ),
      'markers between the runs stay: ' + r.xml
    );
    Assert.isFalse(r.xml.contains('fldChar'), r.xml);
    Assert.isFalse(r.xml.contains('instrText'), r.xml);
    Assert.areEqual(new List<String>{ '{{BillingCity}}' }, r.mergeFields);
  }

  @IsTest
  static void quotedLowerCaseAndDottedNamesAreReadButOtherNamesStay() {
    String spaced = simpleField(
      ' MERGEFIELD &quot;First Name&quot; ',
      run('', '«First Name»')
    );
    ODDocxNormalizer.Result r = normalise(
      para(
          simpleField(
            ' MERGEFIELD &quot;Owner.Name&quot; ',
            run('', '«Owner.Name»')
          )
        ) +
        para(complexField(new List<String>{ 'mergefield Phone' }, '')) +
        para(spaced)
    );

    Assert.isTrue(r.xml.contains(para(tagRun('', '{{Owner.Name}}'))), r.xml);
    Assert.isTrue(
      r.xml.contains(para(tagRun('', '{{Phone}}'))),
      'a field with no result run gets a plain run: ' + r.xml
    );
    Assert.isTrue(
      r.xml.contains(para(spaced)),
      'a name that is not a field path stays a merge field: ' + r.xml
    );
    Assert.areEqual(
      new List<String>{ '{{Owner.Name}}', '{{Phone}}' },
      r.mergeFields
    );
  }

  @IsTest
  static void otherFieldsAndNestedMergeFieldsAreLeftAsTheyAre() {
    String page = para(
      run('', 'Page ') +
        complexField(
          new List<String>{ ' PAGE \\* MERGEFORMAT ' },
          run('', '1')
        ) +
        run('', ' of ') +
        simpleField(' NUMPAGES ', run('', '3'))
    );
    String nested = para(
      fieldChar('begin') +
        instrRun(' IF ') +
        complexField(new List<String>{ ' MERGEFIELD Phone ' }, run('', 'x')) +
        instrRun(' = "" "none" "some" ') +
        fieldChar('separate') +
        run('', 'some') +
        fieldChar('end')
    );
    String doc = ODDocxTestData.document(page + nested);

    ODDocxNormalizer.Result r = ODDocxNormalizer.normalise(
      'word/document.xml',
      doc
    );

    Assert.areEqual(doc.replace('\r\n', ''), r.xml, 'nothing is changed');
    Assert.isTrue(r.mergeFields.isEmpty(), String.valueOf(r.mergeFields));
  }

  @IsTest
  static void lintReportsEachConvertedFieldAsInfo() {
    Blob docx = ODDocxTestData.docx(
      para(
        run('', 'Dear ') + simpleField(' MERGEFIELD Name ', run(BOLD, '«Name»'))
      ) + para(complexField(new List<String>{ ' MERGEFIELD Phone ' }, ''))
    );

    List<ODDocxLint.Finding> found;
    System.runAs(ODTestFactory.adminUser()) {
      found = ODDocxLint.validateFile(docx, 'Account');
    }

    Assert.areEqual(2, found.size(), JSON.serialize(found));
    Assert.isFalse(ODDocxLint.hasErrors(found));
    ODDocxLint.Finding first = found[0];
    Assert.areEqual(ODDocxLint.SEVERITY_INFO, first.severity);
    Assert.areEqual(ODDocxLint.CODE_MERGEFIELD_CONVERTED, first.code);
    Assert.areEqual('{{Name}}', first.tag);
    Assert.areEqual('Dear', first.near);
    Assert.areEqual(ODDocxLint.PART_BODY, first.part);
    Assert.areEqual('{{Phone}}', found[1].tag);
  }

  /**
   * A paragraph with both forms: the simple fields are converted first, but the tags are listed,
   * and reported, in document order.
   */
  @IsTest
  static void bothFormsInOneParagraphAreListedInDocumentOrder() {
    String body = para(
      run('', 'To ') +
        complexField(
          new List<String>{ ' MERGEFIELD Title ' },
          run('', '«Title»')
        ) +
        run('', ' ') +
        simpleField(' MERGEFIELD Name ', run('', '«Name»')) +
        run('', ' at ') +
        complexField(
          new List<String>{ ' MERGEFIELD Phone ' },
          run('', '«Phone»')
        )
    );

    ODDocxNormalizer.Result r = normalise(body);
    Assert.areEqual(
      new List<String>{ '{{Title}}', '{{Name}}', '{{Phone}}' },
      r.mergeFields
    );

    List<ODDocxLint.Finding> found;
    System.runAs(ODTestFactory.adminUser()) {
      found = ODDocxLint.validateFile(ODDocxTestData.docx(body), 'Contact');
    }
    Assert.areEqual(3, found.size(), JSON.serialize(found));
    Assert.areEqual('{{Title}}', found[0].tag);
    Assert.areEqual('To', found[0].near);
    Assert.areEqual('{{Name}}', found[1].tag);
    Assert.areEqual('{{Phone}}', found[2].tag);
  }

  @IsTest
  static void convertedTemplateMerges() {
    String header =
      '<w:hdr xmlns:w="' +
      ODDocxTestData.W +
      '">' +
      para(
        complexField(
          new List<String>{ ' MERGEFIELD Phone \\* MERGEFORMAT ' },
          run(ITALIC, '«Phone»')
        )
      ) +
      '</w:hdr>';
    Blob docx = ODDocxTestData.docx(
      new Map<String, String>{
        ODDocxPackage.DOCUMENT_PART => ODDocxTestData.document(
          para(
            run('', 'Dear ') +
            simpleField(
              ' MERGEFIELD Name \\* MERGEFORMAT ',
              run(BOLD, '«Name»')
            )
          )
        ),
        'word/header1.xml' => header
      }
    );

    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Acme', Phone = '0123');
      insert a;
      ODDocxMerge.Result r = ODDocxMerge.fill(docx, 'Account', a.Id);

      Map<String, String> out = ODDocxTestData.parts(r.docx);
      String doc = out.get(ODDocxPackage.DOCUMENT_PART);
      Assert.areEqual('Dear Acme|', ODDocxTestData.text(doc));
      Assert.isTrue(
        doc.contains(tagRun(BOLD, 'Acme')),
        'the value keeps the field result formatting: ' + doc
      );
      Assert.areEqual(
        '0123|',
        ODDocxTestData.text(out.get('word/header1.xml'))
      );
    }
  }
}
