// Runs Find Records by Name, the Studio record picker and full generations against the records
// from seed-check.apex, with real SOSL (not fixed test results). Each line starts with OD_SHIELD.
void report(String label, Object value) {
  System.debug(LoggingLevel.ERROR, 'OD_SHIELD ' + label + ': ' + value);
}

Account a = [SELECT Id FROM Account WHERE AccountNumber = 'SH-1' LIMIT 1];
report('Account.Name encrypted', Account.Name.getDescribe().isEncrypted());
report('Contact.Email encrypted', Contact.Email.getDescribe().isEncrypted());
report(
  'Opportunity.Description encrypted',
  Opportunity.Description.getDescribe().isEncrypted()
);
report('Case.Subject encrypted', Case.Subject.getDescribe().isEncrypted());

// Find Records by Name (Flow and Agentforce).
List<ODFindRecordsAction.Input> inputs = new List<ODFindRecordsAction.Input>();
for (
  List<String> spec : new List<List<String>>{
    new List<String>{ 'Account', 'shieldcheck' },
    new List<String>{ 'Account', 'Harbour Ltd' },
    new List<String>{ 'Contact', 'Shieldcheck' },
    new List<String>{ 'Case', 'printer' },
    new List<String>{ 'Account', 'no such company' }
  }
) {
  ODFindRecordsAction.Input i = new ODFindRecordsAction.Input();
  i.objectApiName = spec[0];
  i.searchText = spec[1];
  inputs.add(i);
}
List<ODFindRecordsAction.Output> outs = ODFindRecordsAction.find(inputs);
for (Integer i = 0; i < outs.size(); i++) {
  List<String> names = new List<String>();
  for (ODFindRecordsAction.Match m : outs[i].matches) {
    names.add(m.name);
  }
  report(
    'Find ' + inputs[i].objectApiName + ' "' + inputs[i].searchText + '"',
    outs[i].message + ' ' + names
  );
}

// Template Studio preview record picker.
for (
  List<String> spec : new List<List<String>>{
    new List<String>{ 'Account', 'harbour' },
    new List<String>{ 'Contact', 'ada' },
    new List<String>{ 'Account', '' }
  }
) {
  List<String> names = new List<String>();
  for (
    ODTemplateController.RecordOption o : ODTemplateController.searchRecords(
      spec[0],
      spec[1]
    )
  ) {
    names.add(o.name);
  }
  report('Picker ' + spec[0] + ' "' + spec[1] + '"', names);
}

// Full generation: button path (prepare) and ODGenerationService (native renderer).
Document_Template__c t = [
  SELECT Id
  FROM Document_Template__c
  WHERE Name = 'Shield check'
  LIMIT 1
];
ODMergeService.MergeResult m = (ODMergeService.MergeResult) ODGenerateController.prepare(
    t.Id,
    a.Id
  )
  .get('merge');
report('Prepare file name', m.fileName);
report(
  'Prepare merged encrypted values',
  m.html.contains('Shieldcheck Harbour Ltd') &&
    m.html.contains('ada@example.com') &&
    m.html.contains('Encrypted opportunity description') &&
    m.html.contains('Shieldcheck printer jammed')
);
report('Prepare warnings', m.warnings);

ODGenerationService.Request r = new ODGenerationService.Request();
r.templateId = t.Id;
r.recordId = a.Id;
r.renderer = ODGenerationService.RENDERER_NATIVE;
ODGenerationService.Result res = ODGenerationService.generate(r);
report('Generate', res.success + ' ' + res.message);

ODGenerationService.Request er = new ODGenerationService.Request();
er.templateId = t.Id;
er.recordId = a.Id;
er.renderer = ODGenerationService.RENDERER_NATIVE;
er.emailTo = new List<String>{ 'shield-check@example.com' };
er.emailSubject = 'Shield check';
ODGenerationService.Result eres = ODGenerationService.generate(er);
report(
  'Generate and email',
  eres.success + ' emailed=' + eres.emailed + ' ' + eres.message
);
