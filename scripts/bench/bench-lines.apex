// Max line items (docs/benchmarks.md, metric 4): one operation on "[OD Demo] Quote <LINES> lines"
// in its own transaction, so a governor limit on one operation can't hide the others. Run through
// scripts/bench/bench-max-lines.mjs, which sets LINES and OP. Prints one OD_BENCH line.
//
//   prepare   ODGenerateController.prepare: the merge behind the Generate card (the click path).
//             `background` true means the data budget sent the record to background generation.
//   native    ODGenerationService.generate with the native renderer, synchronous. `status` Queued
//             means the data budget (or the render budget) queued it for ODGenerationJob.
//   result    reads the latest generation of the record: status, error, pages, times and file size.
final Integer LINES = 10000;
final String OP = 'prepare';
final String TEMPLATE_NAME = 'Opportunity Quote';

String name = '[OD Demo] Quote ' + LINES + ' lines';
Opportunity opp = [SELECT Id FROM Opportunity WHERE Name = :name LIMIT 1];
Document_Template__c t = [
  SELECT Id
  FROM Document_Template__c
  WHERE Name = :TEMPLATE_NAME AND Active__c = TRUE
  LIMIT 1
];
Map<String, Object> out = new Map<String, Object>{
  'lines' => LINES,
  'op' => OP,
  'maxChildRows' => ODQueryPlanner.rowCap()
};
Integer cpu0 = Limits.getCpuTime();
Long wall0 = System.currentTimeMillis();
try {
  if (OP == 'prepare') {
    Map<String, Object> p = ODGenerateController.prepare(t.Id, opp.Id);
    out.put('background', p.get('background') == true);
    ODMergeService.MergeResult m = (ODMergeService.MergeResult) p.get('merge');
    if (m != null) {
      out.put('htmlChars', m.html.length());
      out.put('rows', m.html.countMatches('<tr'));
      out.put('warnings', m.warnings);
    }
  } else if (OP == 'native') {
    ODGenerationService.Request req = new ODGenerationService.Request();
    req.templateId = t.Id;
    req.recordId = opp.Id;
    req.renderer = ODGenerationService.RENDERER_NATIVE;
    ODGenerationService.Result res = ODGenerationService.generate(req);
    out.put('success', res.success);
    out.put('status', res.status);
    out.put('errorCode', res.errorCode);
    out.put('message', res.message);
    out.put('warnings', res.warnings);
    if (res.contentVersionId != null) {
      out.put(
        'pdfBytes',
        [
          SELECT ContentSize
          FROM ContentVersion
          WHERE Id = :res.contentVersionId
        ]
        .ContentSize
      );
    }
  } else if (OP == 'result') {
    for (Document_Generation__c g : [
      SELECT
        Status__c,
        Error__c,
        Page_Count__c,
        Merge_ms__c,
        Render_ms__c,
        Duration_ms__c,
        Renderer__c,
        Output_File_Id__c,
        CreatedDate,
        LastModifiedDate
      FROM Document_Generation__c
      WHERE Record_Id__c = :opp.Id AND Status__c != 'Prepared'
      ORDER BY CreatedDate DESC
      LIMIT 1
    ]) {
      out.put('status', g.Status__c);
      out.put('error', g.Error__c);
      out.put('pages', g.Page_Count__c);
      out.put('mergeMs', g.Merge_ms__c);
      out.put('renderMs', g.Render_ms__c);
      out.put('durationMs', g.Duration_ms__c);
      out.put('renderer', g.Renderer__c);
      out.put(
        'elapsedS',
        (g.LastModifiedDate.getTime() - g.CreatedDate.getTime()) / 1000
      );
      if (g.Output_File_Id__c != null) {
        for (ContentVersion cv : [
          SELECT ContentSize
          FROM ContentVersion
          WHERE ContentDocumentId = :g.Output_File_Id__c AND IsLatest = TRUE
          LIMIT 1
        ]) {
          out.put('pdfBytes', cv.ContentSize);
        }
      }
    }
  }
} catch (Exception e) {
  out.put('exception', e.getTypeName() + ': ' + e.getMessage());
}
out.put('cpuMs', Limits.getCpuTime() - cpu0);
out.put('cpuLimitMs', Limits.getLimitCpuTime());
out.put('wallMs', System.currentTimeMillis() - wall0);
out.put('heapBytes', Limits.getHeapSize());
out.put('heapLimitBytes', Limits.getLimitHeapSize());
out.put('queryRows', Limits.getQueryRows());
out.put('queries', Limits.getQueries());
System.debug('OD_BENCH ' + JSON.serialize(out));
