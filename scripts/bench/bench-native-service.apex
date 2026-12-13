// Server-side end-to-end benchmark: ODGenerationService with the native renderer (merge, render,
// save the File, log the generation) for one demo quote. Run once per size, in its own transaction:
//
//   sf apex run --target-org <alias> --file scripts/bench/bench-native-service.apex
//
// Edit RECORD_NAME for each size. Prints one OD_BENCH line with CPU ms, wall ms, heap and PDF bytes.
String RECORD_NAME = '[OD Demo] Quote 25 lines';
String TEMPLATE_NAME = 'Opportunity Quote';

Opportunity opp = [SELECT Id FROM Opportunity WHERE Name = :RECORD_NAME LIMIT 1];
Integer cpu0 = Limits.getCpuTime();
Long wall0 = System.currentTimeMillis();

ODGenerationService.Request req = new ODGenerationService.Request();
req.templateName = TEMPLATE_NAME;
req.recordId = opp.Id;
req.renderer = ODGenerationService.RENDERER_NATIVE;
ODGenerationService.Result res = ODGenerationService.generate(req);

Integer cpu = Limits.getCpuTime() - cpu0;
Long wall = System.currentTimeMillis() - wall0;
Integer bytes = res.contentVersionId == null
  ? 0
  : [SELECT ContentSize FROM ContentVersion WHERE Id = :res.contentVersionId].ContentSize;
System.debug(
  'OD_BENCH ' +
  JSON.serialize(
    new Map<String, Object>{
      'record' => RECORD_NAME,
      'success' => res.success,
      'message' => res.message,
      'cpuMs' => cpu,
      'wallMs' => wall,
      'heapBytes' => Limits.getHeapSize(),
      'pdfBytes' => bytes,
      'queries' => Limits.getQueries()
    }
  )
);
