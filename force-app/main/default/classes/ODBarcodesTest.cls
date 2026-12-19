/**
 * ODBarcodes. The expected QR matrices come from Project Nayuki's QR Code generator (Python
 * `qrcodegen` 1.8, MIT): `QrCode.encode_segments([QrSegment.make_bytes(value.encode('utf-8'))],
 * QrCode.Ecc.MEDIUM, 1, 10, mask, False)`, one Long per row (bit x is column x, 1 dark).
 */
@IsTest
private class ODBarcodesTest {
  @IsTest
  static void qrMatchesTheReferenceForEveryMask() {
    List<List<Long>> expected = new List<List<Long>>{
      // HELLO, version 1, mask 0
      new List<Long>{
        2084479L,
        1068353L,
        1524829L,
        1526877L,
        1529181L,
        1070657L,
        2086271L,
        6656L,
        592469L,
        542229L,
        2037344L,
        542389L,
        349926L,
        830720L,
        1894527L,
        113729L,
        1895773L,
        836189L,
        1381725L,
        607809L,
        1889663L
      },
      // HELLO, version 1, mask 1
      new List<Long>{
        2082175L,
        1066561L,
        1527645L,
        1525341L,
        1531485L,
        1072449L,
        2086271L,
        4096L,
        1343685L,
        191679L,
        1424586L,
        191519L,
        1047628L,
        395008L,
        1459071L,
        726593L,
        1459805L,
        419933L,
        2080605L,
        257089L,
        1474431L
      },
      // HELLO, version 1, mask 2
      new List<Long>{
        2082943L,
        1070145L,
        1524573L,
        1529181L,
        1528669L,
        1068865L,
        2086271L,
        768L,
        511101L,
        425654L,
        971132L,
        425494L,
        1348090L,
        169216L,
        863871L,
        1017153L,
        863069L,
        195421L,
        316253L,
        491073L,
        856959L
      },
      // HELLO, version 1, mask 3
      new List<Long>{
        2083199L,
        1068865L,
        1528925L,
        1529181L,
        1525853L,
        1071169L,
        2086271L,
        6400L,
        1727213L,
        425654L,
        1575505L,
        772237L,
        1348090L,
        1330944L,
        39295L,
        1017153L,
        1831005L,
        1002845L,
        316253L,
        1156161L,
        42367L
      },
      // HELLO, version 1, mask 4
      new List<Long>{
        2083711L,
        1070657L,
        1531485L,
        1526109L,
        1528157L,
        1068353L,
        2086271L,
        7936L,
        1306577L,
        2006328L,
        642381L,
        90663L,
        815732L,
        1734400L,
        668543L,
        563265L,
        1427805L,
        1710173L,
        249437L,
        25153L,
        1438079L
      },
      // HELLO, version 1, mask 5
      new List<Long>{
        2081919L,
        1070913L,
        1524573L,
        1528669L,
        1528413L,
        1068097L,
        2086271L,
        256L,
        945473L,
        1554858L,
        971132L,
        457758L,
        1047628L,
        136960L,
        863871L,
        1983041L,
        862813L,
        161885L,
        2080349L,
        523329L,
        856959L
      },
      // HELLO, version 1, mask 6
      new List<Long>{
        2082175L,
        1070913L,
        1525597L,
        1528413L,
        1530717L,
        1065025L,
        2086271L,
        0L,
        1911289L,
        1554858L,
        1874008L,
        389166L,
        1047628L,
        1734400L,
        265087L,
        1983297L,
        2057053L,
        95581L,
        2080349L,
        2071617L,
        276351L
      },
      // HELLO, version 1, mask 7
      new List<Long>{
        2084479L,
        1067073L,
        1526877L,
        1526877L,
        1527901L,
        1072961L,
        2086271L,
        7680L,
        41833L,
        542229L,
        1454834L,
        1707921L,
        349926L,
        362752L,
        958591L,
        113985L,
        1427549L,
        2001757L,
        1381469L,
        25153L,
        957823L
      }
    };
    for (Integer k = 0; k < 8; k++) {
      Assert.areEqual(expected[k], ODBarcodes.qr('HELLO', k), 'mask ' + k);
    }
    // The penalty rules pick mask 4 for HELLO, as the reference does.
    Assert.areEqual(expected[4], ODBarcodes.qr('HELLO'));
  }

