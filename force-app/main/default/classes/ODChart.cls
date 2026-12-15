/**
 * Charts for {{chart List "type" "LabelField" "ValueField"}} (docs/contracts.md, Charts): a bar,
 * line or pie chart as inline SVG with a hidden fallback table. The in-browser renderer draws the
 * SVG to an image; asTables shows the table instead for renderers that cannot draw SVG.
 * No data access.
 */
public with sharing class ODChart {
  public static final Set<String> TYPES = new Set<String>{
    'bar',
    'line',
    'pie'
  };
  public static final Integer WIDTH = 480;
  public static final Integer HEIGHT = 240;
  /** Rows drawn by a bar or line chart, and by a pie. */
  public static final Integer MAX_POINTS = 50;
  public static final Integer MAX_SLICES = 12;

  /** Start of every chart's SVG; asTables looks for it. */
  public static final String SVG_START = '<svg class="od-chart-svg"';
  private static final String TABLE_HIDDEN = '<table class="od-chart-table" style="display:none">';
  private static final String TABLE_SHOWN = '<table class="od-chart-table">';

  private static final String DEFAULT_COLOR = ODBranding.DEFAULT_PRIMARY;
  private static final Pattern SAFE_COLOR = Pattern.compile(
    '(?i)#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\\(\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*\\)|[a-z]{3,20}'
  );
  private static final List<String> PALETTE = new List<String>{
    '#f28e2b',
    '#59a14f',
    '#e15759',
    '#76b7b2',
    '#edc948',
    '#b07aa1',
    '#ff9da7',
    '#9c755f',
    '#4e79a7',
    '#8cd17d',
    '#bab0ac'
  };
  private static final String TEXT_COLOR = '#444444';
  private static final String GRID_COLOR = '#e5e5e5';
  private static final String AXIS_COLOR = '#999999';

  // Plot area of bar and line charts.
  private static final Integer LEFT = 56;
  private static final Integer RIGHT = 12;
  private static final Integer TOP = 12;
  private static final Integer BOTTOM = 32;
  // Approximate width of one 11 px character, for cutting labels.
  private static final Double CHAR_PX = 6.2;
  // Smallest space per category label, and the share of a slot a bar fills.
  private static final Double LABEL_PX = 48;
  private static final Double BAR_SHARE = 0.7;
  private static final Double ONE = 1;

  /**
   * The chart markup, or '' for no rows (or a pie with no positive value). `labels` and `values`
   * have one entry per row; a null value counts as 0. `loc` formats numbers (null: the running
   * user's locale). Warnings for rows left out are added to `warnings`.
   */
  public static String build(
    String type,
    List<String> labels,
    List<Decimal> values,
    String color,
    ODLocale loc,
    Set<String> warnings
  ) {
    String t = type == null ? '' : type.toLowerCase();
    if (!TYPES.contains(t) || labels == null || labels.isEmpty()) {
      return '';
    }
    Integer max = t == 'pie' ? MAX_SLICES : MAX_POINTS;
    List<String> ls = new List<String>();
    List<Decimal> vs = new List<Decimal>();
    for (Integer i = 0; i < labels.size(); i++) {
      Decimal v = values == null ||
        i >= values.size() ||
        values[i] == null
        ? 0
        : values[i];
      if (t == 'pie' && v <= 0) {
        continue;
      }
      if (ls.size() == max) {
        warnings.add(
          'A ' +
            t +
            ' chart shows at most ' +
            max +
            ' rows, so the rest were left out. Choose them with sortBy and limit.'
        );
        break;
      }
      ls.add(labels[i] == null ? '' : labels[i]);
      vs.add(v);
    }
    if (ls.isEmpty()) {
      return '';
    }
    String main = safeColor(color);
    List<String> name = new List<String>();
    for (Integer i = 0; i < ls.size(); i++) {
      name.add(ls[i] + ' ' + ODMergeEngine.formatNumber(vs[i], loc));
    }
    String body = t == 'pie'
      ? pie(ls, vs, main, loc)
      : axes(t, ls, vs, main, loc);
    List<String> out = new List<String>{
      '<div class="od-chart od-chart-' +
      t +
      '">',
      SVG_START +
      ' xmlns="http://www.w3.org/2000/svg" width="' +
      WIDTH +
      '" height="' +
      HEIGHT +
      '" viewBox="0 0 ' +
      WIDTH +
      ' ' +
      HEIGHT +
      '" font-family="Helvetica, Arial, sans-serif" font-size="11" role="img" aria-label="' +
      esc(t.capitalize() + ' chart: ' + String.join(name, '; ')) +
      '">',
      body,
      '</svg>',
      TABLE_HIDDEN
    };
    for (Integer i = 0; i < ls.size(); i++) {
      out.add(
        '<tr><td>' +
          esc(ls[i]) +
          '</td><td>' +
          esc(ODMergeEngine.formatNumber(vs[i], loc)) +
          '</td></tr>'
      );
    }
    out.add('</table></div>');
    return String.join(out, '');
  }

  /** True when `html` holds a chart's SVG. */
  public static Boolean hasCharts(String html) {
    return html != null && html.contains(SVG_START);
  }

  /** `html` with each chart's SVG removed and its fallback table shown. */
  public static String asTables(String html) {
    if (!hasCharts(html)) {
      return html;
    }
    List<String> parts = new List<String>();
    Integer pos = 0;
    while (true) {
      Integer start = html.indexOf(SVG_START, pos);
      if (start < 0) {
        break;
      }
      Integer close = html.indexOf('</svg>', start);
      if (close < 0) {
        break;
      }
      parts.add(html.substring(pos, start));
      pos = close + '</svg>'.length();
    }
    parts.add(html.substring(pos));
    return String.join(parts, '').replace(TABLE_HIDDEN, TABLE_SHOWN);
  }

  @TestVisible
  private static String safeColor(String color) {
    String c = color == null ? '' : color.trim();
    return SAFE_COLOR.matcher(c).matches() ? c : DEFAULT_COLOR;
  }

  // ------------------------------------------------------------------ bar and line

  private static String axes(
    String type,
    List<String> labels,
    List<Decimal> values,
    String color,
    ODLocale loc
  ) {
    Double lo = 0;
    Double hi = 0;
    for (Decimal v : values) {
      lo = Math.min(lo, v.doubleValue());
      hi = Math.max(hi, v.doubleValue());
    }
    List<Double> scale = niceScale(lo, hi);
    Double min = scale[0];
    Double maxV = scale[1];
    Double step = scale[2];
    Integer pw = WIDTH - LEFT - RIGHT;
    Integer ph = HEIGHT - TOP - BOTTOM;
    Double range = maxV - min;
    List<String> out = new List<String>();

    // Grid lines and tick labels.
    for (Double tick = min; tick <= maxV + step / 2; tick += step) {
      Double y = TOP + ph - (tick - min) / range * ph;
      out.add(
        '<line x1="' +
          LEFT +
          '" y1="' +
          num(y) +
          '" x2="' +
          (WIDTH - RIGHT) +
          '" y2="' +
          num(y) +
          '" stroke="' +
          GRID_COLOR +
          '"/>'
      );
      out.add(
        '<text x="' +
          (LEFT - 6) +
          '" y="' +
          num(y + 4) +
          '" text-anchor="end" fill="' +
          TEXT_COLOR +
          '">' +
          esc(
            ODMergeEngine.formatNumber(
              Decimal.valueOf(tick).setScale(6, System.RoundingMode.HALF_UP),
              loc
            )
          ) +
          '</text>'
      );
    }
    Double zeroY = TOP + ph - (0 - min) / range * ph;

    Integer n = values.size();
    Double slot = (Double) pw / n;
    List<String> points = new List<String>();
    for (Integer i = 0; i < n; i++) {
      Double v = values[i].doubleValue();
      Double y = TOP + ph - (v - min) / range * ph;
      Double cx = LEFT + slot * i + slot / 2;
      if (type == 'bar') {
        Double w = Math.max(ONE, slot * BAR_SHARE);
        out.add(
          '<rect x="' +
            num(cx - w / 2) +
            '" y="' +
            num(Math.min(y, zeroY)) +
            '" width="' +
            num(w) +
            '" height="' +
            num(Math.abs(zeroY - y)) +
            '" fill="' +
            color +
            '"/>'
        );
      } else {
        points.add(num(cx) + ',' + num(y));
      }
    }
    if (type == 'line') {
      out.add(
        '<polyline points="' +
          String.join(points, ' ') +
          '" fill="none" stroke="' +
          color +
          '" stroke-width="2"/>'
      );
      if (n <= 30) {
        for (String p : points) {
          List<String> xy = p.split(',');
          out.add(
            '<circle cx="' +
              xy[0] +
              '" cy="' +
              xy[1] +
              '" r="3" fill="' +
              color +
              '"/>'
          );
        }
      }
    }
    // Axis at zero, drawn over the bars.
    out.add(
      '<line x1="' +
        LEFT +
        '" y1="' +
        num(zeroY) +
        '" x2="' +
        (WIDTH - RIGHT) +
        '" y2="' +
        num(zeroY) +
        '" stroke="' +
        AXIS_COLOR +
        '"/>'
    );

    // Category labels: every k-th, so they don't overlap.
    Integer every = Math.ceil(n / Math.max(ONE, pw / LABEL_PX)).intValue();
    Integer chars = Math.max(3, Math.floor(slot * every / CHAR_PX).intValue());
    for (Integer i = 0; i < n; i += every) {
      out.add(
        '<text x="' +
          num(LEFT + slot * i + slot / 2) +
          '" y="' +
          (HEIGHT -
          BOTTOM +
          16) +
          '" text-anchor="middle" fill="' +
          TEXT_COLOR +
          '">' +
          esc(cut(labels[i], chars)) +
          '</text>'
      );
    }
    return String.join(out, '');
  }

  /** {min, max, step}: a range covering lo..hi (and 0) in 1, 2 or 5 × 10^n steps. */
  @TestVisible
  private static List<Double> niceScale(Double lo, Double hi) {
    Double span = hi - lo;
    if (span <= 0) {
      span = 1;
    }
    Double rough = span / 4;
    Double mag = Math.pow(10, Math.floor(Math.log10(rough)));
    Double norm = rough / mag;
    Double step =
      (norm <= 1 ? 1 : (norm <= 2 ? 2 : (norm <= 5 ? 5 : 10))) * mag;
    Double min = Math.floor(lo / step) * step;
    Double max = Math.ceil(hi / step) * step;
    if (max <= min) {
      max = min + step;
    }
    return new List<Double>{ min, max, step };
  }

  // ------------------------------------------------------------------ pie

  private static String pie(
    List<String> labels,
    List<Decimal> values,
    String color,
    ODLocale loc
  ) {
    Decimal total = 0;
    for (Decimal v : values) {
      total += v;
    }
    Double cx = 120;
    Double cy = 120;
    Double r = 100;
    Double angle = -Math.PI / 2;
    List<String> out = new List<String>();
    Integer legendChars = Math.floor((WIDTH - 266 - 8) / CHAR_PX).intValue();
    for (Integer i = 0; i < values.size(); i++) {
      String fill = i == 0 ? color : PALETTE[Math.mod(i - 1, PALETTE.size())];
      Double share = values[i].doubleValue() / total.doubleValue();
      Double next = angle + share * 2 * Math.PI;
      String arcStart =
        num(cx + r * Math.cos(angle)) +
        ' ' +
        num(cy + r * Math.sin(angle));
      String arcEnd =
        num(cx + r * Math.cos(next)) +
        ' ' +
        num(cy + r * Math.sin(next));
      if (arcStart == arcEnd && share > 0.5) {
        // All or nearly all of the pie: an arc whose ends meet is not drawn, so a circle.
        out.add(
          '<circle cx="' +
            num(cx) +
            '" cy="' +
            num(cy) +
            '" r="' +
            num(r) +
            '" fill="' +
            fill +
            '"/>'
        );
      } else if (arcStart != arcEnd) {
        // A slice too thin to see (its ends meet) is left out of the drawing, not the legend.
        out.add(
          '<path d="M' +
            num(cx) +
            ' ' +
            num(cy) +
            ' L' +
            arcStart +
            ' A' +
            num(r) +
            ' ' +
            num(r) +
            ' 0 ' +
            (share * 2 > 1 ? '1' : '0') +
            ' 1 ' +
            arcEnd +
            ' Z" fill="' +
            fill +
            '" stroke="#ffffff" stroke-width="1"/>'
        );
      }
      angle = next;
      Integer y = 22 + i * 18;
      String pct = ODMergeEngine.formatNumber(
        Decimal.valueOf(share * 100).setScale(1, System.RoundingMode.HALF_UP),
        loc
      );
      out.add(
        '<rect x="250" y="' +
          (y - 9) +
          '" width="10" height="10" fill="' +
          fill +
          '"/><text x="266" y="' +
          y +
          '" fill="' +
          TEXT_COLOR +
          '">' +
          esc(cut(labels[i], legendChars - pct.length() - 3)) +
          ' (' +
          esc(pct) +
          '%)</text>'
      );
    }
    return String.join(out, '');
  }

  // ------------------------------------------------------------------ text

  /** At most `max` characters, ending with … when cut; never splits a surrogate pair. */
  @TestVisible
  private static String cut(String s, Integer max) {
    if (s == null) {
      return '';
    }
    Integer m = Math.max(2, max);
    if (s.codePointCount(0, s.length()) <= m) {
      return s;
    }
    return s.substring(0, s.offsetByCodePoints(0, m - 1)).trim() + '…';
  }

  private static String num(Double d) {
    return Decimal.valueOf(d)
      .setScale(1, System.RoundingMode.HALF_UP)
      .toPlainString();
  }

  private static String esc(String s) {
    return ODMergeEngine.escapeHtml(s);
  }
}
