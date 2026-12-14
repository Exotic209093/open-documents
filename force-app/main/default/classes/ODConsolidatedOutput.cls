/**
 * Consolidated output for a bulk run (ODBatchGenerate.finish): a ZIP of every file the run
 * generated (Compression.ZipWriter) and/or one combined PDF of all records.
 *
 * Both are built within the finish transaction's heap and CPU. Records that don't fit, or that
 * failed, are left out of a file and listed on its Document_Generation__c row (and in
 * failures.csv inside the ZIP); they never cost the file itself. Each file is saved as a
 * Salesforce File linked to the record the caller named, or to the running user.
 */
public with sharing class ODConsolidatedOutput {
  public static final String FORMAT_ZIP = 'ZIP';
  /** Share of the free heap the ZIP's files may use (the archive is copied once more on save). */
  @TestVisible
  private static Decimal zipHeapRatio = 0.4;
  /** Share of the free heap the combined PDF's merged HTML may use. */
  @TestVisible
  private static Decimal htmlHeapRatio = 0.2;
  /** Records merged per query set for the combined PDF. */
  @TestVisible
  private static Integer mergeChunk = 50;
  @TestVisible
  private static ODRenderer rendererOverride;

  /** Files fetched per query for the ZIP, and the size at which a fetch stops early. */
  private static final Integer FILE_CHUNK = 25;
  private static final Integer FILE_CHUNK_BYTES = 1000000;
  private static final String RECORD_BREAK = '<div class="od-record" style="page-break-before: always; -fs-page-sequence: start">';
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
  }

  public class Entry {
    public Id recordId;
    public Id contentVersionId;
    public Id queuedGenerationId;
    public String error;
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
    return save(outs, req.linkToId, tpl);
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

  private static Document_Template__c loadTemplate(Request req) {
    String name = req.templateName == null ? '' : req.templateName.trim();
    List<Document_Template__c> ts = [
      SELECT Id, Name, Active_Version__c, Preferred_Renderer__c
      FROM Document_Template__c
      WHERE Id = :req.templateId OR Name = :name
      WITH USER_MODE
      ORDER BY Active__c DESC, LastModifiedDate DESC
      LIMIT 1
    ];
    if (ts.isEmpty()) {
      throw new ODException(
        'The template was not found, or you don\'t have access to it.'
      );
    }
    if (ts[0].Active_Version__c == null) {
      throw new ODException(
        'Template "' + ts[0].Name + '" has no published version.'
      );
    }
    return ts[0];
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
          if (e.error == null && e.contentVersionId != null) {
            ids.add(e.recordId);
          }
        }
        Map<Id, ODMergeService.MergeResult> merged = stopReason != null ||
          ids.isEmpty()
          ? new Map<Id, ODMergeService.MergeResult>()
          : ODMergeService.mergeMany(src, new List<Id>(ids));
        for (Entry e : chunk) {
          if (e.error != null || e.contentVersionId == null) {
            o.leftOut.add(describe(e.recordId, e.error));
            continue;
          }
          if (stopReason == null && Limits.getCpuTime() > cpuBudget) {
            stopReason = 'The combined PDF reached the time limit of one transaction.';
          }
          ODMergeService.MergeResult m = merged.get(e.recordId);
          if (stopReason != null || m == null) {
            o.leftOut.add(
              describe(
                e.recordId,
                stopReason != null
                  ? stopReason
                  : 'Record not found, or you don\'t have access to it.'
              )
            );
            continue;
          }
          Integer bodyAt = m.html.indexOf('</head><body>');
          if (head == null) {
            head = bodyAt < 0
              ? '<!doctype html><html><head><meta charset="utf-8">'
              : m.html.left(bodyAt);
          }
          String html = prepareNative
            ? ODNativeRenderer.prepareHtml(m.html, warnings)
            : m.html;
          String body = innerBody(html);
          if (size + body.length() > budget) {
            stopReason = 'The combined PDF reached its size limit (heap).';
            o.leftOut.add(describe(e.recordId, stopReason));
            continue;
          }
          size += body.length();
          bodies.add(body);
        }
      }
      o.recordCount = bodies.size();
      if (bodies.isEmpty()) {
        o.error = 'No record could be added to the combined PDF.';
        return;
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
    // Each record was prepared on its own (running headers, images), so render the joined HTML
    // directly instead of scanning the whole document again.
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
      Long size = 0;
      Boolean full = false;
      List<ContentVersion> included = new List<ContentVersion>();
      Set<Id> includedIds = new Set<Id>();
      for (Entry e : entries) {
        ContentVersion cv = e.error == null &&
          e.contentVersionId != null
          ? files.get(e.contentVersionId)
          : null;
        if (cv == null) {
          o.leftOut.add(
            describe(
              e.recordId,
              e.error != null
                ? e.error
                : 'The file was not found, or you don\'t have access to it.'
            )
          );
          continue;
        }
        Integer bytes = cv.ContentSize == null ? 0 : cv.ContentSize;
        if (full || size + bytes > budget) {
          full = true;
          o.leftOut.add(
            describe(e.recordId, 'The ZIP reached its size limit (heap).')
          );
          continue;
        }
        size += bytes;
        included.add(cv);
        includedIds.add(cv.Id);
      }
      o.recordCount = included.size();
      if (included.isEmpty()) {
        o.error = 'No file could be added to the ZIP.';
        return;
      }
      Compression.ZipWriter writer = new Compression.ZipWriter();
      Set<String> names = new Set<String>();
      Map<Id, String> entryNames = new Map<Id, String>();
      List<ContentVersion> unique = new List<ContentVersion>();
      for (ContentVersion cv : included) {
        if (!entryNames.containsKey(cv.Id)) {
          entryNames.put(cv.Id, uniqueName(entryName(cv), names));
          unique.add(cv);
        }
      }
      // Load the bytes a few files at a time (by count and size), so mainly the archive stays on
      // the heap. Fetching file bytes costs about 60 ms of wall time per file, not CPU.
      Integer i = 0;
      while (i < unique.size()) {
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
          }
        }
        data = null;
      }
      if (!o.leftOut.isEmpty()) {
        writer.addEntry(
          uniqueName('failures.csv', names),
          Blob.valueOf(failuresCsv(entries, includedIds))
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

  private static String failuresCsv(List<Entry> entries, Set<Id> included) {
    List<String> lines = new List<String>{ 'Record Id,Reason' };
    for (Entry e : entries) {
      if (e.contentVersionId != null && included.contains(e.contentVersionId)) {
        continue;
      }
      String reason = e.error != null
        ? e.error
        : 'Not in the ZIP (size limit, or the file was not found).';
      lines.add(
        (e.recordId == null ? '' : String.valueOf(e.recordId)) +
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
