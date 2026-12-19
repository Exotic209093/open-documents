// Per-stage benchmark: CPU and wall milliseconds for each step of a native generation, using only
// the package's public classes.
//
//   sf apex run --file scripts/bench/bench-stages.apex --target-org <alias>
//   node scripts/bench/run-stages.mjs --org <alias> --op merge,bulk,preview --runs 5   (medians, JSON)
//
// One operation and one size per transaction (run-stages.mjs replaces the OP and SIZE lines):
//   merge   - the "Opportunity Quote" sample on "[OD Demo] Quote <SIZE> lines": load version,
//             compile, plan, query, merge, contentHash, prepareHtml, Blob.toPdf, File insert,
//             log insert.
//   bulk    - the "Contact Letter" sample on the first SIZE benchmark Contacts
//             (bench-batch-seed.apex): load, compile, plan, query and merge for all of them in one
//             query set; contentHash, prepareHtml and Blob.toPdf for up to RENDER_CAP; File and log inserts for
//             up to SAVE_CAP (one ODBatchGenerate chunk). `count` on each stage says how many.
//   preview - the steps of ODTemplateController.previewDraft for the quote's draft (compile with no
//             cache key, plan from describes, query, merge), then previewDraft itself in the same
//             transaction (warm: describes and globals already loaded).
//   reuse   - the Studio's second preview of the same draft: previewDraft, cold, with the query plan
//             the first preview returned (PREVIEW_PLAN), so it skips planning. run-stages.mjs gets
//             the plan from an OP = 'plan' run (prints what previewDraft returns) and replaces the
//             PREVIEW_PLAN line.
//
// The steps call the same public methods ODMergeService.mergeShared calls, in the same order; the
// document head mirrors ODMergeService.documentHead. A published version brings its stored query
// plan, so "plan" is near 0 for merge and bulk (planStored = true).
//
// Output: one "OD_STAGES {json}" debug line with op, size, stages [{stage, cpuMs, wallMs, count}],
// totalCpuMs, totalWallMs, queries, dmlRows, heapBytes, htmlBytes, pdfBytes, planStored. Leave
// debug logging off for timings.
//
// The Files a run saves carry the description "OD bench-stages". A File can't be deleted in the
// transaction that created it, so OP = 'cleanup' deletes them and their log rows afterwards
// (run-stages.mjs does this at the end).

final String OP = 'merge';
final Integer SIZE = 1;
final String PREVIEW_PLAN = null;
final Integer RENDER_CAP = 200;
final Integer SAVE_CAP = 20;
final String FILE_TAG = 'OD bench-stages';

if (OP == 'cleanup') {
  Set<String> docIds = new Set<String>();
  for (ContentVersion cv : [
    SELECT ContentDocumentId
    FROM ContentVersion
    WHERE Description = :FILE_TAG AND IsLatest = TRUE
    WITH USER_MODE
    LIMIT 5000
  ]) {
    docIds.add(cv.ContentDocumentId);
  }
  List<Document_Generation__c> logs = [
    SELECT Id
    FROM Document_Generation__c
    WHERE Output_File_Id__c IN :docIds
    WITH USER_MODE
  ];
  List<ContentDocument> docs = new List<ContentDocument>();
  for (String docId : docIds) {
    docs.add(new ContentDocument(Id = docId));
  }
  Database.delete(logs, AccessLevel.USER_MODE);
  Database.delete(docs, AccessLevel.USER_MODE);
  System.debug(LoggingLevel.ERROR, 'OD_STAGES ' + JSON.serialize(new Map<String, Object>{ 'op' => OP, 'deletedFiles' => docs.size(), 'deletedLogs' => logs.size() }));
  return;
}

String templateName = OP == 'bulk' ? 'Contact Letter' : 'Opportunity Quote';
List<Id> recordIds = new List<Id>();
if (OP == 'bulk') {
  for (Contact c : [
    SELECT Id
    FROM Contact
    WHERE Account.Name = '[OD Demo] Batch Benchmark'
    WITH USER_MODE
    ORDER BY LastName
    LIMIT :SIZE
  ]) {
    recordIds.add(c.Id);
  }
} else {
  String quote = SIZE == 1 ? '[OD Demo] Quote 1 line' : '[OD Demo] Quote ' + SIZE + ' lines';
  for (Opportunity o : [SELECT Id FROM Opportunity WHERE Name = :quote WITH USER_MODE LIMIT 1]) {
    recordIds.add(o.Id);
  }
}
List<Document_Template__c> templates = [
  SELECT Active_Version__c
  FROM Document_Template__c
  WHERE Name = :templateName AND Active_Version__c != NULL
  WITH USER_MODE
  LIMIT 1
];
if (recordIds.size() < (OP == 'bulk' ? SIZE : 1) || templates.isEmpty()) {
  throw new IllegalArgumentException(
    'Missing data: seed the demo data, the sample templates and (bulk) the benchmark Contacts.'
  );
}
Id versionId = templates[0].Active_Version__c;
// The draft the Studio would send (not a server stage).
Document_Template_Version__c draft = OP == 'preview' || OP == 'plan' || OP == 'reuse'
  ? [SELECT Body_Html__c, Css__c FROM Document_Template_Version__c WHERE Id = :versionId WITH USER_MODE]
  : null;

