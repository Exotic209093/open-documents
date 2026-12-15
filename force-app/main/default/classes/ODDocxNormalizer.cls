/**
 * Prepares the XML text parts of a Word template (word/document.xml, headers, footers) for
 * ODTemplateCompiler. Word stores typed text in runs and starts a new run whenever formatting
 * changes, so one tag such as {{Account.Name}} can be spread over several <w:t> elements.
 * joinTags moves each such tag whole into the first of its runs, so it takes that run's
 * formatting and the compiler sees it as one tag. hoistBlocks then moves block tags out of the
 * paragraphs and table rows they stand for, so a block shows, hides or repeats whole paragraphs
 * and rows and the filled XML stays well nested. normalise runs both.
 *
 * Parts can be millions of characters long, and String.split or a matcher over a whole part
 * throws "Regex too complicated". Paragraphs and rows are therefore found with indexOf, and
 * regular expressions only ever run on one paragraph at a time.
 */
public with sharing class ODDocxNormalizer {
  private static final Pattern P_TEXT = Pattern.compile(
    '<w:t(?: [^>]*)?>([^<]*)</w:t>'
  );
  private static final Pattern P_TAG = Pattern.compile(
    '\\{\\{\\{[^{}]*\\}\\}\\}|\\{\\{[^{}]*\\}\\}'
  );
  private static final String P_CLOSE = '</w:p>';
  private static final String T_OPEN = '<w:t xml:space="preserve">';
  private static final String T_CLOSE = '</w:t>';
  private static final String TC_CLOSE = '</w:tc>';
  private static final String TR_CLOSE = '</w:tr>';
  private static final String PPR_OPEN = '<w:pPr>';
  private static final String PPR_CLOSE = '</w:pPr>';
  // The inside of a block tag: group 1 is an opening block's name, group 2 a closing one's.
  private static final Pattern P_BLOCK = Pattern.compile(
    '(?i)#\\s*(if|unless|each)\\s.*|/\\s*(if|unless|each)|else(?:\\s+if\\s.*)?'
  );
  // A paragraph holding one of these carries more than text and is never replaced by its tag.
  // '<w:br ' is a page or column break; a plain line break '<w:br/>' goes with the paragraph.
  private static final List<String> KEEP_PARAGRAPH = new List<String>{
    '<w:sectPr',
    '<w:pageBreakBefore',
    '<w:br ',
    '<w:drawing',
    '<w:pict',
    '<w:object',
    '<w:fldChar',
    '<w:fldSimple',
    '<w:sym ',
    '<w:footnoteReference',
    '<w:endnoteReference',
    '<w:commentReference'
  };
  // Range starts and their ends: a paragraph holding one without its partner is also kept.
  private static final Map<String, String> RANGES = new Map<String, String>{
    '<w:bookmarkStart' => '<w:bookmarkEnd',
    '<w:commentRangeStart' => '<w:commentRangeEnd'
  };
  // Self-closing markers Word may write between a cell's edge and its first or last paragraph.
  private static final List<String> RANGE_MARKS = new List<String>{
    '<w:bookmarkStart',
    '<w:bookmarkEnd',
    '<w:commentRangeStart',
    '<w:commentRangeEnd',
    '<w:permStart',
    '<w:permEnd',
    '<w:proofErr'
  };

  private final String xml;
  private final StartFinder paragraphs;

  private ODDocxNormalizer(String xml) {
    this.xml = xml;
    this.paragraphs = new StartFinder(xml, 'w:p');
  }

  /**
   * Finds start tags of one element, written bare ('<w:p>') or with attributes ('<w:p '), and
   * caches the next position of each (-1 when there are none left).
   */
  private class StartFinder {
    private final String xml;
    private final String bare;
    private final String withAttrs;
    private Integer nextBare;
    private Integer nextWithAttrs;

    StartFinder(String xml, String name) {
      this.xml = xml;
      this.bare = '<' + name + '>';
      this.withAttrs = '<' + name + ' ';
      this.nextBare = xml.indexOf(bare);
      this.nextWithAttrs = xml.indexOf(withAttrs);
    }

    // Start of the next element at or after fromIndex; callers never move it backwards.
    Integer at(Integer fromIndex) {
      if (nextBare >= 0 && nextBare < fromIndex) {
        nextBare = xml.indexOf(bare, fromIndex);
      }
      if (nextWithAttrs >= 0 && nextWithAttrs < fromIndex) {
        nextWithAttrs = xml.indexOf(withAttrs, fromIndex);
      }
      if (nextBare < 0) {
        return nextWithAttrs;
      }
      return nextWithAttrs < 0 ? nextBare : Math.min(nextBare, nextWithAttrs);
    }
  }

  /** joinTags, then hoistBlocks: the form of a part that ODTemplateCompiler compiles. */
  public static String normalise(String partXml) {
    return hoistBlocks(joinTags(partXml));
  }

  /**
   * Returns the part with every tag that crossed run boundaries moved into its first run.
   * Inside a tag, curly quotes and non-breaking spaces become plain ones and &amp; &lt; &gt;
   * &quot; are decoded. Runs whose text changed are written as <w:t xml:space="preserve">;
   * everything else, including paragraphs without tags, is copied unchanged. The line break
   * after the XML declaration is removed so the part holds no line feeds. A paragraph that
   * contains another paragraph (a text box) is left untouched.
   */
  public static String joinTags(String partXml) {
    if (String.isEmpty(partXml)) {
      return partXml;
    }
    String xml = dropDeclarationBreak(partXml);
    if (!xml.contains('{')) {
      return xml;
    }
    return new ODDocxNormalizer(xml).scan(false);
  }

  /**
   * Moves block tags ({{#if}}, {{#unless}}, {{#each}}, {{else}}, {{/if}}, {{/unless}}, {{/each}})
   * out of the paragraphs and table rows they stand for. Run it on the output of joinTags.
   * - A paragraph whose whole text is one block tag becomes the bare tag, so it leaves no empty
   *   line. It stays when it is the only paragraph of a table cell, or holds more than text: a
   *   page or column break, picture, object, field, note or comment reference, section break,
   *   page break before, or a bookmark or comment range without its partner. When it is the last
   *   of several paragraphs in a cell, an empty paragraph with its properties (without list
   *   numbering) follows the tag, so the cell still ends with a paragraph whatever the block does. White
   *   space and bookmark, comment, permission and proofing markers between a paragraph and its
   *   cell's edge are skipped when telling first and last paragraphs.
   * - A table row whose first tag opens a block and whose last tag closes that same block, with
   *   no text before the first or after the last and no {{else}} of that block between them, gets
   *   both tags moved outside <w:tr>…</w:tr>, so the whole row shows, hides or repeats. Tags in
   *   attribute values (a picture's alt text) are skipped. Only innermost rows are moved: a row
   *   that holds a nested table is copied as it is, and the rows of the nested table are checked.
   * Everything else is copied unchanged.
   */
  public static String hoistBlocks(String partXml) {
    if (String.isEmpty(partXml) || !partXml.contains('{{')) {
      return partXml;
    }
    String xml = new ODDocxNormalizer(partXml).scan(true);
    return xml.contains('<w:tr') ? hoistRows(xml) : xml;
  }

  // Walks the paragraphs; each one with a "{" is joined (joinTags) or hoisted (hoistBlocks).
  private String scan(Boolean hoist) {
    List<String> out = new List<String>();
    Integer pos = 0;
    while (true) {
      Integer s = paragraphs.at(pos);
      if (s < 0) {
        break;
      }
      if (selfClosing(s)) {
        // <w:p …/> is an empty paragraph with no closing tag.
        Integer gt = xml.indexOf('>', s) + 1;
        out.add(xml.substring(pos, gt));
        pos = gt;
        continue;
      }
      Integer e = xml.indexOf(P_CLOSE, s);
      if (e < 0) {
        break;
      }
      Integer innerAt = paragraphs.at(s + 1);
      Boolean nested = innerAt >= 0 && innerAt < e;
      if (nested) {
        e = matchingClose(s);
        if (e < 0) {
          break;
        }
      }
      e += P_CLOSE.length();
      out.add(xml.substring(pos, s));
      String para = xml.substring(s, e);
      if (nested || para.indexOf('{') < 0) {
        out.add(para);
      } else if (hoist) {
        out.add(hoistParagraph(para, s, e));
      } else {
        out.add(joinParagraph(para));
      }
      pos = e;
    }
    out.add(xml.substring(pos));
    return String.join(out, '');
  }

  // True when the element starting at s is written <… />.
  private Boolean selfClosing(Integer s) {
    Integer gt = xml.indexOf('>', s);
    return gt > 0 && xml.charAt(gt - 1) == 47;
  }

  // Index of the '</w:p>' that closes the paragraph starting at s, counting nested ones.
  private Integer matchingClose(Integer s) {
    Integer depth = 1;
    Integer p = s + 1;
    Integer closeAt = -1;
    while (depth > 0) {
      closeAt = xml.indexOf(P_CLOSE, p);
      if (closeAt < 0) {
        return -1;
      }
      Integer openAt = paragraphs.at(p);
      if (openAt >= 0 && openAt < closeAt) {
        if (!selfClosing(openAt)) {
          depth++;
        }
        p = openAt + 1;
      } else {
        depth--;
        p = closeAt + P_CLOSE.length();
      }
    }
    return closeAt;
  }

  private static String joinParagraph(String para) {
    List<Integer> starts = new List<Integer>();
    List<Integer> ends = new List<Integer>();
    List<String> texts = new List<String>();
    Matcher m = P_TEXT.matcher(para);
    while (m.find()) {
      starts.add(m.start());
      ends.add(m.end());
      texts.add(m.group(1));
    }
    String joined = String.join(texts, '');
    if (!joined.contains('{{')) {
      return para;
    }
    Integer runs = texts.size();
    // cut[i] is where run i starts in the joined text; cut[runs] is its length.
    List<Integer> cut = new List<Integer>();
    Integer acc = 0;
    for (String t : texts) {
      cut.add(acc);
      acc += t.length();
    }
    cut.add(acc);

    List<Integer> tagStarts = new List<Integer>();
    List<Integer> tagEnds = new List<Integer>();
    List<String> tagTexts = new List<String>();
    Matcher tm = P_TAG.matcher(joined);
    Integer k = 1;
    while (tm.find()) {
      Integer ts = tm.start();
      Integer te = tm.end();
      tagStarts.add(ts);
      tagEnds.add(te);
      tagTexts.add(cleanTag(tm.group()));
      // A run boundary inside the tag moves to the tag's end, so the tag lands in its first run.
      while (k < runs && cut[k] <= ts) {
        k++;
      }
      while (k < runs && cut[k] < te) {
        cut[k] = te;
        k++;
      }
    }

    List<String> out = new List<String>();
    Boolean changed = false;
    Integer prev = 0;
    Integer ti = 0;
    for (Integer i = 0; i < runs; i++) {
      List<String> pieces = new List<String>();
      Integer p = cut[i];
      while (ti < tagStarts.size() && tagStarts[ti] < cut[i + 1]) {
        pieces.add(joined.substring(p, tagStarts[ti]));
        pieces.add(tagTexts[ti]);
        p = tagEnds[ti];
        ti++;
      }
      pieces.add(joined.substring(p, cut[i + 1]));
      String text = String.join(pieces, '');
      out.add(para.substring(prev, starts[i]));
      if (text.equals(texts[i])) {
        out.add(para.substring(starts[i], ends[i]));
      } else {
        out.add(T_OPEN + text + T_CLOSE);
        changed = true;
      }
      prev = ends[i];
    }
    if (!changed) {
      return para;
    }
    out.add(para.substring(prev));
    return String.join(out, '');
  }

  // The paragraph para, which runs from s to e in xml, as it stands after hoisting.
  private String hoistParagraph(String para, Integer s, Integer e) {
    String tag = blockTagOnly(para);
    if (tag == null) {
      return para;
    }
    if (!closesCell(e)) {
      return tag;
    }
    if (opensCell(s)) {
      return para;
    }
    return tag + emptyParagraph(para);
  }

  // True when the paragraph ending at e is the last thing in its table cell.
  private Boolean closesCell(Integer e) {
    Integer p = e;
    while (p < xml.length()) {
      Integer c = xml.charAt(p);
      if (isSpace(c)) {
        p++;
      } else if (isRangeMark(p)) {
        p = xml.indexOf('>', p) + 1;
      } else {
        break;
      }
    }
    return xml.substring(p, Math.min(p + TC_CLOSE.length(), xml.length()))
      .equals(TC_CLOSE);
  }

  // True when the paragraph at s is the first thing in its table cell.
  private Boolean opensCell(Integer s) {
    Integer p = s;
    while (p > 0) {
      Integer c = xml.charAt(p - 1);
      if (isSpace(c)) {
        p--;
        continue;
      }
      Integer lt = c == 62 ? xml.lastIndexOf('<', p - 1) : -1;
      if (lt < 0 || !isRangeMark(lt) || xml.indexOf('>', lt) != p - 1) {
        break;
      }
      p = lt;
    }
    String before = xml.substring(Math.max(0, p - 10), p);
    return before.endsWith('<w:tc>') ||
      before.endsWith('</w:tcPr>') ||
      before.endsWith('<w:tcPr/>');
  }

  // True when a self-closing bookmark, comment range, permission or proofing marker starts at p.
  private Boolean isRangeMark(Integer p) {
    for (String mark : RANGE_MARKS) {
      if (
        xml.substring(p, Math.min(p + mark.length(), xml.length())).equals(mark)
      ) {
        return selfClosing(p);
      }
    }
    return false;
  }

  private static Boolean isSpace(Integer c) {
    return c == 32 || c == 9 || c == 10 || c == 13;
  }

  // The paragraph's text when that text is one block tag, otherwise null.
  private static String blockTagOnly(String para) {
    for (String marker : KEEP_PARAGRAPH) {
      if (para.contains(marker)) {
        return null;
      }
    }
    for (String rangeStart : RANGES.keySet()) {
      if (
        para.countMatches(rangeStart) !=
        para.countMatches(RANGES.get(rangeStart))
      ) {
        return null;
      }
    }
    List<String> texts = new List<String>();
    Matcher m = P_TEXT.matcher(para);
    while (m.find()) {
      texts.add(m.group(1));
    }
    String text = String.join(texts, '').trim();
    return blockKind(text) == null ? null : text;
  }

  // The paragraph's start tag and properties, without list numbering, and no runs.
  private static String emptyParagraph(String para) {
    Integer at = para.indexOf('>') + 1;
    String props = '';
    if (para.indexOf(PPR_OPEN, at) == at) {
      props = para.substring(
        at,
        para.indexOf(PPR_CLOSE, at) + PPR_CLOSE.length()
      );
      Integer num = props.indexOf('<w:numPr');
      if (num >= 0) {
        Integer numEnd = props.indexOf('</w:numPr>', num);
        numEnd = numEnd < 0
          ? props.indexOf('>', num) + 1
          : numEnd + '</w:numPr>'.length();
        props = props.substring(0, num) + props.substring(numEnd);
      }
    }
    return para.substring(0, at) + props + P_CLOSE;
  }

  /**
   * '#if', '#unless' or '#each' for an opening block tag, '/if', '/unless' or '/each' for a
   * closing one, 'else' for {{else}} and {{else if …}}; null for anything else.
   */
  private static String blockKind(String tag) {
    if (
      tag.length() < 5 ||
      !tag.startsWith('{{') ||
      tag.startsWith('{{{') ||
      tag.indexOf('{{', 2) >= 0 ||
      tag.indexOf('}}') != tag.length() - 2
    ) {
      return null;
    }
    String body = tag.substring(2, tag.length() - 2)
      .trim()
      .removeStart('~')
      .removeEnd('~')
      .trim();
    Matcher m = P_BLOCK.matcher(body);
    if (!m.matches()) {
      return null;
    }
    if (m.group(1) != null) {
      return '#' + m.group(1).toLowerCase();
    }
    if (m.group(2) != null) {
      return '/' + m.group(2).toLowerCase();
    }
    return 'else';
  }

  private static String hoistRows(String xml) {
    StartFinder rows = new StartFinder(xml, 'w:tr');
    List<String> out = new List<String>();
    Integer pos = 0;
    while (true) {
      Integer s = rows.at(pos);
      if (s < 0) {
        break;
      }
      Integer e = xml.indexOf(TR_CLOSE, s);
      if (e < 0) {
        break;
      }
      Integer innerRow = rows.at(s + 1);
      if (innerRow >= 0 && innerRow < e) {
        // The row holds a nested table: copy it up to the inner row, which is checked next.
        out.add(xml.substring(pos, innerRow));
        pos = innerRow;
        continue;
      }
      e += TR_CLOSE.length();
      out.add(xml.substring(pos, s));
      out.add(hoistRow(xml.substring(s, e)));
      pos = e;
    }
    out.add(xml.substring(pos));
    return String.join(out, '');
  }

  // The row with its opening and closing block tags moved outside it, when they enclose it.
  private static String hoistRow(String row) {
    Integer first = nextTag(row, 0);
    if (first < 0 || hasText(row.substring(0, first))) {
      return row;
    }
    Integer firstEnd = row.indexOf('}}', first) + 2;
    String kind = firstEnd < 2
      ? null
      : blockKind(row.substring(first, firstEnd));
    if (kind == null || !kind.startsWith('#')) {
      return row;
    }
    // Walk the later tags: the block the first tag opens must close at the row's last tag, with
    // no {{else}} of its own, since the row's start would then sit in one branch, its end in another.
    Integer depth = 1;
    Integer last = -1;
    Integer lastEnd = -1;
    Integer p = firstEnd;
    while (true) {
      Integer t = nextTag(row, p);
      if (t < 0) {
        break;
      }
      if (depth == 0) {
        return row;
      }
      Boolean triple = row.indexOf('{{{', t) == t;
      String closer = triple ? '}}}' : '}}';
      Integer te = row.indexOf(closer, t);
      if (te < 0) {
        return row;
      }
      te += closer.length();
      String k = triple ? null : blockKind(row.substring(t, te));
      if (k == 'else' && depth == 1) {
        return row;
      }
      if (k != null && k.startsWith('#')) {
        depth++;
      } else if (k != null && k.startsWith('/')) {
        depth--;
        if (depth == 0) {
          if (!k.equals('/' + kind.substring(1))) {
            return row;
          }
          last = t;
          lastEnd = te;
        }
      }
      p = te;
    }
    if (depth != 0 || hasText(row.substring(lastEnd))) {
      return row;
    }
    return row.substring(first, firstEnd) +
      row.substring(0, first) +
      row.substring(firstEnd, last) +
      row.substring(lastEnd) +
      row.substring(last, lastEnd);
  }

  // Index of the next "{{" at or after fromIndex in the row's text, skipping any inside markup.
  private static Integer nextTag(String row, Integer fromIndex) {
    Integer t = row.indexOf('{{', fromIndex);
    while (t >= 0 && row.lastIndexOf('<', t) > row.lastIndexOf('>', t)) {
      Integer gt = row.indexOf('>', t);
      t = gt < 0 ? -1 : row.indexOf('{{', gt);
    }
    return t;
  }

  /**
   * True when a piece of a row holds text other than white space: in <w:t> elements, or before
   * its first '<' when the piece starts inside a <w:t>.
   */
  private static Boolean hasText(String piece) {
    Integer lt = piece.indexOf('<');
    if (!String.isBlank(lt < 0 ? piece : piece.left(lt))) {
      return true;
    }
    Integer p = 0;
    while (true) {
      Integer a = piece.indexOf('<w:t>', p);
      Integer b = piece.indexOf('<w:t ', p);
      Integer s = a < 0 ? b : (b < 0 ? a : Math.min(a, b));
      if (s < 0) {
        break;
      }
      Integer gt = piece.indexOf('>', s) + 1;
      if (gt == 0) {
        break;
      }
      Integer endAt = piece.indexOf('<', gt);
      if (
        !String.isBlank(piece.substring(gt, endAt < 0 ? piece.length() : endAt))
      ) {
        return true;
      }
      p = gt;
    }
    return false;
  }

  // Word's typographic characters and XML escapes inside a tag, read as the plain characters.
  private static String cleanTag(String tag) {
    return tag.replace('“', '"')
      .replace('”', '"')
      .replace('‘', '\'')
      .replace('’', '\'')
      .replace(' ', ' ')
      .replace('&lt;', '<')
      .replace('&gt;', '>')
      .replace('&quot;', '"')
      .replace('&amp;', '&');
  }

  private static String dropDeclarationBreak(String xml) {
    if (!xml.startsWith('<?xml')) {
      return xml;
    }
    Integer declEnd = xml.indexOf('?>');
    if (declEnd < 0) {
      return xml;
    }
    declEnd += 2;
    String brk = xml.substring(declEnd, Math.min(declEnd + 2, xml.length()));
    if (brk.startsWith('\r\n')) {
      return xml.substring(0, declEnd) + xml.substring(declEnd + 2);
    }
    if (brk.startsWith('\n')) {
      return xml.substring(0, declEnd) + xml.substring(declEnd + 1);
    }
    return xml;
  }
}