  @IsTest
  static void qrWithVersionInformationMatchesTheReference() {
    // 120 bytes: version 7, the first with version information; the reference picks mask 2.
    String value =
      'https://example.com/records/' +
      'a1b2c3d4'.repeat(11) +
      'zzzz';
    List<Long> expected = new List<Long>{
      34988693321855L,
      17908132870721L,
      25612377528669L,
      25679153793885L,
      25691755671389L,
      17867820164929L,
      35001120150911L,
      77294220032L,
      8522557021821L,
      31990572930693L,
      9880966825727L,
      7917554558222L,
      18205459668032L,
      32093487924381L,
      853347883878L,
      15064489118992L,
      2228674867825L,
      23202925385988L,
      16407009425622L,
      16543434800922L,
      2132182596598L,
      34196279679765L,
      5901542238047L,
      25389046419729L,
      4341775066110L,
      22960147445043L,
      11708956532444L,
      4793115159297L,
      21183862161488L,
      22344088727703L,
      9434107612159L,
      7471958576557L,
      10473431515134L,
      30996676199737L,
      1750440624464L,
      14273684784798L,
      4357377639001L,
      25406260044544L,
      14689549066367L,
      16612313955137L,
      4365363680093L,
      32066009687389L,
      11639592120157L,
      7916976990273L,
      9744931465087L
    };
    Assert.areEqual(expected, ODBarcodes.qr(value));
  }

  @IsTest
  static void qrVersion10WithUtf8MatchesTheReference() {
    // 201 bytes as UTF-8 (the e with diaeresis is two): version 10, 16-bit count; mask 0.
    String value = 'Zo\u00EB ' + 'x'.repeat(196);
    List<Long> expected = new List<Long>{
      143226196278396031L,
      73392254537360705L,
      104929182212184669L,
      104851778760277085L,
      104910410878179677L,
      73286698869247041L,
      143364588137960831L,
      553566624007168L,
      40776342176385621L,
      101340374210598842L,
      126982744545897411L,
      42774813728183298L,
      17132443279035369L,
      29282780380297114L,
      126982744719976899L,
      5620116953494574L,
      17132443594746349L,
      101340374213202338L,
      126982744547846599L,
      45026612603188898L,
      14880644254363373L,
      103592174562318626L,
      108968347113549028L,
      42774811717198881L,
      8125242129998190L,
      101340374211889953L,
      134864045373957622L,
      41085963299910931L,
      15021381106119005L,
      103873649908099861L,
      135004782891675129L,
      44322925903240603L,
      11643680186011858L,
      63763465169005085L,
      60413913847369049L,
      44322925897014687L,
      83701274449301706L,
      99792262276009017L,
      132471507999132017L,
      44322925562452907L,
      11643680177407706L,
      90785062917853721L,
      123464308645304691L,
      62337324407079851L,
      18399080154290522L,
      106547662689227448L,
      130219707011174629L,
      39819325733227039L,
      17836131543277888L,
      104014387428815616L,
      132049294930333823L,
      41085963298312769L,
      17976869083963741L,
      69533703566103133L,
      98413035290998621L,
      38552687488675905L,
      117759746830082431L
    };
    Assert.areEqual(expected, ODBarcodes.qr(value));
  }

  @IsTest
  static void qrRefusesBlankAndTooLongValues() {
    Assert.isNull(ODBarcodes.qr(''));
    Assert.isNull(ODBarcodes.qr(null));
    Assert.isNull(ODBarcodes.qr('x'.repeat(ODBarcodes.QR_MAX_BYTES + 1)));
    Assert.areEqual(
      57,
      ODBarcodes.qr('x'.repeat(ODBarcodes.QR_MAX_BYTES)).size()
    );
    Assert.isNull(ODBarcodes.qrHtml(''));
  }