// Times consecutive stages: lap() ends the current stage and starts the next.
class StageTimer {
  Integer cpuStart = Limits.getCpuTime();
  Long wallStart = System.currentTimeMillis();
  Integer cpu0 = cpuStart;
  Long wall0 = wallStart;
  List<Map<String, Object>> stages = new List<Map<String, Object>>();
  void lap(String stage, Integer count) {
    Integer cpu = Limits.getCpuTime();
    Long wall = System.currentTimeMillis();
    stages.add(new Map<String, Object>{ 'stage' => stage, 'cpuMs' => cpu - cpu0, 'wallMs' => wall - wall0, 'count' => count });
    cpu0 = cpu;
    wall0 = wall;
  }
}
Map<String, Object> out = new Map<String, Object>{ 'op' => OP, 'size' => SIZE };
if (OP == 'plan') {
  out.put('plan', ODTemplateController.previewDraft(draft.Body_Html__c, draft.Css__c, 'Opportunity', recordIds[0], null).plan);
  System.debug(LoggingLevel.ERROR, 'OD_STAGES ' + JSON.serialize(out));
  return;
}
StageTimer timer = new StageTimer();
if (OP == 'reuse') {
  if (PREVIEW_PLAN == null) {
    throw new IllegalArgumentException('Set PREVIEW_PLAN to the plan an OP = \'plan\' run printed.');
  }
  ODMergeService.MergeResult r = ODTemplateController.previewDraft(draft.Body_Html__c, draft.Css__c, 'Opportunity', recordIds[0], PREVIEW_PLAN);
  timer.lap('previewDraft', 1);
  out.put('planReused', r.plan == PREVIEW_PLAN);
  out.put('previewHtmlBytes', r.html.length());
  out.put('heapBytes', Limits.getHeapSize());
  out.put('totalCpuMs', timer.cpu0 - timer.cpuStart);
  out.put('totalWallMs', timer.wall0 - timer.wallStart);
  out.put('queries', Limits.getQueries());
  out.put('stages', timer.stages);
  System.debug(LoggingLevel.ERROR, 'OD_STAGES ' + JSON.serialize(out));
  return;
}

// ---- load version ----
ODMergeService.Source src;
if (OP == 'preview') {
  src = new ODMergeService.Source();
  src.bodyHtml = draft.Body_Html__c;
  src.css = draft.Css__c;
  src.rootObject = 'Opportunity';
} else {
  src = ODMergeService.loadVersion(versionId);
  timer.lap('loadVersion', 1);
}

// ---- compile (body and file name pattern; first compile in the transaction) ----
ODTemplateCompiler.Template body = ODTemplateCompiler.compileCached(src.cacheKey, src.bodyHtml);
String fileNamePattern = String.isBlank(src.fileNamePattern) ? ODMergeService.DEFAULT_FILE_NAME_PATTERN : src.fileNamePattern;
ODTemplateCompiler.Template fileTpl = ODTemplateCompiler.compile(fileNamePattern);
Map<String, Set<String>> paths = body.collectFieldPaths();
Map<String, Set<String>> filePaths = fileTpl.collectFieldPaths();
for (String ctx : filePaths.keySet()) {
  if (paths.containsKey(ctx)) {
    paths.get(ctx).addAll(filePaths.get(ctx));
  } else {
    paths.put(ctx, filePaths.get(ctx));
  }
}
Set<String> used = new Set<String>(body.globals);
used.addAll(fileTpl.globals);
timer.lap('compile', 1);

// ---- plan (stored at publish for a version; from describes for a draft) ----
Boolean planStored = src.plan != null;
ODQueryPlanner.Plan plan = planStored ? src.plan : ODQueryPlanner.plan(src.rootObject, paths);
out.put('planStored', planStored);
timer.lap('plan', 1);

// ---- query (user mode, one query set for every record) ----
Integer queries0 = Limits.getQueries();
ODDataResolver.Result data = ODDataResolver.resolve(plan, new Set<Id>(recordIds));
out.put('recordQueries', Limits.getQueries() - queries0);
timer.lap('query', data.records.size());

// ---- merge ($ globals, body and file name per record) ----
Map<String, Object> globals = ODMergeEngine.defaultGlobals(used, null);
ODMergeEngine.Options htmlOpts = new ODMergeEngine.Options();
ODMergeEngine.Options plainOpts = new ODMergeEngine.Options();
plainOpts.escape = false;
String bodyText = src.bodyHtml == null ? '' : src.bodyHtml;
String nativeCss = ODMergeService.pageCss(src.pageSize, src.orientation, src.marginMm, bodyText);
if (bodyText.contains('od-header') || bodyText.contains('od-footer') || bodyText.contains('od-page')) {
  nativeCss += '\n' + ODMergeService.runningCss();
}
String head =
  '<!doctype html><html><head><meta charset="utf-8"><style data-od-native="true">' +
  nativeCss +
  '</style><style>' +
  (String.isBlank(src.css) ? '' : Pattern.compile('(?i)</style').matcher(src.css).replaceAll('<\\\\/style')) +
  '</style></head><body>';
