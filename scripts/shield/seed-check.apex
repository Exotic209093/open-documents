// Seeds records whose encrypted fields the Shield check searches and merges.
// Run once, wait a minute for the search index, then run verify-check.apex.
Account a = new Account(
  Name = 'Shieldcheck Harbour Ltd',
  AccountNumber = 'SH-1'
);
insert a;
insert new List<Contact>{
  new Contact(
    FirstName = 'Ada',
    LastName = 'Shieldcheck',
    Email = 'ada@example.com',
    AccountId = a.Id
  ),
  new Contact(
    FirstName = 'Bo',
    LastName = 'Shieldcheck',
    Email = 'bo@example.com',
    AccountId = a.Id
  )
};
insert new Opportunity(
  Name = 'Shieldcheck renewal',
  AccountId = a.Id,
  StageName = 'Prospecting',
  CloseDate = Date.today().addDays(30),
  Description = 'Encrypted opportunity description'
);
insert new Case(
  Subject = 'Shieldcheck printer jammed',
  Status = 'New',
  Origin = 'Web',
  AccountId = a.Id
);

Id templateId = ODTemplateController.createTemplate(
  'Shield check',
  'Account',
  'A4',
  'Portrait'
);
Id versionId = ODTemplateController.saveDraft(
  templateId,
  '<h1>{{Name}}</h1>' +
    '<ul>{{#each Contacts}}<li>{{Name}} {{Email}}</li>{{/each}}</ul>' +
    '<p>{{#each Opportunities}}{{Name}}: {{Description}}{{/each}}</p>' +
    '<p>{{#each Cases}}{{Subject}}{{/each}}</p>',
  null
);
ODTemplateController.publish(versionId);
ODTemplateController.saveSettings(
  templateId,
  new Map<String, Object>{
    'File_Name_Pattern__c' => '{{Name}} {{AccountNumber}}'
  }
);
System.debug(LoggingLevel.ERROR, 'OD_SHIELD seeded ' + a.Id);
