/**
 * Merges a template version (or an unsaved draft) with a record and returns a full HTML
 * document ready for any renderer, plus the file name, page options, warnings and timings.
 */
public with sharing class ODMergeService {
  public static final String DEFAULT_FILE_NAME_PATTERN = '{{Name}}';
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
    public String cacheKey;
    public ODQueryPlanner.Plan plan;
    public Id versionId;
    public Id templateId;
    public String templateName;
    public String preferredRenderer;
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
    Source src = new Source();
    src.bodyHtml = bodyHtml;
    src.css = css;
    src.rootObject = rootObject;
    return single(src, recordId);
  }

  // ------------------------------------------------------------------ bulk API

  /** Loads a template version (user mode) as a merge source. */
  public static Source loadVersion(Id templateVersionId) {
    List<Document_Template_Version__c> vs = [
      SELECT
        Id,
        Body_Html__c,
        Css__c,
        Query_Tree__c,
        SystemModstamp,
        Template__c,
        Template__r.Name,
        Template__r.Root_Object__c,
        Template__r.Page_Size__c,
        Template__r.Orientation__c,
        Template__r.Margin_mm__c,
        Template__r.File_Name_Pattern__c,
        Template__r.Preferred_Renderer__c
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
    Document_Template_Version__c v = vs[0];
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
    Integer cpu0 = Limits.getCpuTime();
    Long t0 = System.currentTimeMillis();
    if (String.isBlank(src.rootObject)) {
      throw new ODException('The template has no root object.');
    }
    ODTemplateCompiler.Template body = ODTemplateCompiler.compileCached(
      src.cacheKey,
      src.bodyHtml
    );
    if (!body.isValid()) {
      throw new ODException(
        'The template has errors. ' + body.errors[0].toString()
      );
    }
    List<String> setupWarnings = new List<String>();
    String pattern = String.isBlank(src.fileNamePattern)
      ? DEFAULT_FILE_NAME_PATTERN
      : src.fileNamePattern;
    ODTemplateCompiler.Template fileTpl = ODTemplateCompiler.compileCached(
      src.cacheKey == null ? null : src.cacheKey + 'fn',
      pattern
    );
    if (!fileTpl.isValid()) {
      setupWarnings.add(
        'The file name pattern has errors, so {{Name}} was used. ' +
        fileTpl.errors[0].toString()
      );
      fileTpl = ODTemplateCompiler.compile(DEFAULT_FILE_NAME_PATTERN);
    }
    Map<String, Set<String>> paths = body.collectFieldPaths();
    paths.get('').addAll(fileTpl.collectFieldPaths().get(''));

    ODQueryPlanner.Plan plan = src.plan != null
      ? src.plan
      : ODQueryPlanner.plan(src.rootObject, paths);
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
      if (src.plan == null) {
        throw e;
      }
      // Stored plan is stale (schema changed since publish): plan again.
      plan = ODQueryPlanner.plan(src.rootObject, paths);
      data = ODDataResolver.resolve(plan, ids);
    }
    Long setupMs = System.currentTimeMillis() - t0 - data.queryMs;
    Integer setupCpu = Limits.getCpuTime() - cpu0;

    Set<String> used = new Set<String>(body.globals);
    used.addAll(fileTpl.globals);
    Map<String, Object> globals = ODMergeEngine.defaultGlobals(used);
    ODMergeEngine.Options htmlOpts = new ODMergeEngine.Options();
    ODMergeEngine.Options fileOpts = new ODMergeEngine.Options();
    fileOpts.escape = false;
    String head = documentHead(src, body);

    Map<Id, MergeResult> results = new Map<Id, MergeResult>();
    Integer n = Math.max(1, data.records.size());
    for (Id rid : data.records.keySet()) {
      Integer c0 = Limits.getCpuTime();
      Long m0 = System.currentTimeMillis();
      Map<String, Object> rec = data.records.get(rid);
      if (used.contains('record')) {
        globals.put('record', recordGlobal(rid, plan.objectName));
      }
      ODMergeEngine.Output out = ODMergeEngine.render(
        body,
        rec,
        globals,
        htmlOpts
      );
      ODMergeEngine.Output fn = ODMergeEngine.render(
        fileTpl,
        rec,
        globals,
        fileOpts
      );

      MergeResult r = new MergeResult();
      r.html = head + out.html + '</body></html>';
      r.fileName = safeFileName(fn.html);
      r.pageSize = src.pageSize;
      r.orientation = src.orientation;
      r.marginMm = src.marginMm;
      r.warnings = new List<String>();
      r.warnings.addAll(setupWarnings);
      r.warnings.addAll(plan.warnings);
      r.warnings.addAll(data.warnings);
      // Record data comes from SObjects, so the engine only reports $ variables and
      // helper problems here; invalid fields were already reported by the planner.
      r.warnings.addAll(out.warnings);
      r.queryMs = data.queryMs / n;
      r.mergeMs = (Integer) ((System.currentTimeMillis() - m0) + setupMs / n);
      r.cpuMs = (Limits.getCpuTime() - c0) + setupCpu / n;
      r.heapBytes = Limits.getHeapSize();
      results.put(rid, r);
    }
    return results;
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
    Map<Id, MergeResult> rs = mergeMany(src, new List<Id>{ recordId });
    MergeResult r = rs.get(recordId);
    if (r == null) {
      throw new ODException(
        'Record not found, or you don\'t have access to it.'
      );
    }
    r.cpuMs = Limits.getCpuTime() - cpu0;
    return r;
  }

  // ------------------------------------------------------------------ document

  private static String documentHead(
    Source src,
    ODTemplateCompiler.Template body
  ) {
    String bodyText = src.bodyHtml == null ? '' : src.bodyHtml;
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
    String templateCss = String.isBlank(src.css)
      ? ''
      : STYLE_CLOSE.matcher(src.css).replaceAll('<\\\\/style');
    return '<!doctype html><html><head><meta charset="utf-8"><style data-od-native="true">' +
      String.join(nativeCss, '\n') +
      '</style><style>' +
      templateCss +
      '</style></head><body>';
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

  /** Makes a merged file name safe for file systems and appends .pdf. */
  public static String safeFileName(String merged) {
    String s = merged == null ? '' : TAGS.matcher(merged).replaceAll('');
    s = s.replace('&amp;', '&')
      .replace('&lt;', '')
      .replace('&gt;', '')
      .replace('&quot;', '')
      .replace('&#39;', '\'');
    s = UNSAFE_FILE_CHARS.matcher(s).replaceAll('-');
    s = s.normalizeSpace().removeEnd('.');
    if (s.toLowerCase().endsWith('.pdf')) {
      s = s.left(s.length() - 4).trim();
    }
    if (String.isBlank(s)) {
      s = 'Document';
    }
    return s.left(200).trim() + '.pdf';
  }
}
