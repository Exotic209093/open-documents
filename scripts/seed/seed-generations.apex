// Demo generation log for the Open Documents reports and dashboard. Anonymous Apex.
//
//   sf apex run --file scripts/seed/seed-generations.apex --target-org <alias>
//
// Adds 300 Document_Generation__c rows spread over the templates that have an active version,
// with a mix of renderers, statuses (about 6% failed, a few cancelled) and durations. Every row
// has Job_Id__c 'od-demo' so scripts/seed/cleanup-demo-data.apex can remove them. Re-running
// adds another 300. Install the sample templates first (setup wizard) if the org has none.
// CreatedDate is always now: anonymous Apex cannot back-date records.

final String MARK = 'od-demo';
final Integer COUNT = 300;
final List<String> RENDERERS = new List<String>{
  'In_Browser',
  'In_Browser',
  'In_Browser',
  'Hosted',
  'Native'
};
final List<String> ERRORS = new List<String>{
  'Merge failed: field Opportunity.Amount is not accessible.',
  'Render timed out after 120 s.',
  'Hosted render service returned 503.',
  'Template version is not published.'
};

List<Document_Template__c> templates = [
  SELECT Id, Name, Active_Version__c, Output_Format__c
  FROM Document_Template__c
  WHERE Active_Version__c != NULL
  ORDER BY Name
];
if (templates.isEmpty()) {
  System.debug(
    'No templates with an active version. Install the sample templates first.'
  );
  return;
}

List<Document_Generation__c> rows = new List<Document_Generation__c>();
for (Integer i = 0; i < COUNT; i++) {
  // Weighted toward the first templates so the "by template" chart is not flat.
  Integer t = Math.mod(i * i + i, templates.size() * 2);
  Document_Template__c tpl = templates[Math.min(t, templates.size() - 1)];
  String renderer = RENDERERS[Math.mod(i, RENDERERS.size())];
  Integer r = Math.mod(i * 7919, 100);
  String status = r < 6 ? 'Failed' : (r < 8 ? 'Cancelled' : 'Succeeded');
  // Mostly under 2 s, with a long tail; native is quicker, hosted adds a network hop.
  Integer base = renderer == 'Native'
    ? 300
    : (renderer == 'Hosted' ? 900 : 600);
  Integer tail = Math.mod(i * 104729, 1000);
  Integer duration = base + tail + (tail > 940 ? (tail - 940) * 150 : 0);
  Integer mergeMs = 80 + Math.mod(i * 31, 250);
  Document_Generation__c g = new Document_Generation__c(
    Job_Id__c = MARK,
    Template_Version__c = tpl.Active_Version__c,
    Output_Format__c = tpl.Output_Format__c == null
      ? 'PDF'
      : tpl.Output_Format__c,
    Renderer__c = renderer,
    Status__c = status,
    Attempts__c = status == 'Failed' ? 3 : 1
  );
  if (status == 'Succeeded') {
    g.Merge_ms__c = mergeMs;
    g.Render_ms__c = Math.max(duration - mergeMs - 40, 1);
    g.Duration_ms__c = duration;
    g.Page_Count__c = 1 + Math.mod(i, 4);
  } else if (status == 'Failed') {
    g.Error__c = ERRORS[Math.mod(i, ERRORS.size())];
  }
  rows.add(g);
}
insert rows;
System.debug('Inserted ' + rows.size() + ' demo generations.');
