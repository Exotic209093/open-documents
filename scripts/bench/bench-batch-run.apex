// Starts ODBatchGenerate for the 1,000 benchmark Contacts with the "Contact Letter" template
// (native renderer). Prints the job Id; read throughput from AsyncApexJob afterwards:
//   SELECT Status, JobItemsProcessed, TotalJobItems, NumberOfErrors, CreatedDate, CompletedDate
//   FROM AsyncApexJob WHERE Id = '<job Id>'
// and count Document_Generation__c rows created by the job.
List<Id> ids = new List<Id>();
for (Contact c : [
  SELECT Id FROM Contact WHERE Account.Name = '[OD Demo] Batch Benchmark' ORDER BY LastName LIMIT 1000
]) {
  ids.add(c.Id);
}
Id templateId = [SELECT Id FROM Document_Template__c WHERE Name = 'Contact Letter' LIMIT 1].Id;
Id jobId = ODBatchGenerate.run(templateId, ids, 20);
System.debug('OD_BATCH job=' + jobId + ' records=' + ids.size() + ' started=' + Datetime.now().getTime());
