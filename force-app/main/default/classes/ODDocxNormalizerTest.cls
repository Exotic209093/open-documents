@IsTest
private class ODDocxNormalizerTest {
  private static final String BOLD = '<w:rPr><w:b/></w:rPr>';
  private static final String ITALIC = '<w:rPr><w:i/></w:rPr>';

  private static String run(String props, String text) {
    return '<w:r>' + props + '<w:t>' + text + '</w:t></w:r>';
  }

  private static String preserved(String props, String text) {
    return '<w:r>' +
      props +
      '<w:t xml:space="preserve">' +
      text +
      '</w:t></w:r>';
  }

  private static String para(String runs) {
    return '<w:p w14:paraId="1A2B3C4D"><w:pPr><w:jc w:val="left"/></w:pPr>' +
      runs +
      '</w:p>';
  }

  private static String body(String paragraphs) {
    return '<w:document><w:body>' + paragraphs + '</w:body></w:document>';
  }

  @IsTest
  static void tagInOneRunIsUnchanged() {
    System.runAs(ODTestFactory.adminUser()) {
      String xml = body(
        para(run('', 'Dear {{Account.Name}},') + run(BOLD, ' welcome'))
      );
      Assert.areEqual(xml, ODDocxNormalizer.joinTags(xml));
    }
  }

  @IsTest
  static void tagAcrossTwoRunsMovesIntoTheFirst() {
    System.runAs(ODTestFactory.adminUser()) {
      String xml = body(
        para(run('', 'Dear {{Account.Na') + run(BOLD, 'me}}, hello'))
      );
      String expected = body(
        para(
          preserved('', 'Dear {{Account.Name}}') + preserved(BOLD, ', hello')
        )
      );
      Assert.areEqual(expected, ODDocxNormalizer.joinTags(xml));
    }
  }

  @IsTest
  static void tagAcrossThreeRunsWithDifferentFormatting() {
    System.runAs(ODTestFactory.adminUser()) {
      String xml = body(
        para(
          run(ITALIC, '{{Acc') +
            run(BOLD, 'ount.Na') +
            run('', 'me}}') +
            run(ITALIC, ' Ltd')
        )
      );
      String expected = body(
        para(
          preserved(ITALIC, '{{Account.Name}}') +
            preserved(BOLD, '') +
            preserved('', '') +
            run(ITALIC, ' Ltd')
        )
      );
      Assert.areEqual(expected, ODDocxNormalizer.joinTags(xml));
    }
  }

  @IsTest
  static void tripleBraceTagIsJoined() {
    System.runAs(ODTestFactory.adminUser()) {
      String xml = body(para(run('', '{{{Not') + run(BOLD, 'es}}}')));
      String expected = body(
        para(preserved('', '{{{Notes}}}') + preserved(BOLD, ''))
      );
      Assert.areEqual(expected, ODDocxNormalizer.joinTags(xml));
    }
  }

  @IsTest
  static void twoTagsSharingARun() {
    System.runAs(ODTestFactory.adminUser()) {
      // The middle run holds the end of the first tag and the start of the second.
      String xml = body(
        para(
          run('', '{{First') +
            run(BOLD, 'Name}} {{Last') +
            run(ITALIC, 'Name}}!')
        )
      );
      String expected = body(
        para(
          preserved('', '{{FirstName}}') +
            preserved(BOLD, ' {{LastName}}') +
            preserved(ITALIC, '!')
        )
      );
      Assert.areEqual(expected, ODDocxNormalizer.joinTags(xml));

      // A whole tag and the start of a split one in the same run.
      xml = body(para(run('', '{{A}} and {{B') + run(BOLD, '}} end')));
      expected = body(
        para(preserved('', '{{A}} and {{B}}') + preserved(BOLD, ' end'))
      );
      Assert.areEqual(expected, ODDocxNormalizer.joinTags(xml));
    }
  }

