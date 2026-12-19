/**
 * Consolidated output for a bulk run (ODBatchGenerate.finish): a ZIP of every file the run
 * generated (Compression.ZipWriter) and/or one combined PDF of all records.
 *
 * Both are built within the finish transaction's heap and CPU. Records that don't fit, or that
 * failed, are left out of a file and listed on its Document_Generation__c row (and in
 * failures.csv inside the ZIP); they never cost the file itself. Each file is saved as a
 * Salesforce File linked to the record the caller named, or to the running user.
 *
 * With perRecordFiles false the run saved no file per record (Tracker.addPending): the combined
 * PDF merges every record itself, and one Document_Generation__c row per record (no file) is
 * written, linked to the combined PDF's row by Consolidated_Generation__c.
 */
public with sharing class ODConsolidatedOutput {
  public static final String FORMAT_ZIP = 'ZIP';
  /** Share of the free heap the ZIP's files may use (the archive is copied once more on save). */
  @TestVisible
  private static Decimal zipHeapRatio = 0.4;
  /**
   * Share of the free heap the combined PDF's merged HTML may use. Joining the bodies into one
   * page holds them twice, so the build peaks at about 2.05 times their size (measured in
   * docs/benchmarks.md): 0.35 leaves over a quarter of the free heap for everything else.
   */
  @TestVisible
  private static Decimal htmlHeapRatio = 0.35;
  /** Records merged per query set for the combined PDF. */
  @TestVisible
  private static Integer mergeChunk = 50;
  /** Share of the transaction's CPU time after which the ZIP stops adding files. */
  @TestVisible
  private static Decimal zipCpuRatio = 0.7;
  @TestVisible
  private static ODRenderer rendererOverride;
  /** The joined HTML of the last combined PDF (tests only). */
  @TestVisible
  private static String lastCombinedHtml;

  /** Files fetched per query for the ZIP, and the size at which a fetch stops early. */
  private static final Integer FILE_CHUNK = 25;
  private static final Integer FILE_CHUNK_BYTES = 1000000;
  @TestVisible
  private static final String RECORD_BREAK = '<div class="od-record" style="page-break-before: always; -fs-page-sequence: start">';
  @TestVisible
  private static final String FIRST_RECORD = '<div class="od-record" style="-fs-page-sequence: start">';

  /** What to build and where to save it. */
  public class Request {
    public Id templateId;
    public String templateName;
    public Boolean zip = false;
    public Boolean combinedPdf = false;
    public Id linkToId;
    public String fileName;
    public Tracker tracker;
    /** False: the run saved no file per record, so write one log row per record here. */
    public Boolean perRecordFiles = true;
  }

  /** Per-record outcomes of a run, in record order. Small enough for Database.Stateful. */
  public class Tracker {
    public List<Entry> entries = new List<Entry>();

    public void add(Id recordId, ODGenerationService.Result res) {
      Entry e = new Entry();
      e.recordId = recordId;
      if (res == null) {
        e.error = 'No result.';
      } else if (res.success != true) {
        e.error = res.message == null ? 'Failed.' : res.message.left(255);
      } else if (res.contentVersionId != null) {
        e.contentVersionId = res.contentVersionId;
      } else {
        e.queuedGenerationId = res.generationId;
      }
      entries.add(e);
    }

    /** A record that was not generated on its own: only the combined PDF merges it. */
    public void addPending(Id recordId) {
      Entry e = new Entry();
      e.recordId = recordId;
      e.pending = true;
      entries.add(e);
    }
  }

  public class Entry {
    public Id recordId;
    public Id contentVersionId;
    public Id queuedGenerationId;
    public String error;
    /** Not generated on its own (Tracker.addPending). */
    public Boolean pending = false;
    /** Set by the combined PDF: whether the record is in it (and, without per-record files, in the saved file), or why it was left out. */
    public Boolean inCombined = false;
    public String combinedReason;
  }

  /** A built file waiting to be saved, with its log row. */
  private class Output {
    String format;
    String fileName;
    Blob data;
    String renderer;
    Integer renderMs;
    Integer durationMs;
    Integer pageCount;
    Integer recordCount = 0;
    Integer total = 0;
    List<String> leftOut = new List<String>();
    String error;
    ContentVersion cv;
  }

  /**
   * Builds and saves the requested files. Returns the Document_Generation__c Ids of the
   * consolidated files (one per requested file, including failed ones).
   */
  public static List<Id> build(Request req) {
    List<Output> outs = new List<Output>();
    if (req == null || req.tracker == null) {
      return new List<Id>();
    }
    List<Entry> entries = req.tracker.entries;
    resolveQueued(entries);
    Document_Template__c tpl;
    String templateError;
    try {
      tpl = loadTemplate(req);
    } catch (Exception e) {
      templateError = e.getMessage();
    }
    String base = baseName(req, tpl);
    // The combined PDF goes first: the hosted renderer's callout must come before any DML.
    if (req.combinedPdf == true) {
      Output o = newOutput(ODMergeService.FORMAT_PDF, base, entries);
      if (templateError != null) {
        o.error = templateError;
      } else {
        buildCombinedPdf(o, tpl, entries);
      }
      outs.add(o);
    }
    if (req.zip == true) {
      Output o = newOutput(FORMAT_ZIP, base, entries);
      buildZip(o, entries);
      outs.add(o);
    }
    List<Id> ids = save(outs, req.linkToId, tpl);
    if (req.perRecordFiles == false && req.combinedPdf == true) {
      saveRecordRows(entries, outs[0], ids[0], tpl);
    }
    return ids;
  }

  // ------------------------------------------------------------------ inputs

  /** Finds the files of records that ODGenerationJob finished after their batch chunk. */
  private static void resolveQueued(List<Entry> entries) {
    Set<Id> genIds = new Set<Id>();
    for (Entry e : entries) {
      if (e.queuedGenerationId != null) {
        genIds.add(e.queuedGenerationId);
      }
    }
    if (genIds.isEmpty()) {
      return;
    }
    Map<Id, Document_Generation__c> gens = new Map<Id, Document_Generation__c>(
      [
        SELECT Id, Status__c, Error__c, Output_File_Id__c
        FROM Document_Generation__c
        WHERE Id IN :genIds
        WITH USER_MODE
      ]
    );
    Set<Id> docIds = new Set<Id>();
    for (Document_Generation__c g : gens.values()) {
      if (
        g.Status__c == ODGenerationService.STATUS_SUCCEEDED &&
        g.Output_File_Id__c != null
      ) {
        docIds.add(g.Output_File_Id__c);
      }
    }
    Map<Id, Id> latest = new Map<Id, Id>();
    if (!docIds.isEmpty()) {
      for (ContentVersion cv : [
        SELECT Id, ContentDocumentId
        FROM ContentVersion
        WHERE ContentDocumentId IN :docIds AND IsLatest = TRUE
        WITH USER_MODE
      ]) {
        latest.put(cv.ContentDocumentId, cv.Id);
      }
    }
    for (Entry e : entries) {
      if (e.queuedGenerationId == null) {
        continue;
      }
      Document_Generation__c g = gens.get(e.queuedGenerationId);
      Id cvId = g == null ||
        g.Output_File_Id__c == null
        ? null
        : latest.get(g.Output_File_Id__c);
      if (cvId != null) {
        e.contentVersionId = cvId;
      } else if (
        g != null &&
        g.Status__c == ODGenerationService.STATUS_FAILED
      ) {
        e.error = g.Error__c == null ? 'Failed.' : g.Error__c.left(255);
      } else {
        e.error = 'Still being generated in the background when the run finished.';
      }
    }
  }

  /**
   * The run's template, with the checks ODGenerationService applies before it generates: the
   * user may use it (Required_Permission__c), it is active, and it has a published version.
   * By name, a template the user may use wins over a restricted one. Without per-record files
   * these checks are the only ones the records pass.
   */
  private static Document_Template__c loadTemplate(Request req) {
    String name = req.templateName == null ? '' : req.templateName.trim();
    Document_Template__c tpl;
    for (Document_Template__c t : [
      SELECT
        Id,
        Name,
        Active__c,
        Active_Version__c,
        Preferred_Renderer__c,
        Required_Permission__c
      FROM Document_Template__c
      WHERE Id = :req.templateId OR Name = :name
      WITH USER_MODE
      ORDER BY Active__c DESC, LastModifiedDate DESC
      LIMIT 200
    ]) {
      if (req.templateId != null && t.Id != req.templateId) {
        continue;
      }
      if (
        tpl == null ||
        (!ODTemplateAccess.canUse(tpl) && ODTemplateAccess.canUse(t))
      ) {
        tpl = t;
      }
    }
    if (tpl == null) {
      throw new ODException(
        'The template was not found, or you don\'t have access to it.'
      );
    }
    ODTemplateAccess.checkCanUse(tpl);
    if (tpl.Active__c != true) {
      throw new ODException('Template "' + tpl.Name + '" is not active.');
    }
    if (tpl.Active_Version__c == null) {
      throw new ODException(
        'Template "' + tpl.Name + '" has no published version.'
      );
    }
    return tpl;
  }

  private static String baseName(Request req, Document_Template__c tpl) {
    if (String.isNotBlank(req.fileName)) {
      return req.fileName;
    }
    return (tpl == null ? 'Documents' : tpl.Name) +
      ' ' +
      Datetime.now().format('yyyy-MM-dd HH.mm');
  }

  private static Output newOutput(
    String format,
    String base,
    List<Entry> entries
  ) {
    Output o = new Output();
    o.format = format;
    String pdfName = ODMergeService.safeFileName(
      base,
      ODMergeService.FORMAT_PDF
    );
    o.fileName = format == FORMAT_ZIP
      ? pdfName.removeEnd('.pdf') + '.zip'
      : pdfName;
    o.total = entries.size();
    return o;
  }

  // ------------------------------------------------------------------ combined PDF

  @TestVisible
  private static void buildCombinedPdf(
    Output o,
    Document_Template__c tpl,
    List<Entry> entries
  ) {
    Long t0 = System.currentTimeMillis();
    try {
      ODMergeService.Source src = ODMergeService.loadVersion(
        tpl.Active_Version__c
      );
      if (src == null) {
        throw new ODException(
          'Template version not found, or you don\'t have access to it.'
        );
      }
      src.outputFormat = ODMergeService.FORMAT_PDF;
      ODRenderer renderer = chooseRenderer(tpl.Preferred_Renderer__c);
      Boolean prepareNative = renderer instanceof ODNativeRenderer;
      Long budget = (Long) ((Limits.getLimitHeapSize() - Limits.getHeapSize()) *
      htmlHeapRatio);
      Integer cpuBudget = (Integer) (Limits.getLimitCpuTime() * 0.5);
      List<String> bodies = new List<String>();
      List<String> warnings = new List<String>();
      // Files images (native renderer): looked up once per chunk by link, inlined once at the end.
      Map<String, ContentVersion> images = new Map<String, ContentVersion>();
      Set<Id> usedImages = new Set<Id>();
      String head;
      Long size = 0;
      String stopReason;
      Integer i = 0;
      while (i < entries.size()) {
        // The next chunk of records that have a file (the ones that succeeded).
        List<Entry> chunk = new List<Entry>();
        Set<Id> ids = new Set<Id>();
        while (i < entries.size() && ids.size() < mergeChunk) {
          Entry e = entries[i++];
          chunk.add(e);
          if (e.pending == true && e.error == null) {
            e.error = wrongObject(e.recordId, tpl.Name, src.rootObject);
          }
          if (isCandidate(e)) {
            ids.add(e.recordId);
          }
        }
        Map<Id, ODMergeService.MergeResult> merged = stopReason != null ||
          ids.isEmpty()
          ? new Map<Id, ODMergeService.MergeResult>()
          : ODMergeService.mergeMany(src, new List<Id>(ids));
        // First pass, no queries: each record's body, or why it is left out.
        List<String> prepared = new List<String>();
        List<String> reasons = new List<String>();
        List<List<String>> links = new List<List<String>>();
        Set<String> newLinks = new Set<String>();
        for (Entry e : chunk) {
          String body;
          String reason;
          List<String> bodyLinks = new List<String>();
          if (!isCandidate(e)) {
            reason = e.error;
          } else {
            if (stopReason == null && Limits.getCpuTime() > cpuBudget) {
              stopReason = 'The combined PDF reached the time limit of one transaction.';
            }
            ODMergeService.MergeResult m = merged.get(e.recordId);
            if (stopReason != null) {
              reason = stopReason;
            } else if (m == null) {
              reason = 'Record not found, or you don\'t have access to it.';
            } else {
              Integer bodyAt = m.html.indexOf('</head><body>');
              if (head == null) {
                head = bodyAt < 0
                  ? '<!doctype html><html><head><meta charset="utf-8">'
                  : m.html.left(bodyAt);
              }
              body = innerBody(
                prepareNative
                  ? ODNativeRenderer.prepareHtml(m.html, warnings, false)
                  : m.html
              );
              if (prepareNative) {
                bodyLinks = ODNativeRenderer.fileLinks(body);
                for (String link : bodyLinks) {
                  if (!images.containsKey(link)) {
                    newLinks.add(link);
                  }
                }
              }
            }
          }
          prepared.add(body);
          reasons.add(reason);
          links.add(bodyLinks);
        }
        merged = null;
        if (!newLinks.isEmpty()) {
          images.putAll(lookUpImages(newLinks, warnings));
        }
        // Second pass: keep the bodies that fit the heap budget, counting inlined images.
        for (Integer c = 0; c < chunk.size(); c++) {
          String body = prepared[c];
          prepared[c] = null;
          if (body != null && stopReason != null) {
            body = null;
            reasons[c] = stopReason;
          }
          if (body == null) {
            chunk[c].combinedReason = reasons[c];
            o.leftOut.add(describe(chunk[c].recordId, reasons[c]));
            continue;
          }
          Long cost = body.length();
          Set<Id> firstUse = new Set<Id>();
          for (String link : links[c]) {
            ContentVersion img = images.get(link);
            if (img != null) {
              Integer uriLength = dataUriLength(img);
              cost += uriLength - link.length();
              if (!usedImages.contains(img.Id) && firstUse.add(img.Id)) {
                cost += uriLength;
              }
            }
          }
          if (size + cost > budget) {
            stopReason = 'The combined PDF reached its size limit (heap).';
            chunk[c].combinedReason = stopReason;
            o.leftOut.add(describe(chunk[c].recordId, stopReason));
            continue;
          }
          size += cost;
          usedImages.addAll(firstUse);
          bodies.add(body);
          chunk[c].inCombined = true;
        }
      }
      o.recordCount = bodies.size();
      if (bodies.isEmpty()) {
        o.error = 'No record could be added to the combined PDF.';
        return;
      }
      if (!usedImages.isEmpty()) {
        inlineImages(bodies, images, usedImages);
      }
      List<String> parts = new List<String>{
        head,
        '</head><body>',
        FIRST_RECORD
      };
      for (Integer b = 0; b < bodies.size(); b++) {
        if (b > 0) {
          parts.add('</div>' + RECORD_BREAK);
        }
        parts.add(bodies[b]);
        bodies[b] = null;
      }
      parts.add('</div></body></html>');
      ODMergeService.MergeResult combined = new ODMergeService.MergeResult();
      combined.html = String.join(parts, '');
      parts = null;
      combined.fileName = o.fileName;
      combined.outputFormat = ODMergeService.FORMAT_PDF;
      combined.pageSize = src.pageSize;
      combined.orientation = src.orientation;
      combined.marginMm = src.marginMm;
      combined.warnings = warnings;
      if (Test.isRunningTest()) {
        lastCombinedHtml = combined.html;
      }
      Long r0 = System.currentTimeMillis();
      o.data = render(renderer, combined, prepareNative);
      o.renderMs = (Integer) (System.currentTimeMillis() - r0);
      o.renderer = renderer.name();
      if (renderer instanceof ODHostedRenderer) {
        o.pageCount = ((ODHostedRenderer) renderer).lastPageCount;
      }
    } catch (Exception e) {
      o.error = 'The combined PDF could not be built: ' + e.getMessage();
      o.data = null;
    } finally {
      o.durationMs = (Integer) (System.currentTimeMillis() - t0);
    }
  }

  /** True when the record can go in the combined PDF: it succeeded, or it was not generated. */
  private static Boolean isCandidate(Entry e) {
    return e.error == null && (e.contentVersionId != null || e.pending == true);
  }

  /** Why a record can't be merged with template `templateName` of `rootObject`, or null when it can. */
  private static String wrongObject(
    Id recordId,
    String templateName,
    String rootObject
  ) {
    if (recordId == null) {
      return 'No record Id.';
    }
    String recordType = String.valueOf(recordId.getSObjectType());
    if (String.isBlank(rootObject) || recordType.equalsIgnoreCase(rootObject)) {
      return null;
    }
    // Same wording as ODGenerationService.
    return 'Template "' +
      templateName +
      '" is for ' +
      rootObject +
      ' records, not ' +
      recordType +
      '.';
  }

  /**
   * The Files images behind `links` that the native engine can draw, keyed by link (one query).
   * Links to anything else map to null, so they are not looked up again.
   */
  private static Map<String, ContentVersion> lookUpImages(
    Set<String> links,
    List<String> warnings
  ) {
    Set<Id> versionIds = new Set<Id>();
    Set<Id> documentIds = new Set<Id>();
    for (String link : links) {
      Id fileId = toId(link);
      if (fileId == null) {
        continue;
      }
      if (link.contains('/version/')) {
        versionIds.add(fileId);
      } else {
        documentIds.add(fileId);
      }
    }
    Map<Id, ContentVersion> byVersion = new Map<Id, ContentVersion>();
    Map<Id, ContentVersion> byDocument = new Map<Id, ContentVersion>();
    for (ContentVersion cv : [
      SELECT Id, ContentDocumentId, FileExtension, ContentSize, IsLatest
      FROM ContentVersion
      WHERE
        Id IN :versionIds
        OR (ContentDocumentId IN :documentIds
        AND IsLatest = TRUE)
      WITH USER_MODE
    ]) {
      byVersion.put(cv.Id, cv);
      if (cv.IsLatest) {
        byDocument.put(cv.ContentDocumentId, cv);
      }
    }
    Map<String, ContentVersion> out = new Map<String, ContentVersion>();
    Boolean warned = false;
    for (String link : links) {
      Id fileId = toId(link);
      ContentVersion cv = fileId == null
        ? null
        : link.contains('/version/')
            ? byVersion.get(fileId)
            : byDocument.get(fileId);
      if (
        cv != null &&
        (ODNativeRenderer.imageMimeType(cv.FileExtension) == null ||
        cv.ContentSize == null ||
        cv.ContentSize > ODNativeRenderer.MAX_INLINE_IMAGE_BYTES)
      ) {
        cv = null;
        if (!warned) {
          warned = true;
          warnings.add(
            'An image from Files could not be included in the PDF (unsupported type or too large).'
          );
        }
      }
      out.put(link, cv);
    }
    return out;
  }

  /** The file Id at the end of a Files link, or null when it is not a valid Id. */
  private static Id toId(String link) {
    String value = link.substringAfterLast('/');
    if (value.length() != 15 && value.length() != 18) {
      return null;
    }
    try {
      return Id.valueOf(value);
    } catch (Exception e) {
      return null;
    }
  }

  /** Length of the data URI an image becomes: "data:<mime>;base64," plus the base64 text. */
  private static Integer dataUriLength(ContentVersion cv) {
    return 13 +
      ODNativeRenderer.imageMimeType(cv.FileExtension).length() +
      4 * ((cv.ContentSize + 2) / 3);
  }

  /** Loads each used image once (one query) and puts its data URI in place of its links. */
  private static void inlineImages(
    List<String> bodies,
    Map<String, ContentVersion> images,
    Set<Id> usedImages
  ) {
    Map<Id, String> uriById = new Map<Id, String>();
    for (ContentVersion cv : [
      SELECT Id, FileExtension, VersionData
      FROM ContentVersion
      WHERE Id IN :usedImages
      WITH USER_MODE
    ]) {
      if (cv.VersionData != null) {
        uriById.put(
          cv.Id,
          'data:' +
            ODNativeRenderer.imageMimeType(cv.FileExtension) +
            ';base64,' +
            EncodingUtil.base64Encode(cv.VersionData)
        );
      }
    }
    Map<String, String> uris = new Map<String, String>();
    for (String link : images.keySet()) {
      ContentVersion img = images.get(link);
      String uri = img == null ? null : uriById.get(img.Id);
      if (uri != null) {
        uris.put(link, uri);
      }
    }
    for (Integer b = 0; b < bodies.size(); b++) {
      bodies[b] = ODNativeRenderer.replaceFileLinks(bodies[b], uris);
    }
  }

  /** Same rule as ODGenerationService: native when the template prefers it, else hosted when set up. */
  private static ODRenderer chooseRenderer(String preferred) {
    if (rendererOverride != null) {
      return rendererOverride;
    }
    if (
      !ODGenerationService.RENDERER_NATIVE.equalsIgnoreCase(preferred) &&
      ODSettings.hostedRendererConfigured()
    ) {
      return new ODHostedRenderer();
    }
    return new ODNativeRenderer();
  }

  private static Blob render(
    ODRenderer renderer,
    ODMergeService.MergeResult combined,
    Boolean prepared
  ) {
    if (!prepared) {
      return renderer.render(combined);
    }
    // Each record was prepared on its own (running headers, QR codes) and the Files images were
    // inlined once for the whole document, so render the joined HTML without scanning it again.
    try {
      return Blob.toPdf(combined.html);
    } catch (Exception e) {
      throw new ODException(
        'The native renderer could not create the PDF: ' + e.getMessage()
      );
    }
  }

  /** The content between <body…> and </body>. */
  @TestVisible
  private static String innerBody(String html) {
    String lower = html.toLowerCase();
    Integer open = lower.indexOf('<body');
    Integer start = open < 0 ? 0 : html.indexOf('>', open) + 1;
    Integer stop = lower.lastIndexOf('</body>');
    if (stop < start) {
      stop = html.length();
    }
    return html.substring(start, stop);
  }

  // ------------------------------------------------------------------ ZIP

  @TestVisible
  private static void buildZip(Output o, List<Entry> entries) {
    Long t0 = System.currentTimeMillis();
    try {
      Set<Id> cvIds = new Set<Id>();
      for (Entry e : entries) {
        if (e.error == null && e.contentVersionId != null) {
          cvIds.add(e.contentVersionId);
        }
      }
      Map<Id, ContentVersion> files = new Map<Id, ContentVersion>();
      if (!cvIds.isEmpty()) {
        files = new Map<Id, ContentVersion>(
          [
            SELECT Id, Title, PathOnClient, FileExtension, ContentSize
            FROM ContentVersion
            WHERE Id IN :cvIds
            WITH USER_MODE
          ]
        );
      }
      Long budget = (Long) ((Limits.getLimitHeapSize() - Limits.getHeapSize()) *
      zipHeapRatio);
      Integer cpuBudget = (Integer) (Limits.getLimitCpuTime() * zipCpuRatio);
      Long size = 0;
      Boolean full = false;
      // Why each record is not in the ZIP, keyed by its position in `entries`.
      Map<Integer, String> skipped = new Map<Integer, String>();
      List<ContentVersion> unique = new List<ContentVersion>();
      Set<String> names = new Set<String>();
      Map<Id, String> entryNames = new Map<Id, String>();
      for (Integer n = 0; n < entries.size(); n++) {
        Entry e = entries[n];
        ContentVersion cv = e.error == null &&
          e.contentVersionId != null
          ? files.get(e.contentVersionId)
          : null;
        if (cv == null) {
          skipped.put(
            n,
            e.error != null
              ? e.error
              : 'The file was not found, or you don\'t have access to it.'
          );
          continue;
        }
        if (entryNames.containsKey(cv.Id)) {
          continue;
        }
        Integer bytes = cv.ContentSize == null ? 0 : cv.ContentSize;
        if (full || size + bytes > budget) {
          full = true;
          skipped.put(n, 'The ZIP reached its size limit (heap).');
          continue;
        }
        size += bytes;
        entryNames.put(cv.Id, uniqueName(entryName(cv), names));
        unique.add(cv);
      }
      Compression.ZipWriter writer = new Compression.ZipWriter();
      Set<Id> written = new Set<Id>();
      Map<Id, String> notWritten = new Map<Id, String>();
      // Load the bytes a few files at a time (by count and size), so mainly the archive stays on
      // the heap. Fetching file bytes costs about 60 ms of wall time per file, not CPU.
      Integer i = 0;
      while (i < unique.size()) {
        if (Limits.getCpuTime() > cpuBudget) {
          for (; i < unique.size(); i++) {
            notWritten.put(
              unique[i].Id,
              'The ZIP reached the time limit of one transaction.'
            );
          }
          break;
        }
        List<Id> chunk = new List<Id>();
        Long chunkBytes = 0;
        while (
          i < unique.size() &&
          chunk.size() < FILE_CHUNK &&
          (chunk.isEmpty() || chunkBytes < FILE_CHUNK_BYTES)
        ) {
          ContentVersion cv = unique[i++];
          chunk.add(cv.Id);
          chunkBytes += cv.ContentSize == null ? 0 : cv.ContentSize;
        }
        Map<Id, ContentVersion> data = new Map<Id, ContentVersion>(
          [
            SELECT Id, VersionData
            FROM ContentVersion
            WHERE Id IN :chunk
            WITH USER_MODE
          ]
        );
        for (Id cvId : chunk) {
          ContentVersion d = data.get(cvId);
          if (d != null && d.VersionData != null) {
            writer.addEntry(entryNames.get(cvId), d.VersionData);
            written.add(cvId);
          } else {
            notWritten.put(
              cvId,
              'The file\'s content could not be read, or you don\'t have access to it.'
            );
          }
        }
        data = null;
      }
      // Count and report per record, in record order.
      for (Integer n = 0; n < entries.size(); n++) {
        Entry e = entries[n];
        String reason = skipped.get(n);
        if (reason == null && e.contentVersionId != null) {
          reason = notWritten.get(e.contentVersionId);
        }
        if (reason == null && written.contains(e.contentVersionId)) {
          o.recordCount++;
        } else {
          skipped.put(n, reason == null ? 'Failed.' : reason);
          o.leftOut.add(describe(e.recordId, skipped.get(n)));
        }
      }
      if (written.isEmpty()) {
        o.error = 'No file could be added to the ZIP.';
        return;
      }
      if (!skipped.isEmpty()) {
        writer.addEntry(
          uniqueName('failures.csv', names),
          Blob.valueOf(failuresCsv(entries, skipped))
        );
      }
      o.data = writer.getArchive();
    } catch (Exception e) {
      o.error = 'The ZIP could not be built: ' + e.getMessage();
      o.data = null;
    } finally {
      o.durationMs = (Integer) (System.currentTimeMillis() - t0);
      o.renderMs = o.durationMs;
    }
  }

  private static String entryName(ContentVersion cv) {
    // Only the last part of the client path (substringAfterLast is blank without a separator).
    String path = cv.PathOnClient == null
      ? ''
      : cv.PathOnClient.replace('\\', '/');
    String name = path.contains('/') ? path.substringAfterLast('/') : path;
    if (String.isNotBlank(name)) {
      return name;
    }
    String ext = String.isBlank(cv.FileExtension) ? 'pdf' : cv.FileExtension;
    return (String.isBlank(cv.Title) ? 'Document' : cv.Title) + '.' + ext;
  }

  /** "Name.pdf", then "Name (2).pdf", "Name (3).pdf"… ignoring case. */
  @TestVisible
  private static String uniqueName(String name, Set<String> used) {
    String stem = name.contains('.') ? name.substringBeforeLast('.') : name;
    String ext = name.contains('.') ? '.' + name.substringAfterLast('.') : '';
    String candidate = name;
    Integer n = 2;
    while (used.contains(candidate.toLowerCase())) {
      candidate = stem + ' (' + n++ + ')' + ext;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  }

  private static String failuresCsv(
    List<Entry> entries,
    Map<Integer, String> reasons
  ) {
    List<String> lines = new List<String>{ 'Record Id,Reason' };
    for (Integer n = 0; n < entries.size(); n++) {
      String reason = reasons.get(n);
      if (reason == null) {
        continue;
      }
      Id recordId = entries[n].recordId;
      lines.add(
        (recordId == null ? '' : String.valueOf(recordId)) +
          ',"' +
          reason.replace('"', '""') +
          '"'
      );
    }
    return String.join(lines, '\r\n') + '\r\n';
  }

  // ------------------------------------------------------------------ save

  private static String describe(Id recordId, String reason) {
    return (recordId == null ? '(no record Id)' : String.valueOf(recordId)) +
      ': ' +
      (reason == null ? 'Failed.' : reason);
  }

  private static List<Id> save(
    List<Output> outs,
    Id linkToId,
    Document_Template__c tpl
  ) {
    List<Id> generationIds = new List<Id>();
    List<Output> withFile = new List<Output>();
    List<ContentVersion> cvs = new List<ContentVersion>();
    for (Output o : outs) {
      if (o.error == null && o.data != null) {
        o.cv = new ContentVersion(
          Title = ODGenerationService.fileTitle(o.fileName).removeEnd('.zip'),
          PathOnClient = o.fileName,
          VersionData = o.data,
          FirstPublishLocationId = linkToId
        );
        o.data = null;
        withFile.add(o);
        cvs.add(o.cv);
      }
    }
    if (!cvs.isEmpty()) {
      List<Database.SaveResult> srs = Database.insert(
        cvs,
        false,
        AccessLevel.USER_MODE
      );
      Set<Id> cvIds = new Set<Id>();
      for (Integer i = 0; i < srs.size(); i++) {
        withFile[i].cv.VersionData = null;
        if (srs[i].isSuccess()) {
          cvIds.add(srs[i].getId());
        } else {
          withFile[i].error =
            'The file could not be saved: ' +
            srs[i].getErrors()[0].getMessage();
          withFile[i].cv = null;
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
      for (Output o : withFile) {
        if (o.cv != null) {
          o.cv = saved.get(o.cv.Id);
        }
      }
    }
    List<Document_Generation__c> rows = new List<Document_Generation__c>();
    for (Output o : outs) {
      Document_Generation__c g = new Document_Generation__c(
        Template_Version__c = tpl == null ? null : tpl.Active_Version__c,
        Record_Id__c = String.valueOf(
          linkToId == null ? UserInfo.getUserId() : linkToId
        ),
        Renderer__c = o.renderer,
        Render_ms__c = o.renderMs,
        Duration_ms__c = o.durationMs,
        Page_Count__c = o.pageCount,
        Output_Format__c = o.format,
        Record_Count__c = o.recordCount
      );
      String report = report(o);
      if (o.error != null) {
        g.Status__c = ODGenerationService.STATUS_FAILED;
        g.Error__c = (o.error + (report == null ? '' : ' ' + report))
          .left(32000);
      } else {
        g.Status__c = ODGenerationService.STATUS_SUCCEEDED;
        g.Output_File_Id__c = o.cv == null ? null : o.cv.ContentDocumentId;
        g.Error__c = report == null ? null : report.left(32000);
      }
      rows.add(g);
    }
    if (!rows.isEmpty()) {
      Database.insert(rows, AccessLevel.USER_MODE);
    }
    for (Document_Generation__c g : rows) {
      generationIds.add(g.Id);
    }
    return generationIds;
  }

  /**
   * One Document_Generation__c row per record of a run without per-record files: Succeeded when
   * the record is in the saved combined PDF, else Failed with the reason. No file of their own;
   * Consolidated_Generation__c links them to the combined PDF's row.
   */
  private static void saveRecordRows(
    List<Entry> entries,
    Output o,
    Id consolidatedId,
    Document_Template__c tpl
  ) {
    Boolean saved = o.error == null && o.cv != null;
    List<Document_Generation__c> rows = new List<Document_Generation__c>();
    for (Entry e : entries) {
      // In the combined PDF only when its file was saved.
      e.inCombined = saved && e.inCombined == true;
      Document_Generation__c g = new Document_Generation__c(
        Template_Version__c = tpl == null ? null : tpl.Active_Version__c,
        Record_Id__c = e.recordId == null ? null : String.valueOf(e.recordId),
        Renderer__c = o.renderer,
        Output_Format__c = ODMergeService.FORMAT_PDF,
        Consolidated_Generation__c = consolidatedId
      );
      if (e.inCombined) {
        g.Status__c = ODGenerationService.STATUS_SUCCEEDED;
      } else {
        String reason = e.combinedReason != null
          ? e.combinedReason
          : (e.error != null ? e.error : o.error);
        g.Status__c = ODGenerationService.STATUS_FAILED;
        g.Error__c = (reason == null ? 'Failed.' : reason).left(32000);
      }
      rows.add(g);
    }
    if (!rows.isEmpty()) {
      Database.insert(rows, AccessLevel.USER_MODE);
    }
  }

  private static String report(Output o) {
    if (o.leftOut.isEmpty()) {
      return null;
    }
    return 'Left out ' +
      o.leftOut.size() +
      ' of ' +
      o.total +
      ' records: ' +
      String.join(o.leftOut, '; ');
  }
}
