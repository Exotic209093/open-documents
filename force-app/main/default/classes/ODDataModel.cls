/**
 * Data model definitions (docs/contracts.md, Data models): parses the JSON stored in
 * Document_Data_Model_Version__c.Definition__c (format 1) and validates it against the org's
 * schema, as the running user sees it. Validation reads describes only; it never queries records.
 * Unknown keys are kept in each `raw` map, so newer builders don't break older readers.
 */
public with sharing class ODDataModel {
  /** Newest definition format this package reads. */
  public static final Integer FORMAT = 1;
  public static final Integer MAX_NODES = ODQueryPlanner.MAX_MODEL_NODES;
  public static final Integer MAX_LIST_LEVELS = ODQueryPlanner.MAX_LOOP_DEPTH;
  public static final Integer MAX_LOOKUPS = ODQueryPlanner.MAX_PARENT_HOPS;
  public static final Integer MAX_RECURSION = 100;
  public static final Integer DEFAULT_RECURSION = 10;
  public static final Integer MAX_SORT_KEYS = 3;

  public static final String SEVERITY_ERROR = 'error';
  public static final String SEVERITY_WARNING = 'warning';

  public static final Set<String> KINDS = new Set<String>{
    'parent',
    'poly',
    'children',
    'junction',
    'recursive',
    'query',
    'rollup',
    'computed'
  };
  public static final Set<String> OPERATORS = new Set<String>{
    'eq',
    'ne',
    'gt',
    'gte',
    'lt',
    'lte',
    'in',
    'notIn',
    'like',
    'isNull',
    'notNull'
  };
  public static final Set<String> ROLLUP_FUNCTIONS = new Set<String>{
    'count',
    'sum',
    'avg',
    'min',
    'max'
  };
  /** Filter values that stand for a value at run time. */
  public static final Set<String> RUNTIME_VALUES = new Set<String>{
    '$Today',
    '$Now',
    '$User.Id'
  };
  // Kinds whose nodes may hold nodes of their own, on the object they lead to.
  private static final Set<String> CONTAINERS = new Set<String>{
    'parent',
    'children',
    'junction',
    'recursive',
    'query'
  };
  // Kinds that add a list level.
  private static final Set<String> LIST_KINDS = new Set<String>{
    'children',
    'junction'
  };
  private static final Set<String> STATS_COUNTS = new Set<String>{
    'p50',
    'p95',
    'max',
    'records'
  };
  private static final Pattern NAME = Pattern.compile('[A-Za-z][A-Za-z0-9_]*');
  private static final Pattern MEASURED = Pattern.compile(
    '\\d{4}-\\d{2}-\\d{2}'
  );

  /** A definition that can't be read: `code` is INVALID_MODEL_JSON or UNSUPPORTED_MODEL_FORMAT. */
  public class ModelException extends Exception {
    public String code;
  }

  /** A parsed definition. `raw` is the whole JSON object, unknown keys included. */
  public class Definition {
    public Integer format;
    public String root;
    public Boolean strict = false;
    public String notes;
    public List<Node> nodes = new List<Node>();
    /** Node id => row counts ({ p50, p95, max, records, measured }). */
    public Map<String, Object> stats = new Map<String, Object>();
    public Map<String, Object> raw;
  }

  /**
   * One node. Which keys apply depends on `kind` (docs/contracts.md, Data models); the others
   * stay null. `raw` is the node's JSON object, unknown keys included.
   */
  public class Node {
    public String id;
    public String kind;
    public String path;
    public String alias;
    public Boolean required;
    public Map<String, Object> filter;
    public List<Object> sortBy;
    public Object rowLimit;
    public List<Object> fields;
    // query
    public String objectName;
    public Boolean single;
    // recursive
    public String direction;
    public Object maxDepth;
    // poly
    public List<Object> types;
    // junction
    public String rowAs;
    public Boolean distinct;
    // rollup
    public String fn;
    public String ofNode;
    public String field;
    public Boolean limited;
    // computed
    public String expr;
    public List<Node> nodes = new List<Node>();
    public Map<String, Object> raw;
  }

  /**
   * One problem: `nodeId` (null for the definition itself), `path` (where in the definition:
   * `nodes[0].filter.all[1]`), `severity` (error or warning), `code` and a message for the author.
   */
  public class Issue {
    @AuraEnabled
    public String nodeId;
    @AuraEnabled
    public String path;
    @AuraEnabled
    public String severity;
    @AuraEnabled
    public String code;
    @AuraEnabled
    public String message;
  }

  // ------------------------------------------------------------------ parse

  /**
   * Reads a definition. Throws ModelException INVALID_MODEL_JSON when it isn't a JSON object
   * with a list of node objects, and UNSUPPORTED_MODEL_FORMAT when its format is newer than
   * FORMAT. Values of the wrong type read as null; validate reports them.
   */
  public static Definition parse(String json) {
    Object untyped;
    try {
      untyped = String.isBlank(json)
        ? null
        : System.JSON.deserializeUntyped(json);
    } catch (Exception e) {
      throw modelError(
        'INVALID_MODEL_JSON',
        'The data model is not valid JSON: ' + e.getMessage()
      );
    }
    if (!(untyped instanceof Map<String, Object>)) {
      throw modelError(
        'INVALID_MODEL_JSON',
        'The data model must be a JSON object.'
      );
    }
    Map<String, Object> m = (Map<String, Object>) untyped;
    Definition d = new Definition();
    d.raw = m;
    Object fmt = m.get('format');
    d.format = fmt instanceof Integer ? (Integer) fmt : null;
    if (d.format != null && d.format > FORMAT) {
      throw modelError(
        'UNSUPPORTED_MODEL_FORMAT',
        'This data model uses format ' +
          d.format +
          '; this version of Open Documents reads format ' +
          FORMAT +
          '. Update the package.'
      );
    }
    d.root = text(m.get('root'));
    d.strict = m.get('strict') == true;
    d.notes = text(m.get('notes'));
    d.nodes = nodes(m.get('nodes'));
    if (m.get('stats') instanceof Map<String, Object>) {
      d.stats = (Map<String, Object>) m.get('stats');
    }
    return d;
  }

  private static ModelException modelError(String code, String message) {
    ModelException e = new ModelException(message);
    e.code = code;
    return e;
  }

  private static List<Node> nodes(Object value) {
    List<Node> out = new List<Node>();
    if (value == null) {
      return out;
    }
    if (!(value instanceof List<Object>)) {
      throw modelError(
        'INVALID_MODEL_JSON',
        '"nodes" must be a list of node objects.'
      );
    }
    for (Object item : (List<Object>) value) {
      if (!(item instanceof Map<String, Object>)) {
        throw modelError(
          'INVALID_MODEL_JSON',
          '"nodes" must be a list of node objects.'
        );
      }
      out.add(node((Map<String, Object>) item));
    }
    return out;
  }

  private static Node node(Map<String, Object> m) {
    Node n = new Node();
    n.raw = m;
    n.id = text(m.get('id'));
    n.kind = text(m.get('kind'));
    n.path = text(m.get('path'));
    n.alias = text(m.get('alias'));
    n.required = m.get('required') == true;
    n.filter = m.get('filter') instanceof Map<String, Object>
      ? (Map<String, Object>) m.get('filter')
      : null;
    n.sortBy = m.get('sort') instanceof List<Object>
      ? (List<Object>) m.get('sort')
      : null;
    n.rowLimit = m.get('limit');
    n.fields = m.get('fields') instanceof List<Object>
      ? (List<Object>) m.get('fields')
      : null;
    n.objectName = text(m.get('object'));
    n.single = m.get('single') == true;
    n.direction = text(m.get('direction'));
    n.maxDepth = m.get('maxDepth');
    n.types = m.get('types') instanceof List<Object>
      ? (List<Object>) m.get('types')
      : null;
    n.rowAs = text(m.get('rowAs'));
    n.distinct = m.get('distinct') == true;
    n.fn = text(m.get('fn'));
    n.ofNode = text(m.get('of'));
    n.field = text(m.get('field'));
    n.limited = m.get('limited') == true;
    n.expr = text(m.get('expr'));
    n.nodes = nodes(m.get('nodes'));
    return n;
  }

  private static String text(Object v) {
    return v instanceof String ? (String) v : null;
  }

  // ------------------------------------------------------------------ validate

  /** Validates a definition's JSON; a definition that can't be read is one error issue. */
  public static List<Issue> validate(String json) {
    Definition d;
    try {
      d = parse(json);
    } catch (ModelException e) {
      Validation v = new Validation();
      v.add(null, '', SEVERITY_ERROR, e.code, e.getMessage());
      return v.issues;
    }
    return validate(d);
  }

  /** True when `issues` has an error (publishing a model refuses it). */
  public static Boolean hasErrors(List<Issue> issues) {
    for (Issue i : issues) {
      if (i.severity == SEVERITY_ERROR) {
        return true;
      }
    }
    return false;
  }

  // ------------------------------------------------------------------ binding and pinning

  /** The data model a template version is bound to (ODTemplateController.getTemplate). */
  public class Binding {
    @AuraEnabled
    public Id modelId;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public Id versionId;
    @AuraEnabled
    public Integer versionNumber;
    /** The model's highest published version number: newer than versionNumber offers Update. */
    @AuraEnabled
    public Integer latestVersionNumber;
  }

  /**
   * The data model template version `templateVersionId` is bound to (user mode), or null when it
   * is unbound or the user can't read the binding or the model.
   */
  public static Binding binding(Id templateVersionId) {
    if (templateVersionId == null) {
      return null;
    }
    try {
      List<Document_Template_Version__c> tvs = [
        SELECT
          Data_Model_Version__c,
          Data_Model_Version__r.Version_Number__c,
          Data_Model_Version__r.Data_Model__c,
          Data_Model_Version__r.Data_Model__r.Name
        FROM Document_Template_Version__c
        WHERE Id = :templateVersionId
        WITH USER_MODE
        LIMIT 1
      ];
      if (tvs.isEmpty() || tvs[0].Data_Model_Version__c == null) {
        return null;
      }
      Document_Data_Model_Version__c mv = tvs[0].Data_Model_Version__r;
      if (mv == null || mv.Data_Model__c == null) {
        return null;
      }
      Binding b = new Binding();
      b.modelId = mv.Data_Model__c;
      b.name = mv.Data_Model__r.Name;
      b.versionId = tvs[0].Data_Model_Version__c;
      b.versionNumber = mv.Version_Number__c?.intValue();
      for (AggregateResult ar : [
        SELECT MAX(Version_Number__c) latest
        FROM Document_Data_Model_Version__c
        WHERE Data_Model__c = :b.modelId AND Status__c = 'Published'
        WITH USER_MODE
      ]) {
        Object latest = ar.get('latest');
        b.latestVersionNumber = latest == null
          ? b.versionNumber
          : ((Decimal) latest).intValue();
      }
      return b;
    } catch (QueryException e) {
      return null;
    }
  }

  /**
   * The definition of data model version `versionId` (user mode), for planning a template pinned
   * to it. Null when there is none, the user can't read it, or it can't be read as a definition.
   */
  public static Definition pinned(Id versionId) {
    if (versionId == null) {
      return null;
    }
    try {
      List<Document_Data_Model_Version__c> vs = [
        SELECT Definition__c
        FROM Document_Data_Model_Version__c
        WHERE Id = :versionId
        WITH USER_MODE
        LIMIT 1
      ];
      return vs.isEmpty() || String.isBlank(vs[0].Definition__c)
        ? null
        : parse(vs[0].Definition__c);
    } catch (QueryException e) {
      return null;
    } catch (ModelException e) {
      return null;
    }
  }

  /**
   * The definition to pin when publishing a template version bound to data model version
   * `versionId` for `rootObject` records (null when unbound). Throws ODException when the model
   * version is missing or unreadable, not published, for another object, or has errors.
   */
  public static Definition forPublish(Id versionId, String rootObject) {
    if (versionId == null) {
      return null;
    }
    List<Document_Data_Model_Version__c> vs;
    try {
      vs = [
        SELECT Status__c, Definition__c, Data_Model__r.Root_Object__c
        FROM Document_Data_Model_Version__c
        WHERE Id = :versionId
        WITH USER_MODE
        LIMIT 1
      ];
    } catch (QueryException e) {
      vs = new List<Document_Data_Model_Version__c>();
    }
    if (vs.isEmpty()) {
      throw new ODException(
        'The data model version this draft uses was not found, or you don\'t have access to it.'
      );
    }
    Document_Data_Model_Version__c v = vs[0];
    if (v.Status__c != 'Published') {
      throw new ODException(
        'This draft uses a data model version that is not published. Bind it to a published version first.'
      );
    }
    String modelRoot = v.Data_Model__r?.Root_Object__c;
    if (String.isBlank(modelRoot) || !modelRoot.equalsIgnoreCase(rootObject)) {
      throw new ODException(
        'The data model is for ' +
          modelRoot +
          ' records, not ' +
          rootObject +
          '. Bind the draft to a model for ' +
          rootObject +
          '.'
      );
    }
    Definition d;
    try {
      d = parse(v.Definition__c);
    } catch (ModelException e) {
      throw new ODException(e.getMessage());
    }
    if (hasErrors(validate(d))) {
      throw new ODException(
        'The data model version this draft uses has errors. Fix them in a new model version first.'
      );
    }
    return d;
  }

  /**
   * The problems in `d`, errors and warnings, in definition order (docs/contracts.md, Data models,
   * Validation). Names are checked against describes as the running user sees them.
   */
  public static List<Issue> validate(Definition d) {
    Validation v = new Validation();
    if (d.format == null) {
      v.add(
        null,
        'format',
        SEVERITY_ERROR,
        'INVALID_FORMAT',
        'The data model needs "format": ' + FORMAT + '.'
      );
    }
    ODQueryPlanner.ObjectInfo root = queryable(d.root);
    if (root == null) {
      v.add(
        null,
        'root',
        SEVERITY_ERROR,
        'UNKNOWN_OBJECT',
        String.isBlank(d.root)
          ? 'The data model needs a root object.'
          : 'Object "' + d.root + '" does not exist or you can\'t read it.'
      );
    }
    v.rootInfo = root;
    Integer total = countNodes(d.nodes);
    if (total > MAX_NODES) {
      v.add(
        null,
        'nodes',
        SEVERITY_ERROR,
        'TOO_MANY_NODES',
        'A data model has at most ' +
          MAX_NODES +
          ' nodes; this one has ' +
          total +
          '.'
      );
    }
    collectIds(v, d.nodes, 'nodes', null);
    v.checkLevel(d.nodes, root, 'nodes', 0, true);
    // Rollups last: the list they summarise may come later in the definition.
    for (Integer i = 0; i < v.rollups.size(); i++) {
      v.checkRollup(v.rollups[i], v.rollupPaths[i]);
    }
    v.checkStats(d.stats);
    return v.issues;
  }

  private static Integer countNodes(List<Node> nodes) {
    Integer n = 0;
    for (Node c : nodes) {
      n += 1 + countNodes(c.nodes);
    }
    return n;
  }

  /** Every node id, with an issue for a missing or repeated one; ids are global in a model. */
  private static void collectIds(
    Validation v,
    List<Node> nodes,
    String base,
    String parentId
  ) {
    for (Integer i = 0; i < nodes.size(); i++) {
      Node n = nodes[i];
      String at = base + '[' + i + ']';
      if (String.isBlank(n.id)) {
        v.add(
          null,
          at + '.id',
          SEVERITY_ERROR,
          'MISSING_ID',
          'Every node needs an id.'
        );
      } else if (v.nodesById.containsKey(n.id)) {
        v.add(
          n.id,
          at + '.id',
          SEVERITY_ERROR,
          'DUPLICATE_ID',
          'Node id "' + n.id + '" is used more than once.'
        );
      } else {
        v.nodesById.put(n.id, n);
        v.parentById.put(n.id, parentId);
      }
      collectIds(v, n.nodes, at + '.nodes', n.id);
    }
  }

  /** The describe of a queryable object the running user can read, or null. */
  private static ODQueryPlanner.ObjectInfo queryable(String objectName) {
    if (String.isBlank(objectName) || !NAME.matcher(objectName).matches()) {
      return null;
    }
    ODQueryPlanner.ObjectInfo oi = ODQueryPlanner.info(objectName);
    return oi == null ||
      !oi.describe.isQueryable() ||
      !oi.describe.isAccessible()
      ? null
      : oi;
  }

  /** State of one validation. */
  private class Validation {
    List<Issue> issues = new List<Issue>();
    Map<String, Node> nodesById = new Map<String, Node>();
    // Node id => the id of the node it sits in (null at the top level).
    Map<String, String> parentById = new Map<String, String>();
    List<Node> rollups = new List<Node>();
    List<String> rollupPaths = new List<String>();
    ODQueryPlanner.ObjectInfo rootInfo;
    // Children nodes by id, with the object they list, for rollups.
    Map<String, ODQueryPlanner.ObjectInfo> listObjects = new Map<String, ODQueryPlanner.ObjectInfo>();
    Set<String> queryAliases = new Set<String>();

    void add(
      String nodeId,
      String path,
      String severity,
      String code,
      String message
    ) {
      Issue i = new Issue();
      i.nodeId = nodeId;
      i.path = path;
      i.severity = severity;
      i.code = code;
      i.message = message;
      issues.add(i);
    }

    void error(Node n, String at, String code, String message) {
      add(n.id, at, SEVERITY_ERROR, code, message);
    }

    void warning(Node n, String at, String code, String message) {
      add(n.id, at, SEVERITY_WARNING, code, message);
    }

    /**
     * The nodes attached to one object (`cur`, null when it couldn't be resolved: then only the
     * shape is checked). `listLevel` counts the lists above.
     */
    void checkLevel(
      List<Node> nodes,
      ODQueryPlanner.ObjectInfo cur,
      String base,
      Integer listLevel,
      Boolean topLevel
    ) {
      Set<String> aliases = new Set<String>();
      for (Integer i = 0; i < nodes.size(); i++) {
        Node n = nodes[i];
        String at = base + '[' + i + ']';
        if (!KINDS.contains(n.kind)) {
          error(
            n,
            at + '.kind',
            'UNKNOWN_KIND',
            'Node kind "' +
              n.kind +
              '" is not one of parent, poly, children, junction, recursive, query, rollup or computed.'
          );
          continue;
        }
        checkAlias(n, at, cur, aliases);
        ODQueryPlanner.ObjectInfo target = checkNode(
          n,
          at,
          cur,
          listLevel,
          topLevel
        );
        Integer childLevel = LIST_KINDS.contains(n.kind) ||
          (n.kind == 'recursive' &&
          n.direction == 'down') ||
          (n.kind == 'query' && !n.single)
          ? listLevel + 1
          : listLevel;
        if (!n.nodes.isEmpty()) {
          if (!CONTAINERS.contains(n.kind)) {
            error(
              n,
              at + '.nodes',
              'NODES_NOT_ALLOWED',
              'A ' + n.kind + ' node can\'t hold other nodes.'
            );
          } else if (childLevel >= MAX_LIST_LEVELS && hasList(n.nodes)) {
            error(
              n,
              at + '.nodes',
              'TOO_DEEP',
              'Lists nest at most ' + MAX_LIST_LEVELS + ' levels deep.'
            );
          } else {
            checkLevel(n.nodes, target, at + '.nodes', childLevel, false);
          }
        }
      }
    }

    Boolean hasList(List<Node> nodes) {
      for (Node n : nodes) {
        if (
          LIST_KINDS.contains(n.kind) ||
          (n.kind == 'recursive' &&
          n.direction == 'down') ||
          hasList(n.nodes)
        ) {
          return true;
        }
      }
      return false;
    }

    /**
     * An alias is a name, unique among the nodes on one object, that is not a field or
     * relationship there. Rollups, computed values and query nodes need one.
     */
    void checkAlias(
      Node n,
      String at,
      ODQueryPlanner.ObjectInfo cur,
      Set<String> aliases
    ) {
      Boolean needs =
        n.kind == 'rollup' ||
        n.kind == 'computed' ||
        n.kind == 'query';
      if (String.isBlank(n.alias)) {
        if (needs) {
          error(
            n,
            at + '.alias',
            'MISSING_ALIAS',
            'A ' + n.kind + ' node needs an alias, the name templates use.'
          );
        }
        return;
      }
      if (!NAME.matcher(n.alias).matches()) {
        error(
          n,
          at + '.alias',
          'INVALID_ALIAS',
          'Alias "' +
            n.alias +
            '" must start with a letter and use only letters, digits and _.'
        );
        return;
      }
      String k = n.alias.toLowerCase();
      if (n.kind == 'query') {
        // $Data names are global.
        if (queryAliases.contains(k)) {
          error(
            n,
            at + '.alias',
            'DUPLICATE_ALIAS',
            '$Data.' + n.alias + ' is defined more than once.'
          );
        }
        queryAliases.add(k);
        return;
      }
      if (aliases.contains(k)) {
        error(
          n,
          at + '.alias',
          'DUPLICATE_ALIAS',
          'Alias "' + n.alias + '" is used more than once here.'
        );
      }
      aliases.add(k);
      if (
        cur != null &&
        (cur.field(n.alias) != null ||
        cur.parentRel(n.alias) != null ||
        cur.childRel(n.alias) != null)
      ) {
        error(
          n,
          at + '.alias',
          'ALIAS_COLLIDES',
          'Alias "' +
            n.alias +
            '" is already a field or relationship on ' +
            cur.name +
            '. Leave the alias out to change that relationship, or pick another name.'
        );
      }
    }

    /** Checks one node's own keys; returns the object its nodes attach to, or null. */
    ODQueryPlanner.ObjectInfo checkNode(
      Node n,
      String at,
      ODQueryPlanner.ObjectInfo cur,
      Integer listLevel,
      Boolean topLevel
    ) {
      String k = n.kind;
      ODQueryPlanner.ObjectInfo target = null;
      if (k == 'parent') {
        target = lookupPath(n, at, cur, n.path, false);
      } else if (k == 'poly') {
        checkPoly(n, at, cur);
      } else if (k == 'children' || k == 'junction') {
        target = listPath(n, at, cur);
        if (target != null) {
          listObjects.put(n.id, target);
        }
        checkListOptions(n, at, target);
        if (k == 'junction' && target != null) {
          target = junctionRow(n, at, target);
        }
      } else if (k == 'recursive') {
        target = checkRecursive(n, at, cur);
      } else if (k == 'query') {
        target = checkQuery(n, at, topLevel);
      } else if (k == 'rollup') {
        rollups.add(n);
        rollupPaths.add(at);
      } else {
        checkComputed(n, at);
      }
      return target;
    }

    /**
     * The object a lookup path (relationship names, at most MAX_LOOKUPS) leads to from `cur`,
     * or null with an issue. `polyLast` allows the last lookup to be polymorphic (and returns
     * null for it).
     */
    ODQueryPlanner.ObjectInfo lookupPath(
      Node n,
      String at,
      ODQueryPlanner.ObjectInfo cur,
      String path,
      Boolean polyLast
    ) {
      if (String.isBlank(path)) {
        error(n, at + '.path', 'MISSING_PATH', 'This node needs a path.');
        return null;
      }
      if (cur == null) {
        return null;
      }
      List<String> segs = path.split('\\.');
      if (segs.size() > MAX_LOOKUPS) {
        error(
          n,
          at + '.path',
          'TOO_MANY_LOOKUPS',
          '"' + path + '" goes through more than ' + MAX_LOOKUPS + ' lookups.'
        );
        return null;
      }
      ODQueryPlanner.ObjectInfo o = cur;
      for (Integer i = 0; i < segs.size(); i++) {
        Schema.DescribeFieldResult rel = o.parentRel(segs[i]);
        if (rel == null) {
          error(
            n,
            at + '.path',
            'UNKNOWN_RELATIONSHIP',
            '"' + segs[i] + '" is not a lookup on ' + o.name + '.'
          );
          return null;
        }
        if (isPolymorphic(rel)) {
          if (polyLast && i == segs.size() - 1) {
            return null;
          }
          error(
            n,
            at + '.path',
            'POLYMORPHIC_PATH',
            '"' +
              segs[i] +
              '" can point to more than one object. Use a poly node for it.'
          );
          return null;
        }
        if (polyLast && i == segs.size() - 1) {
          error(
            n,
            at + '.path',
            'NOT_POLYMORPHIC',
            '"' + segs[i] + '" points to one object. Use a parent node for it.'
          );
          return null;
        }
        o = queryable(String.valueOf(rel.getReferenceTo()[0]));
        if (o == null) {
          error(
            n,
            at + '.path',
            'UNKNOWN_OBJECT',
            'You can\'t read the object "' + segs[i] + '" points to.'
          );
          return null;
        }
      }
      return o;
    }

    void checkPoly(Node n, String at, ODQueryPlanner.ObjectInfo cur) {
      lookupPath(n, at, cur, n.path, true);
      if (n.types == null || n.types.isEmpty()) {
        warning(
          n,
          at + '.types',
          'POLY_NO_TYPES',
          'No types listed: every object the lookup can point to that has the fields a template uses is loaded.'
        );
        return;
      }
      Schema.DescribeFieldResult rel = lastLookup(cur, n.path);
      Set<String> allowed = new Set<String>();
      if (rel != null) {
        for (Schema.SObjectType t : rel.getReferenceTo()) {
          allowed.add(String.valueOf(t).toLowerCase());
        }
      }
      for (Integer i = 0; i < n.types.size(); i++) {
        Object t = n.types[i];
        if (
          !(t instanceof String) ||
          (rel != null && !allowed.contains(((String) t).toLowerCase()))
        ) {
          error(
            n,
            at + '.types[' + i + ']',
            'UNKNOWN_TYPE',
            '"' + t + '" is not an object ' + n.path + ' can point to.'
          );
        }
      }
    }

    Schema.DescribeFieldResult lastLookup(
      ODQueryPlanner.ObjectInfo cur,
      String path
    ) {
      if (cur == null || String.isBlank(path)) {
        return null;
      }
      ODQueryPlanner.ObjectInfo o = cur;
      List<String> segs = path.split('\\.');
      Schema.DescribeFieldResult rel;
      for (Integer i = 0; i < segs.size(); i++) {
        rel = o.parentRel(segs[i]);
        if (rel == null) {
          return null;
        }
        if (i < segs.size() - 1) {
          if (isPolymorphic(rel)) {
            return null;
          }
          o = ODQueryPlanner.info(String.valueOf(rel.getReferenceTo()[0]));
          if (o == null) {
            return null;
          }
        }
      }
      return rel;
    }

    /** A list path: lookups, then a child relationship. Returns the child object. */
    ODQueryPlanner.ObjectInfo listPath(
      Node n,
      String at,
      ODQueryPlanner.ObjectInfo cur
    ) {
      if (String.isBlank(n.path)) {
        error(n, at + '.path', 'MISSING_PATH', 'This node needs a path.');
        return null;
      }
      if (cur == null) {
        return null;
      }
      List<String> segs = n.path.split('\\.');
      ODQueryPlanner.ObjectInfo o = cur;
      if (segs.size() > 1) {
        List<String> lookups = new List<String>();
        for (Integer i = 0; i < segs.size() - 1; i++) {
          lookups.add(segs[i]);
        }
        o = lookupPath(n, at, cur, String.join(lookups, '.'), false);
        if (o == null) {
          return null;
        }
      }
      String rel = segs[segs.size() - 1];
      Schema.ChildRelationship cr = o.childRel(rel);
      ODQueryPlanner.ObjectInfo child = cr == null
        ? null
        : queryable(String.valueOf(cr.getChildSObject()));
      if (child == null) {
        error(
          n,
          at + '.path',
          'UNKNOWN_RELATIONSHIP',
          '"' +
            rel +
            '" is not a child relationship of ' +
            o.name +
            ' that you can read.'
        );
      }
      return child;
    }

    /** The record a junction row shows: the lookup `rowAs` on the junction object. */
    ODQueryPlanner.ObjectInfo junctionRow(
      Node n,
      String at,
      ODQueryPlanner.ObjectInfo junction
    ) {
      if (String.isBlank(n.rowAs)) {
        error(
          n,
          at + '.rowAs',
          'MISSING_ROW_AS',
          'A junction node needs rowAs, the lookup whose record each row shows.'
        );
        return null;
      }
      return lookupPath(n, at + '.rowAs', junction, n.rowAs, false);
    }

    void checkListOptions(Node n, String at, ODQueryPlanner.ObjectInfo o) {
      checkLimit(n, at, true);
      checkFilter(n, at + '.filter', o, n.filter);
      checkSort(n, at, o);
      checkFields(n, at, o);
    }

    void checkLimit(Node n, String at, Boolean warnWhenMissing) {
      if (n.rowLimit == null) {
        if (warnWhenMissing) {
          warning(
            n,
            at + '.limit',
            'NO_LIMIT',
            'No limit: every row up to ' +
              ODQueryPlanner.rowCap().format() +
              ' is loaded for each record.'
          );
        }
        return;
      }
      Integer cap = ODQueryPlanner.rowCap();
      if (
        !(n.rowLimit instanceof Integer) ||
        (Integer) n.rowLimit < 1 ||
        (Integer) n.rowLimit > cap
      ) {
        error(
          n,
          at + '.limit',
          'INVALID_LIMIT',
          'limit must be a whole number from 1 to ' + cap.format() + '.'
        );
      }
    }

    ODQueryPlanner.ObjectInfo checkRecursive(
      Node n,
      String at,
      ODQueryPlanner.ObjectInfo cur
    ) {
      if (n.direction != 'up' && n.direction != 'down') {
        error(
          n,
          at + '.direction',
          'INVALID_DIRECTION',
          'direction must be "up" (a lookup to the same object) or "down" (its child relationship).'
        );
      }
      if (n.maxDepth != null) {
        if (
          !(n.maxDepth instanceof Integer) ||
          (Integer) n.maxDepth < 1 ||
          (Integer) n.maxDepth > MAX_RECURSION
        ) {
          error(
            n,
            at + '.maxDepth',
            'INVALID_DEPTH',
            'maxDepth must be a whole number from 1 to ' + MAX_RECURSION + '.'
          );
        } else if ((Integer) n.maxDepth == MAX_RECURSION) {
          warning(
            n,
            at + '.maxDepth',
            'MAX_DEPTH',
            'maxDepth is at the most allowed, ' +
              MAX_RECURSION +
              ': a deeper hierarchy is cut off there.'
          );
        }
      }
      if (String.isBlank(n.path)) {
        error(n, at + '.path', 'MISSING_PATH', 'This node needs a path.');
        return null;
      }
      if (cur == null) {
        return null;
      }
      Boolean self = false;
      if (n.direction == 'up') {
        Schema.DescribeFieldResult rel = cur.parentRel(n.path);
        self =
          rel != null &&
          !isPolymorphic(rel) &&
          String.valueOf(rel.getReferenceTo()[0]) == cur.name;
      } else if (n.direction == 'down') {
        Schema.ChildRelationship cr = cur.childRel(n.path);
        self = cr != null && String.valueOf(cr.getChildSObject()) == cur.name;
      } else {
        return null;
      }
      if (!self) {
        error(
          n,
          at + '.path',
          'NOT_SELF_RELATIONSHIP',
          '"' +
            n.path +
            '" is not a ' +
            (n.direction == 'up' ? 'lookup' : 'child relationship') +
            ' from ' +
            cur.name +
            ' to ' +
            cur.name +
            '.'
        );
        return null;
      }
      checkFilter(n, at + '.filter', cur, n.filter);
      checkFields(n, at, cur);
      return cur;
    }

    ODQueryPlanner.ObjectInfo checkQuery(Node n, String at, Boolean topLevel) {
      if (!topLevel) {
        error(
          n,
          at,
          'QUERY_NOT_TOP_LEVEL',
          'A query node finds records for the whole document, so it goes at the top level.'
        );
      }
      ODQueryPlanner.ObjectInfo o = queryable(n.objectName);
      if (o == null) {
        error(
          n,
          at + '.object',
          'UNKNOWN_OBJECT',
          String.isBlank(n.objectName)
            ? 'A query node needs an object.'
            : 'Object "' +
              n.objectName +
              '" does not exist or you can\'t read it.'
        );
      }
      if (n.rowLimit == null) {
        warning(
          n,
          at + '.limit',
          'NO_LIMIT',
          'No limit: every matching record up to ' +
            ODQueryPlanner.rowCap().format() +
            ' is loaded.'
        );
      } else {
        checkLimit(n, at, false);
      }
      checkFilter(n, at + '.filter', o, n.filter);
      checkSort(n, at, o);
      checkFields(n, at, o);
      return o;
    }

    void checkRollup(Node n, String at) {
      if (!ROLLUP_FUNCTIONS.contains(n.fn)) {
        error(
          n,
          at + '.fn',
          'INVALID_FUNCTION',
          'fn must be count, sum, avg, min or max.'
        );
      }
      Node target = n.ofNode == null ? null : nodesById.get(n.ofNode);
      if (
        target == null ||
        target.kind != 'children' ||
        !below(target.id, n.id)
      ) {
        error(
          n,
          at + '.of',
          'UNKNOWN_NODE',
          '"of" must be the id target a children node at or below this one.'
        );
        return;
      }
      if (n.fn == 'count') {
        return;
      }
      if (String.isBlank(n.field)) {
        error(
          n,
          at + '.field',
          'MISSING_FIELD',
          'A ' + n.fn + ' rollup needs a field.'
        );
        return;
      }
      ODQueryPlanner.ObjectInfo o = listObjects.get(target.id);
      if (o == null) {
        // Its list couldn't be resolved; that has an issue of its own.
        return;
      }
      Schema.DescribeFieldResult f = resolveField(n, at + '.field', o, n.field);
      if (f == null || !ROLLUP_FUNCTIONS.contains(n.fn)) {
        return;
      }
      Boolean numeric = isNumeric(f.getType());
      Boolean ordered =
        numeric ||
        f.getType() == Schema.DisplayType.DATE ||
        f.getType() == Schema.DisplayType.DATETIME;
      if (
        ((n.fn == 'sum' || n.fn == 'avg') && !numeric) ||
        ((n.fn == 'min' || n.fn == 'max') && !ordered)
      ) {
        error(
          n,
          at + '.field',
          'INVALID_FIELD_TYPE',
          n.fn +
            ' needs a ' +
            (n.fn == 'sum' ||
              n.fn == 'avg'
              ? 'number field'
              : 'number or date field') +
            '; ' +
            n.field +
            ' is not one.'
        );
      }
    }

    /**
     * True when node `id` sits at or below the node that holds rollup `rollupId` (anywhere, for a
     * rollup at the top level).
     */
    Boolean below(String id, String rollupId) {
      String owner = parentById.get(rollupId);
      if (owner == null) {
        return true;
      }
      String cur = parentById.get(id);
      Integer guard = 0;
      while (cur != null && guard++ <= MAX_NODES) {
        if (cur == owner) {
          return true;
        }
        cur = parentById.get(cur);
      }
      return false;
    }

    void checkComputed(Node n, String at) {
      if (String.isBlank(n.expr)) {
        error(
          n,
          at + '.expr',
          'INVALID_EXPRESSION',
          'A computed node needs an expression, for example (mul Amount 0.2).'
        );
        return;
      }
      if (n.expr.containsIgnoreCase('$Data')) {
        error(
          n,
          at + '.expr',
          'INVALID_EXPRESSION',
          'A computed value can\'t use $Data.'
        );
        return;
      }
      ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
        '{{' + n.expr + '}}'
      );
      if (!t.isValid() || n.expr.contains('}}') || n.expr.contains('{{')) {
        error(
          n,
          at + '.expr',
          'INVALID_EXPRESSION',
          'The expression doesn\'t compile' +
          (t.errors.isEmpty() ? '.' : ': ' + t.errors[0].message)
        );
      }
    }

    // -------------------------------------------------------------- filters, sort, fields

    void checkFilter(
      Node n,
      String at,
      ODQueryPlanner.ObjectInfo o,
      Map<String, Object> filter
    ) {
      if (filter == null) {
        if (n.raw.get('filter') != null && at.endsWith('.filter')) {
          error(
            n,
            at,
            'INVALID_FILTER',
            'A filter is { "all": [...] } or { "any": [...] }.'
          );
        }
        return;
      }
      Set<String> keys = filter.keySet();
      String mode = keys.size() == 1 ? new List<String>(keys)[0] : null;
      if (
        (mode != 'all' && mode != 'any') ||
        !(filter.get(mode) instanceof List<Object>)
      ) {
        error(
          n,
          at,
          'INVALID_FILTER',
          'A filter is { "all": [...] } or { "any": [...] }.'
        );
        return;
      }
      List<Object> items = (List<Object>) filter.get(mode);
      for (Integer i = 0; i < items.size(); i++) {
        String itemAt = at + '.' + mode + '[' + i + ']';
        Object item = items[i];
        if (!(item instanceof Map<String, Object>)) {
          error(
            n,
            itemAt,
            'INVALID_CONDITION',
            'Each filter entry is a condition { field, op, value } or a nested filter.'
          );
          continue;
        }
        Map<String, Object> m = (Map<String, Object>) item;
        if (m.containsKey('all') || m.containsKey('any')) {
          checkFilter(n, itemAt, o, m);
        } else {
          checkCondition(n, itemAt, o, m);
        }
      }
    }

    void checkCondition(
      Node n,
      String at,
      ODQueryPlanner.ObjectInfo o,
      Map<String, Object> c
    ) {
      String op = text(c.get('op'));
      if (!OPERATORS.contains(op)) {
        error(
          n,
          at + '.op',
          'UNKNOWN_OPERATOR',
          'Operator "' +
            op +
            '" is not one of eq, ne, gt, gte, lt, lte, in, notIn, like, isNull or notNull.'
        );
        return;
      }
      Boolean noValue = op == 'isNull' || op == 'notNull';
      Boolean hasValue = c.containsKey('value');
      Boolean hasRef = c.containsKey('ref');
      if (noValue ? (hasValue || hasRef) : (hasValue == hasRef)) {
        error(
          n,
          at,
          'INVALID_CONDITION',
          noValue
            ? op + ' takes no value.'
            : 'A condition has a value or a ref, not both or neither.'
        );
      }
      Object value = c.get('value');
      if ((op == 'in' || op == 'notIn') && hasValue) {
        if (!(value instanceof List<Object>)) {
          error(
            n,
            at + '.value',
            'INVALID_VALUE',
            op + ' needs a list of values.'
          );
        } else {
          for (Object v : (List<Object>) value) {
            checkLiteral(n, at + '.value', v);
          }
        }
      } else if (hasValue) {
        checkLiteral(n, at + '.value', value);
      }
      if (hasRef && n.kind != 'query') {
        // A list's filter runs in the query of every parent row at once, so it can't depend on
        // the root record.
        error(
          n,
          at + '.ref',
          'INVALID_CONDITION',
          'ref is for records found by criteria (query nodes); use a value here.'
        );
      } else if (hasRef) {
        String ref = text(c.get('ref'));
        if (rootInfo != null && ref != null) {
          resolveField(n, at + '.ref', rootInfo, ref);
        } else if (ref == null) {
          error(
            n,
            at + '.ref',
            'UNKNOWN_FIELD',
            'ref is a field path from the root record.'
          );
        }
      }
      String fieldPath = text(c.get('field'));
      if (String.isBlank(fieldPath)) {
        error(n, at + '.field', 'UNKNOWN_FIELD', 'A condition needs a field.');
        return;
      }
      if (o == null) {
        return;
      }
      Schema.DescribeFieldResult f = resolveField(
        n,
        at + '.field',
        o,
        fieldPath
      );
      if (f == null) {
        return;
      }
      if (f.isEncrypted()) {
        warning(
          n,
          at + '.field',
          'ENCRYPTED_FILTER',
          fieldPath +
          ' is encrypted, so this condition is applied after the query and the limit applies before it.'
        );
      } else if (!f.isFilterable()) {
        error(
          n,
          at + '.field',
          'FIELD_NOT_FILTERABLE',
          fieldPath + ' can\'t be used in a filter.'
        );
        return;
      }
      if (!opSuits(op, f.getType())) {
        error(
          n,
          at + '.op',
          'OPERATOR_TYPE',
          'Operator "' +
            op +
            '" doesn\'t suit ' +
            fieldPath +
            ' (' +
            String.valueOf(f.getType()).toLowerCase() +
            ').'
        );
      }
    }

    /** Literal filter values: text, numbers, booleans, null or a value token. Never maps or lists. */
    void checkLiteral(Node n, String at, Object v) {
      if (v instanceof Map<String, Object> || v instanceof List<Object>) {
        error(
          n,
          at,
          'INVALID_VALUE',
          'A filter value is text, a number, true, false or null.'
        );
      } else if (
        v instanceof String &&
        ((String) v).startsWith('$') &&
        !RUNTIME_VALUES.contains((String) v)
      ) {
        error(
          n,
          at,
          'INVALID_VALUE',
          '"' + v + '" is not one of $Today, $Now or $User.Id.'
        );
      }
    }

    void checkSort(Node n, String at, ODQueryPlanner.ObjectInfo o) {
      if (n.raw.get('sort') == null) {
        return;
      }
      if (n.sortBy == null || n.sortBy.size() > MAX_SORT_KEYS) {
        error(
          n,
          at + '.sort',
          'INVALID_SORT',
          'sort is a list of at most ' +
            MAX_SORT_KEYS +
            ' { "field", "dir" } entries.'
        );
        return;
      }
      for (Integer i = 0; i < n.sortBy.size(); i++) {
        String sat = at + '.sort[' + i + ']';
        Object s = n.sortBy[i];
        Map<String, Object> m = s instanceof Map<String, Object>
          ? (Map<String, Object>) s
          : null;
        String dir = m == null ? null : text(m.get('dir'));
        if (
          m == null ||
          text(m.get('field')) == null ||
          (m.containsKey('dir') &&
          dir != 'asc' &&
          dir != 'desc')
        ) {
          error(
            n,
            sat,
            'INVALID_SORT',
            'A sort entry is { "field": "…", "dir": "asc" or "desc" }.'
          );
          continue;
        }
        if (o == null) {
          continue;
        }
        Schema.DescribeFieldResult f = resolveField(
          n,
          sat + '.field',
          o,
          text(m.get('field'))
        );
        if (f != null && !f.isSortable()) {
          error(
            n,
            sat + '.field',
            'FIELD_NOT_SORTABLE',
            text(m.get('field')) + ' can\'t be sorted on.'
          );
        }
      }
    }

    void checkFields(Node n, String at, ODQueryPlanner.ObjectInfo o) {
      if (n.raw.get('fields') == null) {
        return;
      }
      if (n.fields == null) {
        error(
          n,
          at + '.fields',
          'INVALID_FIELDS',
          'fields is a list of field paths.'
        );
        return;
      }
      for (Integer i = 0; i < n.fields.size(); i++) {
        Object f = n.fields[i];
        String fat = at + '.fields[' + i + ']';
        if (!(f instanceof String)) {
          error(n, fat, 'INVALID_FIELDS', 'fields is a list of field paths.');
        } else if (o != null) {
          resolveField(n, fat, o, (String) f);
        }
      }
    }

    /**
     * The field a path (lookups, then a field) names on `o`, or null with an issue. A field the
     * running user can't read is a warning.
     */
    Schema.DescribeFieldResult resolveField(
      Node n,
      String at,
      ODQueryPlanner.ObjectInfo o,
      String path
    ) {
      List<String> segs = path.split('\\.');
      if (segs.size() - 1 > MAX_LOOKUPS) {
        error(
          n,
          at,
          'TOO_MANY_LOOKUPS',
          '"' + path + '" goes through more than ' + MAX_LOOKUPS + ' lookups.'
        );
        return null;
      }
      ODQueryPlanner.ObjectInfo cur = o;
      for (Integer i = 0; i < segs.size() - 1; i++) {
        Schema.DescribeFieldResult rel = cur.parentRel(segs[i]);
        if (rel == null || isPolymorphic(rel)) {
          error(
            n,
            at,
            rel == null ? 'UNKNOWN_FIELD' : 'POLYMORPHIC_PATH',
            rel == null
              ? '"' + segs[i] + '" is not a lookup on ' + cur.name + '.'
              : '"' +
                segs[i] +
                '" can point to more than one object, so a filter, sort or field can\'t go through it.'
          );
          return null;
        }
        cur = ODQueryPlanner.info(String.valueOf(rel.getReferenceTo()[0]));
        if (cur == null) {
          error(
            n,
            at,
            'UNKNOWN_FIELD',
            'The object "' + segs[i] + '" points to is not available.'
          );
          return null;
        }
      }
      String last = segs[segs.size() - 1];
      Schema.DescribeFieldResult f = cur.field(last);
      if (f == null) {
        error(
          n,
          at,
          'UNKNOWN_FIELD',
          'Field "' + last + '" doesn\'t exist on ' + cur.name + '.'
        );
        return null;
      }
      if (!f.isAccessible()) {
        warning(
          n,
          at,
          'FIELD_NOT_READABLE',
          'You can\'t read ' +
            cur.name +
            '.' +
            f.getName() +
            '; users who can\'t will see it blank.'
        );
      }
      return f;
    }

    /**
     * stats holds row counts only: { nodeId: { p50, p95, max, records: whole numbers ≥ 0,
     * measured: "yyyy-mm-dd" } }. Anything else could carry record values, so it is an error.
     */
    void checkStats(Map<String, Object> stats) {
      for (String id : stats.keySet()) {
        String at = 'stats.' + id;
        Object v = stats.get(id);
        if (!nodesById.containsKey(id)) {
          add(
            id,
            at,
            SEVERITY_WARNING,
            'UNKNOWN_STATS_NODE',
            'Statistics for node "' + id + '", which is not in the model.'
          );
        }
        if (!(v instanceof Map<String, Object>)) {
          add(
            id,
            at,
            SEVERITY_ERROR,
            'INVALID_STATS',
            'Statistics are row counts: p50, p95, max, records and the date measured.'
          );
          continue;
        }
        Map<String, Object> m = (Map<String, Object>) v;
        for (String k : m.keySet()) {
          Object c = m.get(k);
          Boolean ok = STATS_COUNTS.contains(k)
            ? (c instanceof Integer && (Integer) c >= 0)
            : (k == 'measured' &&
              c instanceof String &&
              MEASURED.matcher((String) c).matches());
          if (!ok) {
            add(
              id,
              at + '.' + k,
              SEVERITY_ERROR,
              'INVALID_STATS',
              'Statistics hold row counts only (p50, p95, max, records as whole numbers, measured as yyyy-mm-dd), never record values.'
            );
          }
        }
      }
    }
  }

  private static Boolean isPolymorphic(Schema.DescribeFieldResult rel) {
    return rel.getReferenceTo().size() != 1 || rel.isNamePointing();
  }

  private static Boolean isNumeric(Schema.DisplayType t) {
    return t == Schema.DisplayType.CURRENCY ||
      t == Schema.DisplayType.DOUBLE ||
      t == Schema.DisplayType.INTEGER ||
      t == Schema.DisplayType.LONG ||
      t == Schema.DisplayType.PERCENT;
  }

  /** Whether a filter operator suits a field type (docs/contracts.md, Data models). */
  @TestVisible
  private static Boolean opSuits(String op, Schema.DisplayType t) {
    if (op == 'isNull' || op == 'notNull') {
      return true;
    }
    Boolean text =
      t == Schema.DisplayType.STRING ||
      t == Schema.DisplayType.EMAIL ||
      t == Schema.DisplayType.PHONE ||
      t == Schema.DisplayType.URL ||
      t == Schema.DisplayType.PICKLIST ||
      t == Schema.DisplayType.COMBOBOX ||
      t == Schema.DisplayType.TEXTAREA;
    if (op == 'like') {
      return text;
    }
    Boolean ordered =
      isNumeric(t) ||
      t == Schema.DisplayType.DATE ||
      t == Schema.DisplayType.DATETIME ||
      t == Schema.DisplayType.TIME ||
      t == Schema.DisplayType.STRING;
    if (op == 'gt' || op == 'gte' || op == 'lt' || op == 'lte') {
      return ordered;
    }
    if (op == 'in' || op == 'notIn') {
      return t != Schema.DisplayType.BOOLEAN &&
        t != Schema.DisplayType.MULTIPICKLIST;
    }
    // eq, ne
    return t != Schema.DisplayType.MULTIPICKLIST;
  }
}
