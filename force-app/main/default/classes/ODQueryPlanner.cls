/**
 * Turns the field paths a template uses into a describe-validated query plan: a node tree (root
 * fields and parent paths, child relationships and their fields, up to MAX_LOOP_DEPTH levels of
 * loops) and the query steps compiled from it (ODQueryGraph): root fields and parent paths in one
 * query with one subquery per first-level child relationship, then keyed queries (keyed by parent
 * Ids) for the deeper levels, two levels per query. Invalid paths become warnings. The plan is
 * plain data so it can be stored as JSON on Document_Template_Version__c.Query_Tree__c. Describes
 * are cached per transaction.
 */
public with sharing class ODQueryPlanner {
  /** Default maximum rows kept per child relationship (Document_Settings__mdt.Max_Child_Rows__c). */
  public static final Integer CHILD_ROW_CAP = 5000;
  @TestVisible
  private static Integer childRowCap;
  private static final Integer MAX_PARENT_HOPS = 5;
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
    ObjectInfo rootInfo = info(rootObject);
    if (rootInfo == null) {
      throw new ODException(
        'Object "' + rootObject + '" does not exist in this org.'
      );
    }
    Plan p = new Plan();
    p.objectName = rootInfo.name;
    Builder root = new Builder(rootInfo, 0);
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
      Builder b = walkContext(p, root, ctx);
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

    p.fields = root.fields;
    for (Builder c : root.childOrder) {
      p.children.add(toChildPlan(c));
    }
    p.v = ODQueryGraph.PLAN_FORMAT;
    p.steps = ODQueryGraph.compile(p);
    return p;
  }

  /** Start of the warning for a loop nested more than MAX_LOOP_DEPTH levels. */
  public static final String LOOP_DEPTH_WARNING = 'Loops can be nested at most ten levels deep.';

  /**
   * The builder for a loop context: each segment is a child relationship (one loop level) or a
   * lookup on the record before it, and the context ends with a child relationship. Lookups
   * before a child relationship make it a list on the looked-up record (`via`). Warns and returns
   * null when the context can't be loaded; then no builder is created for any part of it.
   */
  private static Builder walkContext(Plan p, Builder root, String ctx) {
    String problem = contextProblem(root, ctx);
    if (problem != null) {
      warnLoop(p, ctx, problem);
      return null;
    }
    Builder b = root;
    ObjectInfo cur = root.info;
    List<String> lookups = new List<String>();
    for (String seg : ctx.split('\\.')) {
      Builder next = child(b, lookups, cur, seg);
      if (next != null) {
        b = next;
        cur = next.info;
        lookups = new List<String>();
        continue;
      }
      Schema.DescribeFieldResult rel = cur.parentRel(seg);
      lookups.add(rel.getRelationshipName());
      cur = info(String.valueOf(rel.getReferenceTo()[0]));
    }
    return b;
  }

  /** Why a loop context can't be loaded, or null when it can (see walkContext). */
  private static String contextProblem(Builder root, String ctx) {
    Integer level = root.level;
    ObjectInfo cur = root.info;
    Integer lookups = 0;
    String lastLookup;
    String lookupFrom;
    for (String seg : ctx.split('\\.')) {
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
          '}} goes through more than five lookups. Its loop will be empty.';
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

  private static ChildPlan toChildPlan(Builder b) {
    ChildPlan cp = new ChildPlan();
    cp.relationshipName = b.relationshipName;
    cp.via = b.via;
    cp.key = ((b.via == null ? '' : b.via + '.') + b.relationshipName)
      .toLowerCase();
    cp.objectName = b.info.name;
    cp.parentField = b.parentField;
    cp.fields = b.fields;
    for (Builder c : b.childOrder) {
      cp.children.add(toChildPlan(c));
    }
    return cp;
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
    ObjectInfo cur,
    String relName
  ) {
    ObjectInfo ci = childObject(cur, relName);
    if (ci == null) {
      return null;
    }
    Schema.ChildRelationship cr = cur.childRel(relName);
    String via = lookups.isEmpty() ? null : String.join(lookups, '.');
    String k = ((via == null ? '' : via + '.') + cr.getRelationshipName())
      .toLowerCase();
    if (parent.children.containsKey(k)) {
      return parent.children.get(k);
    }
    Builder b = new Builder(ci, parent.level + 1);
    b.relationshipName = cr.getRelationshipName();
    b.parentField = String.valueOf(cr.getField());
    b.via = via;
    if (b.level >= 2 || via != null) {
      // Keyed steps attach rows to their parents by this field.
      b.add(b.parentField);
    }
    if (via != null) {
      parent.add(via + '.Id');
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
    if (
      segs.size() == 1 &&
      b.info.field(segs[0]) == null &&
      b.info.parentRel(segs[0]) == null
    ) {
      if (b.info.childRel(segs[0]) != null) {
        if (
          b.level >= MAX_LOOP_DEPTH ||
          child(b, new List<String>(), b.info, segs[0]) == null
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
    String soql = resolveField(p, b.info, segs, ctx, path);
    if (soql != null) {
      b.add(soql);
    }
  }

  private static String resolveField(
    Plan p,
    ObjectInfo start,
    List<String> segs,
    String ctx,
    String path
  ) {
    List<String> out = new List<String>();
    ObjectInfo cur = start;
    Boolean polymorphic = false;
    Integer n = segs.size();
    for (Integer i = 0; i < n; i++) {
      String s = segs[i];
      Boolean isLast = i == n - 1;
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
            '}} goes through more than five lookups. It will be blank.'
        );
        return null;
      }
      List<Schema.SObjectType> refs = rel.getReferenceTo();
      if (refs.size() != 1 || rel.isNamePointing()) {
        polymorphic = true;
        continue;
      }
      cur = info(String.valueOf(refs[0]));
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
    return 'SELECT ' +
      selectList(p.fields, subqueries) +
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
    return 'SELECT ' +
      selectList(fields, subqueries) +
      ' FROM ' +
      c.objectName +
      ' WHERE ' +
      c.parentField +
      ' IN :parentIds LIMIT :lim';
  }

  private static String selectList(
    List<String> fields,
    List<ChildPlan> subqueries
  ) {
    List<String> items = new List<String>(fields);
    if (subqueries != null) {
      for (ChildPlan c : subqueries) {
        items.add(
          '(SELECT ' +
            String.join(c.fields, ', ') +
            ' FROM ' +
            c.relationshipName +
            ' LIMIT ' +
            (rowCap() + 1) +
            ')'
        );
      }
    }
    return String.join(items, ', ');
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
