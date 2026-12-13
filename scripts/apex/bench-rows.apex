// Scale check: merge one Account with 5,000 Contacts, 6 fields per row, through the full
// synchronous path (query plan, SOQL in user mode, data tree, merge engine, HTML document).
// Prints CPU ms, heap bytes and timings against the synchronous limits.
//
//   sf apex run --file scripts/apex/bench-rows.apex --target-org <scratch alias>
//
// The first two runs create the data (2,500 Contacts per run, so the inserts don't count
// against the benchmark). Run it a third time for the numbers. Use a scratch org only.

Integer target = 5000;
Integer batchSize = 2500;
String accountName = 'OD Bench 5000';
List<Account> accs = [SELECT Id FROM Account WHERE Name = :accountName LIMIT 1];
Account acc;
if (accs.isEmpty()) {
  acc = new Account(Name = accountName, BillingCity = 'London');
  insert acc;
} else {
  acc = accs[0];
}
Integer have = [SELECT COUNT() FROM Contact WHERE AccountId = :acc.Id];
if (have < target) {
  List<Contact> cs = new List<Contact>();
  for (Integer i = have; i < Math.min(target, have + batchSize); i++) {
    cs.add(
      new Contact(
        AccountId = acc.Id,
        FirstName = 'First' + i,
        LastName = 'Last <' + i + '> & Co',
        Email = 'bench' + i + '@example.com',
        Phone = '+44 20 7946 ' +
          String.valueOf(Math.mod(i, 10000)).leftPad(4, '0'),
        Title = 'Title ' + Math.mod(i, 37),
        Birthdate = Date.newInstance(1970, 1, 1)
          .addDays(Math.mod(i * 37, 15000))
      )
    );
  }
  // Bench data only: let the standard duplicate rules accept the generated contacts.
  Database.DMLOptions dml = new Database.DMLOptions();
  dml.DuplicateRuleHeader.allowSave = true;
  dml.DuplicateRuleHeader.runAsCurrentUser = true;
  Database.insert(cs, dml);
  System.debug(
    LoggingLevel.ERROR,
    'BENCH setup: ' +
      (have + cs.size()) +
      ' of ' +
      target +
      ' contacts. Run the script again.'
  );
  return;
}

String body =
  '<h1>{{Name}}</h1><p>{{BillingCity}}</p><table>' +
  '{{#each Contacts}}<tr><td>{{FirstName}}</td><td>{{LastName}}</td><td>{{Email}}</td>' +
  '<td>{{Phone}}</td><td>{{Title}}</td><td>{{date Birthdate "d MMM yyyy"}}</td></tr>{{/each}}' +
  '</table><p>{{count Contacts}} contacts</p>';

Integer cpu0 = Limits.getCpuTime();
Long wall0 = System.currentTimeMillis();
ODMergeService.MergeResult r = ODMergeService.mergeDraft(
  body,
  'td { font-size: 8pt; }',
  'Account',
  acc.Id
);
Integer cpu = Limits.getCpuTime() - cpu0;
Long wall = System.currentTimeMillis() - wall0;
Integer heap = Limits.getHeapSize();
Integer rows = r.html.countMatches('<tr>');
System.debug(
  LoggingLevel.ERROR,
  'BENCH rows=' +
    rows +
    ' cpuMs=' +
    cpu +
    ' (limit ' +
    Limits.getLimitCpuTime() +
    ')' +
    ' heapBytes=' +
    heap +
    ' (limit ' +
    Limits.getLimitHeapSize() +
    ')' +
    ' queryMs=' +
    r.queryMs +
    ' mergeMs=' +
    r.mergeMs +
    ' wallMs=' +
    wall +
    ' htmlChars=' +
    r.html.length() +
    ' queryRows=' +
    Limits.getQueryRows() +
    ' warnings=' +
    r.warnings
);
