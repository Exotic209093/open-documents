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
 *
 * Records whose data doesn't fit the transaction (ODBudget's guard) are merged in smaller chunks;
 * one record that still doesn't fit is Queued, or fails with DATA_TOO_LARGE in the background.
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
  /**
   * Result.status of a request left out by Request.skipUnchanged. It is a result only: nothing is
   * saved for it, so no Document_Generation__c row has this status.
   */
  public static final String STATUS_SKIPPED = 'Skipped';
  /** Most generations one skipUnchanged lookup reads (the newest of the call's records). */
  @TestVisible
  private static Integer unchangedLookupRows = 2000;
  /** Busy answers (429, 503, 504) from the hosted renderer before a generation fails. */
  public static final Integer MAX_HOSTED_ATTEMPTS = 5;
  /** Longest delay before a queued retry (AsyncOptions allows up to 10 minutes). */
  public static final Integer MAX_RETRY_DELAY_MINUTES = 10;
  public static final String QUEUED_MESSAGE = 'Queued. The document will be generated in the background.';
  public static final String QUEUED_CALLOUT_TIME_MESSAGE = 'Queued: this transaction has used most of its callout time, so the document will be generated in the background.';
  public static final String QUEUED_PENDING_WORK_MESSAGE = 'Queued: the hosted renderer can\'t be called after a record change in the same transaction, so the document will be generated in the background.';
  public static final String QUEUED_LARGE_MESSAGE = 'Queued: this record\'s data is too large for one transaction here, so the document will be generated in the background.';
  /** Start of the QUEUE_FAILED message for a request queued for its data (the reason follows). */
  public static final String QUEUE_FAILED_LARGE = 'This record\'s data is too large for what is left of this transaction, and background generation could not start. Retry the generation, or generate the document in a transaction of its own. Reason: ';
  /** Added to the guard's message for DATA_TOO_LARGE. */
  public static final String DATA_TOO_LARGE_HINT = 'Load fewer rows: fewer records in the template\'s lists, or a lower Max Child Rows setting.';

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
  /** In the background, one record's data needs more than the transaction allows. */
  public static final String ERR_DATA_TOO_LARGE = 'DATA_TOO_LARGE';

  /**
   * True once this mergeAll has started resolving data. A chunk tried while it is false has the
   * transaction's whole data budget, so a record that doesn't fit then is too large, not late.
   */
  private static Boolean dataUsed = false;
  /**
   * True when the transaction had already used its limits (ODBudget.spent) when this call
   * started, for example customer code that ran before generate. No chunk then has the whole
   * data budget, so a record that doesn't fit is queued for a transaction of its own.
   */
  private static Boolean startedSpent = false;

  @TestVisible
  private static ODRenderer rendererOverride;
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
    /**
     * Internal: queued because its data didn't fit. Its group is generated one record at a time
     * first, doubling the chunk after each that fits.
     */
    public Boolean startSmall;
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
    /**
     * Optional: a Document_Pack__c to generate instead of a template (leave templateId and
     * templateName blank): every template of the pack, one File per part. With a template it marks
     * the request as a part of that pack (set internally).
     */
    public Id packId;
    /** Optional: the pack's name, instead of packId. A pack for the record's object wins. */
    public String packName;
    /** Optional locale for dates, numbers and currency (de_DE, de-DE or de). Blank = the running user's. */
    public String locale;
    /** Optional language for {{$Language}} (de or de_DE). Blank = the locale's language. */
    public String language;
    /** Optional text drawn diagonally on every page, for example DRAFT. Blank = none. */
    public String watermark;
    /** Optional output format: PDF or DOCX (any case). Blank = the template's Output_Format__c. */
    public String format;
    /**
     * True: generate nothing when the merged document equals the record's newest generation of
     * the template that has a file (same Content_Hash__c) and that file still exists. The Result
     * is then Skipped and points at that generation and file; no row or file is written. Default
     * false. See withoutUnchanged for the requests that are always generated.
     */
    public Boolean skipUnchanged;
  }

  public class Result {
    /** True for Succeeded, Queued and Skipped. */
    @AuraEnabled
    public Boolean success;
    /** Succeeded, Queued, Skipped (Request.skipUnchanged) or Failed. */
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
    /** Packs only: every part's file (ContentDocument Id), in pack order. Null for a template. */
    @AuraEnabled
    public List<Id> contentDocumentIds;
    /** Packs only: one result per part, in pack order. Null for a template. */
    @AuraEnabled
    public List<Result> parts;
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
    /** A Word item asked for as PDF: the filled file is converted by the hosted renderer. */
    Boolean convert = false;
    /** The compiled Word template and the records of its group. */
    WordGroup wordGroup;
    /** Warnings of a Word item (HTML items keep theirs on `merged`). */
    List<String> warnings = new List<String>();
    /** Request.skipUnchanged: the generation this item's document equals, and its file. */
    Document_Generation__c unchanged;
    ContentDocument unchangedFile;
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
   * Generates every request in one pass. A pack request (packId or packName, no template) stands for
   * all of its pack's templates: the parts run with the other requests and come back as one Result
   * whose `parts` and `contentDocumentIds` list each part.
   */
  public static List<Result> generateAll(List<Request> reqs) {
    if (reqs == null) {
      return new List<Result>();
    }
    if (!ODTemplateAccess.canGenerate()) {
      return runAll(reqs);
    }
    Map<Integer, Document_Pack__c> packs = new Map<Integer, Document_Pack__c>();
    Map<Integer, Result> packErrors = new Map<Integer, Result>();
    resolvePacks(reqs, packs, packErrors);
    if (packs.isEmpty() && packErrors.isEmpty()) {
      return runAll(reqs);
    }
    // Run the templates and every pack's parts together, then fold the parts back.
    List<Request> flat = new List<Request>();
    List<Integer> starts = new List<Integer>();
    List<Integer> counts = new List<Integer>();
    for (Integer i = 0; i < reqs.size(); i++) {
      starts.add(flat.size());
      if (packs.containsKey(i)) {
        List<Request> partReqs = partRequests(packs.get(i), reqs[i]);
        flat.addAll(partReqs);
        counts.add(partReqs.size());
      } else if (packErrors.containsKey(i)) {
        counts.add(0);
      } else {
        flat.add(reqs[i]);
        counts.add(1);
      }
    }
    List<Result> ran = flat.isEmpty() ? new List<Result>() : runAll(flat);
    List<Result> out = new List<Result>();
    for (Integer i = 0; i < reqs.size(); i++) {
      if (packErrors.containsKey(i)) {
        out.add(packErrors.get(i));
      } else if (packs.containsKey(i)) {
        List<Result> partResults = new List<Result>();
        for (Integer k = 0; k < counts[i]; k++) {
          partResults.add(ran[starts[i] + k]);
        }
        out.add(packResult(packs.get(i), partResults));
      } else {
        out.add(ran[starts[i]]);
      }
    }
    return out;
  }

  private static List<Result> runAll(List<Request> reqs) {
    startedSpent = ODBudget.spent();
    List<Item> items = new List<Item>();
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
    // Unchanged documents (Request.skipUnchanged) stop here: no render, file, row, email or event.
    List<Item> all = items;
    items = withoutUnchanged(all);
    renderAll(items);
    saveAll(items);
    emailAll(items);
    Id jobId = queueRemainder(items);
    storeRequests(items, jobId);
    publishEvents(items);
    List<Result> results = new List<Result>();
    for (Item it : all) {
      results.add(toResult(it));
    }
    return results;
  }

  /**
   * The items still to generate: `items` without those that asked for skipUnchanged and whose
   * merged document has the content hash of the record's newest succeeded generation of the
   * template that has a file, when that file still exists. Two user-mode queries for the whole
   * call, and none when no request asks. A generation or file the user can't see counts as
   * missing, so the record is generated.
   *
   * Always generated: a template whose output changes with time ($Now, $Today: no hash is
   * stored), a Word template, a pack part, a request that emails the file, a request a background
   * job is finishing (Request.generationId), and a record whose newest generation with a file has
   * no hash (the Generate card stores none) or is not among the unchangedLookupRows newest of
   * this call's records. The hash covers the format and the renderer the request would use.
   */
  private static List<Item> withoutUnchanged(List<Item> items) {
    List<Item> asked = new List<Item>();
    Set<String> recordIds = new Set<String>();
    Set<Id> templateIds = new Set<Id>();
    for (Item it : items) {
      if (
        it.req.skipUnchanged == true &&
        it.error == null &&
        !it.queued &&
        it.merged != null &&
        it.merged.timeBased != true &&
        it.req.generationId == null &&
        it.req.packId == null &&
        !wantsEmail(it.req)
      ) {
        asked.add(it);
        recordIds.add(String.valueOf(it.req.recordId));
        templateIds.add(it.tpl.Id);
      }
    }
    if (asked.isEmpty()) {
      return items;
    }
    // Newest first, so the first row of a template and record is its latest.
    Map<String, Document_Generation__c> latest = new Map<String, Document_Generation__c>();
    for (Document_Generation__c g : [
      SELECT
        Id,
        Record_Id__c,
        Content_Hash__c,
        Output_File_Id__c,
        Template_Version__r.Template__c
      FROM Document_Generation__c
      WHERE
        Record_Id__c IN :recordIds
        AND Template_Version__r.Template__c IN :templateIds
        AND Status__c = :STATUS_SUCCEEDED
        AND Output_File_Id__c != NULL
        AND Pack__c = NULL
        AND Record_Count__c = NULL
      WITH USER_MODE
      ORDER BY CreatedDate DESC, Name DESC
      LIMIT :unchangedLookupRows
    ]) {
      String key = unchangedKey(
        g.Template_Version__r.Template__c,
        g.Record_Id__c
      );
      if (!latest.containsKey(key)) {
        latest.put(key, g);
      }
    }
    Set<Id> fileIds = new Set<Id>();
    for (Item it : asked) {
      Document_Generation__c g = latest.get(
        unchangedKey(it.tpl.Id, String.valueOf(it.req.recordId))
      );
      if (
        g == null ||
        String.isBlank(g.Content_Hash__c) ||
        !(g.Output_File_Id__c instanceof Id)
      ) {
        continue;
      }
      // As saveAll stores it, with the renderer and watermark renderAll would use.
      String hash = contentHash(
        it.merged.html,
        it.format,
        it.renderer == null ? RENDERER_NATIVE : it.renderer,
        it.req.watermark
      );
      if (hash == g.Content_Hash__c) {
        it.unchanged = g;
        fileIds.add((Id) g.Output_File_Id__c);
      }
    }
    if (fileIds.isEmpty()) {
      return items;
    }
    // A deleted file is not found here (the recycle bin is left out), so its record is generated.
    Map<Id, ContentDocument> files = new Map<Id, ContentDocument>(
      [
        SELECT Id, LatestPublishedVersionId
        FROM ContentDocument
        WHERE Id IN :fileIds
        WITH USER_MODE
      ]
    );
    List<Item> rest = new List<Item>();
    for (Item it : items) {
      ContentDocument file = it.unchanged == null
        ? null
        : files.get((Id) it.unchanged.Output_File_Id__c);
      if (file == null) {
        it.unchanged = null;
        rest.add(it);
      } else {
        it.unchangedFile = file;
        // Only the warnings are still needed.
        it.merged.html = null;
      }
    }
    return rest;
  }

  private static String unchangedKey(Id templateId, String recordId) {
    return String.valueOf(templateId) + recordId;
  }

  /**
   * Generates every template of a document pack for one record and saves one File per part, in
   * item order, with the usual renderer choice (hosted when configured, else native). All parts
   * merge from one query set. Throws ODException when the pack can't be used (loadPack).
   */
  public static List<Result> generatePack(Id packId, Id recordId) {
    Document_Pack__c pack = loadPack(packId, recordId);
    Request base = new Request();
    base.recordId = recordId;
    return runAll(partRequests(pack, base));
  }

  /** A pack request: a pack Id or name and no template. */
  private static Boolean isPackRequest(Request r) {
    return r != null &&
      r.templateId == null &&
      String.isBlank(r.templateName) &&
      (r.packId != null || String.isNotBlank(r.packName));
  }

  /** One part request per template of the pack, in item order, with the pack request's options. */
  private static List<Request> partRequests(
    Document_Pack__c pack,
    Request base
  ) {
    List<Request> out = new List<Request>();
    for (Document_Pack_Item__c item : pack.Items__r) {
      if (item.Template__c == null) {
        continue;
      }
      Request r = new Request();
      r.templateId = item.Template__c;
      r.recordId = base.recordId;
      r.packId = pack.Id;
      r.renderer = base.renderer;
      r.attachToRecord = base.attachToRecord;
      r.locale = base.locale;
      r.language = base.language;
      r.watermark = base.watermark;
      r.format = base.format;
      out.add(r);
    }
    return out;
  }

  /**
   * Finds the pack of every pack request (two user-mode queries at most: by Id and by name) and
   * checks it as loadPack does. A usable pack goes in `packs`, a failure in `errors`, by index.
   */
  private static void resolvePacks(
    List<Request> reqs,
    Map<Integer, Document_Pack__c> packs,
    Map<Integer, Result> errors
  ) {
    Set<Id> ids = new Set<Id>();
    Set<String> names = new Set<String>();
    for (Request r : reqs) {
      if (isPackRequest(r)) {
        if (r.packId != null) {
          ids.add(r.packId);
        } else {
          names.add(r.packName.trim());
        }
      }
    }
    if (ids.isEmpty() && names.isEmpty()) {
      return;
    }
    Map<Id, Document_Pack__c> byId = new Map<Id, Document_Pack__c>();
    Map<String, List<Document_Pack__c>> byName = new Map<String, List<Document_Pack__c>>();
    for (Document_Pack__c p : [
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
      WHERE Id IN :ids OR Name IN :names
      WITH USER_MODE
      ORDER BY Active__c DESC, CreatedDate DESC
    ]) {
      byId.put(p.Id, p);
      String key = p.Name.toLowerCase();
      if (!byName.containsKey(key)) {
        byName.put(key, new List<Document_Pack__c>());
      }
      byName.get(key).add(p);
    }
    for (Integer i = 0; i < reqs.size(); i++) {
      Request r = reqs[i];
      if (!isPackRequest(r)) {
        continue;
      }
      String recordType = r.recordId == null
        ? null
        : String.valueOf(r.recordId.getSObjectType());
      Document_Pack__c pack;
      if (r.packId != null) {
        pack = byId.get(r.packId);
      } else {
        List<Document_Pack__c> named = byName.get(
          r.packName.trim().toLowerCase()
        );
        if (named != null) {
          pack = named[0];
          // Active packs come first; among them, one for the record's object wins.
          for (Document_Pack__c p : named) {
            if (
              p.Active__c == true &&
              recordType != null &&
              recordType.equalsIgnoreCase(p.Root_Object__c)
            ) {
              pack = p;
              break;
            }
          }
        }
      }
      String code;
      String message;
      if (r.recordId == null) {
        code = ERR_INVALID_REQUEST;
        message = 'Provide the Id of the record to generate the pack for.';
      } else if (pack == null) {
        code = ERR_TEMPLATE_NOT_FOUND;
        message = r.packId != null
          ? 'Pack not found, or you don\'t have access to it.'
          : 'No pack named "' + r.packName.trim() + '" that you can use.';
      } else if (pack.Active__c != true) {
        code = ERR_TEMPLATE_INACTIVE;
        message = 'Pack "' + pack.Name + '" is not active.';
      } else if (!recordType.equalsIgnoreCase(pack.Root_Object__c)) {
        code = ERR_WRONG_OBJECT;
        message =
          'Pack "' +
          pack.Name +
          '" is for ' +
          pack.Root_Object__c +
          ' records, not ' +
          recordType +
          '.';
      } else if (partRequests(pack, r).isEmpty()) {
        code = ERR_NO_PUBLISHED_VERSION;
        message = 'Pack "' + pack.Name + '" has no templates.';
      } else if (wantsEmail(r)) {
        code = ERR_INVALID_REQUEST;
        message = 'A pack makes one file per part, so it can\'t be emailed in the same step. Email the files with Email Document.';
      }
      if (code == null) {
        packs.put(i, pack);
      } else {
        Result res = new Result();
        res.success = false;
        res.status = STATUS_FAILED;
        res.errorCode = code;
        res.message = message;
        errors.put(i, res);
      }
    }
  }

  /**
   * One Result for a pack from its parts: Failed when any part failed (errorCode and message of
   * the first failure), else Queued when any part was queued, else Succeeded. The first part's
   * Ids fill the single-file fields; `contentDocumentIds` and `parts` list every part.
   */
  @TestVisible
  private static Result packResult(Document_Pack__c pack, List<Result> parts) {
    Result r = new Result();
    r.parts = parts;
    r.contentDocumentIds = new List<Id>();
    Result failed;
    Integer queued = 0;
    Integer saved = 0;
    Integer duration = 0;
    for (Result p : parts) {
      if (p.contentDocumentId != null) {
        r.contentDocumentIds.add(p.contentDocumentId);
        saved++;
      }
      if (p.success != true && failed == null) {
        failed = p;
      }
      if (p.status == STATUS_QUEUED) {
        queued++;
      }
      duration += p.durationMs == null ? 0 : p.durationMs;
      r.warnings.addAll(p.warnings);
    }
    Result first = parts[0];
    r.generationId = first.generationId;
    r.contentDocumentId = first.contentDocumentId;
    r.contentVersionId = first.contentVersionId;
    r.downloadUrl = first.downloadUrl;
    r.durationMs = duration;
    String head = 'Pack "' + pack.Name + '": ';
    if (failed != null) {
      r.success = false;
      r.status = STATUS_FAILED;
      r.errorCode = failed.errorCode;
      r.message =
        head +
        saved +
        ' of ' +
        parts.size() +
        ' files saved. ' +
        failed.message;
    } else if (queued > 0) {
      r.success = true;
      r.status = STATUS_QUEUED;
      r.message =
        head +
        saved +
        ' of ' +
        parts.size() +
        ' files saved; the rest are queued and finish in the background.';
    } else {
      r.success = true;
      r.status = STATUS_SUCCEEDED;
      List<String> made = new List<String>();
      for (Result p : parts) {
        made.add(p.message);
      }
      r.message = head + parts.size() + ' files. ' + String.join(made, ' ');
    }
    return r;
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
        !ODMergeService.FORMAT_DOCX.equalsIgnoreCase(r.format.trim())
      ) {
        fail(it, ERR_INVALID_REQUEST, 'The format must be PDF or DOCX.');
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
   * A Word template makes Word output in Apex, with no renderer. A PDF is the filled Word file
   * converted by the hosted renderer (POST /v1/convert), so it needs the hosted renderer: without
   * it, or when the request asks for the native renderer, the item fails with PDF_NEEDS_RENDERER.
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
      if (
        !ODSettings.hostedRendererConfigured() ||
        RENDERER_NATIVE.equalsIgnoreCase(it.req.renderer)
      ) {
        fail(
          it,
          ERR_PDF_NEEDS_RENDERER,
          'Template "' +
            it.tpl.Name +
            '" is a Word template. A PDF from a Word template needs the hosted renderer (or the Generate card in the browser), and it is not set up here. Ask for DOCX output to get the Word file.'
        );
        return;
      }
      it.convert = true;
      it.renderer = RENDERER_HOSTED;
    }
    if (String.isNotBlank(it.req.watermark)) {
      it.warnings.add(
        it.convert
          ? 'The PDF is converted from the Word file as it is, so it has no watermark.'
          : 'Watermarks are drawn on PDF pages only, so the Word file has none.'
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
    dataUsed = false;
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
    Boolean email = false;
    for (Item it : grp) {
      email = email || wantsEmail(it.req);
    }
    // The email subject and body merge in the same query set as the document.
    Map<String, String> plain = new Map<String, String>();
    Map<String, String> html = new Map<String, String>();
    if (email) {
      putIfTagged(plain, 'subject', src.emailSubject);
      putIfTagged(html, 'body', src.emailBody);
    }
    inChunks(grp, new HtmlChunk(src, plain, html));
  }

  /** Merging or resolving one chunk of a group's records. */
  private interface ChunkWork {
    void run(List<Id> recordIds, List<Item> items);
  }

  /** One query set and merge for a chunk of an HTML version group. */
  private class HtmlChunk implements ChunkWork {
    ODMergeService.Source src;
    Map<String, String> plain;
    Map<String, String> html;

    HtmlChunk(
      ODMergeService.Source src,
      Map<String, String> plain,
      Map<String, String> html
    ) {
      this.src = src;
      this.plain = plain;
      this.html = html;
    }

    public void run(List<Id> recordIds, List<Item> items) {
      ODMergeService.Shared shared = ODMergeService.mergeShared(
        new List<ODMergeService.Source>{ src },
        recordIds,
        plain,
        html,
        items[0].locale
      );
      for (Item it : items) {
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
  }

  /** One query set for a chunk of a Word version group; the data is kept until the files are filled. */
  private class WordChunk implements ChunkWork {
    WordGroup wg;

    WordChunk(WordGroup wg) {
      this.wg = wg;
    }

    public void run(List<Id> recordIds, List<Item> items) {
      ODDataResolver.Result r = ODDocxMerge.resolve(
        wg.prepared,
        new Set<Id>(recordIds)
      );
      if (wg.data == null) {
        wg.data = r;
      } else {
        wg.data.records.putAll(r.records);
        for (String w : r.warnings) {
          if (!wg.data.warnings.contains(w)) {
            wg.data.warnings.add(w);
          }
        }
        wg.data.queryMs += r.queryMs;
      }
      for (Item it : items) {
        if (!r.records.containsKey(it.req.recordId)) {
          fail(it, ERR_RECORD_NOT_FOUND, recordMissing(it.req.recordId));
        } else {
          it.wordGroup = wg;
          it.mergeMs = r.queryMs / Math.max(1, items.size());
        }
      }
    }
  }

  /**
   * Runs `work` for the group's records: all of them at once first, as before (one record, then
   * doubling, for requests queued with startSmall). When the data budget stops a chunk for rows
   * or heap, the chunk is halved and tried again. A single record that doesn't fit the
   * transaction's whole budget is Queued (DATA_TOO_LARGE in the background) and the rest go on
   * one at a time. When the budget was already used (a single record that doesn't fit what is
   * left, or no queries left), the rest of the group is Queued with startSmall, so the next
   * transaction always generates or fails at least one record. The budget also counts as used
   * when the transaction had spent its limits before this call (startedSpent).
   */
  private static void inChunks(List<Item> grp, ChunkWork work) {
    List<Id> ids = new List<Id>();
    Map<Id, List<Item>> byRecord = new Map<Id, List<Item>>();
    for (Item it : grp) {
      Id rid = it.req.recordId;
      if (!byRecord.containsKey(rid)) {
        byRecord.put(rid, new List<Item>());
        ids.add(rid);
      }
      byRecord.get(rid).add(it);
    }
    Boolean async = ODBudget.isAsync();
    Boolean small = false;
    for (Item it : grp) {
      small = small || it.req.startSmall == true;
    }
    Integer size = small ? 1 : ids.size();
    Integer pos = 0;
    while (pos < ids.size()) {
      Integer n = Math.min(size, ids.size() - pos);
      List<Id> chunk = new List<Id>();
      List<Item> chunkItems = new List<Item>();
      for (Integer i = pos; i < pos + n; i++) {
        chunk.add(ids[i]);
        chunkItems.addAll(byRecord.get(ids[i]));
      }
      Boolean fresh = !dataUsed && !startedSpent;
      dataUsed = true;
      try {
        work.run(chunk, chunkItems);
        pos += n;
        if (small) {
          size = n * 2;
        }
      } catch (ODBudget.OverBudgetException e) {
        Boolean byData = e.reason != ODBudget.REASON_QUERIES;
        if (byData && n > 1) {
          size = Math.max(1, n / 2);
          continue;
        }
        if (byData && fresh) {
          // One record alone in an untouched transaction: its data is too large here.
          for (Item it : chunkItems) {
            overBudget(it, e, async);
          }
          pos++;
          size = 1;
          continue;
        }
        // The budget was used before this chunk: the rest waits for a fresh transaction. With
        // no queries even in a fresh background one, the plan alone needs more than it allows.
        Boolean tooLarge = async && fresh;
        for (Integer i = pos; i < ids.size(); i++) {
          for (Item it : byRecord.get(ids[i])) {
            overBudget(it, e, tooLarge);
          }
        }
        return;
      }
    }
  }

  /** A request whose data didn't fit: Queued, or failed with DATA_TOO_LARGE. */
  private static void overBudget(
    Item it,
    ODBudget.OverBudgetException e,
    Boolean tooLarge
  ) {
    it.merged = null;
    if (tooLarge) {
      fail(it, ERR_DATA_TOO_LARGE, e.getMessage() + ' ' + DATA_TOO_LARGE_HINT);
    } else {
      it.queued = true;
      it.queuedMessage = QUEUED_LARGE_MESSAGE;
      it.req.startSmall = true;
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
    ODMergeService.Shared shared;
    Boolean fresh = !dataUsed && !startedSpent;
    dataUsed = true;
    try {
      shared = ODMergeService.mergeShared(
        srcs,
        new List<Id>{ recordId },
        null,
        null,
        grp[0].locale
      );
    } catch (ODBudget.OverBudgetException e) {
      // Too large only when the pack had the transaction's whole budget.
      Boolean tooLarge = ODBudget.isAsync() && fresh;
      for (Item it : grp) {
        overBudget(it, e, tooLarge);
      }
      return;
    }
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
            Data_Model_Version__c,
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
        for (Item it : grp) {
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
          html,
          ODDataModel.pinned(v.Data_Model_Version__c)
        );
        inChunks(grp, new WordChunk(wg));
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
    it.format = ODMergeService.normaliseFormat(
      String.isNotBlank(it.req.format) ? it.req.format.trim() : m.outputFormat
    );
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
      // Queued here only when its data didn't fit (mergeAll).
      if (it.error != null || it.queued) {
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
        if (it.convert) {
          // As for HTML: no callout after uncommitted work or once the callout time is spent.
          if (hostedPause == null) {
            hostedPause = hostedPauseBefore(hostedCalls, hostedMs);
          }
          if (hostedPause != null) {
            queueForRetry(it, hostedPause, false);
            continue;
          }
          if (
            rendered > 0 &&
            Limits.getCallouts() >= Limits.getLimitCallouts()
          ) {
            it.queued = true;
            continue;
          }
        }
        Integer c0 = Limits.getCpuTime();
        Integer q0 = Limits.getQueries();
        fillWord(it);
        lastWordBytes = it.pdf == null ? lastWordBytes : it.pdf.size();
        if (it.convert && it.error == null && it.pdf != null) {
          Long t0 = System.currentTimeMillis();
          try {
            ODHostedRenderer converter = hostedRenderer instanceof ODHostedRenderer
              ? (ODHostedRenderer) hostedRenderer
              : new ODHostedRenderer();
            String pdfName = ODMergeService.safeFileName(
              it.fileName,
              ODMergeService.FORMAT_PDF
            );
            Blob docx = it.pdf;
            it.pdf = null;
            it.pdf = converter.convertDocx(docx, it.fileName);
            it.fileName = pdfName;
            it.pageCount = converter.lastPageCount;
          } catch (ODHostedRenderer.RetryableException e) {
            if (e.calloutTimeUsed && hostedCalls == 0) {
              // This item's own callout used up the callout time: count it as a busy answer.
              e.calloutTimeUsed = false;
            }
            hostedPause = e;
            queueForRetry(it, e, true);
          } catch (Exception e) {
            fail(it, ERR_RENDER_FAILED, e.getMessage());
            it.retryable = true;
          }
          if (it.error != null || it.queued) {
            it.pdf = null;
          } else if (it.pdf == null) {
            fail(it, ERR_RENDER_FAILED, 'The renderer returned no file.');
            it.retryable = true;
          }
          it.renderMs = (Integer) (System.currentTimeMillis() - t0);
          hostedCalls++;
          hostedMs += it.renderMs;
        }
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
      if (hosted && hostedPause == null) {
        hostedPause = hostedPauseBefore(hostedCalls, hostedMs);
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

  /**
   * Why the hosted renderer can't be called now, or null: uncommitted work in this transaction,
   * or the callouts so far (`hostedCalls`, `hostedMs`) used the callout time budget. Salesforce
   * may hold a busy callout until Retry-After, so time is left for the rest.
   */
  private static ODHostedRenderer.RetryableException hostedPauseBefore(
    Integer hostedCalls,
    Integer hostedMs
  ) {
    ODHostedRenderer.RetryableException pause;
    if (hasPendingWork()) {
      pause = new ODHostedRenderer.RetryableException(
        QUEUED_PENDING_WORK_MESSAGE
      );
      pause.pendingWork = true;
    } else if (hostedCalls > 0 && hostedMs >= hostedCalloutBudgetMs) {
      pause = new ODHostedRenderer.RetryableException(
        QUEUED_CALLOUT_TIME_MESSAGE
      );
      pause.calloutTimeUsed = true;
    }
    return pause;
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
        Renderer__c = it.renderer == null ? RENDERER_NATIVE : it.renderer,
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
      } else {
        g.Status__c = STATUS_SUCCEEDED;
        g.Output_File_Id__c = it.cv == null ? null : it.cv.ContentDocumentId;
        if (it.merged != null && it.merged.timeBased != true) {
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
        it.cv == null ||
        it.gen == null ||
        !wantsEmail(it.req)
      ) {
        continue;
      }
      ODEmailService.Message m = new ODEmailService.Message();
      m.contentVersionId = it.cv.Id;
      m.toAddresses = it.req.emailTo;
      m.ccAddresses = it.req.emailCc;
      m.bccAddresses = it.req.emailBcc;
      // Every caller of this service is automation; the Generate card emails through
      // ODGenerateController.emailDocument instead.
      m.fromAutomation = true;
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
        (it.queuedMessage == QUEUED_LARGE_MESSAGE
          ? QUEUE_FAILED_LARGE
          : 'Too many documents for one transaction, and background generation could not start: ') +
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
    r.startSmall = it.req.startSmall;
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
    if (it.unchanged != null) {
      r.success = true;
      r.status = STATUS_SKIPPED;
      r.generationId = it.unchanged.Id;
      r.contentDocumentId = it.unchangedFile.Id;
      r.contentVersionId = it.unchangedFile.LatestPublishedVersionId;
      r.downloadUrl = downloadUrl(r.contentDocumentId);
      r.message =
        'Skipped: ' +
        it.fileName +
        ' is unchanged since it was last generated.';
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
