/**
 * Dry runs of a data model for the builder (Data Models PR 15): the field paths a model loads on
 * its own, its data for one record (ODQueryPlanner and ODDataResolver, user mode, nothing saved),
 * its data budget (ODBudget) and the field warnings of the templates bound to it. See
 * docs/contracts.md, Data models.
 */
public with sharing class ODDataModelPreview {
  public static final Integer DEFAULT_ROWS_PER_LIST = 25;
  public static final Integer MAX_ROWS_PER_LIST = 200;
  /** Start of the message when the record's data passes the data budget. */
  public static final String TOO_LARGE = 'The data for this record is too large to preview:';
  public static final String NO_RECORD = 'Record not found, or you don\'t have access to it.';
  /** Start of the message when the record is not of the model's object. */
  public static final String WRONG_OBJECT = 'The preview record is a';

  /** Rows a model node loaded for the preview record. */
  public class NodeRows {
    @AuraEnabled
    public String nodeId;
    /** The node's place in the data: lookups and list names from the root, joined by '.'. */
    @AuraEnabled
    public String path;
    /** Records the node loaded (for a list, its rows under every parent row). */
    @AuraEnabled
    public Integer rows = 0;
    /** True when a list had more rows than the preview returns under one parent row. */
    @AuraEnabled
    public Boolean truncated = false;
  }

  /** One query step of the plan, in the order they run. */
  public class StepInfo {
    @AuraEnabled
    public Integer step;
    @AuraEnabled
    public String kind;
    /** The node path the step loads ('' for the root). */
    @AuraEnabled
    public String node;
    /** The step's SOQL with its bind variables; null for users who can't edit models. */
    @AuraEnabled
    public String soql;
  }

  /** What the preview used of the transaction's limits. */
  public class Usage {
    @AuraEnabled
    public Integer queries = 0;
    @AuraEnabled
    public Integer rows = 0;
    @AuraEnabled
    public Integer heapBytes = 0;
    @AuraEnabled
    public Integer cpuMs = 0;
    @AuraEnabled
    public Integer queryMs = 0;
  }

  public class Preview {
    /** The merge data as JSON: lowercase names, each list cut to the rows asked for. */
    @AuraEnabled
    public String data;
    @AuraEnabled
    public List<NodeRows> nodes = new List<NodeRows>();
    @AuraEnabled
    public List<StepInfo> steps = new List<StepInfo>();
    @AuraEnabled
    public Usage limits = new Usage();
    @AuraEnabled
    public List<String> warnings = new List<String>();
  }

  // ------------------------------------------------------------------ paths

  /**
   * The field paths the model's nodes load, keyed by loop context as
   * ODTemplateCompiler.Template.collectFieldPaths() gives them: each lookup node's fields (and its
   * Id, or its Name for a polymorphic lookup) and each list's fields (and Id), under the list's
   * name. The root loads its Id and Name. Kinds the runtime doesn't load yet are skipped and named
   * in `skipped`.
   */
  public static Map<String, Set<String>> paths(
    ODDataModel.Definition d,
    Set<String> skipped
  ) {
    Map<String, Set<String>> out = new Map<String, Set<String>>{
      '' => new Set<String>{ 'Id' }
    };
    ODQueryPlanner.ObjectInfo root = String.isBlank(d.root)
      ? null
      : ODQueryPlanner.info(d.root);
    if (root != null && root.field('Name') != null) {
      out.get('').add('Name');
    }
    addNodes(d.nodes, '', '', out, skipped);
    return out;
  }

  private static void addNodes(
    List<ODDataModel.Node> nodes,
    String ctx,
    String prefix,
    Map<String, Set<String>> out,
    Set<String> skipped
  ) {
    if (nodes == null) {
      return;
    }
    for (ODDataModel.Node n : nodes) {
      if (String.isBlank(n.path)) {
        continue;
      }
      if (n.kind == 'parent' || n.kind == 'poly') {
        String p = prefix + n.path + '.';
        add(out, ctx, p + (n.kind == 'poly' ? 'Name' : 'Id'));
        addFields(out, ctx, p, n.fields);
        if (n.kind == 'parent') {
          addNodes(n.nodes, ctx, p, out, skipped);
        }
      } else if (n.kind == 'children') {
        String c =
          (String.isEmpty(ctx) ? '' : ctx + '.') +
          prefix +
          (String.isBlank(n.alias) ? n.path : n.alias);
        add(out, c, 'Id');
        addFields(out, c, '', n.fields);
        addNodes(n.nodes, c, '', out, skipped);
      } else if (skipped != null && String.isNotBlank(n.kind)) {
        skipped.add(n.kind);
      }
    }
  }

  private static void addFields(
    Map<String, Set<String>> out,
    String ctx,
    String prefix,
    List<Object> fields
  ) {
    if (fields == null) {
      return;
    }
    for (Object f : fields) {
      if (f instanceof String && String.isNotBlank((String) f)) {
        add(out, ctx, prefix + (String) f);
      }
    }
  }

  private static void add(
    Map<String, Set<String>> out,
    String ctx,
    String path
  ) {
    if (!out.containsKey(ctx)) {
      out.put(ctx, new Set<String>());
    }
    out.get(ctx).add(path);
  }

  /**
   * The field paths of a template version: its Word file's or its body's tags, plus the file
   * name pattern. `templateVersionId` is read in user mode; ODException when it is missing or
   * not shared. The template's object is put in `rootOut[0]`.
   */
  public static Map<String, Set<String>> versionPaths(
    Id templateVersionId,
    List<String> rootOut
  ) {
    List<Document_Template_Version__c> vs = [
      SELECT
        Body_Html__c,
        Source_Docx_Id__c,
        Template__r.Root_Object__c,
        Template__r.File_Name_Pattern__c
      FROM Document_Template_Version__c
      WHERE Id = :templateVersionId
      WITH USER_MODE
      LIMIT 1
    ];
    if (vs.isEmpty()) {
      throw new ODException(
        'Template version not found, or you don\'t have access to it.'
      );
    }
    if (rootOut != null) {
      rootOut.add(vs[0].Template__r?.Root_Object__c);
    }
    return sourcePaths(
      vs[0].Body_Html__c,
      vs[0].Source_Docx_Id__c,
      vs[0].Template__r?.File_Name_Pattern__c
    );
  }

  /** The field paths of a template body (or Word file, when set) and file name pattern. */
  public static Map<String, Set<String>> sourcePaths(
    String bodyHtml,
    String sourceDocxId,
    String fileNamePattern
  ) {
    Map<String, Set<String>> out = new Map<String, Set<String>>();
    if (String.isNotBlank(sourceDocxId)) {
      Id docId = ODDocxMerge.toDocumentId(sourceDocxId);
      Blob docx = docId == null
        ? null
        : ODDocxMerge.loadFiles(new Set<String>{ docId }).get(docId);
      if (docx != null) {
        addAll(out, ODDocxMerge.fieldPaths(docx));
      }
    } else if (String.isNotBlank(bodyHtml)) {
      addAll(out, ODTemplateCompiler.compile(bodyHtml).collectFieldPaths());
    }
    if (String.isNotBlank(fileNamePattern)) {
      ODTemplateCompiler.Template fileTpl = ODTemplateCompiler.compile(
        fileNamePattern
      );
      if (fileTpl.isValid()) {
        addAll(out, fileTpl.collectFieldPaths());
      }
    }
    return out;
  }

  public static void addAll(
    Map<String, Set<String>> target,
    Map<String, Set<String>> extra
  ) {
    for (String k : extra.keySet()) {
      if (!target.containsKey(k)) {
        target.put(k, new Set<String>());
      }
      target.get(k).addAll(extra.get(k));
    }
  }

  // ------------------------------------------------------------------ preview

  /**
   * The model's data for record `recordId` (user mode; nothing is saved). Lists are cut to
   * `maxRowsPerList` rows under each parent row (DEFAULT_ROWS_PER_LIST when null, at most
   * MAX_ROWS_PER_LIST). The SOQL of each step is returned only when `withSoql` is true.
   * ODException when the record is not of the model's object, the root object doesn't exist, or
   * the data passes the budget.
   */
  public static Preview run(
    ODDataModel.Definition d,
    Id recordId,
    Integer maxRowsPerList,
    Boolean withSoql
  ) {
    if (recordId == null) {
      throw new ODException('Choose a record to preview.');
    }
    String recordObject = String.valueOf(recordId.getSObjectType());
    if (String.isBlank(d.root) || !recordObject.equalsIgnoreCase(d.root)) {
      throw new ODException(
        WRONG_OBJECT +
          ' ' +
          recordObject +
          ', but this data model is for ' +
          d.root +
          ' records.'
      );
    }
    Integer maxRows = maxRowsPerList == null
      ? DEFAULT_ROWS_PER_LIST
      : Math.max(1, Math.min(MAX_ROWS_PER_LIST, maxRowsPerList));
    Preview p = new Preview();
    Set<String> skipped = new Set<String>();
    ODQueryPlanner.Plan plan = ODQueryPlanner.plan(
      d.root,
      paths(d, skipped),
      d
    );
    p.warnings.addAll(plan.warnings);
    if (!skipped.isEmpty()) {
      List<String> kinds = new List<String>(skipped);
      kinds.sort();
      p.warnings.add(
        'Nodes of kind ' +
          String.join(kinds, ', ') +
          ' are not loaded in this preview yet.'
      );
    }
    p.steps = steps(plan, withSoql == true);

    Integer q0 = Limits.getQueries();
    Integer r0 = Limits.getQueryRows();
    Integer h0 = Limits.getHeapSize();
    Integer c0 = Limits.getCpuTime();
    ODDataResolver.Result res;
    try {
      res = ODDataResolver.resolve(plan, new Set<Id>{ recordId });
    } catch (ODBudget.OverBudgetException e) {
      throw new ODException(TOO_LARGE + ' ' + e.getMessage());
    }
    p.warnings.addAll(res.warnings);
    Map<String, Object> rec = res.records.get(recordId);
    if (rec == null) {
      throw new ODException(NO_RECORD);
    }
    walk(d.nodes, new List<Map<String, Object>>{ rec }, '', maxRows, p.nodes);
    p.data = JSON.serialize(rec);
    p.limits.queries = Limits.getQueries() - q0;
    p.limits.rows = Limits.getQueryRows() - r0;
    p.limits.heapBytes = Math.max(0, Limits.getHeapSize() - h0);
    p.limits.cpuMs = Limits.getCpuTime() - c0;
    p.limits.queryMs = res.queryMs;
    return p;
  }

  /** The plan's steps, with their SOQL when `withSoql` is true (values stay bind variables). */
  private static List<StepInfo> steps(
    ODQueryPlanner.Plan plan,
    Boolean withSoql
  ) {
    List<StepInfo> out = new List<StepInfo>();
    Map<String, ODQueryPlanner.ChildPlan> nodes = ODQueryGraph.nodes(plan);
    Map<String, ODQueryPlanner.RerootPlan> reroots = ODQueryGraph.reroots(plan);
    for (ODQueryGraph.Step s : ODQueryGraph.compile(plan)) {
      StepInfo si = new StepInfo();
      si.step = s.id;
      si.kind = s.kind;
      si.node = s.node;
      if (withSoql) {
        List<ODQueryPlanner.ChildPlan> subs = new List<ODQueryPlanner.ChildPlan>();
        for (String k : s.subqueries) {
          if (nodes.containsKey(k)) {
            subs.add(nodes.get(k));
          }
        }
        Map<String, Object> binds = new Map<String, Object>();
        if (s.kind == ODQueryGraph.KIND_ROOT) {
          si.soql = ODQueryPlanner.rootSoql(plan, subs, binds);
        } else if (s.kind == ODQueryGraph.KIND_REROOT) {
          ODQueryPlanner.RerootPlan r = reroots.get(
            ODQueryGraph.rerootKey(s.node, s.via)
          );
          si.soql = r == null ? null : ODQueryPlanner.rerootSoql(r);
        } else if (nodes.containsKey(s.node)) {
          si.soql = ODQueryPlanner.keyedSoql(nodes.get(s.node), subs, binds);
        }
        ODQueryPlanner.takeProblems();
      }
      out.add(si);
    }
    return out;
  }

  /**
   * Counts each node's records in the resolved maps `records` (under `path`), then cuts every
   * list to `maxRows` rows per parent row.
   */
  private static void walk(
    List<ODDataModel.Node> nodes,
    List<Map<String, Object>> records,
    String path,
    Integer maxRows,
    List<NodeRows> out
  ) {
    if (nodes == null) {
      return;
    }
    for (ODDataModel.Node n : nodes) {
      if (String.isBlank(n.path)) {
        continue;
      }
      if (n.kind == 'parent' || n.kind == 'poly') {
        NodeRows nr = nodeRows(n, path + n.path);
        List<Map<String, Object>> found = new List<Map<String, Object>>();
        for (Map<String, Object> rec : records) {
          Map<String, Object> cur = rec;
          for (String seg : n.path.split('\\.')) {
            Object next = cur == null ? null : cur.get(seg.toLowerCase());
            cur = next instanceof Map<String, Object>
              ? (Map<String, Object>) next
              : null;
          }
          if (cur != null) {
            found.add(cur);
          }
        }
        nr.rows = found.size();
        out.add(nr);
        if (n.kind == 'parent') {
          walk(n.nodes, found, nr.path + '.', maxRows, out);
        }
      } else if (n.kind == 'children') {
        String name = String.isBlank(n.alias) ? n.path : n.alias;
        String key = name.toLowerCase();
        NodeRows nr = nodeRows(n, path + name);
        List<Map<String, Object>> rows = new List<Map<String, Object>>();
        for (Map<String, Object> rec : records) {
          Object listed = rec.get(key);
          if (!(listed instanceof List<Object>)) {
            continue;
          }
          List<Object> all = (List<Object>) listed;
          nr.rows += all.size();
          List<Object> kept = new List<Object>();
          for (Object row : all) {
            if (kept.size() == maxRows) {
              nr.truncated = true;
              break;
            }
            kept.add(row);
            if (row instanceof Map<String, Object>) {
              rows.add((Map<String, Object>) row);
            }
          }
          if (kept.size() < all.size()) {
            rec.put(key, kept);
          }
        }
        out.add(nr);
        walk(n.nodes, rows, nr.path + '.', maxRows, out);
      }
    }
  }

  private static NodeRows nodeRows(ODDataModel.Node n, String path) {
    NodeRows nr = new NodeRows();
    nr.nodeId = n.id;
    nr.path = path;
    return nr;
  }

  // ------------------------------------------------------------------ budget

  /**
   * The data budget of the model for `recordCount` records, when generating in the foreground:
   * for the fields template version `templateVersionId` uses, or (null) for the model's own
   * fields. ODException when the template is for another object.
   */
  public static ODBudget.Estimate estimate(
    ODDataModel.Definition d,
    Id templateVersionId,
    Integer recordCount
  ) {
    Map<String, Set<String>> fieldPaths;
    if (templateVersionId == null) {
      fieldPaths = paths(d, null);
    } else {
      List<String> root = new List<String>();
      fieldPaths = versionPaths(templateVersionId, root);
      if (root.isEmpty() || !d.root.equalsIgnoreCase(root[0])) {
        throw new ODException(
          'The template is for ' +
            (root.isEmpty() ? '' : root[0]) +
            ' records, but this data model is for ' +
            d.root +
            '.'
        );
      }
    }
    return ODBudget.estimate(
      ODQueryPlanner.plan(d.root, fieldPaths, d),
      recordCount,
      false
    );
  }

  /**
   * The field warnings template version `templateVersionId` would have with model `d`: the
   * planner's warnings for its fields. Empty when it is for another object.
   */
  public static List<String> fieldWarnings(
    ODDataModel.Definition d,
    Id templateVersionId
  ) {
    List<String> root = new List<String>();
    Map<String, Set<String>> fieldPaths = versionPaths(templateVersionId, root);
    if (root.isEmpty() || !d.root.equalsIgnoreCase(root[0])) {
      return new List<String>();
    }
    return ODQueryPlanner.plan(d.root, fieldPaths, d).warnings;
  }
}
