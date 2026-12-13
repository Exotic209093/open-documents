// Bulk throughput: ODGenerationService.generateAll for every small demo Opportunity (under 50
// lines) in one transaction, native renderer. Prints documents, CPU ms, wall ms and documents/minute.
//
//   sf apex run --target-org <alias> --file scripts/bench/bench-bulk.apex
List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
for (Opportunity o : [
  SELECT Id, (SELECT Id FROM OpportunityLineItems)
  FROM Opportunity
  WHERE Name LIKE '[OD Demo]%'
]) {
  if (o.OpportunityLineItems.size() < 50) {
    ODGenerationService.Request r = new ODGenerationService.Request();
    r.templateName = 'Opportunity Quote';
    r.recordId = o.Id;
    r.renderer = ODGenerationService.RENDERER_NATIVE;
    reqs.add(r);
  }
}
Integer cpu0 = Limits.getCpuTime();
Long wall0 = System.currentTimeMillis();
List<ODGenerationService.Result> results = ODGenerationService.generateAll(reqs);
Integer cpu = Limits.getCpuTime() - cpu0;
Long wall = System.currentTimeMillis() - wall0;
Integer ok = 0;
Integer queued = 0;
for (ODGenerationService.Result r : results) {
  if (r.success == true && r.contentVersionId != null) {
    ok++;
  } else if (r.success == true) {
    queued++;
  }
}
System.debug(
  'OD_BENCH ' +
  JSON.serialize(
    new Map<String, Object>{
      'requested' => reqs.size(),
      'generatedInTransaction' => ok,
      'queuedForBackground' => queued,
      'cpuMs' => cpu,
      'wallMs' => wall,
      'docsPerMinute' => wall == 0 ? 0 : (ok * 60000) / wall,
      'queries' => Limits.getQueries(),
      'dml' => Limits.getDmlStatements()
    }
  )
);