  @IsTest
  static void curlyQuotesInAHelperArgumentBecomeStraight() {
    System.runAs(ODTestFactory.adminUser()) {
      String xml = body(
        para(run('', 'Closed ‘{{date CloseDate “d MMMM yyyy”}}’'))
      );
      String expected = body(
        para(preserved('', 'Closed ‘{{date CloseDate "d MMMM yyyy"}}’'))
      );
      Assert.areEqual(expected, ODDocxNormalizer.joinTags(xml));

      xml = body(para(run('', '{{default Name ‘A') + run(BOLD, '’}}')));
      expected = body(
        para(preserved('', '{{default Name \'A\'}}') + preserved(BOLD, ''))
      );
      Assert.areEqual(expected, ODDocxNormalizer.joinTags(xml));
    }
  }

  @IsTest
  static void escapesInsideATagAreDecodedAndOutsideKept() {
    System.runAs(ODTestFactory.adminUser()) {
      String xml = body(
        para(
          run(
            '',
            'R&amp;D {{default Name &quot;A &amp; B &lt;C&gt;&quot;}} &amp;'
          )
        )
      );
      String expected = body(
        para(preserved('', 'R&amp;D {{default Name "A & B <C>"}} &amp;'))
      );
      Assert.areEqual(expected, ODDocxNormalizer.joinTags(xml));

      // &amp;lt; is an escaped "&lt;", not "<".
      xml = body(para(run('', '{{default Name "&amp;lt;"}}')));
      expected = body(para(preserved('', '{{default Name "&lt;"}}')));
      Assert.areEqual(expected, ODDocxNormalizer.joinTags(xml));
    }
  }

  @IsTest
  static void paragraphWithoutTagsIsByteIdentical() {
    System.runAs(ODTestFactory.adminUser()) {
      String plain = para(
        run(BOLD, 'Totals') + run('', ' {not a tag} and “quoted”')
      );
      String tagged = para(run('', '{{Na') + run(BOLD, 'me}}'));
      String xml = body(plain + tagged + plain);
      String result = ODDocxNormalizer.joinTags(xml);
      Assert.isTrue(result.startsWith('<w:document><w:body>' + plain));
      Assert.isTrue(result.endsWith(plain + '</w:body></w:document>'));
      Assert.areEqual(
        xml.length() -
          2 * '<w:t>'.length() +
          2 * '<w:t xml:space="preserve">'.length(),
        result.length()
      );

      String noBraces = body(plain);
      Assert.areEqual(noBraces, ODDocxNormalizer.joinTags(noBraces));
      Assert.isNull(ODDocxNormalizer.joinTags(null));
      Assert.areEqual('', ODDocxNormalizer.joinTags(''));
    }
  }

  @IsTest
  static void removesTheLineBreakAfterTheDeclaration() {
    System.runAs(ODTestFactory.adminUser()) {
      String decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
      String doc = body(para(run('', 'No tags')));
      Assert.areEqual(
        decl + doc,
        ODDocxNormalizer.joinTags(decl + '\r\n' + doc)
      );
      Assert.areEqual(decl + doc, ODDocxNormalizer.joinTags(decl + '\n' + doc));
      Assert.areEqual(decl + doc, ODDocxNormalizer.joinTags(decl + doc));
      Assert.isFalse(
        ODDocxNormalizer.joinTags(decl + '\r\n' + body(para(run('', '{{A}}'))))
          .contains('\n')
      );
    }
  }

  @IsTest
  static void paragraphThatContainsAParagraphIsLeftUntouched() {
    System.runAs(ODTestFactory.adminUser()) {
      String textBox =
        '<w:p><w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent>' +
        para(run('', '{{Acc') + run(BOLD, 'ount.Name}}')) +
        '<w:p>' +
        run('', '{{Ow') +
        run(BOLD, 'ner}}') +
        '</w:p>' +
        '</w:txbxContent></w:drawing></mc:Choice></mc:AlternateContent></w:r>' +
        run('', ' after {{Clo') +
        run(BOLD, 'seDate}}') +
        '</w:p>';
      String after = para(run('', '{{Na') + run(BOLD, 'me}}'));
      String xml = body(textBox + after);
      String expected = body(
        textBox + para(preserved('', '{{Name}}') + preserved(BOLD, ''))
      );
      Assert.areEqual(expected, ODDocxNormalizer.joinTags(xml));
    }
  }

