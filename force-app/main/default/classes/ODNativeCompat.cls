/**
 * Finds CSS and helpers that the native renderer (Blob.toPdf, CSS 2.1) cannot draw, so Template
 * Studio can warn at save time. These are warnings, never errors: the in-browser and hosted
 * renderers draw all of them. Every rule was checked against Blob.toPdf in a scratch org.
 * See docs/contracts.md, "Native renderer warnings".
 */
public with sharing class ODNativeCompat {
  public static final String SEVERITY_WARNING = 'warning';
  public static final String SEVERITY_INFO = 'info';
  public static final String SOURCE_HTML = 'html';
  public static final String SOURCE_CSS = 'css';

  /** One unsupported feature in one source, located at its first occurrence. */
  public class Warning implements Comparable {
    @AuraEnabled
    public String message;
    /** 1-based; null for warnings about the whole template. */
    @AuraEnabled
    public Integer line;
    /** 1-based; null for warnings about the whole template. */
    @AuraEnabled
    public Integer column;
    /** `html` (template body) or `css` (the CSS field). */
    @AuraEnabled
    public String source;
    /** Stable key, for example `flexbox` or `qr`. */
    @AuraEnabled
    public String feature;
    /** `warning`, or `info` when the template is unlikely to reach the native renderer. */
    @AuraEnabled
    public String severity;
    /** Occurrences of the feature in this source. */
    @AuraEnabled
    public Integer count;

    /** Source position for sorting; transient so JSON.serialize leaves it out. */
    private transient Integer offset = 0;

    public Warning(
      String feature,
      String message,
      String source,
      String severity
    ) {
      this.feature = feature;
      this.message = message;
      this.source = source;
      this.severity = severity;
      this.count = 1;
    }

    public Integer compareTo(Object other) {
      Warning o = (Warning) other;
      Integer a = rank(source);
      Integer b = rank(o.source);
      if (a != b) {
        return a - b;
      }
      return offset - o.offset;
    }

    public override String toString() {
      String prefix = line == null
        ? ''
        : 'Line ' +
          line +
          ', column ' +
          column +
          (source == SOURCE_CSS ? ' of the CSS' : '') +
          ': ';
      return prefix + message;
    }
  }

  private class Rule {
    String feature;
    Pattern compiled;
    String message;
    /** Selector rules only make sense in style sheets, not in style attributes. */
    Boolean stylesheetOnly;

    Rule(String feature, String regex, String message, Boolean stylesheetOnly) {
      this.feature = feature;
      this.compiled = Pattern.compile(regex);
      this.message = message;
      this.stylesheetOnly = stylesheetOnly;
    }
  }

  /** A range of CSS inside a source: [startIdx, endIdx). */
  private class Region {
    Integer startIdx;
    Integer endIdx;
    Boolean stylesheet;

    Region(Integer startIdx, Integer endIdx, Boolean stylesheet) {
      this.startIdx = startIdx;
      this.endIdx = endIdx;
      this.stylesheet = stylesheet;
    }
  }

  // Group 1 of every pattern is the construct to point at. `(?:^|[^\w-])` keeps a property from
  // matching the end of a longer one (text-transform, grid-template-columns).
  private static final String START = '(?:^|[^\\w-])';

  private static final List<Rule> RULES = new List<Rule>{
    new Rule(
      'flexbox',
      '(?i)' +
        START +
        'display\\s*:\\s*((?:-webkit-|-ms-)?(?:inline-)?flex(?:box)?)(?![\\w-])',
      'display: flex is ignored by the native renderer, so the items stack as blocks. Use a table or floats to place them side by side.',
      false
    ),
    new Rule(
      'grid',
      '(?i)' + START + 'display\\s*:\\s*((?:-ms-)?(?:inline-)?grid)(?![\\w-])',
      'display: grid is ignored by the native renderer, so the items stack as blocks. Use a table for columns.',
      false
    ),
    new Rule(
      'css-variables',
      '(?i)' + START + '(var\\s*\\(\\s*--|--[a-z_][\\w-]*\\s*:)',
      'CSS variables (var(--name)) are ignored by the native renderer, so declarations that use them are dropped. Write the values out.',
      false
    ),
    new Rule(
      'css-math',
      '(?i)' + START + '((?:calc|min|max|clamp)\\s*\\()',
      'calc(), min(), max() and clamp() are ignored by the native renderer, so those declarations are dropped. Use fixed lengths or percentages.',
      false
    ),
    new Rule(
      'units',
      '(?i)(?:^|[\\s:,(/])(-?(?:\\d+\\.?\\d*|\\.\\d+)(?:rem|vh|vw|vmin|vmax))(?![\\w-])',
      'rem, vh, vw, vmin and vmax units are ignored by the native renderer, so those declarations are dropped. Use pt, mm, px, em or %.',
      false
    ),
    new Rule(
      'alpha-colour',
      '(?i)' + START + '((?:rgba|hsla?)\\s*\\(|#[0-9a-f]{8}(?![\\w-]))',
      'rgba(), hsl(), hsla() and 8-digit hex colours are ignored by the native renderer, so those declarations are dropped. Use #rrggbb or rgb().',
      false
    ),
    new Rule(
      'gradient',
      '(?i)' +
        START +
        '((?:-(?:webkit|moz|o)-)?(?:repeating-)?(?:linear|radial|conic)-gradient\\s*\\()',
      'Gradients are not drawn by the native renderer, so the element has no background. Set a plain background-color as well.',
      false
    ),
    new Rule(
      'transform',
      '(?i)' + START + '((?:-(?:webkit|moz|ms|o)-)?transform)\\s*:',
      'transform is ignored by the native renderer, so the element is not rotated, scaled or moved.',
      false
    ),
    new Rule(
      'shadow',
      '(?i)' + START + '((?:-(?:webkit|moz)-)?(?:box|text)-shadow)\\s*:',
      'box-shadow and text-shadow are not drawn by the native renderer.',
      false
    ),
    new Rule(
      'opacity',
      '(?i)' + START + '(opacity)\\s*:',
      'opacity is ignored by the native renderer, so the element is fully opaque.',
      false
    ),
    new Rule(
      'filter',
      '(?i)' + START + '((?:-webkit-)?filter)\\s*:',
      'filter is ignored by the native renderer.',
      false
    ),
    new Rule(
      'border-radius',
      '(?i)' +
        START +
        '((?:-(?:webkit|moz)-)?border(?:-(?:top|bottom)-(?:left|right))?-radius)\\s*:',
      'border-radius is ignored by the native renderer, so corners are square.',
      false
    ),
    new Rule(
      'multi-column',
      '(?i)' +
        START +
        '((?:-(?:webkit|moz)-)?(?:column-count|column-width|columns))\\s*:',
      'Multi-column layout (columns, column-count) is ignored by the native renderer, so the text runs in one column. Use a table for columns.',
      false
    ),
    new Rule(
      'css3-selector',
      '(?i)(:(?:nth-child|nth-of-type|first-of-type|last-child|not)(?![\\w-]))',
      ':nth-child(), :nth-of-type(), :first-of-type, :last-child and :not() never match in the native renderer, so those rules are skipped. Put a class on the elements instead.',
      true
    )
  };

  private static final String QR_MESSAGE = 'The native renderer draws QR codes at a fixed size (4 px a module) and ignores CSS sizes on img.od-qr; values over 213 bytes are left out.';
  private static final String BARCODE_MESSAGE = 'The native renderer draws barcodes at a fixed size (2 px a module, 60 px tall) and ignores CSS sizes on img.od-barcode.';
  private static final String CHART_MESSAGE = 'Charts are drawn by the in-browser renderer and hosted renderer service 1.2.0 or later. The native renderer and older hosted services show them as tables.';

  private static final Pattern HTML_COMMENTS = Pattern.compile(
    '<!--[\\s\\S]*?(?:-->|$)|\\{\\{!--[\\s\\S]*?(?:--\\}\\}|$)|\\{\\{![^}]*(?:\\}\\}|$)'
  );
  private static final Pattern TAG_COMMENTS = Pattern.compile(
    '\\{\\{!--[\\s\\S]*?(?:--\\}\\}|$)|\\{\\{![^}]*(?:\\}\\}|$)'
  );
  private static final Pattern CSS_COMMENTS = Pattern.compile(
    '/\\*[\\s\\S]*?(?:\\*/|$)'
  );
  private static final Pattern STYLE_OPEN = Pattern.compile(
    '(?i)<style\\b[^>]*>'
  );
  private static final Pattern STYLE_ATTR = Pattern.compile(
    '(?i)[\\s"\']style\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')'
  );
  private static final Pattern TAGS = Pattern.compile(
    '\\{\\{(?!!)([^}]*)\\}\\}'
  );
  private static final Pattern HELPER = Pattern.compile(
    '(?:^\\{?~?\\s*|\\(\\s*)(qr|barcode|chart)(?=\\s)'
  );

  /**
   * Warnings for the template body and CSS. `severity` is `warning` or `info` (see
   * severityFor). Each feature is reported once per source, at its first occurrence.
   */
  public static List<Warning> check(
    String bodyHtml,
    String css,
    String severity
  ) {
    String sev = severity == SEVERITY_INFO ? SEVERITY_INFO : SEVERITY_WARNING;
    List<Warning> out = new List<Warning>();
    if (String.isNotBlank(bodyHtml)) {
      // HTML comments only hide whole style blocks and attributes; inside a style block,
      // `<!-- -->` is old-style CSS hiding and the CSS still applies.
      scan(
        SOURCE_HTML,
        bodyHtml,
        htmlRegions(bodyHtml, ranges(HTML_COMMENTS, bodyHtml)),
        ranges(TAG_COMMENTS, bodyHtml),
        sev,
        out
      );
      helpers(bodyHtml, sev, out);
    }
    if (String.isNotBlank(css)) {
      scan(
        SOURCE_CSS,
        css,
        new List<Region>{ new Region(0, css.length(), true) },
        new List<Integer>(),
        sev,
        out
      );
    }
    out.sort();
    return out;
  }

  /**
   * `warning` when server-side generation uses the native renderer by default: the template
   * prefers Native, or no hosted renderer is configured. Otherwise `info`: native is then only a
   * fallback (in-browser engine failure, or a request that asks for Native).
   */
  public static String severityFor(String preferredRenderer) {
    if (
      'Native'.equalsIgnoreCase(preferredRenderer) ||
      !ODSettings.hostedRendererConfigured()
    ) {
      return SEVERITY_WARNING;
    }
    return SEVERITY_INFO;
  }

  // ------------------------------------------------------------------ scanning

  private static void scan(
    String source,
    String text,
    List<Region> regions,
    List<Integer> skip,
    String severity,
    List<Warning> out
  ) {
    if (regions.isEmpty()) {
      return;
    }
    // CSS comments inside the regions are skipped as well.
    List<Integer> ignored = new List<Integer>(skip);
    for (Region r : regions) {
      Matcher m = CSS_COMMENTS.matcher(text);
      m.region(r.startIdx, r.endIdx);
      while (m.find()) {
        ignored.add(m.start());
        ignored.add(m.end());
      }
    }
    for (Rule rule : RULES) {
      Integer first = null;
      Integer count = 0;
      for (Region r : regions) {
        if (rule.stylesheetOnly && !r.stylesheet) {
          continue;
        }
        Matcher m = rule.compiled.matcher(text);
        m.region(r.startIdx, r.endIdx);
        while (m.find()) {
          Integer pos = m.start(1);
          if (inside(ignored, pos)) {
            continue;
          }
          count++;
          if (first == null || pos < first) {
            first = pos;
          }
        }
      }
      if (count > 0) {
        out.add(
          located(
            rule.feature,
            rule.message,
            source,
            severity,
            text,
            first,
            count
          )
        );
      }
    }
  }

  /** `<style>` blocks (style sheets) and `style` attributes, outside comments. */
  private static List<Region> htmlRegions(String html, List<Integer> skip) {
    List<Region> regions = new List<Region>();
    String lower = html.toLowerCase();
    List<Integer> blocks = new List<Integer>();
    Matcher open = STYLE_OPEN.matcher(html);
    Integer fromIdx = 0;
    while (fromIdx < html.length() && open.find(fromIdx)) {
      Integer startIdx = open.end();
      Integer closeIdx = lower.indexOf('</style', startIdx);
      Integer endIdx = closeIdx < 0 ? html.length() : closeIdx;
      if (!inside(skip, open.start())) {
        regions.add(new Region(startIdx, endIdx, true));
        blocks.add(startIdx);
        blocks.add(endIdx);
      }
      fromIdx = endIdx;
    }
    Matcher attr = STYLE_ATTR.matcher(html);
    while (attr.find()) {
      Integer g = attr.start(1) >= 0 ? 1 : 2;
      Integer startIdx = attr.start(g);
      if (inside(skip, startIdx) || inside(blocks, startIdx)) {
        continue;
      }
      regions.add(new Region(startIdx, attr.end(g), false));
    }
    return regions;
  }

  /** `{{qr …}}`, `{{barcode …}}` and `{{chart …}}`, also as subexpressions, outside merge-tag comments. */
  private static void helpers(String html, String severity, List<Warning> out) {
    List<Integer> skip = ranges(TAG_COMMENTS, html);
    Map<String, Integer> firsts = new Map<String, Integer>();
    Map<String, Integer> counts = new Map<String, Integer>();
    Matcher tag = TAGS.matcher(html);
    while (tag.find()) {
      if (inside(skip, tag.start())) {
        continue;
      }
      Matcher h = HELPER.matcher(tag.group(1));
      while (h.find()) {
        String name = h.group(1);
        Integer pos = tag.start(1) + h.start(1);
        if (!firsts.containsKey(name)) {
          firsts.put(name, pos);
          counts.put(name, 0);
        }
        counts.put(name, counts.get(name) + 1);
      }
    }
    if (firsts.containsKey('qr')) {
      out.add(
        located(
          'qr',
          QR_MESSAGE,
          SOURCE_HTML,
          severity,
          html,
          firsts.get('qr'),
          counts.get('qr')
        )
      );
    }
    if (firsts.containsKey('barcode')) {
      out.add(
        located(
          'barcode',
          BARCODE_MESSAGE,
          SOURCE_HTML,
          severity,
          html,
          firsts.get('barcode'),
          counts.get('barcode')
        )
      );
    }
    if (firsts.containsKey('chart')) {
      // Always a warning: Studio can't tell whether the hosted service is recent enough to draw
      // charts (older versions show them as tables, like native).
      out.add(
        located(
          'chart',
          CHART_MESSAGE,
          SOURCE_HTML,
          SEVERITY_WARNING,
          html,
          firsts.get('chart'),
          counts.get('chart')
        )
      );
    }
  }

  // ------------------------------------------------------------------ helpers

  private static Warning located(
    String feature,
    String message,
    String source,
    String severity,
    String text,
    Integer pos,
    Integer count
  ) {
    Warning w = new Warning(feature, message, source, severity);
    w.offset = pos;
    w.count = count;
    String head = text.left(pos);
    w.line = head.countMatches('\n') + 1;
    w.column = pos - head.lastIndexOf('\n');
    return w;
  }

  /** Flat [start, end, start, end, …] list of the pattern's matches. */
  private static List<Integer> ranges(Pattern p, String text) {
    List<Integer> out = new List<Integer>();
    Matcher m = p.matcher(text);
    while (m.find()) {
      out.add(m.start());
      out.add(m.end());
    }
    return out;
  }

  private static Boolean inside(List<Integer> flat, Integer pos) {
    for (Integer i = 0; i + 1 < flat.size(); i += 2) {
      if (pos >= flat[i] && pos < flat[i + 1]) {
        return true;
      }
    }
    return false;
  }

  private static Integer rank(String source) {
    return source == SOURCE_CSS ? 1 : 0;
  }
}
