/**
 * Renders a compiled template against a data tree (Map<String, Object> with lowercase keys,
 * child relationships as List<Object>). Never throws on data: missing values render blank and
 * add a warning. Every {{ }} output is HTML-escaped; {{{ }}} output is sanitised. With
 * Options.xmlText (Word parts) every value is printed as escaped text instead.
 */
public with sharing class ODMergeEngine {
  private static final Set<String> ZERO_DECIMAL_CURRENCIES = new Set<String>{
    'JPY',
    'KRW',
    'VND',
    'CLP',
    'ISK',
    'HUF',
    'XAF',
    'XOF',
    'PYG',
    'UGX',
    'RWF',
    'KMF',
    'GNF',
    'VUV',
    'XPF',
    'BIF',
    'DJF'
  };
  private static final Map<String, String> CURRENCY_SYMBOLS = new Map<String, String>{
    'USD' => '$',
    'EUR' => '€',
    'GBP' => '£',
    'JPY' => '¥',
    'CNY' => '¥',
    'INR' => '₹',
    'AUD' => 'A$',
    'CAD' => 'CA$',
    'NZD' => 'NZ$',
    'CHF' => 'CHF ',
    'SEK' => 'kr ',
    'NOK' => 'kr ',
    'DKK' => 'kr ',
    'ZAR' => 'R',
    'BRL' => 'R$',
    'MXN' => 'MX$',
    'SGD' => 'S$',
    'HKD' => 'HK$',
    'KRW' => '₩',
    'PLN' => 'zł ',
    'ILS' => '₪',
    'TRY' => '₺'
  };

  private static final Pattern DANGEROUS_BLOCK = Pattern.compile(
    '(?is)<(script|style|iframe|object|embed|noscript|template|svg|math)\\b[^>]*>.*?</\\1\\s*>'
  );
  // An unclosed dangerous tag at the end is removed too: the template's own markup could close it.
  // Raw-text elements (textarea, title, xmp and others) would turn the template after them into text.
  private static final Pattern DANGEROUS_TAG = Pattern.compile(
    '(?i)</?(script|style|iframe|object|embed|frame|frameset|applet|base|link|meta|form|noscript|template|svg|math|textarea|title|xmp|plaintext|noembed|noframes)\\b[^>]*(?:>|$)'
  );
  // Comments, doctypes and processing instructions: a value can't hide markup in them.
  private static final Pattern MARKUP_DECL = Pattern.compile(
    '(?s)<!--.*?-->|<[!?][^>]*>'
  );
  // A merged element name: only name characters, so it can't start a comment or end the tag.
  private static final Pattern ELEMENT_NAME = Pattern.compile(
    '[A-Za-z0-9_.:-]*'
  );
  // Browsers start an attribute name after whitespace, "/" or a closing quote.
  private static final Pattern EVENT_ATTR = Pattern.compile(
    '(?i)(?:\\s+|(?<=[/"\']))(?:on[a-z0-9_:-]+|srcdoc|formaction)\\s*=\\s*("[^"]*"|\'[^\']*\'|[^\\s>]+)'
  );
  private static final Pattern URL_ATTR = Pattern.compile(
    '(?i)((?:\\s+|(?<=[/"\']))(href|src|action|xlink:href|background|poster|data|cite|longdesc|usemap|srcset|style)\\s*=\\s*)("[^"]*"|\'[^\']*\'|[^\\s>]+)'
  );
  private static final Integer SANITIZE_PASSES = 8;
  // Most distinct values one per-render number format cache keeps (Renderer.numberText and others).
  private static final Integer FORMAT_CACHE_MAX = 2000;
  // Attribute names that run script; 'on' covers every event attribute.
  private static final List<String> SCRIPT_ATTRS = new List<String>{
    'on',
    'srcdoc',
    'formaction'
  };
  // Elements that run script or change how the markup after them is read.
  private static final List<String> SCRIPT_ELEMENTS = new List<String>{
    'script',
    'style',
    'iframe',
    'frame',
    'object',
    'embed',
    'applet',
    'base',
    'link',
    'meta',
    'form',
    'noscript',
    'noembed',
    'noframes',
    'template',
    'svg',
    'math',
    'textarea',
    'title',
    'xmp',
    'plaintext',
    'portal'
  };
  /** Attributes whose merged value is checked as a URL (docs/contracts.md, Rules). */
  private static final Set<String> URL_ATTRS = new Set<String>{
    'href',
    'src',
    'action',
    'background',
    'xlink:href',
    'poster',
    'data',
    'cite',
    'longdesc',
    'usemap',
    'srcset',
    'codebase',
    'dynsrc',
    'lowsrc',
    'ping'
  };
  private static final List<String> UNSAFE_URL_PARTS = new List<String>{
    'javascript:',
    'vbscript:',
    'livescript:',
    'data:text/html',
    'data:application/xhtml',
    'expression('
  };
  private static final List<String> UNSAFE_STYLE_PARTS = new List<String>{
    'expression(',
    'javascript:',
    'vbscript:',
    'data:text/html',
    '-moz-binding',
    'behavior:'
  };
  private static final Pattern NON_ASCII = Pattern.compile('[^\\x00-\\x7F]');
  /** Control characters XML 1.0 does not allow (tab, line feed and carriage return are allowed). */
  private static final Pattern XML_FORBIDDEN = Pattern.compile(
    '[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]'
  );
  private static final Pattern ENTITY = Pattern.compile(
    '&#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?'
  );
  private static final Pattern CSS_ESCAPE = Pattern.compile(
    '\\\\(?:([0-9a-fA-F]{1,6})\\s?|(.))'
  );
  private static final Pattern CSS_COMMENT = Pattern.compile(
    '(?s)/\\*.*?(?:\\*/|$)'
  );

  private static String cachedDecimalSep;
  private static String cachedDecimalLocale;
  // $User and $Org don't change within a transaction: one query each, as ODBranding does for $Brand.
  // Both queries run in user mode, so the maps are kept for one user (System.runAs in tests).
  private static Map<String, Object> cachedUser;
  private static Map<String, Object> cachedOrg;
  private static Id cachedGlobalsUserId;

  /** Merge output. */
  public class Output {
    public String html;
    public List<String> warnings = new List<String>();
    /** Raw paths that were not found in plain (non-SObject) data. */
    public Set<String> missingPaths = new Set<String>();
  }

  /** Merge options. */
  public class Options {
    public Boolean escape = true;
    public String defaultCurrency;
    /** Requested locale; null (or one without formats) formats in the running user's locale. */
    public ODLocale locale;
    /**
     * Output goes into XML text (a Word part), not HTML. Every value loses the control characters
     * XML forbids and is escaped as text, {{{ }}} included (one warning per tag); image, qr and
     * barcode print nothing (one warning per helper); lines keeps its line breaks as text.
     */
    public Boolean xmlText = false;
  }

  /** Pre-escaped markup produced by helpers such as image and qr. */
  public class SafeHtml {
    public String html;
    public SafeHtml(String html) {
      this.html = html;
    }
  }

  private class Frame {
    Object data;
    // `data` as a map (a record), or null when it isn't one: one instanceof per frame, not per tag.
    Map<String, Object> rec;
    Frame parent;
    Integer index;
    Integer count;
    // The currency this frame's data (or the nearest frame above with one) is in; see frameCurrency.
    String isoCode;
    Frame(Object data, Frame parent, Integer index, Integer count) {
      this.data = data;
      if (data instanceof Map<String, Object>) {
        this.rec = (Map<String, Object>) data;
      }
      this.parent = parent;
      this.index = index;
      this.count = count;
    }
  }

  // ------------------------------------------------------------------ public API

  public static Output render(
    ODTemplateCompiler.Template tpl,
    Map<String, Object> data
  ) {
    return render(tpl, data, null, null);
  }

  public static Output render(
    ODTemplateCompiler.Template tpl,
    Map<String, Object> data,
    Map<String, Object> globals,
    Options opts
  ) {
    Renderer r = new Renderer(
      globals == null ? new Map<String, Object>() : globals,
      opts == null ? new Options() : opts
    );
    r.run(
      tpl.nodes,
      new Frame(
        data == null ? new Map<String, Object>() : data,
        null,
        null,
        null
      )
    );
    Output o = new Output();
    o.html = String.join(r.out, '');
    o.warnings.addAll(r.warnings);
    o.missingPaths = r.missing;
    for (String p : r.missing) {
      o.warnings.add(
        '{{' + p + '}} has no value in the data, so it was left blank.'
      );
    }
    return o;
  }

  /**
   * Values for the $ variables the template uses: $Org, $User, $Brand, $Today, $Now, $Locale,
   * $Language. Only the ones in `used` are loaded (each costs at most one query per transaction).
   */
  public static Map<String, Object> defaultGlobals(Set<String> used) {
    return defaultGlobals(used, null);
  }

  /** As defaultGlobals(used), with $Locale and $Language from the request's locale when given. */
  public static Map<String, Object> defaultGlobals(
    Set<String> used,
    ODLocale locale
  ) {
    Map<String, Object> g = new Map<String, Object>();
    if (used == null || used.isEmpty()) {
      return g;
    }
    if (used.contains('locale')) {
      g.put('locale', locale == null ? ODLocale.userLocale() : locale.code);
    }
    if (used.contains('language')) {
      g.put(
        'language',
        locale == null ? ODLocale.userLanguage() : locale.language
      );
    }
    if (used.contains('today')) {
      g.put('today', Date.today());
    }
    if (used.contains('now')) {
      g.put('now', Datetime.now());
    }
    if (used.contains('brand')) {
      g.put('brand', ODBranding.get().toMap());
    }
    if (used.contains('user')) {
      g.put('user', loadUser());
    }
    if (used.contains('org')) {
      g.put('org', loadOrg());
    }
    return g;
  }

  private static Map<String, Object> loadUser() {
    checkGlobalsUser();
    if (cachedUser == null) {
      cachedUser = queryUser();
    }
    return cachedUser.clone();
  }

  private static Map<String, Object> loadOrg() {
    checkGlobalsUser();
    if (cachedOrg == null) {
      cachedOrg = queryOrg();
    }
    return cachedOrg.clone();
  }

  private static void checkGlobalsUser() {
    Id uid = UserInfo.getUserId();
    if (cachedGlobalsUserId != uid) {
      resetGlobalsCache();
      cachedGlobalsUserId = uid;
    }
  }

  @TestVisible
  private static void resetGlobalsCache() {
    cachedUser = null;
    cachedOrg = null;
    cachedGlobalsUserId = null;
  }

  private static Map<String, Object> queryUser() {
    Map<String, Object> m = new Map<String, Object>{
      'name' => UserInfo.getName(),
      'firstname' => UserInfo.getFirstName(),
      'lastname' => UserInfo.getLastName(),
      'email' => UserInfo.getUserEmail(),
      'id' => UserInfo.getUserId()
    };
    try {
      Id uid = UserInfo.getUserId();
      List<User> us = [
        SELECT Title, Phone, CompanyName
        FROM User
        WHERE Id = :uid
        WITH USER_MODE
        LIMIT 1
      ];
      if (!us.isEmpty()) {
        m.put('title', us[0].Title);
        m.put('phone', us[0].Phone);
        m.put('companyname', us[0].CompanyName);
      }
    } catch (Exception e) {
      m.put('title', null);
    }
    return m;
  }

  private static Map<String, Object> queryOrg() {
    Map<String, Object> m = new Map<String, Object>{
      'name' => UserInfo.getOrganizationName(),
      'id' => UserInfo.getOrganizationId()
    };
    try {
      List<Organization> orgs = [
        SELECT Name, Street, City, State, PostalCode, Country, Phone
        FROM Organization
        WITH USER_MODE
        LIMIT 1
      ];
      if (!orgs.isEmpty()) {
        Organization o = orgs[0];
        m.put('name', o.Name);
        m.put('street', o.Street);
        m.put('city', o.City);
        m.put('state', o.State);
        m.put('postalcode', o.PostalCode);
        m.put('country', o.Country);
        m.put('phone', o.Phone);
      }
    } catch (Exception e) {
      m.put('street', null);
    }
    return m;
  }

  // ------------------------------------------------------------------ escaping and sanitising

  /** Escapes & < > " ' for HTML text and attribute values. */
  public static String escapeHtml(String s) {
    // Hot path (once per merged value): a null check is cheaper than String.isEmpty, and an
    // empty string passes through containsAny unchanged.
    if (s == null) {
      return '';
    }
    if (!s.containsAny('&<>"\'')) {
      return s;
    }
    return s.replace('&', '&amp;')
      .replace('<', '&lt;')
      .replace('>', '&gt;')
      .replace('"', '&quot;')
      .replace('\'', '&#39;');
  }

  /**
   * Sanitises rich text for {{{ }}} and email bodies: removes script, style, iframe, object (and
   * similar) tags, on*, srcdoc and formaction attributes, and unsafe URLs and styles. The passes
   * repeat until the output stops changing, so removing one piece can't assemble another.
   */
  public static String sanitizeHtml(String s) {
    if (String.isEmpty(s)) {
      return '';
    }
    if (!s.contains('<')) {
      return s;
    }
    String out = s;
    for (Integer i = 0; i < SANITIZE_PASSES; i++) {
      String next = sanitizePass(out);
      if (next.equals(out)) {
        return closeOpenMarkup(out);
      }
      out = next;
    }
    // Still changing after every pass: keep the text, drop the markup.
    return escapeHtml(out);
  }

  /**
   * Escapes every "<" that doesn't start a whole tag (ODTemplateCompiler.WHOLE_TAG), so the
   * output always ends as text. An unclosed tag or attribute quote could otherwise take in the
   * template's markup after the value, which the compiler reads as if the value weren't there.
   */
  private static String closeOpenMarkup(String s) {
    Integer lt = s.indexOf('<');
    if (lt < 0) {
      return s;
    }
    Matcher m = ODTemplateCompiler.WHOLE_TAG.matcher(s);
    Integer n = s.length();
    List<String> parts = new List<String>();
    Integer last = 0;
    while (lt >= 0) {
      m.region(lt, n);
      if (m.lookingAt()) {
        lt = s.indexOf('<', m.end());
      } else {
        parts.add(s.substring(last, lt));
        parts.add('&lt;');
        last = lt + 1;
        lt = s.indexOf('<', last);
      }
    }
    if (parts.isEmpty()) {
      return s;
    }
    parts.add(s.substring(last));
    return String.join(parts, '');
  }

  private static String sanitizePass(String s) {
    String out = DANGEROUS_BLOCK.matcher(s).replaceAll('');
    out = MARKUP_DECL.matcher(out).replaceAll('');
    out = DANGEROUS_TAG.matcher(out).replaceAll('');
    out = EVENT_ATTR.matcher(out).replaceAll('');
    Matcher m = URL_ATTR.matcher(out);
    List<String> parts = new List<String>();
    Integer last = 0;
    Boolean changed = false;
    while (m.find()) {
      String value = unquote(m.group(3));
      Boolean unsafe = m.group(2).equalsIgnoreCase('style')
        ? isUnsafeStyle(value)
        : isUnsafeUrl(value);
      if (unsafe) {
        parts.add(out.substring(last, m.start()));
        parts.add(m.group(1) + '"#"');
        last = m.end();
        changed = true;
      }
    }
    if (!changed) {
      return out;
    }
    parts.add(out.substring(last));
    return String.join(parts, '');
  }

  private static String unquote(String raw) {
    if (
      raw.length() >= 2 &&
      (raw.startsWith('"') || raw.startsWith('\'')) &&
      raw.endsWith(raw.left(1))
    ) {
      return raw.substring(1, raw.length() - 1);
    }
    return raw;
  }

  /**
   * True when a URL attribute value could run script: javascript:, vbscript: or an HTML data:
   * URL anywhere, after decoding character references and removing whitespace and controls.
   */
  private static Boolean isUnsafeUrl(String raw) {
    if (String.isEmpty(raw)) {
      return false;
    }
    String v = raw.contains('&') ? decodeEntities(raw) : raw;
    return containsAny(squash(v), UNSAFE_URL_PARTS);
  }

  /**
   * True when a style value could run script, after decoding character references and CSS
   * escapes and removing comments, whitespace and controls.
   */
  private static Boolean isUnsafeStyle(String raw) {
    if (String.isEmpty(raw)) {
      return false;
    }
    String v = raw.contains('&') ? decodeEntities(raw) : raw;
    if (v.contains('\\')) {
      v = decodeCssEscapes(v);
    }
    if (v.contains('/*')) {
      v = CSS_COMMENT.matcher(v).replaceAll('');
    }
    return containsAny(squash(v), UNSAFE_STYLE_PARTS);
  }

  private static String squash(String v) {
    return v.replaceAll('[\\s\\u0000-\\u001F\\u007F]', '').toLowerCase();
  }

  private static Boolean containsAny(String v, List<String> parts) {
    for (String p : parts) {
      if (v.contains(p)) {
        return true;
      }
    }
    return false;
  }

  private static String decodeCssEscapes(String s) {
    Matcher m = CSS_ESCAPE.matcher(s);
    List<String> parts = new List<String>();
    Integer last = 0;
    while (m.find()) {
      parts.add(s.substring(last, m.start()));
      if (m.group(1) != null) {
        parts.add(fromCode(hexToInt(m.group(1)), ''));
      } else {
        parts.add(m.group(2));
      }
      last = m.end();
    }
    parts.add(s.substring(last));
    return String.join(parts, '');
  }

  private static String decodeEntities(String s) {
    Matcher m = ENTITY.matcher(s);
    List<String> parts = new List<String>();
    Integer last = 0;
    while (m.find()) {
      parts.add(s.substring(last, m.start()));
      Integer code;
      try {
        code = m.group(1) != null
          ? hexToInt(m.group(1))
          : Integer.valueOf(m.group(2));
      } catch (Exception e) {
        code = null;
      }
      parts.add(fromCode(code, m.group(0)));
      last = m.end();
    }
    parts.add(s.substring(last));
    return String.join(parts, '')
      .replace('&colon;', ':')
      .replace('&Tab;', '')
      .replace('&NewLine;', '');
  }

  // The character for a code point, or `fallback` when it isn't one.
  private static String fromCode(Integer code, String fallback) {
    if (code == null || code < 0 || code > 1114111) {
      return fallback;
    }
    try {
      return String.fromCharArray(new List<Integer>{ code });
    } catch (Exception e) {
      return fallback;
    }
  }

  /**
   * Escapes a value for an attribute. In an unquoted value (`quote` empty) whitespace, = and `
   * are escaped too, so the value can't end the attribute or start another.
   */
  private static String escapeAttr(String s, String quote) {
    String e = escapeHtml(s);
    if (String.isNotEmpty(quote) || String.isEmpty(e)) {
      return e;
    }
    return e.replace(' ', '&#32;')
      .replace('\t', '&#9;')
      .replace('\n', '&#10;')
      .replace('\r', '&#13;')
      .replace('\f', '&#12;')
      .replace('=', '&#61;')
      .replace('`', '&#96;')
      .replace('/', '&#47;');
  }

  /**
   * True when a merged element or attribute name starts with one of `names`, or is the start of
   * one (template text after the tag could complete it).
   */
  private static Boolean isNamePart(String name, List<String> names) {
    String v = name == null ? '' : name.trim().toLowerCase();
    if (v == '') {
      return false;
    }
    for (String p : names) {
      if (v.startsWith(p) || p.startsWith(v)) {
        return true;
      }
    }
    return false;
  }

  // True for an attribute (or style element) whose merged values are checked with the value so far.
  private static Boolean checksValue(String attr) {
    return attr != null &&
      (attr == '*' ||
      attr == 'style' ||
      URL_ATTRS.contains(attr));
  }

  private static Integer hexToInt(String hex) {
    Integer v = 0;
    String digits = '0123456789abcdef';
    for (String c : hex.toLowerCase().split('')) {
      v = v * 16 + digits.indexOf(c);
    }
    return v;
  }

  // ------------------------------------------------------------------ formatting

  /** The running user's decimal separator ("." or ","). */
  public static String decimalSeparator() {
    String locale = UserInfo.getLocale();
    if (cachedDecimalSep == null || cachedDecimalLocale != locale) {
      cachedDecimalLocale = locale;
      String s = (1.5).format();
      cachedDecimalSep = s.length() >= 2 ? s.mid(s.length() - 2, 1) : '.';
    }
    return cachedDecimalSep;
  }

  /** Fixed decimals with the user's locale grouping. */
  public static String formatFixed(Decimal d, Integer scale) {
    return fixed(d, scale, decimalSeparator());
  }

  /** Fixed decimals in the given locale; null formats in the user's locale. */
  public static String formatFixed(Decimal d, Integer scale, ODLocale loc) {
    return hasFormats(loc) ? loc.fixed(d, scale) : formatFixed(d, scale);
  }

  /** A number like Decimal.format() (at most 3 decimals) in the given locale. */
  public static String formatNumber(Decimal d, ODLocale loc) {
    if (hasFormats(loc)) {
      return loc.number(d);
    }
    return d == null ? '' : d.format();
  }

  private static Boolean hasFormats(ODLocale loc) {
    return loc != null && loc.formats;
  }

  // Hot path: one Decimal.format() call, then pad the decimals that format() drops.
  private static String fixed(Decimal d, Integer scale, String sep) {
    if (d == null) {
      return '';
    }
    Integer sc = scale == null || scale < 0 ? 0 : scale;
    Decimal r = d.setScale(sc, System.RoundingMode.HALF_UP);
    if (sc > 3) {
      return slowFixed(r, sc, sep);
    }
    String s = r.format();
    if (sc == 0) {
      return s;
    }
    Integer p = s.lastIndexOf(sep);
    Integer have = p < 0 ? 0 : s.length() - p - 1;
    if (have == sc) {
      return s;
    }
    return (p < 0 ? s + sep : s) + '000'.left(sc - have);
  }

  private static String slowFixed(Decimal r, Integer sc, String sep) {
    Boolean neg = r < 0;
    Decimal a = r.abs();
    Decimal whole = a.setScale(0, System.RoundingMode.DOWN);
    String frac = String.valueOf(a - whole)
      .substringAfter('.')
      .rightPad(sc, '0')
      .left(sc);
    return (neg ? '-' : '') + whole.format() + sep + frac;
  }

  public static String formatCurrency(Decimal d, String isoCode) {
    return formatCurrency(d, isoCode, null);
  }

  /** Currency in the given locale; null formats in the user's locale. */
  public static String formatCurrency(Decimal d, String isoCode, ODLocale loc) {
    return currencyText(
      d,
      String.isBlank(isoCode) ? UserInfo.getDefaultCurrency() : isoCode,
      decimalSeparator(),
      hasFormats(loc) ? loc : null
    );
  }

  /** A currency code in upper case, with its decimal places and symbol (null: none known). */
  private class CurrencyCode {
    String iso;
    Integer places;
    String symbol;
  }

  // Currency code as given => CurrencyCode, worked out once per transaction instead of per value.
  private static Map<String, CurrencyCode> currencyCodes = new Map<String, CurrencyCode>();

  private static CurrencyCode currencyCode(String isoCode) {
    CurrencyCode cc = currencyCodes.get(isoCode);
    if (cc == null) {
      cc = new CurrencyCode();
      cc.iso = isoCode.toUpperCase();
      cc.places = ZERO_DECIMAL_CURRENCIES.contains(cc.iso) ? 0 : 2;
      cc.symbol = CURRENCY_SYMBOLS.get(cc.iso);
      currencyCodes.put(isoCode, cc);
    }
    return cc;
  }

  // loc null: the user's locale (separator `sep`); otherwise the locale's layout.
  private static String currencyText(
    Decimal d,
    String isoCode,
    String sep,
    ODLocale loc
  ) {
    if (d == null) {
      return '';
    }
    CurrencyCode cc = currencyCode(isoCode);
    String iso = cc.iso;
    Integer places = cc.places;
    String num = loc == null
      ? fixed(d.abs(), places, sep)
      : loc.fixed(d.abs(), places);
    String sym = cc.symbol;
    String s;
    if (sym == null) {
      s = iso + ' ' + num;
    } else if (loc != null) {
      s = loc.placeSymbol(num, sym);
    } else if (sep == ',') {
      s = num + ' ' + sym.trim();
    } else {
      s = sym + num;
    }
    return d < 0 ? '-' + s : s;
  }

  public static String formatPercent(Decimal d, Integer scale) {
    return formatPercent(d, scale, null);
  }

  /** Percent in the given locale; null formats in the user's locale. */
  public static String formatPercent(Decimal d, Integer scale, ODLocale loc) {
    return percentText(
      d,
      scale,
      decimalSeparator(),
      hasFormats(loc) ? loc : null
    );
  }

  private static String percentText(
    Decimal d,
    Integer scale,
    String sep,
    ODLocale loc
  ) {
    if (d == null) {
      return '';
    }
    if (loc != null) {
      return (scale == null ? loc.number(d) : loc.fixed(d, scale)) + '%';
    }
    return (scale == null ? d.format() : fixed(d, scale, sep)) + '%';
  }

  public static String formatDate(Object v, String pattern) {
    return formatDate(v, pattern, null);
  }

  /** Date or datetime in the given locale; null formats in the user's locale. */
  public static String formatDate(Object v, String pattern, ODLocale loc) {
    if (hasFormats(loc)) {
      if (v instanceof String) {
        Object parsed = parseDateString((String) v);
        return parsed == null ? (String) v : loc.formatDate(parsed, pattern);
      }
      return loc.formatDate(v, pattern);
    }
    if (v == null) {
      return '';
    }
    Object val = v;
    if (val instanceof String) {
      val = parseDateString((String) val);
      if (val == null) {
        return (String) v;
      }
    }
    // Date first: a Date value also passes "instanceof Datetime".
    if (val instanceof Date) {
      Date d = (Date) val;
      if (String.isBlank(pattern)) {
        return d.format();
      }
      return Datetime.newInstance(d, Time.newInstance(0, 0, 0, 0))
        .format(pattern);
    }
    if (val instanceof Datetime) {
      Datetime dt = (Datetime) val;
      return String.isBlank(pattern) ? dt.format() : dt.format(pattern);
    }
    return String.valueOf(v);
  }

  private static Object parseDateString(String s) {
    String t = s.trim();
    try {
      if (t.length() == 10) {
        return Date.valueOf(t);
      }
      if (t.length() > 10 && t.mid(10, 1) == 'T') {
        return (Datetime) JSON.deserialize('"' + t + '"', Datetime.class);
      }
    } catch (Exception e) {
      return null;
    }
    return null;
  }

  public static Decimal toDecimal(Object v) {
    if (v == null) {
      return null;
    }
    if (v instanceof Decimal) {
      return (Decimal) v;
    }
    if (v instanceof Integer) {
      return Decimal.valueOf((Integer) v);
    }
    if (v instanceof Long) {
      return Decimal.valueOf((Long) v);
    }
    if (v instanceof Double) {
      return Decimal.valueOf((Double) v);
    }
    if (v instanceof String) {
      try {
        return Decimal.valueOf(((String) v).trim());
      } catch (Exception e) {
        return null;
      }
    }
    return null;
  }

  public static Boolean truthy(Object v) {
    if (v == null) {
      return false;
    }
    // String first: the commonest value in an {{#if}}.
    if (v instanceof String) {
      return String.isNotBlank((String) v);
    }
    if (v instanceof Boolean) {
      return (Boolean) v;
    }
    if (v instanceof List<Object>) {
      return !((List<Object>) v).isEmpty();
    }
    if (
      v instanceof Decimal ||
      v instanceof Integer ||
      v instanceof Long ||
      v instanceof Double
    ) {
      return toDecimal(v) != 0;
    }
    if (v instanceof SafeHtml) {
      return String.isNotBlank(((SafeHtml) v).html);
    }
    return true;
  }

  // ------------------------------------------------------------------ renderer

  private class Renderer {
    List<String> out = new List<String>();
    Set<String> warnings = new Set<String>();
    Set<String> missing = new Set<String>();
    Map<String, Object> globals;
    Options opts;
    Integer qrCounter = 0;
    Integer barcodeCounter = 0;
    Boolean lastSafe = false;
    // Set by evalPath: SObject type and field of the last resolved value.
    String lastType;
    String lastField;
    Map<String, Object> lastContainer;
    // Per-render caches: locale separator, default currency and formatted dates.
    String sep;
    String defaultCurrency;
    Map<String, Map<Object, String>> dateCache = new Map<String, Map<Object, String>>();
    // Per-render caches of formatted numbers (#276): the locale and separator are fixed for the
    // render, so the text depends only on the value. Keys are the values themselves, which Apex
    // compares by type and scale (10.5 and 10.50 are different keys), so a hit is always exact.
    // Each map stops growing at FORMAT_CACHE_MAX entries to bound the heap.
    Map<Object, String> numberText = new Map<Object, String>();
    Map<String, Map<Object, String>> currencyCache = new Map<String, Map<Object, String>>();
    Map<Integer, Map<Object, String>> fixedCache = new Map<Integer, Map<Object, String>>();
    // Requested locale with its own formats; null formats in the running user's locale.
    ODLocale loc;
    // The checked attribute value (or style element) being rendered, as rendered so far: template
    // text and merged values, not shortened (see inTag).
    String attrSoFar = '';

    Renderer(Map<String, Object> globals, Options opts) {
      this.globals = globals;
      this.opts = opts;
      this.loc = hasFormats(opts.locale) ? opts.locale : null;
      this.sep = decimalSeparator();
      this.defaultCurrency = String.isBlank(opts.defaultCurrency)
        ? UserInfo.getDefaultCurrency()
        : opts.defaultCurrency;
    }

    String dateText(Object v, String pattern) {
      String key = pattern == null ? '' : pattern;
      Map<Object, String> byValue = dateCache.get(key);
      if (byValue == null) {
        byValue = new Map<Object, String>();
        dateCache.put(key, byValue);
      }
      String s = byValue.get(v);
      if (s == null) {
        s = formatDate(v, pattern, loc);
        byValue.put(v, s);
      }
      return s;
    }

    /**
     * Currency text for `d` (not null) in `iso` (blank: the default currency), cached per render,
     * so the blank check runs once per code, not once per value.
     */
    String currencyCached(Decimal d, String iso) {
      String key = iso == null ? '' : iso;
      Map<Object, String> byValue = currencyCache.get(key);
      if (byValue == null) {
        byValue = new Map<Object, String>();
        currencyCache.put(key, byValue);
      }
      String s = byValue.get(d);
      if (s == null) {
        s = currencyText(
          d,
          String.isBlank(iso) ? defaultCurrency : iso,
          sep,
          loc
        );
        if (byValue.size() < FORMAT_CACHE_MAX) {
          byValue.put(d, s);
        }
      }
      return s;
    }

    /** `d` (not null) with `scale` decimals, cached per render. */
    String fixedCached(Decimal d, Integer scale) {
      Map<Object, String> byValue = fixedCache.get(scale);
      if (byValue == null) {
        byValue = new Map<Object, String>();
        fixedCache.put(scale, byValue);
      }
      String s = byValue.get(d);
      if (s == null) {
        s = loc != null ? loc.fixed(d, scale) : fixed(d, scale, sep);
        if (byValue.size() < FORMAT_CACHE_MAX) {
          byValue.put(d, s);
        }
      }
      return s;
    }

    /** A number (Decimal, Integer, Long or Double) as text, cached per render. */
    String numberCached(Object v) {
      String s = numberText.get(v);
      if (s == null) {
        Decimal d = v instanceof Decimal ? (Decimal) v : toDecimal(v);
        s = loc == null ? d.format() : loc.number(d);
        if (numberText.size() < FORMAT_CACHE_MAX) {
          numberText.put(v, s);
        }
      }
      return s;
    }

    void run(List<ODTemplateCompiler.Node> nodes, Frame f) {
      if (nodes == null) {
        return;
      }
      for (ODTemplateCompiler.Node n : nodes) {
        Integer k = n.kind;
        if (k == ODTemplateCompiler.NODE_TEXT) {
          out.add(n.text);
          String at = n.attr;
          if (at == null || !checksValue(at)) {
            attrSoFar = '';
          } else if (n.attrReset == true) {
            attrSoFar = n.attrText;
          } else {
            attrSoFar += n.attrText;
          }
        } else if (k == ODTemplateCompiler.NODE_VAR) {
          String s = display(n.expr, f);
          if (opts.xmlText) {
            if (n.tripleStash == true) {
              // A {{{ }}} compiled without HTML tracking (ODDocxMerge) is already escaped.
              warnings.add(
                '{{{' +
                  tagLabel(n.expr) +
                  '}}} was printed as text, because a Word template can\'t hold HTML.'
              );
            }
            out.add(xmlValue(n, s));
          } else if (lastSafe || !opts.escape) {
            out.add(s);
          } else if (n.attr != null) {
            out.add(inTag(n, s));
          } else {
            // display never returns null; most values need no escaping, so skip the call.
            out.add(s.containsAny('&<>"\'') ? escapeHtml(s) : s);
          }
        } else if (k == ODTemplateCompiler.NODE_RAW) {
          String s = display(n.expr, f);
          if (opts.xmlText) {
            warnings.add(
              '{{{' +
                tagLabel(n.expr) +
                '}}} was printed as text, because a Word template can\'t hold HTML.'
            );
            out.add(xmlValue(n, s));
          } else if (lastSafe || !opts.escape) {
            out.add(s);
          } else {
            out.add(n.attr == null ? sanitizeHtml(s) : inTag(n, s));
          }
        } else if (k == ODTemplateCompiler.NODE_EACH) {
          renderEach(n, f);
        } else {
          ODTemplateCompiler.Expr e = n.expr;
          Boolean t = truthy(
            e.kind == ODTemplateCompiler.EXPR_PATH ? evalPath(e, f) : eval(e, f)
          );
          if (k == ODTemplateCompiler.NODE_UNLESS) {
            t = !t;
          }
          run(t ? n.body : n.elseBody, f);
        }
      }
    }

    /** A value for XML text: control characters XML forbids removed, then escaped as text. */
    String xmlValue(ODTemplateCompiler.Node n, String s) {
      String v = String.isEmpty(s) || !XML_FORBIDDEN.matcher(s).find()
        ? s
        : XML_FORBIDDEN.matcher(s).replaceAll('');
      return n.attr == null ? escapeHtml(v) : inTag(n, v);
    }

    /** The path of a tag for warnings, or the helper name when the tag calls one. */
    String tagLabel(ODTemplateCompiler.Expr e) {
      if (e.rawPath != null) {
        return e.rawPath;
      }
      return e.helper != null ? e.helper : String.valueOf(e.literal);
    }

    /** XML text mode: a helper that only prints HTML prints nothing. */
    String xmlLeftOut(String helper) {
      warnings.add(
        'The ' +
          helper +
          ' helper prints HTML, which a Word template can\'t hold, so it was left out.'
      );
      return '';
    }

    /**
     * A value merged inside a tag (docs/contracts.md, Rules). `n.attr` is the attribute name, or
     * '#tag' (element name), '#name' (attribute name), '#script' (script element), '#comment'
     * (comment) or '*' (an attribute whose name is itself merged).
     */
    String inTag(ODTemplateCompiler.Node n, String s) {
      String a = n.attr;
      Boolean empty = String.isEmpty(s);
      if (a == '#comment') {
        return escapeHtml(s);
      }
      if (a == '#tag') {
        String name = n.attrPrefix + s;
        if (
          !empty &&
          (!ELEMENT_NAME.matcher(name).matches() ||
          isNamePart(name, SCRIPT_ELEMENTS))
        ) {
          return leftOut('an element name');
        }
        return escapeAttr(s, '');
      }
      if (a == '#name') {
        if (!empty && isNamePart(n.attrPrefix + s, SCRIPT_ATTRS)) {
          return leftOut('an attribute name');
        }
        return escapeAttr(s, '');
      }
      if (a == '#script') {
        return empty ? s : leftOut('a script');
      }
      if (a.startsWith('on') || SCRIPT_ATTRS.contains(a)) {
        return empty ? s : leftOut('the ' + a + ' attribute');
      }
      // The attribute's value as rendered so far: template text and earlier values in it,
      // including those from earlier loop rows.
      Boolean checked = checksValue(a);
      String base = checked ? attrSoFar : '';
      String value = s;
      if ((a == '*' || URL_ATTRS.contains(a)) && isUnsafeUrl(base + s)) {
        warnings.add(
          'A merged value in a ' +
            (a == '*' ? 'link' : a) +
            ' attribute is not a safe link, so "#" was used instead.'
        );
        value = '#';
      } else if ((a == '*' || a == 'style') && isUnsafeStyle(base + s)) {
        value = leftOut('a style');
      }
      if (checked) {
        attrSoFar = base + value;
      }
      return escapeAttr(value, n.attrQuote);
    }

    String leftOut(String place) {
      warnings.add(
        'A merged value was left out of ' +
          place +
          ' because it could run script.'
      );
      return '';
    }

    void renderEach(ODTemplateCompiler.Node n, Frame f) {
      Object v = eval(n.expr, f);
      if (v instanceof List<Object>) {
        List<Object> rows = (List<Object>) v;
        Integer size = rows.size();
        if (size == 0) {
          run(n.elseBody, f);
          return;
        }
        for (Integer i = 0; i < size; i++) {
          run(n.body, new Frame(rows[i], f, i, size));
        }
        return;
      }
      if (v instanceof Map<String, Object>) {
        run(n.body, new Frame(v, f, 0, 1));
        return;
      }
      run(n.elseBody, f);
    }

    Frame upFrame(Frame f, Integer up) {
      Frame t = f;
      for (Integer i = 0; i < up && t.parent != null; i++) {
        t = t.parent;
      }
      return t;
    }

    Object eval(ODTemplateCompiler.Expr e, Frame f) {
      Integer k = e.kind;
      if (k == ODTemplateCompiler.EXPR_PATH) {
        return evalPath(e, f);
      }
      if (k == ODTemplateCompiler.EXPR_CALL) {
        lastType = null;
        return callHelper(e, f);
      }
      lastType = null;
      return e.literal;
    }

    Object evalPath(ODTemplateCompiler.Expr e, Frame f) {
      lastType = null;
      lastField = null;
      lastContainer = null;
      Integer pt = e.pathType;
      // Fast path: a one-segment field on the current record.
      Map<String, Object> m = f.rec;
      if (
        m != null &&
        pt == ODTemplateCompiler.PATH_DATA &&
        e.up == 0 &&
        e.segs.size() == 1
      ) {
        String seg = e.segs[0];
        Object v = m.get(seg);
        if (v != null) {
          lastContainer = m;
          lastField = seg;
          return v;
        }
      }
      Frame t = e.up > 0 ? upFrame(f, e.up) : f;
      if (pt == ODTemplateCompiler.PATH_DATA) {
        return walkPath(t.data, e.segs, e.rawSegs, e.rawPath, true);
      }
      if (pt == ODTemplateCompiler.PATH_THIS) {
        return t.data;
      }
      if (pt == ODTemplateCompiler.PATH_LOOP) {
        Frame lf = t;
        while (lf != null && lf.index == null) {
          lf = lf.parent;
        }
        if (lf == null) {
          warnings.add(
            '{{@' + e.globalName + '}} is only available inside {{#each}}.'
          );
          return null;
        }
        String name = e.globalName;
        if (name == 'index') {
          return lf.index;
        }
        if (name == 'number') {
          return lf.index + 1;
        }
        if (name == 'first') {
          return lf.index == 0;
        }
        return lf.index == lf.count - 1;
      }
      Object root = globals.get(e.globalName);
      if (e.segs.isEmpty()) {
        return root;
      }
      return walkPath(root, e.segs, e.rawSegs, e.rawPath, false);
    }

    Object walkPath(
      Object start,
      List<String> segs,
      List<String> rawSegs,
      String rawPath,
      Boolean reportMissing
    ) {
      Object cur = start;
      Integer n = segs.size();
      for (Integer i = 0; i < n; i++) {
        if (!(cur instanceof Map<String, Object>)) {
          if (cur != null && reportMissing) {
            missing.add(rawPath);
          }
          return null;
        }
        Map<String, Object> m = (Map<String, Object>) cur;
        String seg = segs[i];
        Object next = m.get(seg);
        if (next == null && m.containsKey('@type')) {
          // An SObject-derived map: keys are lower case (so the raw spelling can't match) and
          // null fields are left out, so a missing key is a blank value, never a gap.
          lastContainer = m;
          return null;
        }
        if (next == null && !m.containsKey(seg)) {
          String raw = rawSegs[i];
          next = m.get(raw);
          if (next == null && !m.containsKey(raw)) {
            // SObject-derived maps omit null fields; only plain data reports gaps.
            if (reportMissing && !m.containsKey('@type')) {
              missing.add(rawPath);
            }
            lastContainer = m;
            return null;
          }
        }
        if (i == n - 1) {
          lastContainer = m;
          lastField = seg;
        }
        cur = next;
      }
      return cur;
    }

    String display(ODTemplateCompiler.Expr e, Frame f) {
      Boolean isPath = e.kind == ODTemplateCompiler.EXPR_PATH;
      Object v = isPath ? evalPath(e, f) : eval(e, f);
      lastSafe = false;
      if (v == null) {
        return '';
      }
      if (v instanceof String) {
        return isPath && lastContainer != null
          ? labelFor(e, (String) v)
          : (String) v;
      }
      // Decimal first: it is the type of every number and currency field.
      Boolean numeric =
        v instanceof Decimal ||
        v instanceof Integer ||
        v instanceof Long ||
        v instanceof Double;
      if (!numeric) {
        lastType = null;
        if (v instanceof SafeHtml) {
          lastSafe = true;
          return ((SafeHtml) v).html;
        }
        return toText(v);
      }
      lastType = isPath && lastContainer != null
        ? (String) lastContainer.get('@type')
        : null;
      if (lastType != null) {
        if (e.cachedType != lastType) {
          e.cachedType = lastType;
          e.cachedKind = ODQueryPlanner.fieldKind(lastType, lastField);
        }
        String kind = e.cachedKind;
        if (kind == 'currency') {
          return currencyCached(toDecimal(v), currencyFor(lastContainer, f));
        }
        if (kind == 'percent') {
          return percentText(toDecimal(v), null, sep, loc);
        }
      }
      return numberCached(v);
    }

    /**
     * The label of a picklist value (labels of a multi-select value, joined with ", ") when the
     * path just evaluated is a picklist field of an SObject; otherwise the value as stored.
     */
    String labelFor(ODTemplateCompiler.Expr e, String v) {
      Object type = lastContainer.get('@type');
      if (!(type instanceof String)) {
        return v;
      }
      String typeName = (String) type;
      if (e.cachedType != typeName) {
        e.cachedType = typeName;
        e.cachedKind = ODQueryPlanner.fieldKind(typeName, lastField);
      }
      String kind = e.cachedKind;
      if (kind != 'picklist' && kind != 'multipicklist') {
        return v;
      }
      return pickLabel(
        kind,
        ODQueryPlanner.picklistLabels(typeName, lastField),
        v
      );
    }

    /** A value with picklist labels applied: what default and concat pass on. */
    Object evalLabelled(ODTemplateCompiler.Expr x, Frame f) {
      Object v = eval(x, f);
      if (
        v instanceof String &&
        x.kind == ODTemplateCompiler.EXPR_PATH &&
        lastContainer != null
      ) {
        return labelFor(x, (String) v);
      }
      return v;
    }

    /** The input of the text helpers: the value as text, with picklist labels; never null. */
    String evalText(ODTemplateCompiler.Expr x, Frame f) {
      String s = toText(evalLabelled(x, f));
      clearLast();
      return s;
    }

    String currencyFor(Map<String, Object> container, Frame f) {
      if (container != null) {
        Object c = container.get('currencyisocode');
        if (c != null && c instanceof String) {
          return (String) c;
        }
      }
      // The container is usually the current row, already checked.
      return frameCurrency(
        container != null && f.rec === container ? f.parent : f
      );
    }

    /**
     * The currency of the nearest frame from `t` up whose data has one, else the default. Kept on
     * each frame, so the rows of a list look up their parents once, not once per value.
     */
    String frameCurrency(Frame t) {
      if (t == null) {
        return defaultCurrency;
      }
      if (t.isoCode == null) {
        Object c = t.rec == null ? null : t.rec.get('currencyisocode');
        t.isoCode = c instanceof String ? (String) c : frameCurrency(t.parent);
      }
      return t.isoCode;
    }

    String toText(Object v) {
      if (v == null) {
        return '';
      }
      if (v instanceof String) {
        return (String) v;
      }
      if (
        v instanceof Decimal ||
        v instanceof Integer ||
        v instanceof Long ||
        v instanceof Double
      ) {
        return numberCached(v);
      }
      if (v instanceof Date) {
        return loc == null ? ((Date) v).format() : dateText(v, null);
      }
      if (v instanceof Datetime) {
        return loc == null ? ((Datetime) v).format() : dateText(v, null);
      }
      if (v instanceof SafeHtml) {
        return ((SafeHtml) v).html;
      }
      if (v instanceof Map<String, Object>) {
        Map<String, Object> m = (Map<String, Object>) v;
        if (m.containsKey('@display')) {
          return String.valueOf(m.get('@display'));
        }
        if (m.containsKey('name')) {
          return toText(m.get('name'));
        }
        return '';
      }
      if (v instanceof List<Object>) {
        return String.valueOf(((List<Object>) v).size());
      }
      return String.valueOf(v);
    }

    Object callHelper(ODTemplateCompiler.Expr e, Frame f) {
      String h = e.helper;
      List<ODTemplateCompiler.Expr> a = e.args;
      Integer code = e.helperCode;
      if (code == null) {
        code = ODTemplateCompiler.HELPER_CODES.get(h);
        e.helperCode = code;
      }
      switch on code {
        when 1 {
          return compareValues(eval(a[0], f), eval(a[1], f)) == 0;
        }
        when 2 {
          return compareValues(eval(a[0], f), eval(a[1], f)) != 0;
        }
        when 3 {
          return compareValues(eval(a[0], f), eval(a[1], f)) > 0;
        }
        when 4 {
          return compareValues(eval(a[0], f), eval(a[1], f)) >= 0;
        }
        when 5 {
          return compareValues(eval(a[0], f), eval(a[1], f)) < 0;
        }
        when 6 {
          return compareValues(eval(a[0], f), eval(a[1], f)) <= 0;
        }
        when 7 {
          for (ODTemplateCompiler.Expr x : a) {
            if (!truthy(eval(x, f))) {
              return false;
            }
          }
          return true;
        }
        when 8 {
          for (ODTemplateCompiler.Expr x : a) {
            if (truthy(eval(x, f))) {
              return true;
            }
          }
          return false;
        }
        when 9 {
          return !truthy(eval(a[0], f));
        }
        when 10 {
          Object v = eval(a[0], f);
          String pattern = a.size() > 1 ? toText(eval(a[1], f)) : null;
          try {
            return v == null ? '' : dateText(v, pattern);
          } catch (Exception ex) {
            warnings.add('Date pattern "' + pattern + '" is not valid.');
            return formatDate(v, null, loc);
          }
        }
        when 11 {
          Decimal d = toDecimal(eval(a[0], f));
          if (d == null) {
            return '';
          }
          Decimal places = a.size() > 1 ? toDecimal(eval(a[1], f)) : null;
          return places == null
            ? numberCached(d)
            : fixedCached(d, places.intValue());
        }
        when 12 {
          Decimal d = toDecimal(eval(a[0], f));
          Map<String, Object> container = lastContainer;
          if (d == null) {
            return '';
          }
          String iso = a.size() > 1
            ? toText(eval(a[1], f))
            : currencyFor(container, f);
          return currencyCached(d, iso);
        }
        when 13 {
          Decimal d = toDecimal(eval(a[0], f));
          Decimal places = a.size() > 1 ? toDecimal(eval(a[1], f)) : null;
          return percentText(
            d,
            places == null ? null : places.intValue(),
            sep,
            loc
          );
        }
        when 14 {
          Object listVal = eval(a[0], f);
          String fieldPath = toText(eval(a[1], f));
          return sumList(listVal, fieldPath);
        }
        when 15 {
          Object listVal = eval(a[0], f);
          return listVal instanceof List<Object>
            ? ((List<Object>) listVal).size()
            : 0;
        }
        when 16 {
          Object v = evalLabelled(a[0], f);
          if (
            v == null || (v instanceof String && String.isBlank((String) v))
          ) {
            return evalLabelled(a[1], f);
          }
          return v;
        }
        when 17 {
          return evalText(a[0], f).toUpperCase();
        }
        when 18 {
          return evalText(a[0], f).toLowerCase();
        }
        when 19 {
          if (opts.xmlText) {
            return xmlLeftOut('image');
          }
          String src = imageSrc(toText(eval(a[0], f)));
          if (src == null) {
            return '';
          }
          String alt = a.size() > 1 ? toText(eval(a[1], f)) : '';
          return new SafeHtml(
            '<img src="' + escapeHtml(src) + '" alt="' + escapeHtml(alt) + '">'
          );
        }
        when 21, 22, 23, 24 {
          return arithmetic(
            h,
            toDecimal(eval(a[0], f)),
            toDecimal(eval(a[1], f))
          );
        }
        when 25 {
          Decimal d = toDecimal(eval(a[0], f));
          Decimal places = a.size() > 1 ? toDecimal(eval(a[1], f)) : 0;
          if (d == null) {
            return null;
          }
          return d.setScale(
            places == null ? 0 : Math.max(0, places.intValue()),
            System.RoundingMode.HALF_UP
          );
        }
        when 26 {
          if (opts.xmlText) {
            return xmlLeftOut('barcode');
          }
          return barcode(toText(eval(a[0], f)));
        }
        when 27 {
          return whereList(e, f);
        }
        when 28 {
          return sortList(
            eval(a[0], f),
            (String) a[1].literal,
            a.size() > 2 && String.valueOf(a[2].literal) == 'desc'
          );
        }
        when 29 {
          return limitList(eval(a[0], f), toDecimal(eval(a[1], f)));
        }
        when 30 {
          return groupList(eval(a[0], f), (String) a[1].literal);
        }
        when 31 {
          List<String> parts = new List<String>();
          for (ODTemplateCompiler.Expr x : a) {
            parts.add(concatText(evalLabelled(x, f)));
          }
          lastContainer = null;
          return String.join(parts, '');
        }
        when 32, 33 {
          return shiftDate(
            code == 32 ? 'addDays' : 'addMonths',
            eval(a[0], f),
            toDecimal(eval(a[1], f))
          );
        }
        when 34 {
          Date x = dayOf(dateArg(eval(a[0], f), 'daysBetween'));
          Date y = dayOf(dateArg(eval(a[1], f), 'daysBetween'));
          clearLast();
          return x == null ||
            y == null
            ? null
            : Decimal.valueOf(x.daysBetween(y));
        }
        when 35 {
          String s = evalText(a[0], f);
          Decimal n = toDecimal(eval(a[1], f));
          String ellipsis = a.size() > 2 ? toText(eval(a[2], f)) : '…';
          clearLast();
          return truncateText(s, n, ellipsis);
        }
        when 36 {
          String s = evalText(a[0], f);
          String target = toText(eval(a[1], f));
          String replacement = toText(eval(a[2], f));
          clearLast();
          return String.isEmpty(target) ? s : s.replace(target, replacement);
        }
        when 37 {
          return evalText(a[0], f).trim();
        }
        when 38 {
          return capitalizeWords(evalText(a[0], f));
        }
        when 39 {
          String s = evalText(a[0], f);
          if (String.isEmpty(s)) {
            return '';
          }
          if (opts.xmlText) {
            return s.replace('\r\n', '\n').replace('\r', '\n');
          }
          return new SafeHtml(
            escapeHtml(s)
              .replace('\r\n', '\n')
              .replace('\r', '\n')
              .replace('\n', '<br>')
          );
        }
        when 40 {
          Object v = eval(a[0], f);
          clearLast();
          return v;
        }
        when 41 {
          Boolean yes = truthy(eval(a[0], f));
          clearLast();
          if (yes) {
            return a.size() > 1 ? toText(eval(a[1], f)) : 'Yes';
          }
          return a.size() > 2 ? toText(eval(a[2], f)) : 'No';
        }
        when 42 {
          if (opts.xmlText) {
            return xmlLeftOut('chart');
          }
          return chart(e, f);
        }
        when 43 {
          Object v = a.isEmpty() ? f.data : eval(a[0], f);
          clearLast();
          return typeOf(v);
        }
        when else {
          // qr (the only remaining helper; the compiler rejects unknown names)
          if (opts.xmlText) {
            return xmlLeftOut('qr');
          }
          String value = toText(eval(a[0], f));
          if (String.isEmpty(value)) {
            return '';
          }
          qrCounter++;
          return new SafeHtml(
            '<img class="od-qr" src="od-qr:' +
              qrCounter +
              '" data-od-qr="' +
              escapeHtml(value) +
              '" alt="QR code">'
          );
        }
      }
    }

    /**
     * {{typeOf What}}: the API name of the object a record map (or an Id) is, or '' for anything
     * else. A polymorphic lookup loaded plainly is typed Name by SOQL; its Id gives the object.
     */
    String typeOf(Object v) {
      Object id = v;
      if (v instanceof Map<String, Object>) {
        Map<String, Object> m = (Map<String, Object>) v;
        Object type = m.get('@type');
        if (type instanceof String && (String) type != 'Name') {
          return (String) type;
        }
        id = m.get('id');
      }
      if (id instanceof Id) {
        Schema.SObjectType t = ((Id) id).getSObjectType();
        return t == null
          ? ''
          : t.getDescribe(SObjectDescribeOptions.DEFERRED).getName();
      }
      return '';
    }

    /** {{chart List "type" "LabelField" "ValueField"}} (docs/contracts.md, Charts). */
    Object chart(ODTemplateCompiler.Expr e, Frame f) {
      List<ODTemplateCompiler.Expr> a = e.args;
      List<Object> rows = asList(eval(a[0], f));
      String labelPath = (String) a[2].literal;
      String valuePath = (String) a[3].literal;
      List<String> labelSegs = labelPath.toLowerCase().split('\\.');
      List<String> labelRaw = labelPath.split('\\.');
      List<String> valueSegs = valuePath.toLowerCase().split('\\.');
      List<String> valueRaw = valuePath.split('\\.');
      String type = ((String) a[1].literal).toLowerCase();
      Boolean pie = type == 'pie';
      List<String> labels = new List<String>();
      List<Decimal> values = new List<Decimal>();
      // Rows past the chart's limit are not read; build() warns about them. A pie leaves out
      // values of 0 or less, so only positive values count towards its limit.
      Integer max = (pie ? ODChart.MAX_SLICES : ODChart.MAX_POINTS) + 1;
      for (Object row : rows) {
        if (labels.size() == max) {
          break;
        }
        Decimal value = toDecimal(
          walkPath(row, valueSegs, valueRaw, valuePath, false)
        );
        if (pie && (value == null || value <= 0)) {
          continue;
        }
        Object label = walkPath(row, labelSegs, labelRaw, labelPath, false);
        if (
          label instanceof String &&
          lastContainer != null &&
          lastContainer.get('@type') instanceof String
        ) {
          String typeName = (String) lastContainer.get('@type');
          String kind = ODQueryPlanner.fieldKind(typeName, lastField);
          if (kind == 'picklist' || kind == 'multipicklist') {
            label = pickLabel(
              kind,
              ODQueryPlanner.picklistLabels(typeName, lastField),
              (String) label
            );
          }
        }
        labels.add(toText(label));
        values.add(value);
      }
      clearLast();
      Object brand = globals.get('brand');
      String color = brand instanceof Map<String, Object>
        ? toText(((Map<String, Object>) brand).get('primarycolor'))
        : null;
      String html = ODChart.build(type, labels, values, color, loc, warnings);
      return String.isEmpty(html) ? (Object) '' : new SafeHtml(html);
    }

    /** Code 128 barcode placeholder; the in-browser renderer draws it, the native renderer drops it. */
    Object barcode(String value) {
      if (String.isEmpty(value)) {
        return '';
      }
      if (NON_ASCII.matcher(value).find()) {
        warnings.add(
          'Barcodes can only hold ASCII characters, so a barcode was left out.'
        );
        return '';
      }
      barcodeCounter++;
      return new SafeHtml(
        '<img class="od-barcode" src="od-bc:' +
          barcodeCounter +
          '" data-od-barcode="' +
          escapeHtml(value) +
          '" alt="Barcode">'
      );
    }

    /** addDays and addMonths: a Date stays a Date, a Datetime keeps its time; blank in, blank out. */
    Object shiftDate(String helper, Object value, Decimal n) {
      Object d = dateArg(value, helper);
      clearLast();
      if (d == null || n == null) {
        return null;
      }
      Integer k = n.intValue();
      try {
        // Date first: a Date value also passes "instanceof Datetime".
        if (d instanceof Date) {
          return helper == 'addDays'
            ? ((Date) d).addDays(k)
            : ((Date) d).addMonths(k);
        }
        Datetime dt = (Datetime) d;
        return helper == 'addDays' ? dt.addDays(k) : dt.addMonths(k);
      } catch (Exception ex) {
        warnings.add(
          '{{' + helper + '}} gave a date out of range, so it was left blank.'
        );
        return null;
      }
    }

    /** A Date or Datetime argument (ISO text is parsed); blank gives null, anything else warns. */
    Object dateArg(Object v, String helper) {
      if (v == null || v instanceof Date || v instanceof Datetime) {
        return v;
      }
      if (v instanceof String) {
        if (String.isBlank((String) v)) {
          return null;
        }
        Object parsed = parseDateString((String) v);
        if (parsed != null) {
          return parsed;
        }
      }
      warnings.add(
        '{{' + helper + '}} needs a date, so the result was left blank.'
      );
      return null;
    }

    Decimal arithmetic(String op, Decimal x, Decimal y) {
      lastContainer = null;
      if (x == null || y == null) {
        return null;
      }
      if (op == 'add') {
        return x + y;
      }
      if (op == 'sub') {
        return x - y;
      }
      if (op == 'mul') {
        return x * y;
      }
      if (y == 0) {
        warnings.add('{{div}} divided by zero, so the result was left blank.');
        return null;
      }
      return x.divide(y, 10, System.RoundingMode.HALF_UP).stripTrailingZeros();
    }

    // ---- child list helpers (docs/contracts.md, Child list helpers). They never change the input list.

    /** (where List "Field"), (where List "Field" value), (where List "Field" "op" value). */
    List<Object> whereList(ODTemplateCompiler.Expr e, Frame f) {
      List<ODTemplateCompiler.Expr> a = e.args;
      List<Object> rows = asList(eval(a[0], f));
      Integer argc = a.size();
      String op = argc == 4
        ? String.valueOf(a[2].literal)
        : (argc == 3 ? 'eq' : null);
      Object target = argc >= 3 ? eval(a[argc - 1], f) : null;
      String fieldPath = (String) a[1].literal;
      List<String> segs = fieldPath.toLowerCase().split('\\.');
      List<String> rawSegs = fieldPath.split('\\.');
      List<Object> kept = new List<Object>();
      for (Object row : rows) {
        Object v = walkPath(row, segs, rawSegs, fieldPath, false);
        if (op == null ? truthy(v) : matches(v, op, target)) {
          kept.add(row);
        }
      }
      clearLast();
      return kept;
    }

    List<Object> sortList(
      Object listVal,
      String fieldPath,
      Boolean descending
    ) {
      List<Object> rows = asList(listVal);
      List<String> segs = fieldPath.toLowerCase().split('\\.');
      List<String> rawSegs = fieldPath.split('\\.');
      List<SortItem> items = new List<SortItem>();
      for (Integer i = 0; i < rows.size(); i++) {
        items.add(
          new SortItem(
            rows[i],
            walkPath(rows[i], segs, rawSegs, fieldPath, false),
            i,
            descending
          )
        );
      }
      items.sort();
      List<Object> sorted = new List<Object>();
      for (SortItem item : items) {
        sorted.add(item.row);
      }
      clearLast();
      return sorted;
    }

    List<Object> limitList(Object listVal, Decimal n) {
      List<Object> rows = asList(listVal);
      List<Object> kept = new List<Object>();
      Integer k = n == null || n < 1 ? 0 : Math.min(n.intValue(), rows.size());
      for (Integer i = 0; i < k; i++) {
        kept.add(rows[i]);
      }
      clearLast();
      return kept;
    }

    /** One entry per distinct value, in first-seen order: key, count, rows. */
    List<Object> groupList(Object listVal, String fieldPath) {
      List<String> segs = fieldPath.toLowerCase().split('\\.');
      List<String> rawSegs = fieldPath.split('\\.');
      Map<Object, Map<String, Object>> byKey = new Map<Object, Map<String, Object>>();
      List<Object> groups = new List<Object>();
      for (Object row : asList(listVal)) {
        Object v = walkPath(row, segs, rawSegs, fieldPath, false);
        Object k = isBlank(v) ? null : v;
        Map<String, Object> g = byKey.get(k);
        if (g == null) {
          g = new Map<String, Object>{
            'key' => k,
            'count' => 0,
            'rows' => new List<Object>()
          };
          byKey.put(k, g);
          groups.add(g);
        }
        ((List<Object>) g.get('rows')).add(row);
      }
      for (Object g : groups) {
        Map<String, Object> m = (Map<String, Object>) g;
        m.put('count', ((List<Object>) m.get('rows')).size());
      }
      clearLast();
      return groups;
    }

    /** concat parts: numbers without grouping, everything else as {{ }} shows it. */
    String concatText(Object v) {
      if (v instanceof Decimal) {
        return ((Decimal) v).toPlainString();
      }
      if (v instanceof Integer || v instanceof Long || v instanceof Double) {
        return toDecimal(v).toPlainString();
      }
      return toText(v);
    }

    void clearLast() {
      lastType = null;
      lastContainer = null;
    }

    Decimal sumList(Object listVal, String fieldPath) {
      Decimal total = 0;
      if (!(listVal instanceof List<Object>) || String.isBlank(fieldPath)) {
        return total;
      }
      List<String> segs = fieldPath.toLowerCase().split('\\.');
      List<String> rawSegs = fieldPath.split('\\.');
      for (Object row : (List<Object>) listVal) {
        Decimal d = toDecimal(walkPath(row, segs, rawSegs, fieldPath, false));
        if (d != null) {
          total += d;
        }
      }
      lastType = null;
      lastContainer = null;
      return total;
    }
  }

  /** Picklist label, or the labels of a multi-select value joined with ", "; unknown values as stored. */
  @TestVisible
  private static String pickLabel(
    String kind,
    Map<String, String> labels,
    String value
  ) {
    if (kind != 'multipicklist') {
      String label = labels.get(value);
      return label == null ? value : label;
    }
    List<String> out = new List<String>();
    for (String part : value.split(';')) {
      String label = labels.get(part);
      out.add(label == null ? part : label);
    }
    return String.join(out, ', ');
  }

  /** The date of a Date or Datetime (in the running user's time zone); null otherwise. */
  private static Date dayOf(Object v) {
    // Date first: a Date value also passes "instanceof Datetime".
    if (v instanceof Date) {
      return (Date) v;
    }
    if (v instanceof Datetime) {
      return ((Datetime) v).date();
    }
    return null;
  }

  /**
   * At most n characters (code points, so a surrogate pair is never split); when cut, trailing
   * white space is removed and the ellipsis added. A null n leaves the text unchanged.
   */
  @TestVisible
  private static String truncateText(String s, Decimal n, String ellipsis) {
    if (String.isEmpty(s) || n == null) {
      return s;
    }
    Integer max = Math.max(0, n.intValue());
    if (s.codePointCount(0, s.length()) <= max) {
      return s;
    }
    String cut = s.substring(0, s.offsetByCodePoints(0, max))
      .replaceAll('\\s+$', '');
    return cut + (ellipsis == null ? '' : ellipsis);
  }

  /** Upper-cases the first letter of each word (after white space); the rest is unchanged. */
  private static String capitalizeWords(String s) {
    if (String.isBlank(s)) {
      return s;
    }
    List<String> words = s.split('(?<=\\s)');
    for (Integer i = 0; i < words.size(); i++) {
      words[i] = words[i].capitalize();
    }
    return String.join(words, '');
  }

  private static List<Object> asList(Object v) {
    return v instanceof List<Object> ? (List<Object>) v : new List<Object>();
  }

  private static Boolean isBlank(Object v) {
    return v == null || (v instanceof String && String.isBlank((String) v));
  }

  /** where's comparison: eq and ne as the eq helper; ordering never matches a blank. */
  private static Boolean matches(Object v, String op, Object target) {
    if (op == 'eq') {
      return compareValues(v, target) == 0;
    }
    if (op == 'ne') {
      return compareValues(v, target) != 0;
    }
    if (isBlank(v) || isBlank(target)) {
      return false;
    }
    Integer c = compareValues(v, target);
    if (op == 'gt') {
      return c > 0;
    }
    if (op == 'gte') {
      return c >= 0;
    }
    if (op == 'lt') {
      return c < 0;
    }
    return c <= 0;
  }

  /**
   * A row and its sort value, normalised once (number, time or lower-case text) so sorting a
   * long list doesn't re-parse values. Blanks sort last in both directions; ties keep order.
   */
  private class SortItem implements Comparable {
    Object row;
    Integer idx;
    Boolean descending;
    Boolean blank;
    Decimal num;
    Long timeValue;
    String text;
    String raw;

    SortItem(Object row, Object v, Integer idx, Boolean descending) {
      this.row = row;
      this.idx = idx;
      this.descending = descending;
      this.blank = isBlank(v);
      if (blank) {
        return;
      }
      if (
        v instanceof Decimal ||
        v instanceof Integer ||
        v instanceof Long ||
        v instanceof Double
      ) {
        num = toDecimal(v);
      } else if (v instanceof Boolean) {
        num = (Boolean) v ? 1 : 0;
      } else if (v instanceof Date) {
        // Date first: a Date value also passes "instanceof Datetime".
        timeValue = Datetime.newInstanceGmt(
            (Date) v,
            Time.newInstance(0, 0, 0, 0)
          )
          .getTime();
      } else if (v instanceof Datetime) {
        timeValue = ((Datetime) v).getTime();
      } else {
        raw = String.valueOf(v);
        text = raw.toLowerCase();
      }
    }

    public Integer compareTo(Object other) {
      SortItem b = (SortItem) other;
      Integer c = 0;
      if (blank || b.blank) {
        c = blank == b.blank ? 0 : (blank ? 1 : -1);
        return c != 0 ? c : order(b);
      }
      if (num != null && b.num != null) {
        c = num == b.num ? 0 : (num < b.num ? -1 : 1);
      } else if (timeValue != null && b.timeValue != null) {
        c = timeValue == b.timeValue ? 0 : (timeValue < b.timeValue ? -1 : 1);
      } else {
        c = sign(asText().compareTo(b.asText()));
        if (c == 0 && raw != null && b.raw != null) {
          c = sign(raw.compareTo(b.raw));
        }
      }
      if (descending) {
        c = -c;
      }
      return c != 0 ? c : order(b);
    }

    private String asText() {
      if (text != null) {
        return text;
      }
      return num != null ? String.valueOf(num) : String.valueOf(timeValue);
    }

    private Integer order(SortItem b) {
      return idx == b.idx ? 0 : (idx < b.idx ? -1 : 1);
    }

    private Integer sign(Integer c) {
      return c == 0 ? 0 : (c < 0 ? -1 : 1);
    }
  }

  private static String imageSrc(String value) {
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
    }
    String lv = v.toLowerCase();
    if (
      lv.startsWith('https://') ||
      lv.startsWith('http://') ||
      lv.startsWith('/') ||
      lv.startsWith('data:image/')
    ) {
      return v;
    }
    return null;
  }

  /**
   * Compares two values: numbers numerically; two Datetimes by instant; two Dates, or a Date and
   * a Datetime, by day (the Datetime's date in the running user's time zone); otherwise as text.
   */
  public static Integer compareValues(Object a, Object b) {
    if (a == null && b == null) {
      return 0;
    }
    Decimal da = toDecimal(a);
    Decimal db = toDecimal(b);
    if (
      da != null &&
      db != null &&
      !(a instanceof String && b instanceof String)
    ) {
      return da == db ? 0 : (da < db ? -1 : 1);
    }
    // Date first: a Date value also passes "instanceof Datetime".
    Boolean aDay = a instanceof Date;
    Boolean bDay = b instanceof Date;
    Boolean aTime = !aDay && a instanceof Datetime;
    Boolean bTime = !bDay && b instanceof Datetime;
    if (aTime && bTime) {
      Long x = ((Datetime) a).getTime();
      Long y = ((Datetime) b).getTime();
      return x == y ? 0 : (x < y ? -1 : 1);
    }
    if ((aDay || aTime) && (bDay || bTime)) {
      Date x = dayOf(a);
      Date y = dayOf(b);
      return x == y ? 0 : (x < y ? -1 : 1);
    }
    String sa = a == null ? '' : String.valueOf(a);
    String sb = b == null ? '' : String.valueOf(b);
    if (sa.equals(sb)) {
      return 0;
    }
    if (da != null && db != null) {
      return da == db ? 0 : (da < db ? -1 : 1);
    }
    return sa.compareTo(sb) < 0 ? -1 : 1;
  }
}