  @IsTest
  static void qrHtmlDrawsEveryModule() {
    String html = ODBarcodes.qrHtml('HELLO');
    List<Long> rows = ODBarcodes.qr('HELLO');
    Integer cols = rows.size() + 2 * ODBarcodes.QR_QUIET;
    Assert.isTrue(html.startsWith('<table class="od-qr-native"'), html);
    Assert.areEqual(cols, html.countMatches('<col '));
    Assert.areEqual(cols, html.countMatches('<tr '));
    Assert.isTrue(
      html.contains('width:' + (cols * ODBarcodes.QR_MODULE_PX) + 'px'),
      html
    );
    // Each row's cells span every column, and the dark modules are the matrix's.
    Integer dark = 0;
    for (Long r : rows) {
      for (Integer x = 0; x < rows.size(); x++) {
        if (((r >> x) & 1) == 1) {
          dark++;
        }
      }
    }
    Integer drawn = 0;
    Matcher m = Pattern.compile(
        '<td(?: colspan="(\\d+)")? style="[^"]*background-color:#000;'
      )
      .matcher(html);
    while (m.find()) {
      drawn += m.group(1) == null ? 1 : Integer.valueOf(m.group(1));
    }
    Assert.areEqual(dark, drawn);
  }

  @IsTest
  static void code128PicksCodeSetsAndCheckDigit() {
    // Code set B; check (104 + 48 + 2*42 + 3*42 + 4*17 + 5*18 + 6*19 + 7*35) mod 103 = 55.
    Assert.areEqual(
      new List<Integer>{ 104, 48, 42, 42, 17, 18, 19, 35, 55 },
      ODBarcodes.code128Values('PJJ123C')
    );
    // Only digits, an even count: code set C throughout.
    Assert.areEqual(
      new List<Integer>{ 105, 12, 34, 56, 78, 90, 85 },
      ODBarcodes.code128Values('1234567890')
    );
    // Letters, then 6 digits at the end: switch to C.
    Assert.areEqual(
      new List<Integer>{ 104, 33, 34, 99, 12, 34, 56, 26 },
      ODBarcodes.code128Values('AB123456')
    );
    // An odd run of digits at the start: C for the pairs, B for the last digit.
    Assert.areEqual(
      new List<Integer>{ 105, 12, 34, 100, 21, 54 },
      ODBarcodes.code128Values('12345')
    );
    // A run of 7 digits inside: the first in B, the next 6 in C, then back to B.
    Assert.areEqual(
      new List<Integer>{ 104, 33, 17, 99, 23, 45, 67, 100, 34, 99 },
      ODBarcodes.code128Values('A1234567B')
    );
  }

  @IsTest
  static void code128RefusesWhatItCantEncode() {
    Assert.isNull(ODBarcodes.code128Values(''));
    Assert.isNull(ODBarcodes.code128Values('tab\there'));
    Assert.isNull(ODBarcodes.code128Values('Zo\u00EB'));
    Assert.isNull(ODBarcodes.code128Html(null));
  }

  @IsTest
  static void code128HtmlHasTheBarsAndQuietZones() {
    List<Integer> widths = ODBarcodes.code128Widths('PJJ123C');
    // 9 symbols of 11 modules and the 13-module stop pattern; bars and spaces alternate.
    Integer modules = 0;
    for (Integer w : widths) {
      modules += w;
    }
    Assert.areEqual(9 * 11 + 13, modules);
    Assert.areEqual(9 * 6 + 7, widths.size());
    String html = ODBarcodes.code128Html('PJJ123C');
    Integer total =
      (modules + 2 * ODBarcodes.BARCODE_QUIET) * ODBarcodes.BARCODE_MODULE_PX;
    Assert.isTrue(html.contains('width:' + total + 'px;height:60px'), html);
    Assert.areEqual(widths.size() + 2, html.countMatches('<td '));
    Assert.areEqual(
      (widths.size() + 1) / 2,
      html.countMatches('background-color:#000;')
    );
  }
}
