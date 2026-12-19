/**
 * Compiles an Open Documents template (HTML with Handlebars-style tags) into a node tree
 * that ODMergeEngine renders. Also reports template errors with line and column, and
 * collects the field paths used at each loop level so ODQueryPlanner can build the SOQL.
 *
 * Compiled templates are cached per key (template version + modstamp): a static map for the
 * transaction, plus the org Platform Cache when a default org partition exists (fails soft).
 */
public with sharing class ODTemplateCompiler {
  public static final Integer NODE_TEXT = 0;
  public static final Integer NODE_VAR = 1;
  public static final Integer NODE_RAW = 2;
  public static final Integer NODE_EACH = 3;
  public static final Integer NODE_IF = 4;
  public static final Integer NODE_UNLESS = 5;

  public static final Integer EXPR_PATH = 0;
  public static final Integer EXPR_STRING = 1;
  public static final Integer EXPR_NUMBER = 2;
  public static final Integer EXPR_CALL = 3;
  public static final Integer EXPR_BOOL = 4;
  public static final Integer EXPR_NULL = 5;

  public static final Integer PATH_DATA = 0;
  public static final Integer PATH_GLOBAL = 1;
  public static final Integer PATH_LOOP = 2;
  public static final Integer PATH_THIS = 3;

  /** Helper name => {min args, max args}; -1 = unlimited. */
  public static final Map<String, List<Integer>> HELPERS = new Map<String, List<Integer>>{
    'eq' => new List<Integer>{ 2, 2 },
    'ne' => new List<Integer>{ 2, 2 },
    'gt' => new List<Integer>{ 2, 2 },
    'gte' => new List<Integer>{ 2, 2 },
    'lt' => new List<Integer>{ 2, 2 },
    'lte' => new List<Integer>{ 2, 2 },
    'and' => new List<Integer>{ 1, -1 },
    'or' => new List<Integer>{ 1, -1 },
    'not' => new List<Integer>{ 1, 1 },
    'date' => new List<Integer>{ 1, 2 },
    'number' => new List<Integer>{ 1, 2 },
    'currency' => new List<Integer>{ 1, 2 },
    'percent' => new List<Integer>{ 1, 2 },
    'sum' => new List<Integer>{ 2, 2 },
    'count' => new List<Integer>{ 1, 1 },
    'default' => new List<Integer>{ 2, 2 },
    'upper' => new List<Integer>{ 1, 1 },
    'lower' => new List<Integer>{ 1, 1 },
    'image' => new List<Integer>{ 1, 2 },
    'qr' => new List<Integer>{ 1, 1 },
    'add' => new List<Integer>{ 2, 2 },
    'sub' => new List<Integer>{ 2, 2 },
    'mul' => new List<Integer>{ 2, 2 },
    'div' => new List<Integer>{ 2, 2 },
    'round' => new List<Integer>{ 1, 2 },
    'barcode' => new List<Integer>{ 1, 1 },
    'where' => new List<Integer>{ 2, 4 },
    'sortby' => new List<Integer>{ 2, 3 },
    'limit' => new List<Integer>{ 2, 2 },
    'groupby' => new List<Integer>{ 2, 2 },
    'concat' => new List<Integer>{ 1, -1 },
    'adddays' => new List<Integer>{ 2, 2 },
    'addmonths' => new List<Integer>{ 2, 2 },
    'daysbetween' => new List<Integer>{ 2, 2 },
    'truncate' => new List<Integer>{ 2, 3 },
    'replace' => new List<Integer>{ 3, 3 },
    'trim' => new List<Integer>{ 1, 1 },
    'capitalize' => new List<Integer>{ 1, 1 },
    'lines' => new List<Integer>{ 1, 1 },
    'value' => new List<Integer>{ 1, 1 },
    'yesno' => new List<Integer>{ 1, 3 },
    'chart' => new List<Integer>{ 4, 4 },
    'typeof' => new List<Integer>{ 0, 1 }
  };

  /** Helper name => integer code used by ODMergeEngine's dispatch (cheaper than string switches). */
  public static final Map<String, Integer> HELPER_CODES = new Map<String, Integer>{
    'eq' => 1,
    'ne' => 2,
    'gt' => 3,
    'gte' => 4,
    'lt' => 5,
    'lte' => 6,
    'and' => 7,
    'or' => 8,
    'not' => 9,
    'date' => 10,
    'number' => 11,
    'currency' => 12,
    'percent' => 13,
    'sum' => 14,
    'count' => 15,
    'default' => 16,
    'upper' => 17,
    'lower' => 18,
    'image' => 19,
    'qr' => 20,
    'add' => 21,
    'sub' => 22,
    'mul' => 23,
    'div' => 24,
    'round' => 25,
    'barcode' => 26,
    'where' => 27,
    'sortby' => 28,
    'limit' => 29,
    'groupby' => 30,
    'concat' => 31,
    'adddays' => 32,
    'addmonths' => 33,
    'daysbetween' => 34,
    'truncate' => 35,
    'replace' => 36,
    'trim' => 37,
    'capitalize' => 38,
    'lines' => 39,
    'value' => 40,
    'yesno' => 41,
    'chart' => 42,
    'typeof' => 43
  };

  // Correctly cased names of the camel-case helpers, for argument count errors.
  private static final Map<String, String> CASED_NAMES = new Map<String, String>{
    'sortby' => 'sortBy',
    'groupby' => 'groupBy',
    'adddays' => 'addDays',
    'addmonths' => 'addMonths',
    'daysbetween' => 'daysBetween',
    'typeof' => 'typeOf'
  };

  /** Helpers that take a child list and return a list (docs/contracts.md, Child list helpers). */
  public static final Set<String> LIST_HELPERS = new Set<String>{
    'where',
    'sortby',
    'limit',
    'groupby'
  };

  /** Operators of (where List "Field" "op" value). */
  public static final Set<String> WHERE_OPS = new Set<String>{
    'eq',
    'ne',
    'gt',
    'gte',
    'lt',
    'lte'
  };

  // Correctly cased names and a usage example per list helper, for error messages.
  private static final Map<String, String> LIST_HELPER_NAMES = new Map<String, String>{
    'where' => 'where',
    'sortby' => 'sortBy',
    'limit' => 'limit',
    'groupby' => 'groupBy'
  };
  private static final Map<String, String> LIST_HELPER_EXAMPLES = new Map<String, String>{
    'where' => '(where OpportunityLineItems "Family" "Hardware")',
    'sortby' => '(sortBy OpportunityLineItems "TotalPrice" "desc")',
    'limit' => '(limit OpportunityLineItems 5)',
    'groupby' => '(groupBy OpportunityLineItems "Product2.Family")'
  };

  // Global variables ($Org, ...) as documented; GLOBAL_ROOTS holds them in lower case.
  private static final List<String> GLOBAL_NAMES = new List<String>{
    'Org',
    'User',
    'Brand',
    'Today',
    'Now',
    'Record',
    'Locale',
    'Language',
    'Data'
  };
  /** The global of records a data model finds by criteria ($Data.<name>), in lower case. */
  public static final String DATA_GLOBAL = 'data';
  /** Start of the context key of a $Data name (`$Data.Terms`); see collectFieldPaths. */
  public static final String DATA_CONTEXT = '$Data.';
  private static final Set<String> GLOBAL_ROOTS = new Set<String>(
    String.join(GLOBAL_NAMES, ',').toLowerCase().split(',')
  );
  private static final Set<String> LOOP_VARS = new Set<String>{
    'index',
    'number',
    'first',
    'last'
  };
  private static final Set<String> BLOCKS = new Set<String>{
    'each',
    'if',
    'unless'
  };
  private static final Pattern PATH_CHARS = Pattern.compile('[A-Za-z0-9_.]+');
  // HtmlContext states. The four value states stay consecutive (see HtmlContext.note).
  private static final Integer H_DATA = 0;
  private static final Integer H_TAG_OPEN = 1;
  private static final Integer H_END_TAG_OPEN = 2;
  private static final Integer H_TAG_NAME = 3;
  private static final Integer H_BEFORE_ATTR = 4;
  private static final Integer H_ATTR_NAME = 5;
  private static final Integer H_AFTER_ATTR_NAME = 6;
  private static final Integer H_BEFORE_VALUE = 7;
  private static final Integer H_VALUE_DQ = 8;
  private static final Integer H_VALUE_SQ = 9;
  private static final Integer H_VALUE_UNQ = 10;
  private static final Integer H_COMMENT = 11;
  private static final Integer H_BOGUS = 12;
  private static final Integer H_RAWTEXT = 13;
  // HTML whitespace (tab, LF, FF, CR, space). Not \s, which also matches U+000B.
  private static final String WS = '\\t\\n\\f\\r ';
  private static final Pattern TAG_NAME_RUN = Pattern.compile(
    '[^' + WS + '/>]+'
  );
  private static final Pattern ATTR_NAME_RUN = Pattern.compile(
    '[^' + WS + '/>=]+'
  );
  /**
   * A whole start or end tag as the HTML tokenizer reads it (possessive, so it can't backtrack).
   * The compiler reads a tag it doesn't match step by step; the sanitiser escapes it.
   */
  public static final Pattern WHOLE_TAG = Pattern.compile(
    '<(/?)([a-zA-Z][^' +
      WS +
      '/>]*+)(?:[' +
      WS +
      '/]++[^' +
      WS +
      '/>][^' +
      WS +
      '/>=]*+(?:[' +
      WS +
      ']*+=[' +
      WS +
      ']*+(?:"[^"]*+"|\'[^\']*+\'|[^' +
      WS +
      '>"\'][^' +
      WS +
      '>]*+))?)*+[' +
      WS +
      '/]*+>'
  );
  private static final Pattern UNQUOTED_RUN = Pattern.compile(
    '[^' + WS + '>]+'
  );
  // Raw-text elements. Others (title, textarea) are read as markup, which is only stricter.
  private static final Set<String> RAW_ELEMENTS = new Set<String>{
    'script',
    'style'
  };
  private static final Pattern BLOCK_NAME = Pattern.compile(
    '[A-Za-z][A-Za-z0-9_]*'
  );
  private static final Map<String, Template> STATIC_CACHE = new Map<String, Template>();
  // Starts the static cache key of a template compiled without HTML tracking.
  private static final String PLAIN_STATIC_PREFIX = '|plain|';
  // Set after the first Cache.Org failure (no default partition or no capacity): later compiles in
  // the transaction skip Platform Cache instead of throwing and catching again.
  @TestVisible
  private static Boolean orgCacheUnavailable = false;

  /** One compiled node. */
  public class Node {
    public Integer kind;
    public String text;
    public Expr expr;
    public List<Node> body;
    public List<Node> elseBody;
    /** Source offset of the tag's opening braces (null for text). */
    public Integer offset;
    /**
     * For a {{ }} or {{{ }}} tag inside an HTML tag (docs/contracts.md, Rules): the attribute
     * name in lower case, '*' or 'on*' (partly merged name), 'style' (also a style element),
     * '#tag' (element name), '#name' (attribute name), '#script' (script element) or '#comment'
     * (comment). For a text node: the attribute (or 'style' for a style element) whose value the
     * text ends in. Null in text.
     */
    public String attr;
    /** The value's quote: '"', "'" or '' (unquoted, or no value). */
    public String attrQuote;
    /**
     * True for a {{{ }}} tag compiled without HTML tracking, which is a NODE_VAR (escaped); lets
     * ODMergeEngine's XML text mode warn that it was printed as text.
     */
    public Boolean tripleStash;
    /** For '#tag' and '#name': the element or attribute name's template text before the tag. */
    public String attrPrefix;
    /** For a text node that ends in a value: the value's text in this node. */
    public String attrText;
    /** For a text node that ends in a value: true when the value starts in this node. */
    public Boolean attrReset;
  }

  /** One expression: a path, a literal or a helper call. */
  public class Expr {
    public Integer kind;
    public Integer pathType;
    public Integer up = 0;
    public String rawPath;
    public List<String> segs;
    public List<String> rawSegs;
    public String globalName;
    public Object literal;
    public String helper;
    public Integer helperCode;
    public List<Expr> args;
    /** Source offsets: first character (path, literal, helper name or opening parenthesis) and end (exclusive). */
    public Integer offset;
    public Integer endOffset;
    // Engine-side cache of the field kind for the last container type seen.
    public String cachedType;
    public String cachedKind;
  }

  /** A compiled template. */
  public class Template {
    public List<Node> nodes = new List<Node>();
    public List<TemplateError> errors = new List<TemplateError>();
    /**
     * Helper arguments of the wrong kind (docs/contracts.md, Helper arguments). Reported by
     * ODTemplateController.validate and publish only; isValid() and the merge path ignore them.
     */
    public List<TemplateError> lint = new List<TemplateError>();
    public Set<String> globals = new Set<String>();
    public Boolean usesQr = false;
    public Boolean usesBarcode = false;
    /** The {{> Name}} content block tags, in source order (docs/contracts.md, Content blocks). */
    public List<Include> includes = new List<Include>();

    public Boolean isValid() {
      return errors.isEmpty();
    }

    /**
     * Field paths used at each context level. Key '' is the root record, 'Contacts' a first-level
     * loop, 'Contacts.Cases' a second-level loop, '$Data.Terms' the records of a data model's
     * $Data name (fields as `{{$Data.Terms.Body__c}}` or inside `{{#each $Data.Terms}}`). Values
     * are paths relative to that context. `../` references and helper arguments are included at
     * the level they resolve to.
     */
    public Map<String, Set<String>> collectFieldPaths() {
      Map<String, Set<String>> out = new Map<String, Set<String>>{
        '' => new Set<String>()
      };
      walk(nodes, new List<Ctx>{ new Ctx('', false) }, out, null);
      return out;
    }

    /**
     * Every use of a field path or child list, with its source offset, in the same contexts as
     * collectFieldPaths. ODTemplateLint maps query planner warnings back to tags with it.
     */
    public List<FieldUse> collectFieldUses() {
      List<FieldUse> uses = new List<FieldUse>();
      walk(
        nodes,
        new List<Ctx>{ new Ctx('', false) },
        new Map<String, Set<String>>{ '' => new Set<String>() },
        uses
      );
      return uses;
    }
  }

  /**
   * One use of a path: a field (`path` relative to `context`) or a child list (`isLoop`, the list's
   * own context key). Context and path are lowercase; '' is the root record.
   */
  public class FieldUse {
    public String context;
    public String path;
    public Boolean isLoop;
    public Integer offset;

    FieldUse(String context, String path, Boolean isLoop, Integer offset) {
      this.context = context.toLowerCase();
      this.path = path == null ? null : path.toLowerCase();
      this.isLoop = isLoop;
      this.offset = offset;
    }
  }

  /**
   * One context level while collecting field paths: the rows of a child list (`key` is its
   * context key), or the entries of a groupBy over one (`isGroup`). A null key means the
   * level has nothing to query.
   */
  private class Ctx {
    String key;
    Boolean isGroup;
    Ctx(String key, Boolean isGroup) {
      this.key = key;
      this.isGroup = isGroup;
    }
  }

  /** A {{> Name}} tag: the block name and the tag's start and end offsets in the source. */
  public class Include {
    public String name;
    public Integer offset;
    public Integer endOffset;
  }

  /** A template error with a 1-based line and column. */
  public class TemplateError {
    @AuraEnabled
    public String message;
    @AuraEnabled
    public Integer line;
    @AuraEnabled
    public Integer column;

    public TemplateError(String message, Integer line, Integer column) {
      this.message = message;
      this.line = line;
      this.column = column;
    }

    public override String toString() {
      return 'Line ' + line + ', column ' + column + ': ' + message;
    }
  }

  private class ParseException extends Exception {
  }

  // ------------------------------------------------------------------ public API

  public static Template compile(String source) {
    return compile(source, true);
  }

  /**
   * `trackHtml` false compiles without following the source's HTML: nodes carry no attribute
   * context, and every {{ }} and {{{ }}} is escaped as if in element text ({{{ }}} compiles as
   * NODE_VAR, never sanitised as markup). For sources whose tags all sit in element text or quoted
   * attributes, such as normalised Word parts (ODDocxMerge). Null tracks.
   */
  public static Template compile(String source, Boolean trackHtml) {
    return new Parser(source == null ? '' : source, trackHtml != false).parse();
  }

  /** Errors only (empty list = valid). */
  public static List<TemplateError> validate(String source) {
    return compile(source).errors;
  }

  /**
   * The tag grammar as data, for clients that check or write templates (docs/contracts.md,
   * Tag grammar): helpers as { name: [min args, max args (-1 = unlimited), example?] } with the
   * documented casing, then blocks, loop variables, globals, the operators of `where` and the
   * data limits: `limits: { maxParentHops, maxLoopDepth, maxModelNodes }`.
   */
  public static Map<String, Object> grammar() {
    Map<String, Object> byName = new Map<String, Object>();
    for (String name : HELPERS.keySet()) {
      List<Integer> arity = HELPERS.get(name);
      List<Object> entry = new List<Object>{ arity[0], arity[1] };
      if (LIST_HELPER_EXAMPLES.containsKey(name)) {
        entry.add(LIST_HELPER_EXAMPLES.get(name));
      }
      byName.put(
        CASED_NAMES.containsKey(name) ? CASED_NAMES.get(name) : name,
        entry
      );
    }
    return new Map<String, Object>{
      'helpers' => byName,
      'blocks' => prefixed('#', new List<String>(BLOCKS)),
      'loopVars' => prefixed('@', new List<String>(LOOP_VARS)),
      'globals' => prefixed('$', GLOBAL_NAMES),
      'whereOps' => new List<String>(WHERE_OPS),
      'limits' => new Map<String, Object>{
        'maxParentHops' => ODQueryPlanner.MAX_PARENT_HOPS,
        'maxLoopDepth' => ODQueryPlanner.MAX_LOOP_DEPTH,
        'maxModelNodes' => ODQueryPlanner.MAX_MODEL_NODES
      }
    };
  }

  private static List<String> prefixed(String prefix, List<String> names) {
    List<String> out = new List<String>();
    for (String n : names) {
      out.add(prefix + n);
    }
    return out;
  }

  /**
   * Compile with caching. `key` identifies an immutable source (for example version Id plus
   * SystemModstamp); null skips the cache.
   */
  public static Template compileCached(String key, String source) {
    return compileCached(key, source, true);
  }

  /** compileCached with `trackHtml` as in compile; each mode has its own cache entry. */
  public static Template compileCached(
    String key,
    String source,
    Boolean trackHtml
  ) {
    Boolean track = trackHtml != false;
    if (String.isBlank(key)) {
      return compile(source, track);
    }
    String staticKey = track ? key : PLAIN_STATIC_PREFIX + key;
    Template t = STATIC_CACHE.get(staticKey);
    if (t != null) {
      return t;
    }
    String cacheKey = orgCacheKey(key, track);
    if (!orgCacheUnavailable) {
      try {
        Object cached = Cache.Org.get(cacheKey);
        if (cached instanceof Template) {
          t = (Template) cached;
        }
      } catch (Exception e) {
        // No default org partition or no capacity: static cache only.
        orgCacheUnavailable = true;
      }
    }
    if (t == null) {
      t = compile(source, track);
      if (t.isValid() && !orgCacheUnavailable) {
        try {
          Cache.Org.put(cacheKey, t);
        } catch (Exception e) {
          // Platform Cache is optional.
          orgCacheUnavailable = true;
        }
      }
    }
    STATIC_CACHE.put(staticKey, t);
    return t;
  }

  /**
   * Platform Cache key for a compile cache key: alphanumeric, and at most 50 characters for keys up
   * to 44. odtpl4: nodes (text too) carry their HTML attribute context; templates list includes.
   * odtxt4: compiled without HTML tracking.
   */
  @TestVisible
  private static String orgCacheKey(String key) {
    return orgCacheKey(key, true);
  }

  @TestVisible
  private static String orgCacheKey(String key, Boolean trackHtml) {
    return ((trackHtml ? 'odtpl4' : 'odtxt4') +
      key.replaceAll('[^A-Za-z0-9]', ''))
      .left(250);
  }

  @TestVisible
  private static void clearStaticCache() {
    STATIC_CACHE.clear();
  }

  // ------------------------------------------------------------------ field path collection

  private static void walk(
    List<Node> nodes,
    List<Ctx> ctx,
    Map<String, Set<String>> out,
    List<FieldUse> uses
  ) {
    if (nodes == null) {
      return;
    }
    for (Node n : nodes) {
      if (n.kind == NODE_TEXT) {
        continue;
      }
      if (n.kind == NODE_EACH) {
        Ctx loopCtx = listCtx(n.expr, ctx, out, uses);
        List<Ctx> innerStack = new List<Ctx>(ctx);
        innerStack.add(loopCtx == null ? new Ctx(null, false) : loopCtx);
        walk(n.body, innerStack, out, uses);
        walk(n.elseBody, ctx, out, uses);
        continue;
      }
      collectExpr(n.expr, ctx, out, uses);
      walk(n.body, ctx, out, uses);
      walk(n.elseBody, ctx, out, uses);
    }
  }

  private static void collectExpr(
    Expr e,
    List<Ctx> ctx,
    Map<String, Set<String>> out,
    List<FieldUse> uses
  ) {
    if (e == null) {
      return;
    }
    if (e.kind == EXPR_PATH && e.pathType == PATH_DATA) {
      Ctx target = targetCtx(ctx, e.up);
      // groupBy entries (Key, Count, Rows) are built by the merge engine, not queried.
      if (target.key != null && !target.isGroup) {
        ensure(out, target.key).add(e.rawPath);
        addUse(uses, target.key, e.rawPath, e.offset);
      }
      return;
    }
    if (isDataPath(e)) {
      // {{$Data.Terms.Body__c}}: field Body__c of the $Data.Terms records; {{$Data.Terms}} alone
      // (as in {{#if $Data.Terms}}) still loads them.
      String key = DATA_CONTEXT + e.rawSegs[0];
      ensure(out, key);
      addUse(uses, key, null, e.offset);
      if (e.rawSegs.size() > 1) {
        String path = String.join(tail(e.rawSegs, 1), '.');
        out.get(key).add(path);
        addUse(uses, key, path, e.offset);
      }
      return;
    }
    if (e.kind != EXPR_CALL) {
      return;
    }
    if (LIST_HELPERS.contains(e.helper)) {
      listCtx(e, ctx, out, uses);
      return;
    }
    if (e.helper == 'sum' || e.helper == 'count' || e.helper == 'chart') {
      collectListArgs(e, listCtx(e.args[0], ctx, out, uses), ctx, out, uses);
      return;
    }
    for (Expr a : e.args) {
      collectExpr(a, ctx, out, uses);
    }
  }

  /** Records a field use (`path`) or, with a null path, a child list use of `key`. */
  private static void addUse(
    List<FieldUse> uses,
    String key,
    String path,
    Integer offset
  ) {
    if (uses != null) {
      uses.add(new FieldUse(key, path, path == null, offset));
    }
  }

  /**
   * The context of the rows a list expression yields (a child relationship path, Rows inside a
   * groupBy loop, or a list helper over either), collecting the fields its helpers name. Any
   * other expression is collected as usual and gives null.
   */
  private static Ctx listCtx(
    Expr e,
    List<Ctx> ctx,
    Map<String, Set<String>> out,
    List<FieldUse> uses
  ) {
    if (e.kind == EXPR_PATH && e.pathType == PATH_DATA) {
      Ctx base = targetCtx(ctx, e.up);
      if (base.key == null) {
        return null;
      }
      if (base.isGroup) {
        return e.segs.size() == 1 &&
          e.segs[0] == 'rows'
          ? new Ctx(base.key, false)
          : null;
      }
      String key = joinCtx(base.key, e.rawPath);
      ensure(out, key);
      addUse(uses, key, null, e.offset);
      return new Ctx(key, false);
    }
    if (isDataPath(e)) {
      // {{#each $Data.Promotions}}: the rows of a $Data name, wherever the loop is written.
      String key = DATA_CONTEXT + String.join(e.rawSegs, '.');
      ensure(out, key);
      addUse(uses, key, null, e.offset);
      return new Ctx(key, false);
    }
    if (e.kind != EXPR_CALL || !LIST_HELPERS.contains(e.helper)) {
      collectExpr(e, ctx, out, uses);
      return null;
    }
    Ctx src = listCtx(e.args[0], ctx, out, uses);
    collectListArgs(e, src, ctx, out, uses);
    if (src == null) {
      return null;
    }
    return e.helper == 'groupby' ? new Ctx(src.key, true) : src;
  }

  /**
   * Arguments after the list: a quoted field name in second place belongs to the list's rows
   * (sum, where, sortBy, groupBy), as do the third and fourth of chart; other arguments resolve
   * where the helper is used.
   */
  private static void collectListArgs(
    Expr e,
    Ctx src,
    List<Ctx> ctx,
    Map<String, Set<String>> out,
    List<FieldUse> uses
  ) {
    for (Integer i = 1; i < e.args.size(); i++) {
      Expr a = e.args[i];
      if (a.kind != EXPR_STRING) {
        collectExpr(a, ctx, out, uses);
      } else if (
        (e.helper == 'chart' ? i >= 2 : i == 1 && e.helper != 'limit') &&
        src != null &&
        !src.isGroup &&
        String.isNotBlank((String) a.literal)
      ) {
        ensure(out, src.key).add((String) a.literal);
        addUse(uses, src.key, (String) a.literal, a.offset);
      }
    }
  }

  /** True for a $Data path with a name ({{$Data.Terms}}, {{$Data.Terms.Body__c}}). */
  private static Boolean isDataPath(Expr e) {
    return e.kind == EXPR_PATH &&
      e.pathType == PATH_GLOBAL &&
      e.globalName == DATA_GLOBAL &&
      e.rawSegs != null &&
      !e.rawSegs.isEmpty();
  }

  private static List<String> tail(List<String> items, Integer start) {
    List<String> out = new List<String>();
    for (Integer i = start; i < items.size(); i++) {
      out.add(items[i]);
    }
    return out;
  }

  private static Ctx targetCtx(List<Ctx> ctx, Integer up) {
    Integer idx = ctx.size() - 1 - (up == null ? 0 : up);
    return ctx[idx < 0 ? 0 : idx];
  }

  private static String joinCtx(String base, String path) {
    return String.isEmpty(base) ? path : base + '.' + path;
  }

  private static Set<String> ensure(Map<String, Set<String>> out, String key) {
    Set<String> s = out.get(key);
    if (s == null) {
      s = new Set<String>();
      out.put(key, s);
    }
    return s;
  }

  // ------------------------------------------------------------------ parser

  private class Frame {
    Node node;
    String name;
    Integer offset;
    Boolean inElse = false;
    Boolean implicitIf = false;
  }

  private class Tok {
    String kind; // '(' ')' 's' (string) 'w' (word)
    String value;
    Integer pos; // index in the expression text
    Integer endPos; // exclusive
    Tok(String kind, String value, Integer pos, Integer endPos) {
      this.kind = kind;
      this.value = value;
      this.pos = pos;
      this.endPos = endPos;
    }
  }

  /**
   * Follows the template's HTML (a small subset of the HTML tokenizer) so each {{ }} and {{{ }}}
   * tag knows whether it sits in text, an element or attribute name, an attribute value or a
   * script or style element. Block tags don't change the state; text is read in source order.
   */
  private class HtmlContext {
    private Integer state = H_DATA;
    private String tagName = '';
    private Boolean endTag = false;
    private String attrName = '';
    private Boolean nameHasTag = false;
    // script, style or another raw-text element while inside one.
    private String rawElement;
    private String quote = '';
    // The current value's text in the text being read, and whether the value started there.
    private String valueText = '';
    private Boolean valueStarted = false;

    void scan(String t) {
      valueText = '';
      valueStarted = false;
      Integer n = t.length();
      Integer i = 0;
      Matcher whole;
      while (i < n) {
        Integer st = state;
        if (st == H_DATA) {
          Integer lt = t.indexOf('<', i);
          if (lt < 0) {
            return;
          }
          // Fast path: a whole start or end tag in this text holds no tag of ours.
          if (whole == null) {
            whole = WHOLE_TAG.matcher(t);
          }
          whole.region(lt, n);
          if (whole.lookingAt()) {
            endTag = whole.group(1) == '/';
            tagName = whole.group(2).toLowerCase();
            endOfTag();
            i = whole.end();
            continue;
          }
          state = H_TAG_OPEN;
          i = lt + 1;
        } else if (st == H_VALUE_DQ || st == H_VALUE_SQ) {
          Integer q = t.indexOf(st == H_VALUE_DQ ? '"' : '\'', i);
          addValueText(t.substring(i, q < 0 ? n : q));
          if (q < 0) {
            return;
          }
          state = H_BEFORE_ATTR;
          i = q + 1;
        } else if (st == H_COMMENT || st == H_BOGUS) {
          String close = st == H_COMMENT ? '-->' : '>';
          Integer e = t.indexOf(close, i);
          if (e < 0) {
            return;
          }
          state = H_DATA;
          i = e + close.length();
        } else if (st == H_RAWTEXT) {
          String close = '</' + rawElement;
          Integer e = t.toLowerCase().indexOf(close, i);
          addValueText(t.substring(i, e < 0 ? n : e));
          if (e < 0) {
            return;
          }
          rawElement = null;
          tagName = close.substring(2);
          endTag = true;
          state = H_TAG_NAME;
          i = e + close.length();
        } else {
          i = step(t, i);
        }
      }
    }

    // One step inside a tag: a character, or a run of name or unquoted value characters.
    private Integer step(String t, Integer i) {
      Integer c = t.charAt(i);
      Integer st = state;
      Boolean ws = c == 32 || c == 9 || c == 10 || c == 13 || c == 12;
      if (st == H_TAG_OPEN || st == H_END_TAG_OPEN) {
        if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
          Integer e = runEnd(TAG_NAME_RUN, t, i);
          tagName = t.substring(i, e).toLowerCase();
          endTag = st == H_END_TAG_OPEN;
          state = H_TAG_NAME;
          return e;
        }
        if (st == H_TAG_OPEN && c == 47) {
          state = H_END_TAG_OPEN;
        } else if (st == H_TAG_OPEN && c == 33) {
          Boolean comment = t.mid(i + 1, 2) == '--';
          state = comment ? H_COMMENT : H_BOGUS;
          return i + (comment ? 3 : 1);
        } else if (st == H_TAG_OPEN && c == 63) {
          state = H_BOGUS;
        } else if (st == H_END_TAG_OPEN) {
          state = c == 62 ? H_DATA : H_BOGUS;
        } else {
          // "<" not followed by a letter is text; read this character again as text.
          state = H_DATA;
          return i;
        }
        return i + 1;
      }
      if (c == 62) {
        endOfTag();
        return i + 1;
      }
      if (st == H_TAG_NAME) {
        if (ws || c == 47) {
          state = H_BEFORE_ATTR;
          return i + 1;
        }
        Integer e = runEnd(TAG_NAME_RUN, t, i);
        tagName += t.substring(i, e).toLowerCase();
        return e;
      }
      if (st == H_ATTR_NAME || st == H_AFTER_ATTR_NAME || st == H_BEFORE_ATTR) {
        if (ws) {
          if (st == H_ATTR_NAME) {
            state = H_AFTER_ATTR_NAME;
          }
        } else if (c == 47) {
          state = H_BEFORE_ATTR;
        } else if (c == 61 && st != H_BEFORE_ATTR) {
          state = H_BEFORE_VALUE;
        } else {
          Integer e = runEnd(ATTR_NAME_RUN, t, i);
          String part = t.substring(i, e).toLowerCase();
          if (st == H_ATTR_NAME) {
            attrName += part;
          } else {
            attrName = part;
            nameHasTag = false;
            state = H_ATTR_NAME;
          }
          return e;
        }
        return i + 1;
      }
      if (st == H_BEFORE_VALUE) {
        if (c == 34 || c == 39) {
          startValue(c == 34 ? '"' : '\'');
          state = c == 34 ? H_VALUE_DQ : H_VALUE_SQ;
          return i + 1;
        }
        if (ws) {
          return i + 1;
        }
        startValue('');
        state = H_VALUE_UNQ;
      }
      // An unquoted value.
      if (ws) {
        state = H_BEFORE_ATTR;
        return i + 1;
      }
      Integer e = runEnd(UNQUOTED_RUN, t, i);
      addValueText(t.substring(i, e));
      return e;
    }

    // The end of the run of `run` characters starting at i; always past i, so a step moves on.
    private Integer runEnd(Pattern run, String t, Integer i) {
      Matcher m = run.matcher(t);
      m.region(i, t.length());
      return m.lookingAt() ? Math.max(m.end(), i + 1) : i + 1;
    }

    private void startValue(String q) {
      quote = q;
      valueText = '';
      valueStarted = true;
    }

    private void addValueText(String s) {
      if (String.isNotEmpty(s)) {
        valueText += s;
      }
    }

    // The attribute whose value is being read.
    private String valueName() {
      if (nameHasTag) {
        // Part of the name is merged: only its template text is known.
        return attrName.startsWith('on') ? 'on*' : '*';
      }
      return attrName;
    }

    private void endOfTag() {
      if (!endTag && RAW_ELEMENTS.contains(tagName)) {
        rawElement = tagName;
        startValue('"');
        state = H_RAWTEXT;
      } else {
        state = H_DATA;
      }
    }

    /**
     * Records on a text node the attribute value (or style element) it ends in, so the engine
     * can check a merged value together with everything rendered before it in that value.
     */
    void noteText(Node n) {
      Integer st = state;
      if (st == H_RAWTEXT) {
        if (rawElement != 'style') {
          return;
        }
        n.attr = 'style';
      } else if (st >= H_BEFORE_VALUE && st <= H_VALUE_UNQ) {
        n.attr = valueName();
      } else {
        return;
      }
      n.attrText = valueText;
      n.attrReset = valueStarted || st == H_BEFORE_VALUE;
    }

    /** Records where a {{ }} or {{{ }}} tag sits; a value merged there doesn't change the state. */
    void note(Node n) {
      Integer st = state;
      if (st == H_COMMENT || st == H_BOGUS) {
        // Escaped like {{ }}, so a {{{ }}} value can't end the comment.
        n.attr = '#comment';
      } else if (st == H_RAWTEXT) {
        if (rawElement == 'script') {
          n.attr = '#script';
        } else if (rawElement == 'style') {
          noteValue(n, 'style');
        }
      } else if (st == H_TAG_OPEN || st == H_END_TAG_OPEN || st == H_TAG_NAME) {
        n.attr = '#tag';
        n.attrQuote = '';
        n.attrPrefix = st == H_TAG_NAME ? tagName : '';
        if (st != H_TAG_NAME) {
          tagName = '';
          endTag = st == H_END_TAG_OPEN;
          state = H_TAG_NAME;
        }
      } else if (
        st == H_BEFORE_ATTR ||
        st == H_ATTR_NAME ||
        st == H_AFTER_ATTR_NAME
      ) {
        n.attr = '#name';
        n.attrQuote = '';
        n.attrPrefix = st == H_ATTR_NAME ? attrName : '';
        if (st != H_ATTR_NAME) {
          attrName = '';
        }
        nameHasTag = true;
        state = H_ATTR_NAME;
      } else if (st >= H_BEFORE_VALUE && st <= H_VALUE_UNQ) {
        if (st == H_BEFORE_VALUE) {
          startValue('');
          state = H_VALUE_UNQ;
        }
        noteValue(n, valueName());
      }
    }

    private void noteValue(Node n, String name) {
      n.attr = name;
      n.attrQuote = quote;
    }
  }

  private class Parser {
    private String src;
    private Integer len;
    private Template tpl = new Template();
    private List<Frame> stack = new List<Frame>();
    private List<Node> current;
    private List<Tok> toks;
    private Integer ti;
    // Source offset of the expression text being parsed.
    private Integer exprBase = 0;
    // Null when compiling without HTML tracking.
    private HtmlContext html;

    Parser(String src, Boolean trackHtml) {
      this.src = src;
      this.len = src.length();
      if (trackHtml) {
        html = new HtmlContext();
      }
    }

    Template parse() {
      current = tpl.nodes;
      Integer pos = 0;
      while (pos < len) {
        Integer open = src.indexOf('{{', pos);
        if (open < 0) {
          addText(src.substring(pos));
          break;
        }
        if (open > pos) {
          addText(src.substring(pos, open));
        }
        String head = src.mid(open, 5);
        if (head.startsWith('{{!--')) {
          Integer endC = src.indexOf('--}}', open + 5);
          if (endC < 0) {
            error('Comment is not closed with --}}', open);
            break;
          }
          pos = endC + 4;
          continue;
        }
        if (head.startsWith('{{!')) {
          Integer endC = src.indexOf('}}', open + 3);
          if (endC < 0) {
            error('Comment is not closed with }}', open);
            break;
          }
          pos = endC + 2;
          continue;
        }
        if (head.startsWith('{{{')) {
          Integer endR = src.indexOf('}}}', open + 3);
          if (endR < 0) {
            error('Tag is not closed with }}}', open);
            break;
          }
          String rawTriple = src.substring(open + 3, endR);
          handleVar(
            rawTriple.trim(),
            false,
            open,
            open + 3 + leadingSpace(rawTriple)
          );
          pos = endR + 3;
          continue;
        }
        Integer endT = src.indexOf('}}', open + 2);
        if (endT < 0) {
          error('Tag is not closed with }}', open);
          break;
        }
        String raw = src.substring(open + 2, endT);
        Integer innerStart = open + 2 + leadingSpace(raw);
        String innerText = raw.trim();
        if (innerText.startsWith('~')) {
          innerText = innerText.substring(1);
          innerStart += 1 + leadingSpace(innerText);
          innerText = innerText.trim();
        }
        if (innerText.endsWith('~')) {
          innerText = innerText.left(innerText.length() - 1).trim();
        }
        if (innerText.startsWith('>')) {
          handleInclude(innerText.substring(1).trim(), open, endT + 2);
        } else {
          handleTag(innerText, open, innerStart);
        }
        pos = endT + 2;
      }
      for (Integer i = stack.size() - 1; i >= 0; i--) {
        Frame f = stack[i];
        if (!f.implicitIf) {
          error(
            '{{#' + f.name + '}} is not closed. Add {{/' + f.name + '}}.',
            f.offset
          );
        }
      }
      return tpl;
    }

    private void addText(String text) {
      if (String.isEmpty(text)) {
        return;
      }
      Node n = new Node();
      n.kind = NODE_TEXT;
      n.text = text;
      current.add(n);
      if (html != null) {
        html.scan(text);
        html.noteText(n);
      }
    }

    /**
     * A content block tag {{> Name}} from `offset` to `endOffset`. Renders nothing here;
     * ODContentBlocks replaces it with the block's markup before the merge.
     */
    private void handleInclude(String name, Integer offset, Integer endOffset) {
      if (!BLOCK_NAME.matcher(name).matches()) {
        error(
          'Write a block name after {{>, for example {{> Standard_Terms}}',
          offset
        );
        return;
      }
      Include inc = new Include();
      inc.name = name;
      inc.offset = offset;
      inc.endOffset = endOffset;
      tpl.includes.add(inc);
    }

    /** `offset` is the tag's opening braces; `start` is where `innerText` begins in the source. */
    private void handleTag(String innerText, Integer offset, Integer start) {
      try {
        if (String.isEmpty(innerText)) {
          throw new ParseException('Empty tag {{}}');
        }
        String first = innerText.left(1);
        if (first == '#') {
          String rest = innerText.substring(1);
          openBlock(rest.trim(), offset, start + 1 + leadingSpace(rest));
        } else if (first == '/') {
          closeBlock(innerText.substring(1).trim().toLowerCase());
        } else if (innerText == 'else' || innerText.startsWith('else ')) {
          String rest = innerText.substring(4);
          elseTag(rest.trim(), offset, start + 4 + leadingSpace(rest));
        } else {
          handleVar(innerText, true, offset, start);
        }
      } catch (ParseException e) {
        error(e.getMessage(), offset);
      }
    }

    private void handleVar(
      String innerText,
      Boolean escape,
      Integer offset,
      Integer start
    ) {
      try {
        if (String.isEmpty(innerText)) {
          throw new ParseException('Empty tag');
        }
        Node n = new Node();
        // Without HTML tracking a {{{ }}} could sit in an attribute, so it is escaped like {{ }}.
        n.kind = escape || html == null ? NODE_VAR : NODE_RAW;
        if (!escape && html == null) {
          n.tripleStash = true;
        }
        n.offset = offset;
        n.expr = parseExpr(innerText, start);
        if (html != null) {
          html.note(n);
        }
        current.add(n);
      } catch (ParseException e) {
        error(e.getMessage(), offset);
      }
    }

    /** Characters a trim() removes from the start of `s`. */
    private Integer leadingSpace(String s) {
      Integer i = 0;
      while (i < s.length() && s.charAt(i) <= 32) {
        i++;
      }
      return i;
    }

    private void openBlock(String rest, Integer offset, Integer start) {
      Integer sp = indexOfSpace(rest);
      String name = (sp < 0 ? rest : rest.left(sp)).toLowerCase();
      String rawArgs = sp < 0 ? '' : rest.substring(sp);
      String args = rawArgs.trim();
      if (!BLOCKS.contains(name)) {
        throw new ParseException(
          'Unknown block helper {{#' + name + '}}. Use #each, #if or #unless.'
        );
      }
      if (String.isEmpty(args)) {
        throw new ParseException(
          '{{#' + name + '}} needs a value to test or loop over'
        );
      }
      Node n = new Node();
      n.kind = name == 'each'
        ? NODE_EACH
        : (name == 'if' ? NODE_IF : NODE_UNLESS);
      n.offset = offset;
      n.expr = parseExpr(args, start + sp + leadingSpace(rawArgs));
      if (n.kind == NODE_EACH && !isListExpr(n.expr)) {
        throw new ParseException(
          '{{#each}} needs a child relationship name or a list helper, for example {{#each Contacts}} or {{#each (sortBy Contacts "LastName")}}'
        );
      }
      n.body = new List<Node>();
      current.add(n);
      Frame f = new Frame();
      f.node = n;
      f.name = name;
      f.offset = offset;
      stack.add(f);
      current = n.body;
    }

    private void closeBlock(String name) {
      while (!stack.isEmpty() && stack[stack.size() - 1].implicitIf) {
        stack.remove(stack.size() - 1);
      }
      if (stack.isEmpty()) {
        throw new ParseException(
          '{{/' + name + '}} has no matching opening block'
        );
      }
      Frame top = stack.remove(stack.size() - 1);
      restoreCurrent();
      if (top.name != name) {
        throw new ParseException(
          'Expected {{/' + top.name + '}} but found {{/' + name + '}}'
        );
      }
    }

    private void elseTag(String rest, Integer offset, Integer start) {
      if (stack.isEmpty()) {
        throw new ParseException(
          '{{else}} must be inside {{#if}}, {{#unless}} or {{#each}}'
        );
      }
      Frame top = stack[stack.size() - 1];
      if (top.inElse) {
        throw new ParseException('A block can only have one {{else}}');
      }
      top.inElse = true;
      top.node.elseBody = new List<Node>();
      if (String.isEmpty(rest)) {
        current = top.node.elseBody;
        return;
      }
      Integer sp = indexOfSpace(rest);
      String kw = (sp < 0 ? rest : rest.left(sp)).toLowerCase();
      if (kw != 'if' || sp < 0 || top.name == 'each') {
        throw new ParseException(
          'Use {{else}} or {{else if condition}} inside {{#if}}'
        );
      }
      Node n = new Node();
      n.kind = NODE_IF;
      n.offset = offset;
      String rawCond = rest.substring(sp);
      n.expr = parseExpr(rawCond.trim(), start + sp + leadingSpace(rawCond));
      n.body = new List<Node>();
      top.node.elseBody.add(n);
      Frame f = new Frame();
      f.node = n;
      f.name = 'if';
      f.offset = offset;
      f.implicitIf = true;
      stack.add(f);
      current = n.body;
    }

    private void restoreCurrent() {
      if (stack.isEmpty()) {
        current = tpl.nodes;
      } else {
        Frame f = stack[stack.size() - 1];
        current = f.inElse ? f.node.elseBody : f.node.body;
      }
    }

    private Integer indexOfSpace(String s) {
      for (Integer i = 0; i < s.length(); i++) {
        Integer c = s.charAt(i);
        if (c == 32 || c == 9 || c == 10 || c == 13) {
          return i;
        }
      }
      return -1;
    }

    // ---- expressions

    /** Parses the expression `text`, which starts at source offset `start`. */
    private Expr parseExpr(String text, Integer start) {
      exprBase = start;
      toks = tokenize(text);
      ti = 0;
      List<Expr> items = parseList(false);
      if (items.isEmpty()) {
        throw new ParseException('Empty expression');
      }
      Expr result;
      if (items.size() == 1 && !isBareHelper(items[0])) {
        result = items[0];
      } else {
        result = makeCall(items);
        result.offset = items[0].offset;
        result.endOffset = items[items.size() - 1].endOffset;
      }
      noteGlobals(result);
      // A call written without parentheses is the whole tag; suggest fixes in the same form.
      lintArgs(result, items.size() > 1);
      return result;
    }

    // ---- helper argument kinds (docs/contracts.md, Helper arguments)

    private void lintArgs(Expr e, Boolean top) {
      if (e.kind != EXPR_CALL) {
        return;
      }
      for (Expr a : e.args) {
        lintArgs(a, false);
      }
      String h = e.helper;
      if (h == 'sum' || h == 'count') {
        lintList(e, top);
      }
      if (h == 'sum') {
        lintSumField(e, top);
      }
      if (
        (h == 'number' || h == 'round' || h == 'percent') && e.args.size() > 1
      ) {
        lintPlaces(e, top);
      }
      if (h == 'date' && e.args.size() > 1) {
        lintPattern(e, top);
      }
    }

    private void lintList(Expr e, Boolean top) {
      Expr listArg = e.args[0];
      if (isListExpr(listArg)) {
        return;
      }
      String example = e.helper == 'sum'
        ? '{{sum OpportunityLineItems "TotalPrice"}}'
        : '{{count OpportunityLineItems}}';
      if (listArg.kind == EXPR_STRING && isPathText((String) listArg.literal)) {
        lint(
          'Leave the quotes off the child list: ' +
          suggest(e, listArg, (String) listArg.literal, top),
          listArg.offset
        );
      } else {
        lint(
          'Helper "' +
            e.helper +
            '" needs a child list first, for example ' +
            example,
          listArg.offset
        );
      }
    }

    private void lintSumField(Expr e, Boolean top) {
      Expr field = e.args[1];
      if (field.kind == EXPR_STRING) {
        return;
      }
      if (
        field.kind == EXPR_PATH &&
        field.pathType == PATH_DATA &&
        field.up == 0
      ) {
        lint(
          'Put the field name in quotes: ' +
          suggest(e, field, '"' + field.rawPath + '"', top),
          field.offset
        );
      } else {
        lint(
          'Helper "sum" needs a field name in quotes, for example {{sum OpportunityLineItems "TotalPrice"}}',
          field.offset
        );
      }
    }

    private void lintPlaces(Expr e, Boolean top) {
      Expr places = e.args[1];
      if (
        places.kind != EXPR_STRING &&
        places.kind != EXPR_BOOL &&
        places.kind != EXPR_NULL
      ) {
        return;
      }
      String text = places.kind == EXPR_STRING
        ? ((String) places.literal).trim()
        : null;
      if (text != null && text.isNumeric()) {
        lint(
          'Write the number of decimal places without quotes: ' +
          suggest(e, places, text, top),
          places.offset
        );
        return;
      }
      String example = e.helper == 'number'
        ? '{{number Quantity 2}}'
        : (e.helper == 'round'
            ? '{{round Amount 2}}'
            : '{{percent Discount 1}}');
      lint(
        'Helper "' +
          e.helper +
          '" takes the number of decimal places as a number, for example ' +
          example,
        places.offset
      );
    }

    private void lintPattern(Expr e, Boolean top) {
      Expr pattern = e.args[1];
      if (pattern.kind == EXPR_STRING || pattern.kind == EXPR_CALL) {
        return;
      }
      if (pattern.kind == EXPR_PATH && pattern.pathType == PATH_DATA) {
        lint(
          'Put the date pattern in quotes: ' +
          suggest(e, pattern, '"' + text(pattern) + '"', top),
          pattern.offset
        );
      } else {
        lint(
          'Helper "date" takes the pattern in quotes, for example {{date CloseDate "d MMMM yyyy"}}',
          pattern.offset
        );
      }
    }

    private Boolean isPathText(String s) {
      return String.isNotBlank(s) &&
        !s.contains('..') &&
        !s.startsWith('.') &&
        !s.endsWith('.') &&
        PATH_CHARS.matcher(s).matches();
    }

    private String text(Expr e) {
      return src.substring(e.offset, e.endOffset);
    }

    /** The call as written with `arg` replaced, as a tag when it is the whole expression. */
    private String suggest(
      Expr call,
      Expr arg,
      String replacement,
      Boolean top
    ) {
      String fixed =
        src.substring(call.offset, arg.offset) +
        replacement +
        src.substring(arg.endOffset, call.endOffset);
      return top ? '{{' + fixed + '}}' : fixed;
    }

    private void noteGlobals(Expr e) {
      if (e.kind == EXPR_PATH && e.pathType == PATH_GLOBAL) {
        tpl.globals.add(e.globalName);
      } else if (e.kind == EXPR_CALL) {
        if (e.helper == 'qr') {
          tpl.usesQr = true;
        } else if (e.helper == 'barcode') {
          tpl.usesBarcode = true;
        } else if (e.helper == 'chart') {
          // Charts use the brand colour.
          tpl.globals.add('brand');
        }
        for (Expr a : e.args) {
          noteGlobals(a);
        }
      }
    }

    private List<Tok> tokenize(String s) {
      List<Tok> out = new List<Tok>();
      Integer i = 0;
      Integer n = s.length();
      while (i < n) {
        Integer c = s.charAt(i);
        if (c == 32 || c == 9 || c == 10 || c == 13) {
          i++;
        } else if (c == 40 || c == 41) {
          out.add(new Tok(c == 40 ? '(' : ')', null, i, i + 1));
          i++;
        } else if (c == 34 || c == 39) {
          List<String> buf = new List<String>();
          Integer j = i + 1;
          Boolean closed = false;
          while (j < n) {
            Integer d = s.charAt(j);
            if (d == 92 && j + 1 < n) {
              buf.add(s.mid(j + 1, 1));
              j += 2;
              continue;
            }
            if (d == c) {
              closed = true;
              break;
            }
            buf.add(s.mid(j, 1));
            j++;
          }
          if (!closed) {
            throw new ParseException('Text in quotes is not closed');
          }
          out.add(new Tok('s', String.join(buf, ''), i, j + 1));
          i = j + 1;
        } else {
          Integer j = i;
          while (j < n) {
            Integer d = s.charAt(j);
            if (
              d == 32 ||
              d == 9 ||
              d == 10 ||
              d == 13 ||
              d == 40 ||
              d == 41 ||
              d == 34 ||
              d == 39
            ) {
              break;
            }
            j++;
          }
          out.add(new Tok('w', s.substring(i, j), i, j));
          i = j;
        }
      }
      return out;
    }

    private List<Expr> parseList(Boolean inParen) {
      List<Expr> items = new List<Expr>();
      while (ti < toks.size()) {
        Tok t = toks[ti];
        if (t.kind == ')') {
          if (!inParen) {
            throw new ParseException('Unexpected )');
          }
          ti++;
          return items;
        }
        ti++;
        if (t.kind == '(') {
          List<Expr> sub = parseList(true);
          if (sub.isEmpty()) {
            throw new ParseException('Empty ( )');
          }
          Expr call = makeCall(sub);
          call.offset = exprBase + t.pos;
          call.endOffset = exprBase + toks[ti - 1].endPos;
          items.add(call);
        } else {
          Expr a = atom(t);
          a.offset = exprBase + t.pos;
          a.endOffset = exprBase + t.endPos;
          items.add(a);
        }
      }
      if (inParen) {
        throw new ParseException('Missing )');
      }
      return items;
    }

    /**
     * True for a tag that is only the name of a helper that takes no arguments ({{typeOf}}), which
     * is a call, not a field.
     */
    private Boolean isBareHelper(Expr e) {
      if (
        e.kind != EXPR_PATH ||
        e.pathType != PATH_DATA ||
        e.up != 0 ||
        e.segs.size() != 1
      ) {
        return false;
      }
      List<Integer> arity = HELPERS.get(e.rawPath.toLowerCase());
      return arity != null && arity[0] == 0;
    }

    private Expr makeCall(List<Expr> items) {
      Expr head = items[0];
      if (
        head.kind != EXPR_PATH ||
        head.pathType != PATH_DATA ||
        head.up != 0 ||
        head.segs.size() != 1
      ) {
        throw new ParseException(
          'Expected a helper name, for example (eq StageName "Closed Won")'
        );
      }
      String name = head.rawPath.toLowerCase();
      List<Integer> arity = HELPERS.get(name);
      if (arity == null) {
        throw new ParseException('Unknown helper "' + head.rawPath + '"');
      }
      Integer argc = items.size() - 1;
      if (argc < arity[0] || (arity[1] >= 0 && argc > arity[1])) {
        String expected = arity[0] == arity[1]
          ? String.valueOf(arity[0])
          : (arity[1] < 0
              ? 'at least ' + arity[0]
              : arity[0] + ' to ' + arity[1]);
        throw new ParseException(
          'Helper "' +
            (CASED_NAMES.containsKey(name) ? CASED_NAMES.get(name) : name) +
            '" takes ' +
            expected +
            ' argument' +
            (expected == '1' ? '' : 's') +
            ', not ' +
            argc
        );
      }
      Expr call = new Expr();
      call.kind = EXPR_CALL;
      call.helper = name;
      call.helperCode = HELPER_CODES.get(name);
      call.args = new List<Expr>();
      for (Integer i = 1; i < items.size(); i++) {
        call.args.add(items[i]);
      }
      if (LIST_HELPERS.contains(name)) {
        checkListHelper(call);
      } else if (name == 'chart') {
        checkChart(call);
      }
      return call;
    }

    /**
     * A child relationship path, a $Data name, or a list helper call (Rows inside groupBy is a
     * path).
     */
    private Boolean isListExpr(Expr e) {
      return (e.kind == EXPR_PATH &&
        e.pathType == PATH_DATA) ||
        isDataPath(e) ||
        (e.kind == EXPR_CALL && LIST_HELPERS.contains(e.helper));
    }

    /** Misuse of where, sortBy, limit and groupBy: the list, the quoted field, operator and direction. */
    private void checkListHelper(Expr call) {
      String name = LIST_HELPER_NAMES.get(call.helper);
      String example = LIST_HELPER_EXAMPLES.get(call.helper);
      if (!isListExpr(call.args[0])) {
        throw new ParseException(
          'Helper "' +
            name +
            '" needs a child list first, for example ' +
            example
        );
      }
      if (call.helper == 'limit') {
        Expr n = call.args[1];
        if (
          n.kind == EXPR_STRING ||
          n.kind == EXPR_BOOL ||
          n.kind == EXPR_NULL
        ) {
          throw new ParseException(
            'Helper "limit" needs a number of rows, for example ' + example
          );
        }
        return;
      }
      Expr field = call.args[1];
      String fieldName = field.kind == EXPR_STRING
        ? (String) field.literal
        : null;
      if (
        String.isBlank(fieldName) ||
        fieldName.contains('..') ||
        fieldName.startsWith('.') ||
        fieldName.endsWith('.') ||
        !PATH_CHARS.matcher(fieldName).matches()
      ) {
        throw new ParseException(
          'Helper "' +
            name +
            '" needs a field name in quotes, for example ' +
            example
        );
      }
      if (call.helper == 'where' && call.args.size() == 4) {
        Expr op = call.args[2];
        if (
          op.kind != EXPR_STRING ||
          !WHERE_OPS.contains(((String) op.literal).toLowerCase())
        ) {
          throw new ParseException(
            'Helper "where" takes the operator "eq", "ne", "gt", "gte", "lt" or "lte" in quotes, for example (where OpportunityLineItems "Quantity" "gt" 10)'
          );
        }
        op.literal = ((String) op.literal).toLowerCase();
      }
      if (call.helper == 'sortby' && call.args.size() == 3) {
        Expr dir = call.args[2];
        String d = dir.kind == EXPR_STRING
          ? ((String) dir.literal).toLowerCase()
          : null;
        if (d != 'asc' && d != 'desc') {
          throw new ParseException(
            'Helper "sortBy" sorts "asc" or "desc", for example ' + example
          );
        }
        dir.literal = d;
      }
    }

    /** {{chart List "type" "LabelField" "ValueField"}} (docs/contracts.md, Charts). */
    private void checkChart(Expr call) {
      String example = '{{chart OpportunityLineItems "bar" "Product2.Name" "TotalPrice"}}';
      if (!isListExpr(call.args[0])) {
        throw new ParseException(
          'Helper "chart" needs a child list first, for example ' + example
        );
      }
      Expr type = call.args[1];
      String t = type.kind == EXPR_STRING
        ? ((String) type.literal).toLowerCase()
        : null;
      if (!ODChart.TYPES.contains(t)) {
        throw new ParseException(
          'Helper "chart" draws "bar", "line" or "pie" in quotes, for example ' +
          example
        );
      }
      type.literal = t;
      for (Integer i = 2; i < 4; i++) {
        Expr field = call.args[i];
        String fieldName = field.kind == EXPR_STRING
          ? (String) field.literal
          : null;
        if (!isPathText(fieldName)) {
          throw new ParseException(
            'Helper "chart" needs the label and value field names in quotes, for example ' +
            example
          );
        }
      }
    }

    private Expr atom(Tok t) {
      Expr e = new Expr();
      if (t.kind == 's') {
        e.kind = EXPR_STRING;
        e.literal = t.value;
        return e;
      }
      String w = t.value;
      String lw = w.toLowerCase();
      if (lw == 'true' || lw == 'false') {
        e.kind = EXPR_BOOL;
        e.literal = lw == 'true';
        return e;
      }
      if (lw == 'null') {
        e.kind = EXPR_NULL;
        return e;
      }
      Integer c0 = w.charAt(0);
      if ((c0 >= 48 && c0 <= 57) || (c0 == 45 && w.length() > 1)) {
        try {
          e.literal = Decimal.valueOf(w);
          e.kind = EXPR_NUMBER;
          return e;
        } catch (Exception ex) {
          throw new ParseException('"' + w + '" is not a number');
        }
      }
      return parsePath(w);
    }

    private Expr parsePath(String word) {
      Expr e = new Expr();
      e.kind = EXPR_PATH;
      String w = word;
      if (w == 'this' || w == '.') {
        e.pathType = PATH_THIS;
        e.rawPath = w;
        return e;
      }
      if (w.startsWith('this.')) {
        w = w.substring(5);
      }
      while (w.startsWith('../')) {
        e.up++;
        w = w.substring(3);
      }
      if (w.startsWith('@')) {
        String name = w.substring(1).toLowerCase();
        if (!LOOP_VARS.contains(name)) {
          throw new ParseException(
            'Unknown loop variable @' +
              w.substring(1) +
              '. Use @index, @number, @first or @last.'
          );
        }
        e.pathType = PATH_LOOP;
        e.globalName = name;
        e.rawPath = w;
        return e;
      }
      if (w.startsWith('$')) {
        List<String> parts = w.substring(1).split('\\.');
        String root = parts[0].toLowerCase();
        if (!GLOBAL_ROOTS.contains(root)) {
          throw new ParseException(
            'Unknown variable ' +
              w +
              '. Use $Org, $User, $Brand, $Record, $Today, $Now, $Locale, $Language or $Data.'
          );
        }
        e.pathType = PATH_GLOBAL;
        e.globalName = root;
        e.rawPath = w;
        e.rawSegs = new List<String>();
        e.segs = new List<String>();
        for (Integer i = 1; i < parts.size(); i++) {
          e.rawSegs.add(parts[i]);
          e.segs.add(parts[i].toLowerCase());
        }
        return e;
      }
      if (
        String.isEmpty(w) ||
        w.contains('..') ||
        w.startsWith('.') ||
        w.endsWith('.') ||
        !PATH_CHARS.matcher(w).matches()
      ) {
        throw new ParseException('"' + word + '" is not a valid field path');
      }
      e.pathType = PATH_DATA;
      e.rawPath = w;
      e.rawSegs = w.split('\\.');
      e.segs = w.toLowerCase().split('\\.');
      return e;
    }

    private void error(String message, Integer offset) {
      tpl.errors.add(at(message, offset));
    }

    private void lint(String message, Integer offset) {
      tpl.lint.add(at(message, offset));
    }

    private TemplateError at(String message, Integer offset) {
      Integer off = Math.min(Math.max(offset, 0), len);
      String before = src.left(off);
      Integer line = before.countMatches('\n') + 1;
      Integer lastNl = before.lastIndexOf('\n');
      Integer col = off - lastNl;
      return new TemplateError(message, line, col);
    }
  }
}
