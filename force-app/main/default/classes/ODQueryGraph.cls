/**
 * Compiles a query plan's node tree into ordered query steps (Plan v2), one level of the data
 * tree at a time. Each step is one SOQL statement that runs once for every record in the run:
 * the root step (root fields, parent paths and one subquery per first-level child list), then
 * keyed steps, each keyed by the Ids loaded for its parent node (or for the record a lookup on it
 * leads to, for a list on a looked-up record). A keyed step carries the next level of child lists
 * as subqueries, so two levels cost one query. Re-root steps continue lookup paths longer than
 * SOQL's five hops from the hop-5 records' Ids, one query per five hops. Steps name nodes only; the
 * SOQL is built from the node tree when a step runs, so a stored plan's steps can't change what
 * is queried (docs/contracts.md, Data resolution).
 */
public with sharing class ODQueryGraph {
  /** Current plan format (ODQueryPlanner.Plan.v). A stored plan without `v` is format 1. */
  public static final Integer PLAN_FORMAT = 2;
  public static final String KIND_ROOT = 'root';
  public static final String KIND_KEYED = 'keyed';
  public static final String KIND_REROOT = 'reroot';
  /** Data model rollups computed by one aggregate query, after the steps that load the rows. */
  public static final String KIND_AGGREGATE = 'aggregate';
  /** Owners (group keys) in one aggregate query, at most: SOQL returns 2,000 groups at once. */
  public static final Integer MAX_GROUPS = 2000;
  /**
   * Re-roots chained from one node, at most: MAX_PARENT_HOPS ÷ SOQL_HOPS. A path of
   * MAX_PARENT_HOPS lookups needs one fewer on the root or a keyed node (re-roots at 5, 10, … 45
   * lookups) and all of them on a node fetched as a subquery, where the first starts one lookup
   * earlier (4, 9, … 49). See rerootInRange.
   */
  public static final Integer MAX_REROOT_DEPTH =
    ODQueryPlanner.MAX_PARENT_HOPS / ODQueryPlanner.SOQL_HOPS;

  /**
   * True when a re-root whose records are `via` (a dotted lookup path from its node) away may be
   * queried: fewer than MAX_PARENT_HOPS lookups. The planner never plans one further away, so a
   * stored plan can't start a query past the lookups the planner allows.
   */
  public static Boolean rerootInRange(String via) {
    return String.isNotBlank(via) &&
      via.countMatches('.') + 1 < ODQueryPlanner.MAX_PARENT_HOPS;
  }
  /**
   * Deepest data level the resolver loads: ODQueryPlanner.MAX_LOOP_DEPTH. A stored plan with
   * deeper nodes (for example an edited Query_Tree__c) is not queried below this level.
   */
  public static final Integer MAX_LEVELS = ODQueryPlanner.MAX_LOOP_DEPTH;
  /** Child lists fetched as subqueries in one query, at most (SOQL allows 20). */
  public static final Integer MAX_SUBQUERIES = 20;
  /** MAX_SUBQUERIES; tests lower it to reach the keyed steps past the limit with few lists. */
  @TestVisible
  private static Integer subqueryLimit = MAX_SUBQUERIES;

  /** Child lists fetched as subqueries in one query (MAX_SUBQUERIES outside tests). */
  public static Integer subqueryLimit() {
    return subqueryLimit;
  }

  /** One query step. */
  public class Step {
    /** Position in the plan, from 0. */
    public Integer id;
    /** Level of the data tree the step loads: 0 for the root, 2 for a list inside a list. */
    public Integer level;
    /** KIND_ROOT, KIND_KEYED or KIND_REROOT. */
    public String kind;
    /**
     * Node path: '' for the root, otherwise lowercase relationship keys joined by '.'. For a
     * re-root step, the node whose lookup path it continues.
     */
    public String node;
    /** Keyed and re-root steps: the node whose loaded maps give the bind keys. */
    public String keyNode;
    /**
     * Keyed steps for a list on a looked-up record: the lowercase lookup path from each map of
     * `keyNode` to the record that owns the list (account), whose Ids are the bind keys. Null
     * when the list hangs off `keyNode` itself. Re-root steps: the lowercase lookup path (5, 10,
     * … hops) to the records queried again, whose Ids are the bind keys.
     */
    public String via;
    /**
     * The child nodes of `node` fetched as subqueries of this step, in plan order: the first
     * level for the root step, the level below `node` for a keyed step.
     */
    public List<String> subqueries = new List<String>();
    /**
     * Aggregate steps: the keys of the rollups of `node` it computes (sharing `via`, object, group
     * field and filters, and whether they only count). Null for other steps.
     */
    public List<String> rollups;
  }

  /** A node loaded by a step, waiting for the steps of its children. */
  private class Loaded {
    String path;
    List<ODQueryPlanner.ChildPlan> children;
    List<ODQueryPlanner.RerootPlan> reroots;
    List<ODQueryPlanner.PolyPlan> polys;
    Integer level;
    // Child node paths already fetched as subqueries by the step that loaded this node.
    Set<String> fetched;

    Loaded(
      String path,
      List<ODQueryPlanner.ChildPlan> children,
      List<ODQueryPlanner.RerootPlan> reroots,
      List<ODQueryPlanner.PolyPlan> polys,
      Integer level,
      List<String> fetched
    ) {
      this.path = path;
      this.children = children(children);
      this.reroots = reroots;
      this.polys = polys;
      this.level = level;
      this.fetched = new Set<String>(fetched);
    }
  }

  /**
   * The plan's steps, down to MAX_LEVELS. Works on any plan the planner wrote, with or without
   * `v`.
   */
  public static List<Step> compile(ODQueryPlanner.Plan plan) {
    return compile(plan, MAX_LEVELS);
  }

  /**
   * As compile(plan), stopping after data level maxLevel (at least 1). The root step fetches the
   * first level as subqueries. Every node fetched as a subquery gets one keyed step per child
   * list; every node fetched by a keyed step has its own child lists fetched as subqueries of
   * that step. So a chain of n levels costs 1 + ⌊n ÷ 2⌋ steps. Steps follow the order nodes are
   * loaded in (breadth first, then tree order), so a step's key node is always loaded by an
   * earlier step. Child lists beyond MAX_SUBQUERIES of one node get keyed steps of their own. A
   * node's re-root steps (each five lookups past the last) come right after the step that loads
   * it and before its children's steps, which may be keyed by a looked-up record past hop five.
   */
  public static List<Step> compile(ODQueryPlanner.Plan plan, Integer maxLevel) {
    List<Step> steps = new List<Step>();
    Step root = new Step();
    root.id = 0;
    root.level = 0;
    root.kind = KIND_ROOT;
    root.node = '';
    root.subqueries = subqueryPaths('', plan.children, 1, maxLevel);
    steps.add(root);
    List<Loaded> queue = new List<Loaded>{
      new Loaded(
        '',
        plan.children,
        plan.reroots,
        plan.polys,
        0,
        root.subqueries
      )
    };
    for (Integer qi = 0; qi < queue.size(); qi++) {
      Loaded parent = queue[qi];
      addReroots(
        steps,
        parent.path,
        parent.level,
        parent.reroots,
        parent.polys,
        '',
        0
      );
      Integer level = parent.level + 1;
      if (level > maxLevel) {
        continue;
      }
      for (ODQueryPlanner.ChildPlan c : parent.children) {
        String path = join(parent.path, c.key);
        if (parent.fetched.contains(path)) {
          // Fetched as a subquery: its own children need keyed steps.
          queue.add(
            new Loaded(
              path,
              c.children,
              c.reroots,
              c.polys,
              level,
              new List<String>()
            )
          );
          continue;
        }
        Step s = new Step();
        s.id = steps.size();
        s.level = level;
        s.kind = KIND_KEYED;
        s.node = path;
        s.keyNode = parent.path;
        s.via = String.isBlank(c.via) ? null : c.via.toLowerCase();
        s.subqueries = subqueryPaths(path, c.children, level + 1, maxLevel);
        steps.add(s);
        queue.add(
          new Loaded(path, c.children, c.reroots, c.polys, level, s.subqueries)
        );
      }
    }
    addAggregates(steps, '', 0, plan.rollups);
    addNodeAggregates(steps, '', 1, plan.children, maxLevel);
    return steps;
  }

  private static void addNodeAggregates(
    List<Step> steps,
    String prefix,
    Integer level,
    List<ODQueryPlanner.ChildPlan> level0,
    Integer maxLevel
  ) {
    if (level > maxLevel) {
      return;
    }
    for (ODQueryPlanner.ChildPlan c : children(level0)) {
      String path = join(prefix, c.key);
      addAggregates(steps, path, level, c.rollups);
      addNodeAggregates(steps, path, level + 1, c.children, maxLevel);
    }
  }

  /**
   * One aggregate step per group of `node`'s rollups that aren't computed from a loaded list:
   * rollups with the same lookups, object, group field and filters share a step, except that
   * counts (1 query row per group) never share with the others (every row they aggregate counts).
   */
  private static void addAggregates(
    List<Step> steps,
    String node,
    Integer level,
    List<ODQueryPlanner.RollupPlan> rollups
  ) {
    if (rollups == null) {
      return;
    }
    Map<String, Step> bySignature = new Map<String, Step>();
    for (ODQueryPlanner.RollupPlan r : rollups) {
      if (r == null || r.listKey != null || !isName(r.alias)) {
        continue;
      }
      String signature = rollupSignature(r);
      Step s = bySignature.get(signature);
      if (s == null) {
        s = new Step();
        s.id = steps.size();
        s.level = level;
        s.kind = KIND_AGGREGATE;
        s.node = node;
        s.keyNode = node;
        s.via = String.isBlank(r.via) ? null : r.via.toLowerCase();
        s.rollups = new List<String>();
        steps.add(s);
        bySignature.put(signature, s);
      }
      s.rollups.add(r.alias.toLowerCase());
    }
  }

  /** What rollups must share to be computed by one aggregate query. */
  public static String rollupSignature(ODQueryPlanner.RollupPlan r) {
    return (r.via == null ? '' : r.via.toLowerCase()) +
      '|' +
      r.objectName +
      '|' +
      r.groupField +
      '|' +
      JSON.serialize(r.filters) +
      '|' +
      (r.fn == 'count');
  }

  /**
   * Re-root steps for `node`, each before the re-roots that continue from it, then those of the
   * WHEN branches of its polymorphic lookups (`polys`), whose paths start `<poly key>:<type>`. A
   * re-root past MAX_REROOT_DEPTH or out of range (rerootInRange) gets no step, nor do those
   * below it.
   */
  private static void addReroots(
    List<Step> steps,
    String node,
    Integer level,
    List<ODQueryPlanner.RerootPlan> reroots,
    List<ODQueryPlanner.PolyPlan> polys,
    String prefix,
    Integer depth
  ) {
    if (depth >= MAX_REROOT_DEPTH) {
      return;
    }
    for (
      ODQueryPlanner.RerootPlan r : reroots == null
        ? new List<ODQueryPlanner.RerootPlan>()
        : reroots
    ) {
      String via = r == null || r.key == null ? null : join(prefix, r.key);
      if (!rerootInRange(via)) {
        continue;
      }
      Step s = new Step();
      s.id = steps.size();
      s.level = level;
      s.kind = KIND_REROOT;
      s.node = node;
      s.keyNode = node;
      s.via = via;
      steps.add(s);
      addReroots(steps, node, level, r.reroots, r.polys, s.via, depth + 1);
    }
    for (Branch b : branches(polys)) {
      addReroots(
        steps,
        node,
        level,
        b.reroots,
        null,
        join(prefix, b.segment),
        depth
      );
    }
  }

  /** A WHEN branch with re-roots: its path segment (`<poly key>:<lowercase type>`). */
  private class Branch {
    String segment;
    List<ODQueryPlanner.RerootPlan> reroots;
  }

  /**
   * The WHEN branches of `polys` that have re-roots, in plan order. Branches with a malformed
   * name are left out.
   */
  private static List<Branch> branches(List<ODQueryPlanner.PolyPlan> polys) {
    List<Branch> out = new List<Branch>();
    if (polys == null) {
      return out;
    }
    for (ODQueryPlanner.PolyPlan pp : polys) {
      if (pp == null || pp.types == null || !isName(pp.key)) {
        continue;
      }
      for (ODQueryPlanner.TypePlan t : pp.types) {
        if (
          t != null &&
          t.reroots != null &&
          !t.reroots.isEmpty() &&
          isName(t.objectName)
        ) {
          Branch b = new Branch();
          b.segment = pp.key + ':' + t.objectName.toLowerCase();
          b.reroots = t.reroots;
          out.add(b);
        }
      }
    }
    return out;
  }

  private static final Pattern NAME = Pattern.compile('[A-Za-z][A-Za-z0-9_]*');

  private static Boolean isName(String s) {
    return s != null && NAME.matcher(s).matches();
  }

  /**
   * Every re-root of the plan that compile gives a step, by rerootKey(node, via) of that step:
   * at most MAX_REROOT_DEPTH deep and in range (rerootInRange).
   */
  public static Map<String, ODQueryPlanner.RerootPlan> reroots(
    ODQueryPlanner.Plan plan
  ) {
    Map<String, ODQueryPlanner.RerootPlan> out = new Map<String, ODQueryPlanner.RerootPlan>();
    addRerootNodes(out, '', '', plan.reroots, plan.polys, 0);
    Map<String, ODQueryPlanner.ChildPlan> all = nodes(plan);
    for (String path : all.keySet()) {
      ODQueryPlanner.ChildPlan c = all.get(path);
      addRerootNodes(out, path, '', c.reroots, c.polys, 0);
    }
    return out;
  }

  /** The key of a re-root step in reroots(plan). */
  public static String rerootKey(String node, String via) {
    return node + '|' + via;
  }

  private static void addRerootNodes(
    Map<String, ODQueryPlanner.RerootPlan> out,
    String node,
    String prefix,
    List<ODQueryPlanner.RerootPlan> reroots,
    List<ODQueryPlanner.PolyPlan> polys,
    Integer depth
  ) {
    if (depth >= MAX_REROOT_DEPTH) {
      return;
    }
    for (
      ODQueryPlanner.RerootPlan r : reroots == null
        ? new List<ODQueryPlanner.RerootPlan>()
        : reroots
    ) {
      String via = r == null || r.key == null ? null : join(prefix, r.key);
      if (!rerootInRange(via)) {
        continue;
      }
      out.put(rerootKey(node, via), r);
      addRerootNodes(out, node, via, r.reroots, r.polys, depth + 1);
    }
    for (Branch b : branches(polys)) {
      addRerootNodes(
        out,
        node,
        join(prefix, b.segment),
        b.reroots,
        null,
        depth
      );
    }
  }

  /**
   * Paths of the first MAX_SUBQUERIES child nodes that hang off the node itself (a list on a
   * looked-up record is never a subquery), or none when `childLevel` is past maxLevel.
   */
  private static List<String> subqueryPaths(
    String prefix,
    List<ODQueryPlanner.ChildPlan> level,
    Integer childLevel,
    Integer maxLevel
  ) {
    List<String> out = new List<String>();
    if (childLevel > maxLevel) {
      return out;
    }
    // SOQL follows a child relationship once per query, so a second list on the same one (two
    // data model aliases) gets a keyed step.
    Set<String> rels = new Set<String>();
    for (ODQueryPlanner.ChildPlan c : children(level)) {
      if (out.size() >= subqueryLimit) {
        break;
      }
      String rel = c.relationshipName == null
        ? c.key
        : c.relationshipName.toLowerCase();
      if (String.isBlank(c.via) && !rels.contains(rel)) {
        rels.add(rel);
        out.add(join(prefix, c.key));
      }
    }
    return out;
  }

  /**
   * The key of a node's list on the map that owns it: the lowercase relationship name (the
   * node's key without its lookups).
   */
  public static String listKey(ODQueryPlanner.ChildPlan c) {
    if (String.isNotBlank(c.alias)) {
      return c.alias.toLowerCase();
    }
    return c.relationshipName == null
      ? c.key
      : c.relationshipName.toLowerCase();
  }

  /**
   * Every child node of the plan by its node path (see Step.node), which is the lowercase
   * context key of its loop.
   */
  public static Map<String, ODQueryPlanner.ChildPlan> nodes(
    ODQueryPlanner.Plan plan
  ) {
    Map<String, ODQueryPlanner.ChildPlan> out = new Map<String, ODQueryPlanner.ChildPlan>();
    addNodes(out, '', plan.children);
    return out;
  }

  private static void addNodes(
    Map<String, ODQueryPlanner.ChildPlan> out,
    String prefix,
    List<ODQueryPlanner.ChildPlan> level
  ) {
    for (ODQueryPlanner.ChildPlan c : children(level)) {
      String path = join(prefix, c.key);
      out.put(path, c);
      addNodes(out, path, c.children);
    }
  }

  private static String join(String prefix, String key) {
    return String.isEmpty(prefix) ? key : prefix + '.' + key;
  }

  private static List<ODQueryPlanner.ChildPlan> children(
    List<ODQueryPlanner.ChildPlan> level
  ) {
    return level == null ? new List<ODQueryPlanner.ChildPlan>() : level;
  }
}
