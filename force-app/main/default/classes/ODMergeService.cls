/**
 * Merges a template version (or an unsaved draft) with a record and returns a full HTML
 * document ready for any renderer, plus the file name, page options, warnings and timings.
 *
 * mergeShared merges several sources of the same root object (a document pack, or a document
 * plus its email subject and body) with one query plan and one query set.
 */
public with sharing class ODMergeService {
  public static final String DEFAULT_FILE_NAME_PATTERN = '{{Name}}';
  public static final String FORMAT_PDF = 'PDF';
  public static final String FORMAT_DOCX = 'DOCX';
  /** Document_Template__c.Template_Type__c values. */
  public static final String TEMPLATE_TYPE_HTML = 'HTML';
  public static final String TEMPLATE_TYPE_WORD = 'Word';
  private static final Pattern TAGS = Pattern.compile('<[^>]*>');
  private static final Pattern UNSAFE_FILE_CHARS = Pattern.compile(
    '[\\\\/:*?"<>|\\u0000-\\u001F]'
  );
  private static final Pattern STYLE_CLOSE = Pattern.compile('(?i)</style');

  public class MergeResult {
    @AuraEnabled
    public String html;
    @AuraEnabled
    public String fileName;
    /** PDF or DOCX: the template's output format (fileName ends with the matching extension). */
    @AuraEnabled
    public String outputFormat;
    @AuraEnabled
    public String pageSize;
    @AuraEnabled
    public String orientation;
    @AuraEnabled
    public Decimal marginMm;
    @AuraEnabled
    public List<String> warnings;
    @AuraEnabled
    public Integer queryMs;
    @AuraEnabled
    public Integer mergeMs;
    @AuraEnabled
    public Integer cpuMs;
    @AuraEnabled
    public Integer heapBytes;
    /** The template this part came from (packs). */
    @AuraEnabled
    public String templateName;
    /** True when the body or file name pattern uses $Now or $Today, so the output changes with time. */
    public Boolean timeBased = false;
    /** Drafts only: the query plan used, as JSON, to pass back to mergeDraft on the next preview. */
    @AuraEnabled
    public String plan;
    /**
     * The start of `html` up to and including the opening tag of the template CSS element, so
     * html = pageHead + the template CSS with every "</style" written "<\/style" (blank CSS:
     * nothing) + '</style></head><body>' + the merged body + '</body></html>'. Template Studio
     * uses it to redraw a CSS edit from the last merge without calling Apex.
     */
    @AuraEnabled
    public String pageHead;
    /** Text the renderer draws diagonally on every page (set by ODGenerationService), or null. */
    @AuraEnabled
    public String watermark;
  }

  /** Everything needed to merge: template source plus page options. */
  public class Source {
    public String bodyHtml;
    public String css;
    public String rootObject;
    public String pageSize = 'A4';
    public String orientation = 'Portrait';
    public Decimal marginMm = 20;
    public String fileNamePattern;
    public String outputFormat = FORMAT_PDF;
    public String cacheKey;
    public ODQueryPlanner.Plan plan;
    public Id versionId;
    public Id templateId;
    public String templateName;
    public String preferredRenderer;
    public String emailSubject;
    public String emailBody;
    /**
     * The plan came from the caller (a draft preview), not from a published version: it is used
     * only when it was planned for this root object and covers every field path, and it is
     * returned on MergeResult.plan.
     */
    public Boolean callerPlan = false;
    /** The data model version pinned at publish (Data_Model_Version__c), or null. */
    public Id modelVersionId;
  }

  /** Result of mergeShared: per record, one MergeResult per source (in order) and the merged texts. */
  public class Shared {
    public Map<Id, List<MergeResult>> parts = new Map<Id, List<MergeResult>>();
    public Map<Id, Map<String, String>> texts = new Map<Id, Map<String, String>>();
    /**
     * Records not merged because a required data model node failed for them (ODDataResolver,
     * DATA_REQUIRED_MISSING), with why. They have no `parts`.
     */
    public Map<Id, ODDataResolver.Failure> failures = new Map<Id, ODDataResolver.Failure>();
  }

  /**
   * Throws ODDataResolver.DataException (code and message of the failure) when `recordId`
   * failed a required data model node in `s`.
   */
  public static void throwIfFailed(Shared s, Id recordId) {
    ODDataResolver.Failure f = s == null ? null : s.failures.get(recordId);
    if (f != null) {
      ODDataResolver.DataException e = new ODDataResolver.DataException(
        f.message
      );
      e.code = f.code;
      throw e;
    }
  }

  // ------------------------------------------------------------------ contract API

  public static MergeResult mergeVersion(Id templateVersionId, Id recordId) {
    Source src = loadVersion(templateVersionId);
    return single(src, recordId);
  }

  public static MergeResult mergeDraft(
    String bodyHtml,
    String css,
    String rootObject,
    Id recordId
  ) {
    return mergeDraft(bodyHtml, css, rootObject, recordId, null);
  }

  /**
   * As above, reusing `plan` (MergeResult.plan from an earlier preview) while it was planned for
   * the same root object, reported no field warnings and covers the draft's field paths;
   * otherwise the draft is planned again. The query runs in user mode either way. The result carries the plan used.
   */
  public static MergeResult mergeDraft(
    String bodyHtml,
    String css,
    String rootObject,
    Id recordId,
    String plan
  ) {
    Source src = new Source();
    src.bodyHtml = bodyHtml;
    src.css = css;
    src.rootObject = rootObject;
    src.callerPlan = true;
    if (String.isNotBlank(plan)) {
      try {
        src.plan = (ODQueryPlanner.Plan) JSON.deserialize(
          plan,
          ODQueryPlanner.Plan.class
        );
      } catch (Exception e) {
        src.plan = null;
      }
    }
    return single(src, recordId);
  }

  // ------------------------------------------------------------------ bulk API

  /** Loads a template version (user mode) as a merge source. */
  public static Source loadVersion(Id templateVersionId) {
    Source src = loadVersions(new Set<Id>{ templateVersionId })
      .get(templateVersionId);
    if (src == null) {
      throw new ODException(
        'Template version not found, or you don\'t have access to it.'
      );
    }
    return src;
  }

  /** Loads several template versions (user mode, one query). Missing or inaccessible ones are left out. */
  public static Map<Id, Source> loadVersions(Set<Id> templateVersionIds) {
    Map<Id, Source> out = new Map<Id, Source>();
    if (templateVersionIds == null || templateVersionIds.isEmpty()) {
      return out;
    }
    for (Document_Template_Version__c v : [
      SELECT
        Id,
        Body_Html__c,
        Css__c,
        Query_Tree__c,
        Data_Model_Version__c,
        SystemModstamp,
        Template__c,
        Template__r.Name,
        Template__r.Root_Object__c,
        Template__r.Page_Size__c,
        Template__r.Orientation__c,
        Template__r.Margin_mm__c,
        Template__r.File_Name_Pattern__c,
        Template__r.Preferred_Renderer__c,
        Template__r.Output_Format__c,
        Template__r.Email_Subject__c,
        Template__r.Email_Body__c
      FROM Document_Template_Version__c
      WHERE Id IN :templateVersionIds
      WITH USER_MODE
    ]) {
      out.put(v.Id, toSource(v));
    }
    return out;
  }

  private static Source toSource(Document_Template_Version__c v) {
    Source src = new Source();
    src.versionId = v.Id;
    src.templateId = v.Template__c;
    src.templateName = v.Template__r.Name;
    src.bodyHtml = v.Body_Html__c;
    src.css = v.Css__c;
    src.rootObject = v.Template__r.Root_Object__c;
    src.pageSize = String.isBlank(v.Template__r.Page_Size__c)
      ? 'A4'
      : v.Template__r.Page_Size__c;
    src.orientation = String.isBlank(v.Template__r.Orientation__c)
      ? 'Portrait'
      : v.Template__r.Orientation__c;
    src.marginMm = v.Template__r.Margin_mm__c == null
      ? 20
      : v.Template__r.Margin_mm__c;
    src.fileNamePattern = v.Template__r.File_Name_Pattern__c;
    src.preferredRenderer = v.Template__r.Preferred_Renderer__c;
    src.outputFormat = normaliseFormat(v.Template__r.Output_Format__c);
    src.emailSubject = v.Template__r.Email_Subject__c;
    src.emailBody = v.Template__r.Email_Body__c;
    src.modelVersionId = v.Data_Model_Version__c;
    src.cacheKey =
      String.valueOf(v.Id) + String.valueOf(v.SystemModstamp.getTime());
    if (String.isNotBlank(v.Query_Tree__c)) {
      try {
        src.plan = (ODQueryPlanner.Plan) JSON.deserialize(
          v.Query_Tree__c,
          ODQueryPlanner.Plan.class
        );
      } catch (Exception e) {
        src.plan = null;
      }
    }
    return src;
  }

  /**
   * Merges one source with many records of its root object (one query set for all).
   * Records that don't exist or that the user can't see are missing from the result map.
   */
  public static Map<Id, MergeResult> mergeMany(Source src, List<Id> recordIds) {
    Shared s = mergeShared(new List<Source>{ src }, recordIds, null, null);
    Map<Id, MergeResult> results = new Map<Id, MergeResult>();
    for (Id rid : s.parts.keySet()) {
      results.put(rid, s.parts.get(rid)[0]);
    }
    return results;
  }

  private class Compiled {
    Source src;
    ODTemplateCompiler.Template body;
    ODTemplateCompiler.Template fileTpl;
    List<String> warnings = new List<String>();
    String pageHead;
    String head;
    /** The body or file name pattern uses $Now or $Today. */
    Boolean timeBased = false;
    Boolean usesBlocks = false;
    /** The source's body with its content blocks in place (src.bodyHtml when it has none). */
    String bodyHtml;
  }

  /**
   * Merges several sources of the same root object with many records, from one query plan and
   * one query set. `plainTexts` (merged without HTML escaping, for subjects and file names) and
   * `htmlTexts` (escaped, for email bodies) are extra snippets merged against the same records;
   * their results are in Shared.texts under the same keys. A snippet with template errors is
   * returned unmerged.
   */
  public static Shared mergeShared(
    List<Source> srcs,
    List<Id> recordIds,
    Map<String, String> plainTexts,
    Map<String, String> htmlTexts
  ) {
    return mergeShared(srcs, recordIds, plainTexts, htmlTexts, null);
  }

  /**
   * As above, formatting dates, numbers, currency and percentages for `locale` and setting
   * {{$Locale}} and {{$Language}} from it. Null means the running user's locale.
   */
  public static Shared mergeShared(
    List<Source> srcs,
    List<Id> recordIds,
    Map<String, String> plainTexts,
    Map<String, String> htmlTexts,
    ODLocale locale
  ) {
    Integer cpu0 = Limits.getCpuTime();
    Long t0 = System.currentTimeMillis();
    if (srcs == null || srcs.isEmpty()) {
      throw new ODException('Nothing to merge.');
    }
    String rootObject = srcs[0].rootObject;
    if (String.isBlank(rootObject)) {
      throw new ODException('The template has no root object.');
    }
    Map<String, Set<String>> paths = new Map<String, Set<String>>{
      '' => new Set<String>()
    };
    Set<String> used = new Set<String>();
    List<Compiled> compiled = new List<Compiled>();
    for (Source src : srcs) {
      if (!rootObject.equalsIgnoreCase(src.rootObject)) {
        throw new ODException(
          'Template "' +
            src.templateName +
            '" is for ' +
            src.rootObject +
            ' records, not ' +
            rootObject +
            '.'
        );
      }
      Compiled c = compileSource(src, srcs.size() > 1);
      addPaths(paths, c.body.collectFieldPaths());
      addPaths(paths, c.fileTpl.collectFieldPaths());
      used.addAll(c.body.globals);
      used.addAll(c.fileTpl.globals);
      c.timeBased =
        c.body.globals.contains('now') ||
        c.body.globals.contains('today') ||
        c.fileTpl.globals.contains('now') ||
        c.fileTpl.globals.contains('today');
      compiled.add(c);
    }
    Map<String, ODTemplateCompiler.Template> plainTpls = compileTexts(
      plainTexts,
      paths,
      used
    );
    Map<String, ODTemplateCompiler.Template> htmlTpls = compileTexts(
      htmlTexts,
      paths,
      used
    );
    // The file name pattern is on the template, so it can change after publish: the stored plan
    // is only used while it still covers the pattern's fields. A caller's plan (draft preview)
    // must cover every field path of the draft. Both must use only plain names, as the planner
    // writes them; any other plan is planned again.
    Boolean callerPlan = srcs.size() == 1 && srcs[0].callerPlan == true;
    Boolean storedPlan =
      srcs.size() == 1 &&
      srcs[0].plan != null &&
      plainTpls.isEmpty() &&
      htmlTpls.isEmpty() &&
      !compiled[0].usesBlocks &&
      (callerPlan
        ? draftPlanCovers(srcs[0].plan, rootObject, paths)
        : plainNames(
            srcs[0].plan.fields,
            srcs[0].plan.children,
            srcs[0].plan.reroots,
            0
          ) &&
          plainQueries(srcs[0].plan.queries) &&
          planCovers(srcs[0].plan, rootObject, compiled[0].fileTpl));
    // A template pinned to a data model version is planned again from that version. Sources
    // merged together share one plan, so they share a model only when all are pinned to the same
    // version.
    Id modelVersionId = sharedModelVersion(srcs);
    ODQueryPlanner.Plan plan = storedPlan
      ? srcs[0].plan
      : ODQueryPlanner.plan(
          rootObject,
          paths,
          ODDataModel.pinned(modelVersionId)
        );
    Set<Id> ids = new Set<Id>();
    for (Id rid : recordIds) {
      if (rid != null) {
        ids.add(rid);
      }
    }
    ODDataResolver.Result data;
    try {
      data = ODDataResolver.resolve(plan, ids);
    } catch (QueryException e) {
      if (!storedPlan) {
        throw e;
      }
      // Stored plan is stale (schema changed since publish): plan again, from the same pinned
      // data model version.
      plan = ODQueryPlanner.plan(
        rootObject,
        paths,
        ODDataModel.pinned(modelVersionId)
      );
      data = ODDataResolver.resolve(plan, ids);
    }
    String planJson = callerPlan ? JSON.serialize(plan) : null;
    Integer parts = srcs.size();
    Integer n = Math.max(1, data.records.size());
    Long setupMs = System.currentTimeMillis() - t0 - data.queryMs;
    Integer setupCpu = Limits.getCpuTime() - cpu0;
    Integer share = n * parts;

    Map<String, Object> globals = ODMergeEngine.defaultGlobals(used, locale);
    ODMergeEngine.Options htmlOpts = new ODMergeEngine.Options();
    ODMergeEngine.Options plainOpts = new ODMergeEngine.Options();
    plainOpts.escape = false;
    htmlOpts.locale = locale;
    plainOpts.locale = locale;
    for (Compiled c : compiled) {
      c.pageHead = pageHead(c.src, c.bodyHtml);
      c.head = c.pageHead + templateCss(c.src.css) + '</style></head><body>';
    }

    Shared out = new Shared();
    out.failures.putAll(data.failures);
    for (Id rid : data.records.keySet()) {
      Map<String, Object> rec = data.records.get(rid);
      if (used.contains('record')) {
        globals.put('record', recordGlobal(rid, plan.objectName));
      }
      if (used.contains(ODTemplateCompiler.DATA_GLOBAL)) {
        globals.put(ODTemplateCompiler.DATA_GLOBAL, dataGlobal(data, rid));
      }
      List<MergeResult> recParts = new List<MergeResult>();
      for (Compiled c : compiled) {
        Integer c0 = Limits.getCpuTime();
        Long m0 = System.currentTimeMillis();
        ODMergeEngine.Output o = ODMergeEngine.render(
          c.body,
          rec,
          globals,
          htmlOpts
        );
        ODMergeEngine.Output fn = ODMergeEngine.render(
          c.fileTpl,
          rec,
          globals,
          plainOpts
        );
        MergeResult r = new MergeResult();
        r.html = c.head + o.html + '</body></html>';
        r.outputFormat = c.src.outputFormat;
        r.fileName = safeFileName(fn.html, c.src.outputFormat);
        r.templateName = c.src.templateName;
        r.timeBased = c.timeBased;
        r.pageHead = c.pageHead;
        r.pageSize = c.src.pageSize;
        r.orientation = c.src.orientation;
        r.marginMm = c.src.marginMm;
        r.warnings = new List<String>();
        r.warnings.addAll(c.warnings);
        r.warnings.addAll(plan.warnings);
        r.warnings.addAll(data.warnings);
        // Record data comes from SObjects, so the engine only reports $ variables and
        // helper problems here; invalid fields were already reported by the planner.
        r.warnings.addAll(o.warnings);
        r.plan = planJson;
        r.queryMs = data.queryMs / share;
        r.mergeMs = (Integer) ((System.currentTimeMillis() - m0) +
        setupMs / share);
        r.cpuMs = (Limits.getCpuTime() - c0) + setupCpu / share;
        recParts.add(r);
      }
      out.parts.put(rid, recParts);
      if (!plainTpls.isEmpty() || !htmlTpls.isEmpty()) {
        Map<String, String> texts = new Map<String, String>();
        renderTexts(plainTpls, plainTexts, rec, globals, plainOpts, texts);
        renderTexts(htmlTpls, htmlTexts, rec, globals, htmlOpts, texts);
        out.texts.put(rid, texts);
      }
    }
    Integer heap = Limits.getHeapSize();
    for (List<MergeResult> rs : out.parts.values()) {
      for (MergeResult r : rs) {
        r.heapBytes = heap;
      }
    }
    return out;
  }

  /**
   * The data model version every source is pinned to, or null when none is or they are pinned to
   * different versions. Its definition is read (ODDataModel.pinned) only when a plan is made.
   */
  private static Id sharedModelVersion(List<Source> srcs) {
    Id versionId = srcs[0].modelVersionId;
    for (Source src : srcs) {
      if (src.modelVersionId != versionId) {
        return null;
      }
    }
    return versionId;
  }

  private static Compiled compileSource(Source src, Boolean named) {
    Compiled c = new Compiled();
    c.src = src;
    String prefix = named && String.isNotBlank(src.templateName)
      ? 'Template "' + src.templateName + '": '
      : '';
    c.bodyHtml = src.bodyHtml;
    c.body = ODTemplateCompiler.compileCached(src.cacheKey, src.bodyHtml);
    if (!c.body.isValid()) {
      throw new ODException(
        prefix + 'The template has errors. ' + c.body.errors[0].toString()
      );
    }
    if (!c.body.includes.isEmpty()) {
      // Content blocks: merge the template with each block's published markup in place. A block
      // can change after this version was published, so problems are warnings here.
      ODContentBlocks.Expansion ex = ODContentBlocks.expand(
        src.bodyHtml,
        c.body,
        null
      );
      for (ODTemplateCompiler.TemplateError e : ex.errors) {
        c.warnings.add(prefix + e.toString());
      }
      c.body = ODTemplateCompiler.compileCached(
        hashKey('bk', src.cacheKey, ex.key),
        ex.body
      );
      if (!c.body.isValid()) {
        throw new ODException(
          prefix +
            'The template has errors with its content blocks. ' +
            c.body.errors[0].toString()
        );
      }
      c.usesBlocks = true;
      c.bodyHtml = ex.body;
    }
    String pattern = String.isBlank(src.fileNamePattern)
      ? DEFAULT_FILE_NAME_PATTERN
      : src.fileNamePattern;
    c.fileTpl = ODTemplateCompiler.compileCached(
      fileNameCacheKey(src.cacheKey, pattern),
      pattern
    );
    if (!c.fileTpl.isValid()) {
      c.warnings.add(
        'The file name pattern has errors, so {{Name}} was used. ' +
        c.fileTpl.errors[0].toString()
      );
      c.fileTpl = ODTemplateCompiler.compile(DEFAULT_FILE_NAME_PATTERN);
    }
    return c;
  }

  /**
   * Compile cache key of a file name pattern: 'fn' plus a hash of the version's key and the pattern
   * text. The pattern is a template setting, so editing it doesn't change the version's key. Kept
   * short so the Platform Cache key stays within 50 characters (160 bits of SHA-256).
   */
  @TestVisible
  private static String fileNameCacheKey(String versionKey, String pattern) {
    return hashKey('fn', versionKey, pattern);
  }

  /** `prefix` plus 40 hex characters of SHA-256 of the version's key and `text`; null without a key. */
  private static String hashKey(String prefix, String versionKey, String text) {
    if (versionKey == null) {
      return null;
    }
    return prefix +
      EncodingUtil.convertToHex(
          Crypto.generateDigest(
            'SHA-256',
            Blob.valueOf(versionKey + '\n' + (text == null ? '' : text))
          )
        )
        .left(40);
  }

  /**
   * True when a stored plan (built at publish) queries every field the file name pattern uses,
   * or already reported it as invalid. Plain root fields are checked by name without describes;
   * anything else is planned on its own and compared.
   */
  @TestVisible
  private static Boolean planCovers(
    ODQueryPlanner.Plan stored,
    String rootObject,
    ODTemplateCompiler.Template fileTpl
  ) {
    Set<String> known = lowerSet(stored.fields);
    known.addAll(lowerSet(stored.invalidPaths));
    Map<String, Set<String>> fnPaths = fileTpl.collectFieldPaths();
    // $Data fields the stored plan already loads, by name.
    for (String ctx : new List<String>(fnPaths.keySet())) {
      if (
        ODQueryPlanner.isDataContext(ctx) &&
        queryLoads(stored.queries, ctx, fnPaths.get(ctx))
      ) {
        fnPaths.remove(ctx);
      }
    }
    Boolean simple = true;
    for (String ctx : fnPaths.keySet()) {
      Set<String> ps = fnPaths.get(ctx);
      if (String.isNotEmpty(ctx)) {
        simple = false;
        break;
      }
      if (!known.containsAll(lowerSet(new List<String>(ps)))) {
        simple = false;
        break;
      }
    }
    if (simple) {
      return true;
    }
    ODQueryPlanner.Plan fn = ODQueryPlanner.plan(rootObject, fnPaths);
    return known.containsAll(lowerSet(fn.invalidPaths)) &&
      coversPolys(stored.polys, fn.polys) &&
      coversFields(
        stored.fields,
        stored.children,
        stored.reroots,
        fn.fields,
        fn.children,
        fn.reroots
      );
  }

  /** True when a stored $Data name for context `ctx` ($Data.Terms) loads every path, by name. */
  private static Boolean queryLoads(
    List<ODQueryPlanner.QueryPlan> queries,
    String ctx,
    Set<String> paths
  ) {
    String key = ctx.substring(ODTemplateCompiler.DATA_CONTEXT.length())
      .toLowerCase();
    for (
      ODQueryPlanner.QueryPlan q : queries == null
        ? new List<ODQueryPlanner.QueryPlan>()
        : queries
    ) {
      if (q != null && key.equals(q.key)) {
        return lowerSet(q.fields)
          .containsAll(lowerSet(new List<String>(paths)));
      }
    }
    return false;
  }

  private static final Pattern PLAN_NAME = Pattern.compile(
    '[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*){0,5}'
  );
  /** A re-root's path: exactly ODQueryPlanner.SOQL_HOPS relationship names. */
  private static final Pattern REROOT_PATH = Pattern.compile(
    '[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*){4}'
  );
  /**
   * A node's first re-root path: SOQL_HOPS relationship names, or one fewer on a node fetched as
   * a subquery.
   */
  private static final Pattern FIRST_REROOT_PATH = Pattern.compile(
    '[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*){3,4}'
  );
  /** The lookups before a list: at most ODQueryPlanner.MAX_PARENT_HOPS relationship names. */
  private static final Pattern VIA_NAME = Pattern.compile(
    '[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*){0,49}'
  );

  /**
   * True when a plan the caller passed back (draft preview) is for `rootObject`, reported no
   * invalid field paths or loops, and loads every field path in `paths`. A plan with warnings is
   * never reused: the field or loop it reported may exist, or be readable, by now. Checked by name
   * only, without describes: a path the planner rewrites (such as {{Account}} to Account.Name) is
   * not covered, so the draft is planned again. Names in the plan must be plain field and object
   * names, as the planner writes them; a malformed plan is planned again.
   */
  @TestVisible
  private static Boolean draftPlanCovers(
    ODQueryPlanner.Plan p,
    String rootObject,
    Map<String, Set<String>> paths
  ) {
    if (
      p == null ||
      String.isBlank(rootObject) ||
      p.objectName == null ||
      !p.objectName.equalsIgnoreCase(rootObject) ||
      (p.warnings != null && !p.warnings.isEmpty()) ||
      (p.pathWarnings != null && !p.pathWarnings.isEmpty()) ||
      hasPolys(p.polys) ||
      hasModelLists(p.children) ||
      (p.queries != null && !p.queries.isEmpty()) ||
      !plainNames(p.fields, p.children, p.reroots, 0)
    ) {
      return false;
    }
    Map<String, ODQueryPlanner.ChildPlan> nodes = ODQueryGraph.nodes(p);
    for (String ctx : paths.keySet()) {
      List<String> have = p.fields;
      if (String.isNotEmpty(ctx)) {
        ODQueryPlanner.ChildPlan c = nodes.get(ctx.toLowerCase());
        if (c == null) {
          return false;
        }
        have = c.fields;
      }
      Set<String> loaded = lowerSet(have);
      for (String path : paths.get(ctx)) {
        if (String.isNotBlank(path) && !loaded.contains(path.toLowerCase())) {
          return false;
        }
      }
    }
    p.warnings = new List<String>();
    p.invalidPaths = new List<String>();
    p.pathWarnings = new List<ODQueryPlanner.PathWarning>();
    return true;
  }

  /**
   * True when every name the SOQL is built from (and every lookup path a list hangs off) is a
   * plain (dotted) API name, at most
   * ODQueryPlanner.MAX_LOOP_DEPTH loop levels, with no null lists or entries. A plan with a
   * polymorphic lookup loaded with TYPEOF is never reused from a caller: it is planned again.
   */
  private static Boolean plainNames(
    List<String> fields,
    List<ODQueryPlanner.ChildPlan> children,
    List<ODQueryPlanner.RerootPlan> reroots,
    Integer level
  ) {
    if (!plainFields(fields) || !plainReroots(reroots, 0, '')) {
      return false;
    }
    if (children == null) {
      return false;
    }
    if (children.isEmpty()) {
      return true;
    }
    if (level >= ODQueryPlanner.MAX_LOOP_DEPTH) {
      return false;
    }
    for (ODQueryPlanner.ChildPlan c : children) {
      if (
        c == null ||
        c.relationshipName == null ||
        (c.via != null && !VIA_NAME.matcher(c.via).matches()) ||
        (c.alias != null && !PLAN_NAME.matcher(c.alias).matches()) ||
        !((c.via == null ? '' : c.via + '.') +
          (c.alias == null ? c.relationshipName : c.alias))
          .toLowerCase()
          .equals(c.key) ||
        !PLAN_NAME.matcher(c.relationshipName).matches() ||
        c.objectName == null ||
        !PLAN_NAME.matcher(c.objectName).matches() ||
        c.parentField == null ||
        !PLAN_NAME.matcher(c.parentField).matches() ||
        hasPolys(c.polys) ||
        !plainNames(c.fields, c.children, c.reroots, level + 1)
      ) {
        return false;
      }
    }
    return true;
  }

  /**
   * True when every $Data name of a stored plan is one ODQueryGraph.compile gives a step, with
   * plain fields and re-roots and no TYPEOF lookups (a plan with them is planned again). Its
   * filter and sort are checked again when the query is built.
   */
  private static Boolean plainQueries(List<ODQueryPlanner.QueryPlan> queries) {
    if (queries == null) {
      return true;
    }
    for (ODQueryPlanner.QueryPlan q : queries) {
      if (
        q == null ||
        q.alias == null ||
        !q.alias.toLowerCase().equals(q.key) ||
        !PLAN_NAME.matcher(q.alias).matches() ||
        q.alias.contains('.') ||
        q.objectName == null ||
        !PLAN_NAME.matcher(q.objectName).matches() ||
        q.objectName.contains('.') ||
        !plainFields(q.fields) ||
        hasPolys(q.polys) ||
        !plainReroots(q.reroots, 0, '')
      ) {
        return false;
      }
    }
    return true;
  }

  private static Boolean hasPolys(List<ODQueryPlanner.PolyPlan> polys) {
    return polys != null && !polys.isEmpty();
  }

  /**
   * True when a list (at any level) has data model settings: alias, filter, sort or limit. A
   * caller's plan never carries them (a draft is planned with its model on the server).
   */
  private static Boolean hasModelLists(
    List<ODQueryPlanner.ChildPlan> children
  ) {
    if (children == null) {
      return false;
    }
    for (ODQueryPlanner.ChildPlan c : children) {
      if (
        c != null &&
        (c.alias != null ||
        c.filter != null ||
        c.sortBy != null ||
        c.rowLimit != null ||
        hasModelLists(c.children))
      ) {
        return true;
      }
    }
    return false;
  }

  private static Boolean plainFields(List<String> fields) {
    if (fields == null || fields.isEmpty()) {
      return false;
    }
    for (String f : fields) {
      if (f == null || !PLAN_NAME.matcher(f).matches()) {
        return false;
      }
    }
    return true;
  }

  /**
   * True when every re-root (and those below it) is one ODQueryGraph.compile gives a step: at
   * most ODQueryGraph.MAX_REROOT_DEPTH deep and in range (rerootInRange of the lookups to its
   * records, `prefix` being the lowercase path to the re-root above), with a plain path of
   * SOQL_HOPS relationship names (a node's first re-root may have one fewer, as on a node fetched
   * as a subquery), a matching key, a plain object name and fields. A null list is an empty one
   * (plans stored before re-roots).
   */
  private static Boolean plainReroots(
    List<ODQueryPlanner.RerootPlan> reroots,
    Integer depth,
    String prefix
  ) {
    if (reroots == null || reroots.isEmpty()) {
      return true;
    }
    if (depth >= ODQueryGraph.MAX_REROOT_DEPTH) {
      return false;
    }
    Pattern plainPath = depth == 0 ? FIRST_REROOT_PATH : REROOT_PATH;
    for (ODQueryPlanner.RerootPlan r : reroots) {
      if (
        r == null ||
        r.path == null ||
        !plainPath.matcher(r.path).matches() ||
        !r.path.toLowerCase().equals(r.key) ||
        !ODQueryGraph.rerootInRange(prefix + r.key) ||
        r.objectName == null ||
        !PLAN_NAME.matcher(r.objectName).matches() ||
        !plainFields(r.fields) ||
        hasPolys(r.polys) ||
        !plainReroots(r.reroots, depth + 1, prefix + r.key + '.')
      ) {
        return false;
      }
    }
    return true;
  }

  /**
   * True when `have` loads every polymorphic lookup in `need` with every WHEN branch and field
   * (and their re-roots) and every ELSE field.
   */
  private static Boolean coversPolys(
    List<ODQueryPlanner.PolyPlan> have,
    List<ODQueryPlanner.PolyPlan> need
  ) {
    if (need == null || need.isEmpty()) {
      return true;
    }
    Map<String, ODQueryPlanner.PolyPlan> byKey = new Map<String, ODQueryPlanner.PolyPlan>();
    for (
      ODQueryPlanner.PolyPlan h : have == null
        ? new List<ODQueryPlanner.PolyPlan>()
        : have
    ) {
      byKey.put(h.key, h);
    }
    for (ODQueryPlanner.PolyPlan n : need) {
      ODQueryPlanner.PolyPlan h = byKey.get(n.key);
      if (
        h == null || !lowerSet(h.elseFields).containsAll(lowerSet(n.elseFields))
      ) {
        return false;
      }
      Map<String, ODQueryPlanner.TypePlan> types = new Map<String, ODQueryPlanner.TypePlan>();
      for (ODQueryPlanner.TypePlan t : h.types) {
        types.put(t.objectName.toLowerCase(), t);
      }
      for (ODQueryPlanner.TypePlan t : n.types) {
        ODQueryPlanner.TypePlan ht = types.get(t.objectName.toLowerCase());
        if (
          ht == null ||
          !lowerSet(ht.fields).containsAll(lowerSet(t.fields)) ||
          !coversReroots(ht.reroots, t.reroots)
        ) {
          return false;
        }
      }
    }
    return true;
  }

  private static Boolean coversReroots(
    List<ODQueryPlanner.RerootPlan> have,
    List<ODQueryPlanner.RerootPlan> need
  ) {
    if (need == null || need.isEmpty()) {
      return true;
    }
    Map<String, ODQueryPlanner.RerootPlan> byKey = new Map<String, ODQueryPlanner.RerootPlan>();
    if (have != null) {
      for (ODQueryPlanner.RerootPlan r : have) {
        byKey.put(r.key, r);
      }
    }
    for (ODQueryPlanner.RerootPlan n : need) {
      ODQueryPlanner.RerootPlan h = byKey.get(n.key);
      if (
        h == null ||
        !coversPolys(h.polys, n.polys) ||
        !lowerSet(h.fields).containsAll(lowerSet(n.fields)) ||
        !coversReroots(h.reroots, n.reroots)
      ) {
        return false;
      }
    }
    return true;
  }

  private static Boolean coversFields(
    List<String> haveFields,
    List<ODQueryPlanner.ChildPlan> haveChildren,
    List<ODQueryPlanner.RerootPlan> haveReroots,
    List<String> needFields,
    List<ODQueryPlanner.ChildPlan> needChildren,
    List<ODQueryPlanner.RerootPlan> needReroots
  ) {
    if (
      !lowerSet(haveFields).containsAll(lowerSet(needFields)) ||
      !coversReroots(haveReroots, needReroots)
    ) {
      return false;
    }
    Map<String, ODQueryPlanner.ChildPlan> byKey = new Map<String, ODQueryPlanner.ChildPlan>();
    if (haveChildren != null) {
      for (ODQueryPlanner.ChildPlan c : haveChildren) {
        byKey.put(c.key, c);
      }
    }
    for (ODQueryPlanner.ChildPlan need : needChildren) {
      ODQueryPlanner.ChildPlan have = byKey.get(need.key);
      if (
        have == null ||
        !coversPolys(have.polys, need.polys) ||
        !coversFields(
          have.fields,
          have.children,
          have.reroots,
          need.fields,
          need.children,
          need.reroots
        )
      ) {
        return false;
      }
    }
    return true;
  }

  private static Set<String> lowerSet(List<String> values) {
    Set<String> out = new Set<String>();
    if (values != null) {
      for (String v : values) {
        out.add(v == null ? null : v.toLowerCase());
      }
    }
    return out;
  }

  private static Map<String, ODTemplateCompiler.Template> compileTexts(
    Map<String, String> texts,
    Map<String, Set<String>> paths,
    Set<String> used
  ) {
    Map<String, ODTemplateCompiler.Template> out = new Map<String, ODTemplateCompiler.Template>();
    if (texts == null) {
      return out;
    }
    for (String k : texts.keySet()) {
      String t = texts.get(k);
      if (String.isBlank(t) || !t.contains('{{')) {
        out.put(k, null);
        continue;
      }
      ODTemplateCompiler.Template tpl = ODTemplateCompiler.compile(t);
      if (!tpl.isValid()) {
        out.put(k, null);
        continue;
      }
      addPaths(paths, tpl.collectFieldPaths());
      used.addAll(tpl.globals);
      out.put(k, tpl);
    }
    return out;
  }

  private static void renderTexts(
    Map<String, ODTemplateCompiler.Template> tpls,
    Map<String, String> raw,
    Map<String, Object> rec,
    Map<String, Object> globals,
    ODMergeEngine.Options opts,
    Map<String, String> out
  ) {
    for (String k : tpls.keySet()) {
      ODTemplateCompiler.Template t = tpls.get(k);
      out.put(
        k,
        t == null
          ? raw.get(k)
          : ODMergeEngine.render(t, rec, globals, opts).html
      );
    }
  }

  private static void addPaths(
    Map<String, Set<String>> target,
    Map<String, Set<String>> more
  ) {
    for (String ctx : more.keySet()) {
      Set<String> s = target.get(ctx);
      if (s == null) {
        target.put(ctx, new Set<String>(more.get(ctx)));
      } else {
        s.addAll(more.get(ctx));
      }
    }
  }

  private static MergeResult single(Source src, Id recordId) {
    if (recordId == null) {
      throw new ODException('Choose a record to merge.');
    }
    String recordType = String.valueOf(recordId.getSObjectType());
    if (
      String.isNotBlank(src.rootObject) &&
      !recordType.equalsIgnoreCase(src.rootObject)
    ) {
      throw new ODException(
        'This template is for ' +
          src.rootObject +
          ' records, not ' +
          recordType +
          '.'
      );
    }
    Integer cpu0 = Limits.getCpuTime();
    Shared s = mergeShared(
      new List<Source>{ src },
      new List<Id>{ recordId },
      null,
      null
    );
    throwIfFailed(s, recordId);
    List<MergeResult> parts = s.parts.get(recordId);
    MergeResult r = parts == null ? null : parts[0];
    if (r == null) {
      throw new ODException(
        'Record not found, or you don\'t have access to it.'
      );
    }
    r.cpuMs = Limits.getCpuTime() - cpu0;
    return r;
  }

  // ------------------------------------------------------------------ document

  /**
   * The document up to and including the opening tag of the template CSS element. `bodyHtml` is
   * the body with its content blocks in place, so a header or footer in a block counts.
   */
  private static String pageHead(Source src, String bodyHtml) {
    String bodyText = bodyHtml == null ? '' : bodyHtml;
    // Page setup and running header/footer CSS are for the native renderer only. They go in their
    // own <style data-od-native> element, which the in-browser renderer skips (it sets the page and
    // chrome through its own options).
    List<String> nativeCss = new List<String>();
    nativeCss.add(
      pageCss(src.pageSize, src.orientation, src.marginMm, bodyText)
    );
    if (
      bodyText.contains('od-header') ||
      bodyText.contains('od-footer') ||
      bodyText.contains('od-page')
    ) {
      nativeCss.add(runningCss());
    }
    return '<!doctype html><html><head><meta charset="utf-8"><style data-od-native="true">' +
      String.join(nativeCss, '\n') +
      '</style><style>';
  }

  /** Template CSS as it goes in its <style> element: "</style" is written "<\/style"; blank is nothing. */
  private static String templateCss(String css) {
    return String.isBlank(css)
      ? ''
      : STYLE_CLOSE.matcher(css).replaceAll('<\\\\/style');
  }

  /** The @page rule for size, orientation and margin, with running header/footer boxes when the body has them. */
  public static String pageCss(
    String pageSize,
    String orientation,
    Decimal marginMm,
    String bodyHtml
  ) {
    String body = bodyHtml == null ? '' : bodyHtml;
    String size = String.isBlank(pageSize) ? 'A4' : pageSize;
    String orient = 'Landscape'.equalsIgnoreCase(orientation)
      ? 'landscape'
      : 'portrait';
    Decimal margin = marginMm == null ? 20 : marginMm;
    List<String> rules = new List<String>{
      'size: ' +
      size +
      ' ' +
      orient +
      ';',
      'margin: ' +
      margin.stripTrailingZeros().toPlainString() +
      'mm;'
    };
    if (body.contains('od-header')) {
      rules.add('@top-center { content: element(odHeader); }');
    }
    if (body.contains('od-footer')) {
      rules.add('@bottom-center { content: element(odFooter); }');
    }
    return '@page { ' + String.join(rules, ' ') + ' }';
  }

  /** CSS for running headers/footers and page counters (native renderer). */
  public static String runningCss() {
    return '.od-header { position: running(odHeader); }\n' +
      '.od-footer { position: running(odFooter); }\n' +
      '.od-page:before { content: counter(page); }\n' +
      '.od-pages:before { content: counter(pages); }';
  }

  /** {{$Record.Id}} and {{$Record.Url}} (Lightning record page) for the root record. */
  /** The value of {{$Data}} for record `rid`: its data model's records found by criteria. */
  public static Map<String, Object> dataGlobal(
    ODDataResolver.Result data,
    Id rid
  ) {
    Map<String, Object> d = data == null ? null : data.dataGlobal.get(rid);
    return d == null ? new Map<String, Object>() : d;
  }

  public static Map<String, Object> recordGlobal(
    Id recordId,
    String objectName
  ) {
    return new Map<String, Object>{
      'id' => recordId,
      'url' => URL.getOrgDomainUrl().toExternalForm() +
      '/lightning/r/' +
      objectName +
      '/' +
      recordId +
      '/view'
    };
  }

  /** Makes a merged file name safe for file systems; keeps a .docx extension, otherwise appends .pdf. */
  public static String safeFileName(String merged) {
    return safeFileName(merged, formatOf(merged));
  }

  /** PDF or DOCX, from a file name's extension (anything but .docx is PDF). */
  public static String formatOf(String fileName) {
    return fileName != null && fileName.trim().toLowerCase().endsWith('.docx')
      ? FORMAT_DOCX
      : FORMAT_PDF;
  }

  /** PDF or DOCX; blank and unknown values are PDF. */
  public static String normaliseFormat(String format) {
    return FORMAT_DOCX.equalsIgnoreCase(format) ? FORMAT_DOCX : FORMAT_PDF;
  }

  /** HTML or Word; blank and unknown values are HTML (templates created before the field existed). */
  public static String normaliseTemplateType(String templateType) {
    return TEMPLATE_TYPE_WORD.equalsIgnoreCase(templateType)
      ? TEMPLATE_TYPE_WORD
      : TEMPLATE_TYPE_HTML;
  }

  /** Makes a merged file name safe for file systems and appends the format's extension (.pdf or .docx). */
  public static String safeFileName(String merged, String format) {
    String ext = normaliseFormat(format) == FORMAT_DOCX ? '.docx' : '.pdf';
    String s = merged == null ? '' : TAGS.matcher(merged).replaceAll('');
    s = s.replace('&amp;', '&')
      .replace('&lt;', '')
      .replace('&gt;', '')
      .replace('&quot;', '')
      .replace('&#39;', '\'');
    s = UNSAFE_FILE_CHARS.matcher(s).replaceAll('-');
    s = s.normalizeSpace().removeEnd('.');
    String lower = s.toLowerCase();
    if (lower.endsWith('.pdf')) {
      s = s.left(s.length() - 4).trim();
    } else if (lower.endsWith('.docx')) {
      s = s.left(s.length() - 5).trim();
    }
    if (String.isBlank(s)) {
      s = 'Document';
    }
    return s.left(200).trim() + ext;
  }
}
