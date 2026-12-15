/**
 * Prepares the XML text parts of a Word template (word/document.xml, headers, footers) for
 * ODTemplateCompiler. Word stores typed text in runs and starts a new run whenever formatting
 * changes, so one tag such as {{Account.Name}} can be spread over several <w:t> elements.
 * joinTags moves each such tag whole into the first of its runs, so it takes that run's
 * formatting and the compiler sees it as one tag.
 *
 * Parts can be millions of characters long, and String.split or a matcher over a whole part
 * throws "Regex too complicated". Paragraphs are therefore found with indexOf, and regular
 * expressions only ever run on one paragraph at a time.
 */
public with sharing class ODDocxNormalizer {
  private static final Pattern P_TEXT = Pattern.compile(
    '<w:t(?: [^>]*)?>([^<]*)</w:t>'
  );
  private static final Pattern P_TAG = Pattern.compile(
    '\\{\\{\\{[^{}]*\\}\\}\\}|\\{\\{[^{}]*\\}\\}'
  );
  private static final String P_OPEN = '<w:p>';
  private static final String P_OPEN_ATTRS = '<w:p ';
  private static final String P_CLOSE = '</w:p>';
  private static final String T_OPEN = '<w:t xml:space="preserve">';
  private static final String T_CLOSE = '</w:t>';

  private final String xml;
  // Cached positions of the next '<w:p>' and '<w:p ' (-1 when there are none left).
  private Integer nextBare;
  private Integer nextWithAttrs;

  private ODDocxNormalizer(String xml) {
    this.xml = xml;
    this.nextBare = xml.indexOf(P_OPEN);
    this.nextWithAttrs = xml.indexOf(P_OPEN_ATTRS);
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
    return new ODDocxNormalizer(xml).run();
  }

  private String run() {
    List<String> out = new List<String>();
    Integer pos = 0;
    while (true) {
      Integer s = paragraphAt(pos);
      if (s < 0) {
        break;
      }
      Integer e = xml.indexOf(P_CLOSE, s);
      if (e < 0) {
        break;
      }
      Integer innerAt = paragraphAt(s + 1);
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
      out.add(nested || para.indexOf('{') < 0 ? para : joinParagraph(para));
      pos = e;
    }
    out.add(xml.substring(pos));
    return String.join(out, '');
  }

  // Start of the next paragraph at or after fromIndex; callers never move it backwards.
  private Integer paragraphAt(Integer fromIndex) {
    if (nextBare >= 0 && nextBare < fromIndex) {
      nextBare = xml.indexOf(P_OPEN, fromIndex);
    }
    if (nextWithAttrs >= 0 && nextWithAttrs < fromIndex) {
      nextWithAttrs = xml.indexOf(P_OPEN_ATTRS, fromIndex);
    }
    if (nextBare < 0) {
      return nextWithAttrs;
    }
    return nextWithAttrs < 0 ? nextBare : Math.min(nextBare, nextWithAttrs);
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
      Integer openAt = paragraphAt(p);
      if (openAt >= 0 && openAt < closeAt) {
        depth++;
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