  @IsTest
  static void largePartWithManySplitTags() {
    System.runAs(ODTestFactory.adminUser()) {
      String filler = para(
        run(
          '',
          'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor ' +
          'incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud.'
        ) + run(BOLD, ' Exercitation ullamco laboris.')
      );
      String split = para(
        run('', 'Account: {{Acc') +
          run(BOLD, 'ount.Na') +
          run(ITALIC, 'me}} on {{date CloseDate “d MMMM yyyy”}}')
      );
      List<String> parts = new List<String>{
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<w:document><w:body>'
      };
      Integer total = 0;
      for (Integer i = 0; i < 150; i++) {
        parts.add(split);
        parts.add(filler);
        parts.add(filler);
        parts.add(filler);
        total += split.length() + 3 * filler.length();
      }
      while (total < 200000) {
        parts.add(filler);
        total += filler.length();
      }
      parts.add('</w:body></w:document>');
      String xml = String.join(parts, '');
      Assert.isTrue(xml.length() >= 200000, 'part size ' + xml.length());

      String result = ODDocxNormalizer.joinTags(xml);

      Assert.areEqual(150, result.countMatches('{{Account.Name}}'));
      Assert.areEqual(
        150,
        result.countMatches('{{date CloseDate "d MMMM yyyy"}}')
      );
      Assert.areEqual(0, result.countMatches('{{Acc</w:t>'));
      Assert.isFalse(result.contains('\n'));
      Assert.areEqual(
        xml.countMatches('<w:p '),
        result.countMatches('<w:p '),
        'paragraph count'
      );
    }
  }

  // ------------------------------------------------------------------ hoistBlocks

  private static final String DOC_OPEN =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"' +
    ' xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:body>';
  private static final String EMPTY_PARA = '<w:p w14:paraId="1A2B3C4D"><w:pPr><w:jc w:val="left"/></w:pPr></w:p>';

  private static String doc(String content) {
    return DOC_OPEN + content + '</w:body></w:document>';
  }

  private static String p(String text) {
    return para(run('', text));
  }

  private static String cell(String content) {
    return '<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr>' +
      content +
      '</w:tc>';
  }

  private static String row(String cells) {
    return '<w:tr w:rsidR="00A1B2C3">' + cells + '</w:tr>';
  }

  private static String table(String rows) {
    return '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/></w:tblPr>' +
      rows +
      '</w:tbl>';
  }

  private static Map<String, Object> lines() {
    List<Object> rows = new List<Object>();
    for (String n : new List<String>{ 'A', 'B', 'C' }) {
      rows.add(new Map<String, Object>{ 'name' => n, 'amount' => n + '0' });
    }
    return new Map<String, Object>{
      'lines' => rows,
      'show' => false,
      'isvip' => true
    };
  }

