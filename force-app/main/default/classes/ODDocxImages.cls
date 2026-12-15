/**
 * Picture placeholders in a Word template. A picture in the body whose alt text is
 * {{image <expression> [<alt text>]}} is replaced by the image that the expression gives for the record
 * (a ContentVersion or ContentDocument Id, or a Files URL), in the same box and position. The optional
 * second argument becomes the picture's alt text.
 *
 * ODDocxMerge calls prepare on the normalised parts before compiling, appends source() to the compiled
 * source so the expressions are evaluated in the same render as the document, and calls apply with the
 * rendered values. Files are read in user mode through ODFileImages (PNG, JPEG, GIF and BMP). A picture
 * whose image can't be loaded keeps the template's picture, with a warning.
 */
public with sharing class ODDocxImages {
  /** Most bytes of Files images added to one document (less when the remaining heap can't hold them). */
  public static final Integer MAX_BYTES = 3000000;

  @TestVisible
  private static final String RELS_PART = 'word/_rels/document.xml.rels';
  private static final String CONTENT_TYPES_PART = '[Content_Types].xml';
  private static final String IMAGE_RELATIONSHIP = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
  private static final String RELATIONSHIPS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
  private static final String DRAWING_OPEN = '<w:drawing>';
  private static final String DRAWING_CLOSE = '</w:drawing>';
  private static final String DESCR = 'descr="';
  private static final String EMBED = 'embed="';
  /** The a:ext that holds an SVG picture; Word shows it in place of the blip, so it is removed. */
  private static final String SVG_EXT_URI = '{96DAC541-7B7A-43D3-8B79-37D633B846F1}';
  private static final String KEPT = 'so the template\'s picture was kept.';
  private static final Pattern FILE_ID = Pattern.compile(
    '/sfc/servlet\\.shepherd/(version|document)/download/((?:068|069)[A-Za-z0-9]{12,15})'
  );
  private static final Map<String, String> EXTENSIONS = new Map<String, String>{
    'image/png' => 'png',
    'image/jpeg' => 'jpeg',
    'image/gif' => 'gif',
    'image/bmp' => 'bmp'
  };

  /** One picture to replace, in body order. */
  @TestVisible
  private class Placeholder {
    /** The alt text as typed, for warnings. */
    String tag;
    /** The first argument of the image tag; compiled as {{expression}}. */
    String expression;
    /** The second argument (alt text), written into the alt text as {{alt}}; null when there is none. */
    String alt;
    /** The template's relationship Id, and the new one the drawing points at until apply. */
    String oldId;
    String newId;
  }

  @TestVisible
  private final List<Placeholder> placeholders = new List<Placeholder>();
  /** Placeholders that were skipped (header, repeated block) or whose image could not be loaded. */
  public final List<String> warnings = new List<String>();
  /** The next rIdOd<N> to try; never goes back, so two placeholders never share an Id. */
  private Integer nextId = 1;

  private ODDocxImages() {
  }

  /**
   * Finds the placeholders in `sources` (the normalised parts, in the order of `partNames`, the body
   * first) and rewrites them in place: in the body, the alt text becomes the tag's second argument
   * (or is cleared) and the picture points at a new relationship Id; in headers and footers, and in
   * the body inside {{#each}}, the alt text is kept as typed (as text the compiler does not read) and a
   * warning is added.
   */
  public static ODDocxImages prepare(
    ODDocxPackage pkg,
    List<String> partNames,
    List<String> sources
  ) {
    ODDocxImages images = new ODDocxImages();
    for (Integer i = 0; i < sources.size(); i++) {
      if (sources[i] == null || !sources[i].contains('{{image')) {
        continue;
      }
      sources[i] = partNames[i] == ODDocxPackage.DOCUMENT_PART
        ? images.prepareBody(sources[i], pkg.readText(RELS_PART))
        : images.keepAll(
            sources[i],
            'is in a header or footer, where pictures can\'t be replaced yet, '
          );
    }
    return images;
  }

  /** Number of values that source() appends to the compiled source. */
  public Integer size() {
    return placeholders.size();
  }

  /** The text to append to the joined parts: the separator, then {{expression}}, for each placeholder. */
  public String source(String separator) {
    List<String> out = new List<String>();
    for (Placeholder p : placeholders) {
      out.add(separator + '{{' + p.expression + '}}');
    }
    return String.join(out, '');
  }

  /**
   * Adds the images to `pkg` (word/media/od<N>.<ext>, a relationship in word/_rels/document.xml.rels and
   * a Default content type for a new extension) and returns the merged body. `values` are the rendered
   * expressions, in placeholder order. A replaced picture loses its SVG version, which Word would show
   * instead. A picture whose value is blank, is not a File, or can't be read points at the template's
   * picture again (keeping its SVG version) and adds a warning. A picture the merge left out (a false
   * {{#if}}) loads nothing.
   */
  public String apply(ODDocxPackage pkg, String body, List<String> values) {
    if (placeholders.isEmpty()) {
      return body;
    }
    List<Placeholder> pending = new List<Placeholder>();
    List<String> html = new List<String>();
    for (Integer i = 0; i < placeholders.size(); i++) {
      Placeholder p = placeholders[i];
      if (!body.contains(EMBED + p.newId + '"')) {
        continue;
      }
      String value = unescape(values[i]).trim();
      String url = fileUrl(value);
      if (url == null) {
        warnings.add(
          String.isBlank(value)
            ? 'The picture with alt text ' +
              p.tag +
              ' has no image for this record, ' +
              KEPT
            : 'The picture with alt text ' +
              p.tag +
              ' gets "' +
              value.abbreviate(100) +
              '", which is not an image from Files, ' +
              KEPT
        );
        body = restore(body, p);
        continue;
      }
      pending.add(p);
      html.add('<img src="' + url + '">');
    }
    if (pending.isEmpty()) {
      return body;
    }

    List<String> fileWarnings = new List<String>();
    // One call, so ODFileImages runs its queries once for all pictures.
    List<String> inlined = splitLines(
      ODFileImages.inline(String.join(html, '\n'), fileWarnings, MAX_BYTES)
    );
    for (String w : fileWarnings) {
      warnings.add(w.removeEnd('so it was left out.') + KEPT);
    }

    String rels = pkg.readText(RELS_PART);
    if (rels == null) {
      rels =
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Relationships xmlns="' +
        RELATIONSHIPS_NS +
        '"></Relationships>';
    }
    String types = pkg.readText(CONTENT_TYPES_PART);
    List<String> newRels = new List<String>();
    Map<String, String> targetByData = new Map<String, String>();
    Integer media = 1;
    for (Integer i = 0; i < pending.size(); i++) {
      Placeholder p = pending[i];
      String src = inlined[i].substringBetween('src="', '"');
      if (src == null || !src.startsWith('data:image/')) {
        // ODFileImages said why.
        body = restore(body, p);
        continue;
      }
      String target = targetByData.get(src);
      if (target == null) {
        String mime = src.substringBetween('data:', ';base64,');
        String ext = EXTENSIONS.get(mime);
        while (pkg.hasPart('word/media/od' + media + '.' + ext)) {
          media++;
        }
        target = 'media/od' + media + '.' + ext;
        pkg.putBinary(
          'word/' + target,
          EncodingUtil.base64Decode(src.substringAfter(';base64,'))
        );
        targetByData.put(src, target);
        media++;
        if (
          types != null &&
          !types.toLowerCase().contains('extension="' + ext + '"')
        ) {
          types = types.replace(
            '</Types>',
            '<Default Extension="' +
              ext +
              '" ContentType="' +
              mime +
              '"/></Types>'
          );
        }
      }
      newRels.add(
        '<Relationship Id="' +
          p.newId +
          '" Type="' +
          IMAGE_RELATIONSHIP +
          '" Target="' +
          target +
          '"/>'
      );
      body = removeSvg(body, p.newId);
    }
    if (!newRels.isEmpty()) {
      pkg.putText(
        RELS_PART,
        rels.replace(
          '</Relationships>',
          String.join(newRels, '') + '</Relationships>'
        )
      );
      if (types != null) {
        pkg.putText(CONTENT_TYPES_PART, types);
      }
    }
    return body;
  }

  /** Rewrites the placeholders of the body. Drawings are found with indexOf. */
  private String prepareBody(String xml, String rels) {
    rels = rels == null ? '' : rels;
    List<String> out = new List<String>();
    Integer start = 0;
    Integer depth = 0;
    Integer counted = 0;
    Integer at = xml.indexOf(DRAWING_OPEN);
    while (at >= 0) {
      Integer close = xml.indexOf(DRAWING_CLOSE, at);
      if (close < 0) {
        break;
      }
      Integer finish = close + DRAWING_CLOSE.length();
      String drawing = xml.substring(at, finish);
      String tag = imageTag(drawing);
      if (tag != null) {
        String before = xml.substring(counted, at);
        depth +=
          before.countMatches('{{#each') - before.countMatches('{{/each');
        counted = at;
        out.add(xml.substring(start, at));
        out.add(
          depth > 0
            ? keepAll(
                drawing,
                'is inside a repeated block ({{#each}}), where pictures can\'t be replaced yet, '
              )
            : placeholder(drawing, tag, rels)
        );
        start = finish;
      }
      at = xml.indexOf(DRAWING_OPEN, finish);
    }
    out.add(xml.substring(start));
    return String.join(out, '');
  }

  /** One drawing: its alt text becomes the tag's second argument; its picture gets a new relationship. */
  private String placeholder(String drawing, String tag, String rels) {
    Integer blip = drawing.indexOf('<a:blip ');
    Integer embedAt = blip < 0 ? -1 : drawing.indexOf(EMBED, blip);
    if (embedAt < 0 || embedAt > drawing.indexOf('>', blip)) {
      return keepAll(
        drawing,
        'is not a picture stored in the file, so it can\'t be replaced, '
      );
    }
    String typed = decode(tag).trim();
    String args = typed.substring(7, typed.length() - 2).trim();
    String expression = leadingArgument(args);
    if (expression == null) {
      return drawing;
    }
    Placeholder p = new Placeholder();
    p.tag = typed;
    p.expression = expression;
    p.alt = leadingArgument(args.substring(expression.length()).trim());
    Integer valueStart = embedAt + EMBED.length();
    Integer valueEnd = drawing.indexOf('"', valueStart);
    p.oldId = drawing.substring(valueStart, valueEnd);
    while (rels.contains('"rIdOd' + nextId + '"')) {
      nextId++;
    }
    p.newId = 'rIdOd' + nextId;
    nextId++;
    placeholders.add(p);
    String out =
      drawing.substring(0, valueStart) +
      p.newId +
      drawing.substring(valueEnd);
    return rewriteAlt(out, p.alt == null ? '' : '{{' + p.alt + '}}');
  }

  /** Keeps every image tag in the alt text as typed and adds a warning for each distinct one. */
  private String keepAll(String xml, String place) {
    Integer at = xml.indexOf(DESCR);
    while (at >= 0) {
      Integer valueStart = at + DESCR.length();
      Integer valueEnd = xml.indexOf('"', valueStart);
      if (valueEnd < 0) {
        break;
      }
      String value = xml.substring(valueStart, valueEnd);
      String warning =
        'The picture with alt text ' +
        decode(value).trim() +
        ' ' +
        place +
        KEPT;
      // Word writes the alt text twice per picture (wp:docPr and pic:cNvPr): one warning.
      if (isImageTag(value) && !warnings.contains(warning)) {
        warnings.add(warning);
      }
      at = xml.indexOf(DESCR, valueEnd);
    }
    return rewriteAlt(xml, null);
  }

  /**
   * Rewrites every alt text that is an image tag to `replacement`, or (null) keeps it with "{" written
   * as &#123; so the compiler reads no tag and Word shows the alt text as typed.
   */
  private static String rewriteAlt(String xml, String replacement) {
    List<String> out = new List<String>();
    Integer start = 0;
    Integer at = xml.indexOf(DESCR);
    while (at >= 0) {
      Integer valueStart = at + DESCR.length();
      Integer valueEnd = xml.indexOf('"', valueStart);
      if (valueEnd < 0) {
        break;
      }
      String value = xml.substring(valueStart, valueEnd);
      if (isImageTag(value)) {
        out.add(xml.substring(start, valueStart));
        out.add(
          replacement == null ? value.replace('{', '&#123;') : replacement
        );
        start = valueEnd;
      }
      at = xml.indexOf(DESCR, valueEnd);
    }
    out.add(xml.substring(start));
    return String.join(out, '');
  }

  /**
   * Removes the SVG version of the picture whose blip points at `id`, which Word would show instead of
   * the replaced image. The SVG is an a:ext inside that <a:blip>…</a:blip>.
   */
  private static String removeSvg(String body, String id) {
    Integer embed = body.indexOf(EMBED + id + '"');
    Integer tagEnd = embed < 0 ? -1 : body.indexOf('>', embed);
    if (tagEnd < 0 || body.substring(tagEnd - 1, tagEnd) == '/') {
      return body;
    }
    Integer blipEnd = body.indexOf('</a:blip>', tagEnd);
    Integer uri = body.indexOf(SVG_EXT_URI, tagEnd);
    if (blipEnd < 0 || uri < 0 || uri > blipEnd) {
      return body;
    }
    Integer open = body.lastIndexOf('<a:ext ', uri);
    Integer close = body.indexOf('</a:ext>', uri);
    if (open < tagEnd || close < 0 || close > blipEnd) {
      return body;
    }
    return body.substring(0, open) +
      body.substring(close + '</a:ext>'.length());
  }

  /** The first alt text in the drawing that is an image tag, as written in the XML; null when none. */
  private static String imageTag(String drawing) {
    Integer at = drawing.indexOf(DESCR);
    while (at >= 0) {
      Integer valueStart = at + DESCR.length();
      Integer valueEnd = drawing.indexOf('"', valueStart);
      if (valueEnd < 0) {
        return null;
      }
      String value = drawing.substring(valueStart, valueEnd);
      if (isImageTag(value)) {
        return value;
      }
      at = drawing.indexOf(DESCR, valueEnd);
    }
    return null;
  }

  /** True when the (XML-escaped) alt text is one {{image …}} tag and nothing else. */
  @TestVisible
  private static Boolean isImageTag(String value) {
    if (value == null || !value.contains('{{image')) {
      return false;
    }
    String t = decode(value).trim();
    if (!t.startsWith('{{image') || !t.endsWith('}}')) {
      return false;
    }
    String content = t.substring(2, t.length() - 2);
    return content.length() > 5 &&
      content.substring(5, 6).isWhitespace() &&
      !content.contains('{{') &&
      !content.contains('}}');
  }

  /**
   * The first argument of a {{image …}} tag: a quoted literal, a parenthesised sub-expression or a path.
   * Null when there is none.
   */
  @TestVisible
  private static String firstArgument(String tag) {
    return leadingArgument(tag.substring(7, tag.length() - 2).trim());
  }

  /** The argument at the start of `args` (trimmed); null when there is none. */
  private static String leadingArgument(String args) {
    if (String.isEmpty(args)) {
      return null;
    }
    String first = args.left(1);
    if (first == '"' || first == '\'') {
      Integer closing = args.indexOf(first, 1);
      return closing < 0 ? null : args.substring(0, closing + 1);
    }
    if (first == '(') {
      Integer depth = 0;
      String quote = null;
      for (Integer i = 0; i < args.length(); i++) {
        String c = args.substring(i, i + 1);
        if (quote != null) {
          quote = c == quote ? null : quote;
        } else if (c == '"' || c == '\'') {
          quote = c;
        } else if (c == '(') {
          depth++;
        } else if (c == ')' && --depth == 0) {
          return args.substring(0, i + 1);
        }
      }
      return null;
    }
    Integer space = 0;
    while (
      space < args.length() && !args.substring(space, space + 1).isWhitespace()
    ) {
      space++;
    }
    return args.substring(0, space);
  }

  /** The Files URL for a rendered value: a ContentVersion or ContentDocument Id, or a Files URL. */
  @TestVisible
  private static String fileUrl(String value) {
    if (String.isBlank(value)) {
      return null;
    }
    String v = value.trim();
    if ((v.length() == 15 || v.length() == 18) && v.isAlphanumeric()) {
      if (v.startsWith('068')) {
        return '/sfc/servlet.shepherd/version/download/' + v;
      }
      if (v.startsWith('069')) {
        return '/sfc/servlet.shepherd/document/download/' + v;
      }
      return null;
    }
    Matcher m = FILE_ID.matcher(v);
    if (m.find()) {
      String id = m.group(2);
      if (id.length() == 15 || id.length() == 18) {
        return '/sfc/servlet.shepherd/' + m.group(1) + '/download/' + id;
      }
    }
    return null;
  }

  /** Splits at line feeds with indexOf: the inlined images can be megabytes long. */
  private static List<String> splitLines(String text) {
    List<String> out = new List<String>();
    Integer start = 0;
    Integer at = text.indexOf('\n');
    while (at >= 0) {
      out.add(text.substring(start, at));
      start = at + 1;
      at = text.indexOf('\n', start);
    }
    out.add(text.substring(start));
    return out;
  }

  /** Points the drawing back at the template's picture. */
  private static String restore(String body, Placeholder p) {
    return body.replace(EMBED + p.newId + '"', EMBED + p.oldId + '"');
  }

  /** Decodes an XML attribute value; Word's curly quotes become plain ones. */
  private static String decode(String value) {
    return value.replace('&quot;', '"')
      .replace('&apos;', '\'')
      .replace('&#39;', '\'')
      .replace('&lt;', '<')
      .replace('&gt;', '>')
      .replace('“', '"')
      .replace('”', '"')
      .replace('‘', '\'')
      .replace('’', '\'')
      .replace('&amp;', '&');
  }

  /** Undoes the merge engine's HTML escaping of a value. */
  private static String unescape(String value) {
    return value == null
      ? ''
      : value.replace('&lt;', '<')
          .replace('&gt;', '>')
          .replace('&quot;', '"')
          .replace('&#39;', '\'')
          .replace('&#x27;', '\'')
          .replace('&amp;', '&');
  }
}
