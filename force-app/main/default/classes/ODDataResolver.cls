/**
 * Runs a query plan in user mode and converts the results to Map<String, Object> trees
 * (lowercase field and relationship names as keys, child relationships as List<Object>,
 * '@type' = SObject API name). The plan runs as steps (ODQueryGraph), level by level: each step
 * is one query for every record, keyed by the Ids loaded at the level above, with the level below
 * as subqueries. If user mode fails on field access, the query is retried and the results are
 * passed through Security.stripInaccessible, with a warning per removed field. An ODBudget.Guard
 * checks the queries, rows and heap left before each query, while rows are attached and after each
 * step, and throws ODBudget.OverBudgetException rather than let a governor limit fail the
 * transaction.
 */
public with sharing class ODDataResolver {
  private static Map<Schema.SObjectType, String> typeNames = new Map<Schema.SObjectType, String>();

  /** Resolved data for a set of records. */
  public class Result {
    public Map<Id, Map<String, Object>> records = new Map<Id, Map<String, Object>>();
    public List<String> warnings = new List<String>();
    public Integer queryMs = 0;
  }

  /** State of one resolve: the maps loaded so far, indexed by node path and Id. */
  private class Run {
    Result res = new Result();
    Set<String> warned = new Set<String>();
    Integer cap = ODQueryPlanner.rowCap();
    ODBudget.Guard guard = new ODBudget.Guard();
    // Subquery rows attached so far; the guard checks every ODBudget.CHECK_EVERY of them.
    Integer attached = 0;
    Map<String, ODQueryPlanner.ChildPlan> nodes;
    Map<String, ODQueryPlanner.RerootPlan> reroots;
    // Node path => Id => every map loaded for that record under the node. Only nodes that key a
    // later step are indexed.
    Map<String, Map<Id, List<Map<String, Object>>>> index = new Map<String, Map<Id, List<Map<String, Object>>>>();
  }

  public static Result resolve(ODQueryPlanner.Plan plan, Set<Id> recordIds) {
    Long t0 = System.currentTimeMillis();
    if (recordIds == null || recordIds.isEmpty()) {
      return new Result();
    }
    // The steps are always compiled from the node tree, never read from a stored plan, so a plan
    // stored before Plan v2 (no `v`) runs the same queries and a stored step can't change them.
    List<ODQueryGraph.Step> steps = ODQueryGraph.compile(plan);
    Run run = new Run();
    run.nodes = ODQueryGraph.nodes(plan);
    run.reroots = ODQueryGraph.reroots(plan);
    for (ODQueryGraph.Step s : steps) {
      if (s.keyNode != null) {
        run.index.put(s.keyNode, new Map<Id, List<Map<String, Object>>>());
      }
    }
    for (ODQueryGraph.Step s : steps) {
      if (s.kind == ODQueryGraph.KIND_ROOT) {
        runRoot(plan, s, recordIds, run);
      } else if (s.kind == ODQueryGraph.KIND_REROOT) {
        runReroot(s, run);
      } else if (s.kind == ODQueryGraph.KIND_AGGREGATE) {
        runAggregate(plan, s, run);
      } else {
        runKeyed(s, run);
      }
      run.guard.check(s.node, what(s, run));
    }
    finishModelValues(plan, run);
    run.res.queryMs = (Integer) (System.currentTimeMillis() - t0);
    return run.res;
  }

  // ------------------------------------------------------------- rollups and computed values

  /** The rollups and computed values of node `path` ('' for the root records). */
  private static List<ODQueryPlanner.RollupPlan> rollupsOf(
    ODQueryPlanner.Plan plan,
    String path,
    Run run
  ) {
    if (String.isEmpty(path)) {
      return plan.rollups;
    }
    ODQueryPlanner.ChildPlan c = run.nodes.get(path);
    return c == null ? null : c.rollups;
  }

  /**
   * An aggregate step: the owners' Ids (the maps of step.node, or the records its lookups lead
   * to), at most ODQueryGraph.MAX_GROUPS per query, grouped by the rollups' group field. Each
   * owner gets each rollup's value: an owner with no rows gets 0 for count and sum, blank for the
   * others. A query the user can't run (an unreadable field) leaves the rollups blank, with a
   * warning.
   */
  private static void runAggregate(
    ODQueryPlanner.Plan plan,
    ODQueryGraph.Step step,
    Run run
  ) {
    List<ODQueryPlanner.RollupPlan> rs = new List<ODQueryPlanner.RollupPlan>();
    Set<String> keys = new Set<String>(step.rollups);
    for (
      ODQueryPlanner.RollupPlan r : nonNull(rollupsOf(plan, step.node, run))
    ) {
      if (
        r != null &&
        r.alias != null &&
        keys.contains(r.alias.toLowerCase())
      ) {
        rs.add(r);
      }
    }
    Map<Id, List<Map<String, Object>>> index = run.index.get(step.keyNode);
    if (rs.isEmpty() || index == null || index.isEmpty()) {
      return;
    }
    Map<Id, List<Map<String, Object>>> owners = String.isBlank(step.via)
      ? index
      : lookupTargets(index, step.via);
    if (owners.isEmpty()) {
      return;
    }
    Map<String, Object> binds = new Map<String, Object>();
    String soql = ODQueryPlanner.aggregateSoql(rs, binds);
    addProblems(run);
    if (soql == null) {
      return;
    }
    List<Id> ids = new List<Id>(owners.keySet());
    Map<Id, AggregateResult> byOwner = new Map<Id, AggregateResult>();
    String what = what(step, run);
    for (
      Integer start = 0; start < ids.size(); start += ODQueryGraph.MAX_GROUPS
    ) {
      Set<Id> chunk = new Set<Id>();
      for (
        Integer i = start;
        i < ids.size() &&
        i < start + ODQueryGraph.MAX_GROUPS;
        i++
      ) {
        chunk.add(ids[i]);
      }
      run.guard.beforeQuery(step.node, what);
      binds.put('keys', chunk);
      List<AggregateResult> rows;
      try {
        rows = (List<AggregateResult>) Database.queryWithBinds(
          soql,
          binds,
          AccessLevel.USER_MODE
        );
      } catch (Exception e) {
        // Aggregates have no stripInaccessible fallback: the rollups stay blank.
        for (ODQueryPlanner.RollupPlan r : rs) {
          addWarning(
            run.res,
            run.warned,
            'You don\'t have access to the ' +
              rs[0].objectName +
              ' fields ' +
              r.alias +
              ' needs, so it is blank.'
          );
        }
        return;
      }
      for (AggregateResult ar : rows) {
        Object k = ar.get('k');
        if (k instanceof Id) {
          byOwner.put((Id) k, ar);
        }
      }
    }
    for (Id oid : owners.keySet()) {
      AggregateResult ar = byOwner.get(oid);
      for (Integer i = 0; i < rs.size(); i++) {
        Object v = ar == null ? null : ar.get('a' + i);
        if (v == null && (rs[i].fn == 'count' || rs[i].fn == 'sum')) {
          v = 0;
        }
        for (Map<String, Object> m : owners.get(oid)) {
          m.put(rs[i].key, v);
        }
      }
    }
  }

  private static List<ODQueryPlanner.RollupPlan> nonNull(
    List<ODQueryPlanner.RollupPlan> rs
  ) {
    return rs == null ? new List<ODQueryPlanner.RollupPlan>() : rs;
  }

  /**
   * After every step: rollups computed from loaded lists, then computed values, deepest nodes
   * first (a computed value may sum a list's computed values), each node's in plan order.
   */
  private static void finishModelValues(ODQueryPlanner.Plan plan, Run run) {
    List<String> paths = new List<String>{ '' };
    paths.addAll(run.nodes.keySet());
    for (String path : paths) {
      List<ODQueryPlanner.RollupPlan> rs = rollupsOf(plan, path, run);
      if (rs == null) {
        continue;
      }
      List<Map<String, Object>> maps = null;
      for (ODQueryPlanner.RollupPlan r : rs) {
        if (r == null || r.listKey == null || r.key == null) {
          continue;
        }
        if (maps == null) {
          maps = mapsOf(path, run);
        }
        List<String> fieldKeys = r.field == null
          ? null
          : r.field.toLowerCase().split('\\.');
        for (Map<String, Object> m : maps) {
          Map<String, Object> owner = follow(m, r.via);
          if (owner != null) {
            owner.put(r.key, rollupOf(owner.get(r.listKey), r.fn, fieldKeys));
          }
        }
      }
    }
    List<String> byDepth = new List<String>();
    for (Integer i = paths.size() - 1; i >= 0; i--) {
      byDepth.add(paths[i]);
    }
    // Node paths come parents first, so reversed they come children first.
    for (String path : byDepth) {
      List<ODQueryPlanner.ComputedPlan> cs = String.isEmpty(path)
        ? plan.computed
        : (run.nodes.get(path) == null ? null : run.nodes.get(path).computed);
      if (cs == null || cs.isEmpty()) {
        continue;
      }
      List<Map<String, Object>> maps = mapsOf(path, run);
      for (ODQueryPlanner.ComputedPlan c : cs) {
        evaluateComputed(c, maps, run);
      }
    }
  }

  private static void evaluateComputed(
    ODQueryPlanner.ComputedPlan c,
    List<Map<String, Object>> maps,
    Run run
  ) {
    if (c == null || c.key == null || String.isBlank(c.expr)) {
      return;
    }
    ODTemplateCompiler.Template t = c.expr.contains('{{') ||
      c.expr.contains('}}')
      ? null
      : ODTemplateCompiler.compile('{{' + c.expr + '}}');
    if (
      t == null ||
      !t.isValid() ||
      t.nodes.size() != 1 ||
      t.nodes[0].expr == null ||
      t.globals.contains('data')
    ) {
      addWarning(
        run.res,
        run.warned,
        '"' + c.alias + '" can\'t be computed, so it is blank.'
      );
      return;
    }
    ODTemplateCompiler.Expr e = t.nodes[0].expr;
    Map<String, Object> globals = ODMergeEngine.defaultGlobals(t.globals);
    for (Map<String, Object> m : maps) {
      Map<String, Object> owner = follow(m, c.via);
      if (owner == null) {
        continue;
      }
      Object v;
      try {
        v = ODMergeEngine.evaluate(e, owner, globals);
      } catch (Exception ex) {
        addWarning(
          run.res,
          run.warned,
          '"' +
            c.alias +
            '" can\'t be computed for every row, so it is blank there.'
        );
        v = null;
      }
      owner.put(c.key, v);
    }
  }

  /**
   * Every map loaded under node `path`: the root records for '', else the maps reached by
   * following each lowercase key of the path (a lookup's map or a list's maps) from them.
   */
  private static List<Map<String, Object>> mapsOf(String path, Run run) {
    List<Map<String, Object>> cur = new List<Map<String, Object>>(
      run.res.records.values()
    );
    if (String.isEmpty(path)) {
      return cur;
    }
    for (String seg : path.split('\\.')) {
      List<Map<String, Object>> next = new List<Map<String, Object>>();
      for (Map<String, Object> m : cur) {
        Object v = m.get(seg);
        if (v instanceof Map<String, Object>) {
          next.add((Map<String, Object>) v);
        } else if (v instanceof List<Object>) {
          for (Object o : (List<Object>) v) {
            if (o instanceof Map<String, Object>) {
              next.add((Map<String, Object>) o);
            }
          }
        }
      }
      cur = next;
    }
    return cur;
  }

  /** The map a lowercase lookup path leads to from `m` (`m` itself for none), or null. */
  private static Map<String, Object> follow(Map<String, Object> m, String via) {
    if (String.isBlank(via)) {
      return m;
    }
    Object cur = m;
    for (String seg : via.split('\\.')) {
      cur = cur instanceof Map<String, Object>
        ? ((Map<String, Object>) cur).get(seg)
        : null;
    }
    return cur instanceof Map<String, Object>
      ? (Map<String, Object>) cur
      : null;
  }

  /**
   * `fn` over the loaded rows (count: the rows; sum and avg: the numbers at `fieldKeys`;
   * min and max: numbers, dates or times). Sum of no rows is 0; avg, min and max of none blank.
   */
  @TestVisible
  private static Object rollupOf(
    Object loaded,
    String fn,
    List<String> fieldKeys
  ) {
    List<Object> rows = loaded instanceof List<Object>
      ? (List<Object>) loaded
      : new List<Object>();
    if (fn == 'count') {
      return rows.size();
    }
    Decimal sum = 0;
    Integer n = 0;
    Object best = null;
    for (Object o : rows) {
      Object v = o instanceof Map<String, Object> && fieldKeys != null
        ? valueAt((Map<String, Object>) o, fieldKeys)
        : null;
      if (v == null) {
        continue;
      }
      if (fn == 'sum' || fn == 'avg') {
        if (
          v instanceof Decimal ||
          v instanceof Integer ||
          v instanceof Long ||
          v instanceof Double
        ) {
          sum += Decimal.valueOf(String.valueOf(v));
          n++;
        }
      } else if (
        best == null || (fn == 'min' ? less(v, best) : less(best, v))
      ) {
        best = v;
      }
    }
    if (fn == 'sum') {
      return sum;
    }
    if (fn == 'avg') {
      return n == 0 ? null : (Object) (sum / n);
    }
    return best;
  }

  private static Boolean less(Object a, Object b) {
    if (a instanceof Date && b instanceof Date) {
      return (Date) a < (Date) b;
    }
    if (a instanceof Datetime && b instanceof Datetime) {
      return (Datetime) a < (Datetime) b;
    }
    try {
      return Decimal.valueOf(String.valueOf(a)) <
        Decimal.valueOf(String.valueOf(b));
    } catch (Exception e) {
      return false;
    }
  }

  /** The value at `keys` (lookups, then a field) in a resolved map, or null. */
  private static Object valueAt(Map<String, Object> m, List<String> keys) {
    Object cur = m;
    for (String k : keys) {
      if (!(cur instanceof Map<String, Object>)) {
        return null;
      }
      cur = ((Map<String, Object>) cur).get(k);
    }
    return cur instanceof Map<String, Object> ? null : cur;
  }

  /** The root step: root fields, parent paths and the first-level child lists as subqueries. */
  private static void runRoot(
    ODQueryPlanner.Plan plan,
    ODQueryGraph.Step step,
    Set<Id> recordIds,
    Run run
  ) {
    List<ODQueryPlanner.ChildPlan> subs = subqueries(step, run);
    run.guard.beforeQuery('', null, recordIds.size());
    Map<String, Object> binds = new Map<String, Object>{ 'ids' => recordIds };
    String soql = ODQueryPlanner.rootSoql(plan, subs, binds);
    addProblems(run);
    List<SObject> rows = query(
      soql,
      binds,
      plan.objectName,
      run.res,
      run.warned
    );
    // Root maps are indexed when a keyed step hangs off the root (child lists past the
    // subquery limit).
    Map<Id, List<Map<String, Object>>> index = run.index.get('');
    for (SObject row : rows) {
      Map<String, Object> m = toMap(row);
      copyNames(m, plan.polys, run);
      attachSubqueries(row, m, step.subqueries, subs, run);
      run.res.records.put(row.Id, m);
      if (index != null) {
        indexMap(index, row.Id, m);
      }
    }
  }

  /** How the guard's message names a step: null for the root query. */
  private static String what(ODQueryGraph.Step step, Run run) {
    if (step.kind == ODQueryGraph.KIND_ROOT) {
      return null;
    }
    if (step.kind == ODQueryGraph.KIND_REROOT) {
      return 'the lookups past ' + step.via;
    }
    if (step.kind == ODQueryGraph.KIND_AGGREGATE) {
      return String.join(step.rollups, ', ');
    }
    ODQueryPlanner.ChildPlan c = run.nodes.get(step.node);
    return 'the ' + (c == null ? step.node : c.relationshipName) + ' list';
  }

  private static List<ODQueryPlanner.ChildPlan> subqueries(
    ODQueryGraph.Step step,
    Run run
  ) {
    List<ODQueryPlanner.ChildPlan> subs = new List<ODQueryPlanner.ChildPlan>();
    for (String path : step.subqueries) {
      subs.add(run.nodes.get(path));
    }
    return subs;
  }

  /**
   * Puts each subquery's rows on the row's map as a list (empty when there are none), at most the
   * row cap per row, and indexes them when a later step is keyed by them.
   */
  private static void attachSubqueries(
    SObject row,
    Map<String, Object> m,
    List<String> paths,
    List<ODQueryPlanner.ChildPlan> subs,
    Run run
  ) {
    Integer cap = run.cap;
    for (Integer si = 0; si < subs.size(); si++) {
      ODQueryPlanner.ChildPlan c = subs[si];
      String key = ODQueryGraph.listKey(c);
      // toMap(row) keys a subquery by its relationship name; a data model alias renames it.
      String relKey = c.relationshipName.toLowerCase();
      List<Object> kids = new List<Object>();
      // Large subquery results arrive in batches as they are iterated. Only a for loop
      // directly over row.getSObjects() fetches every batch: the list inside
      // getPopulatedFieldsAsMap() stops after the first batch (about 1,000 rows, silently
      // dropping the rest), and assigning getSObjects() to a variable throws "Aggregate query
      // has too many rows for direct assignment". toMap(row) has the key only when the
      // relationship has rows.
      if (m.containsKey(relKey)) {
        Integer i = 0;
        Map<Id, List<Map<String, Object>>> index = run.index.get(paths[si]);
        for (SObject child : row.getSObjects(c.relationshipName)) {
          if (i == cap) {
            addWarning(
              run.res,
              run.warned,
              'Only the first ' +
                cap.format() +
                ' ' +
                c.relationshipName +
                ' rows are included.'
            );
            break;
          }
          run.attached++;
          if (Math.mod(run.attached, ODBudget.CHECK_EVERY) == 0) {
            run.guard.check(paths[si], 'the ' + c.relationshipName + ' list');
          }
          Map<String, Object> cm = toMap(child);
          copyNames(cm, c.polys, run);
          kids.add(cm);
          if (index != null) {
            indexMap(index, child.Id, cm);
          }
          i++;
        }
      }
      if (key != relKey) {
        m.remove(relKey);
      }
      m.put(key, kids);
    }
  }

  /** Data model filter and sort problems met building the last query, as warnings. */
  private static void addProblems(Run run) {
    for (String p : ODQueryPlanner.takeProblems()) {
      addWarning(run.res, run.warned, p);
    }
  }

  /**
   * A keyed step: one query on the child object for every parent loaded under step.keyNode,
   * capped at the rows left in the transaction, with the next level's child lists as subqueries.
   * Rows attach to their parents in query order, at most the row cap per parent. With no parents
   * there is no query; the lists stay empty.
   */
  private static void runKeyed(ODQueryGraph.Step step, Run run) {
    ODQueryPlanner.ChildPlan g = run.nodes.get(step.node);
    String key = ODQueryGraph.listKey(g);
    Map<Id, List<Map<String, Object>>> parents = owners(
      run.index.get(step.keyNode),
      step.via,
      key
    );
    Map<Id, List<Map<String, Object>>> index = run.index.get(step.node);
    if (parents.isEmpty()) {
      return;
    }
    List<ODQueryPlanner.ChildPlan> subs = subqueries(step, run);
    Integer cap = run.cap;
    String what = what(step, run);
    run.guard.beforeQuery(step.node, what);
    Integer remaining = Limits.getLimitQueryRows() - Limits.getQueryRows();
    Integer lim = Math.max(
      1,
      Math.min(remaining, Math.min(50000, cap * parents.size() + 1))
    );
    // The rows that fit the data budget: when that is the tighter bound and the query fills it,
    // the step stops instead of leaving rows out.
    Integer fit = run.guard.rowsThatFit(g.fields.size());
    Boolean budgetBound = fit < lim - 1;
    if (budgetBound) {
      if (fit < 1) {
        throw ODBudget.over(
          run.guard.bindingReason(g.fields.size()),
          step.node,
          what
        );
      }
      lim = fit + 1;
    }
    Map<String, Object> binds = new Map<String, Object>{
      'parentIds' => parents.keySet(),
      'lim' => lim
    };
    String soql = ODQueryPlanner.keyedSoql(g, subs, binds);
    addProblems(run);
    List<SObject> rows = query(soql, binds, g.objectName, run.res, run.warned);
    if (budgetBound && rows.size() > fit) {
      throw ODBudget.over(
        run.guard.bindingReason(g.fields.size()),
        step.node,
        what
      );
    }
    if (rows.size() >= lim) {
      addWarning(
        run.res,
        run.warned,
        'Some ' +
          g.relationshipName +
          ' rows were left out because of query limits.'
      );
    }
    String parentKey = g.parentField.toLowerCase();
    // A data model limit keeps the first rows of each parent's list, without a warning.
    Integer perParent = ODQueryPlanner.rowsPerParent(g);
    for (SObject row : rows) {
      Map<String, Object> m = toMap(row);
      copyNames(m, g.polys, run);
      Object pid = m.get(parentKey);
      List<Map<String, Object>> pms = pid == null
        ? null
        : parents.get((Id) pid);
      if (pms == null) {
        continue;
      }
      Boolean attached = false;
      for (Map<String, Object> parent : pms) {
        List<Object> kids = (List<Object>) parent.get(key);
        if (kids.size() >= perParent && perParent < cap) {
          continue;
        }
        if (kids.size() >= cap) {
          addWarning(
            run.res,
            run.warned,
            'Only the first ' +
              cap.format() +
              ' ' +
              g.relationshipName +
              ' rows are included.'
          );
          continue;
        }
        kids.add(m);
        attached = true;
      }
      if (attached) {
        if (index != null) {
          indexMap(index, row.Id, m);
        }
        attachSubqueries(row, m, step.subqueries, subs, run);
      }
    }
  }

  /**
   * A re-root step: the records step.via leads to from every map of step.keyNode, queried again
   * by Id for the rest of their lookup paths. Each row's values are added to every map of its
   * record there (values the map already has are kept). With no records there is no query.
   */
  private static void runReroot(ODQueryGraph.Step step, Run run) {
    ODQueryPlanner.RerootPlan r = run.reroots.get(
      ODQueryGraph.rerootKey(step.node, step.via)
    );
    Map<Id, List<Map<String, Object>>> targets = lookupTargets(
      run.index.get(step.keyNode),
      step.via
    );
    if (r == null || targets.isEmpty()) {
      return;
    }
    run.guard.beforeQuery(step.node, what(step, run), targets.size());
    List<SObject> rows = query(
      ODQueryPlanner.rerootSoql(r),
      new Map<String, Object>{ 'ids' => targets.keySet() },
      r.objectName,
      run.res,
      run.warned
    );
    for (SObject row : rows) {
      List<Map<String, Object>> maps = targets.get(row.Id);
      if (maps == null) {
        continue;
      }
      Map<String, Object> m = toMap(row);
      copyNames(m, r.polys, run);
      for (Map<String, Object> target : maps) {
        mergeInto(target, m);
      }
    }
  }

  /**
   * Adds the values of `m` that `target` doesn't have. A lookup both maps hold is merged the same
   * way, and takes the object type from `m` when `target` only knew it as a Name record (a
   * polymorphic lookup loaded plainly by an earlier query and with TYPEOF by this one).
   */
  private static void mergeInto(
    Map<String, Object> target,
    Map<String, Object> m
  ) {
    for (String k : m.keySet()) {
      Object v = m.get(k);
      Object have = target.get(k);
      if (have == null && !target.containsKey(k)) {
        target.put(k, v);
      } else if (
        have instanceof Map<String, Object> && v instanceof Map<String, Object>
      ) {
        Map<String, Object> hm = (Map<String, Object>) have;
        mergeInto(hm, (Map<String, Object>) v);
        if (hm.get('@type') == NAME_TYPE) {
          hm.put('@type', ((Map<String, Object>) v).get('@type'));
        }
      }
    }
  }

  /** The object type SOQL gives a polymorphic lookup loaded without TYPEOF. */
  private static final String NAME_TYPE = 'Name';

  /**
   * Gives each polymorphic lookup in `m` loaded with TYPEOF for an object without a Name field
   * (Case) the value of that object's name field (CaseNumber) as `name`, as SOQL gives it for
   * the lookup loaded plainly. A branch field the query left out because the running user can't
   * read it (ODQueryPlanner.hiddenField) gets the warning a stripped field gets.
   */
  private static void copyNames(
    Map<String, Object> m,
    List<ODQueryPlanner.PolyPlan> polys,
    Run run
  ) {
    if (polys == null) {
      return;
    }
    for (ODQueryPlanner.PolyPlan pp : polys) {
      Object v = pp == null || pp.key == null ? null : m.get(pp.key);
      if (!(v instanceof Map<String, Object>) || pp.types == null) {
        continue;
      }
      Map<String, Object> lm = (Map<String, Object>) v;
      for (ODQueryPlanner.TypePlan t : pp.types) {
        if (
          t == null ||
          t.objectName == null ||
          !t.objectName.equalsIgnoreCase((String) lm.get('@type'))
        ) {
          continue;
        }
        if (t.nameField != null && !lm.containsKey('name')) {
          lm.put('name', lm.get(t.nameField.toLowerCase()));
        }
        for (String f : t.fields == null ? new List<String>() : t.fields) {
          String hidden = ODQueryPlanner.hiddenField(t.objectName, f);
          if (hidden != null) {
            addWarning(
              run.res,
              run.warned,
              'You don\'t have access to ' + hidden + ', so it was left blank.'
            );
          }
        }
      }
    }
  }

  /**
   * The maps `via` (a lowercase lookup path) leads to from each map in `keyMaps`, by record Id.
   * The same map can be listed more than once when looked-up maps are shared.
   */
  private static Map<Id, List<Map<String, Object>>> lookupTargets(
    Map<Id, List<Map<String, Object>>> keyMaps,
    String via
  ) {
    List<String> segs = via.split('\\.');
    Map<Id, List<Map<String, Object>>> out = new Map<Id, List<Map<String, Object>>>();
    for (List<Map<String, Object>> pms : keyMaps.values()) {
      for (Map<String, Object> pm : pms) {
        Map<String, Object> target = pm;
        for (String seg : segs) {
          // `rel:type`: a polymorphic lookup, followed only when it points to that object.
          String type = seg.substringAfter(':');
          Object next = target.get(seg.substringBefore(':'));
          target = next instanceof Map<String, Object>
            ? (Map<String, Object>) next
            : null;
          if (
            target == null ||
            (type != '' && !type.equalsIgnoreCase((String) target.get('@type')))
          ) {
            target = null;
            break;
          }
        }
        Object rid = target == null ? null : target.get('id');
        if (rid != null) {
          indexMap(out, (Id) rid, target);
        }
      }
    }
    return out;
  }

  /**
   * The maps a keyed step attaches its rows to, by record Id, each given an empty list under
   * `key`: the key node's maps, or with `via` the maps of the records its lookups lead to. A
   * looked-up record shared by many rows (the same Account on 30 Opportunities) is one key with
   * every map of it. A map reached twice gets its list once.
   */
  private static Map<Id, List<Map<String, Object>>> owners(
    Map<Id, List<Map<String, Object>>> keyMaps,
    String via,
    String key
  ) {
    if (String.isBlank(via)) {
      for (List<Map<String, Object>> pms : keyMaps.values()) {
        for (Map<String, Object> pm : pms) {
          pm.put(key, new List<Object>());
        }
      }
      return keyMaps;
    }
    Map<Id, List<Map<String, Object>>> out = new Map<Id, List<Map<String, Object>>>();
    Map<Id, List<Map<String, Object>>> targets = lookupTargets(keyMaps, via);
    for (Id rid : targets.keySet()) {
      for (Map<String, Object> target : targets.get(rid)) {
        // A looked-up record's map never holds a child list from SOQL, so an existing key
        // means this step already reached the map.
        if (!target.containsKey(key)) {
          target.put(key, new List<Object>());
          indexMap(out, rid, target);
        }
      }
    }
    return out;
  }

  private static void indexMap(
    Map<Id, List<Map<String, Object>>> index,
    Id recordId,
    Map<String, Object> m
  ) {
    List<Map<String, Object>> maps = index.get(recordId);
    if (maps == null) {
      maps = new List<Map<String, Object>>();
      index.put(recordId, maps);
    }
    maps.add(m);
  }

  /** Queries that failed in user mode and ran again in system mode with stripInaccessible. */
  @TestVisible
  private static Integer fallbackQueries = 0;

  private static List<SObject> query(
    String soql,
    Map<String, Object> binds,
    String objectName,
    Result res,
    Set<String> warned
  ) {
    try {
      return Database.queryWithBinds(soql, binds, AccessLevel.USER_MODE);
    } catch (QueryException e) {
      fallbackQueries++;
      // Field or relationship not readable in user mode: retry and strip what the user can't read.
      // A fresh describe (not the cached one) reflects the running user's object access.
      List<Schema.DescribeSObjectResult> d = Schema.describeSObjects(
        new List<String>{ objectName },
        SObjectDescribeOptions.DEFERRED
      );
      if (d.isEmpty() || !d[0].isAccessible()) {
        throw new ODException(
          'You don\'t have access to ' + objectName + ' records.'
        );
      }
      List<SObject> raw = Database.queryWithBinds(
        soql,
        binds,
        AccessLevel.SYSTEM_MODE
      );
      SObjectAccessDecision decision;
      try {
        decision = Security.stripInaccessible(AccessType.READABLE, raw);
      } catch (NoAccessException nae) {
        throw new ODException(
          'You don\'t have access to ' + objectName + ' records.'
        );
      }
      Map<String, Set<String>> removed = decision.getRemovedFields();
      List<String> objs = new List<String>(removed.keySet());
      objs.sort();
      for (String obj : objs) {
        List<String> fields = new List<String>(removed.get(obj));
        fields.sort();
        for (String f : fields) {
          addWarning(
            res,
            warned,
            'You don\'t have access to ' +
              obj +
              '.' +
              f +
              ', so it was left blank.'
          );
        }
      }
      return decision.getRecords();
    }
  }

  private static void addWarning(
    Result res,
    Set<String> warned,
    String message
  ) {
    if (!warned.contains(message)) {
      warned.add(message);
      res.warnings.add(message);
    }
  }

  private static final Integer KIND_PLAIN = 0;
  private static final Integer KIND_LIST = 1;
  private static final Integer KIND_SOBJECT = 2;
  private static final Integer KIND_ADDRESS = 3;
  private static final Integer KIND_LOCATION = 4;

  /** Lowercase key and value kind of one field of one SObject type, learned from the first value seen. */
  private class FieldKey {
    String lower;
    Integer kind;
  }

  // Object type => field name => FieldKey. A field's value kind is fixed by its type (a lookup is
  // always an SObject, a child relationship always a list), so it is worked out once per
  // transaction instead of with toLowerCase and four instanceof checks per field per row.
  private static Map<String, Map<String, FieldKey>> fieldKeys = new Map<String, Map<String, FieldKey>>();

  /** Converts an SObject (with parents and child lists) to a lowercase-keyed map. */
  public static Map<String, Object> toMap(SObject s) {
    Map<String, Object> pop = s.getPopulatedFieldsAsMap();
    Map<String, Object> m = new Map<String, Object>();
    String type = typeName(s);
    m.put('@type', type);
    Map<String, FieldKey> keys = fieldKeys.get(type);
    if (keys == null) {
      keys = new Map<String, FieldKey>();
      fieldKeys.put(type, keys);
    }
    for (String k : pop.keySet()) {
      Object v = pop.get(k);
      if (v == null) {
        // A polymorphic lookup loaded with TYPEOF that points to no WHEN object, with no ELSE.
        continue;
      }
      FieldKey fk = keys.get(k);
      if (fk == null) {
        fk = new FieldKey();
        fk.lower = k.toLowerCase();
        fk.kind = kindOf(v);
        keys.put(k, fk);
      }
      Integer kind = fk.kind;
      if (kind == KIND_PLAIN || kind == KIND_LIST) {
        m.put(fk.lower, v);
      } else if (kind == KIND_SOBJECT) {
        m.put(fk.lower, toMap((SObject) v));
      } else if (kind == KIND_ADDRESS) {
        m.put(fk.lower, addressMap((Address) v));
      } else {
        m.put(fk.lower, locationMap((Location) v));
      }
    }
    return m;
  }

  private static Integer kindOf(Object v) {
    // Check lists first: a List<SObject> also passes "instanceof SObject".
    if (v instanceof List<SObject>) {
      return KIND_LIST;
    }
    if (v instanceof SObject) {
      return KIND_SOBJECT;
    }
    if (v instanceof Address) {
      return KIND_ADDRESS;
    }
    if (v instanceof Location) {
      return KIND_LOCATION;
    }
    return KIND_PLAIN;
  }

  private static String typeName(SObject s) {
    Schema.SObjectType t = s.getSObjectType();
    String n = typeNames.get(t);
    if (n == null) {
      n = String.valueOf(t);
      typeNames.put(t, n);
    }
    return n;
  }

  @TestVisible
  private static Map<String, Object> locationMap(Location loc) {
    return new Map<String, Object>{
      'latitude' => loc.getLatitude(),
      'longitude' => loc.getLongitude(),
      '@display' => loc.getLatitude() +
      ', ' +
      loc.getLongitude()
    };
  }

  private static Map<String, Object> addressMap(Address a) {
    List<String> parts = new List<String>();
    for (
      String p : new List<String>{
        a.getStreet(),
        a.getCity(),
        a.getState(),
        a.getPostalCode(),
        a.getCountry()
      }
    ) {
      if (String.isNotBlank(p)) {
        parts.add(p.replace('\n', ', ').replace('\r', ''));
      }
    }
    return new Map<String, Object>{
      'street' => a.getStreet(),
      'city' => a.getCity(),
      'state' => a.getState(),
      'postalcode' => a.getPostalCode(),
      'country' => a.getCountry(),
      'statecode' => a.getStateCode(),
      'countrycode' => a.getCountryCode(),
      'latitude' => a.getLatitude(),
      'longitude' => a.getLongitude(),
      'geocodeaccuracy' => a.getGeocodeAccuracy(),
      '@display' => String.join(parts, ', ')
    };
  }
}
