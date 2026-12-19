/**
 * Server-side document generation for automation (Flow, Agentforce, batch, REST) and the
 * native button path. Bulk-safe: one template version load and one query set per template
 * version, renders in order while CPU, heap and callout budgets last, then saves all files and
 * Document_Generation__c rows in a few DML statements. Work beyond the budget is written as
 * Queued generations and finished by ODGenerationJob in the background.
 *
 * Renderer: the hosted renderer when Document_Settings__mdt enables it and names a Named
 * Credential, otherwise the native renderer (Blob.toPdf).
 *
 * Hosted items are also Queued, and no further hosted callouts are made in the transaction,
 * when the transaction has uncommitted work (callouts aren't allowed after DML), has used half of
 * its 120 seconds of callout time, or the service is busy (429, 503 or 504, or the first callout
 * alone used up the callout time). Busy answers are retried after Retry-After, up to
 * MAX_HOSTED_ATTEMPTS times, counted in Document_Generation__c.Attempts__c.
 *
 * Every item past the first is also Queued when the next render could pass the SOQL limit.
 */
public with sharing class ODGenerationService {
  public static final String RENDERER_NATIVE = 'Native';
  public static final String RENDERER_HOSTED = 'Hosted';
  public static final String STATUS_SUCCEEDED = 'Succeeded';
  public static final String STATUS_FAILED = 'Failed';
  public static final String STATUS_QUEUED = 'Queued';
  public static final String STATUS_RUNNING = 'Running';
  /**
   * An in-browser generation whose record is merged but whose file is not saved yet (the Generate
   * card prepares as soon as a template is chosen). Left out of metrics, history and bulk progress.
   */
  public static final String STATUS_PREPARED = 'Prepared';
  public static final String STATUS_CANCELLED = 'Cancelled';
  /** Busy answers (429, 503, 504) from the hosted renderer before a generation fails. */
  public static final Integer MAX_HOSTED_ATTEMPTS = 5;
  /** Longest delay before a queued retry (AsyncOptions allows up to 10 minutes). */
  public static final Integer MAX_RETRY_DELAY_MINUTES = 10;
  public static final String QUEUED_MESSAGE = 'Queued. The document will be generated in the background.';
  public static final String QUEUED_CALLOUT_TIME_MESSAGE = 'Queued: this transaction has used most of its callout time, so the document will be generated in the background.';
  public static final String QUEUED_PENDING_WORK_MESSAGE = 'Queued: the hosted renderer can\'t be called after a record change in the same transaction, so the document will be generated in the background.';

  // Result.errorCode values (docs/contracts.md lists when each is set).
  public static final String ERR_INVALID_REQUEST = 'INVALID_REQUEST';
  public static final String ERR_INVALID_LOCALE = 'INVALID_LOCALE';
  public static final String ERR_TEMPLATE_NOT_FOUND = 'TEMPLATE_NOT_FOUND';
  public static final String ERR_TEMPLATE_NO_ACCESS = 'TEMPLATE_NO_ACCESS';
  public static final String ERR_TEMPLATE_INACTIVE = 'TEMPLATE_INACTIVE';
  public static final String ERR_NO_PUBLISHED_VERSION = 'NO_PUBLISHED_VERSION';
  public static final String ERR_WRONG_OBJECT = 'WRONG_OBJECT';
  public static final String ERR_HOSTED_NOT_CONFIGURED = 'HOSTED_NOT_CONFIGURED';
  public static final String ERR_MERGE_FAILED = 'MERGE_FAILED';
  public static final String ERR_RECORD_NOT_FOUND = 'RECORD_NOT_FOUND';
  public static final String ERR_RENDER_FAILED = 'RENDER_FAILED';
  public static final String ERR_SAVE_FAILED = 'SAVE_FAILED';
  public static final String ERR_QUEUE_FAILED = 'QUEUE_FAILED';
  /** A PDF was asked for from a Word template, and no Docify conversion is available here. */
  public static final String ERR_PDF_NEEDS_RENDERER = 'PDF_NEEDS_RENDERER';
  /** Email-only output: the email could not be sent, so nothing was delivered. */
  public static final String ERR_EMAIL_FAILED = 'EMAIL_FAILED';
  public static final String EMAIL_ONLY_NEEDS_RECIPIENT = 'Email-only templates need at least one recipient in emailTo.';
  public static final String FILES_IMAGES_WARNING = 'This email shows images from Salesforce Files, which mail clients outside Salesforce can\'t load. Use images from a public URL instead.';

  @TestVisible
  private static ODRenderer rendererOverride;
  /** True while generateInteractive runs: the user sends the email, not automation. */
  private static Boolean interactive = false;
  @TestVisible
  private static Decimal cpuBudgetRatio = 0.7;
  @TestVisible
  private static Integer maxSyncDocuments;
  /** Length of Document_Generation__c.Request_Json__c. */
  public static final Integer REQUEST_JSON_MAX = 131072;
  /** Longest Request.watermark, after trimming. */
  public static final Integer MAX_WATERMARK_CHARS = 50;
  /** Hosted callout time after which no more hosted callouts start (Salesforce allows 120 s). */
  @TestVisible
  private static Integer hostedCalloutBudgetMs = 60000;
  /** SOQL queries kept after the renders for saving, emailing and the caller. */
  @TestVisible
  private static Integer reservedQueries = 10;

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
    /** Internal: busy answers (429, 503, 504) the hosted renderer already gave this request. */
    public Integer attempts;
    /** Optional: email the generated file to these addresses. */
    public List<String> emailTo;
    /** Optional CC addresses for the email (at most 25). */
    public List<String> emailCc;
    /** Optional BCC addresses for the email (at most 25). */
    public List<String> emailBcc;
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
    /** Optional text drawn diagonally on every page, for example DRAFT. Blank = none. */
    public String watermark;
    /**
     * Optional output format: PDF, DOCX or EMAIL (any case). Blank = the template's Output_Format__c.
     * EMAIL sends the merged template as the email body (emailTo required) and saves no File.
     */
    public String format;
  }

  public class Result {
    /** True for Succeeded and Queued. */
    @AuraEnabled
    public Boolean success;
    /** Succeeded, Queued or Failed. */
    @AuraEnabled
    public String status;
    /** One of the ERR_* codes when status is Failed, else null. */
    @AuraEnabled
    public String errorCode;
    /** Merge and renderer warnings, and a failed email. Never null. */
    @AuraEnabled
    public List<String> warnings = new List<String>();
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
    String errorCode;
    Boolean queued = false;
    /** Result message for a queued item; null uses QUEUED_MESSAGE. */
    String queuedMessage;
    /** Minutes the background job should wait before this item is tried again. */
    Integer delayMinutes = 0;
    /** Busy answers from the hosted renderer, including earlier jobs. */
    Integer attempts = 0;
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
    /** A Word template: filled with ODDocxMerge (Word output, no renderer). */
    Boolean word = false;
    /** The compiled Word template and the records of its group. */
    WordGroup wordGroup;
    /** Warnings of a Word item (HTML items keep theirs on `merged`). */
    List<String> warnings = new List<String>();
    /** Email-only output: the merged HTML is the email body; nothing is rendered or saved. */
    Boolean emailOnly = false;
  }

  /** One Word template version compiled once, with the records of every item that uses it. */
  private class WordGroup {
    ODDocxMerge.Prepared prepared;
    ODDataResolver.Result data;
    Map<String, String> emailTexts = new Map<String, String>();
  }

  public static Result generate(Request req) {
    return generateAll(new List<Request>{ req })[0];
  }

  /**
   * generate() for a person at the Generate card: the email is the user's own, so the
   * Email_From_Automation__c switch does not apply (as for ODGenerateController.emailDocument).
   */
  public static Result generateInteractive(Request req) {
    interactive = true;
    try {
      return generate(req);
    } finally {
      interactive = false;
    }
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
        r.status = STATUS_FAILED;
        r.errorCode = ERR_TEMPLATE_NO_ACCESS;
        r.message = ODTemplateAccess.NO_APP_ACCESS_MESSAGE;
        refused.add(r);
      }
      return refused;
    }
    for (Integer i = 0; i < reqs.size(); i++) {
      Item it = new Item();
      it.idx = i;
      it.req = reqs[i] == null ? new Request() : reqs[i];
      it.attempts = it.req.attempts == null ? 0 : Math.max(0, it.req.attempts);
      items.add(it);
    }
    resolveTemplates(items);
    mergeAll(items);
    renderAll(items);
    saveAll(items);
    emailAll(items);
    Id jobId = queueRemainder(items);
    storeRequests(items, jobId);
    publishEvents(items);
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
          Required_Permission__c,
          Template_Type__c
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
        if (r.templateId == null && String.isBlank(r.templateName)) {
          fail(
            it,
            ERR_INVALID_REQUEST,
            'Provide a template name or template Id.'
          );
        } else {
          fail(
            it,
            ERR_TEMPLATE_NOT_FOUND,
            'Template "' +
              (r.templateId != null
                ? String.valueOf(r.templateId)
                : r.templateName) +
              '" was not found.'
          );
        }
      } else if (!ODTemplateAccess.canUse(it.tpl)) {
        fail(
          it,
          ERR_TEMPLATE_NO_ACCESS,
          ODTemplateAccess.noAccessMessage(it.tpl.Name)
        );
      } else if (it.tpl.Active__c != true) {
        fail(
          it,
          ERR_TEMPLATE_INACTIVE,
          'Template "' + it.tpl.Name + '" is not active.'
        );
      } else if (it.tpl.Active_Version__c == null) {
        fail(
          it,
          ERR_NO_PUBLISHED_VERSION,
          'Template "' + it.tpl.Name + '" has no published version.'
        );
      } else if (r.recordId == null) {
        fail(
          it,
          ERR_INVALID_REQUEST,
          'Provide the Id of the record to generate the document for.'
        );
      } else if (
        !String.valueOf(r.recordId.getSObjectType())
          .equalsIgnoreCase(it.tpl.Root_Object__c)
      ) {
        fail(
          it,
          ERR_WRONG_OBJECT,
          'Template "' +
            it.tpl.Name +
            '" is for ' +
            it.tpl.Root_Object__c +
            ' records, not ' +
            String.valueOf(r.recordId.getSObjectType()) +
            '.'
        );
      }
      if (it.tpl != null) {
        it.versionId = it.tpl.Active_Version__c;
      }
      if (
        it.error == null &&
        r.watermark != null &&
        r.watermark.trim().length() > MAX_WATERMARK_CHARS
      ) {
        fail(
          it,
          ERR_INVALID_REQUEST,
          'The watermark can be at most ' + MAX_WATERMARK_CHARS + ' characters.'
        );
      }
      if (
        it.error == null &&
        String.isNotBlank(r.format) &&
        !ODMergeService.FORMAT_PDF.equalsIgnoreCase(r.format.trim()) &&
        !ODMergeService.FORMAT_DOCX.equalsIgnoreCase(r.format.trim()) &&
        !ODMergeService.FORMAT_EMAIL.equalsIgnoreCase(r.format.trim())
      ) {
        fail(
          it,
          ERR_INVALID_REQUEST,
          'The format must be PDF, DOCX or EMAIL (PDF or DOCX for a file).'
        );
      }
      // Pack parts are always files; email-only applies to single templates.
      if (it.error == null && r.packId == null) {
        it.emailOnly =
          ODMergeService.outputFormatValue(
            String.isNotBlank(r.format) ? r.format : it.tpl.Output_Format__c
          ) == ODMergeService.FORMAT_EMAIL;
      }
      if (it.emailOnly && !wantsEmail(r)) {
        fail(it, ERR_INVALID_REQUEST, EMAIL_ONLY_NEEDS_RECIPIENT);
      } else if (
        it.emailOnly &&
        ODMergeService.normaliseTemplateType(it.tpl.Template_Type__c) ==
        ODMergeService.TEMPLATE_TYPE_WORD
      ) {
        fail(
          it,
          ERR_INVALID_REQUEST,
          'Word templates make files; they can\'t be sent as email-only. Ask for PDF or DOCX.'
        );
      }
      if (it.error == null) {
        try {
          it.locale = ODLocale.resolve(r.locale, r.language);
        } catch (ODException e) {
          fail(it, ERR_INVALID_LOCALE, e.getMessage());
        }
      }
      if (
        it.error == null &&
        ODMergeService.normaliseTemplateType(it.tpl.Template_Type__c) ==
        ODMergeService.TEMPLATE_TYPE_WORD
      ) {
        resolveWord(it);
      } else if (it.error == null && it.emailOnly) {
        // Nothing to render.
        it.renderer = null;
      } else if (it.error == null) {
        it.renderer = chooseRenderer(r.renderer, it.tpl.Preferred_Renderer__c);
        if (
          it.renderer == RENDERER_HOSTED &&
          !ODSettings.hostedRendererConfigured() &&
          rendererOverride == null
        ) {
          fail(
            it,
            ERR_HOSTED_NOT_CONFIGURED,
            'The hosted renderer is not set up. Turn it on in Document Settings and set its Named Credential.'
          );
        }
      }
    }
  }

  /**
   * SHA-256 (64 hex characters) of what a generation was made from: the output format, the
   * renderer and the merged HTML. Equal inputs give equal hashes.
   */
  public static String contentHash(
    String html,
    String format,
    String renderer
  ) {
    return contentHash(html, format, renderer, null);
  }

  /**
   * As contentHash(html, format, renderer), with the watermark the renderer draws on every page.
   * A blank watermark gives the same hash as the three-argument form.
   */
  public static String contentHash(
    String html,
    String format,
    String renderer,
    String watermark
  ) {
    String head = format + '\n' + renderer + '\n';
    if (String.isNotBlank(watermark)) {
      head += 'Watermark: ' + watermark.trim() + '\n';
    }
    return EncodingUtil.convertToHex(
      Crypto.generateDigest(
        'SHA-256',
        Blob.valueOf(head + (html == null ? '' : html))
      )
    );
  }

  /**
   * A Word template makes Word output in Apex, with no renderer. A PDF needs the Docify conversion (the
   * Generate card in the browser, or the hosted renderer), which this service does not do yet.
   */
  private static void resolveWord(Item it) {
    it.word = true;
    it.renderer = RENDERER_NATIVE;
    it.format = ODMergeService.normaliseFormat(
      String.isNotBlank(it.req.format)
        ? it.req.format.trim()
        : it.tpl.Output_Format__c
    );
    if (it.format == ODMergeService.FORMAT_PDF) {
      fail(
        it,
        ERR_PDF_NEEDS_RENDERER,
        'Template "' +
          it.tpl.Name +
          '" is a Word template: here it makes Word (DOCX) files. A PDF from a Word template needs the Generate card in the browser or the hosted renderer. Ask for DOCX output instead.'
      );
      return;
    }
    if (String.isNotBlank(it.req.watermark)) {
      it.warnings.add(
        'Watermarks are drawn on PDF pages only, so the Word file has none.'
      );
    }
  }

  /** Marks the item Failed with a Result.errorCode and a readable message. */
  private static void fail(Item it, String code, String message) {
    it.error = message;
    it.errorCode = code;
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
    List<Item> words = new List<Item>();
    for (Item it : items) {
      if (it.error != null) {
        continue;
      }
      if (it.word) {
        words.add(it);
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
    prepareWords(words);
    if (groups.isEmpty()) {
      return;
    }
    Map<Id, ODMergeService.Source> sources;
    try {
      sources = ODMergeService.loadVersions(versionIds);
    } catch (Exception e) {
      for (List<Item> grp : groups.values()) {
        for (Item it : grp) {
          fail(it, ERR_MERGE_FAILED, e.getMessage());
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
          fail(it, ERR_MERGE_FAILED, e.getMessage());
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
        fail(it, ERR_RECORD_NOT_FOUND, recordMissing(it.req.recordId));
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
        fail(grp[i], ERR_RECORD_NOT_FOUND, recordMissing(recordId));
      } else {
        applyMerge(grp[i], parts[i]);
      }
    }
  }

  /**
   * Compiles each Word template version once (its file, file name pattern and the email texts) and
   * reads the records of all its items in one query set. Files are loaded in one query (user mode).
   */
  private static void prepareWords(List<Item> words) {
    if (words.isEmpty()) {
      return;
    }
    Map<Id, List<Item>> byVersion = new Map<Id, List<Item>>();
    for (Item it : words) {
      if (!byVersion.containsKey(it.versionId)) {
        byVersion.put(it.versionId, new List<Item>());
      }
      byVersion.get(it.versionId).add(it);
    }
    Map<Id, Document_Template_Version__c> versions;
    Map<Id, Blob> files;
    try {
      versions = new Map<Id, Document_Template_Version__c>(
        [
          SELECT
            Id,
            Source_Docx_Id__c,
            Template__r.Root_Object__c,
            Template__r.File_Name_Pattern__c,
            Template__r.Email_Subject__c,
            Template__r.Email_Body__c
          FROM Document_Template_Version__c
          WHERE Id IN :byVersion.keySet()
          WITH USER_MODE
        ]
      );
      Set<String> docIds = new Set<String>();
      for (Document_Template_Version__c v : versions.values()) {
        if (v.Source_Docx_Id__c != null) {
          docIds.add(v.Source_Docx_Id__c);
        }
      }
      files = ODDocxMerge.loadFiles(docIds);
    } catch (Exception e) {
      for (Item it : words) {
        fail(it, ERR_MERGE_FAILED, e.getMessage());
      }
      return;
    }
    for (Id vid : byVersion.keySet()) {
      List<Item> grp = byVersion.get(vid);
      try {
        Document_Template_Version__c v = versions.get(vid);
        if (v == null) {
          throw new ODException(
            'Template version not found, or you don\'t have access to it.'
          );
        }
        Id docId = ODDocxMerge.toDocumentId(v.Source_Docx_Id__c);
        Blob docx = docId == null ? null : files.get(docId);
        if (docx == null) {
          throw new ODException(
            'Template "' +
              grp[0].tpl.Name +
              '" has no Word file that you can read.'
          );
        }
        Boolean email = false;
        Set<Id> recordIds = new Set<Id>();
        for (Item it : grp) {
          recordIds.add(it.req.recordId);
          email = email || wantsEmail(it.req);
        }
        // The email subject and body merge in the same query set as the document.
        Map<String, String> plain = new Map<String, String>();
        Map<String, String> html = new Map<String, String>();
        if (email) {
          putIfTagged(plain, 'subject', v.Template__r.Email_Subject__c);
          putIfTagged(html, 'body', v.Template__r.Email_Body__c);
        }
        WordGroup wg = new WordGroup();
        wg.emailTexts.put('subject', v.Template__r.Email_Subject__c);
        wg.emailTexts.put('body', v.Template__r.Email_Body__c);
        wg.prepared = ODDocxMerge.prepare(
          docx,
          v.Template__r.Root_Object__c,
          v.Template__r.File_Name_Pattern__c == null
            ? ''
            : v.Template__r.File_Name_Pattern__c,
          plain,
          html
        );
        wg.data = ODDocxMerge.resolve(wg.prepared, recordIds);
        for (Item it : grp) {
          if (!wg.data.records.containsKey(it.req.recordId)) {
            fail(it, ERR_RECORD_NOT_FOUND, recordMissing(it.req.recordId));
          } else {
            it.wordGroup = wg;
            it.mergeMs = wg.data.queryMs / Math.max(1, grp.size());
          }
        }
      } catch (Exception e) {
        for (Item it : grp) {
          fail(it, ERR_MERGE_FAILED, e.getMessage());
        }
      }
    }
  }

  /** Fills one Word item's file from its group's compiled template and records. */
  private static void fillWord(Item it) {
    Long t0 = System.currentTimeMillis();
    try {
      ODDocxMerge.Result r = ODDocxMerge.render(
        it.wordGroup.prepared,
        it.wordGroup.data,
        it.req.recordId,
        it.locale
      );
      it.pdf = r.docx;
      it.warnings.addAll(r.warnings);
      it.fileName = String.isNotBlank(it.req.fileName)
        ? ODMergeService.safeFileName(
            it.req.fileName,
            ODMergeService.FORMAT_DOCX
          )
        : r.fileName;
      if (wantsEmail(it.req)) {
        it.emailSubject = String.isNotBlank(it.req.emailSubject)
          ? it.req.emailSubject
          : textOr(r.texts, 'subject', it.wordGroup.emailTexts.get('subject'));
        it.emailBody = String.isNotBlank(it.req.emailBody)
          ? it.req.emailBody
          : textOr(r.texts, 'body', it.wordGroup.emailTexts.get('body'));
      }
    } catch (Exception e) {
      fail(it, ERR_MERGE_FAILED, e.getMessage());
    }
    it.mergeMs += (Integer) (System.currentTimeMillis() - t0);
  }

  private static void applyMerge(Item it, ODMergeService.MergeResult m) {
    it.merged = m;
    it.mergeMs = m.queryMs + m.mergeMs;
    it.format = it.emailOnly
      ? ODMergeService.FORMAT_EMAIL
      : ODMergeService.normaliseFormat(
          String.isNotBlank(it.req.format)
            ? it.req.format.trim()
            : m.outputFormat
        );
    if (it.emailOnly) {
      // The subject falls back to the file name's title; there is no file.
      it.fileName = m.fileName;
      if (
        m.html != null &&
        (m.html.contains('/sfc/servlet.shepherd/') ||
        m.html.contains('/sfc/p/'))
      ) {
        m.warnings.add(FILES_IMAGES_WARNING);
      }
      return;
    }
    it.fileName = String.isNotBlank(it.req.fileName)
      ? ODMergeService.safeFileName(it.req.fileName, it.format)
      : (it.format == ODMergeService.normaliseFormat(m.outputFormat)
          ? m.fileName
          : ODMergeService.safeFileName(m.fileName, it.format));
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
    // Set once the hosted renderer can't be called again in this transaction.
    ODHostedRenderer.RetryableException hostedPause;
    Integer hostedCalls = 0;
    Integer hostedMs = 0;
    // Most SOQL queries one render has used (Files images cost up to 3).
    Integer renderQueries = 0;
    // Size of the last filled Word file; the next one is estimated at twice this in the heap.
    Integer lastWordBytes = 0;
    for (Item it : items) {
      if (it.error != null || it.emailOnly) {
        continue;
      }
      if (it.word) {
        Boolean overCount =
          maxSyncDocuments != null &&
          rendered >= maxSyncDocuments;
        if (
          overCount ||
          (rendered > 0 &&
          (Limits.getCpuTime() + 2 * lastCpu > cpuLimit * cpuBudgetRatio ||
          Limits.getHeapSize() + 2 * lastWordBytes > heapLimit * 0.6 ||
          Limits.getQueries() + renderQueries + reservedQueries >
          Limits.getLimitQueries()))
        ) {
          it.queued = true;
          continue;
        }
        Integer c0 = Limits.getCpuTime();
        Integer q0 = Limits.getQueries();
        fillWord(it);
        lastWordBytes = it.pdf == null ? lastWordBytes : it.pdf.size();
        lastCpu = Math.max(Limits.getCpuTime() - c0, 10);
        renderQueries = Math.max(renderQueries, Limits.getQueries() - q0);
        rendered++;
        continue;
      }
      Boolean hosted = it.renderer == RENDERER_HOSTED;
      // Test knob only (null in production): 0 queues every document.
      Boolean overCount =
        maxSyncDocuments != null &&
        rendered >= maxSyncDocuments;
      if (overCount) {
        it.queued = true;
        continue;
      }
      if (hosted && hostedPause == null && hasPendingWork()) {
        hostedPause = new ODHostedRenderer.RetryableException(
          QUEUED_PENDING_WORK_MESSAGE
        );
        hostedPause.pendingWork = true;
      }
      // Salesforce may hold a busy callout until Retry-After; leave time for the rest.
      if (
        hosted &&
        hostedPause == null &&
        hostedCalls > 0 &&
        hostedMs >= hostedCalloutBudgetMs
      ) {
        hostedPause = new ODHostedRenderer.RetryableException(
          QUEUED_CALLOUT_TIME_MESSAGE
        );
        hostedPause.calloutTimeUsed = true;
      }
      if (hosted && hostedPause != null) {
        queueForRetry(it, hostedPause, false);
        continue;
      }
      if (rendered > 0) {
        Boolean overCpu =
          Limits.getCpuTime() + 2 * lastCpu > cpuLimit * cpuBudgetRatio;
        Boolean overHeap = Limits.getHeapSize() > heapLimit * 0.6;
        Boolean overCallouts =
          hosted && Limits.getCallouts() >= Limits.getLimitCallouts();
        Integer nextQueries = Math.max(
          renderQueries,
          ODFileImages.queriesFor(it.merged.html)
        );
        Boolean overQueries =
          Limits.getQueries() + nextQueries + reservedQueries >
          Limits.getLimitQueries();
        if (overCpu || overHeap || overCallouts || overQueries) {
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
      it.merged.watermark = String.isBlank(it.req.watermark)
        ? null
        : it.req.watermark.trim();
      Integer c0 = Limits.getCpuTime();
      Integer q0 = Limits.getQueries();
      Long t0 = System.currentTimeMillis();
      try {
        it.pdf = r.render(it.merged);
        it.renderer = r.name();
        if (r instanceof ODHostedRenderer) {
          it.pageCount = ((ODHostedRenderer) r).lastPageCount;
        }
      } catch (ODHostedRenderer.RetryableException e) {
        if (hosted) {
          if (e.calloutTimeUsed && hostedCalls == 0) {
            // This item's own callout used up the transaction's callout time: the service
            // didn't answer in time. Count it as a busy answer so the delay and cap apply.
            e.calloutTimeUsed = false;
          }
          hostedPause = e;
          queueForRetry(it, e, true);
        } else {
          fail(it, ERR_RENDER_FAILED, e.getMessage());
          it.retryable = true;
        }
      } catch (Exception e) {
        fail(it, ERR_RENDER_FAILED, e.getMessage());
        it.retryable = true;
      }
      if (it.error == null && !it.queued && it.pdf == null) {
        fail(it, ERR_RENDER_FAILED, 'The renderer returned no file.');
        it.retryable = true;
      }
      it.renderMs = (Integer) (System.currentTimeMillis() - t0);
      if (hosted) {
        hostedCalls++;
        hostedMs += it.renderMs;
      }
      lastCpu = Math.max(Limits.getCpuTime() - c0, 10);
      renderQueries = Math.max(renderQueries, Limits.getQueries() - q0);
      rendered++;
    }
  }

  /** True when a callout now would fail: pending DML in this transaction, or a trigger. */
  private static Boolean hasPendingWork() {
    return Limits.getDmlStatements() > 0 || Trigger.isExecuting;
  }

  /**
   * Queues a hosted item that could not be rendered now. A busy answer counts as an attempt
   * when this item made the call (`counts`); the last allowed attempt fails the item instead.
   */
  private static void queueForRetry(
    Item it,
    ODHostedRenderer.RetryableException e,
    Boolean counts
  ) {
    if (e.pendingWork || e.calloutTimeUsed) {
      it.queued = true;
      it.queuedMessage = e.pendingWork
        ? QUEUED_PENDING_WORK_MESSAGE
        : QUEUED_CALLOUT_TIME_MESSAGE;
      return;
    }
    String status = e.statusCode == null
      ? 'timed out'
      : String.valueOf(e.statusCode);
    if (counts) {
      it.attempts++;
    }
    if (it.attempts >= MAX_HOSTED_ATTEMPTS) {
      fail(
        it,
        ERR_RENDER_FAILED,
        'The hosted renderer was busy (' +
          status +
          ') on ' +
          it.attempts +
          ' attempts, so the document was not generated. Try again later, or raise the service\'s OD_RATE_PER_MINUTE or OD_MAX_QUEUE. Last answer: ' +
          e.getMessage()
      );
      it.retryable = true;
      return;
    }
    it.queued = true;
    it.delayMinutes = retryDelayMinutes(e.retryAfterSeconds);
    it.queuedMessage =
      'Queued: the hosted renderer is busy (' +
      status +
      '), so the document will be generated in the background in about ' +
      it.delayMinutes +
      (it.delayMinutes == 1 ? ' minute.' : ' minutes.');
  }

  /** Retry-After rounded up to whole minutes: at least 1, at most MAX_RETRY_DELAY_MINUTES. */
  @TestVisible
  private static Integer retryDelayMinutes(Integer retryAfterSeconds) {
    if (retryAfterSeconds == null || retryAfterSeconds <= 0) {
      return 1;
    }
    Integer minutes = (Integer) Math.ceil(retryAfterSeconds / 60.0);
    return Math.max(1, Math.min(MAX_RETRY_DELAY_MINUTES, minutes));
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
          fail(
            it,
            ERR_SAVE_FAILED,
            'The file could not be saved: ' + srs[i].getErrors()[0].getMessage()
          );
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
        Renderer__c = it.emailOnly
          ? null
          : (it.renderer == null ? RENDERER_NATIVE : it.renderer),
        Merge_ms__c = it.mergeMs,
        Render_ms__c = it.renderMs,
        Duration_ms__c = it.mergeMs + it.renderMs + it.saveMs,
        Page_Count__c = it.pageCount,
        Output_Format__c = it.format,
        Pack__c = it.req.packId
      );
      if (it.attempts > 0) {
        g.Attempts__c = it.attempts;
      }
      if (it.error != null) {
        g.Status__c = STATUS_FAILED;
        g.Error__c = it.error.left(32000);
      } else if (it.queued) {
        g.Status__c = STATUS_QUEUED;
        g.Duration_ms__c = null;
      } else if (it.emailOnly) {
        // Running until the email is sent (emailAll): a finished log can't change afterwards.
        g.Status__c = STATUS_RUNNING;
      } else {
        g.Status__c = STATUS_SUCCEEDED;
        g.Output_File_Id__c = it.cv == null ? null : it.cv.ContentDocumentId;
        if (it.merged != null && it.merged.timeBased != true && !it.emailOnly) {
          g.Content_Hash__c = contentHash(
            it.merged.html,
            it.format,
            g.Renderer__c,
            it.merged.watermark
          );
        }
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
        (it.cv == null && !it.emailOnly) ||
        it.gen == null ||
        !wantsEmail(it.req)
      ) {
        continue;
      }
      ODEmailService.Message m = new ODEmailService.Message();
      m.contentVersionId = it.cv == null ? null : it.cv.Id;
      m.toAddresses = it.req.emailTo;
      m.ccAddresses = it.req.emailCc;
      m.bccAddresses = it.req.emailBcc;
      // Callers of this service are automation, except the Generate card's email-only send
      // (generateInteractive); the card emails files through ODGenerateController.emailDocument.
      m.fromAutomation = !interactive;
      m.subject = String.isBlank(it.emailSubject)
        ? fileTitle(it.fileName)
        : it.emailSubject;
      m.htmlBody = it.emailOnly ? it.merged.html : it.emailBody;
      m.bodyIsDocument = it.emailOnly;
      m.whatId = it.req.recordId;
      m.generationId = it.gen.Id;
      msgs.add(m);
      emailing.add(it);
    }
    if (msgs.isEmpty()) {
      return;
    }
    List<ODEmailService.Result> sent = ODEmailService.sendAll(msgs);
    List<Document_Generation__c> emailOnlyRows = new List<Document_Generation__c>();
    for (Integer i = 0; i < sent.size(); i++) {
      Item it = emailing[i];
      it.emailed = sent[i].success;
      it.emailMessage = sent[i].message;
      if (!it.emailOnly) {
        continue;
      }
      // The email is the output: sent means Succeeded, not sent means a failed generation.
      Document_Generation__c row = new Document_Generation__c(
        Id = it.gen.Id,
        Status__c = STATUS_SUCCEEDED
      );
      if (!sent[i].success) {
        fail(it, ERR_EMAIL_FAILED, sent[i].message);
        it.retryable = true;
        it.emailMessage = null;
        row.Status__c = STATUS_FAILED;
        row.Error__c = it.error.left(32000);
        it.gen.Error__c = row.Error__c;
      }
      it.gen.Status__c = row.Status__c;
      emailOnlyRows.add(row);
    }
    if (!emailOnlyRows.isEmpty()) {
      Database.update(emailOnlyRows, AccessLevel.USER_MODE);
    }
  }

  /** Enqueues ODGenerationJob for the queued items; returns its job Id, or null. */
  private static Id queueRemainder(List<Item> items) {
    List<Request> queued = new List<Request>();
    List<Item> queuedItems = new List<Item>();
    Integer delay = 0;
    for (Item it : items) {
      if (it.queued && it.error == null) {
        Request r = storedRequest(it);
        r.generationId = it.gen.Id;
        r.attempts = it.attempts;
        queued.add(r);
        queuedItems.add(it);
        delay = Math.max(delay, it.delayMinutes);
      }
    }
    if (queued.isEmpty()) {
      return null;
    }
    String reason;
    // Hitting the queueable limit throws an uncatchable LimitException, so check it first.
    if (Limits.getQueueableJobs() >= Limits.getLimitQueueableJobs()) {
      reason = 'this transaction cannot start another background job.';
    } else {
      try {
        // One job per generateAll call; it waits for the longest delay.
        if (delay > 0) {
          AsyncOptions opts = new AsyncOptions();
          opts.MinimumQueueableDelayInMinutes = delay;
          return System.enqueueJob(new ODGenerationJob(queued), opts);
        }
        return System.enqueueJob(new ODGenerationJob(queued));
      } catch (Exception e) {
        reason = e.getMessage();
      }
    }
    List<Document_Generation__c> failed = new List<Document_Generation__c>();
    for (Item it : queuedItems) {
      it.queued = false;
      fail(
        it,
        ERR_QUEUE_FAILED,
        'Too many documents for one transaction, and background generation could not start: ' +
        reason
      );
      it.retryable = true;
      it.gen.Status__c = STATUS_FAILED;
      it.gen.Error__c = it.error.left(32000);
      failed.add(
        new Document_Generation__c(
          Id = it.gen.Id,
          Status__c = it.gen.Status__c,
          Error__c = it.gen.Error__c
        )
      );
    }
    Database.update(failed, AccessLevel.USER_MODE);
    return null;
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
    r.emailCc = it.req.emailCc;
    r.emailBcc = it.req.emailBcc;
    r.emailSubject = it.req.emailSubject;
    r.emailBody = it.req.emailBody;
    r.packId = it.req.packId;
    r.locale = it.req.locale;
    r.language = it.req.language;
    r.watermark = it.req.watermark;
    r.format = it.req.format;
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
      r.status = STATUS_FAILED;
      r.errorCode = ERR_INVALID_REQUEST;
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

  /** One Document_Generation_Event__e per generation that ended Succeeded or Failed. */
  private static void publishEvents(List<Item> items) {
    List<Document_Generation_Event__e> events = new List<Document_Generation_Event__e>();
    for (Item it : items) {
      if (!it.queued) {
        events.add(
          ODGenerationEvents.forRow(it.gen, it.tpl == null ? null : it.tpl.Id)
        );
      }
    }
    ODGenerationEvents.publish(events);
  }

  private static Result toResult(Item it) {
    Result r = new Result();
    r.generationId = it.gen == null ? null : it.gen.Id;
    if (it.merged != null && it.merged.warnings != null) {
      r.warnings.addAll(it.merged.warnings);
    }
    r.warnings.addAll(it.warnings);
    if (it.error != null) {
      r.success = false;
      r.status = STATUS_FAILED;
      r.errorCode = it.errorCode;
      r.message = it.error;
      return r;
    }
    if (it.queued) {
      r.success = true;
      r.status = STATUS_QUEUED;
      r.message = it.queuedMessage == null ? QUEUED_MESSAGE : it.queuedMessage;
      return r;
    }
    r.success = true;
    r.status = STATUS_SUCCEEDED;
    r.contentVersionId = it.cv == null ? null : it.cv.Id;
    r.contentDocumentId = it.cv == null ? null : it.cv.ContentDocumentId;
    r.downloadUrl = downloadUrl(r.contentDocumentId);
    r.durationMs = (Integer) it.gen.Duration_ms__c;
    List<String> warnings = r.warnings.clone();
    if (it.emailMessage != null && !it.emailed) {
      r.warnings.add(it.emailMessage);
    }
    String made = it.emailOnly
      ? 'Generated the email ' + fileTitle(it.fileName)
      : 'Generated ' + it.fileName;
    r.message = warnings.isEmpty()
      ? made + '.'
      : made + ' with warnings: ' + String.join(warnings, ' ').left(2000);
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