  // Compiles the normalised part, fills it and checks that the result is well-formed XML.
  private static String fill(String normalised, Map<String, Object> data) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(normalised);
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    String merged = ODMergeEngine.render(t, data).html;
    new Dom.Document().load(merged); // throws when a block left the XML mis-nested
    return merged;
  }

  @IsTest
  static void conditionalOverTwoParagraphsWithElse() {
    System.runAs(ODTestFactory.adminUser()) {
      String xml = doc(
        para(run('', '{{#if Is') + run(BOLD, 'Vip}}')) +
          p('Gold customer') +
          p('Priority support') +
          p(' {{else}} ') +
          p('Standard customer') +
          p('{{/if}}')
      );
      String expected = doc(
        '{{#if IsVip}}' +
          p('Gold customer') +
          p('Priority support') +
          '{{else}}' +
          p('Standard customer') +
          '{{/if}}'
      );
      String result = ODDocxNormalizer.normalise(xml);
      Assert.areEqual(expected, result);

      String vip = fill(result, lines());
      Assert.areEqual(2, vip.countMatches('<w:p '), vip);
      Assert.isFalse(vip.contains('Standard'));
      Map<String, Object> data = lines();
      data.put('isvip', false);
      String standard = fill(result, data);
      Assert.areEqual(1, standard.countMatches('<w:p '), standard);
      Assert.isTrue(standard.contains('Standard customer'));
    }
  }

  @IsTest
  static void paragraphLoop() {
    System.runAs(ODTestFactory.adminUser()) {
      String xml = doc(
        p('Lines:') +
          p('{{#each Lines}}') +
          p('{{Name}}: {{Amount}}') +
          p('{{/each}}') +
          p('End')
      );
      String expected = doc(
        p('Lines:') +
          '{{#each Lines}}' +
          p('{{Name}}: {{Amount}}') +
          '{{/each}}' +
          p('End')
      );
      String result = ODDocxNormalizer.normalise(xml);
      Assert.areEqual(expected, result);

      String merged = fill(result, lines());
      Assert.areEqual(5, merged.countMatches('<w:p '), merged);
      Assert.isTrue(merged.contains('B: B0'), merged);
    }
  }

  @IsTest
  static void rowLoopWithTagsInFirstAndLastCell() {
    System.runAs(ODTestFactory.adminUser()) {
      String header = row(cell(p('Product')) + cell(p('Amount')));
      String xml = doc(
        table(
          header +
          row(
            cell(p('{{#each Lines}}{{Name}}')) + cell(p('{{Amount}}{{/each}}'))
          )
        ) + p('')
      );
      String expected = doc(
        table(
          header +
            '{{#each Lines}}' +
            row(cell(p('{{Name}}')) + cell(p('{{Amount}}'))) +
            '{{/each}}'
        ) + p('')
      );
      String result = ODDocxNormalizer.normalise(xml);
      Assert.areEqual(expected, result);

      String merged = fill(result, lines());
      Assert.areEqual(4, merged.countMatches('<w:tr '), merged);
      Assert.areEqual(1, merged.countMatches('<w:tblStyle '), 'table style');
      Assert.isTrue(merged.contains('<w:t>C</w:t>'), merged);
    }
  }

  @IsTest
  static void rowLoopWrittenInOneCell() {
    System.runAs(ODTestFactory.adminUser()) {
      String xml = doc(
        table(row(cell(p('{{#each Lines}}{{Name}} ({{Amount}}){{/each}}'))))
      );
      String expected = doc(
        table(
          '{{#each Lines}}' +
            row(cell(p('{{Name}} ({{Amount}})'))) +
            '{{/each}}'
        )
      );
      String result = ODDocxNormalizer.normalise(xml);
      Assert.areEqual(expected, result);
      Assert.areEqual(3, fill(result, lines()).countMatches('<w:tr '));

      // A list after other text in the row stays a list inside its cell.
      String inline = doc(
        table(
          row(
            cell(p('Contacts')) + cell(p('{{#each Lines}}{{Name}}, {{/each}}'))
          )
        )
      );
      Assert.areEqual(inline, ODDocxNormalizer.normalise(inline));
      Assert.areEqual(1, fill(inline, lines()).countMatches('<w:tr '));

      // Two blocks that each close inside the row do not make a row block.
      String twoBlocks = doc(
        table(
          row(
            cell(p('{{#if Show}}a{{/if}}')) + cell(p('{{#if IsVip}}b{{/if}}'))
          )
        )
      );
      Assert.areEqual(twoBlocks, ODDocxNormalizer.normalise(twoBlocks));
      fill(twoBlocks, lines());
    }
  }

  @IsTest
  static void blockTagAloneInACell() {
    System.runAs(ODTestFactory.adminUser()) {
      // Each tag is its cell's only paragraph, so the paragraphs stay and the tags leave the row.
      String xml = doc(
        table(
          row(
            cell(p('{{#each Lines}}')) +
              cell(p('{{Name}}')) +
              cell(p('{{/each}}'))
          )
        )
      );
      String expected = doc(
        table(
          '{{#each Lines}}' +
            row(cell(p('')) + cell(p('{{Name}}')) + cell(p(''))) +
            '{{/each}}'
        )
      );
      String result = ODDocxNormalizer.normalise(xml);
      Assert.areEqual(expected, result);
      Assert.areEqual(3, fill(result, lines()).countMatches('<w:tr '));

      String sole = doc(table(row(cell(p('{{/if}}')))));
      Assert.areEqual(sole, ODDocxNormalizer.hoistBlocks(sole));

      // The last of several paragraphs in a cell leaves an empty paragraph after its tag.
      xml = doc(
        table(
          row(
            cell(p('Name')) + cell(p('{{#if Show}}') + p('Note') + p('{{/if}}'))
          )
        )
      );
      expected = doc(
        table(
          row(
            cell(p('Name')) +
            cell('{{#if Show}}' + p('Note') + '{{/if}}' + EMPTY_PARA)
          )
        )
      );
      result = ODDocxNormalizer.normalise(xml);
      Assert.areEqual(expected, result);
      String merged = fill(result, lines());
      Assert.areEqual(2, merged.countMatches('</w:p></w:tc>'), merged);
      Assert.isFalse(merged.contains('Note'));
    }
  }

  @IsTest
  static void nestedTableRepeatsTheInnerRow() {
    System.runAs(ODTestFactory.adminUser()) {
      String innerRow = row(
        cell(p('{{#each Lines}}{{Name}}')) + cell(p('{{Amount}}{{/each}}'))
      );
      String xml = doc(table(row(cell(table(innerRow) + p('')))));
      String expected = doc(
        table(
          row(
            cell(
              table(
                '{{#each Lines}}' +
                  row(cell(p('{{Name}}')) + cell(p('{{Amount}}'))) +
                  '{{/each}}'
              ) + p('')
            )
          )
        )
      );
      String result = ODDocxNormalizer.normalise(xml);
      Assert.areEqual(expected, result);

      String merged = fill(result, lines());
      Assert.areEqual(4, merged.countMatches('<w:tr '), merged);
      Assert.areEqual(2, merged.countMatches('<w:tbl>'), merged);
    }
  }

  @IsTest
  static void paragraphsThatHoldMoreThanTextAreKept() {
    System.runAs(ODTestFactory.adminUser()) {
      String empty = '<w:p w14:paraId="0F0F0F0F"/>';
      String sectionBreak =
        '<w:p><w:pPr><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:pPr>' +
        '<w:r><w:t>{{/if}}</w:t></w:r></w:p>';
      String picture = '<w:p><w:r><w:drawing><wp:inline/></w:drawing></w:r><w:r><w:t>{{#if Show}}</w:t></w:r></w:p>';
      String xml = doc(
        empty +
          p('{{#if Show}}') +
          empty +
          para(run('', '{{Na') + run(BOLD, 'me}}')) +
          picture +
          sectionBreak
      );
      String expected = doc(
        empty +
          '{{#if Show}}' +
          empty +
          para(preserved('', '{{Name}}') + preserved(BOLD, '')) +
          picture +
          sectionBreak
      );
      Assert.areEqual(expected, ODDocxNormalizer.normalise(xml));
    }
  }

  @IsTest
  static void partsWithoutBlockTagsAreUnchanged() {
    System.runAs(ODTestFactory.adminUser()) {
      String xml = doc(
        p('{{Name}}') +
          p('{{#if}} is not a block tag here: {{Name}}') +
          table(row(cell(p('{{Name}}')) + cell(p('{{{Notes}}}'))))
      );
      Assert.areEqual(xml, ODDocxNormalizer.hoistBlocks(xml));
      Assert.isNull(ODDocxNormalizer.hoistBlocks(null));
      Assert.areEqual('', ODDocxNormalizer.hoistBlocks(''));
      Assert.isNull(ODDocxNormalizer.normalise(null));
    }
  }
}
