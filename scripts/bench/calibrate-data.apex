// Data resolution calibration (data models spikes S1 to S5): heap, CPU, queries and rows that
// ODDataResolver uses per resolved row and per query step, and the SOQL behaviours the planner
// depends on. Results are recorded in docs/architecture.md ("Data resolution costs").
//
//   node scripts/bench/run-calibrate.mjs --org <alias> [--runs 3]
//
// One operation per transaction (run-calibrate.mjs replaces the OP and SIZE lines). Seed first,
// in a scratch org; the seed records are named "OD Calib ...":
//   seed-big   - the "OD Calib Big" Account and SIZE more Contacts, each with one Case
//                (run until it has 2,000)
//   seed-bulk  - SIZE "OD Calib Bulk" Accounts with 10 Contacts each
//   seed-chain - "OD Calib Chain 0" to "OD Calib Chain 50", each the Parent of the next, and a
//                Task on the Big Account (for TYPEOF)
// Measurements (each prints one "OD_CAL {json}" debug line):
//   list       - Big Account, one loop over its Contacts with SIZE fields (1 to 12)
//   bulk       - SIZE Bulk Accounts resolved together, a 6-field Contacts loop on each
//   keyed      - Big Account, Contacts loop with a Cases loop inside (a keyed step)
//   chain      - the last Chain Account, {{Parent. x SIZE .Name}} (SIZE / 5 query steps)
//   rawkeyed   - SELECT ... FROM Case WHERE ContactId IN :ids for SIZE Contacts (user mode)
//   rawrequery - SELECT Id, (SELECT ... FROM Cases) FROM Contact WHERE Id IN :ids (user mode)
//   merge      - ODMergeService.mergeDraft of the list template with SIZE fields
//   s2, s3, s4, s5 - platform checks: a repeated child relationship, nested subqueries, TYPEOF
//                in user mode and in subqueries, UserFieldAccess
// heapBytes is the heap held after the step (the resolved data is kept), minus the heap before.
// Leave debug logging off for timings.

final String OP = 'list';
final Integer SIZE = 6;

final List<String> CONTACT_FIELDS = new List<String>{
  'LastName',
  'FirstName',
  'Email',
  'Phone',
  'Title',
  'Department',
  'MailingStreet',
  'MailingCity',
  'MailingPostalCode',
  'MailingCountry',
  'Description',
  'Birthdate'
};

Map<String, Object> out = new Map<String, Object>{ 'op' => OP, 'size' => SIZE };

Account big;
List<Account> bigs = [SELECT Id FROM Account WHERE Name = 'OD Calib Big' LIMIT 1];
if (!bigs.isEmpty()) {
  big = bigs[0];
}

