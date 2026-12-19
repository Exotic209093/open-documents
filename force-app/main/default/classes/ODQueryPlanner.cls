/**
 * Turns the field paths a template uses into a describe-validated query plan: a node tree (root
 * fields and parent paths, child relationships and their fields, up to MAX_LOOP_DEPTH levels of
 * loops) and the query steps compiled from it (ODQueryGraph): root fields and parent paths in one
 * query with one subquery per first-level child relationship, then keyed queries (keyed by parent
 * Ids) for the deeper levels, two levels per query. Fields through a polymorphic lookup load with
 * TYPEOF, one WHEN branch per object that has them (PolyPlan). Invalid paths become warnings. The plan is
 * plain data so it can be stored as JSON on Document_Template_Version__c.Query_Tree__c. Describes
 * are cached per transaction.
 */
public with sharing class ODQueryPlanner {
  /** Default maximum rows kept per child relationship (Document_Settings__mdt.Max_Child_Rows__c). */
  public static final Integer CHILD_ROW_CAP = 5000;
  @TestVisible
  private static Integer childRowCap;
  /** Lookups a field path, or the lookups before a list, may go through (docs/contracts.md). */
  public static final Integer MAX_PARENT_HOPS = 50;
  /** Lookups SOQL follows in one field path; longer paths are re-rooted every SOQL_HOPS. */
  public static final Integer SOQL_HOPS = 5;
  /** Nodes in one data model (Data Models, PR 10 onwards); published by the grammar. */
  public static final Integer MAX_MODEL_NODES = 100;
  /** Loops nest at most this many levels deep (docs/contracts.md, Data resolution). */
  public static final Integer MAX_LOOP_DEPTH = 10;
  private static final Set<String> COMPOUND_PARTS = new Set<String>{
    'street',
    'city',
    'state',
    'postalcode',
    'country',
    'statecode',
    'countrycode',
    'latitude',
    'longitude',
    'geocodeaccuracy'
  };
  // Fields of the polymorphic "Name" entity, used when describe of Name is unavailable.
  private static final Set<String> NAME_ENTITY_FIELDS = new Set<String>{
    'id',
    'name',
    'type',
    'alias',
    'email',
    'firstname',
    'lastname',
    'isactive',
    'title',
    'phone',
    'username',
    'userroleid',
    'profileid'
  };

  private static Map<String, ObjectInfo> infoCache = new Map<String, ObjectInfo>();
  private static Map<String, String> kindCache = new Map<String, String>();
  private static Map<String, Map<String, String>> labelCache = new Map<String, Map<String, String>>();

  /**
   * A query plan for one root object. `objectName`, `fields` and `children` are the node tree;
   * `steps` are derived from it (ODQueryGraph.compile) and stored for inspection only. A plan
   * stored before Plan v2 has no `v` or `steps` and resolves the same way.
   */
  public class Plan {
    /** Plan format: ODQueryGraph.PLAN_FORMAT. Null in plans stored before Plan v2. */
    public Integer v;
    public String objectName;
    public List<String> fields = new List<String>();
    public List<ChildPlan> children = new List<ChildPlan>();
    public List<String> warnings = new List<String>();
    public List<String> invalidPaths = new List<String>();
    /** Where each warning comes from, in the same order (docs/contracts.md, Field warnings). */
    public List<PathWarning> pathWarnings = new List<PathWarning>();
    /** The query steps, in the order they run. Null in plans stored before Plan v2. */
    public List<ODQueryGraph.Step> steps;
    /** Lookup paths longer than SOQL_HOPS from the root, continued from the hop-5 records. */
    public List<RerootPlan> reroots = new List<RerootPlan>();
    /** Polymorphic lookups on the root loaded with TYPEOF (see PolyPlan). Null in older plans. */
    public List<PolyPlan> polys;
    /** The data model's rollups the template uses on the root records (see RollupPlan). */
    public List<RollupPlan> rollups;
    /** The data model's computed values the template uses on the root records. */
    public List<ComputedPlan> computed;
  }

  /**
   * A data model rollup used on a node's records (or, with `via`, on the records a lookup path
   * leads to from them): `fn` (count, sum, avg, min, max) of `field` over the rows of `objectName`
   * whose `groupField` (a SOQL path from those rows to the owner's Id) is the owner. `filters` are
   * the filters of the list node it summarises and of each list node between it and the owner.
   * With `listKey` set, the value is computed from the owner's loaded list of that key (no query);
   * otherwise by an aggregate query (ODQueryGraph KIND_AGGREGATE). The value is under `key`.
   */
  public class RollupPlan {
    public String alias;
    /** Lowercase `alias`. */
    public String key;
    /** Lowercase lookup path from the node's maps to the owner record, or null for the node itself. */
    public String via;
    public String fn;
    /** SOQL path on `objectName` (relative to the rows); null for count. */
    public String field;
    public String objectName;
    public String groupField;
    public List<RollupFilter> filters = new List<RollupFilter>();
    public String listKey;
  }

  /**
   * One list node's filter in a rollup's aggregate query: `filter` (JSON text) on `objectName`,
   * reached from the rolled-up rows by `prefix` (relationship names and a dot; '' for the rows).
   */
  public class RollupFilter {
    public String prefix;
    public String objectName;
    public String filter;
  }

  /**
   * A data model computed value used on a node's records (or, with `via`, on the records a lookup
   * path leads to): the tag expression `expr` evaluated on the owner's map after the data loads,
   * stored under `key`. A node's computed values are in dependency order.
   */
  public class ComputedPlan {
    public String alias;
    public String key;
    public String via;
    public String expr;
  }

  /**
   * The rest of field paths longer than SOQL_HOPS lookups: `path` (SOQL_HOPS relationship names
   * from the node or re-root it belongs to) leads to records of `objectName`, which are queried
   * again by Id for `fields` (relative to them). Deeper paths continue in `reroots`. A path to a
   * polymorphic lookup after other lookups is re-rooted at the record before it (fewer names), so
   * the re-root's query can load it with TYPEOF (`polys`).
   */
  public class RerootPlan {
    public String path;
    /** Lowercase `path`. */
    public String key;
    public String objectName;
    public List<String> fields = new List<String>();
    public List<RerootPlan> reroots = new List<RerootPlan>();
    public List<PolyPlan> polys;
  }

  /**
   * A polymorphic lookup (What, Who, Owner) on the node it belongs to, loaded with
   * `TYPEOF <relationshipName> WHEN <type> THEN <fields> … ELSE <elseFields> END`: each type in
   * `types` is an object the lookup can point to that has a field the template uses through it.
   * `elseFields` are the Name fields used through it (Name, Id …), loaded for every other object.
   */
  public class PolyPlan {
    public String relationshipName;
    /** Lowercase `relationshipName`. */
    public String key;
    public List<String> elseFields = new List<String>();
    public List<TypePlan> types = new List<TypePlan>();
  }

  /**
   * One WHEN branch of a PolyPlan: `fields` relative to `objectName`. Lookup paths too long for
   * the branch continue in `reroots`, keyed `<poly key>:<lowercase objectName>.<path>` from the
   * node. `nameField` is set when the object has no Name field but the template uses the
   * lookup's Name: that field (CaseNumber) is loaded and copied to `name`.
   */
  public class TypePlan {
    public String objectName;
    public List<String> fields = new List<String>();
    public String nameField;
    public List<RerootPlan> reroots = new List<RerootPlan>();
  }

  /**
   * One planner warning: the context key (lowercase, '' = root) and path (lowercase, relative to
   * the context) it is about. `isLoop` warnings are about the context itself.
   */
  public class PathWarning {
    public String context;
    public String path;
    public Boolean isLoop;
    public String message;
  }

  /**
   * A child relationship in the plan. `via` is the lookup path (relationship names, such as
   * Account or Account.Parent) from the parent node to the record that owns the list, or null
   * when the list hangs off the parent node itself. `key` is the lowercase context segment:
   * the relationship name, after `via` and a dot when there is one (account.contacts).
   */
  public class ChildPlan {
    public String relationshipName;
    public String key;
    public String via;
    public String objectName;
    public String parentField;
    public List<String> fields = new List<String>();
    public List<ChildPlan> children = new List<ChildPlan>();
    /** Lookup paths longer than SOQL_HOPS from this node (see RerootPlan). */
    public List<RerootPlan> reroots = new List<RerootPlan>();
    /** Polymorphic lookups on this node loaded with TYPEOF (see PolyPlan). */
    public List<PolyPlan> polys;
    /**
     * A data model's name for this list (HardwareLines), or null. The list's rows are under its
     * lowercase form, and `key` ends with it instead of the relationship name.
     */
    public String alias;
    /**
     * From the data model node, as JSON text: its structured filter ({ "all" | "any": [...] }) and
     * sort ([{ field, dir }]); and its rows per parent row. Null when the list has none. The SOQL
     * is built from them when the step runs, with names checked against describe and values bound
     * (filterSoql, orderSoql), so a stored plan can't widen what is queried.
     */
    public String filter;
    public String sortBy;
    public Integer rowLimit;
    /** The data model's rollups used on this list's rows (see RollupPlan); null when none. */
    public List<RollupPlan> rollups;
    /** The data model's computed values used on this list's rows; null when none. */
    public List<ComputedPlan> computed;
  }

  /** Cached describe data for one object. */
  public class ObjectInfo {
    public String name;
    public Schema.DescribeSObjectResult describe;
    public Map<String, Schema.SObjectField> fieldMap;
    private Map<String, Schema.DescribeFieldResult> fieldDescribes = new Map<String, Schema.DescribeFieldResult>();
    private Map<String, Schema.DescribeFieldResult> parentRels;
    private Map<String, Schema.ChildRelationship> childRels;

    ObjectInfo(Schema.DescribeSObjectResult d) {
      this.describe = d;
      this.name = d.getName();
      this.fieldMap = d.fields.getMap();
    }

    /** Field describe by API name (case-insensitive), or null. */
    public Schema.DescribeFieldResult field(String apiName) {
      String k = apiName.toLowerCase();
      if (fieldDescribes.containsKey(k)) {
        return fieldDescribes.get(k);
      }
      Schema.SObjectField f = fieldMap.get(k);
      Schema.DescribeFieldResult d = f == null ? null : f.getDescribe();
      fieldDescribes.put(k, d);
      return d;
    }

    /** Lookup field whose relationship name is `relName` (case-insensitive), or null. */
    public Schema.DescribeFieldResult parentRel(String relName) {
      String k = relName.toLowerCase();
      if (parentRels == null) {
        parentRels = new Map<String, Schema.DescribeFieldResult>();
      }
      if (parentRels.containsKey(k)) {
        return parentRels.get(k);
      }
      Schema.DescribeFieldResult found = null;
      List<String> candidates = new List<String>{ k + 'id' };
      if (k.endsWith('__r')) {
        candidates.add(k.removeEnd('__r') + '__c');
      }
      for (String c : candidates) {
        Schema.DescribeFieldResult d = field(c);
        if (
          d != null &&
          d.getRelationshipName() != null &&
          d.getRelationshipName().equalsIgnoreCase(relName)
        ) {
          found = d;
          break;
        }
      }
      if (found == null) {
        for (String fk : fieldMap.keySet()) {
          Schema.DescribeFieldResult d = field(fk);
          if (
            d.getRelationshipName() != null &&
            d.getRelationshipName().equalsIgnoreCase(relName)
          ) {
            found = d;
            break;
          }
        }
      }
      parentRels.put(k, found);
      return found;
    }

    /** Child relationship by name (case-insensitive), or null. */
    public Schema.ChildRelationship childRel(String relName) {
      if (childRels == null) {
        childRels = new Map<String, Schema.ChildRelationship>();
        for (Schema.ChildRelationship cr : describe.getChildRelationships()) {
          if (cr.getRelationshipName() != null) {
            childRels.put(cr.getRelationshipName().toLowerCase(), cr);
          }
        }
      }
      return childRels.get(relName.toLowerCase());
    }

    public List<Schema.ChildRelationship> childRelationships() {
      childRel('');
      return childRels.values();
    }
  }

  // ------------------------------------------------------------------ describe helpers

  /** Describe info for an object API name, or null if it doesn't exist. */
  public static ObjectInfo info(String objectName) {
    if (String.isBlank(objectName)) {
      return null;
    }
    String k = objectName.toLowerCase();
    if (infoCache.containsKey(k)) {
      return infoCache.get(k);
    }
    ObjectInfo oi = null;
    try {
      List<Schema.DescribeSObjectResult> ds = Schema.describeSObjects(
        new List<String>{ objectName },
        SObjectDescribeOptions.DEFERRED
      );
      if (!ds.isEmpty()) {
        oi = new ObjectInfo(ds[0]);
      }
    } catch (Exception e) {
      oi = null;
    }
    infoCache.put(k, oi);
    return oi;
  }

  /**
   * Display kind of a field for default formatting: currency, percent, picklist, multipicklist,
   * boolean or other.
   */
  public static String fieldKind(String objectName, String fieldName) {
    if (objectName == null || fieldName == null) {
      return 'other';
    }
    String k = objectName + '.' + fieldName;
    String kind = kindCache.get(k);
    if (kind != null) {
      return kind;
    }
    kind = 'other';
    ObjectInfo oi = info(objectName);
    Schema.DescribeFieldResult d = oi == null ? null : oi.field(fieldName);
    if (d != null) {
      Schema.DisplayType t = d.getType();
      if (t == Schema.DisplayType.CURRENCY) {
        kind = 'currency';
      } else if (t == Schema.DisplayType.PERCENT) {
        kind = 'percent';
      } else if (t == Schema.DisplayType.PICKLIST) {
        kind = 'picklist';
      } else if (t == Schema.DisplayType.MULTIPICKLIST) {
        kind = 'multipicklist';
      } else if (t == Schema.DisplayType.BOOLEAN) {
        kind = 'boolean';
      }
    }
    kindCache.put(k, kind);
    return kind;
  }

  /**
   * API value => label of a picklist or multi-select picklist field, in the running user's
   * language (inactive values included). Empty for any other field. Cached per field.
   */
  public static Map<String, String> picklistLabels(
    String objectName,
    String fieldName
  ) {
    if (objectName == null || fieldName == null) {
      return new Map<String, String>();
    }
    String k = (objectName + '.' + fieldName).toLowerCase();
    Map<String, String> labels = labelCache.get(k);
    if (labels != null) {
      return labels;
    }
    labels = new Map<String, String>();
    ObjectInfo oi = info(objectName);
    Schema.DescribeFieldResult d = oi == null ? null : oi.field(fieldName);
    if (
      d != null &&
      (d.getType() == Schema.DisplayType.PICKLIST ||
      d.getType() == Schema.DisplayType.MULTIPICKLIST)
    ) {
      for (Schema.PicklistEntry pe : d.getPicklistValues()) {
        labels.put(pe.getValue(), pe.getLabel());
      }
    }
    labelCache.put(k, labels);
    return labels;
  }

  // ------------------------------------------------------------------ planning

  private class Builder {
    ObjectInfo info;
    Set<String> seen = new Set<String>();
    List<String> fields = new List<String>();
    Map<String, Builder> children = new Map<String, Builder>();
    List<Builder> childOrder = new List<Builder>();
    String relationshipName;
    String parentField;
    String via;
    Integer level;
    // Re-roots of this node (or re-root), by lowercase path, and the path of a re-root builder.
    Map<String, Builder> reroots = new Map<String, Builder>();
    List<Builder> rerootOrder = new List<Builder>();
    String path;
    // Paths of SOQL_HOPS lookups or more on a child node, split once it is known whether the
    // node is fetched as a subquery (where SOQL allows one lookup fewer).
    List<List<String>> longSegs = new List<List<String>>();
    List<List<ObjectInfo>> longObjs = new List<List<ObjectInfo>>();
    // Polymorphic lookups loaded with TYPEOF, by lowercase relationship name: each holds one
    // builder per object type (a WHEN branch), by lowercase object name.
    Map<String, Map<String, Builder>> polys = new Map<String, Map<String, Builder>>();
    Map<String, String> polyNames = new Map<String, String>();
    // The data model node of a list (alias, filter, sort, limit), or null.
    ODDataModel.Node node;
    // The data model nodes in scope on this node's records (the root's, or the list node's).
    List<ODDataModel.Node> scope = new List<ODDataModel.Node>();
    // Data model rollups and computed values used on this node's records (or past lookups),
    // in the order they are planned; `named` holds 'via|alias' of each, so each plans once.
    List<RollupUse> rollupUses = new List<RollupUse>();
    List<ComputedPlan> computed = new List<ComputedPlan>();
    Set<String> named = new Set<String>();
    List<RollupPlan> rollupPlans = new List<RollupPlan>();

    Builder(ObjectInfo info, Integer level) {
      this.info = info;
      this.level = level;
      add('Id');
      if (
        UserInfo.isMultiCurrencyOrganization() &&
        info.field('CurrencyIsoCode') != null
      ) {
        add('CurrencyIsoCode');
      }
    }

    /** A re-root builder: the records `path` leads to, queried again by Id. */
    Builder(ObjectInfo info, String path) {
      this.info = info;
      this.path = path;
      add('Id');
    }

    void add(String soqlField) {
      String k = soqlField.toLowerCase();
      if (!seen.contains(k)) {
        seen.add(k);
        fields.add(soqlField);
      }
    }
  }

  /**
   * Builds the plan for `rootObject` from ODTemplateCompiler.Template.collectFieldPaths().
   * Throws ODException only when the root object doesn't exist.
   */
  public static Plan plan(String rootObject, Map<String, Set<String>> paths) {
    return plan(rootObject, paths, null);
  }

  /**
   * As plan(rootObject, paths), with the data model `model` (null for none): a loop over a list
   * node's alias loads that node's relationship, and a list node's filter, sort and limit apply
   * to its list (docs/contracts.md, Data models). Names the model doesn't define plan as before.
   * A model for another root object is not used, with a warning.
   */
  public static Plan plan(
    String rootObject,
    Map<String, Set<String>> paths,
    ODDataModel.Definition model
  ) {
    ObjectInfo rootInfo = info(rootObject);
    if (rootInfo == null) {
      throw new ODException(
        'Object "' + rootObject + '" does not exist in this org.'
      );
    }
    Plan p = new Plan();
    p.objectName = rootInfo.name;
    Builder root = new Builder(rootInfo, 0);
    List<ODDataModel.Node> scope = new List<ODDataModel.Node>();
    if (model != null && model.nodes != null) {
      if (rootInfo.name.equalsIgnoreCase(model.root)) {
        scope = model.nodes;
        root.scope = scope;
      } else {
        p.warnings.add(
          'The data model is for ' +
            model.root +
            ' records, not ' +
            rootInfo.name +
            ', so it is not used.'
        );
      }
    }
    Map<String, Builder> byCtx = new Map<String, Builder>{ '' => root };
    Set<String> badCtx = new Set<String>();

    List<String> ctxKeys = new List<String>(
      paths == null ? new Set<String>() : paths.keySet()
    );
    ctxKeys.sort();
    for (String ctx : ctxKeys) {
      if (String.isEmpty(ctx)) {
        continue;
      }
      Builder b = walkContext(p, root, ctx, scope);
      if (b == null) {
        badCtx.add(ctx.toLowerCase());
        continue;
      }
      byCtx.put(ctx.toLowerCase(), b);
    }

    for (String ctx : ctxKeys) {
      String lk = ctx.toLowerCase();
      if (badCtx.contains(lk)) {
        continue;
      }
      Builder b = byCtx.get(lk);
      List<String> sorted = new List<String>(paths.get(ctx));
      sorted.sort();
      for (String path : sorted) {
        addPath(p, b, ctx, path);
      }
    }
    planRollups(p, root);

    p.polys = toPolyPlans(root);
    p.rollups = root.rollupPlans.isEmpty() ? null : root.rollupPlans;
    p.computed = root.computed.isEmpty() ? null : root.computed;
    p.fields = root.fields;
    Set<String> subqueries = new Set<String>();
    for (Builder c : root.childOrder) {
      // Mirrors ODQueryGraph.compile: the root step fetches the first ODQueryGraph.subqueryLimit()
      // lists that hang off the root as subqueries, each relationship once (SOQL can't follow one
      // twice in a query).
      p.children.add(toChildPlan(c, asSubquery(c, subqueries, true)));
    }
    p.reroots = toRerootPlans(root);
    p.v = ODQueryGraph.PLAN_FORMAT;
    p.steps = ODQueryGraph.compile(p);
    Map<String, ChildPlan> nodes = ODQueryGraph.nodes(p);
    List<String> nodePaths = new List<String>(nodes.keySet());
    nodePaths.sort();
    for (String path : nodePaths) {
      String problem = listProblem(nodes.get(path));
      if (problem != null) {
        warnLoop(p, path, problem);
      }
    }
    return p;
  }

  /**
   * Whether list `c` is fetched as a subquery of the query that loads its parent (`allowed`),
   * counting it in `taken` (the lowercase relationship names already fetched there).
   */
  private static Boolean asSubquery(
    Builder c,
    Set<String> taken,
    Boolean allowed
  ) {
    String rel = c.relationshipName.toLowerCase();
    if (
      !allowed ||
      c.via != null ||
      taken.size() >= ODQueryGraph.subqueryLimit() ||
      taken.contains(rel)
    ) {
      return false;
    }
    taken.add(rel);
    return true;
  }

  /** One segment of a loop context: the relationship it names and the data model node it uses. */
  private class Seg {
    String name;
    ODDataModel.Node node;
    Seg(String name, ODDataModel.Node node) {
      this.name = name;
      this.node = node;
    }
  }

  /**
   * The context's segments, with data model names replaced by the relationships they use. A list
   * segment matches a children node in scope by alias, or by path when the node has no alias (the
   * node then changes that relationship's list). A lookup segment matches a parent node in scope
   * by path, and the nodes inside it come into scope. A list node's path is one child
   * relationship; lookups before a list go in parent nodes.
   */
  private static List<Seg> segments(
    ObjectInfo cur,
    List<ODDataModel.Node> scope,
    String ctx
  ) {
    List<Seg> out = new List<Seg>();
    List<String> pending = new List<String>();
    for (String seg : ctx.split('\\.')) {
      ODDataModel.Node listed = cur == null || !pending.isEmpty()
        ? null
        : listNode(scope, seg);
      if (listed != null && childObject(cur, listed.path) != null) {
        out.add(
          new Seg(cur.childRel(listed.path).getRelationshipName(), listed)
        );
        cur = childObject(cur, listed.path);
        scope = nodesOf(listed);
        continue;
      }
      out.add(new Seg(seg, null));
      ObjectInfo ci = cur == null ? null : childObject(cur, seg);
      if (ci != null) {
        cur = ci;
        scope = new List<ODDataModel.Node>();
        pending.clear();
        continue;
      }
      Schema.DescribeFieldResult rel = cur == null ? null : cur.parentRel(seg);
      if (
        rel == null ||
        rel.getReferenceTo().size() != 1 ||
        rel.isNamePointing()
      ) {
        cur = null;
        continue;
      }
      cur = info(String.valueOf(rel.getReferenceTo()[0]));
      pending.add(seg);
      ODDataModel.Node parent = scopeNode(
        scope,
        'parent',
        String.join(pending, '.'),
        false
      );
      if (parent != null) {
        scope = nodesOf(parent);
        pending.clear();
      }
    }
    return out;
  }

  /** The children node in `scope` a loop segment names: by alias, else an alias-less node by path. */
  private static ODDataModel.Node listNode(
    List<ODDataModel.Node> scope,
    String seg
  ) {
    ODDataModel.Node byAlias = scopeNode(scope, 'children', seg, true);
    return byAlias != null ? byAlias : scopeNode(scope, 'children', seg, false);
  }

  private static ODDataModel.Node scopeNode(
    List<ODDataModel.Node> scope,
    String kind,
    String name,
    Boolean byAlias
  ) {
    for (ODDataModel.Node n : scope) {
      if (n == null || n.kind != kind || String.isBlank(n.path)) {
        continue;
      }
      if (kind == 'children' && n.path.contains('.')) {
        continue;
      }
      String have = byAlias
        ? n.alias
        : (String.isBlank(n.alias) ? n.path : null);
      if (have != null && have.equalsIgnoreCase(name)) {
        return n;
      }
    }
    return null;
  }

  private static List<ODDataModel.Node> nodesOf(ODDataModel.Node n) {
    return n == null ||
      n.nodes == null
      ? new List<ODDataModel.Node>()
      : n.nodes;
  }

  /** Start of the warning for a loop nested more than MAX_LOOP_DEPTH levels. */
  public static final String LOOP_DEPTH_WARNING = 'Loops can be nested at most ten levels deep.';

  /**
   * The builder for a loop context: each segment is a child relationship (one loop level) or a
   * lookup on the record before it, and the context ends with a child relationship. Lookups
   * before a child relationship make it a list on the looked-up record (`via`). Warns and returns
   * null when the context can't be loaded; then no builder is created for any part of it.
   */
  private static Builder walkContext(
    Plan p,
    Builder root,
    String ctx,
    List<ODDataModel.Node> scope
  ) {
    List<Seg> segs = segments(root.info, scope, ctx);
    String problem = contextProblem(root, ctx, segs);
    if (problem != null) {
      warnLoop(p, ctx, problem);
      return null;
    }
    Builder b = root;
    ObjectInfo cur = root.info;
    List<String> lookups = new List<String>();
    List<ObjectInfo> lookupObjs = new List<ObjectInfo>();
    for (Seg sg : segs) {
      String seg = sg.name;
      Builder next = child(b, lookups, lookupObjs, cur, seg, sg.node);
      if (next != null) {
        b = next;
        cur = next.info;
        lookups = new List<String>();
        lookupObjs = new List<ObjectInfo>();
        continue;
      }
      Schema.DescribeFieldResult rel = cur.parentRel(seg);
      lookups.add(rel.getRelationshipName());
      cur = info(String.valueOf(rel.getReferenceTo()[0]));
      lookupObjs.add(cur);
    }
    return b;
  }

  /** Why a loop context can't be loaded, or null when it can (see walkContext). */
  private static String contextProblem(
    Builder root,
    String ctx,
    List<Seg> segs
  ) {
    Integer level = root.level;
    ObjectInfo cur = root.info;
    Integer lookups = 0;
    String lastLookup;
    String lookupFrom;
    for (Seg sg : segs) {
      String seg = sg.name;
      if (level >= MAX_LOOP_DEPTH && cur.childRel(seg) != null) {
        return LOOP_DEPTH_WARNING + ' {{#each ' + ctx + '}} will be empty.';
      }
      ObjectInfo childInfo = childObject(cur, seg);
      if (childInfo != null) {
        level++;
        cur = childInfo;
        lookups = 0;
        continue;
      }
      Schema.DescribeFieldResult rel = cur.parentRel(seg);
      if (rel == null) {
        return '"' +
          seg +
          '" is not a child relationship of ' +
          cur.name +
          '. Its loop will be empty.';
      }
      if (lookups >= MAX_PARENT_HOPS) {
        return '{{#each ' +
          ctx +
          '}} goes through more than 50 lookups. Its loop will be empty.';
      }
      List<Schema.SObjectType> refs = rel.getReferenceTo();
      ObjectInfo target = refs.size() == 1 && !rel.isNamePointing()
        ? info(String.valueOf(refs[0]))
        : null;
      if (target == null) {
        return '"' +
          seg +
          '" can point to more than one object, so its lists can\'t be loaded. Its loop will be empty.';
      }
      lookups++;
      lastLookup = seg;
      lookupFrom = cur.name;
      cur = target;
    }
    if (lookups > 0) {
      return '"' +
        lastLookup +
        '" is not a child relationship of ' +
        lookupFrom +
        '. Its loop will be empty.';
    }
    return null;
  }

  /** The queryable object of child relationship `relName` of `cur`, or null. */
  private static ObjectInfo childObject(ObjectInfo cur, String relName) {
    Schema.ChildRelationship cr = cur.childRel(relName);
    if (cr == null) {
      return null;
    }
    ObjectInfo ci = info(String.valueOf(cr.getChildSObject()));
    return ci == null || !ci.describe.isQueryable() ? null : ci;
  }

  private static List<RerootPlan> toRerootPlans(Builder b) {
    List<RerootPlan> out = new List<RerootPlan>();
    for (Builder r : b.rerootOrder) {
      RerootPlan rp = new RerootPlan();
      rp.path = r.path;
      rp.key = r.path.toLowerCase();
      rp.objectName = r.info.name;
      rp.polys = toPolyPlans(r);
      rp.fields = r.fields;
      rp.reroots = toRerootPlans(r);
      out.add(rp);
    }
    return out;
  }

  /**
   * The TYPEOF lookups of `b`, or null when it has none. The Name fields `b` loads through each
   * (`Owner.Name`) move into its ELSE branch, and into each WHEN branch whose object has them,
   * because SOQL can't load a lookup both plainly and with TYPEOF.
   */
  private static List<PolyPlan> toPolyPlans(Builder b) {
    if (b.polys.isEmpty()) {
      return null;
    }
    List<String> keys = new List<String>(b.polys.keySet());
    keys.sort();
    List<PolyPlan> out = new List<PolyPlan>();
    for (String k : keys) {
      PolyPlan pp = new PolyPlan();
      pp.relationshipName = b.polyNames.get(k);
      pp.key = k;
      List<String> kept = new List<String>();
      for (String f : b.fields) {
        List<String> segs = f.split('\\.');
        if (segs.size() == 2 && segs[0].equalsIgnoreCase(pp.relationshipName)) {
          pp.elseFields.add(segs[1]);
        } else {
          kept.add(f);
        }
      }
      b.fields.clear();
      b.fields.addAll(kept);
      if (!pp.elseFields.isEmpty() && !hasField(pp.elseFields, 'Id')) {
        pp.elseFields.add(0, 'Id');
      }
      Map<String, Builder> types = b.polys.get(k);
      List<String> typeKeys = new List<String>(types.keySet());
      typeKeys.sort();
      for (String tk : typeKeys) {
        Builder bt = types.get(tk);
        TypePlan tp = new TypePlan();
        tp.objectName = bt.info.name;
        for (String f : pp.elseFields) {
          if (bt.info.field(f) != null) {
            bt.add(f);
          } else if (f.equalsIgnoreCase('Name')) {
            tp.nameField = nameField(bt.info);
            if (tp.nameField != null) {
              bt.add(tp.nameField);
            }
          }
        }
        tp.fields = bt.fields;
        tp.reroots = toRerootPlans(bt);
        pp.types.add(tp);
      }
      out.add(pp);
    }
    return out;
  }

  private static Boolean hasField(List<String> fields, String name) {
    for (String f : fields) {
      if (f.equalsIgnoreCase(name)) {
        return true;
      }
    }
    return false;
  }

  /** The object's name field (CaseNumber on Case), or null. */
  private static String nameField(ObjectInfo oi) {
    for (String k : oi.fieldMap.keySet()) {
      Schema.DescribeFieldResult d = oi.field(k);
      if (d.isNameField()) {
        return d.getName();
      }
    }
    return null;
  }

  /** Index of the segment `Rel:Type` (a polymorphic lookup loaded with TYPEOF), or -1. */
  private static Integer polyIndex(List<String> segs) {
    for (Integer i = 0; i < segs.size() - 1; i++) {
      if (segs[i].contains(':')) {
        return i;
      }
    }
    return -1;
  }

  /**
   * Adds a resolved field path (`segs`: relationship names, then the field) to `b`. `objs` holds
   * the object after each lookup. Paths short enough for any query are added now. On a child
   * node, a path of SOQL_HOPS lookups or more waits for toChildPlan, which knows whether the node
   * is a subquery; on the root and on re-roots it is split now.
   */
  private static void addResolved(
    Builder b,
    List<String> segs,
    List<ObjectInfo> objs
  ) {
    if (segs.size() - 1 < SOQL_HOPS && polyIndex(segs) < 0) {
      b.add(String.join(segs, '.'));
    } else if (b.level == null || b.level == 0) {
      splitResolved(b, segs, objs, SOQL_HOPS);
    } else {
      b.longSegs.add(segs);
      b.longObjs.add(objs);
    }
  }

  /**
   * Adds `segs` to `b` within `hops` lookups (SOQL_HOPS, or one fewer in a subquery, where the
   * child relationship counts as a level): a path that fits is one field; a longer one loads the
   * Id at hop `hops` and continues in a re-root of that path (a query of its own, so SOQL_HOPS
   * again), shared by every path through the same lookups.
   */
  private static void splitResolved(
    Builder b,
    List<String> segs,
    List<ObjectInfo> objs,
    Integer hops
  ) {
    Integer poly = polyIndex(segs);
    if (poly == 0) {
      addBranch(b, segs, objs, hops);
      return;
    }
    if (poly < 0 && segs.size() - 1 <= hops) {
      b.add(String.join(segs, '.'));
      return;
    }
    // TYPEOF works only on a lookup of the queried object, so a polymorphic lookup after other
    // lookups is re-rooted at the record before it.
    Integer at = poly > 0 && poly <= hops ? poly : hops;
    List<String> head = new List<String>();
    for (Integer i = 0; i < at; i++) {
      head.add(segs[i]);
    }
    String path = String.join(head, '.');
    b.add(path + '.Id');
    String k = path.toLowerCase();
    Builder r = b.reroots.get(k);
    if (r == null) {
      r = new Builder(objs[at - 1], path);
      b.reroots.put(k, r);
      b.rerootOrder.add(r);
    }
    splitResolved(r, tail(segs, at), tail(objs, at), SOQL_HOPS);
  }

  /**
   * Adds a path that starts with a polymorphic lookup loaded with TYPEOF (`Rel:Type`, then the
   * path on that type) to the WHEN branch of `b` for that type. The lookup is one of `hops`.
   */
  private static void addBranch(
    Builder b,
    List<String> segs,
    List<ObjectInfo> objs,
    Integer hops
  ) {
    String rel = segs[0].substringBefore(':');
    String k = rel.toLowerCase();
    Map<String, Builder> types = b.polys.get(k);
    if (types == null) {
      types = new Map<String, Builder>();
      b.polys.put(k, types);
      b.polyNames.put(k, rel);
    }
    String tk = objs[0].name.toLowerCase();
    Builder bt = types.get(tk);
    if (bt == null) {
      bt = new Builder(objs[0], (String) null);
      types.put(tk, bt);
    }
    splitResolved(bt, tail(segs, 1), tail(objs, 1), hops - 1);
  }

  private static List<String> tail(List<String> items, Integer start) {
    List<String> out = new List<String>();
    for (Integer i = start; i < items.size(); i++) {
      out.add(items[i]);
    }
    return out;
  }

  private static List<ObjectInfo> tail(List<ObjectInfo> items, Integer start) {
    List<ObjectInfo> out = new List<ObjectInfo>();
    for (Integer i = start; i < items.size(); i++) {
      out.add(items[i]);
    }
    return out;
  }

  /**
   * The plan node for `b`. `asSubquery` says whether ODQueryGraph.compile fetches it as a
   * subquery; its long field paths are split with one lookup fewer then. A subquery node's
   * children get keyed steps; a keyed node's first lists that hang off it are its subqueries.
   */
  private static ChildPlan toChildPlan(Builder b, Boolean asSubquery) {
    for (Integer i = 0; i < b.longSegs.size(); i++) {
      splitResolved(
        b,
        b.longSegs[i],
        b.longObjs[i],
        asSubquery ? SOQL_HOPS - 1 : SOQL_HOPS
      );
    }
    ChildPlan cp = new ChildPlan();
    cp.relationshipName = b.relationshipName;
    cp.via = b.via;
    cp.key = ((b.via == null ? '' : b.via + '.') + listName(b)).toLowerCase();
    if (b.node != null) {
      cp.alias = String.isBlank(b.node.alias) ? null : b.node.alias;
      cp.filter = b.node.filter == null ? null : JSON.serialize(b.node.filter);
      cp.sortBy = b.node.sortBy == null ? null : JSON.serialize(b.node.sortBy);
      cp.rowLimit = b.node.rowLimit instanceof Integer
        ? (Integer) b.node.rowLimit
        : null;
    }
    cp.objectName = b.info.name;
    cp.parentField = b.parentField;
    cp.rollups = b.rollupPlans.isEmpty() ? null : b.rollupPlans;
    cp.computed = b.computed.isEmpty() ? null : b.computed;
    cp.polys = toPolyPlans(b);
    cp.fields = b.fields;
    cp.reroots = toRerootPlans(b);
    Set<String> subqueries = new Set<String>();
    for (Builder c : b.childOrder) {
      cp.children.add(toChildPlan(c, asSubquery(c, subqueries, !asSubquery)));
    }
    return cp;
  }

  /** The name a list's rows are under: its data model alias, else its relationship name. */
  private static String listName(Builder b) {
    return b.node != null && String.isNotBlank(b.node.alias)
      ? b.node.alias
      : b.relationshipName;
  }

  /**
   * The child builder for child relationship `relName` of `cur`: the object of `parent`, or the
   * record `lookups` (relationship names) lead to from it. Null when `relName` is not a
   * queryable child relationship there. A list on a looked-up record loads the looked-up
   * record's Id on the parent, to key its query.
   */
  private static Builder child(
    Builder parent,
    List<String> lookups,
    List<ObjectInfo> lookupObjs,
    ObjectInfo cur,
    String relName,
    ODDataModel.Node node
  ) {
    ObjectInfo ci = childObject(cur, relName);
    if (ci == null) {
      return null;
    }
    Schema.ChildRelationship cr = cur.childRel(relName);
    String via = lookups.isEmpty() ? null : String.join(lookups, '.');
    String listName = node != null && String.isNotBlank(node.alias)
      ? node.alias
      : cr.getRelationshipName();
    String k = ((via == null ? '' : via + '.') + listName).toLowerCase();
    if (parent.children.containsKey(k)) {
      return parent.children.get(k);
    }
    Builder b = new Builder(ci, parent.level + 1);
    b.relationshipName = cr.getRelationshipName();
    b.node = node;
    b.scope = nodesOf(node);
    b.parentField = String.valueOf(cr.getField());
    b.via = via;
    if (b.level >= 2 || via != null) {
      // Keyed steps attach rows to their parents by this field.
      b.add(b.parentField);
    }
    if (via != null) {
      List<String> idPath = new List<String>(lookups);
      idPath.add('Id');
      addResolved(parent, idPath, lookupObjs);
    }
    parent.children.put(k, b);
    parent.childOrder.add(b);
    return b;
  }

  private static void addPath(Plan p, Builder b, String ctx, String path) {
    if (String.isBlank(path)) {
      return;
    }
    if (addModelValue(p, b, ctx, path)) {
      return;
    }
    List<String> segs = path.split('\\.');
    ODDataModel.Node named = segs.size() == 1 &&
      b.info.field(segs[0]) == null &&
      b.info.parentRel(segs[0]) == null
      ? listNode(b.scope, segs[0])
      : null;
    if (named != null && childObject(b.info, named.path) != null) {
      // A list node's alias used as a value ({{count HardwareLines}}): load the list.
      if (b.level >= MAX_LOOP_DEPTH) {
        warn(
          p,
          ctx,
          path,
          '"' + segs[0] + '" is nested too deeply to load. It will be empty.'
        );
      } else {
        child(
          b,
          new List<String>(),
          new List<ObjectInfo>(),
          b.info,
          b.info.childRel(named.path).getRelationshipName(),
          named
        );
      }
      return;
    }
    if (
      segs.size() == 1 &&
      b.info.field(segs[0]) == null &&
      b.info.parentRel(segs[0]) == null
    ) {
      if (b.info.childRel(segs[0]) != null) {
        if (
          b.level >= MAX_LOOP_DEPTH ||
          child(
            b,
            new List<String>(),
            new List<ObjectInfo>(),
            b.info,
            segs[0],
            listNode(b.scope, segs[0])
          ) == null
        ) {
          warn(
            p,
            ctx,
            path,
            '"' + segs[0] + '" is nested too deeply to load. It will be empty.'
          );
        }
        return;
      }
    }
    List<ObjectInfo> objs = new List<ObjectInfo>();
    List<Typed> typed = new List<Typed>();
    String soql = resolveField(p, b.info, segs, ctx, path, objs, typed);
    if (soql != null) {
      addResolved(b, soql.split('\\.'), objs);
    }
    for (Typed t : typed) {
      addResolved(b, t.segs, t.objs);
    }
  }

  // ------------------------------------------------------------- rollups and computed values

  /** A rollup a template uses: its node, the lookups from the builder to its owner, and the owner. */
  private class RollupUse {
    ODDataModel.Node node;
    List<String> lookups;
    List<ObjectInfo> lookupObjs;
    ObjectInfo owner;
    List<ODDataModel.Node> ownerScope;
    String ctx;
    String path;
  }

  /**
   * Plans `path` when it names a data model rollup or computed value: `Units` on the node's
   * records, or `Account.OpenCases` past lookups whose record a `parent` node describes. Lookups
   * load the owner's Id. A computed value plans the fields its expression uses; a rollup is
   * planned once every path is known (planRollups). False when `path` is anything else.
   */
  private static Boolean addModelValue(
    Plan p,
    Builder b,
    String ctx,
    String path
  ) {
    if (b.scope == null || b.scope.isEmpty()) {
      return false;
    }
    List<String> segs = path.split('\\.');
    String name = segs[segs.size() - 1];
    ObjectInfo cur = b.info;
    List<ODDataModel.Node> scope = b.scope;
    List<String> lookups = new List<String>();
    List<ObjectInfo> objs = new List<ObjectInfo>();
    List<String> pending = new List<String>();
    for (Integer i = 0; i < segs.size() - 1; i++) {
      Schema.DescribeFieldResult rel = cur.parentRel(segs[i]);
      if (
        rel == null ||
        rel.getReferenceTo().size() != 1 ||
        rel.isNamePointing()
      ) {
        return false;
      }
      lookups.add(rel.getRelationshipName());
      cur = info(String.valueOf(rel.getReferenceTo()[0]));
      if (cur == null) {
        return false;
      }
      objs.add(cur);
      pending.add(segs[i]);
      ODDataModel.Node parent = scopeNode(
        scope,
        'parent',
        String.join(pending, '.'),
        false
      );
      if (parent != null) {
        scope = nodesOf(parent);
        pending.clear();
      }
    }
    if (
      !pending.isEmpty() ||
      cur.field(name) != null ||
      cur.parentRel(name) != null ||
      cur.childRel(name) != null
    ) {
      return false;
    }
    ODDataModel.Node n = valueNode(scope, name);
    if (n == null) {
      return false;
    }
    String via = lookups.isEmpty()
      ? null
      : String.join(lookups, '.').toLowerCase();
    if (!b.named.add((via == null ? '' : via) + '|' + n.alias.toLowerCase())) {
      return true;
    }
    if (!lookups.isEmpty()) {
      List<String> idPath = new List<String>(lookups);
      idPath.add('Id');
      addResolved(b, idPath, objs);
    }
    if (n.kind == 'rollup') {
      RollupUse u = new RollupUse();
      u.node = n;
      u.lookups = lookups;
      u.lookupObjs = objs;
      u.owner = cur;
      u.ownerScope = scope;
      u.ctx = ctx;
      u.path = path;
      b.rollupUses.add(u);
    } else {
      planComputed(p, b, ctx, path, n, segs, via);
    }
    return true;
  }

  /** The rollup or computed node in `scope` whose alias is `name`, or null. */
  private static ODDataModel.Node valueNode(
    List<ODDataModel.Node> scope,
    String name
  ) {
    for (ODDataModel.Node n : scope) {
      if (
        n != null &&
        (n.kind == 'rollup' ||
        n.kind == 'computed') &&
        n.alias != null &&
        n.alias.equalsIgnoreCase(name)
      ) {
        return n;
      }
    }
    return null;
  }

  /**
   * Plans computed value `n` (used as `path`, past the lookups in `segs` before its name): every
   * field and list its expression uses, relative to the owner, then the value itself, after the
   * computed values it uses. An expression that doesn't compile, or uses $Data, is a warning.
   */
  private static void planComputed(
    Plan p,
    Builder b,
    String ctx,
    String path,
    ODDataModel.Node n,
    List<String> segs,
    String via
  ) {
    ODTemplateCompiler.Template t = String.isBlank(n.expr) ||
      n.expr.contains('{{') ||
      n.expr.contains('}}')
      ? null
      : ODTemplateCompiler.compile('{{' + n.expr + '}}');
    if (
      t == null ||
      !t.isValid() ||
      t.globals.contains('data') ||
      t.nodes.size() != 1
    ) {
      warn(
        p,
        ctx,
        path,
        '"' +
          n.alias +
          '" can\'t be computed: its expression doesn\'t compile. It will be blank.'
      );
      return;
    }
    List<String> head = new List<String>();
    for (Integer i = 0; i < segs.size() - 1; i++) {
      head.add(segs[i]);
    }
    String prefix = head.isEmpty() ? '' : String.join(head, '.') + '.';
    Map<String, Set<String>> used = t.collectFieldPaths();
    List<String> contexts = new List<String>(used.keySet());
    contexts.sort();
    for (String c : contexts) {
      Builder target = b;
      if (String.isNotEmpty(c)) {
        target = walkContext(p, b, prefix + c, b.scope);
        if (target == null) {
          continue;
        }
      }
      List<String> ps = new List<String>(used.get(c));
      ps.sort();
      for (String ep : ps) {
        addPath(p, target, ctx, (String.isEmpty(c) ? prefix : '') + ep);
      }
    }
    ComputedPlan cp = new ComputedPlan();
    cp.alias = n.alias;
    cp.key = n.alias.toLowerCase();
    cp.via = via;
    cp.expr = n.expr;
    b.computed.add(cp);
  }

  /** Plans the rollups used on `b` and below it, now that every list the template loads is known. */
  private static void planRollups(Plan p, Builder b) {
    List<RollupPlan> plans = new List<RollupPlan>();
    for (RollupUse u : b.rollupUses) {
      RollupPlan rp = toRollupPlan(p, b, u);
      if (rp != null) {
        plans.add(rp);
      }
    }
    b.rollupPlans = plans;
    for (Builder c : b.childOrder) {
      planRollups(p, c);
    }
  }

  /**
   * The children nodes from `scope` down to the node with id `ofId`, each in the one before (the
   * first in `scope`); null when there is no such chain of children nodes.
   */
  private static List<ODDataModel.Node> chainTo(
    List<ODDataModel.Node> scope,
    String ofId
  ) {
    for (
      ODDataModel.Node n : scope == null ? new List<ODDataModel.Node>() : scope
    ) {
      if (n == null || n.kind != 'children' || String.isBlank(n.path)) {
        continue;
      }
      if (n.id == ofId) {
        return new List<ODDataModel.Node>{ n };
      }
      List<ODDataModel.Node> rest = chainTo(n.nodes, ofId);
      if (rest != null) {
        rest.add(0, n);
        return rest;
      }
    }
    return null;
  }

  private static void rollupWarning(RollupUse u, Plan p, String why) {
    warn(
      p,
      u.ctx,
      u.path,
      '"' +
        u.node.alias +
        '" can\'t be computed (' +
        why +
        '). It will be blank.'
    );
  }

  /**
   * The plan of one rollup: the list nodes from its owner to the node it summarises give the
   * object, the group field (each level's lookup back up, then the first level's parent field)
   * and the filters. It is computed from the owner's loaded list when that list is the node
   * directly below the owner and holds every matching row (no limit, or a `limited` rollup, which
   * loads the list when the template doesn't); otherwise by an aggregate query.
   */
  private static RollupPlan toRollupPlan(Plan p, Builder b, RollupUse u) {
    ODDataModel.Node n = u.node;
    if (!ODDataModel.ROLLUP_FUNCTIONS.contains(n.fn)) {
      rollupWarning(u, p, 'fn must be count, sum, avg, min or max');
      return null;
    }
    List<ODDataModel.Node> chain = chainTo(u.ownerScope, n.ofNode);
    if (chain == null) {
      rollupWarning(u, p, 'its list must be a list node below it');
      return null;
    }
    if (chain.size() > SOQL_HOPS) {
      rollupWarning(u, p, 'its list is more than five levels below it');
      return null;
    }
    ObjectInfo cur = u.owner;
    List<ObjectInfo> objs = new List<ObjectInfo>();
    List<String> relNames = new List<String>();
    List<String> parentFields = new List<String>();
    for (ODDataModel.Node cn : chain) {
      Schema.ChildRelationship cr = cur.childRel(cn.path);
      ObjectInfo ci = childObject(cur, cn.path);
      Schema.DescribeFieldResult pf = cr == null ||
        ci == null
        ? null
        : ci.field(String.valueOf(cr.getField()));
      if (pf == null || pf.getRelationshipName() == null) {
        rollupWarning(u, p, '"' + cn.path + '" is not a list it can sum');
        return null;
      }
      objs.add(ci);
      relNames.add(pf.getRelationshipName());
      parentFields.add(pf.getName());
      cur = ci;
    }
    Integer last = chain.size() - 1;
    RollupPlan rp = new RollupPlan();
    rp.alias = n.alias;
    rp.key = n.alias.toLowerCase();
    rp.via = u.lookups.isEmpty()
      ? null
      : String.join(u.lookups, '.').toLowerCase();
    rp.fn = n.fn;
    rp.objectName = objs[last].name;
    List<String> groupPath = new List<String>();
    for (Integer i = last; i >= 1; i--) {
      groupPath.add(relNames[i]);
    }
    groupPath.add(parentFields[0]);
    rp.groupField = String.join(groupPath, '.');
    for (Integer i = last; i >= 0; i--) {
      if (chain[i].filter == null) {
        continue;
      }
      List<String> prefix = new List<String>();
      for (Integer j = last; j > i; j--) {
        prefix.add(relNames[j]);
      }
      RollupFilter f = new RollupFilter();
      f.prefix = prefix.isEmpty() ? '' : String.join(prefix, '.') + '.';
      f.objectName = objs[i].name;
      f.filter = JSON.serialize(chain[i].filter);
      rp.filters.add(f);
    }
    if (n.fn != 'count') {
      rp.field = aggregateField(objs[last], n.field, n.fn);
      if (rp.field == null) {
        rollupWarning(
          u,
          p,
          '"' +
            n.field +
            '" is not a field it can ' +
            n.fn +
            ' on ' +
            objs[last].name
        );
        return null;
      }
    }
    ODDataModel.Node ofNode = chain[last];
    Boolean hasLimit = ofNode.rowLimit != null;
    if (chain.size() == 1 && (!hasLimit || n.limited == true)) {
      Builder target = loadedList(b, rp.via, ofNode);
      if (target == null && n.limited == true && hasLimit) {
        target = b.level >= MAX_LOOP_DEPTH
          ? null
          : child(
              b,
              u.lookups,
              u.lookupObjs,
              u.owner,
              u.owner.childRel(ofNode.path).getRelationshipName(),
              ofNode
            );
      }
      if (target != null) {
        if (rp.field != null) {
          addPath(p, target, u.ctx, rp.field);
        }
        rp.listKey = listName(target).toLowerCase();
      }
    }
    return rp;
  }

  /** The builder of list node `ofNode` on `b` (past lookups `via`) when the template loads it. */
  private static Builder loadedList(
    Builder b,
    String via,
    ODDataModel.Node ofNode
  ) {
    for (Builder c : b.childOrder) {
      if (
        c.node != null &&
        c.node.id == ofNode.id &&
        (c.via == null ? via == null : c.via.equalsIgnoreCase(via))
      ) {
        return c;
      }
    }
    return null;
  }

  /**
   * The SOQL path of a rollup's field on `oi` (lookups to single objects, then a field the user
   * can read that SOQL can aggregate with `fn`), or null.
   */
  private static String aggregateField(ObjectInfo oi, String path, String fn) {
    if (String.isBlank(path) || !SOQL_PATH.matcher(path).matches()) {
      return null;
    }
    List<String> segs = path.split('\\.');
    if (segs.size() > SOQL_HOPS) {
      return null;
    }
    ObjectInfo cur = oi;
    List<String> names = new List<String>();
    for (Integer i = 0; cur != null && i < segs.size() - 1; i++) {
      Schema.DescribeFieldResult rel = cur.parentRel(segs[i]);
      if (
        rel == null ||
        rel.getReferenceTo().size() != 1 ||
        rel.isNamePointing()
      ) {
        return null;
      }
      names.add(rel.getRelationshipName());
      cur = info(String.valueOf(rel.getReferenceTo()[0]));
    }
    Schema.DescribeFieldResult d = cur == null
      ? null
      : cur.field(segs[segs.size() - 1]);
    if (d == null || !d.isAccessible() || !d.isAggregatable()) {
      return null;
    }
    Schema.DisplayType t = d.getType();
    Boolean numeric =
      t == Schema.DisplayType.CURRENCY ||
      t == Schema.DisplayType.DOUBLE ||
      t == Schema.DisplayType.PERCENT ||
      t == Schema.DisplayType.INTEGER ||
      t == Schema.DisplayType.LONG;
    Boolean ordered =
      numeric ||
      t == Schema.DisplayType.DATE ||
      t == Schema.DisplayType.DATETIME;
    if (((fn == 'sum' || fn == 'avg') && !numeric) || !ordered) {
      return null;
    }
    names.add(d.getName());
    return String.join(names, '.');
  }

  /**
   * A field path through a polymorphic lookup, for one object it can point to: the lookup's
   * segment is `Rel:Type`, and `objs` holds that type's describe in its place.
   */
  private class Typed {
    List<String> segs;
    List<ObjectInfo> objs;
  }

  /**
   * The paths `rest` (after the polymorphic lookup `rel`, at segment `out.size()` of a path) takes
   * on each object `rel` can point to that has it, sorted by object name. A type qualifies when
   * the rest resolves there without a warning, through no other polymorphic lookup, within
   * MAX_PARENT_HOPS lookups in all.
   */
  private static List<Typed> typedPaths(
    Schema.DescribeFieldResult rel,
    List<String> out,
    List<ObjectInfo> objs,
    List<String> rest
  ) {
    Map<String, Typed> byName = new Map<String, Typed>();
    for (Schema.SObjectType t : rel.getReferenceTo()) {
      ObjectInfo ti = info(String.valueOf(t));
      if (ti == null || !ti.describe.isQueryable()) {
        continue;
      }
      Plan scratch = new Plan();
      List<ObjectInfo> restObjs = new List<ObjectInfo>();
      String soql = resolveField(scratch, ti, rest, '', '', restObjs, null);
      if (
        soql == null ||
        !scratch.warnings.isEmpty() ||
        restObjs.contains(null) ||
        out.size() + restObjs.size() > MAX_PARENT_HOPS
      ) {
        continue;
      }
      Typed tp = new Typed();
      tp.segs = new List<String>(out);
      tp.segs[tp.segs.size() - 1] += ':' + ti.name;
      tp.segs.addAll(soql.split('\\.'));
      tp.objs = new List<ObjectInfo>(objs);
      tp.objs[tp.objs.size() - 1] = ti;
      tp.objs.addAll(restObjs);
      byName.put(ti.name.toLowerCase(), tp);
    }
    List<String> names = new List<String>(byName.keySet());
    names.sort();
    List<Typed> result = new List<Typed>();
    for (String n : names) {
      result.add(byName.get(n));
    }
    return result;
  }

  /**
   * The field path `segs` resolved from `start` as SOQL relationship names and a field, or null
   * (with a warning). `objs` receives the object after each lookup (null past a polymorphic one).
   * A path that goes on past a polymorphic lookup to something other than a Name field returns
   * null and fills `typed` (when given) with its path on each object the lookup can point to
   * that has it (typedPaths); with no such object it uses the lookup's Name, with a warning.
   */
  private static String resolveField(
    Plan p,
    ObjectInfo start,
    List<String> segs,
    String ctx,
    String path,
    List<ObjectInfo> objs,
    List<Typed> typed
  ) {
    List<String> out = new List<String>();
    ObjectInfo cur = start;
    Boolean polymorphic = false;
    Integer n = segs.size();
    for (Integer i = 0; i < n; i++) {
      String s = segs[i];
      Boolean isLast = i == n - 1;
      if (
        polymorphic &&
        typed != null &&
        !(isLast && NAME_ENTITY_FIELDS.contains(s.toLowerCase()))
      ) {
        List<String> rest = new List<String>();
        for (Integer j = i; j < n; j++) {
          rest.add(segs[j]);
        }
        typed.addAll(typedPaths(cur.parentRel(segs[i - 1]), out, objs, rest));
        if (!typed.isEmpty()) {
          return null;
        }
      }
      if (polymorphic) {
        // Polymorphic lookups (Owner, What, Who) only expose the Name entity's fields.
        if (isLast && NAME_ENTITY_FIELDS.contains(s.toLowerCase())) {
          out.add(s);
        } else {
          warn(
            p,
            ctx,
            path,
            '{{' +
              path +
              '}}: ' +
              String.join(out, '.') +
              ' can point to more than one object, so only its Name is available. Using Name instead.'
          );
          out.add('Name');
        }
        return String.join(out, '.');
      }
      Schema.DescribeFieldResult f = cur.field(s);
      if (isLast) {
        if (f != null) {
          out.add(f.getName());
          return String.join(out, '.');
        }
        Schema.DescribeFieldResult rel = cur.parentRel(s);
        if (rel != null) {
          // {{Account}} on its own: use the related record's name.
          out.add(rel.getRelationshipName());
          out.add('Name');
          if (rel.getReferenceTo().size() == 1) {
            ObjectInfo target = info(String.valueOf(rel.getReferenceTo()[0]));
            if (target != null && target.field('Name') == null) {
              out.remove(out.size() - 1);
              out.add('Id');
            }
          }
          return String.join(out, '.');
        }
        warn(
          p,
          ctx,
          path,
          '{{' +
            path +
            '}}: field "' +
            s +
            '" doesn\'t exist on ' +
            cur.name +
            '. It will be blank.'
        );
        return null;
      }
      if (
        f != null &&
        (f.getType() == Schema.DisplayType.ADDRESS ||
        f.getType() == Schema.DisplayType.LOCATION)
      ) {
        if (i == n - 2 && COMPOUND_PARTS.contains(segs[n - 1].toLowerCase())) {
          out.add(f.getName());
          return String.join(out, '.');
        }
        warn(
          p,
          ctx,
          path,
          '{{' +
            path +
            '}}: "' +
            segs[n - 1] +
            '" is not part of ' +
            f.getName() +
            '. It will be blank.'
        );
        return null;
      }
      Schema.DescribeFieldResult rel = cur.parentRel(s);
      if (rel == null) {
        warn(
          p,
          ctx,
          path,
          '{{' +
            path +
            '}}: "' +
            s +
            '" is not a lookup on ' +
            cur.name +
            '. It will be blank.'
        );
        return null;
      }
      out.add(rel.getRelationshipName());
      if (out.size() > MAX_PARENT_HOPS) {
        warn(
          p,
          ctx,
          path,
          '{{' +
            path +
            '}} goes through more than 50 lookups. It will be blank.'
        );
        return null;
      }
      List<Schema.SObjectType> refs = rel.getReferenceTo();
      if (refs.size() != 1 || rel.isNamePointing()) {
        polymorphic = true;
        objs.add(null);
        continue;
      }
      cur = info(String.valueOf(refs[0]));
      objs.add(cur);
      if (cur == null) {
        warn(
          p,
          ctx,
          path,
          '{{' +
            path +
            '}}: the related object is not available. It will be blank.'
        );
        return null;
      }
    }
    // Path ended on a polymorphic lookup itself, e.g. {{Owner}}: use its Name.
    out.add('Name');
    return String.join(out, '.');
  }

  /** A field path that can't be loaded: `path` is relative to the context `ctx`. */
  private static void warn(Plan p, String ctx, String path, String message) {
    addWarning(p, ctx, path, false, message);
  }

  /** A loop context (child relationship path) that can't be loaded. */
  private static void warnLoop(Plan p, String ctx, String message) {
    addWarning(p, ctx, ctx, true, message);
  }

  private static void addWarning(
    Plan p,
    String ctx,
    String path,
    Boolean isLoop,
    String message
  ) {
    p.warnings.add(message);
    p.invalidPaths.add(path.toLowerCase());
    PathWarning w = new PathWarning();
    w.context = ctx == null ? '' : ctx.toLowerCase();
    w.path = path.toLowerCase();
    w.isLoop = isLoop;
    w.message = message;
    p.pathWarnings.add(w);
  }

  // ------------------------------------------------------------------ SOQL

  /** Root step's query: root fields and every first-level subquery; bind variable :ids. */
  public static String rootSoql(Plan p) {
    return rootSoql(p, p.children);
  }

  /** Root step's query with the given first-level child lists as subqueries; bind :ids. */
  public static String rootSoql(Plan p, List<ChildPlan> subqueries) {
    return rootSoql(p, subqueries, new Map<String, Object>());
  }

  /**
   * As rootSoql(p, subqueries), adding the values the subqueries' data model filters bind to
   * `binds` (problems: takeProblems()).
   */
  public static String rootSoql(
    Plan p,
    List<ChildPlan> subqueries,
    Map<String, Object> binds
  ) {
    return 'SELECT ' +
      selectList(p.fields, p.polys, subqueries, binds) +
      ' FROM ' +
      p.objectName +
      ' WHERE Id IN :ids';
  }

  /**
   * A keyed step's query, for a child relationship below the first level; bind variable
   * :parentIds (the parent node's Ids), limit :lim.
   */
  public static String grandchildSoql(ChildPlan c) {
    return keyedSoql(c, null);
  }

  /**
   * A keyed step's query with the next level's child lists as subqueries (each limited to the row
   * cap + 1 per row); bind variable :parentIds (the parent node's Ids), limit :lim.
   */
  public static String keyedSoql(ChildPlan c, List<ChildPlan> subqueries) {
    return keyedSoql(c, subqueries, new Map<String, Object>());
  }

  /**
   * As keyedSoql(c, subqueries), adding the values data model filters bind to `binds`. The list's
   * own filter and sort apply to the whole query; its rows per parent are kept in the resolver.
   */
  public static String keyedSoql(
    ChildPlan c,
    List<ChildPlan> subqueries,
    Map<String, Object> binds
  ) {
    // The rows attach to their parents by parentField. Nodes from level 2 down plan it; a
    // first-level node keyed off the root (child lists past the subquery limit) does not.
    List<String> fields = c.fields;
    Boolean hasParentField = false;
    for (String f : fields) {
      hasParentField = hasParentField || f.equalsIgnoreCase(c.parentField);
    }
    if (!hasParentField) {
      fields = new List<String>(c.fields);
      fields.add(c.parentField);
    }
    String filter = filterSoql(c, binds);
    return 'SELECT ' +
      selectList(fields, c.polys, subqueries, binds) +
      ' FROM ' +
      c.objectName +
      ' WHERE ' +
      c.parentField +
      ' IN :parentIds' +
      (filter == null ? '' : ' AND (' + filter + ')') +
      orderSoql(c) +
      ' LIMIT :lim';
  }

  // Relationship names and a dot put before each filter field while a rollup's filter of a list
  // node above its rows is built (aggregateSoql); '' otherwise.
  private static String filterPrefix = '';

  /** Rollups in one aggregate query, at most (each is one aggregate column). */
  public static final Integer MAX_AGGREGATES = 50;

  /**
   * An aggregate step's query for rollups that share an object, group field and filters:
   * `SELECT <groupField> k, COUNT(Id) a0, SUM(<field>) a1 … FROM <object> WHERE <groupField> IN :keys
   * AND (<filters>) GROUP BY <groupField>`. Names come from describe (the field must be readable
   * and aggregatable); filters are built as for lists, with every value bound in `binds`. Null
   * when the names can't be used (a warning for takeProblems()).
   */
  public static String aggregateSoql(
    List<RollupPlan> rs,
    Map<String, Object> binds
  ) {
    RollupPlan r0 = rs[0];
    ObjectInfo oi = r0.objectName == null ||
      !SOQL_NAME.matcher(r0.objectName).matches()
      ? null
      : info(r0.objectName);
    if (
      oi == null ||
      r0.groupField == null ||
      !SOQL_PATH.matcher(r0.groupField).matches() ||
      rs.size() > MAX_AGGREGATES
    ) {
      problems.add(
        'The rollup ' + r0.alias + ' can\'t be computed, so it is blank.'
      );
      return null;
    }
    List<String> items = new List<String>{ r0.groupField + ' k' };
    for (Integer i = 0; i < rs.size(); i++) {
      RollupPlan r = rs[i];
      if (r.fn == 'count') {
        items.add('COUNT(Id) a' + i);
        continue;
      }
      String field = r.field == null ? null : aggregateField(oi, r.field, r.fn);
      if (field == null || !AGGREGATE_FNS.containsKey(r.fn)) {
        problems.add(
          'The rollup ' + r.alias + ' can\'t be computed, so it is blank.'
        );
        return null;
      }
      items.add(AGGREGATE_FNS.get(r.fn) + '(' + field + ') a' + i);
    }
    List<String> conditions = new List<String>();
    for (
      RollupFilter f : r0.filters == null
        ? new List<RollupFilter>()
        : r0.filters
    ) {
      if (
        f == null ||
        f.filter == null ||
        f.objectName == null ||
        !SOQL_NAME.matcher(f.objectName).matches() ||
        f.prefix == null ||
        !(f.prefix == '' ||
        SOQL_PATH.matcher(f.prefix.removeEnd('.')).matches())
      ) {
        conditions.add('Id = null');
        continue;
      }
      ChildPlan c = new ChildPlan();
      c.objectName = f.objectName;
      c.filter = f.filter;
      c.alias = r0.alias;
      filterPrefix = f.prefix;
      try {
        conditions.add(filterSoql(c, binds));
      } finally {
        filterPrefix = '';
      }
    }
    return 'SELECT ' +
      String.join(items, ', ') +
      ' FROM ' +
      oi.name +
      ' WHERE ' +
      r0.groupField +
      ' IN :keys' +
      (conditions.isEmpty() ? '' : ' AND ' + String.join(conditions, ' AND ')) +
      ' GROUP BY ' +
      r0.groupField;
  }

  private static final Map<String, String> AGGREGATE_FNS = new Map<String, String>{
    'sum' => 'SUM',
    'avg' => 'AVG',
    'min' => 'MIN',
    'max' => 'MAX'
  };

  /** A re-root step's query: the re-root's fields of the records `:ids`. */
  public static String rerootSoql(RerootPlan r) {
    return 'SELECT ' +
      selectList(r.fields, r.polys, null, null) +
      ' FROM ' +
      r.objectName +
      ' WHERE Id IN :ids';
  }

  private static String selectList(
    List<String> fields,
    List<PolyPlan> polys,
    List<ChildPlan> subqueries,
    Map<String, Object> binds
  ) {
    List<String> items = new List<String>(fields);
    addTypeOf(items, polys);
    if (subqueries != null) {
      for (ChildPlan c : subqueries) {
        List<String> sub = new List<String>(c.fields);
        addTypeOf(sub, c.polys);
        String filter = filterSoql(c, binds);
        items.add(
          '(SELECT ' +
            String.join(sub, ', ') +
            ' FROM ' +
            c.relationshipName +
            (filter == null ? '' : ' WHERE ' + filter) +
            orderSoql(c) +
            ' LIMIT ' +
            subqueryLimit(c) +
            ')'
        );
      }
    }
    return String.join(items, ', ');
  }

  /**
   * A subquery's LIMIT: the list's rows per parent row from its data model node, when that is
   * within the row cap; otherwise one more than the cap, so a longer list can be reported.
   */
  public static Integer subqueryLimit(ChildPlan c) {
    return c.rowLimit != null &&
      c.rowLimit >= 1 &&
      c.rowLimit <= rowCap()
      ? c.rowLimit
      : rowCap() + 1;
  }

  /** Rows of list `c` kept per parent row: its data model limit, at most the row cap. */
  public static Integer rowsPerParent(ChildPlan c) {
    return c.rowLimit != null &&
      c.rowLimit >= 1 &&
      c.rowLimit < rowCap()
      ? c.rowLimit
      : rowCap();
  }

  // ------------------------------------------------------------- data model filters and sort

  private class ModelQueryException extends Exception {
  }

  /** Conditions in one list's filter, at most; groups nest at most this deep. */
  private static final Integer MAX_CONDITIONS = 100;
  private static final Integer MAX_FILTER_DEPTH = 10;
  private static final Map<String, String> OPERATORS = new Map<String, String>{
    'eq' => '=',
    'ne' => '!=',
    'gt' => '>',
    'gte' => '>=',
    'lt' => '<',
    'lte' => '<=',
    'in' => 'IN',
    'notin' => 'NOT IN',
    'like' => 'LIKE'
  };

  // Problems met building filters and sorts since the last takeProblems().
  private static List<String> problems = new List<String>();

  /**
   * The problems met building data model filters and sorts since the last call, as warnings. A
   * list whose filter can't be built is loaded empty; one whose sort can't be built is unsorted.
   */
  public static List<String> takeProblems() {
    List<String> out = problems;
    problems = new List<String>();
    return out;
  }

  /** Why list `c`'s data model filter or sort can't run, or null when it can (or has none). */
  public static String listProblem(ChildPlan c) {
    try {
      buildFilter(c, new Map<String, Object>());
      buildOrder(c);
      return null;
    } catch (ModelQueryException e) {
      return e.getMessage();
    }
  }

  /**
   * The SOQL condition for list `c`'s data model filter, or null when it has none. Field names
   * come from describe and every value is bound in `binds`. When the filter can't be built, the
   * condition matches no row (`Id = null`) and the problem is kept for takeProblems().
   */
  private static String filterSoql(ChildPlan c, Map<String, Object> binds) {
    try {
      return buildFilter(c, binds);
    } catch (ModelQueryException e) {
      problems.add(e.getMessage());
      return 'Id = null';
    }
  }

  /** ' ORDER BY …' for list `c`'s data model sort, or ''. A sort that can't be built is left out. */
  private static String orderSoql(ChildPlan c) {
    try {
      return buildOrder(c);
    } catch (ModelQueryException e) {
      problems.add(e.getMessage());
      return '';
    }
  }

  /** Stored JSON text, parsed. */
  private static Object untyped(String text) {
    try {
      return JSON.deserializeUntyped(text);
    } catch (Exception e) {
      throw new ModelQueryException('it is not valid JSON');
    }
  }

  private static String listLabel(ChildPlan c) {
    return String.isNotBlank(c.alias) ? c.alias : c.relationshipName;
  }

  private static String buildFilter(ChildPlan c, Map<String, Object> binds) {
    if (c.filter == null) {
      return null;
    }
    Integer[] count = new List<Integer>{ 0 };
    try {
      Object g = untyped(c.filter);
      if (!(g instanceof Map<String, Object>)) {
        throw new ModelQueryException(
          'a filter is { "all": [...] } or { "any": [...] }'
        );
      }
      return group((Map<String, Object>) g, c, binds, 0, count);
    } catch (ModelQueryException e) {
      throw new ModelQueryException(
        'The filter on ' +
          listLabel(c) +
          ' can\'t run (' +
          e.getMessage() +
          '), so the list is empty.'
      );
    }
  }

  private static String group(
    Map<String, Object> g,
    ChildPlan c,
    Map<String, Object> binds,
    Integer depth,
    Integer[] count
  ) {
    if (depth >= MAX_FILTER_DEPTH) {
      throw new ModelQueryException('groups nest too deeply');
    }
    Boolean all = g.containsKey('all');
    Object entries = all ? g.get('all') : g.get('any');
    if (g.size() != 1 || !(entries instanceof List<Object>)) {
      throw new ModelQueryException(
        'a filter is { "all": [...] } or { "any": [...] }'
      );
    }
    List<String> parts = new List<String>();
    for (Object e : (List<Object>) entries) {
      if (!(e instanceof Map<String, Object>)) {
        throw new ModelQueryException('an entry is not a condition');
      }
      Map<String, Object> m = (Map<String, Object>) e;
      parts.add(
        m.containsKey('all') || m.containsKey('any')
          ? group(m, c, binds, depth + 1, count)
          : condition(m, c, binds, count)
      );
    }
    if (parts.isEmpty()) {
      throw new ModelQueryException('a group has no conditions');
    }
    return '(' + String.join(parts, all ? ' AND ' : ' OR ') + ')';
  }

  private static String condition(
    Map<String, Object> m,
    ChildPlan c,
    Map<String, Object> binds,
    Integer[] count
  ) {
    count[0]++;
    if (count[0] > MAX_CONDITIONS) {
      throw new ModelQueryException(
        'more than ' + MAX_CONDITIONS + ' conditions'
      );
    }
    if (m.containsKey('ref')) {
      throw new ModelQueryException('ref is for records found by criteria');
    }
    Schema.DescribeFieldResult[] f = new List<Schema.DescribeFieldResult>{
      null
    };
    String field = fieldPath(c.objectName, m.get('field'), f, false);
    if (filterPrefix != '') {
      // A rollup's filter of a list node above the rows: reached through the lookups in the
      // prefix, within the lookups SOQL follows.
      if (
        filterPrefix.countMatches('.') + field.countMatches('.') > SOQL_HOPS
      ) {
        throw new ModelQueryException(
          m.get('field') + ' is too many lookups away from the rows'
        );
      }
      field = filterPrefix + field;
    }
    String op = m.get('op') instanceof String ? (String) m.get('op') : '';
    if (op == 'isNull' || op == 'notNull') {
      return field + (op == 'isNull' ? ' = null' : ' != null');
    }
    String soqlOp = OPERATORS.get(op.toLowerCase());
    if (soqlOp == null) {
      throw new ModelQueryException('unknown operator "' + op + '"');
    }
    Object v = m.get('value');
    Object bound;
    if (op == 'in' || op == 'notIn') {
      if (!(v instanceof List<Object>)) {
        throw new ModelQueryException(op + ' needs a list of values');
      }
      bound = bindList((List<Object>) v, f[0].getType());
    } else if (op == 'like') {
      if (!(v instanceof String)) {
        throw new ModelQueryException('like needs text');
      }
      bound = (String) v;
    } else {
      bound = bindValue(v, f[0].getType());
    }
    String name = 'md' + binds.size();
    while (binds.containsKey(name)) {
      name += '_';
    }
    binds.put(name, bound);
    return field + ' ' + soqlOp + ' :' + name;
  }

  private static String buildOrder(ChildPlan c) {
    if (c.sortBy == null) {
      return '';
    }
    try {
      Object parsed = untyped(c.sortBy);
      if (!(parsed instanceof List<Object>)) {
        throw new ModelQueryException('a sort is a list of { field, dir }');
      }
      List<Object> sortBy = (List<Object>) parsed;
      if (sortBy.isEmpty()) {
        return '';
      }
      if (sortBy.size() > ODDataModel.MAX_SORT_KEYS) {
        throw new ModelQueryException(
          'more than ' + ODDataModel.MAX_SORT_KEYS + ' sort fields'
        );
      }
      List<String> keys = new List<String>();
      for (Object o : sortBy) {
        Map<String, Object> m = o instanceof Map<String, Object>
          ? (Map<String, Object>) o
          : null;
        Object dir = m == null ? null : m.get('dir');
        if (m == null || (dir != null && dir != 'asc' && dir != 'desc')) {
          throw new ModelQueryException('a sort entry is { field, dir }');
        }
        keys.add(
          fieldPath(
            c.objectName,
            m.get('field'),
            new List<Schema.DescribeFieldResult>{ null },
            true
          ) + (dir == 'desc' ? ' DESC' : ' ASC')
        );
      }
      return ' ORDER BY ' + String.join(keys, ', ');
    } catch (ModelQueryException e) {
      throw new ModelQueryException(
        'The sort on ' +
          listLabel(c) +
          ' can\'t run (' +
          e.getMessage() +
          '), so it is left unsorted.'
      );
    }
  }

  /**
   * The SOQL path of a filter or sort field on `objectName`: lookups (single object, readable),
   * then a field that can be filtered or sorted on, with names from describe. Sets `f[0]`.
   */
  private static String fieldPath(
    String objectName,
    Object path,
    Schema.DescribeFieldResult[] f,
    Boolean forSort
  ) {
    if (
      !(path instanceof String) || !SOQL_PATH.matcher((String) path).matches()
    ) {
      throw new ModelQueryException('a field is a field path');
    }
    List<String> segs = ((String) path).split('\\.');
    if (segs.size() > SOQL_HOPS) {
      throw new ModelQueryException(path + ' goes through too many lookups');
    }
    ObjectInfo cur = info(objectName);
    List<String> names = new List<String>();
    for (Integer i = 0; cur != null && i < segs.size() - 1; i++) {
      Schema.DescribeFieldResult rel = cur.parentRel(segs[i]);
      // An unreadable lookup must not filter or sort the list: the resolver's fallback for
      // unreadable fields runs the same SOQL in system mode.
      if (
        rel == null ||
        !rel.isAccessible() ||
        rel.getReferenceTo().size() != 1 ||
        rel.isNamePointing()
      ) {
        cur = null;
        break;
      }
      names.add(rel.getRelationshipName());
      cur = info(String.valueOf(rel.getReferenceTo()[0]));
    }
    Schema.DescribeFieldResult d = cur == null
      ? null
      : cur.field(segs[segs.size() - 1]);
    if (d == null || !d.isAccessible()) {
      throw new ModelQueryException(path + ' is not a field you can read');
    }
    if (forSort ? !d.isSortable() : !d.isFilterable()) {
      throw new ModelQueryException(
        path + (forSort ? ' can\'t be sorted on' : ' can\'t be filtered on')
      );
    }
    names.add(d.getName());
    f[0] = d;
    return String.join(names, '.');
  }

  /** A filter value as the field's type: $Today, $Now and $User.Id are run-time values. */
  private static Object bindValue(Object v, Schema.DisplayType t) {
    if (v == '$Today') {
      return t == Schema.DisplayType.DATETIME
        ? (Object) Datetime.newInstance(
            Date.today(),
            Time.newInstance(0, 0, 0, 0)
          )
        : Date.today();
    }
    if (v == '$Now') {
      return t == Schema.DisplayType.DATE
        ? (Object) Date.today()
        : Datetime.now();
    }
    if (v == '$User.Id') {
      return UserInfo.getUserId();
    }
    if (v == null) {
      return null;
    }
    if (v instanceof List<Object> || v instanceof Map<String, Object>) {
      throw new ModelQueryException(
        'a value is text, a number, true, false or null'
      );
    }
    try {
      switch on t {
        when DATE {
          return Date.valueOf((String) v);
        }
        when DATETIME {
          return (Datetime) JSON.deserialize(
            JSON.serialize((String) v),
            Datetime.class
          );
        }
        when CURRENCY, DOUBLE, PERCENT, INTEGER, LONG {
          return Decimal.valueOf(String.valueOf(v));
        }
        when BOOLEAN {
          return v instanceof Boolean ? v : Boolean.valueOf((String) v);
        }
        when else {
          return String.valueOf(v);
        }
      }
    } catch (Exception e) {
      throw new ModelQueryException(
        '"' + String.valueOf(v) + '" doesn\'t suit the field'
      );
    }
  }

  /** A typed list of filter values for IN and NOT IN. */
  private static Object bindList(List<Object> values, Schema.DisplayType t) {
    List<Date> dates = new List<Date>();
    List<Datetime> times = new List<Datetime>();
    List<Decimal> numbers = new List<Decimal>();
    List<String> texts = new List<String>();
    for (Object v : values) {
      Object b = bindValue(v, t);
      if (b instanceof Date) {
        dates.add((Date) b);
      } else if (b instanceof Datetime) {
        times.add((Datetime) b);
      } else if (b instanceof Decimal) {
        numbers.add((Decimal) b);
      } else if (b instanceof Boolean) {
        throw new ModelQueryException(
          'in needs values that aren\'t true or false'
        );
      } else {
        texts.add((String) b);
      }
    }
    switch on t {
      when DATE {
        return dates;
      }
      when DATETIME {
        return times;
      }
      when CURRENCY, DOUBLE, PERCENT, INTEGER, LONG {
        return numbers;
      }
      when else {
        return texts;
      }
    }
  }

  private static final Pattern SOQL_NAME = Pattern.compile(
    '[A-Za-z][A-Za-z0-9_]*'
  );

  /**
   * Adds a TYPEOF clause for each polymorphic lookup to `items`. A WHEN branch is left out for an
   * object the running user can't read or that no longer exists, and names that aren't plain API
   * names are skipped, so a stored plan can't add another object to the query. A branch field the
   * running user can't read (hiddenField) is left out too, so the user-mode query doesn't fail on
   * it; a branch with no field left loads the Id, which keeps the lookup's object type. With no
   * branch left, the lookup's Name fields are loaded plainly.
   */
  private static void addTypeOf(List<String> items, List<PolyPlan> polys) {
    if (polys == null) {
      return;
    }
    for (PolyPlan pp : polys) {
      if (
        pp == null ||
        pp.relationshipName == null ||
        !SOQL_NAME.matcher(pp.relationshipName).matches()
      ) {
        continue;
      }
      List<String> elseFields = plainNames(pp.elseFields);
      String clause = '';
      for (TypePlan t : pp.types == null ? new List<TypePlan>() : pp.types) {
        List<String> fields = t == null ? null : plainPaths(t.fields);
        if (
          t == null ||
          t.objectName == null ||
          !SOQL_NAME.matcher(t.objectName).matches() ||
          fields.isEmpty() ||
          !readable(t.objectName)
        ) {
          continue;
        }
        List<String> shown = new List<String>();
        for (String f : fields) {
          if (hiddenField(t.objectName, f) == null) {
            shown.add(f);
          }
        }
        if (shown.isEmpty()) {
          shown.add('Id');
        }
        clause += ' WHEN ' + t.objectName + ' THEN ' + String.join(shown, ', ');
      }
      if (clause == '') {
        for (String f : elseFields) {
          items.add(pp.relationshipName + '.' + f);
        }
        continue;
      }
      if (!elseFields.isEmpty()) {
        clause += ' ELSE ' + String.join(elseFields, ', ');
      }
      items.add('TYPEOF ' + pp.relationshipName + clause + ' END');
    }
  }

  private static List<String> plainNames(List<String> names) {
    List<String> out = new List<String>();
    for (String n : names == null ? new List<String>() : names) {
      if (n != null && SOQL_NAME.matcher(n).matches()) {
        out.add(n);
      }
    }
    return out;
  }

  private static final Pattern SOQL_PATH = Pattern.compile(
    '[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*){0,5}'
  );

  private static List<String> plainPaths(List<String> paths) {
    List<String> out = new List<String>();
    for (String n : paths == null ? new List<String>() : paths) {
      if (n != null && SOQL_PATH.matcher(n).matches()) {
        out.add(n);
      }
    }
    return out;
  }

  // Object name => field path => hiddenField's answer ('' when the path is readable).
  private static Map<String, Map<String, String>> hiddenFields = new Map<String, Map<String, String>>();

  /**
   * The first field of `path` (a field of `objectName`, or lookups to one) that the running user
   * can't read by describe, as `Object.Field` (Contract.Name), or null when the user can read the
   * whole path. A path describe can't follow is left to the query. Kept for the transaction.
   */
  public static String hiddenField(String objectName, String path) {
    Map<String, String> paths = hiddenFields.get(objectName);
    if (paths == null) {
      paths = new Map<String, String>();
      hiddenFields.put(objectName, paths);
    }
    String hidden = paths.get(path);
    if (hidden == null) {
      hidden = '';
      ObjectInfo cur = info(objectName);
      List<String> segs = path.split('\\.');
      for (Integer i = 0; cur != null && i < segs.size(); i++) {
        Boolean isLast = i == segs.size() - 1;
        Schema.DescribeFieldResult f = isLast
          ? cur.field(segs[i])
          : cur.parentRel(segs[i]);
        if (f == null) {
          break;
        }
        ObjectInfo next = isLast || f.getReferenceTo().size() != 1
          ? null
          : info(String.valueOf(f.getReferenceTo()[0]));
        if (
          !f.isAccessible() || (next != null && !next.describe.isAccessible())
        ) {
          hidden = cur.name + '.' + f.getName();
          break;
        }
        cur = next;
      }
      paths.put(path, hidden);
    }
    return hidden == '' ? null : hidden;
  }

  /** True when the running user can query `objectName`. */
  private static Boolean readable(String objectName) {
    ObjectInfo oi = info(objectName);
    return oi != null &&
      oi.describe.isAccessible() &&
      oi.describe.isQueryable();
  }

  /** Rows kept per child relationship: Max_Child_Rows__c, default 5,000. */
  public static Integer rowCap() {
    if (childRowCap == null) {
      Decimal configured = ODSettings.get().Max_Child_Rows__c;
      childRowCap = configured == null ||
        configured < 1
        ? CHILD_ROW_CAP
        : configured.intValue();
    }
    return childRowCap;
  }
}
