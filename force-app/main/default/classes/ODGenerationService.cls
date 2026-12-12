/**
 * Server-side document generation for automation (Flow, Agentforce, batch, REST) and the
 * native button path. Bulk-safe: one template version load and one query set per template
 * version, renders in order while CPU, heap and callout budgets last, then saves all files and
 * Document_Generation__c rows in a few DML statements. Work beyond the budget is written as
 * Queued generations and finished by ODGenerationJob in the background.
 *
 * Renderer: the hosted renderer when Document_Settings__mdt enables it and names a Named
 * Credential, otherwise the native renderer (Blob.toPdf).
 */
public with sharing class ODGenerationService {
  public static final String RENDERER_NATIVE = 'Native';
  public static final String RENDERER_HOSTED = 'Hosted';
  public static final String STATUS_SUCCEEDED = 'Succeeded';
  public static final String STATUS_FAILED = 'Failed';
  public static final String STATUS_QUEUED = 'Queued';
  public static final String STATUS_RUNNING = 'Running';
  public static final String STATUS_CANCELLED = 'Cancelled';

  @TestVisible
  private static ODRenderer rendererOverride;
  @TestVisible
  private static Decimal cpuBudgetRatio = 0.7;
  @TestVisible
  private static Integer maxSyncDocuments;

  public class Request {
    public Id templateId;
    public String templateName;
    public Id recordId;
    public String fileName;
    public Boolean attachToRecord = true;
    /** Optional renderer: Native or Hosted. Default: hosted when configured, else native. */
    public String renderer;
    /** Set by ODGenerationJob: the Queued Document_Generation__c this request completes. */
    public Id generationId;
  }

  public class Result {
    @AuraEnabled
    public Boolean success;
    @AuraEnabled
    public Id generationId;
    @AuraEnabled
    public Id contentVersionId;
    @AuraEnabled
    public Id contentDocumentId;
    @AuraEnabled
    public String downloadUrl;
    @AuraEnabled
    public String message;
    @AuraEnabled
    public Integer durationMs;
  }

  private class Item {
    Integer idx;
    Request req;
    Document_Template__c tpl;
    Id versionId;
    String renderer;
    ODMergeService.MergeResult merged;
    Blob pdf;
    String fileName;
    Integer mergeMs = 0;
    Integer renderMs = 0;
    Integer saveMs = 0;
    Integer pageCount;
    String error;
    Boolean queued = false;
    ContentVersion cv;
    Document_Generation__c gen;
  }

  public static Result generate(Request req) {
    return generateAll(new List<Request>{ req })[0];
  }

  public static List<Result> generateAll(List<Request> reqs) {
    List<Item> items = new List<Item>();
    if (reqs == null) {
      return new List<Result>();
    }
    for (Integer i = 0; i < reqs.size(); i++) {
      Item it = new Item();
      it.idx = i;
      it.req = reqs[i] == null ? new Request() : reqs[i];
      items.add(it);
    }
    resolveTemplates(items);
    mergeAll(items);
    renderAll(items);
    saveAll(items);
    queueRemainder(items);
    List<Result> results = new List<Result>();
    for (Item it : items) {
      results.add(toResult(it));
    }
    return results;
  }

  // ------------------------------------------------------------------ steps

  private static void resolveTemplates(List<Item> items) {
    Set<Id> ids = new Set<Id>();
    Set<String> names = new Set<String>();
    for (Item it : items) {
      if (it.req.templateId != null) {
        ids.add(it.req.templateId);
      } else if (String.isNotBlank(it.req.templateName)) {
        names.add(it.req.templateName.trim());
      }
    }
    Map<Id, Document_Template__c> byId = new Map<Id, Document_Template__c>();
    Map<String, Document_Template__c> byName = new Map<String, Document_Template__c>();
    if (!ids.isEmpty() || !names.isEmpty()) {
      for (Document_Template__c t : [
        SELECT
          Id,
          Name,
          Active__c,
          Active_Version__c,
          Root_Object__c,
          Preferred_Renderer__c
        FROM Document_Template__c
        WHERE Id IN :ids OR Name IN :names
        WITH USER_MODE
        ORDER BY Active__c DESC, LastModifiedDate DESC
        LIMIT 2000
      ]) {
        byId.put(t.Id, t);
        String k = t.Name.toLowerCase();
        if (!byName.containsKey(k)) {
          byName.put(k, t);
        }
      }
    }
    for (Item it : items) {
      Request r = it.req;
      it.tpl = r.templateId != null
        ? byId.get(r.templateId)
        : (String.isBlank(r.templateName)
            ? null
            : byName.get(r.templateName.trim().toLowerCase()));
      if (it.tpl == null) {
        it.error = r.templateId == null && String.isBlank(r.templateName)
          ? 'Provide a template name or template Id.'
          : 'Template "' +
            (r.templateId != null
              ? String.valueOf(r.templateId)
              : r.templateName) +
            '" was not found.';
      } else if (it.tpl.Active__c != true) {
        it.error = 'Template "' + it.tpl.Name + '" is not active.';
      } else if (it.tpl.Active_Version__c == null) {
        it.error = 'Template "' + it.tpl.Name + '" has no published version.';
      } else if (r.recordId == null) {
        it.error = 'Provide the Id of the record to generate the document for.';
      } else if (
        !String.valueOf(r.recordId.getSObjectType())
          .equalsIgnoreCase(it.tpl.Root_Object__c)
      ) {
        it.error =
          'Template "' +
          it.tpl.Name +
          '" is for ' +
          it.tpl.Root_Object__c +
          ' records, not ' +
          String.valueOf(r.recordId.getSObjectType()) +
          '.';
      }
      if (it.tpl != null) {
        it.versionId = it.tpl.Active_Version__c;
      }
      if (it.error == null) {
        it.renderer = chooseRenderer(r.renderer, it.tpl.Preferred_Renderer__c);
        if (
          it.renderer == RENDERER_HOSTED &&
          !ODSettings.hostedRendererConfigured() &&
          rendererOverride == null
        ) {
          it.error = 'The hosted renderer is not set up. Turn it on in Document Settings and set its Named Credential.';
        }
      }
    }
  }

  private static String chooseRenderer(String requested, String preferred) {
    if (RENDERER_NATIVE.equalsIgnoreCase(requested)) {
      return RENDERER_NATIVE;
    }
    if (RENDERER_HOSTED.equalsIgnoreCase(requested)) {
      return RENDERER_HOSTED;
    }
    if (RENDERER_NATIVE.equalsIgnoreCase(preferred)) {
      return RENDERER_NATIVE;
    }
    return ODSettings.hostedRendererConfigured()
      ? RENDERER_HOSTED
      : RENDERER_NATIVE;
  }

  private static void mergeAll(List<Item> items) {
    Map<Id, List<Item>> byVersion = new Map<Id, List<Item>>();
    for (Item it : items) {
      if (it.error != null) {
        continue;
      }
      if (!byVersion.containsKey(it.versionId)) {
        byVersion.put(it.versionId, new List<Item>());
      }
      byVersion.get(it.versionId).add(it);
    }
    for (Id vid : byVersion.keySet()) {
      List<Item> grp = byVersion.get(vid);
      List<Id> recordIds = new List<Id>();
      for (Item it : grp) {
        recordIds.add(it.req.recordId);
      }
      Map<Id, ODMergeService.MergeResult> merged;
      try {
        ODMergeService.Source src = ODMergeService.loadVersion(vid);
        merged = ODMergeService.mergeMany(src, recordIds);
      } catch (Exception e) {
        for (Item it : grp) {
          it.error = e.getMessage();
        }
        continue;
      }
      for (Item it : grp) {
        it.merged = merged.get(it.req.recordId);
        if (it.merged == null) {
          it.error =
            'Record ' +
            it.req.recordId +
            ' was not found, or you don\'t have access to it.';
          continue;
        }
        it.mergeMs = it.merged.queryMs + it.merged.mergeMs;
        it.fileName = String.isNotBlank(it.req.fileName)
          ? ODMergeService.safeFileName(it.req.fileName)
          : it.merged.fileName;
      }
    }
  }

  private static void renderAll(List<Item> items) {
    Integer rendered = 0;
    Integer lastCpu = 50;
    Integer cpuLimit = Limits.getLimitCpuTime();
    Integer heapLimit = Limits.getLimitHeapSize();
    ODRenderer nativeRenderer = rendererOverride != null
      ? rendererOverride
      : new ODNativeRenderer();
    ODRenderer hostedRenderer = rendererOverride != null
      ? rendererOverride
      : new ODHostedRenderer();
    for (Item it : items) {
      if (it.error != null) {
        continue;
      }
      Boolean hosted = it.renderer == RENDERER_HOSTED;
      if (rendered > 0) {
        Boolean overCpu =
          Limits.getCpuTime() + 2 * lastCpu > cpuLimit * cpuBudgetRatio;
        Boolean overHeap = Limits.getHeapSize() > heapLimit * 0.6;
        Boolean overCallouts =
          hosted && Limits.getCallouts() >= Limits.getLimitCallouts();
        Boolean overCount =
          maxSyncDocuments != null &&
          rendered >= maxSyncDocuments;
        if (overCpu || overHeap || overCallouts || overCount) {
          it.queued = true;
          continue;
        }
      }
      ODRenderer r = hosted ? hostedRenderer : nativeRenderer;
      Integer c0 = Limits.getCpuTime();
      Long t0 = System.currentTimeMillis();
      try {
        it.pdf = r.render(it.merged);
        it.renderer = r.name();
        if (r instanceof ODHostedRenderer) {
          it.pageCount = ((ODHostedRenderer) r).lastPageCount;
        }
      } catch (Exception e) {
        it.error = e.getMessage();
      }
      it.renderMs = (Integer) (System.currentTimeMillis() - t0);
      lastCpu = Math.max(Limits.getCpuTime() - c0, 10);
      rendered++;
    }
  }

  private static void saveAll(List<Item> items) {
    List<Item> withFile = new List<Item>();
    List<ContentVersion> cvs = new List<ContentVersion>();
    for (Item it : items) {
      if (it.error == null && it.pdf != null) {
        it.cv = new ContentVersion(
          Title = it.fileName.removeEndIgnoreCase('.pdf'),
          PathOnClient = it.fileName,
          VersionData = it.pdf,
          FirstPublishLocationId = it.req.attachToRecord == false
            ? null
            : it.req.recordId
        );
        withFile.add(it);
        cvs.add(it.cv);
      }
    }
    if (!cvs.isEmpty()) {
      Long t0 = System.currentTimeMillis();
      List<Database.SaveResult> srs = Database.insert(
        cvs,
        false,
        AccessLevel.USER_MODE
      );
      Set<Id> cvIds = new Set<Id>();
      for (Integer i = 0; i < srs.size(); i++) {
        Item it = withFile[i];
        it.pdf = null;
        it.cv.VersionData = null;
        if (srs[i].isSuccess()) {
          cvIds.add(srs[i].getId());
        } else {
          it.error =
            'The file could not be saved: ' +
            srs[i].getErrors()[0].getMessage();
        }
      }
      Map<Id, ContentVersion> saved = new Map<Id, ContentVersion>(
        [
          SELECT Id, ContentDocumentId
          FROM ContentVersion
          WHERE Id IN :cvIds
          WITH USER_MODE
        ]
      );
      Integer share = (Integer) ((System.currentTimeMillis() - t0) /
      Math.max(1, withFile.size()));
      for (Item it : withFile) {
        if (it.error == null) {
          it.cv = saved.get(it.cv.Id);
          it.saveMs = share;
        }
      }
    }

    List<Document_Generation__c> inserts = new List<Document_Generation__c>();
    List<Document_Generation__c> updates = new List<Document_Generation__c>();
    for (Item it : items) {
      Document_Generation__c g = new Document_Generation__c(
        Template_Version__c = it.versionId,
        Record_Id__c = it.req.recordId == null
          ? null
          : String.valueOf(it.req.recordId),
        Renderer__c = it.renderer == null ? RENDERER_NATIVE : it.renderer,
        Merge_ms__c = it.mergeMs,
        Render_ms__c = it.renderMs,
        Duration_ms__c = it.mergeMs + it.renderMs + it.saveMs,
        Page_Count__c = it.pageCount
      );
      if (it.error != null) {
        g.Status__c = STATUS_FAILED;
        g.Error__c = it.error.left(32000);
      } else if (it.queued) {
        g.Status__c = STATUS_QUEUED;
        g.Duration_ms__c = null;
      } else {
        g.Status__c = STATUS_SUCCEEDED;
        g.Output_File_Id__c = it.cv == null ? null : it.cv.ContentDocumentId;
      }
      if (it.req.generationId != null) {
        g.Id = it.req.generationId;
        updates.add(g);
      } else {
        inserts.add(g);
      }
      it.gen = g;
    }
    if (!inserts.isEmpty()) {
      Database.insert(inserts, AccessLevel.USER_MODE);
    }
    if (!updates.isEmpty()) {
      Database.update(updates, AccessLevel.USER_MODE);
    }
  }

  private static void queueRemainder(List<Item> items) {
    List<Request> queued = new List<Request>();
    List<Item> queuedItems = new List<Item>();
    for (Item it : items) {
      if (it.queued && it.error == null) {
        Request r = new Request();
        r.templateId = it.tpl.Id;
        r.recordId = it.req.recordId;
        r.fileName = it.req.fileName;
        r.attachToRecord = it.req.attachToRecord;
        r.renderer = it.req.renderer;
        r.generationId = it.gen.Id;
        queued.add(r);
        queuedItems.add(it);
      }
    }
    if (queued.isEmpty()) {
      return;
    }
    try {
      System.enqueueJob(new ODGenerationJob(queued));
    } catch (Exception e) {
      List<Document_Generation__c> failed = new List<Document_Generation__c>();
      for (Item it : queuedItems) {
        it.queued = false;
        it.error =
          'Too many documents for one transaction, and background generation could not start: ' +
          e.getMessage();
        failed.add(
          new Document_Generation__c(
            Id = it.gen.Id,
            Status__c = STATUS_FAILED,
            Error__c = it.error.left(32000)
          )
        );
      }
      Database.update(failed, AccessLevel.USER_MODE);
    }
  }

  private static Result toResult(Item it) {
    Result r = new Result();
    r.generationId = it.gen == null ? null : it.gen.Id;
    if (it.error != null) {
      r.success = false;
      r.message = it.error;
      return r;
    }
    if (it.queued) {
      r.success = true;
      r.message = 'Queued. The document will be generated in the background.';
      return r;
    }
    r.success = true;
    r.contentVersionId = it.cv == null ? null : it.cv.Id;
    r.contentDocumentId = it.cv == null ? null : it.cv.ContentDocumentId;
    r.downloadUrl = downloadUrl(r.contentDocumentId);
    r.durationMs = (Integer) it.gen.Duration_ms__c;
    List<String> warnings = it.merged == null ||
      it.merged.warnings == null
      ? new List<String>()
      : it.merged.warnings;
    r.message = warnings.isEmpty()
      ? 'Generated ' + it.fileName + '.'
      : 'Generated ' +
        it.fileName +
        ' with warnings: ' +
        String.join(warnings, ' ').left(2000);
    return r;
  }

  /** Absolute download link for a ContentDocument. */
  public static String downloadUrl(Id contentDocumentId) {
    if (contentDocumentId == null) {
      return null;
    }
    return URL.getOrgDomainUrl().toExternalForm() +
      '/sfc/servlet.shepherd/document/download/' +
      contentDocumentId;
  }
}
