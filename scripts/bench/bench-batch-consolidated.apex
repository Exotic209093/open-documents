// Starts ODBatchGenerate with consolidated output (a ZIP and one combined PDF) for the first
// RECORDS benchmark Contacts (scripts/bench/bench-batch-seed.apex) with the "Contact Letter"
// template, native renderer, scope 20. Change RECORDS for other run sizes (cap: 500).
// When the job is done, read the results with bench-batch-consolidated-result.apex.
Integer RECORDS = 200;
List<Id> ids = new List<Id>();
for (Contact c : [
  SELECT Id FROM Contact WHERE Account.Name = '[OD Demo] Batch Benchmark' ORDER BY LastName LIMIT :RECORDS
]) {
  ids.add(c.Id);
}
Id templateId = [SELECT Id FROM Document_Template__c WHERE Name = 'Contact Letter' LIMIT 1].Id;
ODBatchGenerate.Options o = new ODBatchGenerate.Options();
o.zip = true;
o.combinedPdf = true;
o.fileName = 'OD bench consolidated ' + RECORDS;
Id jobId = ODBatchGenerate.run(templateId, ids, 20, o);
System.debug('OD_BATCH job=' + jobId + ' records=' + ids.size() + ' started=' + Datetime.now().getTime());
