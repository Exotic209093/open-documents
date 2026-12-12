/**
 * Lightning controller for generating documents from a record page (odGenerateDocument),
 * the generation history (odGenerationHistory) and the home page metrics (odHome).
 */
public with sharing class ODGenerateController {
  /** PDFs above this size must be uploaded by odDocify and finished with completeUploaded. */
  public static final Integer MAX_INLINE_PDF_BYTES = 3 * 1024 * 1024;
  @TestVisible
  private static Integer maxInlinePdfBytes = MAX_INLINE_PDF_BYTES;

  public class TemplateOption {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String description;
    @AuraEnabled
    public String preferredRenderer;
    @AuraEnabled
    public String pageSize;
    @AuraEnabled
    public String orientation;
  }

  // PrepareResult { generationId, merge } is returned as a Map: "merge" is a reserved word in Apex,
  // so it can't be a field name.

  public class CompleteResult {
    @AuraEnabled
    public Id generationId;
    @AuraEnabled
    public Id contentVersionId;
    @AuraEnabled
    public Id contentDocumentId;
    @AuraEnabled
    public Integer durationMs;
  }

  public class GenerationRow {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String templateName;
    @AuraEnabled
    public String renderer;
    @AuraEnabled
    public String status;
    @AuraEnabled
    public Integer durationMs;
    @AuraEnabled
    public Datetime createdDate;
    @AuraEnabled
    public String createdByName;
    @AuraEnabled
    public Id contentDocumentId;
    @AuraEnabled
    public String error;
  }

  public class CountRow {
    @AuraEnabled
    public String renderer;
    @AuraEnabled
    public String status;
    @AuraEnabled
    public Integer count;
  }

  public class Metrics {
    @AuraEnabled
    public String orgName = UserInfo.getOrganizationName();
    @AuraEnabled
    public Integer days = 30;
    @AuraEnabled
    public Integer total = 0;
    @AuraEnabled
    public List<CountRow> counts = new List<CountRow>();
    @AuraEnabled
    public Decimal averageMs;
    @AuraEnabled
    public Integer p50Ms;
    @AuraEnabled
    public Integer p95Ms;
    /** True when percentiles were computed from the most recent 10,000 timed rows only. */
    @AuraEnabled
    public Boolean sampled = false;
    @AuraEnabled
    public List<GenerationRow> slowest = new List<GenerationRow>();
  }

  // ------------------------------------------------------------------ templates and merge

  @AuraEnabled(cacheable=true)
  public static List<TemplateOption> getTemplates(Id recordId) {
    try {
      if (recordId == null) {
        return new List<TemplateOption>();
      }
      String objectName = String.valueOf(recordId.getSObjectType());
      List<TemplateOption> out = new List<TemplateOption>();
      for (Document_Template__c t : [
        SELECT
          Id,
          Name,
          Description__c,
          Preferred_Renderer__c,
          Page_Size__c,
          Orientation__c
        FROM Document_Template__c
        WHERE
          Active__c = TRUE
          AND Root_Object__c = :objectName
          AND Active_Version__c != NULL
        WITH USER_MODE
        ORDER BY Name
        LIMIT 500
      ]) {
        TemplateOption o = new TemplateOption();
        o.id = t.Id;
        o.name = t.Name;
        o.description = t.Description__c;
        o.preferredRenderer = t.Preferred_Renderer__c;
        o.pageSize = t.Page_Size__c;
        o.orientation = t.Orientation__c;
        out.add(o);
      }
      return out;
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /** Returns { generationId: Id, merge: ODMergeService.MergeResult } (the contract's PrepareResult). */
  @AuraEnabled
  public static Map<String, Object> prepare(Id templateId, Id recordId) {
    try {
      Document_Template__c t = activeTemplate(templateId);
      ODMergeService.MergeResult m = ODMergeService.mergeVersion(
        t.Active_Version__c,
        recordId
      );
      Document_Generation__c g = new Document_Generation__c(
        Template_Version__c = t.Active_Version__c,
        Record_Id__c = String.valueOf(recordId),
        Renderer__c = 'In_Browser',
        Status__c = ODGenerationService.STATUS_RUNNING,
        Merge_ms__c = m.queryMs + m.mergeMs
      );
      Database.insert(g, AccessLevel.USER_MODE);
      return new Map<String, Object>{ 'generationId' => g.Id, 'merge' => m };
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  @AuraEnabled
  public static CompleteResult complete(
    Id generationId,
    String fileName,
    String base64Pdf,
    Integer renderMs,
    Integer pageCount
  ) {
    try {
      Document_Generation__c g = loadGeneration(generationId);
      if (String.isBlank(base64Pdf)) {
        throw new ODException('The PDF is empty.');
      }
      Blob pdf = EncodingUtil.base64Decode(base64Pdf);
      if (pdf.size() > maxInlinePdfBytes) {
        throw new ODException(
          'The PDF is larger than 3 MB. Upload it with odDocify and call completeUploaded.'
        );
      }
      Long t0 = System.currentTimeMillis();
      String safeName = ODMergeService.safeFileName(fileName);
      ContentVersion cv = new ContentVersion(
        Title = safeName.removeEndIgnoreCase('.pdf'),
        PathOnClient = safeName,
        VersionData = pdf,
        FirstPublishLocationId = (Id) g.Record_Id__c
      );
      Database.insert(cv, AccessLevel.USER_MODE);
      Id docId = [
        SELECT ContentDocumentId
        FROM ContentVersion
        WHERE Id = :cv.Id
        WITH USER_MODE
      ]
      .ContentDocumentId;
      Integer saveMs = (Integer) (System.currentTimeMillis() - t0);
      return succeed(g, cv.Id, docId, renderMs, pageCount, saveMs);
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  @AuraEnabled
  public static CompleteResult completeUploaded(
    Id generationId,
    Id contentVersionId,
    Integer renderMs,
    Integer pageCount
  ) {
    try {
      Document_Generation__c g = loadGeneration(generationId);
      Long t0 = System.currentTimeMillis();
      List<ContentVersion> cvs = [
        SELECT Id, ContentDocumentId, FirstPublishLocationId
        FROM ContentVersion
        WHERE Id = :contentVersionId
        WITH USER_MODE
      ];
      if (cvs.isEmpty()) {
        throw new ODException('The uploaded file was not found.');
      }
      ContentVersion cv = cvs[0];
      Id recordId = (Id) g.Record_Id__c;
      if (cv.FirstPublishLocationId != recordId) {
        Integer linked = [
          SELECT COUNT()
          FROM ContentDocumentLink
          WHERE
            ContentDocumentId = :cv.ContentDocumentId
            AND LinkedEntityId = :recordId
          WITH USER_MODE
        ];
        if (linked == 0) {
          Database.insert(
            new ContentDocumentLink(
              ContentDocumentId = cv.ContentDocumentId,
              LinkedEntityId = recordId,
              ShareType = 'V'
            ),
            AccessLevel.USER_MODE
          );
        }
      }
      Integer saveMs = (Integer) (System.currentTimeMillis() - t0);
      return succeed(
        g,
        cv.Id,
        cv.ContentDocumentId,
        renderMs,
        pageCount,
        saveMs
      );
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  @AuraEnabled
  public static void fail(Id generationId, String error) {
    try {
      Document_Generation__c g = loadGeneration(generationId);
      // The UI reports abandoned generations (dialog closed, template switched) as "Cancelled: ...";
      // they are not failures and are left out of the metrics.
      g.Status__c = (error != null && error.startsWith('Cancelled'))
        ? ODGenerationService.STATUS_CANCELLED
        : ODGenerationService.STATUS_FAILED;
      g.Error__c = String.isBlank(error) ? 'Unknown error' : error.left(32000);
      Database.update(g, AccessLevel.USER_MODE);
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  @AuraEnabled
  public static CompleteResult generateNative(Id templateId, Id recordId) {
    try {
      ODGenerationService.Request req = new ODGenerationService.Request();
      req.templateId = templateId;
      req.recordId = recordId;
      req.renderer = ODGenerationService.RENDERER_NATIVE;
      ODGenerationService.Result res = ODGenerationService.generate(req);
      if (res.success != true || res.contentDocumentId == null) {
        throw new ODException(res.message);
      }
      CompleteResult r = new CompleteResult();
      r.generationId = res.generationId;
      r.contentVersionId = res.contentVersionId;
      r.contentDocumentId = res.contentDocumentId;
      r.durationMs = res.durationMs;
      return r;
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  @AuraEnabled(cacheable=true)
  public static List<GenerationRow> getHistory(Id recordId, Integer limitSize) {
    try {
      Integer lim = limitSize == null
        ? 20
        : Math.max(1, Math.min(limitSize, 200));
      String rid = String.valueOf(recordId);
      List<GenerationRow> out = new List<GenerationRow>();
      for (Document_Generation__c g : [
        SELECT
          Id,
          Name,
          Template_Version__r.Template__r.Name,
          Renderer__c,
          Status__c,
          Duration_ms__c,
          CreatedDate,
          CreatedBy.Name,
          Output_File_Id__c,
          Error__c
        FROM Document_Generation__c
        WHERE Record_Id__c = :rid
        WITH USER_MODE
        ORDER BY CreatedDate DESC
        LIMIT :lim
      ]) {
        out.add(toRow(g));
      }
      return out;
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /** Last 30 days: counts by renderer and status, average, p50 and p95 duration, 5 slowest. */
  @AuraEnabled
  public static Metrics getMetrics() {
    try {
      Metrics m = new Metrics();
      Datetime since = Datetime.now().addDays(-m.days);
      for (AggregateResult ar : [
        SELECT Renderer__c renderer, Status__c status, COUNT(Id) cnt
        FROM Document_Generation__c
        WHERE
          CreatedDate >= :since
          AND Status__c != :ODGenerationService.STATUS_CANCELLED
        WITH USER_MODE
        GROUP BY Renderer__c, Status__c
      ]) {
        CountRow c = new CountRow();
        c.renderer = (String) ar.get('renderer');
        c.status = (String) ar.get('status');
        c.count = (Integer) ar.get('cnt');
        m.counts.add(c);
        m.total += c.count;
      }
      List<Decimal> durations = new List<Decimal>();
      for (Document_Generation__c g : [
        SELECT Duration_ms__c
        FROM Document_Generation__c
        WHERE
          CreatedDate >= :since
          AND Duration_ms__c != NULL
          AND Status__c = 'Succeeded'
        WITH USER_MODE
        ORDER BY CreatedDate DESC
        LIMIT 10001
      ]) {
        durations.add(g.Duration_ms__c);
      }
      if (durations.size() > 10000) {
        durations.remove(10000);
        m.sampled = true;
      }
      if (!durations.isEmpty()) {
        durations.sort();
        Decimal sum = 0;
        for (Decimal d : durations) {
          sum += d;
        }
        m.averageMs = (sum / durations.size())
          .setScale(1, System.RoundingMode.HALF_UP);
        m.p50Ms = percentile(durations, 50);
        m.p95Ms = percentile(durations, 95);
      }
      for (Document_Generation__c g : [
        SELECT
          Id,
          Name,
          Template_Version__r.Template__r.Name,
          Renderer__c,
          Status__c,
          Duration_ms__c,
          CreatedDate,
          CreatedBy.Name,
          Output_File_Id__c,
          Error__c
        FROM Document_Generation__c
        WHERE
          CreatedDate >= :since
          AND Duration_ms__c != NULL
          AND Status__c = 'Succeeded'
        WITH USER_MODE
        ORDER BY Duration_ms__c DESC
        LIMIT 5
      ]) {
        m.slowest.add(toRow(g));
      }
      return m;
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  // ------------------------------------------------------------------ helpers

  /** Nearest-rank percentile of a sorted list. */
  @TestVisible
  private static Integer percentile(List<Decimal> sorted, Integer p) {
    Integer rank = (Integer) Math.ceil(p / 100.0 * sorted.size());
    Integer idx = Math.max(0, Math.min(sorted.size() - 1, rank - 1));
    return sorted[idx].intValue();
  }

  private static Document_Template__c activeTemplate(Id templateId) {
    List<Document_Template__c> ts = [
      SELECT Id, Name, Active__c, Active_Version__c
      FROM Document_Template__c
      WHERE Id = :templateId
      WITH USER_MODE
      LIMIT 1
    ];
    if (ts.isEmpty()) {
      throw new ODException(
        'Template not found, or you don\'t have access to it.'
      );
    }
    if (ts[0].Active_Version__c == null) {
      throw new ODException(
        'Template "' + ts[0].Name + '" has no published version.'
      );
    }
    return ts[0];
  }

  private static Document_Generation__c loadGeneration(Id generationId) {
    List<Document_Generation__c> gs = [
      SELECT Id, Record_Id__c, Merge_ms__c, Status__c
      FROM Document_Generation__c
      WHERE Id = :generationId
      WITH USER_MODE
      LIMIT 1
    ];
    if (gs.isEmpty()) {
      throw new ODException(
        'Generation not found, or you don\'t have access to it.'
      );
    }
    return gs[0];
  }

  private static CompleteResult succeed(
    Document_Generation__c g,
    Id contentVersionId,
    Id contentDocumentId,
    Integer renderMs,
    Integer pageCount,
    Integer saveMs
  ) {
    Integer mergeMs = g.Merge_ms__c == null ? 0 : g.Merge_ms__c.intValue();
    Integer render = renderMs == null ? 0 : renderMs;
    g.Status__c = ODGenerationService.STATUS_SUCCEEDED;
    g.Render_ms__c = render;
    g.Page_Count__c = pageCount;
    g.Output_File_Id__c = contentDocumentId;
    g.Duration_ms__c = mergeMs + render + saveMs;
    g.Error__c = null;
    Database.update(g, AccessLevel.USER_MODE);
    CompleteResult r = new CompleteResult();
    r.generationId = g.Id;
    r.contentVersionId = contentVersionId;
    r.contentDocumentId = contentDocumentId;
    r.durationMs = (Integer) g.Duration_ms__c;
    return r;
  }

  private static GenerationRow toRow(Document_Generation__c g) {
    GenerationRow r = new GenerationRow();
    r.id = g.Id;
    r.name = g.Name;
    r.templateName = g.Template_Version__r?.Template__r?.Name;
    r.renderer = g.Renderer__c;
    r.status = g.Status__c;
    r.durationMs = g.Duration_ms__c == null
      ? null
      : g.Duration_ms__c.intValue();
    r.createdDate = g.CreatedDate;
    r.createdByName = g.CreatedBy?.Name;
    r.contentDocumentId = String.isBlank(g.Output_File_Id__c)
      ? null
      : (Id) g.Output_File_Id__c;
    r.error = g.Error__c;
    return r;
  }

  /** AuraHandledException with a readable message. */
  public static AuraHandledException auraError(Exception e) {
    if (e instanceof AuraHandledException) {
      return (AuraHandledException) e;
    }
    String msg = e.getMessage();
    if (e instanceof DmlException) {
      msg = ((DmlException) e).getDmlMessage(0);
    }
    AuraHandledException ae = new AuraHandledException(msg);
    ae.setMessage(msg);
    return ae;
  }
}
