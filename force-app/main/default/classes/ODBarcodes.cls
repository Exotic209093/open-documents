/**
 * QR codes and Code 128 barcodes as markup the native renderer (Blob.toPdf, CSS 2.1) can draw:
 * tables of black and white cells. The in-browser and hosted renderers draw `{{qr}}` and
 * `{{barcode}}` with the engine; ODNativeRenderer.prepareHtml uses this class instead.
 *
 * - QR: byte mode (UTF-8), error correction level M, versions 1 to 10 (up to 213 bytes), mask
 *   chosen by the ISO/IEC 18004 penalty rules. The algorithm follows Project Nayuki's QR Code
 *   generator (MIT), so the output matches its `encode_segments(..., ecl=MEDIUM, boostecl=False)`
 *   module for module.
 * - Code 128: code set B, with code set C for runs of digits; printable ASCII (32 to 126).
 *
 * Rows and columns of the QR matrix are Long bitmasks (bit x is column x), so trying the eight
 * masks costs a few thousand operations instead of one per module per rule.
 */
public with sharing class ODBarcodes {
  /** Pixels per QR module and per barcode module, and the barcode's height, as in the browser. */
  public static final Integer QR_MODULE_PX = 4;
  public static final Integer BARCODE_MODULE_PX = 2;
  public static final Integer BARCODE_HEIGHT_PX = 60;
  /** Light modules around a QR code (the standard's quiet zone) and each side of a barcode. */
  public static final Integer QR_QUIET = 4;
  public static final Integer BARCODE_QUIET = 10;
  /** Largest value a QR code holds here: version 10, level M, byte mode. */
  public static final Integer QR_MAX_BYTES = 213;

  // ------------------------------------------------------------------ markup

  /** The QR code of `value` as a table, or null when it is blank or longer than QR_MAX_BYTES. */
  public static String qrHtml(String value) {
    List<Long> rows = qr(value);
    if (rows == null) {
      return null;
    }
    Integer size = rows.size();
    Integer cols = size + 2 * QR_QUIET;
    String px = QR_MODULE_PX + 'px';
    String cell = 'padding:0;border:0;height:' + px + ';';
    List<String> out = new List<String>();
    out.add(
      '<table class="od-qr-native" cellpadding="0" cellspacing="0" style="border-collapse:collapse;' +
        'table-layout:fixed;border:0;margin:0;padding:0;font-size:0;line-height:0;background-color:#fff;width:' +
        (cols * QR_MODULE_PX) +
        'px;">'
    );
    for (Integer i = 0; i < cols; i++) {
      out.add('<col style="width:' + px + ';">');
    }
    String quietRow =
      '<tr style="height:' +
      px +
      ';"><td colspan="' +
      cols +
      '" style="' +
      cell +
      '"></td></tr>';
    for (Integer i = 0; i < QR_QUIET; i++) {
      out.add(quietRow);
    }
    for (Integer y = 0; y < size; y++) {
      out.add('<tr style="height:' + px + ';">');
      Long row = rows[y];
      Integer x = 0;
      // Runs of one colour, with the quiet zone added to the first and last light runs.
      Integer run = QR_QUIET;
      Boolean dark = false;
      while (x < size) {
        Boolean d = ((row >> x) & 1) == 1;
        if (d == dark) {
          run++;
        } else {
          out.add(runCell(run, dark, cell));
          dark = d;
          run = 1;
        }
        x++;
      }
      if (dark) {
        out.add(runCell(run, true, cell));
        run = 0;
      }
      out.add(runCell(run + QR_QUIET, false, cell));
      out.add('</tr>');
    }
    for (Integer i = 0; i < QR_QUIET; i++) {
      out.add(quietRow);
    }
    out.add('</table>');
    return String.join(out, '');
  }

  // Cell markup by run length and colour (negative for dark), for one QR_MODULE_PX.
  private static final Map<Integer, String> RUN_CELLS = new Map<Integer, String>();

  private static String runCell(Integer run, Boolean dark, String cell) {
    Integer key = dark ? -run : run;
    String html = RUN_CELLS.get(key);
    if (html == null) {
      html = newRunCell(run, dark, cell);
      RUN_CELLS.put(key, html);
    }
    return html;
  }

  private static String newRunCell(Integer run, Boolean dark, String cell) {
    return '<td' +
      (run > 1 ? ' colspan="' + run + '"' : '') +
      ' style="' +
      cell +
      (dark ? 'background-color:#000;' : '') +
      '"></td>';
  }

  /** The Code 128 barcode of `value` as a table, or null when it is blank or can't be encoded. */
  public static String code128Html(String value) {
    List<Integer> widths = code128Widths(value);
    if (widths == null) {
      return null;
    }
    Integer modules = 2 * BARCODE_QUIET;
    for (Integer w : widths) {
      modules += w;
    }
    String h = BARCODE_HEIGHT_PX + 'px';
    String cell = 'padding:0;border:0;height:' + h + ';';
    List<String> out = new List<String>();
    out.add(
      '<table class="od-barcode-native" cellpadding="0" cellspacing="0" style="border-collapse:collapse;' +
        'table-layout:fixed;border:0;margin:0;padding:0;font-size:0;line-height:0;background-color:#fff;width:' +
        (modules * BARCODE_MODULE_PX) +
        'px;height:' +
        h +
        ';"><tr>'
    );
    out.add(barCell(BARCODE_QUIET, false, cell));
    Boolean dark = true;
    for (Integer w : widths) {
      out.add(barCell(w, dark, cell));
      dark = !dark;
    }
    out.add(barCell(BARCODE_QUIET, false, cell));
    out.add('</tr></table>');
    return String.join(out, '');
  }

  private static String barCell(Integer modules, Boolean dark, String cell) {
    return '<td style="' +
      cell +
      'width:' +
      (modules * BARCODE_MODULE_PX) +
      'px;' +
      (dark ? 'background-color:#000;' : '') +
      '"></td>';
  }

  // ------------------------------------------------------------------ Code 128

  // Bar and space widths of symbols 0 to 105 (bar first), from the Code 128 symbol table.
  private static final List<String> C128 = new List<String>{
    '212222',
    '222122',
    '222221',
    '121223',
    '121322',
    '131222',
    '122213',
    '122312',
    '132212',
    '221213',
    '221312',
    '231212',
    '112232',
    '122132',
    '122231',
    '113222',
    '123122',
    '123221',
    '223211',
    '221132',
    '221231',
    '213212',
    '223112',
    '312131',
    '311222',
    '321122',
    '321221',
    '312212',
    '322112',
    '322211',
    '212123',
    '212321',
    '232121',
    '111323',
    '131123',
    '131321',
    '112313',
    '132113',
    '132311',
    '211313',
    '231113',
    '231311',
    '112133',
    '112331',
    '132131',
    '113123',
    '113321',
    '133121',
    '313121',
    '211331',
    '231131',
    '213113',
    '213311',
    '213131',
    '311123',
    '311321',
    '331121',
    '312113',
    '312311',
    '332111',
    '314111',
    '221411',
    '431111',
    '111224',
    '111422',
    '121124',
    '121421',
    '141122',
    '141221',
    '112214',
    '112412',
    '122114',
    '122411',
    '142112',
    '142211',
    '241211',
    '221114',
    '413111',
    '241112',
    '134111',
    '111242',
    '121142',
    '121241',
    '114212',
    '124112',
    '124211',
    '411212',
    '421112',
    '421211',
    '212141',
    '214121',
    '412121',
    '111143',
    '111341',
    '131141',
    '114113',
    '114311',
    '411113',
    '411311',
    '113141',
    '114131',
    '311141',
    '411131',
    '211412',
    '211214',
    '211232'
  };
  private static final String C128_STOP = '2331112';
  private static final Integer CODE_C = 99;
  private static final Integer CODE_B = 100;
  private static final Integer START_B = 104;
  private static final Integer START_C = 105;

  /**
   * The symbol values of `value`'s Code 128 barcode: start, data, check. Null when the value is
   * blank or has a character outside printable ASCII (32 to 126).
   */
  public static List<Integer> code128Values(String value) {
    if (String.isEmpty(value)) {
      return null;
    }
    List<Integer> chars = value.getChars();
    Integer n = chars.size();
    for (Integer c : chars) {
      if (c < 32 || c > 126) {
        return null;
      }
    }
    List<Integer> values = new List<Integer>();
    Integer lead = digitRun(chars, 0);
    Boolean setC = lead >= 4 || (lead == 2 && n == 2);
    values.add(setC ? START_C : START_B);
    Integer i = 0;
    while (i < n) {
      if (setC) {
        if (digitRun(chars, i) >= 2) {
          values.add((chars[i] - 48) * 10 + (chars[i + 1] - 48));
          i += 2;
        } else {
          values.add(CODE_B);
          setC = false;
        }
        continue;
      }
      Integer d = digitRun(chars, i);
      if (d >= 6 || (d >= 4 && i + d == n)) {
        if (Math.mod(d, 2) == 1) {
          values.add(chars[i] - 32);
          i++;
        }
        values.add(CODE_C);
        setC = true;
      } else {
        values.add(chars[i] - 32);
        i++;
      }
    }
    Integer sum = values[0];
    for (Integer k = 1; k < values.size(); k++) {
      sum += k * values[k];
    }
    values.add(Math.mod(sum, 103));
    return values;
  }

  /** Bar and space widths in modules, bar first, from the start symbol to the stop pattern. */
  public static List<Integer> code128Widths(String value) {
    List<Integer> values = code128Values(value);
    if (values == null) {
      return null;
    }
    List<Integer> widths = new List<Integer>();
    for (Integer v : values) {
      addWidths(widths, C128[v]);
    }
    addWidths(widths, C128_STOP);
    return widths;
  }

  private static void addWidths(List<Integer> widths, String pattern) {
    for (Integer c : pattern.getChars()) {
      widths.add(c - 48);
    }
  }

  private static Integer digitRun(List<Integer> chars, Integer start) {
    Integer i = start;
    while (i < chars.size() && chars[i] >= 48 && chars[i] <= 57) {
      i++;
    }
    return i - start;
  }

  // ------------------------------------------------------------------ QR code

  // Level M, versions 1 to 10: error correction codewords per block, and the data codewords of
  // each block (blocks in group order).
  private static final List<Integer> QR_EC_PER_BLOCK = new List<Integer>{
    10,
    16,
    26,
    18,
    24,
    16,
    18,
    22,
    22,
    26
  };
  private static final List<List<Integer>> QR_BLOCKS = new List<List<Integer>>{
    new List<Integer>{ 16 },
    new List<Integer>{ 28 },
    new List<Integer>{ 44 },
    new List<Integer>{ 32, 32 },
    new List<Integer>{ 43, 43 },
    new List<Integer>{ 27, 27, 27, 27 },
    new List<Integer>{ 31, 31, 31, 31 },
    new List<Integer>{ 38, 38, 39, 39 },
    new List<Integer>{ 36, 36, 36, 37, 37 },
    new List<Integer>{ 43, 43, 43, 43, 44 }
  };
  private static final List<List<Integer>> QR_ALIGN = new List<List<Integer>>{
    new List<Integer>(),
    new List<Integer>{ 6, 18 },
    new List<Integer>{ 6, 22 },
    new List<Integer>{ 6, 26 },
    new List<Integer>{ 6, 30 },
    new List<Integer>{ 6, 34 },
    new List<Integer>{ 6, 22, 38 },
    new List<Integer>{ 6, 24, 42 },
    new List<Integer>{ 6, 26, 46 },
    new List<Integer>{ 6, 28, 50 }
  };
  // The eight masks (ISO/IEC 18004, 7.8.2) over 12 modules, low bit first: MASK_ROWS[k * 12 + y]
  // is row y (bit x set where (x, y) is flipped), MASK_COLS[k * 12 + x] column x. Mask 0
  // flips (x + y) mod 2 = 0, 1 y mod 2 = 0, 2 x mod 3 = 0, 3 (x + y) mod 3 = 0, 4
  // (x div 3 + y div 2) mod 2 = 0, 5 (xy mod 2) + (xy mod 3) = 0, 6 ((xy mod 2) + (xy mod 3))
  // mod 2 = 0, 7 ((x + y) mod 2 + xy mod 3) mod 2 = 0.
  private static final List<Integer> MASK_ROWS = new List<Integer>{
    1365,
    2730,
    1365,
    2730,
    1365,
    2730,
    1365,
    2730,
    1365,
    2730,
    1365,
    2730,
    4095,
    0,
    4095,
    0,
    4095,
    0,
    4095,
    0,
    4095,
    0,
    4095,
    0,
    585,
    585,
    585,
    585,
    585,
    585,
    585,
    585,
    585,
    585,
    585,
    585,
    585,
    2340,
    1170,
    585,
    2340,
    1170,
    585,
    2340,
    1170,
    585,
    2340,
    1170,
    455,
    455,
    3640,
    3640,
    455,
    455,
    3640,
    3640,
    455,
    455,
    3640,
    3640,
    4095,
    65,
    585,
    1365,
    585,
    65,
    4095,
    65,
    585,
    1365,
    585,
    65,
    4095,
    455,
    1755,
    1365,
    2925,
    3185,
    4095,
    455,
    1755,
    1365,
    2925,
    3185,
    1365,
    3640,
    3185,
    2730,
    455,
    910,
    1365,
    3640,
    3185,
    2730,
    455,
    910
  };
  private static final List<Integer> MASK_COLS = new List<Integer>{
    1365,
    2730,
    1365,
    2730,
    1365,
    2730,
    1365,
    2730,
    1365,
    2730,
    1365,
    2730,
    1365,
    1365,
    1365,
    1365,
    1365,
    1365,
    1365,
    1365,
    1365,
    1365,
    1365,
    1365,
    4095,
    0,
    0,
    4095,
    0,
    0,
    4095,
    0,
    0,
    4095,
    0,
    0,
    585,
    2340,
    1170,
    585,
    2340,
    1170,
    585,
    2340,
    1170,
    585,
    2340,
    1170,
    819,
    819,
    819,
    3276,
    3276,
    3276,
    819,
    819,
    819,
    3276,
    3276,
    3276,
    4095,
    65,
    585,
    1365,
    585,
    65,
    4095,
    65,
    585,
    1365,
    585,
    65,
    4095,
    455,
    1755,
    1365,
    2925,
    3185,
    4095,
    455,
    1755,
    1365,
    2925,
    3185,
    1365,
    3640,
    3185,
    2730,
    455,
    910,
    1365,
    3640,
    3185,
    2730,
    455,
    910
  };

  private static List<Integer> gfExp;
  private static List<Integer> gfLog;

  /**
   * The QR matrix of `value`, one Long per row (bit x is the module in column x, 1 dark), with
   * the mask that scores lowest. Null when the value is blank or too long.
   */
  public static List<Long> qr(String value) {
    return qr(value, -1);
  }

  /** As qr(value), with mask `forcedMask` (0 to 7) instead of the best one when it is 0 or more. */
  @TestVisible
  private static List<Long> qr(String value, Integer forcedMask) {
    if (String.isEmpty(value)) {
      return null;
    }
    String hex = EncodingUtil.convertToHex(Blob.valueOf(value));
    Integer len = hex.length() / 2;
    Integer version = 0;
    for (Integer v = 1; v <= 10; v++) {
      Integer capacityBits = 8 * dataCodewords(v);
      if (4 + (v < 10 ? 8 : 16) + 8 * len <= capacityBits) {
        version = v;
        break;
      }
    }
    if (version == 0) {
      return null;
    }
    QrMatrix m = new QrMatrix(version);
    m.drawFunctionPatterns();
    m.drawCodewords(withErrorCorrection(version, dataBytes(version, hex, len)));
    Integer mask = forcedMask;
    if (mask == null || mask < 0) {
      Integer best = null;
      for (Integer k = 0; k < 8; k++) {
        m.applyMask(k);
        m.drawFormatBits(k);
        Integer penalty = m.penalty();
        if (best == null || penalty < best) {
          best = penalty;
          mask = k;
        }
        m.applyMask(k); // XOR again to undo
      }
    }
    m.applyMask(mask);
    m.drawFormatBits(mask);
    return m.rows;
  }

  private static Integer dataCodewords(Integer version) {
    Integer total = 0;
    for (Integer b : QR_BLOCKS[version - 1]) {
      total += b;
    }
    return total;
  }

  /** Mode, count, data, terminator and pad bytes, as codewords. */
  private static List<Integer> dataBytes(
    Integer version,
    String hex,
    Integer len
  ) {
    Integer capacity = dataCodewords(version);
    BitBuffer bb = new BitBuffer();
    bb.append(4, 4);
    bb.append(len, version < 10 ? 8 : 16);
    for (Integer i = 0; i < len; i++) {
      bb.append(hexByte(hex, i), 8);
    }
    bb.append(0, Math.min(4, capacity * 8 - bb.size));
    bb.append(0, Math.mod(8 - Math.mod(bb.size, 8), 8));
    List<Integer> bytes = bb.toBytes();
    for (Integer pad = 236; bytes.size() < capacity; pad ^= 236 ^ 17) {
      bytes.add(pad);
    }
    return bytes;
  }

  private static Integer hexByte(String hex, Integer i) {
    return Integer.valueOf(
      hexDigit(hex.charAt(2 * i)) * 16 + hexDigit(hex.charAt(2 * i + 1))
    );
  }

  private static Integer hexDigit(Integer c) {
    return c <= 57 ? c - 48 : c - 87;
  }

  /** Splits the data into blocks, adds each block's error correction and interleaves them. */
  private static List<Integer> withErrorCorrection(
    Integer version,
    List<Integer> data
  ) {
    List<Integer> blockSizes = QR_BLOCKS[version - 1];
    Integer ecLen = QR_EC_PER_BLOCK[version - 1];
    List<Integer> generator = generator(ecLen);
    List<List<Integer>> dataBlocks = new List<List<Integer>>();
    List<List<Integer>> ecBlocks = new List<List<Integer>>();
    Integer pos = 0;
    Integer longest = 0;
    for (Integer size : blockSizes) {
      List<Integer> block = new List<Integer>();
      for (Integer i = 0; i < size; i++) {
        block.add(data[pos + i]);
      }
      pos += size;
      longest = Math.max(longest, size);
      dataBlocks.add(block);
      ecBlocks.add(remainder(block, generator));
    }
    List<Integer> out = new List<Integer>();
    for (Integer i = 0; i < longest; i++) {
      for (List<Integer> block : dataBlocks) {
        if (i < block.size()) {
          out.add(block[i]);
        }
      }
    }
    for (Integer i = 0; i < ecLen; i++) {
      for (List<Integer> block : ecBlocks) {
        out.add(block[i]);
      }
    }
    return out;
  }

  private static void initGaloisField() {
    if (gfExp != null) {
      return;
    }
    gfExp = new List<Integer>();
    gfLog = new List<Integer>();
    for (Integer i = 0; i < 256; i++) {
      gfLog.add(0);
    }
    Integer x = 1;
    for (Integer i = 0; i < 255; i++) {
      gfExp.add(x);
      gfLog[x] = i;
      x <<= 1;
      if (x >= 256) {
        x ^= 285;
      }
    }
    // A second copy, so exp[a + b] needs no modulo.
    for (Integer i = 0; i < 255; i++) {
      gfExp.add(gfExp[i]);
    }
  }

  private static Integer gfMultiply(Integer a, Integer b) {
    if (a == 0 || b == 0) {
      return 0;
    }
    return gfExp[gfLog[a] + gfLog[b]];
  }

  /** Coefficients of the Reed-Solomon generator of `degree`, highest power first (leading 1 left out). */
  private static List<Integer> generator(Integer degree) {
    initGaloisField();
    List<Integer> g = new List<Integer>();
    for (Integer i = 0; i < degree - 1; i++) {
      g.add(0);
    }
    g.add(1);
    Integer root = 1;
    for (Integer i = 0; i < degree; i++) {
      for (Integer j = 0; j < degree; j++) {
        g[j] = gfMultiply(g[j], root);
        if (j + 1 < degree) {
          g[j] ^= g[j + 1];
        }
      }
      root = gfMultiply(root, 2);
    }
    return g;
  }

  private static List<Integer> remainder(
    List<Integer> data,
    List<Integer> generator
  ) {
    Integer degree = generator.size();
    List<Integer> r = new List<Integer>();
    for (Integer i = 0; i < degree; i++) {
      r.add(0);
    }
    for (Integer b : data) {
      Integer factor = b ^ r[0];
      r.remove(0);
      r.add(0);
      if (factor != 0) {
        Integer logF = gfLog[factor];
        for (Integer i = 0; i < degree; i++) {
          Integer c = generator[i];
          if (c != 0) {
            r[i] ^= gfExp[gfLog[c] + logF];
          }
        }
      }
    }
    return r;
  }

  private class BitBuffer {
    List<Integer> bits = new List<Integer>();
    Integer size = 0;

    void append(Integer value, Integer count) {
      for (Integer i = count - 1; i >= 0; i--) {
        bits.add((value >> i) & 1);
      }
      size += count;
    }

    List<Integer> toBytes() {
      List<Integer> bytes = new List<Integer>();
      for (Integer i = 0; i < size; i += 8) {
        Integer b = 0;
        for (Integer j = 0; j < 8; j++) {
          b = (b << 1) | bits[i + j];
        }
        bytes.add(b);
      }
      return bytes;
    }
  }

  /** A QR symbol as row and column bitmasks, with the function modules marked. */
  private class QrMatrix {
    Integer version;
    Integer size;
    List<Long> rows = new List<Long>();
    List<Long> cols = new List<Long>();
    List<Long> funcRows = new List<Long>();
    List<Long> funcCols = new List<Long>();
    Long full;

    QrMatrix(Integer version) {
      this.version = version;
      this.size = version * 4 + 17;
      for (Integer i = 0; i < size; i++) {
        rows.add(0L);
        cols.add(0L);
        funcRows.add(0L);
        funcCols.add(0L);
      }
      full = (1L << size) - 1;
    }

    void setModule(Integer x, Integer y, Boolean dark) {
      Long bx = 1L << x;
      Long bitY = 1L << y;
      if (dark) {
        rows[y] |= bx;
        cols[x] |= bitY;
      } else {
        rows[y] &= ~bx;
        cols[x] &= ~bitY;
      }
    }

    void setFunction(Integer x, Integer y, Boolean dark) {
      setModule(x, y, dark);
      funcRows[y] |= 1L << x;
      funcCols[x] |= 1L << y;
    }

    void drawFunctionPatterns() {
      for (Integer i = 0; i < size; i++) {
        setFunction(6, i, Math.mod(i, 2) == 0);
        setFunction(i, 6, Math.mod(i, 2) == 0);
      }
      drawFinder(3, 3);
      drawFinder(size - 4, 3);
      drawFinder(3, size - 4);
      List<Integer> align = QR_ALIGN[version - 1];
      Integer n = align.size();
      for (Integer i = 0; i < n; i++) {
        for (Integer j = 0; j < n; j++) {
          Boolean corner =
            (i == 0 &&
            j == 0) ||
            (i == 0 &&
            j == n - 1) ||
            (i == n - 1 &&
            j == 0);
          if (!corner) {
            drawAlignment(align[i], align[j]);
          }
        }
      }
      drawFormatBits(0); // reserves the area; drawn again with the chosen mask
      drawVersion();
    }

    void drawFinder(Integer x, Integer y) {
      for (Integer dy = -4; dy <= 4; dy++) {
        for (Integer dx = -4; dx <= 4; dx++) {
          Integer dist = Math.max(Math.abs(dx), Math.abs(dy));
          Integer xx = x + dx;
          Integer yy = y + dy;
          if (xx >= 0 && xx < size && yy >= 0 && yy < size) {
            setFunction(xx, yy, dist != 2 && dist != 4);
          }
        }
      }
    }

    void drawAlignment(Integer x, Integer y) {
      for (Integer dy = -2; dy <= 2; dy++) {
        for (Integer dx = -2; dx <= 2; dx++) {
          setFunction(
            x + dx,
            y + dy,
            Math.max(Math.abs(dx), Math.abs(dy)) != 1
          );
        }
      }
    }

    // Level M has format bits 00, so the data part is just the mask.
    void drawFormatBits(Integer mask) {
      Integer data = mask;
      Integer rem = data;
      for (Integer i = 0; i < 10; i++) {
        rem = (rem << 1) ^ ((rem >> 9) * 1335);
      }
      Integer bits = ((data << 10) | rem) ^ 21522;
      for (Integer i = 0; i <= 5; i++) {
        setFunction(8, i, bit(bits, i));
      }
      setFunction(8, 7, bit(bits, 6));
      setFunction(8, 8, bit(bits, 7));
      setFunction(7, 8, bit(bits, 8));
      for (Integer i = 9; i < 15; i++) {
        setFunction(14 - i, 8, bit(bits, i));
      }
      for (Integer i = 0; i < 8; i++) {
        setFunction(size - 1 - i, 8, bit(bits, i));
      }
      for (Integer i = 8; i < 15; i++) {
        setFunction(8, size - 15 + i, bit(bits, i));
      }
      setFunction(8, size - 8, true);
    }

    void drawVersion() {
      if (version < 7) {
        return;
      }
      Integer rem = version;
      for (Integer i = 0; i < 12; i++) {
        rem = (rem << 1) ^ ((rem >> 11) * 7973);
      }
      Integer bits = (version << 12) | rem;
      for (Integer i = 0; i < 18; i++) {
        Boolean b = bit(bits, i);
        Integer a = size - 11 + Math.mod(i, 3);
        Integer c = i / 3;
        setFunction(a, c, b);
        setFunction(c, a, b);
      }
    }

    void drawCodewords(List<Integer> data) {
      Integer total = data.size() * 8;
      Integer i = 0;
      for (Integer right = size - 1; right >= 1; right -= 2) {
        if (right == 6) {
          right = 5;
        }
        Boolean upward = ((right + 1) & 2) == 0;
        for (Integer vert = 0; vert < size && i < total; vert++) {
          Integer y = upward ? size - 1 - vert : vert;
          Long func = funcRows[y];
          for (Integer x = right; x >= right - 1 && i < total; x--) {
            if (((func >> x) & 1) == 0) {
              if (((data[i >> 3] >> (7 - (i & 7))) & 1) == 1) {
                rows[y] |= 1L << x;
                cols[x] |= 1L << y;
              }
              i++;
            }
          }
        }
      }
    }

    // Per mask: the bits it flips in each row and column (data modules only).
    Map<Integer, List<Long>> rowFlips = new Map<Integer, List<Long>>();
    Map<Integer, List<Long>> colFlips = new Map<Integer, List<Long>>();

    /** XORs mask `k` into the data modules (applying it twice undoes it). */
    void applyMask(Integer k) {
      List<Long> rf = rowFlips.get(k);
      if (rf == null) {
        rf = new List<Long>();
        List<Long> cf = new List<Long>();
        for (Integer i = 0; i < size; i++) {
          rf.add(maskRow(k, i) & ~funcRows[i]);
          cf.add(maskCol(k, i) & ~funcCols[i]);
        }
        rowFlips.put(k, rf);
        colFlips.put(k, cf);
      }
      List<Long> cf = colFlips.get(k);
      for (Integer i = 0; i < size; i++) {
        rows[i] ^= rf[i];
        cols[i] ^= cf[i];
      }
    }

    // Bits of mask k along row y (columns) or column x (rows): every mask repeats every 12
    // modules both ways (mask 4 every 6 columns and 4 rows, the x * y masks every 6).
    Long maskRow(Integer k, Integer y) {
      return repeat12(MASK_ROWS[k * 12 + Math.mod(y, 12)]);
    }

    Long maskCol(Integer k, Integer x) {
      return repeat12(MASK_COLS[k * 12 + Math.mod(x, 12)]);
    }

    Long repeat12(Integer pattern) {
      Long out = 0L;
      Long p = pattern;
      for (Integer shift = 0; shift < size; shift += 12) {
        out |= p << shift;
      }
      return out & full;
    }

    /**
     * The penalty score of the current modules (ISO/IEC 18004, 7.8.3, as the reference computes
     * it): runs of five or more, 2x2 blocks, finder-like patterns 1:1:3:1:1 at any scale with
     * light on both sides (beyond the edge counts as light) and the dark share. All with bit
     * operations on the row and column masks.
     */
    Integer penalty() {
      Integer result = 0;
      Integer dark = 0;
      for (Integer i = 0; i < size; i++) {
        result += lineScore(rows[i]) + lineScore(cols[i]);
        dark += bitCount(rows[i]);
      }
      // 2x2 blocks of one colour.
      Long innerBits = full >> 1;
      for (Integer y = 0; y < size - 1; y++) {
        Long a = rows[y];
        Long b = rows[y + 1];
        Long same = ~(a ^ b);
        result += 3 * fewBits(same & (same >> 1) & ~(a ^ (a >> 1)) & innerBits);
      }
      Integer total = size * size;
      Integer k = (Math.abs(dark * 20 - total * 10) + total - 1) / total - 1;
      return result + k * 10;
    }

    /** Runs of five or more (3 + the length past five) and finder-like patterns (40 each) in one line. */
    Integer lineScore(Long r) {
      // Bit x of `w`: modules x to x + 4 have one colour. A run of L >= 5 sets L - 4 bits in a
      // row and scores L - 2: the bits, plus 2 for the first of them.
      Long e = ~(r ^ (r >> 1)) & (full >> 1);
      Long w = e & (e >> 1) & (e >> 2) & (e >> 3);
      Integer score = w == 0 ? 0 : fewBits(w) + 2 * fewBits(w & ~(w << 1));
      Long nr = ~r;
      // Scale 1 (the common case), unrolled: bit c of `core` when dark, light, dark 3, light,
      // dark start at module c. Past the edge, ~r reads as light.
      Long core =
        r &
        (nr >> 1) &
        (r >> 2) &
        (r >> 3) &
        (r >> 4) &
        (nr >> 5) &
        (r >> 6) &
        (full >> 6);
      if (core != 0) {
        score += finders(r, nr, core, 1);
      }
      // Larger scales need a dark run of 6 or more.
      Long run3 = r & (r >> 1) & (r >> 2);
      if ((run3 & (run3 >> 3)) == 0) {
        return score;
      }
      for (Integer n = 2; 7 * n <= size; n++) {
        core = full >> (7 * n - 1);
        for (Integer j = 0; j < 7 * n && core != 0; j++) {
          Boolean d = j < n || (j >= 2 * n && j < 5 * n) || j >= 6 * n;
          core &= d ? r >> j : nr >> j;
        }
        if (core != 0) {
          score += finders(r, nr, core, n);
        }
      }
      return score;
    }

    /**
     * 40 for each finder-like pattern of scale n starting at a bit of `core`, with 4n light
     * modules before and n after, or n before and 4n after (both can count).
     */
    Integer finders(Long r, Long nr, Long core, Integer n) {
      Long before1 = -1L;
      Long before4 = -1L;
      Long after1 = -1L;
      Long after4 = -1L;
      for (Integer j = 1; j <= 4 * n; j++) {
        before4 &= ~(r << j); // shifted-in bits are past the edge: light
        after4 &= nr >> (7 * n + j - 1);
        if (j == n) {
          before1 = before4;
          after1 = after4;
        }
      }
      return 40 *
        (fewBits(core & before4 & after1) + fewBits(core & before1 & after4));
    }
  }

  /** Set bits in `x`, for values with few of them. */
  private static Integer fewBits(Long x) {
    Integer c = 0;
    Long v = x;
    while (v != 0) {
      v &= v - 1;
      c++;
    }
    return c;
  }

  /** Set bits in `x` (not negative), by adding neighbouring bit fields. */
  private static Integer bitCount(Long x) {
    Long v = x - ((x >>> 1) & 6148914691236517205L);
    v = (v & 3689348814741910323L) + ((v >>> 2) & 3689348814741910323L);
    v = (v + (v >>> 4)) & 1085102592571150095L;
    v = v + (v >>> 8);
    v = v + (v >>> 16);
    v = v + (v >>> 32);
    return (v & 127).intValue();
  }

  private static Boolean bit(Integer value, Integer i) {
    return ((value >> i) & 1) != 0;
  }
}