if (OP == 'seed-big') {
  if (big == null) {
    big = new Account(Name = 'OD Calib Big');
    insert big;
  }
  Integer have = [SELECT COUNT() FROM Contact WHERE AccountId = :big.Id];
  List<Contact> cs = new List<Contact>();
  for (Integer i = have; i < have + SIZE; i++) {
    cs.add(
      new Contact(
        AccountId = big.Id,
        FirstName = 'Calib',
        LastName = 'Contact ' + i,
        Email = 'calib.contact' + i + '@example.com',
        Phone = '+44 20 7946 ' + String.valueOf(1000 + i).right(4),
        Title = 'Procurement Manager',
        Department = 'Operations',
        MailingStreet = i + ' Example Street',
        MailingCity = 'London',
        MailingPostalCode = 'EC1A 1BB',
        MailingCountry = 'United Kingdom',
        Description = 'Calibration contact for data resolution costs.',
        Birthdate = Date.newInstance(1980, 1, 1).addDays(i)
      )
    );
  }
  insert cs;
  List<Case> cases = new List<Case>();
  for (Contact c : cs) {
    cases.add(new Case(ContactId = c.Id, Subject = 'Calibration case for ' + c.LastName, Status = 'New', Priority = 'Medium'));
  }
  insert cases;
  out.put('contacts', have + SIZE);
} else if (OP == 'seed-bulk') {
  Integer have = [SELECT COUNT() FROM Account WHERE Name LIKE 'OD Calib Bulk %'];
  List<Account> accs = new List<Account>();
  for (Integer i = have; i < have + SIZE; i++) {
    accs.add(new Account(Name = 'OD Calib Bulk ' + String.valueOf(i).leftPad(3, '0')));
  }
  insert accs;
  List<Contact> cs = new List<Contact>();
  for (Integer i = 0; i < accs.size(); i++) {
    Integer n = have + i;
    for (Integer j = 0; j < 10; j++) {
      cs.add(
        new Contact(
          AccountId = accs[i].Id,
          FirstName = 'Bulk',
          LastName = 'Contact ' + n + '-' + j,
          Email = 'calib.bulk' + n + '.' + j + '@example.com',
          Phone = '+44 20 7946 ' + String.valueOf(10000 + n * 10 + j).right(4),
          Title = 'Buyer',
          Department = 'Operations'
        )
      );
    }
  }
  insert cs;
  out.put('accounts', [SELECT COUNT() FROM Account WHERE Name LIKE 'OD Calib Bulk %']);
} else if (OP == 'seed-chain') {
  List<Account> chain = new List<Account>();
  for (Integer i = 0; i <= 50; i++) {
    chain.add(new Account(Name = 'OD Calib Chain ' + i));
  }
  insert chain;
  for (Integer i = 1; i <= 50; i++) {
    chain[i].ParentId = chain[i - 1].Id;
  }
  update chain;
  insert new Task(Subject = 'OD Calib', WhatId = big.Id, WhoId = [SELECT Id FROM Contact WHERE AccountId = :big.Id LIMIT 1].Id);
  out.put('chain', 51);
} else if (OP == 'list' || OP == 'bulk' || OP == 'keyed' || OP == 'chain') {
  String body;
  Set<Id> ids = new Set<Id>();
  if (OP == 'list' || OP == 'bulk') {
    List<String> tags = new List<String>();
    for (Integer i = 0; i < SIZE && i < CONTACT_FIELDS.size(); i++) {
      tags.add('{{' + CONTACT_FIELDS[i] + '}}');
    }
    if (OP == 'bulk') {
      tags = new List<String>();
      for (Integer i = 0; i < 6; i++) {
        tags.add('{{' + CONTACT_FIELDS[i] + '}}');
      }
      for (Account a : [SELECT Id FROM Account WHERE Name LIKE 'OD Calib Bulk %' ORDER BY Name LIMIT :SIZE]) {
        ids.add(a.Id);
      }
    } else {
      ids.add(big.Id);
    }
    body = '{{Name}}{{#each Contacts}}' + String.join(tags, ' ') + '{{/each}}';
  } else if (OP == 'keyed') {
    ids.add(big.Id);
    body = '{{Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}} {{Status}} {{Priority}}{{/each}}{{/each}}';
  } else {
    ids.add([SELECT Id FROM Account WHERE Name = 'OD Calib Chain 50'].Id);
    body = '{{' + 'Parent.'.repeat(SIZE) + 'Name}}';
  }
  Integer cpu0 = Limits.getCpuTime();
  ODQueryPlanner.Plan plan = ODQueryPlanner.plan('Account', ODTemplateCompiler.compile(body).collectFieldPaths());
  Integer planCpu = Limits.getCpuTime() - cpu0;
  Integer steps = ODQueryGraph.compile(plan).size();
  Integer q0 = Limits.getQueries();
  Integer r0 = Limits.getQueryRows();
  Integer h0 = Limits.getHeapSize();
  Integer c0 = Limits.getCpuTime();
  ODDataResolver.Result res = ODDataResolver.resolve(plan, ids);
  Integer cpu = Limits.getCpuTime() - c0;
  Integer heap = Limits.getHeapSize() - h0;
  out.put('records', res.records.size());
  out.put('steps', steps);
  out.put('planCpuMs', planCpu);
  out.put('queries', Limits.getQueries() - q0);
  out.put('rows', Limits.getQueryRows() - r0);
  out.put('cpuMs', cpu);
  out.put('heapBytes', heap);
  out.put('warnings', res.warnings.size());
} else if (OP == 'rawkeyed' || OP == 'rawrequery') {
  Map<String, Object> binds = new Map<String, Object>{
    'ids' => new Map<Id, Contact>([SELECT Id FROM Contact WHERE AccountId = :big.Id ORDER BY LastName LIMIT :SIZE]).keySet()
  };
  String soql = OP == 'rawkeyed'
    ? 'SELECT Id, ContactId, Subject, Status, Priority FROM Case WHERE ContactId IN :ids'
    : 'SELECT Id, (SELECT Id, Subject, Status, Priority FROM Cases) FROM Contact WHERE Id IN :ids';
  Integer q0 = Limits.getQueries();
  Integer r0 = Limits.getQueryRows();
  Integer h0 = Limits.getHeapSize();
  Integer c0 = Limits.getCpuTime();
  List<SObject> rows = Database.queryWithBinds(soql, binds, AccessLevel.USER_MODE);
  Integer children = 0;
  if (OP == 'rawrequery') {
    for (SObject parent : rows) {
      for (SObject child : parent.getSObjects('Cases')) {
        children++;
      }
    }
  } else {
    children = rows.size();
  }
  out.put('cpuMs', Limits.getCpuTime() - c0);
  out.put('heapBytes', Limits.getHeapSize() - h0);
  out.put('queries', Limits.getQueries() - q0);
  out.put('rows', Limits.getQueryRows() - r0);
  out.put('cases', children);
} else if (OP == 'merge') {
  List<String> tags = new List<String>();
  for (Integer i = 0; i < SIZE && i < CONTACT_FIELDS.size(); i++) {
    tags.add('<td>{{' + CONTACT_FIELDS[i] + '}}</td>');
  }
  String body = '<h1>{{Name}}</h1><table>{{#each Contacts}}<tr>' + String.join(tags, '') + '</tr>{{/each}}</table>';
  Integer c0 = Limits.getCpuTime();
  ODMergeService.MergeResult r = ODMergeService.mergeDraft(body, '', 'Account', big.Id);
  out.put('cpuMs', Limits.getCpuTime() - c0);
  out.put('queryMs', r.queryMs);
  out.put('mergeMs', r.mergeMs);
  out.put('resultCpuMs', r.cpuMs);
  out.put('heapBytes', r.heapBytes);
  out.put('htmlBytes', r.html.length());
  out.put('queries', Limits.getQueries());
} else if (OP == 's2' || OP == 's3' || OP == 's4' || OP == 's5') {
  Map<String, String> checks = new Map<String, String>();
  Id contactId = [SELECT Id FROM Contact WHERE AccountId = :big.Id LIMIT 1].Id;
  Map<String, Object> binds = new Map<String, Object>{ 'id' => big.Id, 'cid' => contactId, 'uid' => UserInfo.getUserId() };
  List<User> others = [SELECT Id FROM User WHERE Id != :UserInfo.getUserId() AND IsActive = TRUE LIMIT 1];
  binds.put('other', others.isEmpty() ? UserInfo.getUserId() : others[0].Id);
  if (OP == 's2') {
    checks.put('repeated', 'SELECT Id, (SELECT Id FROM Contacts LIMIT 1), (SELECT Id, LastName FROM Contacts LIMIT 1) FROM Account WHERE Id = :id');
    checks.put('repeatedFiltered', 'SELECT Id, (SELECT Id FROM Contacts WHERE Title = \'A\'), (SELECT Id FROM Contacts WHERE Title = \'B\') FROM Account WHERE Id = :id');
  } else if (OP == 's3') {
    checks.put('twoLevels', 'SELECT Id, (SELECT Id, LastName, (SELECT Id, Subject FROM Cases) FROM Contacts) FROM Account WHERE Id = :id');
    checks.put('threeLevels', 'SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id FROM CaseComments) FROM Cases) FROM Contacts) FROM Account WHERE Id = :id');
    checks.put('fourLevels', 'SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id FROM Contacts) FROM ChildAccounts) FROM ChildAccounts) FROM ChildAccounts) FROM Account WHERE Id = :id');
    checks.put('fiveLevels', 'SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id FROM Contacts) FROM ChildAccounts) FROM ChildAccounts) FROM ChildAccounts) FROM ChildAccounts) FROM Account WHERE Id = :id');
    checks.put('sixLevels', 'SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id, (SELECT Id FROM Contacts) FROM ChildAccounts) FROM ChildAccounts) FROM ChildAccounts) FROM ChildAccounts) FROM ChildAccounts) FROM Account WHERE Id = :id');
    checks.put('nestedLimit', 'SELECT Id, (SELECT Id, (SELECT Id FROM Cases LIMIT 1) FROM Contacts LIMIT 3) FROM Account WHERE Id = :id');
  } else if (OP == 's4') {
    checks.put('typeofTop', 'SELECT Id, TYPEOF What WHEN Account THEN Name, Industry WHEN Opportunity THEN Name, Amount ELSE Name END FROM Task WHERE WhatId = :id');
    checks.put('typeofSubquery', 'SELECT Id, (SELECT Id, TYPEOF What WHEN Account THEN Name, Industry ELSE Name END FROM Tasks) FROM Account WHERE Id = :id');
    checks.put('typeofWhoSubquery', 'SELECT Id, (SELECT Id, TYPEOF Who WHEN Contact THEN Email, LastName ELSE Name END FROM Tasks) FROM Contact WHERE Id = :cid');
    checks.put('typeofTwo', 'SELECT Id, TYPEOF What WHEN Account THEN Name END, TYPEOF Who WHEN Contact THEN Email END FROM Task WHERE WhatId = :id');
    checks.put('typeofParentPath', 'SELECT Id, TYPEOF What WHEN Account THEN Owner.Name, Parent.Name END FROM Task WHERE WhatId = :id');
  } else {
    checks.put('byEntityAndUser', 'SELECT DurableId, IsAccessible, IsUpdatable FROM UserFieldAccess WHERE FieldDefinition.EntityDefinition.QualifiedApiName = \'Contact\' AND User.Id = :uid');
    checks.put('byEntityIdAndUserId', 'SELECT DurableId, IsAccessible FROM UserFieldAccess WHERE EntityDefinitionId = \'Contact\' AND UserId = :uid');
    checks.put('otherUser', 'SELECT DurableId, IsAccessible, IsUpdatable FROM UserFieldAccess WHERE FieldDefinition.EntityDefinition.QualifiedApiName = \'Contact\' AND User.Id = :other');
    checks.put('oneField', 'SELECT DurableId, IsAccessible FROM UserFieldAccess WHERE FieldDefinition.EntityDefinition.QualifiedApiName = \'Contact\' AND FieldDefinition.QualifiedApiName = \'Email\' AND User.Id = :uid');
    checks.put('noUser', 'SELECT DurableId, IsAccessible FROM UserFieldAccess WHERE FieldDefinition.EntityDefinition.QualifiedApiName = \'Contact\'');
    checks.put('entityAccess', 'SELECT DurableId, IsReadable, IsEditable FROM UserEntityAccess WHERE EntityDefinition.QualifiedApiName = \'Contact\' AND User.Id = :uid');
  }
  Map<String, Object> results = new Map<String, Object>();
  for (String name : checks.keySet()) {
    // Anonymous Apex can't use AccessLevel.SYSTEM_MODE (SecurityException), so user mode only.
    for (String mode : new List<String>{ 'user' }) {
      Map<String, Object> r = new Map<String, Object>();
      Integer q0 = Limits.getQueries();
      Integer r0 = Limits.getQueryRows();
      Integer c0 = Limits.getCpuTime();
      try {
        List<SObject> rows = Database.queryWithBinds(
          checks.get(name),
          binds,
          AccessLevel.USER_MODE
        );
        r.put('ok', true);
        r.put('top', rows.size());
        List<String> sample = new List<String>();
        for (SObject row : rows) {
          if (sample.size() < 2) {
            String s = JSON.serialize(row);
            sample.add(s.length() > 400 ? s.left(400) : s);
          }
          if (OP == 's4' && name == 'typeofTop') {
            SObject what = row.getSObject('What');
            r.put('whatType', what == null ? null : String.valueOf(what.getSObjectType()));
          }
        }
        r.put('sample', sample);
      } catch (Exception e) {
        r.put('ok', false);
        r.put('error', e.getTypeName() + ': ' + e.getMessage());
      }
      r.put('queries', Limits.getQueries() - q0);
      r.put('rows', Limits.getQueryRows() - r0);
      r.put('cpuMs', Limits.getCpuTime() - c0);
      results.put(name + '/' + mode, r);
    }
  }
  out.put('checks', results);
}

out.put('heapLimit', Limits.getLimitHeapSize());
out.put('cpuLimit', Limits.getLimitCpuTime());
System.debug(LoggingLevel.ERROR, 'OD_CAL ' + JSON.serialize(out));
