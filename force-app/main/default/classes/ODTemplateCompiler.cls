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
    'yesno' => new List<Integer>{ 1, 3 }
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
    'yesno' => 41
  };

  // Correctly cased names of the camel-case helpers, for argument count errors.
  private static final Map<String, String> CASED_NAMES = new Map<String, String>{
    'sortby' => 'sortBy',
    'groupby' => 'groupBy',
    'adddays' => 'addDays',
    'addmonths' => 'addMonths',
    'daysbetween' => 'daysBetween'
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

  private static final Set<String> GLOBAL_ROOTS = new Set<String>{
    'org',
    'user',
    'brand',
    'today',
    'now',
    'record',
    'locale',
    'language'
  };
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
  private static final Map<String, Template> STATIC_CACHE = new Map<String, Template>();

  /** One compiled node. */
  public class Node {
    public Integer kind;
    public String text;
    public Expr expr;
    public List<Node> body;
    public List<Node> elseBody;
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
    // Engine-side cache of the field kind for the last container type seen.
    public String cachedType;
    public String cachedKind;
  }

  /** A compiled template. */
  public class Template {
    public List<Node> nodes = new List<Node>();
    public List<TemplateError> errors = new List<TemplateError>();
    public Set<String> globals = new Set<String>();
    public Boolean usesQr = false;
    public Boolean usesBarcode = false;

    public Boolean isValid() {
      return errors.isEmpty();
    }

    /**
     * Field paths used at each context level. Key '' is the root record, 'Contacts' a first-level
     * loop, 'Contacts.Cases' a second-level loop. Values are paths relative to that context.
     * `../` references and helper arguments are included at the level they resolve to.
     */
    public Map<String, Set<String>> collectFieldPaths() {
      Map<String, Set<String>> out = new Map<String, Set<String>>{
        '' => new Set<String>()
      };
      walk(nodes, new List<Ctx>{ new Ctx('', false) }, out);
      return out;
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
    return new Parser(source == null ? '' : source).parse();
  }

  /** Errors only (empty list = valid). */
  public static List<TemplateError> validate(String source) {
    return compile(source).errors;
  }

  /**
   * Compile with caching. `key` identifies an immutable source (for example version Id plus
   * SystemModstamp); null skips the cache.
   */
  public static Template compileCached(String key, String source) {
    if (String.isBlank(key)) {
      return compile(source);
    }
    Template t = STATIC_CACHE.get(key);
    if (t != null) {
      return t;
    }
    String cacheKey = 'odtpl' + key.replaceAll('[^A-Za-z0-9]', '');
    cacheKey = cacheKey.left(250);
    try {
      Object cached = Cache.Org.get(cacheKey);
      if (cached instanceof Template) {
        t = (Template) cached;
      }
    } catch (Exception e) {
      // No default org partition or no capacity: static cache only.
      t = null;
    }
    if (t == null) {
      t = compile(source);
      if (t.isValid()) {
        try {
          Cache.Org.put(cacheKey, t);
        } catch (Exception e) {
          // Platform Cache is optional.
          t.usesQr = t.usesQr;
        }
      }
    }
    STATIC_CACHE.put(key, t);
    return t;
  }

  @TestVisible
  private static void clearStaticCache() {
    STATIC_CACHE.clear();
  }

  // ------------------------------------------------------------------ field path collection

  private static void walk(
    List<Node> nodes,
    List<Ctx> ctx,
    Map<String, Set<String>> out
  ) {
    if (nodes == null) {
      return;
    }
    for (Node n : nodes) {
      if (n.kind == NODE_TEXT) {
        continue;
      }
      if (n.kind == NODE_EACH) {
        Ctx loopCtx = listCtx(n.expr, ctx, out);
        List<Ctx> innerStack = new List<Ctx>(ctx);
        innerStack.add(loopCtx == null ? new Ctx(null, false) : loopCtx);
        walk(n.body, innerStack, out);
        walk(n.elseBody, ctx, out);
        continue;
      }
      collectExpr(n.expr, ctx, out);
      walk(n.body, ctx, out);
      walk(n.elseBody, ctx, out);
    }
  }

  private static void collectExpr(
    Expr e,
    List<Ctx> ctx,
    Map<String, Set<String>> out
  ) {
    if (e == null) {
      return;
    }
    if (e.kind == EXPR_PATH && e.pathType == PATH_DATA) {
      Ctx target = targetCtx(ctx, e.up);
      // groupBy entries (Key, Count, Rows) are built by the merge engine, not queried.
      if (target.key != null && !target.isGroup) {
        ensure(out, target.key).add(e.rawPath);
      }
      return;
    }
    if (e.kind != EXPR_CALL) {
      return;
    }
    if (LIST_HELPERS.contains(e.helper)) {
      listCtx(e, ctx, out);
      return;
    }
    if (e.helper == 'sum' || e.helper == 'count') {
      collectListArgs(e, listCtx(e.args[0], ctx, out), ctx, out);
      return;
    }
    for (Expr a : e.args) {
      collectExpr(a, ctx, out);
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
    Map<String, Set<String>> out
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
      return new Ctx(key, false);
    }
    if (e.kind != EXPR_CALL || !LIST_HELPERS.contains(e.helper)) {
      collectExpr(e, ctx, out);
      return null;
    }
    Ctx src = listCtx(e.args[0], ctx, out);
    collectListArgs(e, src, ctx, out);
    if (src == null) {
      return null;
    }
    return e.helper == 'groupby' ? new Ctx(src.key, true) : src;
  }

  /**
   * Arguments after the list: a quoted field name in second place belongs to the list's rows
   * (sum, where, sortBy, groupBy); other arguments resolve where the helper is used.
   */
  private static void collectListArgs(
    Expr e,
    Ctx src,
    List<Ctx> ctx,
    Map<String, Set<String>> out
  ) {
    for (Integer i = 1; i < e.args.size(); i++) {
      Expr a = e.args[i];
      if (a.kind != EXPR_STRING) {
        collectExpr(a, ctx, out);
      } else if (
        i == 1 &&
        e.helper != 'limit' &&
        src != null &&
        !src.isGroup &&
        String.isNotBlank((String) a.literal)
      ) {
        ensure(out, src.key).add((String) a.literal);
      }
    }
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
    Tok(String kind, String value) {
      this.kind = kind;
      this.value = value;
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

    Parser(String src) {
      this.src = src;
      this.len = src.length();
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
          handleVar(src.substring(open + 3, endR).trim(), false, open);
          pos = endR + 3;
          continue;
        }
        Integer endT = src.indexOf('}}', open + 2);
        if (endT < 0) {
          error('Tag is not closed with }}', open);
          break;
        }
        String innerText = src.substring(open + 2, endT).trim();
        if (innerText.startsWith('~')) {
          innerText = innerText.substring(1).trim();
        }
        if (innerText.endsWith('~')) {
          innerText = innerText.left(innerText.length() - 1).trim();
        }
        handleTag(innerText, open);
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
    }

    private void handleTag(String innerText, Integer offset) {
      try {
        if (String.isEmpty(innerText)) {
          throw new ParseException('Empty tag {{}}');
        }
        String first = innerText.left(1);
        if (first == '#') {
          openBlock(innerText.substring(1).trim(), offset);
        } else if (first == '/') {
          closeBlock(innerText.substring(1).trim().toLowerCase());
        } else if (innerText == 'else' || innerText.startsWith('else ')) {
          elseTag(innerText.substring(4).trim(), offset);
        } else {
          handleVar(innerText, true, offset);
        }
      } catch (ParseException e) {
        error(e.getMessage(), offset);
      }
    }

    private void handleVar(String innerText, Boolean escape, Integer offset) {
      try {
        if (String.isEmpty(innerText)) {
          throw new ParseException('Empty tag');
        }
        Node n = new Node();
        n.kind = escape ? NODE_VAR : NODE_RAW;
        n.expr = parseExpr(innerText);
        current.add(n);
      } catch (ParseException e) {
        error(e.getMessage(), offset);
      }
    }

    private void openBlock(String rest, Integer offset) {
      Integer sp = indexOfSpace(rest);
      String name = (sp < 0 ? rest : rest.left(sp)).toLowerCase();
      String args = sp < 0 ? '' : rest.substring(sp).trim();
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
      n.expr = parseExpr(args);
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

    private void elseTag(String rest, Integer offset) {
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
      n.expr = parseExpr(rest.substring(sp).trim());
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

    private Expr parseExpr(String text) {
      toks = tokenize(text);
      ti = 0;
      List<Expr> items = parseList(false);
      if (items.isEmpty()) {
        throw new ParseException('Empty expression');
      }
      Expr result = items.size() == 1 ? items[0] : makeCall(items);
      noteGlobals(result);
      return result;
    }

    private void noteGlobals(Expr e) {
      if (e.kind == EXPR_PATH && e.pathType == PATH_GLOBAL) {
        tpl.globals.add(e.globalName);
      } else if (e.kind == EXPR_CALL) {
        if (e.helper == 'qr') {
          tpl.usesQr = true;
        } else if (e.helper == 'barcode') {
          tpl.usesBarcode = true;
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
          out.add(new Tok(c == 40 ? '(' : ')', null));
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
          out.add(new Tok('s', String.join(buf, '')));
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
          out.add(new Tok('w', s.substring(i, j)));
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
          items.add(makeCall(sub));
        } else {
          items.add(atom(t));
        }
      }
      if (inParen) {
        throw new ParseException('Missing )');
      }
      return items;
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
      }
      return call;
    }

    /** A child relationship path, or a list helper call (Rows inside groupBy is a path). */
    private Boolean isListExpr(Expr e) {
      return (e.kind == EXPR_PATH && e.pathType == PATH_DATA) ||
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
              '. Use $Org, $User, $Brand, $Record, $Today, $Now, $Locale or $Language.'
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
      Integer off = Math.min(Math.max(offset, 0), len);
      String before = src.left(off);
      Integer line = before.countMatches('\n') + 1;
      Integer lastNl = before.lastIndexOf('\n');
      Integer col = off - lastNl;
      tpl.errors.add(new TemplateError(message, line, col));
    }
  }
}
