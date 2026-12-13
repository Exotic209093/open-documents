// Pack benchmark: ODGenerateController.preparePack merges a 5-template pack for one Account
// (20 Contacts) in one transaction and one query set. Prints CPU ms, SOQL count and heap.
//
//   sf apex run --file scripts/apex/bench-pack.apex --target-org <scratch alias>
//
// The first run creates the account, templates and pack; run it again for warm numbers.
// Use a scratch org only, as a user with the Open Documents Admin permission set (anonymous
// Apex needs field access to the pack objects). Each run inserts one Running Document_Generation__c.

String accountName = 'OD Pack Bench';
String packName = 'OD Bench Pack';
List<Account> accs = [SELECT Id FROM Account WHERE Name = :accountName LIMIT 1];
Account acc;
if (accs.isEmpty()) {
  acc = new Account(
    Name = accountName,
    BillingStreet = '1 High Street',
    BillingCity = 'London',
    Phone = '0123'
  );
  insert acc;
  List<Contact> cs = new List<Contact>();
  for (Integer i = 0; i < 20; i++) {
    cs.add(
      new Contact(
        AccountId = acc.Id,
        LastName = 'Pack ' + i,
        Email = 'pack' + i + '@example.com'
      )
    );
  }
  Database.DMLOptions dml = new Database.DMLOptions();
  dml.DuplicateRuleHeader.allowSave = true;
  dml.DuplicateRuleHeader.runAsCurrentUser = true;
  Database.insert(cs, dml);
} else {
  acc = accs[0];
}
List<Document_Pack__c> packs = [
  SELECT Id
  FROM Document_Pack__c
  WHERE Name = :packName
  LIMIT 1
];
Document_Pack__c pack;
if (packs.isEmpty()) {
  List<String> bodies = new List<String>{
    '<h1>{{Name}}</h1><p>{{BillingStreet}}, {{BillingCity}}</p><p>{{Owner.Name}}</p>',
    '<table>{{#each Contacts}}<tr><td>{{@number}}</td><td>{{LastName}}</td><td>{{Email}}</td></tr>{{/each}}</table>',
    '<p>{{Phone}} {{upper Name}}</p>{{barcode Name}}{{qr Id}}',
    '<p>{{count Contacts}} contacts for {{Name}}</p><p>{{date $Today "d MMMM yyyy"}}</p>',
    '<div class="od-footer">Page <span class="od-page"></span></div><p>{{$Org.Name}} {{$User.Name}}</p>'
  };
  pack = new Document_Pack__c(
    Name = packName,
    Root_Object__c = 'Account',
    Active__c = true,
    File_Name_Pattern__c = 'Pack {{Name}}'
  );
  insert pack;
  List<Document_Pack_Item__c> items = new List<Document_Pack_Item__c>();
  for (Integer i = 0; i < bodies.size(); i++) {
    Id tid = ODTemplateController.createTemplate(
      'OD Bench Pack part ' + i,
      'Account',
      'A4',
      'Portrait'
    );
    Id vid = ODTemplateController.saveDraft(
      tid,
      bodies[i],
      'body { font-size: 10pt; }'
    );
    ODTemplateController.publish(vid);
    items.add(
      new Document_Pack_Item__c(
        Pack__c = pack.Id,
        Template__c = tid,
        Order__c = i
      )
    );
  }
  insert items;
} else {
  pack = packs[0];
}

Integer cpu0 = Limits.getCpuTime();
Integer q0 = Limits.getQueries();
Long wall0 = System.currentTimeMillis();
Map<String, Object> res = ODGenerateController.preparePack(pack.Id, acc.Id);
Integer cpu = Limits.getCpuTime() - cpu0;
Integer queries = Limits.getQueries() - q0;
Long wall = System.currentTimeMillis() - wall0;
List<ODMergeService.MergeResult> parts = (List<ODMergeService.MergeResult>) res.get(
  'parts'
);
Integer chars = 0;
for (ODMergeService.MergeResult p : parts) {
  chars += p.html.length();
}
System.debug(
  LoggingLevel.ERROR,
  'BENCH pack parts=' +
    parts.size() +
    ' cpuMs=' +
    cpu +
    ' soql=' +
    queries +
    ' wallMs=' +
    wall +
    ' heapBytes=' +
    Limits.getHeapSize() +
    ' htmlChars=' +
    chars +
    ' fileName=' +
    res.get('fileName')
);
