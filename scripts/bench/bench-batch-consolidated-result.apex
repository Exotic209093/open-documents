// Prints the outcome of the latest consolidated bulk run (bench-batch-consolidated.apex):
// the batch job's wall time and, for the ZIP and the combined PDF, the record count, file size,
// build time and anything left out. One OD_CONSOLIDATED line per file.
AsyncApexJob job = [
  SELECT Id, Status, JobItemsProcessed, TotalJobItems, NumberOfErrors, CreatedDate, CompletedDate
  FROM AsyncApexJob
  WHERE ApexClass.Name = 'ODBatchGenerate' AND JobType = 'BatchApex'
  ORDER BY CreatedDate DESC
  LIMIT 1
];
Long wallMs = job.CompletedDate == null ? null : job.CompletedDate.getTime() - job.CreatedDate.getTime();
System.debug(
  'OD_JOB status=' + job.Status + ' items=' + job.JobItemsProcessed + '/' + job.TotalJobItems +
  ' errors=' + job.NumberOfErrors + ' wallMs=' + wallMs
);
Integer perRecord = [
  SELECT COUNT() FROM Document_Generation__c
  WHERE CreatedDate >= :job.CreatedDate AND Record_Count__c = NULL AND Status__c = 'Succeeded'
];
System.debug('OD_RECORD_FILES succeeded=' + perRecord);
for (Document_Generation__c g : [
  SELECT Output_Format__c, Status__c, Record_Count__c, Duration_ms__c, Render_ms__c, Output_File_Id__c, Error__c, CreatedDate
  FROM Document_Generation__c
  WHERE CreatedDate >= :job.CreatedDate AND Record_Count__c != NULL
  ORDER BY CreatedDate
]) {
  Integer bytes = null;
  if (g.Output_File_Id__c != null) {
    bytes = [SELECT ContentSize FROM ContentVersion WHERE ContentDocumentId = :g.Output_File_Id__c AND IsLatest = TRUE LIMIT 1].ContentSize;
  }
  System.debug(
    'OD_CONSOLIDATED format=' + g.Output_Format__c + ' status=' + g.Status__c + ' records=' + g.Record_Count__c +
    ' bytes=' + bytes + ' buildMs=' + g.Duration_ms__c + ' renderMs=' + g.Render_ms__c +
    ' finishedAfterMs=' + (g.CreatedDate.getTime() - job.CreatedDate.getTime()) +
    ' leftOut=' + (g.Error__c == null ? '' : g.Error__c.left(300))
  );
}
