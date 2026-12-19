/**
 * The data budget: estimates what a query plan costs (queries, rows, heap, CPU) and guards each
 * query step, so a resolution that would pass a governor limit stops with OverBudgetException
 * instead. The coefficients come from the calibration in docs/architecture.md ("Data resolution
 * costs", #463), with a margin for long values. See docs/contracts.md, "Data budget".
 */
public with sharing class ODBudget {
  public static final String SYNC = 'SYNC';
  public static final String ASYNC = 'ASYNC';
  public static final String BATCH = 'BATCH';
  public static final String TOO_LARGE = 'TOO_LARGE';

  public static final String REASON_QUERIES = 'queries';
  public static final String REASON_ROWS = 'rows';
  public static final String REASON_HEAP = 'heap';

  /** Rows per parent assumed for a list with no measurements. */
  public static final Integer DEFAULT_ROWS_PER_LIST = 20;
  /** Queries kept for saving, email, Files images, $User and $Org. */
  public static final Integer RESERVED_QUERIES = 15;
  public static final Decimal ROWS_SHARE = 0.8;
  public static final Decimal HEAP_SHARE = 0.4;
  /** Heap the data may never pass, whatever was held before (the render loop's gate). */
  public static final Decimal HEAP_CEILING = 0.6;
  public static final Decimal CPU_SHARE = 0.7;

  /** Heap per resolved row: measured about 25 B + 18 B per field with short values. */
  public static final Integer HEAP_PER_ROW = 50;
  public static final Integer HEAP_PER_FIELD = 30;
  /** CPU per row to resolve and merge: measured about 0.07 + 0.013 per field, plus 0.05 per cell. */
  public static final Decimal CPU_PER_ROW_MS = 0.1;
  public static final Decimal CPU_PER_FIELD_MS = 0.065;
  /** CPU per query step: measured about 13 ms. */
  public static final Integer CPU_PER_STEP_MS = 15;

  private static final Integer ROW_LIMIT = 50000;
  private static final Integer SYNC_QUERIES = 100;
  private static final Integer ASYNC_QUERIES = 200;
  private static final Integer SYNC_HEAP = 6000000;
  private static final Integer ASYNC_HEAP = 12000000;
  private static final Integer SYNC_CPU = 10000;
  private static final Integer ASYNC_CPU = 60000;
  /** How often the guard checks while rows are attached. */
  public static final Integer CHECK_EVERY = 100;

  /** Test overrides of the current transaction's limits; null reads Limits. */
  @TestVisible
  private static Integer queryLimit;
  @TestVisible
  private static Integer rowLimit;
  @TestVisible
  private static Integer heapLimit;
  @TestVisible
  private static Integer cpuLimit;
  /** Test override of isAsync(). */
  @TestVisible
  private static Boolean asyncOverride;

  /** What a plan is estimated to cost. Row counts are per record; heap and CPU for all records. */
  public class Estimate {
    @AuraEnabled
    public Integer queries = 0;
    @AuraEnabled
    public Long rowsLikely = 0;
    @AuraEnabled
    public Long rowsWorst = 0;
    @AuraEnabled
    public Long heapBytes = 0;
    @AuraEnabled
    public Long cpuMs = 0;
    @AuraEnabled
    public String verdict;
    @AuraEnabled
    public Integer recordsPerTransaction = 0;
    @AuraEnabled
    public String heaviestNode = '';
    @AuraEnabled
    public List<String> notes = new List<String>();
  }

  /** A resolution stopped before a governor limit. */
  public class OverBudgetException extends Exception {
    public String reason;
    public String node;
  }

  /** Query rows other code may have used before generation and leave the transaction unspent. */
  public static final Decimal SPENT_ROWS_SHARE = 0.05;
  /** Test override of spent(). */
  @TestVisible
  private static Boolean spentOverride;

  /**
   * True when the transaction has already used part of the data's share of its limits, as code
   * that ran before generation leaves it: more than SPENT_ROWS_SHARE of the query rows, more
   * queries than the guard reserves, or enough heap that the guard's share is smaller than in an
   * untouched transaction. A record that doesn't fit what is left may still fit a transaction of
   * its own.
   */
  public static Boolean spent() {
    if (spentOverride != null) {
      return spentOverride;
    }
    return Limits.getQueryRows() > currentRowLimit() * SPENT_ROWS_SHARE ||
      Limits.getQueries() > RESERVED_QUERIES ||
      Limits.getHeapSize() > currentHeapLimit() * (HEAP_CEILING - HEAP_SHARE);
  }

  /** True in Queueable, batch, future and scheduled Apex. */
  public static Boolean isAsync() {
    if (asyncOverride != null) {
      return asyncOverride;
    }
    return System.isQueueable() ||
      System.isBatch() ||
      System.isFuture() ||
      System.isScheduled();
  }

  /** Heap one resolved row with `fields` fields is budgeted at. */
  public static Integer bytesPerRow(Integer fields) {
    return HEAP_PER_ROW + HEAP_PER_FIELD * Math.max(1, fields);
  }

  public static Estimate estimate(
    ODQueryPlanner.Plan plan,
    Integer recordCount,
    Boolean isAsync
  ) {
    Estimate e = new Estimate();
    Integer records = Math.max(1, recordCount == null ? 1 : recordCount);
    e.queries = ODQueryGraph.compile(plan).size() + recursiveQueries(plan);
    Tally t = new Tally(ODQueryPlanner.rowCap());
    t.add('', 1, 1, plan.fields);
    t.addReroots('', plan.reroots, 1, 1);
    t.addRecursives('', plan.recursives, 1, 1);
    t.addChildren('', plan.children, 1, 1);
    e.rowsLikely = t.rowsLikely.round(RoundingMode.CEILING);
    e.rowsWorst = t.rowsWorst.round(RoundingMode.CEILING);
    e.heapBytes = (t.heap * records).round(RoundingMode.CEILING);
    e.cpuMs = (t.cpu * records +
      CPU_PER_STEP_MS * e.queries)
      .round(RoundingMode.CEILING);
    e.heaviestNode = t.heaviest;
    if (!t.lists.isEmpty()) {
      e.notes.add(
        'No row counts are measured for ' +
          String.join(t.lists, ', ') +
          ': ' +
          DEFAULT_ROWS_PER_LIST +
          ' rows per parent are assumed, and lists can hold up to ' +
          ODQueryPlanner.rowCap().format() +
          '.'
      );
    }
    Integer syncFit = fits(t, e.queries, false);
    Integer asyncFit = fits(t, e.queries, true);
    Integer here = isAsync == true ? asyncFit : syncFit;
    if (asyncFit < 1) {
      e.verdict = TOO_LARGE;
      e.recordsPerTransaction = 0;
      e.notes.add(
        'One record is estimated to need more than a background transaction allows' +
        (String.isBlank(t.heaviest)
          ? '.'
          : ', most of it for ' + t.heaviest + '.')
      );
    } else if (syncFit < 1) {
      e.verdict = ASYNC;
      e.recordsPerTransaction = asyncFit;
    } else {
      e.verdict = records > here ? BATCH : SYNC;
      e.recordsPerTransaction = here;
    }
    return e;
  }

  /** Records whose likely data fits the data's share of the limits in the context, or 0. */
  private static Integer fits(Tally t, Integer queries, Boolean async) {
    Boolean current = async == isAsync();
    Decimal qLimit = current
      ? currentQueryLimit()
      : (async ? ASYNC_QUERIES : SYNC_QUERIES);
    Decimal hLimit = current
      ? currentHeapLimit()
      : (async ? ASYNC_HEAP : SYNC_HEAP);
    Decimal cLimit = current
      ? currentCpuLimit()
      : (async ? ASYNC_CPU : SYNC_CPU);
    Decimal rLimit = current ? currentRowLimit() : ROW_LIMIT;
    if (queries > qLimit - RESERVED_QUERIES) {
      return 0;
    }
    Decimal byRows = rLimit * ROWS_SHARE / Math.max(1, t.rowsLikely);
    Decimal byHeap = hLimit * HEAP_SHARE / Math.max(1, t.heap);
    Decimal byCpu =
      (cLimit * CPU_SHARE - CPU_PER_STEP_MS * queries) / Math.max(0.001, t.cpu);
    Decimal n = Math.min(byRows, Math.min(byHeap, byCpu));
    return n < 1 ? 0 : Math.min(n, 1000000).intValue();
  }

  private static Integer depthOf(ODQueryPlanner.RecursivePlan r) {
    return r == null ||
      r.maxDepth == null
      ? ODQueryPlanner.DEFAULT_RECURSION
      : Math.max(1, Math.min(ODDataModel.MAX_RECURSION, r.maxDepth));
  }

  /**
   * Queries recursive lists add past their one step: up, one per ODQueryPlanner.recursiveLevels
   * levels; down, one per level (at most maxDepth).
   */
  private static Integer recursiveQueries(ODQueryPlanner.Plan plan) {
    List<ODQueryPlanner.RecursivePlan> all = new List<ODQueryPlanner.RecursivePlan>();
    if (plan.recursives != null) {
      all.addAll(plan.recursives);
    }
    for (ODQueryPlanner.ChildPlan c : ODQueryGraph.nodes(plan).values()) {
      if (c != null && c.recursives != null) {
        all.addAll(c.recursives);
      }
    }
    Integer extra = 0;
    for (ODQueryPlanner.RecursivePlan r : all) {
      if (r == null) {
        continue;
      }
      Integer depth = depthOf(r);
      Integer levels = ODQueryPlanner.recursiveLevels(r);
      extra += (depth + levels - 1) / levels - 1;
    }
    return extra;
  }

  /** Likely and worst rows, heap and CPU of one record, walking the plan's nodes. */
  private class Tally {
    Integer cap;
    Decimal rowsLikely = 0;
    Decimal rowsWorst = 0;
    Decimal heap = 0;
    Decimal cpu = 0;
    Decimal heaviestRows = -1;
    String heaviest = '';
    List<String> lists = new List<String>();

    Tally(Integer cap) {
      this.cap = cap;
    }

    void add(String node, Decimal likely, Decimal worst, List<String> fields) {
      Integer n = fields == null ? 1 : fields.size();
      rowsLikely += likely;
      rowsWorst += worst;
      heap += likely * bytesPerRow(n);
      cpu += likely * (CPU_PER_ROW_MS + CPU_PER_FIELD_MS * n);
      if (likely > heaviestRows) {
        heaviestRows = likely;
        heaviest = node;
      }
    }

    void addReroots(
      String node,
      List<ODQueryPlanner.RerootPlan> reroots,
      Decimal likely,
      Decimal worst
    ) {
      if (reroots == null) {
        return;
      }
      for (ODQueryPlanner.RerootPlan r : reroots) {
        add(node, likely, worst, r.fields);
        addReroots(node, r.reroots, likely, worst);
      }
    }

    void addChildren(
      String prefix,
      List<ODQueryPlanner.ChildPlan> children,
      Decimal likely,
      Decimal worst
    ) {
      if (children == null) {
        return;
      }
      for (ODQueryPlanner.ChildPlan c : children) {
        String path = String.isBlank(prefix) ? c.key : prefix + '.' + c.key;
        // A data model limit bounds the rows per parent row (ODQueryPlanner.rowsPerParent).
        Integer perParent = Math.min(cap, ODQueryPlanner.rowsPerParent(c));
        Decimal l = likely * Math.min(perParent, DEFAULT_ROWS_PER_LIST);
        // Worst rows can pass Decimal's range at deep levels; the cap keeps the number readable.
        Decimal w = Math.min(worst * perParent, 1000000000000.0);
        if (!lists.contains(c.relationshipName)) {
          lists.add(c.relationshipName);
        }
        add(path, l, w, c.fields);
        addReroots(path, c.reroots, l, w);
        addRecursives(path, c.recursives, l, w);
        addChildren(path, c.children, l, w);
      }
    }

    /**
     * Recursive lists on a node with `likely` and `worst` rows: up, at most maxDepth rows per
     * owner (DEFAULT_ROWS_PER_LIST likely); down, the row cap per level worst.
     */
    void addRecursives(
      String node,
      List<ODQueryPlanner.RecursivePlan> recursives,
      Decimal likely,
      Decimal worst
    ) {
      for (
        ODQueryPlanner.RecursivePlan r : recursives == null
          ? new List<ODQueryPlanner.RecursivePlan>()
          : recursives
      ) {
        Integer depth = depthOf(r);
        Decimal l = likely * Math.min(depth, DEFAULT_ROWS_PER_LIST);
        Decimal w = r.direction == 'up'
          ? worst * depth
          : Math.min(worst * cap * depth, 1000000000000.0);
        add(node, l, w, r.fields);
      }
    }
  }

  // ---------- guard ----------

  /**
   * The guard of one resolution: the data's share of the limits, measured from the moment it was
   * made. ODDataResolver checks it before each query, while it attaches rows and after each step.
   */
  public class Guard {
    public Integer maxQueries;
    public Integer maxRows;
    public Integer maxHeap;

    public Guard() {
      maxQueries = currentQueryLimit() - RESERVED_QUERIES;
      maxRows = (currentRowLimit() * ROWS_SHARE).intValue();
      Integer heapNow = Limits.getHeapSize();
      maxHeap = Math.min(
          heapNow + currentHeapLimit() * HEAP_SHARE,
          currentHeapLimit() * HEAP_CEILING
        )
        .intValue();
    }

    /** Before a query: one more query, and the rows and heap used so far. */
    public void beforeQuery(String node, String what) {
      beforeQuery(node, what, 0);
    }

    /**
     * Before a query that returns at most `atMostRows` rows (one per Id it is given): those rows
     * must fit too, so a query with no LIMIT can't end in a LimitException.
     */
    public void beforeQuery(String node, String what, Integer atMostRows) {
      if (Limits.getQueries() + 1 > maxQueries) {
        throw over(REASON_QUERIES, node, what);
      }
      if (Limits.getQueryRows() + atMostRows > maxRows) {
        throw over(REASON_ROWS, node, what);
      }
      check(node, what);
    }

    /** Rows and heap used so far. */
    public void check(String node, String what) {
      if (Limits.getQueryRows() > maxRows) {
        throw over(REASON_ROWS, node, what);
      }
      if (Limits.getHeapSize() > maxHeap) {
        throw over(REASON_HEAP, node, what);
      }
    }

    /** Rows of `fields` fields that fit the rows and heap left (at least 0). */
    public Integer rowsThatFit(Integer fields) {
      Integer byRows = maxRows - Limits.getQueryRows();
      Integer byHeap = (maxHeap - Limits.getHeapSize()) / bytesPerRow(fields);
      return Math.max(0, Math.min(byRows, byHeap));
    }

    /** The reason rowsThatFit is bound by: rows or heap. */
    public String bindingReason(Integer fields) {
      Integer byRows = maxRows - Limits.getQueryRows();
      Integer byHeap = (maxHeap - Limits.getHeapSize()) / bytesPerRow(fields);
      return byHeap < byRows ? REASON_HEAP : REASON_ROWS;
    }
  }

  /**
   * The exception for `reason` at node `node`. `what` names the step in the message ("the Contacts
   * list"); blank means the root query.
   */
  public static OverBudgetException over(
    String reason,
    String node,
    String what
  ) {
    what = String.isBlank(what) ? 'the record query' : what;
    String needs = reason == REASON_QUERIES
      ? 'queries'
      : (reason == REASON_ROWS ? 'query rows' : 'memory');
    OverBudgetException e = new OverBudgetException(
      'This record\'s data is too large for one transaction: ' +
        what +
        ' needs more ' +
        needs +
        ' than this transaction has left.'
    );
    e.reason = reason;
    e.node = node == null ? '' : node;
    return e;
  }

  private static Integer currentQueryLimit() {
    return queryLimit != null ? queryLimit : Limits.getLimitQueries();
  }

  private static Integer currentRowLimit() {
    return rowLimit != null ? rowLimit : Limits.getLimitQueryRows();
  }

  private static Integer currentHeapLimit() {
    return heapLimit != null ? heapLimit : Limits.getLimitHeapSize();
  }

  private static Integer currentCpuLimit() {
    return cpuLimit != null ? cpuLimit : Limits.getLimitCpuTime();
  }
}
