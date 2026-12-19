/**
 * Compiles a query plan's node tree into ordered query steps (Plan v2), one level of the data
 * tree at a time. Each step is one SOQL statement that runs once for every record in the run:
 * the root step (root fields, parent paths and one subquery per first-level child list), then
 * one keyed step per child list below the first level, keyed by the Ids loaded for its parent
 * node. Steps name nodes only; the SOQL is built from the node tree when a step runs, so a
 * stored plan's steps can't change what is queried (docs/contracts.md, Data resolution).
 */
public with sharing class ODQueryGraph {
  /** Current plan format (ODQueryPlanner.Plan.v). A stored plan without `v` is format 1. */
  public static final Integer PLAN_FORMAT = 2;
  public static final String KIND_ROOT = 'root';
  public static final String KIND_KEYED = 'keyed';
  /**
   * Deepest data level the resolver loads: 2 (a list inside a list), as the planner allows. A
   * stored plan with deeper nodes (for example an edited Query_Tree__c) still runs exactly the
   * queries it ran before this engine: levels below this are ignored, not queried.
   */
  public static final Integer MAX_LEVELS = 2;

  /** One query step. */
  public class Step {
    /** Position in the plan, from 0. */
    public Integer id;
    /** Level of the data tree the step loads: 0 for the root, 2 for a list inside a list. */
    public Integer level;
    /** KIND_ROOT or KIND_KEYED. */
    public String kind;
    /** Node path: '' for the root, otherwise lowercase relationship keys joined by '.'. */
    public String node;
    /** Keyed steps: the node whose loaded Ids are the bind keys. */
    public String keyNode;
    /** Root step: the first-level child nodes fetched as subqueries, in plan order. */
    public List<String> subqueries = new List<String>();
  }

  /**
   * The plan's steps, level by level and, within a level, in tree order, down to MAX_LEVELS.
   * Works on any plan the planner wrote, with or without `v`.
   */
  public static List<Step> compile(ODQueryPlanner.Plan plan) {
    return compile(plan, MAX_LEVELS);
  }

  /** As compile(plan), stopping after data level maxLevel (at least 1). */
  public static List<Step> compile(ODQueryPlanner.Plan plan, Integer maxLevel) {
    List<Step> steps = new List<Step>();
    Step root = new Step();
    root.id = 0;
    root.level = 0;
    root.kind = KIND_ROOT;
    root.node = '';
    steps.add(root);
    // The current level's nodes and their paths (parallel lists), in tree order.
    List<String> levelPaths = new List<String>();
    List<ODQueryPlanner.ChildPlan> levelNodes = new List<ODQueryPlanner.ChildPlan>();
    for (ODQueryPlanner.ChildPlan c : children(plan.children)) {
      root.subqueries.add(c.key);
      levelPaths.add(c.key);
      levelNodes.add(c);
    }
    Integer level = 1;
    while (!levelNodes.isEmpty() && level < maxLevel) {
      level++;
      List<String> nextPaths = new List<String>();
      List<ODQueryPlanner.ChildPlan> nextNodes = new List<ODQueryPlanner.ChildPlan>();
      for (Integer i = 0; i < levelNodes.size(); i++) {
        for (ODQueryPlanner.ChildPlan g : children(levelNodes[i].children)) {
          Step s = new Step();
          s.id = steps.size();
          s.level = level;
          s.kind = KIND_KEYED;
          s.node = levelPaths[i] + '.' + g.key;
          s.keyNode = levelPaths[i];
          steps.add(s);
          nextPaths.add(s.node);
          nextNodes.add(g);
        }
      }
      levelPaths = nextPaths;
      levelNodes = nextNodes;
    }
    return steps;
  }

  /** Every child node of the plan by its node path (see Step.node). */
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
      String path = String.isEmpty(prefix) ? c.key : prefix + '.' + c.key;
      out.put(path, c);
      addNodes(out, path, c.children);
    }
  }

  private static List<ODQueryPlanner.ChildPlan> children(
    List<ODQueryPlanner.ChildPlan> level
  ) {
    return level == null ? new List<ODQueryPlanner.ChildPlan>() : level;
  }
}
