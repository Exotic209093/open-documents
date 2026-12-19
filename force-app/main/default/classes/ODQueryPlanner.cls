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
    /** The data model's $Data names the template uses (see QueryPlan). Null when none. */
    public List<QueryPlan> queries;
  }

  /**
   * Records a data model finds by criteria (a `query` node), for `{{$Data.<alias>}}`: `fields` of
   * `objectName` (with `polys` and `reroots` as on a ChildPlan), loaded by one query per run.
   * `filter` and `sortBy` are the node's JSON as text, built into SOQL when the step runs (as for
   * a ChildPlan); a `ref` condition binds the distinct values of a field of the generated records,
   * and each record keeps the rows that match its own value. `rowLimit` is the rows each record
   * keeps; a `single` node gives each record one record (or none) instead of a list.
   */
  public class QueryPlan {
    public String alias;
    /** Lowercase `alias`: the key of the value in `$Data`. */
    public String key;
    public String objectName;
    public List<String> fields = new List<String>();
    public List<RerootPlan> reroots = new List<RerootPlan>();
    public List<PolyPlan> polys;
    public Boolean single = false;
    public Boolean required = false;
    public String filter;
    public String sortBy;
    public Integer rowLimit;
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
      if (String.isEmpty(ctx) || isDataContext(ctx)) {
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
      if (badCtx.contains(lk) || isDataContext(ctx)) {
        continue;
      }
      Builder b = byCtx.get(lk);
      List<String> sorted = new List<String>(paths.get(ctx));
      sorted.sort();
      for (String path : sorted) {
        addPath(p, b, ctx, path);
      }
    }
    // $Data names: planned after the root's own paths, adding the root fields their `ref`
    // conditions read.
    p.queries = planQueries(p, root, paths, ctxKeys, scope, model != null);

    p.polys = toPolyPlans(root);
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
    for (QueryPlan q : p.queries == null ? new List<QueryPlan>() : p.queries) {
      String problem = queryProblem(q, p.objectName);
      if (problem != null) {
        warnLoop(p, ODTemplateCompiler.DATA_CONTEXT + q.alias, problem);
      }
    }
    return p;
  }

  /** True for the context key of a $Data name (`$Data.Terms`, `$data.terms.lines__r`). */
  public static Boolean isDataContext(String ctx) {
    return ctx != null &&
      ctx.toLowerCase()
        .startsWith(ODTemplateCompiler.DATA_CONTEXT.toLowerCase());
  }

  /**
   * The query plans of the $Data names the template uses, in name order, or null when it uses
   * none. A name must be a `query` node of the data model (`scope`, the root's nodes); others
   * are loop warnings. Lists inside $Data records are not loaded (a loop warning). Each `ref`
   * condition adds its field to the query and the root path it reads to the root's fields.
   */
  private static List<QueryPlan> planQueries(
    Plan p,
    Builder root,
    Map<String, Set<String>> paths,
    List<String> ctxKeys,
    List<ODDataModel.Node> scope,
    Boolean hasModel
  ) {
    Map<String, Builder> builders = new Map<String, Builder>();
    Map<String, ODDataModel.Node> queryNodes = new Map<String, ODDataModel.Node>();
    Set<String> missing = new Set<String>();
    for (String ctx : ctxKeys) {
      if (!isDataContext(ctx)) {
        continue;
      }
      List<String> segs = ctx.substring(
          ODTemplateCompiler.DATA_CONTEXT.length()
        )
        .split('\\.');
      if (segs.size() > 1) {
        warnLoop(
          p,
          ctx,
          '{{#each ' +
            ctx +
            '}}: lists inside $Data records can\'t be loaded. Its loop will be empty.'
        );
        continue;
      }
      String name = segs[0];
      String k = name.toLowerCase();
      Builder qb = builders.get(k);
      if (qb == null) {
        if (missing.contains(k)) {
          continue;
        }
        ODDataModel.Node qn = queryNode(scope, name);
        ObjectInfo qi = qn == null ? null : info(qn.objectName);
        String problem = qn == null
          ? (hasModel
              ? '$Data.' +
                name +
                ' is not in the data model, so it will be empty.'
              : '$Data.' +
                name +
                ' comes from a data model, and this template has none, so it will be empty.')
          : (qi == null || !qi.describe.isQueryable()
              ? '$Data.' +
                name +
                ': object "' +
                qn.objectName +
                '" is not available, so it will be empty.'
              : null);
        if (problem != null) {
          missing.add(k);
          warnLoop(p, ODTemplateCompiler.DATA_CONTEXT + name, problem);
          continue;
        }
        qb = new Builder(qi, 0);
        builders.put(k, qb);
        queryNodes.put(k, qn);
        for (Object f : qn.fields == null ? new List<Object>() : qn.fields) {
          if (f instanceof String) {
            addQueryPath(p, qb, ctx, (String) f);
          }
        }
        for (Map<String, Object> c : refConditions(qn.filter)) {
          if (c.get('field') instanceof String) {
            addQueryPath(p, qb, ctx, (String) c.get('field'));
          }
          if (c.get('ref') instanceof String) {
            addPath(p, root, '', (String) c.get('ref'));
          }
        }
      }
      List<String> sorted = new List<String>(paths.get(ctx));
      sorted.sort();
      for (String path : sorted) {
        addQueryPath(p, qb, ctx, path);
      }
    }
    if (builders.isEmpty()) {
      return null;
    }
    List<String> keys = new List<String>(builders.keySet());
    keys.sort();
    List<QueryPlan> out = new List<QueryPlan>();
    for (String k : keys) {
      out.add(toQueryPlan(builders.get(k), queryNodes.get(k)));
    }
    return out;
  }

  /** The top-level query node of the data model whose alias is `name`, or null. */
  private static ODDataModel.Node queryNode(
    List<ODDataModel.Node> scope,
    String name
  ) {
    for (
      ODDataModel.Node n : scope == null ? new List<ODDataModel.Node>() : scope
    ) {
      if (
        n != null &&
        n.kind == 'query' &&
        n.alias != null &&
        n.alias.equalsIgnoreCase(name)
      ) {
        return n;
      }
    }
    return null;
  }

  /** A field path of a $Data record: like addPath, but a child list there is a warning. */
  private static void addQueryPath(
    Plan p,
    Builder qb,
    String ctx,
    String path
  ) {
    if (String.isBlank(path)) {
      return;
    }
    List<String> segs = path.split('\\.');
    if (
      segs.size() == 1 &&
      qb.info.field(segs[0]) == null &&
      qb.info.parentRel(segs[0]) == null &&
      qb.info.childRel(segs[0]) != null
    ) {
      warn(
        p,
        ctx,
        path,
        '"' +
          segs[0] +
          '": lists inside $Data records can\'t be loaded. It will be empty.'
      );
      return;
    }
    addPath(p, qb, ctx, path);
  }

  private static QueryPlan toQueryPlan(Builder b, ODDataModel.Node n) {
    QueryPlan q = new QueryPlan();
    q.alias = n.alias;
    q.key = n.alias.toLowerCase();
    q.objectName = b.info.name;
    q.single = n.single == true;
    q.required = n.required == true;
    q.filter = n.filter == null ? null : JSON.serialize(n.filter);
    q.sortBy = n.sortBy == null ? null : JSON.serialize(n.sortBy);
    q.rowLimit = n.rowLimit instanceof Integer ? (Integer) n.rowLimit : null;
    q.polys = toPolyPlans(b);
    q.fields = b.fields;
    q.reroots = toRerootPlans(b);
    return q;
  }

  /**
   * The `ref` conditions of a filter that can run: those directly in its top-level `all` group.
   * A `ref` anywhere else makes the filter fail (see queryProblem).
   */
  private static List<Map<String, Object>> refConditions(
    Map<String, Object> filter
  ) {
    List<Map<String, Object>> out = new List<Map<String, Object>>();
    Object entries = filter == null ? null : filter.get('all');
    if (!(entries instanceof List<Object>)) {
      return out;
    }
    for (Object e : (List<Object>) entries) {
      if (
        e instanceof Map<String, Object> &&
        ((Map<String, Object>) e).containsKey('ref')
      ) {
        out.add((Map<String, Object>) e);
      }
    }
    return out;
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
    return problem(spec(c));
  }

  /**
   * Why $Data name `q`'s filter or sort can't run, or null when it can (or has none). Each `ref`
   * must be a field path from a record of `rootObject`.
   */
  public static String queryProblem(QueryPlan q, String rootObject) {
    Map<String, List<Object>> refValues = new Map<String, List<Object>>();
    for (String ref : refKeys(q, rootObject).keySet()) {
      refValues.put(ref, new List<Object>());
    }
    return problem(spec(q, refValues));
  }

  private static String problem(Spec s) {
    try {
      buildFilter(s, new Map<String, Object>());
      buildOrder(s);
      return null;
    } catch (ModelQueryException e) {
      return e.getMessage();
    }
  }

  /**
   * What a filter and sort are built for: a list (ChildPlan) or a $Data name (QueryPlan). Only a
   * $Data name has `refValues` (each `ref`, in lower case, with the distinct values the records
   * have there), so only its filter may use `ref`; building it fills `refs`.
   */
  private class Spec {
    String objectName;
    String filter;
    String sortBy;
    String label;
    Map<String, List<Object>> refValues;
    List<RefMatch> refs = new List<RefMatch>();
  }

  private static Spec spec(ChildPlan c) {
    Spec s = new Spec();
    s.objectName = c.objectName;
    s.filter = c.filter;
    s.sortBy = c.sortBy;
    s.label = String.isNotBlank(c.alias) ? c.alias : c.relationshipName;
    return s;
  }

  private static Spec spec(QueryPlan q, Map<String, List<Object>> refValues) {
    Spec s = new Spec();
    s.objectName = q.objectName;
    s.filter = q.filter;
    s.sortBy = q.sortBy;
    s.label = '$Data.' + q.alias;
    s.refValues = refValues == null
      ? new Map<String, List<Object>>()
      : refValues;
    return s;
  }

  /**
   * A `ref` condition of a $Data filter: a row belongs to a record when the row's value at `field`
   * (lowercase keys of the row's map) equals the record's value at `ref` (the condition's `ref`
   * in lower case; ODQueryPlanner.refKeys gives its keys in the record's map).
   */
  public class RefMatch {
    public List<String> field;
    public String ref;
  }

  /** A $Data name's query: the SOQL (binds :lim and the filter's values) and its `ref` conditions. */
  public class QueryBuild {
    public String soql;
    public List<RefMatch> refs = new List<RefMatch>();
  }

  /**
   * The query for $Data name `q`: its fields from every matching record, filtered and sorted as
   * its data model node says, `LIMIT :lim`. A `ref` condition becomes `<field> IN :<values>`, the
   * distinct values the records have at that `ref` (`refValues`). A filter that can't be built
   * matches no row (`Id = null`) and a sort that can't be built is left out, each with a problem
   * for takeProblems().
   */
  public static QueryBuild querySoql(
    QueryPlan q,
    Map<String, Object> binds,
    Map<String, List<Object>> refValues
  ) {
    Spec s = spec(q, refValues);
    String filter;
    try {
      filter = buildFilter(s, binds);
    } catch (ModelQueryException e) {
      problems.add(e.getMessage());
      filter = 'Id = null';
      s.refs.clear();
    }
    QueryBuild b = new QueryBuild();
    b.refs = s.refs;
    b.soql =
      'SELECT ' +
      selectList(q.fields, q.polys, null, null) +
      ' FROM ' +
      q.objectName +
      (filter == null ? '' : ' WHERE ' + filter) +
      orderSoql(s) +
      ' LIMIT :lim';
    return b;
  }

  /**
   * Each `ref` of $Data name `q`'s filter (in lower case) that is a field path from a record of
   * `rootObject`, with its keys in the record's map: lowercase relationship names, then the field.
   * Lookups must lead to one object; a ref that isn't such a path is left out (its filter then
   * can't run).
   */
  public static Map<String, List<String>> refKeys(
    QueryPlan q,
    String rootObject
  ) {
    Map<String, List<String>> out = new Map<String, List<String>>();
    Object parsed;
    try {
      parsed = q.filter == null ? null : JSON.deserializeUntyped(q.filter);
    } catch (Exception e) {
      return out;
    }
    if (!(parsed instanceof Map<String, Object>)) {
      return out;
    }
    for (Map<String, Object> c : refConditions((Map<String, Object>) parsed)) {
      Object ref = c.get('ref');
      if (
        !(ref instanceof String) ||
        !SOQL_PATH_ANY.matcher((String) ref).matches()
      ) {
        continue;
      }
      List<String> keys = mapKeys(rootObject, (String) ref);
      if (keys != null) {
        out.put(((String) ref).toLowerCase(), keys);
      }
    }
    return out;
  }

  /** Lookup paths of up to MAX_PARENT_HOPS relationship names, then a field. */
  private static final Pattern SOQL_PATH_ANY = Pattern.compile(
    '[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*){0,50}'
  );

  /** The keys of field path `path` in a resolved map of `objectName`, or null. */
  private static List<String> mapKeys(String objectName, String path) {
    List<String> segs = path.split('\\.');
    List<String> keys = new List<String>();
    ObjectInfo cur = info(objectName);
    for (Integer i = 0; cur != null && i < segs.size() - 1; i++) {
      Schema.DescribeFieldResult rel = cur.parentRel(segs[i]);
      if (
        rel == null ||
        rel.getReferenceTo().size() != 1 ||
        rel.isNamePointing()
      ) {
        return null;
      }
      keys.add(rel.getRelationshipName().toLowerCase());
      cur = info(String.valueOf(rel.getReferenceTo()[0]));
    }
    Schema.DescribeFieldResult f = cur == null
      ? null
      : cur.field(segs[segs.size() - 1]);
    if (f == null) {
      return null;
    }
    keys.add(f.getName().toLowerCase());
    return keys;
  }

  /**
   * The SOQL condition for list `c`'s data model filter, or null when it has none. Field names
   * come from describe and every value is bound in `binds`. When the filter can't be built, the
   * condition matches no row (`Id = null`) and the problem is kept for takeProblems().
   */
  private static String filterSoql(ChildPlan c, Map<String, Object> binds) {
    try {
      return buildFilter(spec(c), binds);
    } catch (ModelQueryException e) {
      problems.add(e.getMessage());
      return 'Id = null';
    }
  }

  /** ' ORDER BY …' for list `c`'s data model sort, or ''. A sort that can't be built is left out. */
  private static String orderSoql(ChildPlan c) {
    return orderSoql(spec(c));
  }

  private static String orderSoql(Spec s) {
    try {
      return buildOrder(s);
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

  private static String buildFilter(Spec s, Map<String, Object> binds) {
    if (s.filter == null) {
      return null;
    }
    Integer[] count = new List<Integer>{ 0 };
    try {
      Object g = untyped(s.filter);
      if (!(g instanceof Map<String, Object>)) {
        throw new ModelQueryException(
          'a filter is { "all": [...] } or { "any": [...] }'
        );
      }
      return group((Map<String, Object>) g, s, binds, 0, count);
    } catch (ModelQueryException e) {
      throw new ModelQueryException(
        'The filter on ' +
          s.label +
          ' can\'t run (' +
          e.getMessage() +
          '), so ' +
          (s.refValues == null ? 'the list is' : 'it is') +
          ' empty.'
      );
    }
  }

  private static String group(
    Map<String, Object> g,
    Spec s,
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
          ? group(m, s, binds, depth + 1, count)
          : condition(m, s, binds, count, depth == 0 && all)
      );
    }
    if (parts.isEmpty()) {
      throw new ModelQueryException('a group has no conditions');
    }
    return '(' + String.join(parts, all ? ' AND ' : ' OR ') + ')';
  }

  /**
   * One condition as SOQL with its value bound. `topAll` is true directly in the filter's
   * top-level `all` group, the only place a `ref` may be (so each record's rows are the query's
   * rows that match its own value).
   */
  private static String condition(
    Map<String, Object> m,
    Spec s,
    Map<String, Object> binds,
    Integer[] count,
    Boolean topAll
  ) {
    count[0]++;
    if (count[0] > MAX_CONDITIONS) {
      throw new ModelQueryException(
        'more than ' + MAX_CONDITIONS + ' conditions'
      );
    }
    Boolean isRef = m.containsKey('ref');
    if (isRef && s.refValues == null) {
      throw new ModelQueryException('ref is for records found by criteria');
    }
    Schema.DescribeFieldResult[] f = new List<Schema.DescribeFieldResult>{
      null
    };
    String field = fieldPath(s.objectName, m.get('field'), f, false);
    String op = m.get('op') instanceof String ? (String) m.get('op') : '';
    if (isRef) {
      return refCondition(m, s, binds, field, f[0], op, topAll);
    }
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
    return field + ' ' + soqlOp + ' :' + bind(binds, bound);
  }

  /** Puts `value` in `binds` under a new name and returns the name. */
  private static String bind(Map<String, Object> binds, Object value) {
    String name = 'md' + binds.size();
    while (binds.containsKey(name)) {
      name += '_';
    }
    binds.put(name, value);
    return name;
  }

  /**
   * A `ref` condition of a $Data filter: `eq`, directly in the top-level `all` group. In SOQL it is
   * `<field> IN :<the records' distinct values at ref>`; each record then keeps the rows whose
   * value equals its own (RefMatch).
   */
  private static String refCondition(
    Map<String, Object> m,
    Spec s,
    Map<String, Object> binds,
    String field,
    Schema.DescribeFieldResult f,
    String op,
    Boolean topAll
  ) {
    if (!topAll) {
      throw new ModelQueryException(
        'a ref condition must be directly in the top-level all group'
      );
    }
    if (op != 'eq') {
      throw new ModelQueryException('a ref condition uses eq');
    }
    if (f.getType() == Schema.DisplayType.BOOLEAN) {
      throw new ModelQueryException('ref can\'t match a checkbox');
    }
    String ref = m.get('ref') instanceof String
      ? ((String) m.get('ref')).toLowerCase()
      : null;
    List<Object> values = ref == null ? null : s.refValues.get(ref);
    if (values == null) {
      throw new ModelQueryException(
        String.valueOf(m.get('ref')) + ' is not a field of the record'
      );
    }
    RefMatch rm = new RefMatch();
    rm.field = field.toLowerCase().split('\\.');
    rm.ref = ref;
    s.refs.add(rm);
    return field + ' IN :' + bind(binds, refList(values, f.getType()));
  }

  /**
   * The records' values for a `ref` condition as a typed list for IN. A value that doesn't suit
   * the field can't match a row, so it is left out.
   */
  private static Object refList(List<Object> values, Schema.DisplayType t) {
    List<Date> dates = new List<Date>();
    List<Datetime> times = new List<Datetime>();
    List<Decimal> numbers = new List<Decimal>();
    List<String> texts = new List<String>();
    for (Object v : values) {
      if (v == null) {
        continue;
      }
      switch on t {
        when DATE {
          if (v instanceof Date) {
            dates.add((Date) v);
          }
        }
        when DATETIME {
          if (v instanceof Datetime) {
            times.add((Datetime) v);
          }
        }
        when CURRENCY, DOUBLE, PERCENT, INTEGER, LONG {
          try {
            numbers.add(Decimal.valueOf(String.valueOf(v)));
          } catch (Exception e) {
            continue;
          }
        }
        when else {
          texts.add(String.valueOf(v));
        }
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

  private static String buildOrder(Spec s) {
    if (s.sortBy == null) {
      return '';
    }
    try {
      Object parsed = untyped(s.sortBy);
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
            s.objectName,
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
          s.label +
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
