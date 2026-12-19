/**
 * Lightning controller for generating documents from a record page (odGenerateDocument),
 * emailing them, document packs, the generation history (odGenerationHistory) and the home
 * page metrics (odHome).
 */
public with sharing class ODGenerateController {
  /** PDFs above this size must be uploaded by odDocify and finished with completeUploaded. */
  public static final Integer MAX_INLINE_PDF_BYTES = 3 * 1024 * 1024;
  @TestVisible
  private static Integer maxInlinePdfBytes = MAX_INLINE_PDF_BYTES;
  /** DeveloperName of the packaged generations dashboard, in the Open Documents folder. */
  public static final String DASHBOARD_NAME = 'OD_Generations';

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
    /** PDF or DOCX. */
    @AuraEnabled
    public String outputFormat;
    /** HTML or Word. */
    @AuraEnabled
    public String templateType;
  }

  public class PackOption {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String description;
    /** Template names in item order. */
    @AuraEnabled
    public List<String> templateNames = new List<String>();
  }

  public class Recipient {
    @AuraEnabled
    public String label;
    @AuraEnabled
    public String address;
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
    /** The saved file's name (generateWord and generateInBackground; null from the other methods). */
    @AuraEnabled
    public String fileName;
    /** generateInBackground only: Queued or Succeeded. */
    @AuraEnabled
    public String status;
    /** generateInBackground only: the service's message. */
    @AuraEnabled
    public String message;
  }

  /** prepare's answer for a record whose data is too large to merge in a click. */
  public static final String BACKGROUND_MESSAGE = 'This document is large. It will be generated in the background.';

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
    /** File name with extension, such as "Quote - Acme.pdf"; set by getHistory only. */
    @AuraEnabled
    public String fileTitle;
    @AuraEnabled
    public String error;
    @AuraEnabled
    public String outputFormat;
    @AuraEnabled
    public String emailedTo;
    @AuraEnabled
    public Datetime emailedAt;
    /** The record the document was generated for (getMetrics `recent` only). */
    @AuraEnabled
    public Id recordId;
    /** That record's name, blank when the user can't read it (getMetrics `recent` only). */
    @AuraEnabled
    public String recordName;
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
    /** The generations dashboard, or null when the user cannot see it (folder not shared). */
    @AuraEnabled
    public Id dashboardId;
    /** Failed generations in the window. */
    @AuraEnabled
    public Integer failedCount = 0;
    /** The 10 latest generations (any date, Cancelled and Prepared left out), with recordId and recordName. */
    @AuraEnabled
    public List<GenerationRow> recent = new List<GenerationRow>();
  }

  // ------------------------------------------------------------------ templates and merge

  @AuraEnabled(cacheable=true)
  public static List<TemplateOption> getTemplates(Id recordId) {
    return recordId == null
      ? new List<TemplateOption>()
      : getTemplatesForObject(String.valueOf(recordId.getSObjectType()));
  }

  /** The templates getTemplates returns for a record of this object (the list view button). */
  @AuraEnabled(cacheable=true)
  public static List<TemplateOption> getTemplatesForObject(
    String objectApiName
  ) {
    try {
      if (String.isBlank(objectApiName)) {
        return new List<TemplateOption>();
      }
      ODTemplateAccess.checkCanGenerate();
      String objectName = objectApiName.trim();
      List<TemplateOption> out = new List<TemplateOption>();
      for (Document_Template__c t : [
        SELECT
          Id,
          Name,
          Description__c,
          Preferred_Renderer__c,
          Page_Size__c,
          Orientation__c,
          Output_Format__c,
          Template_Type__c,
          Required_Permission__c
        FROM Document_Template__c
        WHERE
          Active__c = TRUE
          AND Root_Object__c = :objectName
          AND Active_Version__c != NULL
        WITH USER_MODE
        ORDER BY Name
        LIMIT 500
      ]) {
        if (!ODTemplateAccess.canUse(t)) {
          continue;
        }
        TemplateOption o = new TemplateOption();
        o.id = t.Id;
        o.name = t.Name;
        o.description = t.Description__c;
        o.preferredRenderer = t.Preferred_Renderer__c;
        o.pageSize = t.Page_Size__c;
        o.orientation = t.Orientation__c;
        o.outputFormat = ODMergeService.normaliseFormat(t.Output_Format__c);
        o.templateType = ODMergeService.normaliseTemplateType(
          t.Template_Type__c
        );
        out.add(o);
      }
      return out;
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /** What the Generate card's empty state offers: whether the user can author templates, and for which object. */
  public class AuthoringInfo {
    @AuraEnabled
    public Boolean canCreateTemplates = false;
    @AuraEnabled
    public String objectApiName;
    @AuraEnabled
    public String objectLabel;
  }

  /**
   * For the Generate card when a record has no templates: whether the running user can create
   * templates (Document_Template__c and its versions) and the record's object name and label.
   * Reads schema only, no records.
   */
  @AuraEnabled(cacheable=true)
  public static AuthoringInfo getAuthoringInfo(Id recordId) {
    AuthoringInfo info = new AuthoringInfo();
    info.canCreateTemplates =
      Schema.SObjectType.Document_Template__c.isCreateable() &&
      Schema.SObjectType.Document_Template_Version__c.isCreateable();
    if (recordId != null) {
      Schema.DescribeSObjectResult d = recordId.getSObjectType().getDescribe();
      info.objectApiName = d.getName();
      info.objectLabel = d.getLabel();
    }
    return info;
  }

  /**
   * Returns { generationId: Id, merge: ODMergeService.MergeResult } (the contract's PrepareResult).
   * The generation is Prepared until Generate (start) makes it Running, or complete, completeUploaded
   * or fail finishes it, so a page that closes before Generate leaves no Running row.
   * A record whose data is too large for this transaction (ODBudget) returns
   * { generationId: null, background: true, message } and inserts nothing; the card then offers
   * generateInBackground.
   */
  @AuraEnabled
  public static Map<String, Object> prepare(Id templateId, Id recordId) {
    try {
      Document_Template__c t = activeTemplate(templateId);
      ODMergeService.MergeResult m;
      try {
        m = ODMergeService.mergeVersion(t.Active_Version__c, recordId);
      } catch (ODBudget.OverBudgetException e) {
        return new Map<String, Object>{
          'generationId' => null,
          'background' => true,
          'message' => BACKGROUND_MESSAGE
        };
      }
      Document_Generation__c g = new Document_Generation__c(
        Template_Version__c = t.Active_Version__c,
        Record_Id__c = String.valueOf(recordId),
        Renderer__c = 'In_Browser',
        Status__c = ODGenerationService.STATUS_PREPARED,
        Merge_ms__c = m.queryMs + m.mergeMs,
        Output_Format__c = m.outputFormat
      );
      Database.insert(g, AccessLevel.USER_MODE);
      return new Map<String, Object>{ 'generationId' => g.Id, 'merge' => m };
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /**
   * Generate clicked: moves a Prepared generation to Running. The UI calls it without waiting, so a
   * generation lost after the click stays Running and the maintenance job marks it Abandoned.
   * Any other status (already finished by complete or fail) is left as it is.
   */
  @AuraEnabled
  public static void start(Id generationId) {
    try {
      ODTemplateAccess.checkCanGenerate();
      List<Document_Generation__c> gs = [
        SELECT Id, Status__c
        FROM Document_Generation__c
        WHERE Id = :generationId
        WITH USER_MODE
        LIMIT 1
        FOR UPDATE
      ];
      if (gs.isEmpty()) {
        throw new ODException(
          'Generation not found, or you don\'t have access to it.'
        );
      }
      if (gs[0].Status__c != ODGenerationService.STATUS_PREPARED) {
        return;
      }
      gs[0].Status__c = ODGenerationService.STATUS_RUNNING;
      Database.update(gs[0], AccessLevel.USER_MODE);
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
        throw new ODException('The file is empty.');
      }
      Blob pdf = EncodingUtil.base64Decode(base64Pdf);
      if (pdf.size() > maxInlinePdfBytes) {
        throw new ODException(
          'The file is larger than 3 MB. Upload it with odDocify and call completeUploaded.'
        );
      }
      Long t0 = System.currentTimeMillis();
      // The extension (.pdf or .docx) decides the file type.
      String safeName = ODMergeService.safeFileName(fileName);
      g.Output_Format__c = ODMergeService.formatOf(safeName);
      ContentVersion cv = new ContentVersion(
        Title = ODGenerationService.fileTitle(safeName),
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
        SELECT Id, ContentDocumentId, FirstPublishLocationId, PathOnClient
        FROM ContentVersion
        WHERE Id = :contentVersionId
        WITH USER_MODE
      ];
      if (cvs.isEmpty()) {
        throw new ODException('The uploaded file was not found.');
      }
      ContentVersion cv = cvs[0];
      g.Output_Format__c = ODMergeService.formatOf(cv.PathOnClient);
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
      publishFinished(g.Id);
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /**
   * Server-side render with the native renderer (the Generate card's fallback). `watermark` is the
   * card's draft watermark text (blank: none), drawn as for ODGenerationService.Request.watermark.
   */
  @AuraEnabled
  public static CompleteResult generateNative(
    Id templateId,
    Id recordId,
    String watermark
  ) {
    try {
      ODGenerationService.Request req = new ODGenerationService.Request();
      req.templateId = templateId;
      req.recordId = recordId;
      req.renderer = ODGenerationService.RENDERER_NATIVE;
      req.watermark = watermark;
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

  /**
   * Generates on the server for a record too large for a click (prepare returned background):
   * ODGenerationService with the default renderer. Its data budget queues the document when it
   * doesn't fit this transaction; when it fits after all, the file is saved now. Returns status and
   * message, and the file Ids when Succeeded. Throws with the service's message on failure.
   * `watermark` is the card's draft watermark text (blank: none), as for generateNative; a
   * queued document keeps it. `format` is the format chosen on the card (PDF or DOCX; blank: the
   * template's output format); a queued document keeps it too. When the file is saved now,
   * `fileName` is its name, which shows the format it was saved in (the native renderer saves
   * a PDF when Word output was asked for from an HTML template).
   */
  @AuraEnabled
  public static CompleteResult generateInBackground(
    Id templateId,
    Id recordId,
    String watermark,
    String format
  ) {
    try {
      ODGenerationService.Request req = new ODGenerationService.Request();
      req.templateId = templateId;
      req.recordId = recordId;
      req.watermark = watermark;
      req.format = String.isBlank(format) ? null : format;
      ODGenerationService.Result res = ODGenerationService.generate(req);
      if (res.success != true) {
        throw new ODException(res.message);
      }
      CompleteResult r = new CompleteResult();
      r.generationId = res.generationId;
      r.contentVersionId = res.contentVersionId;
      r.contentDocumentId = res.contentDocumentId;
      r.durationMs = res.durationMs;
      r.status = res.status;
      r.message = res.message;
      if (res.contentVersionId != null) {
        for (ContentVersion cv : [
          SELECT PathOnClient
          FROM ContentVersion
          WHERE Id = :res.contentVersionId
          WITH USER_MODE
          LIMIT 1
        ]) {
          r.fileName = cv.PathOnClient;
        }
      }
      return r;
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /**
   * Fills a Word template for the record in Apex and saves the Word file (ODGenerationService with
   * format DOCX; no renderer), returning the same CompleteResult as generateNative plus the file name.
   * Throws for a template that is not a Word template, and with the service's message on failure.
   */
  @AuraEnabled
  public static CompleteResult generateWord(Id templateId, Id recordId) {
    try {
      List<Document_Template__c> ts = [
        SELECT Template_Type__c
        FROM Document_Template__c
        WHERE Id = :templateId
        WITH USER_MODE
        LIMIT 1
      ];
      if (
        !ts.isEmpty() &&
        ODMergeService.normaliseTemplateType(ts[0].Template_Type__c) !=
        ODMergeService.TEMPLATE_TYPE_WORD
      ) {
        throw new ODException(ODTemplateController.NOT_WORD_TEMPLATE);
      }
      ODGenerationService.Request req = new ODGenerationService.Request();
      req.templateId = templateId;
      req.recordId = recordId;
      req.format = ODMergeService.FORMAT_DOCX;
      ODGenerationService.Result res = ODGenerationService.generate(req);
      if (res.success != true || res.contentDocumentId == null) {
        throw new ODException(res.message);
      }
      CompleteResult r = new CompleteResult();
      r.generationId = res.generationId;
      r.contentVersionId = res.contentVersionId;
      r.contentDocumentId = res.contentDocumentId;
      r.durationMs = res.durationMs;
      for (ContentVersion cv : [
        SELECT PathOnClient
        FROM ContentVersion
        WHERE Id = :res.contentVersionId
        WITH USER_MODE
        LIMIT 1
      ]) {
        r.fileName = cv.PathOnClient;
      }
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
          Pack__r.Name,
          Output_Format__c,
          Emailed_To__c,
          Emailed_At__c,
          Renderer__c,
          Status__c,
          Duration_ms__c,
          CreatedDate,
          CreatedBy.Name,
          Output_File_Id__c,
          Error__c
        FROM Document_Generation__c
        WHERE
          Record_Id__c = :rid
          AND Status__c != :ODGenerationService.STATUS_PREPARED
        WITH USER_MODE
        ORDER BY CreatedDate DESC
        LIMIT :lim
      ]) {
        out.add(toRow(g));
      }
      addFileTitles(out);
      return out;
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /** Sets fileTitle from the rows' files in one user-mode query; files the user can't see stay null. */
  private static void addFileTitles(List<GenerationRow> rows) {
    Set<Id> docIds = new Set<Id>();
    for (GenerationRow r : rows) {
      if (r.contentDocumentId != null) {
        docIds.add(r.contentDocumentId);
      }
    }
    if (docIds.isEmpty()) {
      return;
    }
    Map<Id, String> titles = new Map<Id, String>();
    for (ContentDocument d : [
      SELECT Id, Title, FileExtension
      FROM ContentDocument
      WHERE Id IN :docIds
      WITH USER_MODE
    ]) {
      String ext = String.isBlank(d.FileExtension) ? '' : '.' + d.FileExtension;
      titles.put(
        d.Id,
        d.Title == null || d.Title.endsWithIgnoreCase(ext)
          ? d.Title
          : d.Title + ext
      );
    }
    for (GenerationRow r : rows) {
      if (r.contentDocumentId != null) {
        r.fileTitle = titles.get(r.contentDocumentId);
      }
    }
  }

  /**
   * Last 30 days: counts by renderer and status, failed count, average, p50 and p95 duration,
   * 5 slowest. Plus the 10 latest generations with their record's name, and the dashboard.
   */
  @AuraEnabled
  public static Metrics getMetrics() {
    try {
      Metrics m = new Metrics();
      Datetime since = Datetime.now().addDays(-m.days);
      List<String> hidden = new List<String>{
        ODGenerationService.STATUS_CANCELLED,
        ODGenerationService.STATUS_PREPARED
      };
      for (AggregateResult ar : [
        SELECT Renderer__c renderer, Status__c status, COUNT(Id) cnt
        FROM Document_Generation__c
        WHERE CreatedDate >= :since AND Status__c NOT IN :hidden
        WITH USER_MODE
        GROUP BY Renderer__c, Status__c
      ]) {
        CountRow c = new CountRow();
        c.renderer = (String) ar.get('renderer');
        c.status = (String) ar.get('status');
        c.count = (Integer) ar.get('cnt');
        m.counts.add(c);
        m.total += c.count;
        if (c.status == ODGenerationService.STATUS_FAILED) {
          m.failedCount += c.count;
        }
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
          Pack__r.Name,
          Output_Format__c,
          Emailed_To__c,
          Emailed_At__c,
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
      m.recent = recentGenerations();
      m.dashboardId = dashboardId();
      return m;
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /** Statuses left out of getMetrics `recent`: Cancelled, and Prepared (merged, no file saved yet). */
  private static final List<String> RECENT_HIDDEN = new List<String>{
    ODGenerationService.STATUS_CANCELLED,
    ODGenerationService.STATUS_PREPARED
  };

  /** The 10 latest generations the user can see, with record names resolved per object. */
  private static List<GenerationRow> recentGenerations() {
    List<GenerationRow> rows = new List<GenerationRow>();
    Map<Schema.SObjectType, Set<Id>> idsByType = new Map<Schema.SObjectType, Set<Id>>();
    for (Document_Generation__c g : [
      SELECT
        Id,
        Name,
        Template_Version__r.Template__r.Name,
        Pack__r.Name,
        Output_Format__c,
        Emailed_To__c,
        Emailed_At__c,
        Renderer__c,
        Status__c,
        Duration_ms__c,
        CreatedDate,
        CreatedBy.Name,
        Output_File_Id__c,
        Error__c,
        Record_Id__c
      FROM Document_Generation__c
      WHERE Status__c NOT IN :RECENT_HIDDEN
      WITH USER_MODE
      ORDER BY CreatedDate DESC, Id DESC
      LIMIT 10
    ]) {
      GenerationRow r = toRow(g);
      r.recordId = toId(g.Record_Id__c);
      Schema.SObjectType t = r.recordId?.getSObjectType();
      if (t != null) {
        if (!idsByType.containsKey(t)) {
          idsByType.put(t, new Set<Id>());
        }
        idsByType.get(t).add(r.recordId);
      }
      rows.add(r);
    }
    Map<Id, String> names = new Map<Id, String>();
    for (Schema.SObjectType t : idsByType.keySet()) {
      names.putAll(recordNames(t, idsByType.get(t)));
    }
    for (GenerationRow r : rows) {
      r.recordName = r.recordId == null ? null : names.get(r.recordId);
    }
    return rows;
  }

  /**
   * Names of the records the user can read, in user mode. Empty when the user can't query the
   * object or read its name field.
   */
  private static Map<Id, String> recordNames(
    Schema.SObjectType t,
    Set<Id> ids
  ) {
    Map<Id, String> out = new Map<Id, String>();
    Schema.DescribeSObjectResult d = t.getDescribe();
    Schema.DescribeFieldResult nameField;
    for (Schema.SObjectField f : d.fields.getMap().values()) {
      if (f.getDescribe().isNameField()) {
        nameField = f.getDescribe();
        break;
      }
    }
    if (nameField == null || !d.isQueryable() || !nameField.isAccessible()) {
      return out;
    }
    String field = nameField.getName();
    for (
      SObject rec : Database.queryWithBinds(
        'SELECT Id, ' + field + ' FROM ' + d.getName() + ' WHERE Id IN :ids',
        new Map<String, Object>{ 'ids' => ids },
        AccessLevel.USER_MODE
      )
    ) {
      out.put(rec.Id, String.valueOf(rec.get(field)));
    }
    return out;
  }

  private static Id toId(String value) {
    if (String.isBlank(value)) {
      return null;
    }
    try {
      return Id.valueOf(value);
    } catch (Exception e) {
      return null;
    }
  }

  // ------------------------------------------------------------------ email

  /**
   * Suggested recipients, subject and body for emailing a generation's file:
   * { to: [ { label, address } ], subject, body, from }. Subject and body are the template's Email
   * Subject and Email Body merged with the record (one query), or defaults from the file name.
   * `from` is the address the email will come from, or null for the running user.
   */
  @AuraEnabled
  public static Map<String, Object> getEmailDefaults(Id generationId) {
    try {
      Document_Generation__c g = loadGeneration(generationId);
      Id recordId = String.isBlank(g.Record_Id__c) ? null : (Id) g.Record_Id__c;
      ContentVersion file = latestFile(g);
      String title = file == null ? 'Document' : file.Title;
      String subject;
      String body;
      if (g.Template_Version__c != null && g.Pack__c == null) {
        ODMergeService.Source src = ODMergeService.loadVersion(
          g.Template_Version__c
        );
        subject = src.emailSubject;
        body = src.emailBody;
        Map<String, String> plain = new Map<String, String>();
        Map<String, String> html = new Map<String, String>();
        if (String.isNotBlank(subject) && subject.contains('{{')) {
          plain.put('subject', subject);
        }
        if (String.isNotBlank(body) && body.contains('{{')) {
          html.put('body', body);
        }
        if (recordId != null && (!plain.isEmpty() || !html.isEmpty())) {
          // Only the subject and body are merged: skip the document body and its stored plan.
          src.bodyHtml = '';
          src.cacheKey = null;
          src.plan = null;
          ODMergeService.Shared shared = ODMergeService.mergeShared(
            new List<ODMergeService.Source>{ src },
            new List<Id>{ recordId },
            plain,
            html
          );
          Map<String, String> texts = shared.texts.get(recordId);
          if (texts != null) {
            subject = texts.containsKey('subject')
              ? texts.get('subject')
              : subject;
            body = texts.containsKey('body') ? texts.get('body') : body;
          }
        }
      }
      if (String.isBlank(subject)) {
        subject = title;
      }
      if (String.isBlank(body)) {
        body =
          '<p>Please find ' +
          ODMergeEngine.escapeHtml(title) +
          ' attached.</p>';
      }
      ODEmailService.FromLine sender = ODEmailService.fromLineFor(g.Id);
      return new Map<String, Object>{
        'to' => recordId == null
          ? new List<Recipient>()
          : suggestRecipients(recordId),
        'subject' => subject.replaceAll('[\\r\\n]+', ' ').trim(),
        'body' => body,
        'from' => sender.address,
        'fromProblem' => sender.problem
      };
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /** Emails the generation's file. Throws a readable error when the email can't be sent. */
  @AuraEnabled
  public static void emailDocument(
    Id generationId,
    List<String> toAddresses,
    List<String> ccAddresses,
    String subject,
    String body
  ) {
    try {
      Document_Generation__c g = loadGeneration(generationId);
      ContentVersion file = latestFile(g);
      if (file == null) {
        throw new ODException(
          'This generation has no file to email yet, or you don\'t have access to it.'
        );
      }
      ODEmailService.Message m = new ODEmailService.Message();
      m.contentVersionId = file.Id;
      m.toAddresses = toAddresses;
      m.ccAddresses = ccAddresses;
      m.subject = subject;
      m.htmlBody = body;
      m.whatId = String.isBlank(g.Record_Id__c) ? null : (Id) g.Record_Id__c;
      m.generationId = g.Id;
      ODEmailService.Result r = ODEmailService.sendAll(
        new List<ODEmailService.Message>{ m }
      )[0];
      if (r.success != true) {
        throw new ODException(r.message);
      }
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  private static ContentVersion latestFile(Document_Generation__c g) {
    if (String.isBlank(g.Output_File_Id__c)) {
      return null;
    }
    Id docId = (Id) g.Output_File_Id__c;
    List<ContentVersion> cvs = [
      SELECT Id, Title
      FROM ContentVersion
      WHERE ContentDocumentId = :docId AND IsLatest = TRUE
      WITH USER_MODE
      LIMIT 1
    ];
    return cvs.isEmpty() ? null : cvs[0];
  }

  /**
   * The record's own email fields, its Contact lookups, and the primary contact of a contact
   * role list (Opportunity, Account, Contract) where one exists. Fields the user can't read are skipped.
   */
  @TestVisible
  private static List<Recipient> suggestRecipients(Id recordId) {
    Map<String, Recipient> byAddress = new Map<String, Recipient>();
    List<Recipient> out = new List<Recipient>();
    String objectName = String.valueOf(recordId.getSObjectType());
    ODQueryPlanner.ObjectInfo info = ODQueryPlanner.info(objectName);
    if (info == null || !info.describe.isAccessible()) {
      return out;
    }
    Boolean contactsReadable =
      Schema.SObjectType.Contact.isAccessible() &&
      Schema.SObjectType.Contact.fields.Email.isAccessible();
    List<String> emailFields = new List<String>();
    Map<String, String> labels = new Map<String, String>();
    List<String> contactRels = new List<String>();
    for (String k : info.fieldMap.keySet()) {
      Schema.DescribeFieldResult d = info.field(k);
      if (!d.isAccessible()) {
        continue;
      }
      if (d.getType() == Schema.DisplayType.EMAIL) {
        emailFields.add(d.getName());
        labels.put(d.getName(), d.getLabel());
      } else if (
        contactsReadable &&
        d.getType() == Schema.DisplayType.REFERENCE &&
        d.getRelationshipName() != null &&
        !d.isNamePointing() &&
        d.getReferenceTo().size() == 1 &&
        d.getReferenceTo()[0] == Contact.SObjectType &&
        contactRels.size() < 5
      ) {
        contactRels.add(d.getRelationshipName());
        labels.put(d.getRelationshipName(), d.getLabel());
      }
    }
    if (!emailFields.isEmpty() || !contactRels.isEmpty()) {
      List<String> cols = new List<String>{ 'Id' };
      cols.addAll(emailFields);
      for (String rel : contactRels) {
        cols.add(rel + '.Name');
        cols.add(rel + '.Email');
      }
      List<SObject> rows = Database.queryWithBinds(
        'SELECT ' +
          String.join(cols, ', ') +
          ' FROM ' +
          info.name +
          ' WHERE Id = :rid LIMIT 1',
        new Map<String, Object>{ 'rid' => recordId },
        AccessLevel.USER_MODE
      );
      if (!rows.isEmpty()) {
        SObject row = rows[0];
        for (String f : emailFields) {
          addRecipient(out, byAddress, labels.get(f), (String) row.get(f));
        }
        for (String rel : contactRels) {
          SObject c = row.getSObject(rel);
          if (c != null) {
            addRecipient(
              out,
              byAddress,
              c.get('Name') + ' (' + labels.get(rel) + ')',
              (String) c.get('Email')
            );
          }
        }
      }
    }
    if (contactsReadable) {
      addPrimaryContacts(info, recordId, out, byAddress);
    }
    return out;
  }

  private static void addPrimaryContacts(
    ODQueryPlanner.ObjectInfo info,
    Id recordId,
    List<Recipient> out,
    Map<String, Recipient> byAddress
  ) {
    // The first contact role list (OpportunityContactRole, AccountContactRole, ...) with a primary flag.
    Schema.DescribeSObjectResult roleObject;
    String parentField;
    for (Schema.ChildRelationship cr : info.childRelationships()) {
      if (!String.valueOf(cr.getChildSObject()).endsWith('ContactRole')) {
        continue;
      }
      Schema.DescribeSObjectResult cd = cr.getChildSObject()
        .getDescribe(SObjectDescribeOptions.DEFERRED);
      Map<String, Schema.SObjectField> fields = cd.fields.getMap();
      if (
        cd.isAccessible() &&
        cd.isQueryable() &&
        fields.containsKey('isprimary') &&
        fields.containsKey('contactid')
      ) {
        roleObject = cd;
        parentField = cr.getField().getDescribe().getName();
        break;
      }
    }
    if (roleObject == null) {
      return;
    }
    List<SObject> roles = Database.queryWithBinds(
      'SELECT Contact.Name, Contact.Email FROM ' +
        roleObject.getName() +
        ' WHERE ' +
        parentField +
        ' = :rid AND IsPrimary = TRUE LIMIT 1',
      new Map<String, Object>{ 'rid' => recordId },
      AccessLevel.USER_MODE
    );
    SObject c = roles.isEmpty() ? null : roles[0].getSObject('Contact');
    if (c != null) {
      addRecipient(
        out,
        byAddress,
        c.get('Name') + ' (Primary contact)',
        (String) c.get('Email')
      );
    }
  }

  private static void addRecipient(
    List<Recipient> out,
    Map<String, Recipient> byAddress,
    String label,
    String address
  ) {
    if (
      String.isBlank(address) || byAddress.containsKey(address.toLowerCase())
    ) {
      return;
    }
    Recipient r = new Recipient();
    r.label = label;
    r.address = address;
    byAddress.put(address.toLowerCase(), r);
    out.add(r);
  }

  // ------------------------------------------------------------------ packs

  /**
   * Active packs for the record's object that contain at least one template, leaving out packs
   * with a template the user may not use (Required_Permission__c).
   */
  @AuraEnabled(cacheable=true)
  public static List<PackOption> getPacks(Id recordId) {
    try {
      List<PackOption> out = new List<PackOption>();
      if (recordId == null) {
        return out;
      }
      String objectName = String.valueOf(recordId.getSObjectType());
      for (Document_Pack__c p : [
        SELECT
          Id,
          Name,
          Description__c,
          (
            SELECT Template__r.Name, Template__r.Required_Permission__c
            FROM Items__r
            WHERE Template__c != NULL
            ORDER BY Order__c ASC NULLS LAST, Name ASC
          )
        FROM Document_Pack__c
        WHERE Active__c = TRUE AND Root_Object__c = :objectName
        WITH USER_MODE
        ORDER BY Name
        LIMIT 200
      ]) {
        if (p.Items__r.isEmpty() || !canUseAll(p.Items__r)) {
          continue;
        }
        PackOption o = new PackOption();
        o.id = p.Id;
        o.name = p.Name;
        o.description = p.Description__c;
        for (Document_Pack_Item__c item : p.Items__r) {
          o.templateNames.add(item.Template__r.Name);
        }
        out.add(o);
      }
      return out;
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /**
   * Merges every template of a pack for the record in one transaction and one query set:
   * { generationId, fileName, parts: [ MergeResult ] } in item order. The browser renders each
   * part, joins them with odDocify.mergePdfs and calls complete with the generationId.
   */
  @AuraEnabled
  public static Map<String, Object> preparePack(Id packId, Id recordId) {
    try {
      Document_Pack__c pack = ODGenerationService.loadPack(packId, recordId);
      List<Id> templateIds = new List<Id>();
      for (Document_Pack_Item__c item : pack.Items__r) {
        if (item.Template__c != null) {
          templateIds.add(item.Template__c);
        }
      }
      Map<Id, Document_Template__c> templates = new Map<Id, Document_Template__c>(
        [
          SELECT Id, Name, Active__c, Active_Version__c, Required_Permission__c
          FROM Document_Template__c
          WHERE Id IN :templateIds
          WITH USER_MODE
        ]
      );
      Set<Id> versionIds = new Set<Id>();
      for (Id tid : templateIds) {
        Document_Template__c t = templates.get(tid);
        if (t == null || t.Active_Version__c == null || t.Active__c != true) {
          throw new ODException(
            'A template in pack "' +
              pack.Name +
              '" is missing, inactive or unpublished' +
              (t == null ? '.' : ': ' + t.Name + '.')
          );
        }
        ODTemplateAccess.checkCanUse(t);
        versionIds.add(t.Active_Version__c);
      }
      Map<Id, ODMergeService.Source> sources = ODMergeService.loadVersions(
        versionIds
      );
      List<ODMergeService.Source> srcs = new List<ODMergeService.Source>();
      List<String> formatWarnings = new List<String>();
      for (Id tid : templateIds) {
        ODMergeService.Source src = sources.get(
          templates.get(tid).Active_Version__c
        );
        if (src == null) {
          throw new ODException(
            'A template version in pack "' +
              pack.Name +
              '" was not found, or you don\'t have access to it.'
          );
        }
        if (src.outputFormat == ODMergeService.FORMAT_DOCX) {
          formatWarnings.add(
            'Template "' +
              src.templateName +
              '" makes Word files; in a pack it is rendered as PDF so the parts can be joined.'
          );
          src.outputFormat = ODMergeService.FORMAT_PDF;
        }
        srcs.add(src);
      }
      String pattern = String.isBlank(pack.File_Name_Pattern__c)
        ? null
        : pack.File_Name_Pattern__c;
      Map<String, String> plain = new Map<String, String>();
      plain.put(
        'fileName',
        pattern == null ? ODMergeService.DEFAULT_FILE_NAME_PATTERN : pattern
      );
      ODMergeService.Shared shared = ODMergeService.mergeShared(
        srcs,
        new List<Id>{ recordId },
        plain,
        null
      );
      List<ODMergeService.MergeResult> parts = shared.parts.get(recordId);
      if (parts == null) {
        throw new ODException(
          'Record not found, or you don\'t have access to it.'
        );
      }
      String merged = shared.texts.get(recordId).get('fileName');
      String fileName = ODMergeService.safeFileName(
        pattern == null ? pack.Name + ' - ' + merged : merged,
        ODMergeService.FORMAT_PDF
      );
      Integer mergeMs = 0;
      for (ODMergeService.MergeResult p : parts) {
        mergeMs += p.queryMs + p.mergeMs;
        p.warnings.addAll(formatWarnings);
      }
      Document_Generation__c g = new Document_Generation__c(
        Template_Version__c = srcs[0].versionId,
        Pack__c = pack.Id,
        Record_Id__c = String.valueOf(recordId),
        Renderer__c = 'In_Browser',
        Status__c = ODGenerationService.STATUS_PREPARED,
        Merge_ms__c = mergeMs,
        Output_Format__c = ODMergeService.FORMAT_PDF
      );
      Database.insert(g, AccessLevel.USER_MODE);
      return new Map<String, Object>{
        'generationId' => g.Id,
        'fileName' => fileName,
        'parts' => parts
      };
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  // ------------------------------------------------------------------ list view (batch)

  /** Most records startBatch takes in one request (the Generate Documents list button). */
  public static final Integer MAX_BATCH_RECORDS = 2000;
  private static final Integer MAX_BATCH_FAILURES = 100;
  private static final Integer MAX_BATCH_OUTPUTS = 200;
  private static final Set<String> FINISHED_JOB_STATUSES = new Set<String>{
    'Completed',
    'Failed',
    'Aborted'
  };
  /**
   * How long after a run's first job its other slice jobs may have been created. ODBulkRun
   * enqueues every slice in one transaction, so they are milliseconds apart; the margin covers a
   * slow transaction and CreatedDate's one-second resolution.
   */
  @TestVisible
  private static final Integer RUN_WINDOW_SECONDS = 10;
  /** Test seam: the jobs of the run, in place of the AsyncApexJob query. */
  @TestVisible
  private static List<AsyncApexJob> runJobsOverride;

  /**
   * Seconds after its batch job ended that a run's ZIP or combined PDF is waited for:
   * ODBatchGenerate.finish builds them after the job is Completed.
   */
  @TestVisible
  private static Integer consolidatedWaitSeconds = 600;
  /** Records per query of keptGenerations. */
  private static final Integer UNCHANGED_QUERY_RECORDS = 200;

  public class BatchProgress {
    /**
     * The run's status across all its jobs: the AsyncApexJob.Status of the first job that has
     * not finished, else Failed, Aborted or Completed. Null when the job is not the running
     * user's.
     */
    @AuraEnabled
    public String jobStatus;
    /** The first AsyncApexJob.ExtendedStatus among the run's jobs (the first error of a failed chunk or slice). */
    @AuraEnabled
    public String jobError;
    @AuraEnabled
    public Integer total = 0;
    @AuraEnabled
    public Integer succeeded = 0;
    @AuraEnabled
    public Integer failed = 0;
    /**
     * Records the run left out because their document is unchanged (skipUnchanged); counted once
     * the run has finished. They are not in `succeeded` or `outputs`.
     */
    @AuraEnabled
    public Integer skipped = 0;
    /** Queued or Running generations, and records with no generation yet. */
    @AuraEnabled
    public Integer queued = 0;
    @AuraEnabled
    public Boolean finished = false;
    @AuraEnabled
    public List<BatchFailure> failures = new List<BatchFailure>();
    /** Succeeded records with their files, in selection order; filled once the run has finished. */
    @AuraEnabled
    public List<BatchOutput> outputs = new List<BatchOutput>();
    /** The run's ZIP and combined PDF, when it asked for them; filled once the run has finished. */
    @AuraEnabled
    public List<BatchConsolidated> consolidated = new List<BatchConsolidated>();
  }

  /** One consolidated file of a run (ODConsolidatedOutput): its ZIP or its combined PDF. */
  public class BatchConsolidated {
    @AuraEnabled
    public Id generationId;
    @AuraEnabled
    public String generationName;
    /** ZIP or PDF (Output_Format__c). */
    @AuraEnabled
    public String format;
    /** ContentDocument Id of the file; null when it could not be built. */
    @AuraEnabled
    public Id contentDocumentId;
    /** ODGenerationService.downloadUrl of the file; null when it could not be built. */
    @AuraEnabled
    public String downloadUrl;
    /** Records in the file (Record_Count__c). */
    @AuraEnabled
    public Integer recordCount;
    /** Why the file could not be built, or which records were left out of it; null when complete. */
    @AuraEnabled
    public String message;
  }

  public class BatchOutput {
    @AuraEnabled
    public Id generationId;
    @AuraEnabled
    public String generationName;
    @AuraEnabled
    public Id recordId;
    @AuraEnabled
    public String recordName;
    /** ContentDocument Id of the generated file (Output_File_Id__c). */
    @AuraEnabled
    public Id contentDocumentId;
  }

  public class BatchFailure {
    /** Null when the record has no generation (the batch chunk failed before logging one). */
    @AuraEnabled
    public Id generationId;
    @AuraEnabled
    public String generationName;
    @AuraEnabled
    public Id recordId;
    @AuraEnabled
    public String recordName;
    @AuraEnabled
    public String error;
  }

  /**
   * Starts a bulk run (ODBulkRun) for the records selected in a list view and returns the Id of
   * its first AsyncApexJob: the ODBatchGenerate job, or the first ODGenerationJob slice when the
   * Bulk_Parallel_Jobs__c setting is above 1. Applies the template checks of prepare, plus object access; sharing is checked per record
   * during the run (user mode), where a record the user can't read becomes a Failed generation.
   */
  public static Id startBatch(Id templateId, List<Id> recordIds) {
    return startBatch(templateId, recordIds, false, false);
  }

  /**
   * As startBatch(templateId, recordIds), also building one ZIP of every file and/or one combined
   * PDF of all records when the run ends (ODBatchGenerate.Options), saved to the running user's
   * own files. Either one keeps the run in one batch job, and a ZIP limits it to
   * ODBatchGenerate.MAX_CONSOLIDATED_RECORDS records. A combined PDF is refused for a Word
   * template.
   */
  public static Id startBatch(
    Id templateId,
    List<Id> recordIds,
    Boolean zip,
    Boolean combinedPdf
  ) {
    return startBatch(templateId, recordIds, zip, combinedPdf, false);
  }

  /**
   * As startBatch(templateId, recordIds, zip, combinedPdf), leaving out the records whose
   * document is unchanged when skipUnchanged is true (ODBatchGenerate.Options.skipUnchanged).
   */
  @AuraEnabled
  public static Id startBatch(
    Id templateId,
    List<Id> recordIds,
    Boolean zip,
    Boolean combinedPdf,
    Boolean skipUnchanged
  ) {
    try {
      List<Id> ids = distinctIds(recordIds);
      if (ids.isEmpty()) {
        throw new ODException('Select at least one record.');
      }
      checkBatchSize(ids.size());
      Document_Template__c t = activeTemplate(templateId);
      if (t.Active__c != true) {
        throw new ODException('Template "' + t.Name + '" is not active.');
      }
      Schema.SObjectType type = ids[0].getSObjectType();
      for (Id rid : ids) {
        String recordType = String.valueOf(rid.getSObjectType());
        if (!recordType.equalsIgnoreCase(t.Root_Object__c)) {
          throw new ODException(
            'Template "' +
              t.Name +
              '" is for ' +
              t.Root_Object__c +
              ' records, not ' +
              recordType +
              '.'
          );
        }
      }
      Schema.DescribeSObjectResult d = type.getDescribe(
        SObjectDescribeOptions.DEFERRED
      );
      if (!d.isAccessible()) {
        throw new ODException(
          'You don\'t have access to ' + d.getLabelPlural() + '.'
        );
      }
      if (!Schema.SObjectType.Document_Generation__c.isCreateable()) {
        throw new ODException(
          'You don\'t have permission to generate documents. Ask your admin for the Open Documents User permission set.'
        );
      }
      if (
        combinedPdf == true &&
        ODMergeService.normaliseTemplateType(t.Template_Type__c) ==
        ODMergeService.TEMPLATE_TYPE_WORD
      ) {
        // As ODBatchGenerateAction: a Word template's documents are Word files.
        throw new ODException(
          'Template "' +
            t.Name +
            '" is a Word template, so its documents are Word files and can\'t be joined into one combined PDF. Create a ZIP instead, or use an HTML template.'
        );
      }
      ODBatchGenerate.Options options;
      if (zip == true || combinedPdf == true || skipUnchanged == true) {
        options = new ODBatchGenerate.Options();
        options.zip = zip == true;
        options.combinedPdf = combinedPdf == true;
        options.skipUnchanged = skipUnchanged == true;
      }
      try {
        return ODBulkRun.start(t.Id, ids, options);
      } catch (AsyncException e) {
        throw new ODException(
          'Salesforce could not start the background job: ' + e.getMessage()
        );
      }
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /**
   * Progress of a startBatch run: the latest generation per record among those the running user
   * created for the template since the run's first job started (all read in user mode). A
   * parallel run has one job per slice (see runJobs): it is pending while any of them is, and
   * reports the first error among them.
   */
  public static BatchProgress getBatchProgress(
    Id jobId,
    Id templateId,
    List<Id> recordIds
  ) {
    return getBatchProgress(jobId, templateId, recordIds, false, false);
  }

  /**
   * As getBatchProgress(jobId, templateId, recordIds), for a run that startBatch started with a
   * ZIP and/or a combined PDF: the run is not finished until each of those files has its row.
   * ODBatchGenerate.finish builds them in a transaction of its own after the batch job is
   * Completed, so for a short while every document exists and the files don't yet.
   */
  public static BatchProgress getBatchProgress(
    Id jobId,
    Id templateId,
    List<Id> recordIds,
    Boolean zip,
    Boolean combinedPdf
  ) {
    return getBatchProgress(
      jobId,
      templateId,
      recordIds,
      zip,
      combinedPdf,
      false
    );
  }

  /**
   * As getBatchProgress(jobId, templateId, recordIds, zip, combinedPdf), for a run that
   * startBatch started with skipUnchanged. A skipped record gets no generation, so the run
   * leaves nothing to read for it: once every job of the run has completed without an error, a
   * record with no generation from the run is counted in `skipped` when it has a generation the
   * run can have kept (keptGenerations), and as failed otherwise. When a job reported an
   * error, records without a generation are all failures: the run can't tell which of them it
   * checked.
   */
  @AuraEnabled
  public static BatchProgress getBatchProgress(
    Id jobId,
    Id templateId,
    List<Id> recordIds,
    Boolean zip,
    Boolean combinedPdf,
    Boolean skipUnchanged
  ) {
    try {
      List<Id> ids = distinctIds(recordIds);
      checkBatchSize(ids.size());
      BatchProgress p = new BatchProgress();
      p.total = ids.size();
      AsyncApexJob job = ownJob(jobId);
      Datetime since = Datetime.newInstanceGmt(1970, 1, 1);
      Boolean jobsDone = true;
      if (job != null) {
        since = job.CreatedDate;
        Set<String> ended = new Set<String>();
        for (AsyncApexJob j : runJobs(job)) {
          if (FINISHED_JOB_STATUSES.contains(j.Status)) {
            ended.add(j.Status);
          } else if (jobsDone) {
            jobsDone = false;
            p.jobStatus = j.Status;
          }
          if (p.jobError == null && String.isNotBlank(j.ExtendedStatus)) {
            p.jobError = j.ExtendedStatus;
          }
        }
        if (jobsDone) {
          p.jobStatus = ended.contains('Failed')
            ? 'Failed'
            : (ended.contains('Aborted') ? 'Aborted' : 'Completed');
        }
      }
      Set<String> wanted = new Set<String>();
      for (Id rid : ids) {
        wanted.add(String.valueOf(rid));
      }
      Map<String, Document_Generation__c> latest = new Map<String, Document_Generation__c>();
      if (!wanted.isEmpty() && templateId != null) {
        Id me = UserInfo.getUserId();
        for (Document_Generation__c g : [
          SELECT Id, Name, Record_Id__c, Status__c, Error__c, Output_File_Id__c
          FROM Document_Generation__c
          WHERE
            Record_Id__c IN :wanted
            AND Template_Version__r.Template__c = :templateId
            AND Pack__c = NULL
            AND CreatedById = :me
            AND CreatedDate >= :since
            AND Status__c != :ODGenerationService.STATUS_PREPARED
          WITH USER_MODE
          ORDER BY CreatedDate ASC, Name ASC
          LIMIT 10000
        ]) {
          latest.put(g.Record_Id__c, g);
        }
      }
      Integer pending = 0;
      List<Id> missing = new List<Id>();
      List<Document_Generation__c> done = new List<Document_Generation__c>();
      for (Id rid : ids) {
        Document_Generation__c g = latest.get(String.valueOf(rid));
        if (g == null) {
          missing.add(rid);
        } else if (g.Status__c == ODGenerationService.STATUS_SUCCEEDED) {
          p.succeeded++;
          done.add(g);
        } else if (
          g.Status__c == ODGenerationService.STATUS_FAILED ||
          g.Status__c == ODGenerationService.STATUS_CANCELLED
        ) {
          p.failed++;
          addFailure(p, g.Id, g.Name, rid, g.Error__c);
        } else {
          pending++;
        }
      }
      Boolean jobDone = job == null ? missing.isEmpty() : jobsDone;
      p.finished = jobDone && pending == 0;
      if (p.finished && job != null && templateId != null) {
        addConsolidated(p, templateId, since);
        List<String> formats = new List<String>();
        if (combinedPdf == true) {
          formats.add(ODMergeService.FORMAT_PDF);
        }
        if (zip == true) {
          formats.add(ODConsolidatedOutput.FORMAT_ZIP);
        }
        if (awaitsConsolidated(p, job, formats)) {
          p.finished = false;
          p.consolidated.clear();
        }
      }
      if (p.finished) {
        String reason = String.isBlank(p.jobError)
          ? 'No document was generated.'
          : p.jobError;
        Set<String> kept = skipUnchanged == true &&
          job != null &&
          p.jobStatus == 'Completed' &&
          String.isBlank(p.jobError)
          ? keptGenerations(templateId, missing)
          : new Set<String>();
        for (Id rid : missing) {
          if (kept.contains(String.valueOf(rid))) {
            p.skipped++;
            continue;
          }
          p.failed++;
          addFailure(p, null, null, rid, reason);
        }
        addOutputs(p, done);
      } else {
        p.queued = pending + missing.size();
      }
      nameRecords(p);
      return p;
    } catch (Exception e) {
      throw auraError(e);
    }
  }

  /**
   * The records among `recordIds` (as 18-character Ids) that have what a skipUnchanged run
   * compares with: a succeeded generation of the template with a file and a content hash. The
   * caller passes records with no generation of the run, so what is found is older than the run.
   * Read in user mode, 200 records per query.
   */
  private static Set<String> keptGenerations(
    Id templateId,
    List<Id> recordIds
  ) {
    Set<String> found = new Set<String>();
    if (templateId == null) {
      return found;
    }
    for (Integer i = 0; i < recordIds.size(); i += UNCHANGED_QUERY_RECORDS) {
      Set<String> wanted = new Set<String>();
      for (
        Integer k = i;
        k < Math.min(recordIds.size(), i + UNCHANGED_QUERY_RECORDS);
        k++
      ) {
        wanted.add(String.valueOf(recordIds[k]));
      }
      for (Document_Generation__c g : [
        SELECT Record_Id__c
        FROM Document_Generation__c
        WHERE
          Record_Id__c IN :wanted
          AND Template_Version__r.Template__c = :templateId
          AND Status__c = :ODGenerationService.STATUS_SUCCEEDED
          AND Output_File_Id__c != NULL
          AND Content_Hash__c != NULL
          AND Pack__c = NULL
          AND Record_Count__c = NULL
        WITH USER_MODE
        ORDER BY CreatedDate DESC
        LIMIT 2000
      ]) {
        found.add(g.Record_Id__c);
      }
    }
    return found;
  }

  private static void checkBatchSize(Integer size) {
    if (size > MAX_BATCH_RECORDS) {
      throw new ODException(
        'Select at most ' +
          MAX_BATCH_RECORDS.format() +
          ' records at a time. You selected ' +
          size.format() +
          '.'
      );
    }
  }

  /** The Ids without blanks and repeats, in their first order. */
  private static List<Id> distinctIds(List<Id> ids) {
    List<Id> out = new List<Id>();
    Set<Id> seen = new Set<Id>();
    if (ids != null) {
      for (Id i : ids) {
        if (i != null && seen.add(i)) {
          out.add(i);
        }
      }
    }
    return out;
  }

  /** The running user's own job, or null (someone else's job, or AsyncApexJob is not readable). */
  private static AsyncApexJob ownJob(Id jobId) {
    if (jobId == null) {
      return null;
    }
    Id me = UserInfo.getUserId();
    try {
      List<AsyncApexJob> jobs = [
        SELECT
          Id,
          Status,
          ExtendedStatus,
          CreatedDate,
          CompletedDate,
          JobType,
          ApexClassId
        FROM AsyncApexJob
        WHERE Id = :jobId AND CreatedById = :me
        WITH USER_MODE
        LIMIT 1
      ];
      return jobs.isEmpty() ? null : jobs[0];
    } catch (QueryException e) {
      return null;
    }
  }

  /**
   * The jobs of the run that `first` started, oldest first. A batch run is that one job. A
   * parallel run (ODBulkRun) is one Queueable per slice, all enqueued in one transaction and
   * stored nowhere, so they are found as the running user's Queueables of the same class created
   * from the first job's CreatedDate to RUN_WINDOW_SECONDS after it. A job chained later for the
   * rest of a slice is not needed here: its documents are Queued rows, which keep the run pending.
   * Another parallel run the same user starts within the window is counted with this one, which
   * can only keep the run pending a little longer.
   */
  @TestVisible
  private static List<AsyncApexJob> runJobs(AsyncApexJob first) {
    if (runJobsOverride != null) {
      return runJobsOverride;
    }
    if (first.JobType != 'Queueable') {
      return new List<AsyncApexJob>{ first };
    }
    Id me = UserInfo.getUserId();
    Datetime fromTime = first.CreatedDate;
    Datetime toTime = fromTime.addSeconds(RUN_WINDOW_SECONDS);
    try {
      return [
        SELECT Id, Status, ExtendedStatus, CreatedDate
        FROM AsyncApexJob
        WHERE
          CreatedById = :me
          AND JobType = 'Queueable'
          AND ApexClassId = :first.ApexClassId
          AND CreatedDate >= :fromTime
          AND CreatedDate <= :toTime
        WITH USER_MODE
        ORDER BY CreatedDate, Id
        LIMIT 200
      ];
    } catch (QueryException e) {
      return new List<AsyncApexJob>{ first };
    }
  }

  private static void addFailure(
    BatchProgress p,
    Id generationId,
    String generationName,
    Id recordId,
    String error
  ) {
    if (p.failures.size() >= MAX_BATCH_FAILURES) {
      return;
    }
    BatchFailure f = new BatchFailure();
    f.generationId = generationId;
    f.generationName = generationName;
    f.recordId = recordId;
    f.error = String.isBlank(error) ? 'Unknown error' : error.left(1000);
    p.failures.add(f);
  }

  private static void addOutputs(
    BatchProgress p,
    List<Document_Generation__c> succeeded
  ) {
    for (Document_Generation__c g : succeeded) {
      if (p.outputs.size() >= MAX_BATCH_OUTPUTS) {
        return;
      }
      BatchOutput o = new BatchOutput();
      o.generationId = g.Id;
      o.generationName = g.Name;
      o.recordId = (Id) g.Record_Id__c;
      o.contentDocumentId = String.isBlank(g.Output_File_Id__c)
        ? null
        : (Id) g.Output_File_Id__c;
      p.outputs.add(o);
    }
  }

  /**
   * The ZIP and the combined PDF of a run that startBatch started with them: the first
   * consolidated row (Record_Count__c set) of each format that the running user created for the
   * template since the run's job started, linked to the user as startBatch runs are. Read in
   * user mode. ODBatchGenerate.finish writes them after its job is Completed (awaitsConsolidated).
   */
  private static void addConsolidated(
    BatchProgress p,
    Id templateId,
    Datetime since
  ) {
    Id me = UserInfo.getUserId();
    String mine = String.valueOf(me);
    Set<String> formats = new Set<String>();
    for (Document_Generation__c g : [
      SELECT
        Id,
        Name,
        Status__c,
        Error__c,
        Output_Format__c,
        Output_File_Id__c,
        Record_Count__c
      FROM Document_Generation__c
      WHERE
        Record_Count__c != NULL
        AND Record_Id__c = :mine
        AND Template_Version__r.Template__c = :templateId
        AND CreatedById = :me
        AND CreatedDate >= :since
      WITH USER_MODE
      ORDER BY CreatedDate ASC, Name ASC
      LIMIT 20
    ]) {
      if (!formats.add(g.Output_Format__c)) {
        continue;
      }
      BatchConsolidated c = new BatchConsolidated();
      c.generationId = g.Id;
      c.generationName = g.Name;
      c.format = g.Output_Format__c;
      c.recordCount = g.Record_Count__c?.intValue();
      Boolean saved =
        g.Status__c == ODGenerationService.STATUS_SUCCEEDED &&
        String.isNotBlank(g.Output_File_Id__c);
      if (saved) {
        c.contentDocumentId = (Id) g.Output_File_Id__c;
        c.downloadUrl = ODGenerationService.downloadUrl(c.contentDocumentId);
      }
      c.message = String.isBlank(g.Error__c)
        ? (saved ? null : 'The file could not be built.')
        : g.Error__c.left(1000);
      p.consolidated.add(c);
    }
  }

  /**
   * True while a finished run's requested ZIP or combined PDF (formats) has no row yet and may
   * still arrive: the job is Completed without an error and ended less than
   * consolidatedWaitSeconds ago. When a file is missing and no longer expected, it is listed
   * without a link, with the reason.
   */
  private static Boolean awaitsConsolidated(
    BatchProgress p,
    AsyncApexJob job,
    List<String> formats
  ) {
    Set<String> missing = new Set<String>(formats);
    for (BatchConsolidated c : p.consolidated) {
      missing.remove(c.format);
    }
    if (missing.isEmpty()) {
      return false;
    }
    if (
      p.jobStatus == 'Completed' &&
      String.isBlank(p.jobError) &&
      job.CompletedDate != null &&
      job.CompletedDate.addSeconds(consolidatedWaitSeconds) > System.now()
    ) {
      return true;
    }
    for (String format : formats) {
      if (missing.contains(format)) {
        BatchConsolidated c = new BatchConsolidated();
        c.format = format;
        c.message =
          'The file was not saved: the background job ended before it was built' +
          (String.isBlank(p.jobError) ? '.' : ' (' + p.jobError + ').');
        p.consolidated.add(c);
      }
    }
    return false;
  }

  /** Fills recordName of failures and outputs from the object's name field, where the user can read it. */
  private static void nameRecords(BatchProgress p) {
    Set<Id> ids = new Set<Id>();
    for (BatchFailure f : p.failures) {
      ids.add(f.recordId);
    }
    for (BatchOutput o : p.outputs) {
      ids.add(o.recordId);
    }
    Map<Id, String> names = recordNames(ids);
    for (BatchFailure f : p.failures) {
      f.recordName = names.get(f.recordId);
    }
    for (BatchOutput o : p.outputs) {
      o.recordName = names.get(o.recordId);
    }
  }

  /** Name field values of records of one object (the first Id's), read in user mode. */
  private static Map<Id, String> recordNames(Set<Id> recordIds) {
    Map<Id, String> names = new Map<Id, String>();
    if (recordIds.isEmpty()) {
      return names;
    }
    Schema.SObjectType type = new List<Id>(recordIds)[0].getSObjectType();
    Set<Id> ids = new Set<Id>();
    for (Id rid : recordIds) {
      if (rid.getSObjectType() == type) {
        ids.add(rid);
      }
    }
    String nameField;
    for (
      Schema.SObjectField sf : type.getDescribe(SObjectDescribeOptions.DEFERRED)
        .fields.getMap()
        .values()
    ) {
      Schema.DescribeFieldResult fd = sf.getDescribe();
      if (fd.isNameField()) {
        nameField = fd.isAccessible() ? fd.getName() : null;
        break;
      }
    }
    if (nameField == null) {
      return names;
    }
    try {
      for (
        SObject row : Database.queryWithBinds(
          'SELECT Id, ' +
            nameField +
            ' FROM ' +
            String.valueOf(type) +
            ' WHERE Id IN :ids',
          new Map<String, Object>{ 'ids' => ids },
          AccessLevel.USER_MODE
        )
      ) {
        names.put(row.Id, String.valueOf(row.get(nameField)));
      }
    } catch (Exception e) {
      return new Map<Id, String>();
    }
    return names;
  }

  // ------------------------------------------------------------------ helpers

  /**
   * The generations dashboard when the running user can see it (its folder is shared with them),
   * otherwise null. The link on the home page is optional, so a failed lookup never fails the metrics.
   */
  private static Id dashboardId() {
    try {
      for (Dashboard d : [
        SELECT Id
        FROM Dashboard
        WHERE DeveloperName = :DASHBOARD_NAME
        WITH USER_MODE
        LIMIT 1
      ]) {
        return d.Id;
      }
    } catch (Exception e) {
      System.debug(
        LoggingLevel.FINE,
        'Dashboard lookup failed: ' + e.getMessage()
      );
    }
    return null;
  }

  /** Nearest-rank percentile of a sorted list. */
  @TestVisible
  private static Integer percentile(List<Decimal> sorted, Integer p) {
    Integer rank = (Integer) Math.ceil(p / 100.0 * sorted.size());
    Integer idx = Math.max(0, Math.min(sorted.size() - 1, rank - 1));
    return sorted[idx].intValue();
  }

  private static Document_Template__c activeTemplate(Id templateId) {
    ODTemplateAccess.checkCanGenerate();
    List<Document_Template__c> ts = [
      SELECT
        Id,
        Name,
        Active__c,
        Active_Version__c,
        Required_Permission__c,
        Root_Object__c,
        Template_Type__c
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
    ODTemplateAccess.checkCanUse(ts[0]);
    if (ts[0].Active_Version__c == null) {
      throw new ODException(
        'Template "' + ts[0].Name + '" has no published version.'
      );
    }
    return ts[0];
  }

  /** False when any item's template needs a permission the user doesn't have. */
  private static Boolean canUseAll(List<Document_Pack_Item__c> items) {
    for (Document_Pack_Item__c item : items) {
      if (!ODTemplateAccess.canUse(item.Template__r)) {
        return false;
      }
    }
    return true;
  }

  private static Document_Generation__c loadGeneration(Id generationId) {
    ODTemplateAccess.checkCanGenerate();
    List<Document_Generation__c> gs = [
      SELECT
        Id,
        Record_Id__c,
        Merge_ms__c,
        Status__c,
        Output_Format__c,
        Output_File_Id__c,
        Duration_ms__c,
        Template_Version__c,
        Pack__c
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
    CompleteResult r = new CompleteResult();
    r.generationId = g.Id;
    r.contentVersionId = contentVersionId;
    r.contentDocumentId = contentDocumentId;
    if (
      g.Status__c == ODGenerationService.STATUS_SUCCEEDED &&
      g.Output_File_Id__c == contentDocumentId
    ) {
      // Already completed with this file (a retried call): a finished log row is read-only.
      r.durationMs = g.Duration_ms__c == null
        ? null
        : g.Duration_ms__c.intValue();
      return r;
    }
    Integer mergeMs = g.Merge_ms__c == null ? 0 : g.Merge_ms__c.intValue();
    Integer render = renderMs == null ? 0 : renderMs;
    g.Status__c = ODGenerationService.STATUS_SUCCEEDED;
    g.Render_ms__c = render;
    g.Page_Count__c = pageCount;
    g.Output_File_Id__c = contentDocumentId;
    g.Duration_ms__c = mergeMs + render + saveMs;
    g.Error__c = null;
    Database.update(g, AccessLevel.USER_MODE);
    publishFinished(g.Id);
    r.durationMs = (Integer) g.Duration_ms__c;
    return r;
  }

  /** Publishes Document_Generation_Event__e for a generation the browser path just finished. */
  private static void publishFinished(Id generationId) {
    if (!ODSettings.publishEvents()) {
      return;
    }
    List<Document_Generation__c> rows = [
      SELECT
        Id,
        Record_Id__c,
        Status__c,
        Output_File_Id__c,
        Renderer__c,
        Error__c,
        Template_Version__r.Template__c
      FROM Document_Generation__c
      WHERE Id = :generationId
      WITH USER_MODE
      LIMIT 1
    ];
    if (rows.isEmpty()) {
      return;
    }
    ODGenerationEvents.publish(
      new List<Document_Generation_Event__e>{
        ODGenerationEvents.forRow(
          rows[0],
          rows[0].Template_Version__r?.Template__c
        )
      }
    );
  }

  private static GenerationRow toRow(Document_Generation__c g) {
    GenerationRow r = new GenerationRow();
    r.id = g.Id;
    r.name = g.Name;
    r.templateName = g.Pack__r?.Name != null
      ? g.Pack__r.Name
      : g.Template_Version__r?.Template__r?.Name;
    r.outputFormat = g.Output_Format__c;
    r.emailedTo = g.Emailed_To__c;
    r.emailedAt = g.Emailed_At__c;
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

  /**
   * The error a controller method throws: an AuraHandledException with a readable message.
   * Salesforce allows that type only for Lightning and Visualforce; creating one in an Apex REST
   * request ends the request with an uncatchable LimitException (500 APEX_ERROR). The REST
   * resources call these controller methods, so in a REST request the error is an ODException
   * with the same message, which the resource catches and answers.
   */
  public static Exception auraError(Exception e) {
    Boolean rest = RestContext.request != null;
    if (
      e instanceof AuraHandledException || (rest && e instanceof ODException)
    ) {
      return e;
    }
    String msg = e.getMessage();
    if (e instanceof DmlException) {
      msg = ((DmlException) e).getDmlMessage(0);
    }
    if (rest) {
      return new ODException(msg);
    }
    AuraHandledException ae = new AuraHandledException(msg);
    ae.setMessage(msg);
    return ae;
  }
}
