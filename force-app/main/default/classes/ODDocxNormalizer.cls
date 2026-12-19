/**
 * Prepares the XML text parts of a Word template (word/document.xml, headers, footers) for
 * ODTemplateCompiler. Word stores typed text in runs and starts a new run whenever formatting
 * changes, so one tag such as {{Account.Name}} can be spread over several <w:t> elements.
 * joinTags moves each such tag whole into the first of its runs, so it takes that run's
 * formatting and the compiler sees it as one tag. hoistBlocks then moves block tags out of the
 * paragraphs and table rows they stand for, so a block shows, hides or repeats whole paragraphs
 * and rows and the filled XML stays well nested. normalise runs both. joinTags also turns Word's
 * own merge fields (MERGEFIELD Name, shown as «Name») into {{Name}} tags first.
 *
 * Text boxes, tracked deletions, footnotes, endnotes and comments are not filled. Tags in text
 * boxes and deleted text are escaped, so the filled file shows them as typed, and reported as
 * findings; noteFindings reports tags in the notes and comments parts, which are never merged.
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
  private static final Pattern P_DEL_TEXT = Pattern.compile(
    '<w:delText(?: [^>]*)?>([^<]*)</w:delText>'
  );
  // A run, not written <w:r …/>; group 1 is its content.
  private static final Pattern P_RUN = Pattern.compile(
    '(?s)<w:r(?: [^>]*[^/>])?>(.*?)</w:r>'
  );
  // A simple field, <w:fldSimple w:instr="…">…</w:fldSimple> or <w:fldSimple …/>.
  private static final Pattern P_FLD_SIMPLE = Pattern.compile(
    '(?s)<w:fldSimple( [^>]*?)(?:/>|>(.*?)</w:fldSimple>)'
  );
  private static final Pattern P_INSTR_ATTR = Pattern.compile(
    'w:instr="([^"]*)"'
  );
  private static final Pattern P_INSTR_TEXT = Pattern.compile(
    '<w:instrText(?: [^>]*)?>([^<]*)</w:instrText>'
  );
  // The field code of a merge field: group 1 is a quoted name, group 2 a bare one.
  private static final Pattern P_MERGEFIELD = Pattern.compile(
    '(?i)^\\s*MERGEFIELD\\s+(?:"([^"]*)"|([^\\s\\\\"]+))'
  );
  // A merge field name that is a field path, so it can become a tag.
  private static final Pattern P_FIELD_PATH = Pattern.compile(
    '[A-Za-z][A-Za-z0-9_]*(?:\\.[A-Za-z][A-Za-z0-9_]*)*'
  );
  private static final String MERGEFIELD = 'MERGEFIELD';
  private static final String P_CLOSE = '</w:p>';
  private static final String TXBX_OPEN = '<w:txbxContent';
  private static final String TXBX_CLOSE = '</w:txbxContent>';
  // "{" as a character reference: the compiler sees no tag, Word shows the brace.
  private static final String BRACE_REF = '&#123;';
  // Stands in for a text box while its paragraph is joined; XML can't contain U+0001.
  private static final String BOX_MARK = String.fromCharArray(
    new List<Integer>{ 1 }
  );

  /** Places where tags are not filled; Finding.place. */
  public static final String PLACE_TEXT_BOX = 'textBox';
  public static final String PLACE_DELETED_TEXT = 'deletedText';
  public static final String PLACE_FOOTNOTE = 'footnote';
  public static final String PLACE_ENDNOTE = 'endnote';
  public static final String PLACE_COMMENT = 'comment';
  // Parts read only to report tags in them, with the place each one is.
  private static final List<List<String>> NOTE_PARTS = new List<List<String>>{
    new List<String>{ 'word/footnotes.xml', PLACE_FOOTNOTE },
    new List<String>{ 'word/endnotes.xml', PLACE_ENDNOTE },
    new List<String>{ 'word/comments.xml', PLACE_COMMENT }
  };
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

  /** Tags in one place of one part that are not filled: each place of a part is named once. */
  public class Finding {
    /** PLACE_TEXT_BOX, PLACE_DELETED_TEXT, PLACE_FOOTNOTE, PLACE_ENDNOTE or PLACE_COMMENT. */
    @AuraEnabled
    public String place;
    /** The part, such as word/document.xml or word/footnotes.xml; null when not given. */
    @AuraEnabled
    public String part;
    /** The distinct tags found there, in document order, as typed (Word quotes made plain). */
    @AuraEnabled
    public List<String> tags = new List<String>();
  }

  /** A normalised part and the tags in it that are not filled. */
  public class Result {
    public String xml;
    public List<Finding> findings;
    /** The tag each Word merge field was turned into, such as {{Name}}, in document order. */
    public List<String> mergeFields;
  }

  // Collects findings for one part, one Finding per place.
  private class Findings {
    private final String part;
    private final Map<String, Finding> byPlace = new Map<String, Finding>();
    private final Set<String> seen = new Set<String>();
    private final List<Finding> found = new List<Finding>();
    private final List<String> mergeFields = new List<String>();

    Findings(String part) {
      this.part = part;
    }

    // Adds each tag in text, once per place.
    void addTags(String place, String text) {
      if (text.indexOf('{{') < 0) {
        return;
      }
      Matcher m = P_TAG.matcher(text);
      while (m.find()) {
        String tag = cleanTag(m.group());
        if (!seen.add(place + '\n' + tag)) {
          continue;
        }
        Finding f = byPlace.get(place);
        if (f == null) {
          f = new Finding();
          f.place = place;
          f.part = part;
          byPlace.put(place, f);
          found.add(f);
        }
        f.tags.add(tag);
      }
    }
  }

  private final String xml;
  private final StartFinder paragraphs;
  private Findings findings = new Findings(null);
  // True when the part may hold Word merge fields to turn into tags (joinTags only).
  private Boolean mergeFields = false;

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
    return normalise(null, partXml).xml;
  }

  /**
   * normalise(partXml), with the tags found in text boxes and deleted text of the part, which
   * stay as typed. partName (for example word/document.xml) is copied to each finding.
   */
  public static Result normalise(String partName, String partXml) {
    Findings findings = new Findings(partName);
    Result r = new Result();
    r.xml = hoistBlocks(joinTags(partXml, findings));
    r.findings = findings.found;
    r.mergeFields = findings.mergeFields;
    return r;
  }

  /**
   * Tags in word/footnotes.xml, word/endnotes.xml and word/comments.xml. These parts are read
   * only for this check: they are never merged, so their tags stay as typed. Tags split across
   * runs are found too. One finding per part that holds tags.
   */
  public static List<Finding> noteFindings(ODDocxPackage pkg) {
    List<Finding> result = new List<Finding>();
    for (List<String> note : NOTE_PARTS) {
      String xml = pkg.readText(note[0]);
      if (xml == null || !xml.contains('{{')) {
        continue;
      }
      ODDocxNormalizer n = new ODDocxNormalizer(xml);
      n.findings = new Findings(note[0]);
      n.collectTags(note[1]);
      result.addAll(n.findings.found);
    }
    return result;
  }

  /**
   * Returns the part with every tag that crossed run boundaries moved into its first run.
   * Inside a tag, curly quotes and non-breaking spaces become plain ones and &amp; &lt; &gt;
   * &quot; are decoded. Runs whose text changed are written as <w:t xml:space="preserve">;
   * everything else, including paragraphs without tags, is copied unchanged. The line break
   * after the XML declaration is removed so the part holds no line feeds. In a paragraph that
   * holds a text box, every "{" inside the <w:txbxContent> elements becomes &#123;, so the text
   * box keeps its tags as typed, and only the paragraph's own runs are joined. Deleted
   * text (<w:delText>) is left out of the joined text and its "{" become &#123; too; inserted
   * text (<w:ins>) is joined as normal text. Before joining, each Word merge field
   * (MERGEFIELD Name, simple or complex form) in a paragraph without a text box becomes one run
   * with the text {{Name}} and the formatting of the field's result; switches such as
   * \* MERGEFORMAT, \b and \f are dropped. Other fields (PAGE, NUMPAGES, DATE, TOC, …), merge
   * fields inside other fields and merge fields whose name is not a field path stay as they are.
   */
  public static String joinTags(String partXml) {
    return joinTags(partXml, new Findings(null));
  }

  private static String joinTags(String partXml, Findings findings) {
    if (String.isEmpty(partXml)) {
      return partXml;
    }
    String xml = dropDeclarationBreak(partXml);
    Boolean fields = xml.indexOfIgnoreCase(MERGEFIELD) >= 0;
    if (!fields && !xml.contains('{')) {
      return xml;
    }
    ODDocxNormalizer n = new ODDocxNormalizer(xml);
    n.findings = findings;
    n.mergeFields = fields;
    return n.scan(false);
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
      if (mergeFields && !nested && para.indexOfIgnoreCase(MERGEFIELD) >= 0) {
        para = convertMergeFields(para);
      }
      if (para.indexOf('{') < 0) {
        out.add(para);
      } else if (nested) {
        out.add(hoist ? para : joinAroundTextBoxes(para));
      } else if (hoist) {
        out.add(hoistParagraph(para, s, e));
      } else {
        out.add(joinParagraph(escapeDeletedText(para)));
      }
      pos = e;
    }
    out.add(xml.substring(pos));
    return String.join(out, '');
  }

  // Reports the tags in each paragraph's <w:t> text as found in place.
  private void collectTags(String place) {
    Integer pos = 0;
    while (true) {
      Integer s = paragraphs.at(pos);
      if (s < 0) {
        break;
      }
      Integer e = selfClosing(s) ? s + 1 : xml.indexOf(P_CLOSE, s);
      if (e < 0) {
        break;
      }
      String para = xml.substring(s, e);
      if (para.indexOf('{') >= 0) {
        findings.addTags(place, joinedText(para, P_TEXT));
      }
      pos = e + 1;
    }
  }

  /**
   * A paragraph that holds text boxes: each "{" inside its <w:txbxContent> elements is written as
   * &#123;, and the paragraph's own runs are joined as any other paragraph's. A paragraph that
   * holds paragraphs outside a text box is copied unchanged.
   */
  private String joinAroundTextBoxes(String para) {
    List<String> boxes = new List<String>();
    List<String> pieces = new List<String>();
    Integer pos = 0;
    while (true) {
      Integer s = para.indexOf(TXBX_OPEN, pos);
      if (s < 0) {
        break;
      }
      Integer e = closeOfTextBox(para, s);
      if (e < 0) {
        return para;
      }
      String box = para.substring(s, e);
      if (box.indexOf('{') >= 0) {
        findings.addTags(PLACE_TEXT_BOX, joinedText(box, P_TEXT));
        box = box.replace('{', BRACE_REF);
      }
      pieces.add(para.substring(pos, s));
      pieces.add(BOX_MARK + boxes.size() + BOX_MARK);
      boxes.add(box);
      pos = e;
    }
    pieces.add(para.substring(pos));
    String rest = String.join(pieces, '');
    if (
      boxes.isEmpty() ||
      rest.indexOf('<w:p>', 1) >= 0 ||
      rest.indexOf('<w:p ', 1) >= 0
    ) {
      return para;
    }
    if (rest.indexOf('{') >= 0) {
      rest = joinParagraph(escapeDeletedText(rest));
    }
    for (Integer i = 0; i < boxes.size(); i++) {
      rest = rest.replace(BOX_MARK + i + BOX_MARK, boxes[i]);
    }
    return rest;
  }

  // End (exclusive) of the <w:txbxContent> element starting at s, counting nested ones; -1 if open.
  private static Integer closeOfTextBox(String para, Integer s) {
    Integer depth = 0;
    Integer p = s;
    Integer closeAt = para.indexOf(TXBX_CLOSE, p);
    while (closeAt >= 0) {
      Integer openAt = para.indexOf(TXBX_OPEN, p);
      if (openAt >= 0 && openAt < closeAt) {
        Integer gt = para.indexOf('>', openAt);
        if (para.charAt(gt - 1) != 47) {
          depth++;
        } else if (depth == 0) {
          return gt + 1; // <w:txbxContent/> is empty
        }
        p = gt + 1;
      } else {
        depth--;
        p = closeAt + TXBX_CLOSE.length();
        if (depth == 0) {
          return p;
        }
      }
      closeAt = para.indexOf(TXBX_CLOSE, p);
    }
    return -1;
  }

  // The paragraph with every "{" in its deleted text (<w:delText>) written as &#123;.
  private String escapeDeletedText(String para) {
    if (para.indexOf('<w:delText') < 0) {
      return para;
    }
    List<String> out = new List<String>();
    List<String> texts = new List<String>();
    Integer prev = 0;
    Matcher m = P_DEL_TEXT.matcher(para);
    while (m.find()) {
      String text = m.group(1);
      texts.add(text);
      if (text.indexOf('{') >= 0) {
        out.add(para.substring(prev, m.start(1)));
        out.add(text.replace('{', BRACE_REF));
        prev = m.end(1);
      }
    }
    findings.addTags(PLACE_DELETED_TEXT, String.join(texts, ''));
    if (prev == 0) {
      return para;
    }
    out.add(para.substring(prev));
    return String.join(out, '');
  }

  /**
   * The paragraph with each Word merge field (MERGEFIELD Name, with any switches) replaced by one
   * run whose text is {{Name}}, with the run properties of the field's result. Both forms are
   * read: <w:fldSimple w:instr="…"> and the runs from <w:fldChar w:fldCharType="begin"/> to "end".
   * Fields of other types, merge fields whose name is not a field path, fields inside other fields
   * and fields whose begin, separate or end run also holds text are left as they are.
   */
  private String convertMergeFields(String para) {
    String out = para;
    Integer before = findings.mergeFields.size();
    if (out.contains('<w:fldSimple')) {
      out = convertSimpleFields(out);
    }
    Integer simple = findings.mergeFields.size() - before;
    if (out.contains('<w:fldChar')) {
      out = convertComplexFields(out);
    }
    if (simple > 0 && findings.mergeFields.size() - before > simple) {
      // Both forms in one paragraph: the simple fields were listed first. List the paragraph's
      // tags as they stand in it.
      inParagraphOrder(findings.mergeFields, before, out);
    }
    return out;
  }

  // Reorders tags[from…] (the tags of the merge fields of one paragraph) by where their runs
  // stand in `para`, the converted paragraph.
  private static void inParagraphOrder(
    List<String> tags,
    Integer start,
    String para
  ) {
    List<String> left = new List<String>();
    while (tags.size() > start) {
      left.add(tags.remove(start));
    }
    Integer pos = 0;
    while (!left.isEmpty()) {
      Integer next = -1;
      Integer nextAt = -1;
      for (Integer i = 0; i < left.size(); i++) {
        Integer at = para.indexOf(T_OPEN + left[i] + T_CLOSE, pos);
        if (at >= 0 && (nextAt < 0 || at < nextAt)) {
          next = i;
          nextAt = at;
        }
      }
      if (next < 0) {
        tags.addAll(left);
        return;
      }
      tags.add(left.remove(next));
      pos = nextAt + 1;
    }
  }

  private String convertSimpleFields(String para) {
    List<String> out = new List<String>();
    Integer prev = 0;
    Matcher m = P_FLD_SIMPLE.matcher(para);
    while (m.find()) {
      Matcher instr = P_INSTR_ATTR.matcher(m.group(1));
      String tag = instr.find() ? mergeTag(decodeXml(instr.group(1))) : null;
      if (tag == null) {
        continue;
      }
      out.add(para.substring(prev, m.start()));
      out.add(tagRun(tag, resultRunProperties(m.group(2))));
      prev = m.end();
    }
    if (prev == 0) {
      return para;
    }
    out.add(para.substring(prev));
    return String.join(out, '');
  }

  private String convertComplexFields(String para) {
    List<Integer> starts = new List<Integer>();
    List<Integer> ends = new List<Integer>();
    List<String> bodies = new List<String>();
    Matcher m = P_RUN.matcher(para);
    while (m.find()) {
      starts.add(m.start());
      ends.add(m.end());
      bodies.add(m.group(1));
    }
    // Run indexes to drop, and the new run that takes the place of each field's begin run.
    Set<Integer> drop = new Set<Integer>();
    Map<Integer, String> replace = new Map<Integer, String>();
    Integer depth = 0;
    Integer fieldStart = -1;
    Boolean inResult = false;
    Boolean usable = true;
    List<String> instr = new List<String>();
    List<String> result = new List<String>();
    for (Integer i = 0; i < bodies.size(); i++) {
      String body = bodies[i];
      String kind = fieldCharType(body);
      if (kind == 'begin') {
        depth++;
        if (depth == 1) {
          fieldStart = i;
          inResult = false;
          usable = plainFieldRun(body);
          instr.clear();
          result.clear();
        } else {
          usable = false;
        }
      } else if (kind == 'separate') {
        if (depth == 1) {
          inResult = true;
          usable = usable && plainFieldRun(body);
        }
      } else if (kind == 'end') {
        if (depth == 1) {
          String tag = usable && plainFieldRun(body)
            ? mergeTag(decodeXml(String.join(instr, '')))
            : null;
          if (tag != null) {
            for (Integer j = fieldStart + 1; j <= i; j++) {
              drop.add(j);
            }
            replace.put(fieldStart, tagRun(tag, resultRunProperties(result)));
          }
        }
        depth = Math.max(0, depth - 1);
      } else if (kind == 'mixed') {
        // Fields can't be told apart run by run: leave the paragraph's fields as they are.
        return para;
      } else if (depth == 1) {
        if (inResult) {
          result.add(body);
        } else {
          instr.add(joinedText(body, P_INSTR_TEXT));
        }
      }
    }
    if (replace.isEmpty()) {
      return para;
    }
    List<String> out = new List<String>();
    Integer prev = 0;
    for (Integer i = 0; i < bodies.size(); i++) {
      if (replace.containsKey(i)) {
        out.add(para.substring(prev, starts[i]));
        out.add(replace.get(i));
        prev = ends[i];
      } else if (drop.contains(i)) {
        out.add(para.substring(prev, starts[i]));
        prev = ends[i];
      }
    }
    out.add(para.substring(prev));
    return String.join(out, '');
  }

  // 'begin', 'separate' or 'end' for a run holding one <w:fldChar>, 'mixed' for more, else null.
  private static String fieldCharType(String runBody) {
    Integer at = runBody.indexOf('<w:fldChar');
    if (at < 0) {
      return null;
    }
    if (runBody.indexOf('<w:fldChar', at + 1) >= 0) {
      return 'mixed';
    }
    Integer gt = runBody.indexOf('>', at);
    String element = gt < 0 ? '' : runBody.substring(at, gt);
    for (String kind : new List<String>{ 'begin', 'separate', 'end' }) {
      if (element.contains('w:fldCharType="' + kind + '"')) {
        return kind;
      }
    }
    return 'mixed';
  }

  // True when a begin, separate or end run holds nothing that would be lost with it.
  private static Boolean plainFieldRun(String runBody) {
    return runBody.indexOf('<w:t') < 0 &&
      runBody.indexOf('<w:instrText') < 0 &&
      runBody.indexOf('<w:drawing') < 0 &&
      runBody.indexOf('<w:pict') < 0;
  }

  // {{Name}} for the field code of a merge field whose name is a field path; otherwise null.
  private String mergeTag(String fieldCode) {
    Matcher m = P_MERGEFIELD.matcher(fieldCode == null ? '' : fieldCode);
    if (!m.find()) {
      return null;
    }
    String name = (m.group(1) != null ? m.group(1) : m.group(2)).trim();
    if (!P_FIELD_PATH.matcher(name).matches()) {
      return null;
    }
    String tag = '{{' + name + '}}';
    findings.mergeFields.add(tag);
    return tag;
  }

  // The <w:rPr> of the first run with text in the result runs (or field content), else of the first run.
  private static String resultRunProperties(String fieldContent) {
    List<String> bodies = new List<String>();
    if (fieldContent != null) {
      Matcher m = P_RUN.matcher(fieldContent);
      while (m.find()) {
        bodies.add(m.group(1));
      }
    }
    return resultRunProperties(bodies);
  }

  private static String resultRunProperties(List<String> runBodies) {
    for (String body : runBodies) {
      if (body.indexOf('<w:t') >= 0) {
        return runProperties(body);
      }
    }
    return runBodies.isEmpty() ? '' : runProperties(runBodies[0]);
  }

  // The <w:rPr> element at the start of a run's content, or '' when there is none.
  private static String runProperties(String runBody) {
    Integer s = runBody.indexOf('<w:rPr>');
    if (s < 0) {
      return '';
    }
    // <w:rPrChange> holds its own <w:rPr>, so the element ends at the last </w:rPr>.
    Integer e = runBody.lastIndexOf('</w:rPr>');
    return e < s ? '' : runBody.substring(s, e + '</w:rPr>'.length());
  }

  private static String tagRun(String tag, String runProperties) {
    return '<w:r>' + runProperties + T_OPEN + tag + T_CLOSE + '</w:r>';
  }

  private static String decodeXml(String value) {
    return value.replace('&quot;', '"')
      .replace('&apos;', '\'')
      .replace('&lt;', '<')
      .replace('&gt;', '>')
      .replace('&amp;', '&');
  }

  // The text of the elements p matches (group 1), joined.
  private static String joinedText(String piece, Pattern p) {
    List<String> texts = new List<String>();
    Matcher m = p.matcher(piece);
    while (m.find()) {
      texts.add(m.group(1));
    }
    return String.join(texts, '');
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
