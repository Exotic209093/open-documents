/**
 * Checks a Word template (.docx) and reports each problem in Word terms: the tag, up to 60
 * characters of the document text before it, and the part it is in (Body, Header or Footer),
 * instead of a line and column in word/document.xml. The parts are normalised as ODDocxMerge does
 * (ODDocxNormalizer), compiled one part at a time with ODTemplateCompiler, and the field paths are
 * planned once with ODQueryPlanner, so a finding here is a problem the merge would have. Reads
 * describes only, no records.
 *
 * List<ODDocxLint.Finding> found = ODDocxLint.validate(docxBlob, 'Account');
 */
public with sharing class ODDocxLint {
  /** A field or child list the planner can't load (warning; the value is left blank). */
  public static final String CODE_UNKNOWN_FIELD = 'UNKNOWN_FIELD';
  /** {{#if}}, {{#unless}} or {{#each}} without its end tag (error). */
  public static final String CODE_BLOCK_NOT_CLOSED = 'BLOCK_NOT_CLOSED';
  /** {{/if}}, {{/unless}} or {{/each}} without its opening tag (error). */
  public static final String CODE_BLOCK_NOT_OPENED = 'BLOCK_NOT_OPENED';
  /** A block that opens in one table row or cell and closes outside it (error). */
  public static final String CODE_BLOCK_SPANS_CELLS = 'BLOCK_SPANS_CELLS';
  /** A tag in a text box, tracked deletion, footnote, endnote or comment (warning; kept as typed). */
  public static final String CODE_UNSUPPORTED_PLACE = 'UNSUPPORTED_PLACE';
  /** A {{{ }}} tag, which writes its value unescaped (error). */
  public static final String CODE_RAW_TAG = 'RAW_TAG';
  /** A helper that produces HTML: image (outside a picture's alt text), qr, barcode, chart, lines (error). */
  public static final String CODE_HTML_HELPER = 'HTML_HELPER';
  /** Any other compiler error (error). */
  public static final String CODE_SYNTAX = 'SYNTAX';
  /** A Word merge field (MERGEFIELD) that is read as the tag {{Name}} (info). */
  public static final String CODE_MERGEFIELD_CONVERTED = 'MERGEFIELD_CONVERTED';

  /** Severity of a finding that needs no change, such as MERGEFIELD_CONVERTED. */
  public static final String SEVERITY_INFO = 'info';

  public static final String PART_BODY = 'Body';
  public static final String PART_HEADER = 'Header';
  public static final String PART_FOOTER = 'Footer';

  /** Most characters of document text in Finding.near, and of a tag in Finding.tag. */
  public static final Integer NEAR_LENGTH = 60;
  // How far back to look for text before a tag, in characters of XML.
  private static final Integer NEAR_SCAN = 20000;

  private static final Set<String> HTML_HELPERS = new Set<String>{
    'image',
    'qr',
    'barcode',
    'chart',
    'lines'
  };
  private static final Map<String, String> NOTE_LABELS = new Map<String, String>{
    'word/footnotes.xml' => 'Footnotes',
    'word/endnotes.xml' => 'Endnotes',
    'word/comments.xml' => 'Comments'
  };
  private static final Map<String, String> PLACE_MESSAGES = new Map<String, String>{
    ODDocxNormalizer.PLACE_TEXT_BOX => 'Tags in text boxes are not filled.',
    ODDocxNormalizer.PLACE_DELETED_TEXT => 'Tags in tracked deletions are not filled.',
    ODDocxNormalizer.PLACE_FOOTNOTE => 'Tags in footnotes are not filled.',
    ODDocxNormalizer.PLACE_ENDNOTE => 'Tags in endnotes are not filled.',
    ODDocxNormalizer.PLACE_COMMENT => 'Tags in comments are not filled.'
  };

  /** One problem, worded for the author of the Word file. */
  public class Finding {
    /**
     * 'error' (the merge fails or the file breaks) or 'warning' (ODDocxPackage.SEVERITY_*), or
     * 'info' (SEVERITY_INFO) for a note that needs no change.
     */
    @AuraEnabled
    public String severity;
    /** One of the CODE_* constants. */
    @AuraEnabled
    public String code;
    /** The tag as it stands in the document (at most NEAR_LENGTH characters); null when there is none. */
    @AuraEnabled
    public String tag;
    /** Up to NEAR_LENGTH characters of document text just before the tag; null when not known. */
    @AuraEnabled
    public String near;
    /** Body, Header or Footer; Footnotes, Endnotes or Comments for tags there; null for the whole file. */
    @AuraEnabled
    public String part;
    @AuraEnabled
    public String message;
  }

  /**
   * The problems in the tags of `docx`, a Word template for `rootObject`: per part (body, then
   * headers and footers by name), in document order, then tags in notes and comments, then field
   * warnings no tag explains. Fields are not checked when rootObject is blank. An empty list
   * means the template is valid. Throws ODException when the file is not a Word document
   * (ODDocxPackage.open) or rootObject does not exist (ODQueryPlanner.plan).
   */
  public static List<Finding> validate(Blob docx, String rootObject) {
    ODDocxPackage pkg = ODDocxPackage.open(docx);
    List<PartCheck> parts = new List<PartCheck>();
    Map<String, Set<String>> paths = new Map<String, Set<String>>();
    for (String name : pkg.partNames()) {
      PartCheck pc = new PartCheck(name, pkg.readText(name));
      parts.add(pc);
      Map<String, Set<String>> partPaths = pc.tpl.collectFieldPaths();
      for (String ctx : partPaths.keySet()) {
        if (!paths.containsKey(ctx)) {
          paths.put(ctx, new Set<String>());
        }
        paths.get(ctx).addAll(partPaths.get(ctx));
      }
    }
    List<Finding> unexplained = new List<Finding>();
    if (String.isNotBlank(rootObject)) {
      unexplained = unknownFields(
        ODQueryPlanner.plan(rootObject, paths),
        parts
      );
    }

    List<Finding> out = new List<Finding>();
    for (PartCheck pc : parts) {
      out.addAll(pc.sorted());
      out.addAll(placeFindings(pc.places));
    }
    out.addAll(placeFindings(ODDocxNormalizer.noteFindings(pkg)));
    out.addAll(unexplained);
    return out;
  }

  /**
   * The whole check of a Word template file, for upload, validation and publish: first the package
   * problems of ODDocxPackage.check() as findings (code MACROS, PART_TOO_LARGE, EXTERNAL_LINK, …; part
   * is the zip part name or null; tag and near null). When one of them is an error, the tags are not
   * read and only the package findings are returned; otherwise validate(docx, rootObject) follows.
   */
  public static List<Finding> validateFile(Blob docx, String rootObject) {
    ODDocxPackage pkg = ODDocxPackage.open(docx);
    List<Finding> out = new List<Finding>();
    Boolean blocked = false;
    for (ODDocxPackage.Problem p : pkg.check()) {
      out.add(finding(p.severity, p.code, null, null, p.part, p.message));
      blocked = blocked || p.severity == ODDocxPackage.SEVERITY_ERROR;
    }
    if (!blocked) {
      out.addAll(validate(docx, rootObject));
    }
    return out;
  }

  /** True when one of the findings is an error. */
  public static Boolean hasErrors(List<Finding> findings) {
    for (Finding f : findings) {
      if (f.severity == ODDocxPackage.SEVERITY_ERROR) {
        return true;
      }
    }
    return false;
  }

  /** A finding as one line of text: "<tag>: <message> (<part>)", leaving out what is null. */
  public static String describe(Finding f) {
    return (f.tag == null ? '' : f.tag + ': ') +
      f.message +
      (f.part == null ? '' : ' (' + f.part + ')');
  }

  /**
   * Adds an UNKNOWN_FIELD finding to each tag that uses a path the planner warned about, and
   * returns the warnings no tag explains, without a tag.
   */
  private static List<Finding> unknownFields(
    ODQueryPlanner.Plan plan,
    List<PartCheck> parts
  ) {
    Map<String, ODQueryPlanner.PathWarning> byUse = new Map<String, ODQueryPlanner.PathWarning>();
    Set<String> badLoops = new Set<String>();
    for (ODQueryPlanner.PathWarning pw : plan.pathWarnings) {
      if (pw.isLoop) {
        badLoops.add(pw.context);
      }
    }
    for (ODQueryPlanner.PathWarning pw : plan.pathWarnings) {
      if (pw.isLoop && underBadLoop(pw.context, badLoops)) {
        continue;
      }
      String k = useKey(pw.isLoop, pw.context, pw.isLoop ? null : pw.path);
      if (!byUse.containsKey(k)) {
        byUse.put(k, pw);
      }
    }
    Set<String> explained = new Set<String>();
    for (PartCheck pc : parts) {
      Set<Integer> seen = new Set<Integer>();
      for (ODTemplateCompiler.FieldUse u : pc.tpl.collectFieldUses()) {
        String k = useKey(u.isLoop, u.context, u.path);
        ODQueryPlanner.PathWarning pw = byUse.get(k);
        if (pw == null || u.offset == null || !seen.add(u.offset)) {
          continue;
        }
        explained.add(k);
        pc.add(
          u.offset,
          ODDocxPackage.SEVERITY_WARNING,
          CODE_UNKNOWN_FIELD,
          shortWarning(pw.message)
        );
      }
    }
    List<Finding> rest = new List<Finding>();
    Set<String> messages = new Set<String>();
    for (String k : byUse.keySet()) {
      String message = byUse.get(k).message;
      if (!explained.contains(k) && messages.add(message)) {
        rest.add(
          finding(
            ODDocxPackage.SEVERITY_WARNING,
            CODE_UNKNOWN_FIELD,
            null,
            null,
            null,
            shortWarning(message)
          )
        );
      }
    }
    return rest;
  }

  private static String useKey(Boolean isLoop, String context, String path) {
    return (isLoop ? 'L|' : 'F|') + context + '|' + (path == null ? '' : path);
  }

  /** True when a loop that contains `context` already has a warning. */
  private static Boolean underBadLoop(String context, Set<String> badLoops) {
    Integer dot = context.lastIndexOf('.');
    while (dot > 0) {
      context = context.left(dot);
      if (badLoops.contains(context)) {
        return true;
      }
      dot = context.lastIndexOf('.');
    }
    return false;
  }

  /**
   * A planner warning without the tag it starts with ("{{Foo}}: ") and the closing "It will be
   * blank." or "It will be empty.", which the finding's tag and code already say.
   */
  private static String shortWarning(String message) {
    String m = message;
    if (m.startsWith('{{')) {
      Integer colon = m.indexOf('}}: ');
      if (colon > 0) {
        m = m.substring(colon + 4);
      }
    }
    m = m.removeEnd(' It will be blank.').removeEnd(' It will be empty.');
    return m.left(1).toUpperCase() + m.substring(1);
  }

  /** One UNSUPPORTED_PLACE warning per tag the normaliser found in a place that is not filled. */
  private static List<Finding> placeFindings(
    List<ODDocxNormalizer.Finding> places
  ) {
    List<Finding> out = new List<Finding>();
    if (places == null) {
      return out;
    }
    for (ODDocxNormalizer.Finding p : places) {
      for (String tag : p.tags) {
        out.add(
          finding(
            ODDocxPackage.SEVERITY_WARNING,
            CODE_UNSUPPORTED_PLACE,
            tag.left(NEAR_LENGTH),
            null,
            partLabel(p.part),
            PLACE_MESSAGES.get(p.place)
          )
        );
      }
    }
    return out;
  }

  /** Body, Header or Footer for a mergeable part; Footnotes, Endnotes or Comments for those parts. */
  @TestVisible
  private static String partLabel(String partName) {
    if (partName == null) {
      return null;
    }
    if (NOTE_LABELS.containsKey(partName)) {
      return NOTE_LABELS.get(partName);
    }
    if (partName.startsWith('word/header')) {
      return PART_HEADER;
    }
    return partName.startsWith('word/footer') ? PART_FOOTER : PART_BODY;
  }

  private static Finding finding(
    String severity,
    String code,
    String tag,
    String near,
    String part,
    String message
  ) {
    Finding f = new Finding();
    f.severity = severity;
    f.code = code;
    f.tag = tag;
    f.near = near;
    f.part = part;
    f.message = message;
    return f;
  }

  /** A finding at a tag's offset in its normalised part, for ordering. */
  private class Located implements Comparable {
    Integer offset;
    Integer seq;
    Finding finding;

    public Integer compareTo(Object other) {
      Located o = (Located) other;
      if (offset != o.offset) {
        return offset < o.offset ? -1 : 1;
      }
      return seq - o.seq;
    }
  }

  /** One mergeable part: normalised, compiled and checked. */
  private class PartCheck {
    final String label;
    final String xml;
    final ODTemplateCompiler.Template tpl;
    final List<ODDocxNormalizer.Finding> places;
    final List<Located> found = new List<Located>();

    PartCheck(String name, String partXml) {
      ODDocxNormalizer.Result n = ODDocxNormalizer.normalise(name, partXml);
      label = partLabel(name);
      xml = n.xml == null ? '' : n.xml;
      places = n.findings;
      tpl = ODTemplateCompiler.compile(xml);
      for (ODTemplateCompiler.TemplateError e : tpl.errors) {
        compileError(e);
      }
      checkTags(tpl.nodes);
      if (xml.contains('<w:tc') || xml.contains('<w:tr')) {
        checkCells();
      }
      mergeFields(n.mergeFields);
    }

    /** MERGEFIELD_CONVERTED at each tag a Word merge field became, found in document order. */
    void mergeFields(List<String> tags) {
      if (tags == null) {
        return;
      }
      Integer searchAt = 0;
      for (String tag : tags) {
        Integer at = xml.indexOf(tag, searchAt);
        if (at >= 0) {
          searchAt = at + tag.length();
        } else {
          // Not after the last one found: report it at its first place, not without a tag.
          at = xml.indexOf(tag);
        }
        add(
          at,
          SEVERITY_INFO,
          CODE_MERGEFIELD_CONVERTED,
          'A Word merge field, filled as this tag.'
        );
      }
    }

    void add(Integer offset, String severity, String code, String message) {
      Located l = new Located();
      l.offset = offset;
      l.seq = found.size();
      l.finding = finding(
        severity,
        code,
        tagAt(xml, offset),
        nearText(xml, offset),
        label,
        message
      );
      found.add(l);
    }

    List<Finding> sorted() {
      found.sort();
      List<Finding> out = new List<Finding>();
      for (Located l : found) {
        out.add(l.finding);
      }
      return out;
    }

    /** A compiler error as BLOCK_NOT_CLOSED, BLOCK_NOT_OPENED or SYNTAX at the tag it is about. */
    void compileError(ODTemplateCompiler.TemplateError e) {
      Integer offset = offsetOf(e.line, e.column);
      String m = e.message;
      Integer notClosed = m.indexOf('}} is not closed. Add {{/');
      if (m.startsWith('{{#') && notClosed > 0) {
        add(
          offset,
          ODDocxPackage.SEVERITY_ERROR,
          CODE_BLOCK_NOT_CLOSED,
          'Not closed. ' +
          m.substring(notClosed + '}} is not closed. '.length())
        );
      } else if (
        m.startsWith('{{/') && m.endsWith('}} has no matching opening block')
      ) {
        String name = m.substring(3, m.indexOf('}}'));
        add(
          offset,
          ODDocxPackage.SEVERITY_ERROR,
          CODE_BLOCK_NOT_OPENED,
          'No {{#' + name + '}} opens it.'
        );
      } else if (m.startsWith('Expected {{/') && m.contains('but found {{/')) {
        add(offset, ODDocxPackage.SEVERITY_ERROR, CODE_BLOCK_NOT_CLOSED, m);
      } else {
        add(offset, ODDocxPackage.SEVERITY_ERROR, CODE_SYNTAX, m);
      }
    }

    /** The source offset of a 1-based line and column. */
    Integer offsetOf(Integer line, Integer column) {
      Integer start = 0;
      for (Integer i = 1; i < line && start >= 0; i++) {
        start = xml.indexOf('\n', start);
        start = start < 0 ? -1 : start + 1;
      }
      return Math.max(0, start) + column - 1;
    }

    /** RAW_TAG for {{{ }}} and HTML_HELPER for helpers that produce HTML, through the whole tree. */
    void checkTags(List<ODTemplateCompiler.Node> nodes) {
      if (nodes == null) {
        return;
      }
      for (ODTemplateCompiler.Node n : nodes) {
        if (n.kind == ODTemplateCompiler.NODE_TEXT) {
          continue;
        }
        if (n.kind == ODTemplateCompiler.NODE_RAW) {
          add(
            n.offset,
            ODDocxPackage.SEVERITY_ERROR,
            CODE_RAW_TAG,
            'Use two braces: Word can\'t take {{{ }}}.'
          );
        }
        String helper = htmlHelper(n.expr, n.attr != null);
        if (helper != null) {
          add(
            n.offset,
            ODDocxPackage.SEVERITY_ERROR,
            CODE_HTML_HELPER,
            helper + ' makes HTML, which Word can\'t take.'
          );
        }
        checkTags(n.body);
        checkTags(n.elseBody);
      }
    }

    /**
     * BLOCK_SPANS_CELLS for each block whose opening tag, {{else}} and end tag are not in the same
     * table cell and row, or all outside tables. The parts between them must open and close as
     * many cells and rows as they close and open, never closing one they did not open.
     */
    void checkCells() {
      List<Integer> opens = new List<Integer>();
      List<Integer> marks = new List<Integer>();
      List<Boolean> reported = new List<Boolean>();
      Integer p = xml.indexOf('{{');
      while (p >= 0) {
        String head = xml.mid(p, 3);
        String closer = head == '{{{' ? '}}}' : '}}';
        if (xml.mid(p, 5) == '{{!--') {
          closer = '--}}';
        }
        Integer e = xml.indexOf(closer, p + 2);
        if (e < 0) {
          return;
        }
        Integer tagEnd = e + closer.length();
        String body = xml.substring(p + 2, e)
          .trim()
          .removeStart('~')
          .removeEnd('~')
          .trim();
        if (head == '{{{' || body.startsWith('!')) {
          body = '';
        }
        Integer top = opens.size() - 1;
        Boolean isElse = body == 'else' || body.startsWith('else ');
        Boolean isClose = body.startsWith('/');
        if ((isElse || isClose) && top >= 0) {
          if (!reported[top] && !sameCell(marks[top], p)) {
            reported[top] = true;
            add(
              opens[top],
              ODDocxPackage.SEVERITY_ERROR,
              CODE_BLOCK_SPANS_CELLS,
              'Starts and ends in different table cells.'
            );
          }
          marks[top] = tagEnd;
          if (isClose) {
            opens.remove(top);
            marks.remove(top);
            reported.remove(top);
          }
        } else if (body.startsWith('#')) {
          opens.add(p);
          marks.add(tagEnd);
          reported.add(false);
        }
        p = xml.indexOf('{{', tagEnd);
      }
    }

    /** True when xml between the two offsets neither leaves nor enters a table cell or row. */
    Boolean sameCell(Integer fromIndex, Integer toIndex) {
      if (toIndex <= fromIndex) {
        return true;
      }
      String piece = xml.substring(fromIndex, toIndex);
      return balanced(piece, 'w:tc') && balanced(piece, 'w:tr');
    }
  }

  /** True when every <name> element closed in piece was opened in it, and every one opened is closed. */
  private static Boolean balanced(String piece, String name) {
    String bare = '<' + name + '>';
    String withAttrs = '<' + name + ' ';
    String close = '</' + name + '>';
    Integer depth = 0;
    Integer p = 0;
    Integer o = nextStart(piece, bare, withAttrs, p);
    Integer c = piece.indexOf(close, p);
    while (o >= 0 || c >= 0) {
      if (c < 0 || (o >= 0 && o < c)) {
        depth++;
        p = o + 1;
      } else {
        depth--;
        if (depth < 0) {
          return false;
        }
        p = c + 1;
      }
      o = nextStart(piece, bare, withAttrs, p);
      c = piece.indexOf(close, p);
    }
    return depth == 0;
  }

  // The next start tag written bare or with attributes at or after p; -1 when there is none.
  private static Integer nextStart(
    String piece,
    String bare,
    String withAttrs,
    Integer p
  ) {
    Integer a = piece.indexOf(bare, p);
    Integer b = piece.indexOf(withAttrs, p);
    return a < 0 ? b : (b < 0 ? a : Math.min(a, b));
  }

  /** The first helper in `e` that produces HTML; image is allowed in markup (a picture's alt text). */
  private static String htmlHelper(
    ODTemplateCompiler.Expr e,
    Boolean inMarkup
  ) {
    if (e == null || e.kind != ODTemplateCompiler.EXPR_CALL) {
      return null;
    }
    if (HTML_HELPERS.contains(e.helper) && !(inMarkup && e.helper == 'image')) {
      return e.helper;
    }
    for (ODTemplateCompiler.Expr a : e.args) {
      String found = htmlHelper(a, inMarkup);
      if (found != null) {
        return found;
      }
    }
    return null;
  }

  /**
   * The tag around `offset` (its opening braces or an expression in it), at most NEAR_LENGTH
   * characters; up to the next markup when it is not closed in its run.
   */
  @TestVisible
  private static String tagAt(String xml, Integer offset) {
    Integer s = xml.lastIndexOf('{{', Math.min(offset, xml.length() - 1));
    if (s < 0) {
      return null;
    }
    while (s > 0 && xml.charAt(s - 1) == 123) {
      s--;
    }
    String closer = xml.mid(s, 3) == '{{{' ? '}}}' : '}}';
    Integer e = xml.indexOf(closer, s + 2);
    Integer lt = xml.indexOf('<', s);
    // A tag that is not closed, or not joined into one run, ends where the markup starts.
    String tag = e >= 0 && (lt < 0 || lt > e)
      ? xml.substring(s, e + closer.length())
      : xml.substring(s, lt < 0 ? xml.length() : lt);
    return tag.length() > NEAR_LENGTH ? tag.left(NEAR_LENGTH - 1) + '…' : tag;
  }

  /**
   * Up to NEAR_LENGTH characters of document text before `offset`: the text of <w:t> elements and
   * block tags moved out of their paragraphs, with a space for each paragraph end, tab and line
   * break, white space collapsed and XML escapes decoded. Null when there is none.
   */
  @TestVisible
  private static String nearText(String xml, Integer offset) {
    Integer tagStart = xml.lastIndexOf(
      '{{',
      Math.min(offset, xml.length() - 1)
    );
    Integer pos = tagStart < 0 ? offset : tagStart;
    while (pos > 0 && xml.charAt(pos - 1) == 123) {
      pos--;
    }
    Integer stop = Math.max(0, pos - NEAR_SCAN);
    List<String> pieces = new List<String>();
    Integer length = 0;
    while (pos > stop && length < NEAR_LENGTH + 1) {
      Integer lt = xml.lastIndexOf('<', pos - 1);
      if (lt < stop) {
        break;
      }
      Integer gt = xml.indexOf('>', lt);
      String text = gt >= 0 && gt < pos ? xml.substring(gt + 1, pos) : '';
      String element = xml.mid(lt, 6);
      String piece = '';
      if (element.startsWith('<w:t>') || element.startsWith('<w:t ')) {
        piece = decode(text);
      } else if (text.contains('{{')) {
        piece = ' ' + text.trim() + ' ';
      }
      if (
        element == '</w:p>' ||
        element.startsWith('<w:tab') ||
        element.startsWith('<w:br')
      ) {
        piece += ' ';
      }
      if (piece.length() > 0) {
        pieces.add(piece);
        length += piece.length();
      }
      pos = lt;
    }
    List<String> ordered = new List<String>();
    for (Integer i = pieces.size() - 1; i >= 0; i--) {
      ordered.add(pieces[i]);
    }
    String near = String.join(ordered, '').normalizeSpace();
    if (near.length() > NEAR_LENGTH) {
      near = near.right(NEAR_LENGTH).trim();
    }
    return String.isEmpty(near) ? null : near;
  }

  private static String decode(String text) {
    if (!text.contains('&')) {
      return text;
    }
    return text.replace('&lt;', '<')
      .replace('&gt;', '>')
      .replace('&quot;', '"')
      .replace('&apos;', '\'')
      .replace('&#123;', '{')
      .replace('&amp;', '&');
  }
}