List<Id> merged = new List<Id>();
Map<Id, String> htmlById = new Map<Id, String>();
Map<Id, String> nameById = new Map<Id, String>();
for (Id rid : data.records.keySet()) {
  if (used.contains('record')) {
    globals.put('record', ODMergeService.recordGlobal(rid, plan.objectName));
  }
  Map<String, Object> rec = data.records.get(rid);
  htmlById.put(rid, head + ODMergeEngine.render(body, rec, globals, htmlOpts).html + '</body></html>');
  nameById.put(rid, ODMergeService.safeFileName(ODMergeEngine.render(fileTpl, rec, globals, plainOpts).html, src.outputFormat));
  merged.add(rid);
}
out.put('htmlBytes', merged.isEmpty() ? 0 : htmlById.get(merged[0]).length());
timer.lap('merge', merged.size());

if (OP == 'preview') {
  // ---- the controller call itself, warm ----
  ODMergeService.MergeResult r = ODTemplateController.previewDraft(src.bodyHtml, src.css, src.rootObject, recordIds[0], null);
  timer.lap('previewDraftWarm', 1);
  out.put('previewHtmlBytes', r.html.length());
} else {
  Integer renderCount = Math.min(merged.size(), RENDER_CAP);
  // ---- contentHash (SHA-256 of format, renderer and merged HTML, as ODGenerationService.saveAll) ----
  List<String> hashes = new List<String>();
  for (Integer i = 0; i < renderCount; i++) {
    hashes.add(ODGenerationService.contentHash(htmlById.get(merged[i]), src.outputFormat, 'Native'));
  }
  timer.lap('contentHash', renderCount);

  // ---- prepareHtml (Files images inlined, warnings collected) ----
  List<String> prepared = new List<String>();
  for (Integer i = 0; i < renderCount; i++) {
    prepared.add(ODNativeRenderer.prepareHtml(htmlById.get(merged[i]), new List<String>()));
  }
  htmlById = null;
  timer.lap('prepareHtml', renderCount);

  // ---- Blob.toPdf (the first call in a transaction includes the renderer's warm-up) ----
  Integer saveCount = Math.min(renderCount, SAVE_CAP);
  List<Blob> pdfs = new List<Blob>();
  Integer pdfBytes = 0;
  for (Integer i = 0; i < renderCount; i++) {
    Blob pdf = Blob.toPdf(prepared[i]);
    if (i < saveCount) {
      pdfs.add(pdf);
    }
    if (i == 0) {
      pdfBytes = pdf.size();
    }
  }
  prepared = null;
  out.put('pdfBytes', pdfBytes);
  timer.lap('toPdf', renderCount);

  // ---- File insert (one DML, user mode, linked to the record, as ODGenerationService.saveAll) ----
  List<ContentVersion> cvs = new List<ContentVersion>();
  for (Integer i = 0; i < saveCount; i++) {
    cvs.add(
      new ContentVersion(
        Title = nameById.get(merged[i]).substringBeforeLast('.'),
        PathOnClient = nameById.get(merged[i]),
        VersionData = pdfs[i],
        Description = FILE_TAG,
        FirstPublishLocationId = merged[i]
      )
    );
  }
  Database.insert(cvs, AccessLevel.USER_MODE);
  Map<Id, ContentVersion> saved = new Map<Id, ContentVersion>(
    [SELECT Id, ContentDocumentId FROM ContentVersion WHERE Id IN :cvs WITH USER_MODE]
  );
  pdfs = null;
  timer.lap('fileInsert', saveCount);

  // ---- log insert (Document_Generation__c, one DML, user mode) ----
  List<Document_Generation__c> gens = new List<Document_Generation__c>();
  for (Integer i = 0; i < saveCount; i++) {
    gens.add(
      new Document_Generation__c(
        Template_Version__c = versionId,
        Record_Id__c = String.valueOf(merged[i]),
        Renderer__c = 'Native',
        Status__c = 'Succeeded',
        Output_Format__c = src.outputFormat,
        Output_File_Id__c = saved.get(cvs[i].Id).ContentDocumentId,
        Content_Hash__c = hashes[i]
      )
    );
  }
  Database.insert(gens, AccessLevel.USER_MODE);
  timer.lap('logInsert', saveCount);
}
out.put('dmlRows', Limits.getDmlRows());
out.put('heapBytes', Limits.getHeapSize());
out.put('totalCpuMs', timer.cpu0 - timer.cpuStart);
out.put('totalWallMs', timer.wall0 - timer.wallStart);
out.put('queries', Limits.getQueries());
out.put('stages', timer.stages);
System.debug(LoggingLevel.ERROR, 'OD_STAGES ' + JSON.serialize(out));
