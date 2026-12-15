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
}
