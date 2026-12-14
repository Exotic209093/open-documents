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
  /** Length of Document_Generation__c.Request_Json__c. */
  public static final Integer REQUEST_JSON_MAX = 131072;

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
    /** Optional: email the generated file to these addresses. */
    public List<String> emailTo;
    /** Optional email subject. Blank uses the template's Email Subject, merged with the record. */
    public String emailSubject;
    /** Optional email body (HTML or plain text). Blank uses the template's Email Body, merged with the record. */
    public String emailBody;
    /** Internal: the Document_Pack__c this request is a part of (set by generatePack). */
    public Id packId;
    /** Optional locale for dates, numbers and currency (de_DE, de-DE or de). Blank = the running user's. */
    public String locale;
    /** Optional language for {{$Language}} (de or de_DE). Blank = the locale's language. */
    public String language;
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
    /** True when the file was also emailed (Request.emailTo). */
    @AuraEnabled
    public Boolean emailed = false;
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
    String format = ODMergeService.FORMAT_PDF;
    String emailSubject;
    String emailBody;
    String emailMessage;
    Boolean emailed = false;
    ODLocale locale;
    /** True when the error is worth retrying with the same request (render, save or queue failures). */
    Boolean retryable = false;
  }

  public static Result generate(Request req) {
    return generateAll(new List<Request>{ req })[0];
  }

  public static List<Result> generateAll(List<Request> reqs) {
    List<Item> items = new List<Item>();
    if (reqs == null) {
      return new List<Result>();
    }
    if (!ODTemplateAccess.canGenerate()) {
      // Without the permission set nothing can be read or logged: refuse every request readably.
      List<Result> refused = new List<Result>();
      for (Integer i = 0; i < reqs.size(); i++) {
        Result r = new Result();
        r.success = false;
        r.message = ODTemplateAccess.NO_APP_ACCESS_MESSAGE;
        refused.add(r);
      }
      return refused;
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
    emailAll(items);
    Id jobId = queueRemainder(items);
    storeRequests(items, jobId);
    List<Result> results = new List<Result>();
    for (Item it : items) {
      results.add(toResult(it));
    }
    return results;
  }

  /**
   * Generates every template of a document pack for one record with the native renderer and
   * saves one File per part, in item order. All parts merge from one query set.
   */
  public static List<Result> generatePack(Id packId, Id recordId) {
    Document_Pack__c pack = loadPack(packId, recordId);
    List<Request> reqs = new List<Request>();
    for (Document_Pack_Item__c item : pack.Items__r) {
      if (item.Template__c == null) {
        continue;
      }
      Request r = new Request();
      r.templateId = item.Template__c;
      r.recordId = recordId;
      r.renderer = RENDERER_NATIVE;
      r.packId = pack.Id;
      reqs.add(r);
    }
    return generateAll(reqs);
  }

  /**
   * An active pack with its items in order (user mode). Throws ODException when the pack is
   * missing, inactive, empty or for another object than the record's.
   */
  public static Document_Pack__c loadPack(Id packId, Id recordId) {
    ODTemplateAccess.checkCanGenerate();
    List<Document_Pack__c> packs = [
      SELECT
        Id,
        Name,
        Active__c,
        Root_Object__c,
        File_Name_Pattern__c,
        (
          SELECT Id, Order__c, Template__c, Template__r.Name
          FROM Items__r
          ORDER BY Order__c ASC NULLS LAST, Name ASC
        )
      FROM Document_Pack__c
      WHERE Id = :packId
      WITH USER_MODE
      LIMIT 1
    ];
    if (packs.isEmpty()) {
      throw new ODException('Pack not found, or you don\'t have access to it.');
    }
    Document_Pack__c pack = packs[0];
    if (pack.Active__c != true) {
      throw new ODException('Pack "' + pack.Name + '" is not active.');
    }
    if (recordId == null) {
      throw new ODException(
        'Provide the Id of the record to generate the pack for.'
      );
    }
    String recordType = String.valueOf(recordId.getSObjectType());
    if (!recordType.equalsIgnoreCase(pack.Root_Object__c)) {
      throw new ODException(
        'Pack "' +
          pack.Name +
          '" is for ' +
          pack.Root_Object__c +
          ' records, not ' +
          recordType +
          '.'
      );
    }
    Boolean hasTemplate = false;
    for (Document_Pack_Item__c item : pack.Items__r) {
      hasTemplate = hasTemplate || item.Template__c != null;
    }
    if (!hasTemplate) {
      throw new ODException('Pack "' + pack.Name + '" has no templates.');
    }
    return pack;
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
          Preferred_Renderer__c,
          Output_Format__c,
          Required_Permission__c
        FROM Document_Template__c
        WHERE Id IN :ids OR Name IN :names
        WITH USER_MODE
        ORDER BY Active__c DESC, LastModifiedDate DESC
        LIMIT 2000
      ]) {
        byId.put(t.Id, t);
        String k = t.Name.toLowerCase();
        // By name, prefer a template the user may use over a restricted one.
        if (
          !byName.containsKey(k) ||
          (!ODTemplateAccess.canUse(byName.get(k)) &&
          ODTemplateAccess.canUse(t))
        ) {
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
      } else if (!ODTemplateAccess.canUse(it.tpl)) {
        it.error = ODTemplateAccess.noAccessMessage(it.tpl.Name);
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
        try {
          it.locale = ODLocale.resolve(r.locale, r.language);
        } catch (ODException e) {
          it.error = e.getMessage();
        }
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
    // Parts of one pack for one record merge together (one query set); other items group by version.
    Map<String, List<Item>> groups = new Map<String, List<Item>>();
    Set<Id> versionIds = new Set<Id>();
    for (Item it : items) {
      if (it.error != null) {
        continue;
      }
      // Requests with different locales merge separately.
      String key =
        (it.req.packId != null
          ? 'p' + it.req.packId + it.req.recordId
          : 'v' + it.versionId) + (it.locale == null ? '' : it.locale.key());
      if (!groups.containsKey(key)) {
        groups.put(key, new List<Item>());
      }
      groups.get(key).add(it);
      versionIds.add(it.versionId);
    }
    if (groups.isEmpty()) {
      return;
    }
    Map<Id, ODMergeService.Source> sources;
    try {
      sources = ODMergeService.loadVersions(versionIds);
    } catch (Exception e) {
      for (List<Item> grp : groups.values()) {
        for (Item it : grp) {
          it.error = e.getMessage();
        }
      }
      return;
    }
    for (String key : groups.keySet()) {
      List<Item> grp = groups.get(key);
      try {
        if (key.startsWith('p')) {
          mergePackGroup(grp, sources);
        } else {
          mergeVersionGroup(grp, sources.get(grp[0].versionId));
        }
      } catch (Exception e) {
        for (Item it : grp) {
          it.error = e.getMessage();
          it.merged = null;
        }
      }
    }
  }

  private static void mergeVersionGroup(
    List<Item> grp,
    ODMergeService.Source src
  ) {
    if (src == null) {
      throw new ODException(
        'Template version not found, or you don\'t have access to it.'
      );
    }
    List<Id> recordIds = new List<Id>();
    Boolean email = false;
    for (Item it : grp) {
      recordIds.add(it.req.recordId);
      email = email || wantsEmail(it.req);
    }
    // The email subject and body merge in the same query set as the document.
    Map<String, String> plain = new Map<String, String>();
    Map<String, String> html = new Map<String, String>();
    if (email) {
      putIfTagged(plain, 'subject', src.emailSubject);
      putIfTagged(html, 'body', src.emailBody);
    }
    ODMergeService.Shared shared = ODMergeService.mergeShared(
      new List<ODMergeService.Source>{ src },
      recordIds,
      plain,
      html,
      grp[0].locale
    );
    for (Item it : grp) {
      List<ODMergeService.MergeResult> parts = shared.parts.get(
        it.req.recordId
      );
      if (parts == null) {
        it.error = recordMissing(it.req.recordId);
        continue;
      }
      applyMerge(it, parts[0]);
      if (wantsEmail(it.req)) {
        Map<String, String> texts = shared.texts.get(it.req.recordId);
        it.emailSubject = String.isNotBlank(it.req.emailSubject)
          ? it.req.emailSubject
          : textOr(texts, 'subject', src.emailSubject);
        it.emailBody = String.isNotBlank(it.req.emailBody)
          ? it.req.emailBody
          : textOr(texts, 'body', src.emailBody);
      }
    }
  }

  private static void mergePackGroup(
    List<Item> grp,
    Map<Id, ODMergeService.Source> sources
  ) {
    List<ODMergeService.Source> srcs = new List<ODMergeService.Source>();
    for (Item it : grp) {
      ODMergeService.Source src = sources.get(it.versionId);
      if (src == null) {
        throw new ODException(
          'Template "' +
            it.tpl.Name +
            '" was not found, or you don\'t have access to it.'
        );
      }
      srcs.add(src);
    }
    Id recordId = grp[0].req.recordId;
    ODMergeService.Shared shared = ODMergeService.mergeShared(
      srcs,
      new List<Id>{ recordId },
      null,
      null,
      grp[0].locale
    );
    List<ODMergeService.MergeResult> parts = shared.parts.get(recordId);
    for (Integer i = 0; i < grp.size(); i++) {
      if (parts == null) {
        grp[i].error = recordMissing(recordId);
      } else {
        applyMerge(grp[i], parts[i]);
      }
    }
  }

  private static void applyMerge(Item it, ODMergeService.MergeResult m) {
    it.merged = m;
    it.mergeMs = m.queryMs + m.mergeMs;
    it.format = ODMergeService.normaliseFormat(m.outputFormat);
    it.fileName = String.isNotBlank(it.req.fileName)
      ? ODMergeService.safeFileName(it.req.fileName, it.format)
      : m.fileName;
  }

  private static String recordMissing(Id recordId) {
    return 'Record ' +
      recordId +
      ' was not found, or you don\'t have access to it.';
  }

  private static Boolean wantsEmail(Request r) {
    if (r.emailTo == null) {
      return false;
    }
    for (String a : r.emailTo) {
      if (String.isNotBlank(a)) {
        return true;
      }
    }
    return false;
  }

  private static void putIfTagged(
    Map<String, String> target,
    String key,
    String text
  ) {
    if (String.isNotBlank(text) && text.contains('{{')) {
      target.put(key, text);
    }
  }

  private static String textOr(
    Map<String, String> texts,
    String key,
    String fallback
  ) {
    return texts != null && texts.containsKey(key) ? texts.get(key) : fallback;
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
      if (!hosted && it.format == ODMergeService.FORMAT_DOCX) {
        it.format = ODMergeService.FORMAT_PDF;
        it.fileName = ODMergeService.safeFileName(
          it.fileName,
          ODMergeService.FORMAT_PDF
        );
        it.merged.warnings.add(
          'Word (DOCX) output needs the in-browser or hosted renderer, so the native renderer produced a PDF.'
        );
      }
      it.merged.outputFormat = it.format;
      it.merged.fileName = it.fileName;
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
        it.retryable = true;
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
          Title = fileTitle(it.fileName),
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
          it.retryable = true;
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
        Page_Count__c = it.pageCount,
        Output_Format__c = it.format,
        Pack__c = it.req.packId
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
        if (it.error == null) {
          // A retried row loses the error of its earlier attempt.
          g.Error__c = null;
        }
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

  private static void emailAll(List<Item> items) {
    List<ODEmailService.Message> msgs = new List<ODEmailService.Message>();
    List<Item> emailing = new List<Item>();
    for (Item it : items) {
      if (
        it.error != null ||
        it.queued ||
        it.cv == null ||
        it.gen == null ||
        !wantsEmail(it.req)
      ) {
        continue;
      }
      ODEmailService.Message m = new ODEmailService.Message();
      m.contentVersionId = it.cv.Id;
      m.toAddresses = it.req.emailTo;
      m.subject = String.isBlank(it.emailSubject)
        ? fileTitle(it.fileName)
        : it.emailSubject;
      m.htmlBody = it.emailBody;
      m.whatId = it.req.recordId;
      m.generationId = it.gen.Id;
      msgs.add(m);
      emailing.add(it);
    }
    if (msgs.isEmpty()) {
      return;
    }
    List<ODEmailService.Result> sent = ODEmailService.sendAll(msgs);
    for (Integer i = 0; i < sent.size(); i++) {
      emailing[i].emailed = sent[i].success;
      emailing[i].emailMessage = sent[i].message;
    }
  }

  /** Enqueues ODGenerationJob for the queued items; returns its job Id, or null. */
  private static Id queueRemainder(List<Item> items) {
    List<Request> queued = new List<Request>();
    List<Item> queuedItems = new List<Item>();
    for (Item it : items) {
      if (it.queued && it.error == null) {
        Request r = storedRequest(it);
        r.generationId = it.gen.Id;
        queued.add(r);
        queuedItems.add(it);
      }
    }
    if (queued.isEmpty()) {
      return null;
    }
    try {
      return System.enqueueJob(new ODGenerationJob(queued));
    } catch (Exception e) {
      List<Document_Generation__c> failed = new List<Document_Generation__c>();
      for (Item it : queuedItems) {
        it.queued = false;
        it.retryable = true;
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
      return null;
    }
  }

  /** The request to store for a later retry: the resolved template, without the generation Id. */
  private static Request storedRequest(Item it) {
    Request r = new Request();
    r.templateId = it.tpl.Id;
    r.recordId = it.req.recordId;
    r.fileName = it.req.fileName;
    r.attachToRecord = it.req.attachToRecord;
    r.renderer = it.req.renderer;
    r.emailTo = it.req.emailTo;
    r.emailSubject = it.req.emailSubject;
    r.emailBody = it.req.emailBody;
    r.packId = it.req.packId;
    r.locale = it.req.locale;
    r.language = it.req.language;
    return r;
  }

  /**
   * Writes Request_Json__c and Job_Id__c: the request of Queued rows and of Failed rows whose
   * error is retryable, and nothing for the rest. Rows inserted by this call only need a write
   * when they keep a request; rows this call updated (Request.generationId) are always written,
   * so a completed row loses its request.
   */
  private static void storeRequests(List<Item> items, Id jobId) {
    List<Document_Generation__c> rows = new List<Document_Generation__c>();
    for (Item it : items) {
      if (it.gen == null || it.gen.Id == null) {
        continue;
      }
      String payload;
      if (it.tpl != null && (it.queued || (it.error != null && it.retryable))) {
        payload = System.JSON.serialize(storedRequest(it), true);
        if (payload.length() > REQUEST_JSON_MAX) {
          payload = null;
        }
      }
      if (payload == null && it.req.generationId == null) {
        continue;
      }
      rows.add(
        new Document_Generation__c(
          Id = it.gen.Id,
          Request_Json__c = payload,
          Job_Id__c = it.queued ? jobId : null
        )
      );
    }
    saveSystemFields(rows);
  }

  /**
   * Request_Json__c and Job_Id__c are system-managed (read-only for Open Documents User), so a
   * user can't change a request that an admin or a scheduled job later runs with its own access.
   * They are written in system mode, only on rows this transaction has just written or read in
   * user mode; the class is with sharing, so the user must still be able to edit each row.
   */
  private static void saveSystemFields(List<Document_Generation__c> rows) {
    if (rows.isEmpty()) {
      return;
    }
    if (!Schema.SObjectType.Document_Generation__c.isUpdateable()) {
      throw new ODException(
        'You don\'t have permission to update Document Generation records.'
      );
    }
    Database.update(rows, AccessLevel.SYSTEM_MODE);
  }

  // ------------------------------------------------------------------ retry

  /**
   * Runs the stored requests of Failed generations, and of Queued ones whose job is no longer
   * pending, again: same file name, email, renderer, pack and locale. A Queued row is finished in
   * place. A Failed row is a finished record (Finished_Generation_Read_Only), so its retry inserts
   * a new row and the Failed row's stored request is cleared, so it is retried only once. One
   * Result per Id, in order; for a Failed row its generationId is the new row. Rows the user
   * can't see (user mode) are skipped with success false.
   */
  public static List<Result> retry(List<Id> generationIds) {
    List<Result> results = new List<Result>();
    if (generationIds == null || generationIds.isEmpty()) {
      return results;
    }
    Map<Id, Document_Generation__c> rows = loadForRetry(generationIds);
    Set<Id> pending = ODGenerationJob.pendingJobIds(jobIds(rows.values()));
    List<Request> reqs = new List<Request>();
    List<Integer> slots = new List<Integer>();
    List<Document_Generation__c> spent = new List<Document_Generation__c>();
    Set<Id> seen = new Set<Id>();
    for (Integer i = 0; i < generationIds.size(); i++) {
      Id gid = generationIds[i];
      Result r = new Result();
      r.success = false;
      r.generationId = gid;
      results.add(r);
      Document_Generation__c g = gid == null ? null : rows.get(gid);
      Request req;
      if (g == null) {
        r.message = 'Generation not found, or you don\'t have access to it.';
      } else if (!seen.add(g.Id)) {
        r.message = 'Generation ' + g.Name + ' is already being retried.';
      } else if (
        g.Status__c != STATUS_FAILED &&
        !(g.Status__c == STATUS_QUEUED && !pending.contains(jobId(g)))
      ) {
        r.message =
          'Generation ' +
          g.Name +
          ' is ' +
          g.Status__c +
          '. Only Failed generations, or Queued ones with no background job, can be retried.';
      } else {
        req = parseRequest(g.Request_Json__c);
        if (req == null) {
          r.message =
            'Generation ' +
            g.Name +
            ' can\'t be retried: its request was not stored, or it was already retried. Generate the document again.';
        }
      }
      if (req != null) {
        if (g.Status__c == STATUS_QUEUED) {
          req.generationId = g.Id;
        } else {
          req.generationId = null;
          spent.add(
            new Document_Generation__c(Id = g.Id, Request_Json__c = null)
          );
        }
        reqs.add(req);
        slots.add(i);
      }
    }
    if (!reqs.isEmpty()) {
      List<Result> done = generateAll(reqs);
      for (Integer j = 0; j < done.size(); j++) {
        results.set(slots[j], done[j]);
      }
      // The new rows keep their own request when they fail again; the retried ones don't.
      saveSystemFields(spent);
    }
    return results;
  }

  /**
   * Enqueues one ODGenerationJob for the Queued generations among `generationIds` that have a
   * stored request and no pending job, and records the job on them. Returns how many it queued.
   */
  public static Integer requeue(List<Id> generationIds) {
    if (generationIds == null || generationIds.isEmpty()) {
      return 0;
    }
    Map<Id, Document_Generation__c> rows = loadForRetry(generationIds);
    Set<Id> pending = ODGenerationJob.pendingJobIds(jobIds(rows.values()));
    List<Request> reqs = new List<Request>();
    List<Document_Generation__c> marks = new List<Document_Generation__c>();
    for (Document_Generation__c g : rows.values()) {
      if (g.Status__c != STATUS_QUEUED || pending.contains(jobId(g))) {
        continue;
      }
      Request req = parseRequest(g.Request_Json__c);
      if (req == null) {
        continue;
      }
      req.generationId = g.Id;
      reqs.add(req);
      marks.add(new Document_Generation__c(Id = g.Id));
    }
    if (reqs.isEmpty()) {
      return 0;
    }
    Id job = System.enqueueJob(new ODGenerationJob(reqs));
    for (Document_Generation__c g : marks) {
      g.Job_Id__c = job;
    }
    saveSystemFields(marks);
    return reqs.size();
  }

  private static Map<Id, Document_Generation__c> loadForRetry(
    List<Id> generationIds
  ) {
    return new Map<Id, Document_Generation__c>(
      [
        SELECT Id, Name, Status__c, Request_Json__c, Job_Id__c
        FROM Document_Generation__c
        WHERE Id IN :generationIds
        WITH USER_MODE
      ]
    );
  }

  /** The Job_Id__c values of the rows, as Ids. */
  public static Set<Id> jobIds(List<Document_Generation__c> rows) {
    Set<Id> out = new Set<Id>();
    for (Document_Generation__c g : rows) {
      Id j = jobId(g);
      if (j != null) {
        out.add(j);
      }
    }
    return out;
  }

  /** Job_Id__c as an Id, or null when blank or not an Id. */
  public static Id jobId(Document_Generation__c g) {
    if (g == null || String.isBlank(g.Job_Id__c)) {
      return null;
    }
    try {
      return Id.valueOf(g.Job_Id__c.trim());
    } catch (Exception e) {
      return null;
    }
  }

  /** A stored request, or null when blank or not a request. */
  @TestVisible
  private static Request parseRequest(String payload) {
    if (String.isBlank(payload)) {
      return null;
    }
    try {
      Request r = (Request) System.JSON.deserialize(payload, Request.class);
      return r.templateId == null && String.isBlank(r.templateName) ? null : r;
    } catch (Exception e) {
      return null;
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
    r.emailed = it.emailed;
    if (it.emailMessage != null) {
      r.message += ' ' + it.emailMessage;
    }
    return r;
  }

  /** File title: the file name without its .pdf or .docx extension. */
  public static String fileTitle(String fileName) {
    if (fileName == null) {
      return null;
    }
    return fileName.removeEndIgnoreCase('.pdf').removeEndIgnoreCase('.docx');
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
