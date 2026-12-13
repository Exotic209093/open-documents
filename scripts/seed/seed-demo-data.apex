// Open Documents demo data. Anonymous Apex, idempotent: every record is keyed on
// the "[OD Demo]" name prefix, so re-running tops up what is missing and creates no duplicates.
//
//   sf apex run --file scripts/seed/seed-demo-data.apex --target-org <alias>
//
// Creates: ~11 Accounts (addresses, unicode names, one without an address), Contacts,
// 15 Products in the standard price book (activated if needed), Opportunities with
// 1, 5, 25, 150, 200 and 1,000 line items, edge-case Opportunities (no amount, zero, negative,
// unsafe HTML, specials) and Cases with comments.
//
// The file is ASCII-only on purpose (non-ASCII text uses \u escapes), so it survives any
// editor, shell or CLI encoding. Remove everything with scripts/seed/cleanup-demo-data.apex.
//
// Budget: about 1,500 DML rows in about 25 DML statements; 1,406 of the rows are line items,
// inserted in chunks of 200.

final String PFX = '[OD Demo] ';
final Integer chunkSize = 200;

// ---------- 1. standard price book ----------
Pricebook2 stdPb = [
  SELECT Id, IsActive
  FROM Pricebook2
  WHERE IsStandard = TRUE
  LIMIT 1
];
if (!stdPb.IsActive) {
  stdPb.IsActive = true;
  update stdPb;
}

// ---------- 2. products + price book entries ----------
// Name, code, price, description. Includes unicode and a long description.
List<List<Object>> productDefs = new List<List<Object>>{
  new List<Object>{
    'Platform License - Standard',
    'ODD-001',
    120.00,
    'Annual per-user platform licence.'
  },
  new List<Object>{
    'Platform License - Premium',
    'ODD-002',
    240.00,
    'Annual per-user licence with premium support.'
  },
  new List<Object>{
    'Onboarding Package',
    'ODD-003',
    4500.00,
    'Guided implementation, up to 40 hours.'
  },
  new List<Object>{
    'Training Day (on-site)',
    'ODD-004',
    1800.00,
    'One day of on-site training for up to 12 people.'
  },
  new List<Object>{
    'Data Migration Service',
    'ODD-005',
    7250.50,
    'Extract, clean and load of up to 500,000 records.'
  },
  new List<Object>{
    'Premium Support (12 months)',
    'ODD-006',
    3200.00,
    '24x7 support with a four-hour response target.'
  },
  new List<Object>{
    'API Add-on',
    'ODD-007',
    99.99,
    'Extra 1,000,000 API calls per month.'
  },
  new List<Object>{
    'Sandbox (Developer)',
    'ODD-008',
    350.00,
    'One developer sandbox, refreshed on request.'
  },
  new List<Object>{
    'Analytics Module',
    'ODD-009',
    1450.00,
    'Dashboards and scheduled reports.'
  },
  new List<Object>{
    'Zo\u00EB Consulting Hour',
    'ODD-010',
    165.00,
    'Hourly consulting, billed in 15-minute steps.'
  },
  new List<Object>{
    '\u00C6r\u00F8sk\u00F8bing Freight Surcharge',
    'ODD-011',
    42.75,
    'Island delivery surcharge per pallet.'
  },
  new List<Object>{
    '\u6771\u4EAC Service Visit',
    'ODD-012',
    980.00,
    'On-site service visit, Tokyo region.'
  },
  new List<Object>{
    '\u062E\u062F\u0645\u0629 \u0627\u0644\u062F\u0639\u0645',
    'ODD-013',
    610.00,
    'Arabic-language support session.'
  },
  new List<Object>{
    'Extended Warranty (36 months, parts, labour, accidental damage and out-of-hours call-outs)',
    'ODD-014',
    2750.00,
    'Long product name to test wrapping in narrow table columns.'
  },
  new List<Object>{
    'Gift Card',
    'ODD-015',
    25.00,
    null
  }
};

Map<String, Product2> productsByCode = new Map<String, Product2>();
for (Product2 p : [
  SELECT Id, Name, ProductCode
  FROM Product2
  WHERE Name LIKE '[OD Demo]%'
]) {
  productsByCode.put(p.ProductCode, p);
}
List<Product2> newProducts = new List<Product2>();
for (List<Object> d : productDefs) {
  String code = (String) d[1];
  if (!productsByCode.containsKey(code)) {
    newProducts.add(
      new Product2(
        Name = PFX + (String) d[0],
        ProductCode = code,
        Description = (String) d[3],
        IsActive = true
      )
    );
  }
}
if (!newProducts.isEmpty()) {
  insert newProducts;
  for (Product2 p : newProducts) {
    productsByCode.put(p.ProductCode, p);
  }
}

Map<Id, PricebookEntry> pbeByProduct = new Map<Id, PricebookEntry>();
for (PricebookEntry e : [
  SELECT Id, Product2Id, UnitPrice, IsActive
  FROM PricebookEntry
  WHERE Pricebook2Id = :stdPb.Id AND Product2.Name LIKE '[OD Demo]%'
]) {
  pbeByProduct.put(e.Product2Id, e);
}
List<PricebookEntry> newPbes = new List<PricebookEntry>();
for (List<Object> d : productDefs) {
  Product2 p = productsByCode.get((String) d[1]);
  if (!pbeByProduct.containsKey(p.Id)) {
    newPbes.add(
      new PricebookEntry(
        Pricebook2Id = stdPb.Id,
        Product2Id = p.Id,
        UnitPrice = (Decimal) d[2],
        IsActive = true
      )
    );
  }
}
if (!newPbes.isEmpty()) {
  insert newPbes;
  for (PricebookEntry e : newPbes) {
    pbeByProduct.put(e.Product2Id, e);
  }
}
// Ordered entries, same order as productDefs, used to spread line items over products.
List<PricebookEntry> pbes = new List<PricebookEntry>();
for (List<Object> d : productDefs) {
  pbes.add(pbeByProduct.get(productsByCode.get((String) d[1]).Id));
}

// ---------- 3. accounts ----------
// Name, street, city, state, postcode, country, phone, industry
List<List<String>> accountDefs = new List<List<String>>{
  new List<String>{
    'Acme Corporation Ltd',
    '12 Market Street',
    'Manchester',
    'Greater Manchester',
    'M1 1AA',
    'United Kingdom',
    '+44 161 555 0100',
    'Manufacturing'
  },
  new List<String>{
    'Zo\u00EB & Partners',
    '4 Rue de la Paix',
    'Paris',
    '\u00CEle-de-France',
    '75002',
    'France',
    '+33 1 55 55 01 02',
    'Consulting'
  },
  new List<String>{
    '\u00C6r\u00F8sk\u00F8bing Handel ApS',
    'Havnegade 7',
    '\u00C6r\u00F8sk\u00F8bing',
    'Syddanmark',
    '5970',
    'Denmark',
    '+45 55 55 01 03',
    'Retail'
  },
  new List<String>{
    '\u6771\u4EAC Trading KK',
    '1-1 Marunouchi, Chiyoda-ku',
    '\u6771\u4EAC',
    '\u6771\u4EAC\u90FD',
    '100-0005',
    'Japan',
    '+81 3 5555 0104',
    'Other'
  },
  new List<String>{
    '\u0634\u0631\u0643\u0629 \u0627\u0644\u0646\u0648\u0631 \u0644\u0644\u062A\u062C\u0627\u0631\u0629',
    'Sheikh Zayed Road',
    'Dubai',
    'Dubai',
    '00000',
    'United Arab Emirates',
    '+971 4 555 0105',
    'Other'
  },
  new List<String>{
    'M\u00FCller & S\u00F6hne GmbH',
    'Hauptstra\u00DFe 21',
    'M\u00FCnchen',
    'Bayern',
    '80331',
    'Germany',
    '+49 89 5555 0106',
    'Engineering'
  },
  new List<String>{
    'S\u00E3o Paulo Caf\u00E9 Ltda',
    'Av. Paulista 1000',
    'S\u00E3o Paulo',
    'SP',
    '01310-100',
    'Brazil',
    '+55 11 5555 0107',
    'Food & Beverage'
  },
  new List<String>{
    'O\'Brien & Daughters (Pty) Ltd',
    '88 Queen Street',
    'Auckland',
    'Auckland',
    '1010',
    'New Zealand',
    '+64 9 555 0108',
    'Agriculture'
  },
  new List<String>{
    'Northern Lights Renewable Energy Infrastructure Holdings International Limited',
    'Unit 14, Harbourside Business Park, Aberdeen Road',
    'Aberdeen',
    'Aberdeenshire',
    'AB11 5QA',
    'United Kingdom',
    '+44 1224 555 0109',
    'Energy'
  },
  new List<String>{
    'Lakeside Dental Practice',
    '3300 Lakeshore Drive',
    'Chicago',
    'IL',
    '60611',
    'United States',
    '(312) 555-0110',
    'Healthcare'
  },
  // No address and no phone: tests blank and null handling in address blocks.
  new List<String>{
    'No Address Ltd',
    null,
    null,
    null,
    null,
    null,
    null,
    null
  }
};

Map<String, Account> accountsByName = new Map<String, Account>();
for (Account a : [
  SELECT Id, Name
  FROM Account
  WHERE Name LIKE '[OD Demo]%'
]) {
  accountsByName.put(a.Name, a);
}
List<Account> newAccounts = new List<Account>();
for (List<String> d : accountDefs) {
  String fullName = PFX + d[0];
  if (!accountsByName.containsKey(fullName)) {
    newAccounts.add(
      new Account(
        Name = fullName,
        BillingStreet = d[1],
        BillingCity = d[2],
        BillingState = d[3],
        BillingPostalCode = d[4],
        BillingCountry = d[5],
        ShippingStreet = d[1],
        ShippingCity = d[2],
        ShippingState = d[3],
        ShippingPostalCode = d[4],
        ShippingCountry = d[5],
        Phone = d[6],
        Industry = d[7],
        Website = d[1] == null ? null : 'https://example.com',
        Description = 'Demo account for Open Documents samples.'
      )
    );
  }
}
if (!newAccounts.isEmpty()) {
  // Some orgs restrict Industry with a validation rule; retry those rows with 'Other'.
  Database.SaveResult[] firstTry = Database.insert(newAccounts, false);
  List<Account> retry = new List<Account>();
  for (Integer i = 0; i < firstTry.size(); i++) {
    if (!firstTry[i].isSuccess()) {
      Account copy = newAccounts[i].clone(false, true);
      copy.Industry = 'Other';
      retry.add(copy);
      newAccounts[i] = copy;
    }
  }
  if (!retry.isEmpty()) {
    insert retry;
  }
  for (Account a : newAccounts) {
    accountsByName.put(a.Name, a);
  }
}
List<Account> accounts = new List<Account>();
for (List<String> d : accountDefs) {
  accounts.add(accountsByName.get(PFX + d[0]));
}

// ---------- 4. contacts ----------
// Salutation, first, last, title, account index (into accountDefs)
List<List<Object>> contactDefs = new List<List<Object>>{
  new List<Object>{ 'Ms.', 'Alice', 'Harper', 'Procurement Manager', 0 },
  new List<Object>{ 'Mr.', 'Ben', 'Okafor', 'Finance Director', 0 },
  new List<Object>{ 'Dr.', 'Zo\u00EB', 'Lef\u00E8vre', 'Managing Partner', 1 },
  new List<Object>{ 'Mr.', 'S\u00F8ren', 'J\u00F8rgensen', 'Owner', 2 },
  new List<Object>{
    null,
    '\u592A\u90CE',
    '\u5C71\u7530',
    'Purchasing Lead',
    3
  },
  new List<Object>{
    null,
    '\u0645\u062D\u0645\u062F',
    '\u0627\u0644\u0646\u0648\u0631',
    'General Manager',
    4
  },
  new List<Object>{ 'Ms.', 'Greta', 'M\u00FCller', 'CEO', 5 },
  new List<Object>{ 'Ms.', 'Lu\u00EDsa', 'Fern\u00E1ndez', 'Operations', 6 },
  new List<Object>{
    'Mrs.',
    'Siobh\u00E1n',
    'O\'Brien',
    'Director',
    7
  },
  new List<Object>{
    'Mr.',
    'Maximilian',
    'Featherstonehaugh-Cholmondeley',
    'Head of Group Procurement and Strategic Sourcing',
    8
  },
  new List<Object>{ 'Dr.', 'Priya', 'Raman', 'Practice Manager', 9 },
  // Contact with no title and no first name.
  new List<Object>{ null, null, 'Madison', null, 10 }
};
Set<String> existingContactKeys = new Set<String>();
for (Contact c : [
  SELECT AccountId, FirstName, LastName
  FROM Contact
  WHERE Account.Name LIKE '[OD Demo]%'
]) {
  existingContactKeys.add(c.AccountId + '|' + c.FirstName + '|' + c.LastName);
}
List<Contact> newContacts = new List<Contact>();
for (List<Object> d : contactDefs) {
  Account acc = accounts[(Integer) d[4]];
  String first = (String) d[1];
  String last = (String) d[2];
  if (!existingContactKeys.contains(acc.Id + '|' + first + '|' + last)) {
    newContacts.add(
      new Contact(
        AccountId = acc.Id,
        Salutation = (String) d[0],
        FirstName = first,
        LastName = last,
        Title = (String) d[3],
        Email = 'od.demo.' + String.valueOf(newContacts.size()) + '@example.com',
        Phone = '+1 555 010 ' + String.valueOf(newContacts.size() + 10),
        MailingStreet = acc.BillingStreet,
        MailingCity = acc.BillingCity,
        MailingState = acc.BillingState,
        MailingPostalCode = acc.BillingPostalCode,
        MailingCountry = acc.BillingCountry,
        Description = '[OD Demo] seed contact'
      )
    );
  }
}
if (!newContacts.isEmpty()) {
  insert newContacts;
}
Map<String, Contact> contactsByKey = new Map<String, Contact>();
for (Contact c : [
  SELECT Id, AccountId, FirstName, LastName
  FROM Contact
  WHERE Account.Name LIKE '[OD Demo]%'
]) {
  contactsByKey.put(c.FirstName + '|' + c.LastName, c);
}

// ---------- 5. opportunities ----------
Date today = Date.today();
String longText =
  'This paragraph is deliberately long so that a template has to wrap and paginate it. '.repeat(12) +
  '\n\n' +
  'Second paragraph with a veryveryveryveryveryveryveryveryverylongunbrokenwordthatcannotwrapnaturally. '.repeat(8);

// Name suffix, account index, stage, close-date offset in days, description
List<List<Object>> oppDefs = new List<List<Object>>{
  new List<Object>{
    'Quote 1 line',
    0,
    'Proposal/Price Quote',
    30,
    'Single line item quote.'
  },
  new List<Object>{
    'Quote 5 lines',
    1,
    'Proposal/Price Quote',
    30,
    'Typical small quote.'
  },
  new List<Object>{
    'Quote 25 lines',
    2,
    'Negotiation/Review',
    45,
    'Quote that runs to about three pages.'
  },
  new List<Object>{
    'Quote 150 lines',
    4,
    'Negotiation/Review',
    50,
    'Ten-page quote, used for the 10-page latency benchmark.'
  },
  new List<Object>{
    'Quote 200 lines',
    3,
    'Negotiation/Review',
    60,
    'Large quote, about 13 pages.'
  },
  new List<Object>{
    'Quote 1000 lines',
    5,
    'Proposal/Price Quote',
    90,
    'Stress quote with 1,000 line items, about 60 pages.'
  },
  new List<Object>{
    'Annual renewal',
    0,
    'Closed Won',
    -20,
    'Renewal closed last month.'
  },
  new List<Object>{
    'Expansion - second site',
    6,
    'Qualification',
    120,
    longText
  },
  new List<Object>{
    'Lost to competitor',
    7,
    'Closed Lost',
    -45,
    'Lost on price.'
  },
  new List<Object>{
    'Long account name deal',
    8,
    'Prospecting',
    150,
    'The account name is very long; tests header and address wrapping.'
  },
  new List<Object>{
    'No address account',
    10,
    'Value Proposition',
    75,
    null
  },
  // Edge cases. Amount comes from line items, so "No amount" has none.
  new List<Object>{ 'No amount', 9, 'Prospecting', 200, null },
  new List<Object>{
    'Zero value',
    4,
    'Prospecting',
    200,
    'One free line item (price 0).'
  },
  new List<Object>{
    'Credit note (negative)',
    1,
    'Proposal/Price Quote',
    10,
    'Contains a negative line.'
  },
  new List<Object>{
    'Edge cases <b>&amp;</b> "quotes" \'apos\' Zo\u00EB',
    1,
    'Negotiation/Review',
    5,
    // Unsafe markup for {{{Description}}} sanitising tests; also a rich-text-like fragment.
    '<p><b>Bold</b> and <i>italic</i> text.</p><script>alert(1)</script>' +
    '<img src="x" onerror="alert(2)"><a href="javascript:alert(3)" onclick="alert(4)">link</a>' +
    '<ul><li>One</li><li>Two</li></ul>' +
    '<p>RTL: \u0645\u0631\u062D\u0628\u0627 \u0628\u0627\u0644\u0639\u0627\u0644\u0645 &amp; unicode \u6771\u4EAC</p>'
  }
};

Map<String, Opportunity> oppsByName = new Map<String, Opportunity>();
for (Opportunity o : [
  SELECT Id, Name
  FROM Opportunity
  WHERE Name LIKE '[OD Demo]%'
]) {
  oppsByName.put(o.Name, o);
}
List<Opportunity> newOpps = new List<Opportunity>();
for (List<Object> d : oppDefs) {
  String fullName = PFX + (String) d[0];
  if (!oppsByName.containsKey(fullName)) {
    newOpps.add(
      new Opportunity(
        Name = fullName,
        AccountId = accounts[(Integer) d[1]].Id,
        StageName = (String) d[2],
        CloseDate = today.addDays((Integer) d[3]),
        Pricebook2Id = stdPb.Id,
        Description = (String) d[4],
        NextStep = ((String) d[0]).startsWith('Quote') ? 'Send quote' : null
      )
    );
  }
}
if (!newOpps.isEmpty()) {
  insert newOpps;
  for (Opportunity o : newOpps) {
    oppsByName.put(o.Name, o);
  }
}

// ---------- 6. line items ----------
// Target line count per opportunity name suffix.
Map<String, Integer> targetLines = new Map<String, Integer>{
  'Quote 1 line' => 1,
  'Quote 5 lines' => 5,
  'Quote 25 lines' => 25,
  'Quote 150 lines' => 150,
  'Quote 200 lines' => 200,
  'Quote 1000 lines' => 1000,
  'Annual renewal' => 3,
  'Expansion - second site' => 6,
  'Lost to competitor' => 2,
  'Long account name deal' => 4,
  'No address account' => 2,
  'Zero value' => 1,
  'Credit note (negative)' => 3,
  'Edge cases <b>&amp;</b> "quotes" \'apos\' Zo\u00EB' => 4
};
Map<Id, Integer> existingLines = new Map<Id, Integer>();
for (AggregateResult ar : [
  SELECT OpportunityId oid, COUNT(Id) c
  FROM OpportunityLineItem
  WHERE Opportunity.Name LIKE '[OD Demo]%'
  GROUP BY OpportunityId
]) {
  existingLines.put((Id) ar.get('oid'), (Integer) ar.get('c'));
}

List<String> lineNotes = new List<String>{
  null,
  'Includes setup and configuration.',
  'Billed annually in advance.',
  'Quantity discount applied.',
  'Supplied with 24-month manufacturer warranty, subject to the standard terms and conditions of sale that accompany this document.'
};

List<OpportunityLineItem> pending = new List<OpportunityLineItem>();
for (String suffix : targetLines.keySet()) {
  Opportunity opp = oppsByName.get(PFX + suffix);
  Integer have = existingLines.containsKey(opp.Id)
    ? existingLines.get(opp.Id)
    : 0;
  Integer want = targetLines.get(suffix);
  for (Integer i = have; i < want; i++) {
    PricebookEntry pbe = pbes[Math.mod(i, pbes.size())];
    OpportunityLineItem li = new OpportunityLineItem(
      OpportunityId = opp.Id,
      PricebookEntryId = pbe.Id,
      Quantity = Math.mod(i, 7) + 1,
      UnitPrice = pbe.UnitPrice,
      Description = lineNotes[Math.mod(i, lineNotes.size())]
    );
    // Edge cases per opportunity.
    if (suffix == 'Zero value') {
      li.UnitPrice = 0;
      li.Quantity = 1;
      li.Description = 'Free of charge';
    } else if (suffix == 'Credit note (negative)' && i == 2) {
      li.UnitPrice = -250.00;
      li.Quantity = 1;
      li.Description = 'Goodwill credit';
    } else if (suffix == 'Quote 25 lines' && i == 3) {
      li.Description = longText.left(255); // line Description is limited to 255 characters
    } else if (suffix.startsWith('Edge cases') && i == 1) {
      li.Description =
        'Pneumonoultramicroscopicsilicovolcanoconiosis' +
        'Supercalifragilisticexpialidocious'.repeat(4) +
        ' <not-a-tag> & "quoted"';
    }
    pending.add(li);
  }
}
Integer lineCount = 0;
for (Integer offset = 0; offset < pending.size(); offset += chunkSize) {
  List<OpportunityLineItem> chunk = new List<OpportunityLineItem>();
  for (Integer j = offset; j < Math.min(offset + chunkSize, pending.size()); j++) {
    chunk.add(pending[j]);
  }
  insert chunk;
  lineCount += chunk.size();
}

// Contact roles on the edge-case opportunity (exercises a second child relationship).
Opportunity edgeOpp = oppsByName.get(
  PFX + 'Edge cases <b>&amp;</b> "quotes" \'apos\' Zo\u00EB'
);
if (
  [SELECT COUNT() FROM OpportunityContactRole WHERE OpportunityId = :edgeOpp.Id] ==
  0
) {
  List<OpportunityContactRole> roles = new List<OpportunityContactRole>();
  Contact c1 = contactsByKey.get('Zo\u00EB|Lef\u00E8vre');
  Contact c2 = contactsByKey.get('Alice|Harper');
  if (c1 != null) {
    roles.add(
      new OpportunityContactRole(
        OpportunityId = edgeOpp.Id,
        ContactId = c1.Id,
        Role = 'Decision Maker',
        IsPrimary = true
      )
    );
  }
  if (c2 != null) {
    roles.add(
      new OpportunityContactRole(
        OpportunityId = edgeOpp.Id,
        ContactId = c2.Id,
        Role = 'Influencer'
      )
    );
  }
  if (!roles.isEmpty()) {
    insert roles;
  }
}

// ---------- 7. cases + comments ----------
// Subject, account index, contact key, status, priority, origin, description
List<List<Object>> caseDefs = new List<List<Object>>{
  new List<Object>{
    'Cannot log in after password reset',
    0,
    'Alice|Harper',
    'New',
    'High',
    'Email',
    'User reports the reset link expires immediately.'
  },
  new List<Object>{
    'Invoice shows wrong VAT rate',
    1,
    'Zo\u00EB|Lef\u00E8vre',
    'Working',
    'Medium',
    'Phone',
    'The VAT line shows 20% but the customer is exempt.'
  },
  new List<Object>{
    'Broken characters in exported PDF (\u00C6r\u00F8sk\u00F8bing)',
    2,
    'S\u00F8ren|J\u00F8rgensen',
    'Escalated',
    'High',
    'Web',
    'Accented letters are replaced by boxes in the PDF export.'
  },
  new List<Object>{
    'Close date missing on imported opportunities',
    3,
    null,
    'New',
    'Low',
    'Web',
    null
  },
  new List<Object>{
    'Long description case',
    4,
    null,
    'Working',
    'Medium',
    'Email',
    longText
  },
  new List<Object>{
    'Resolved: duplicate contact merge',
    5,
    'Greta|M\u00FCller',
    'Closed',
    'Low',
    'Phone',
    'Duplicates merged on request.'
  },
  new List<Object>{
    'Case with no comments',
    6,
    null,
    'New',
    'Medium',
    'Web',
    'No comments on this one, to test the empty list.'
  }
};
Map<String, Case> casesBySubject = new Map<String, Case>();
for (Case c : [
  SELECT Id, Subject
  FROM Case
  WHERE Subject LIKE '[OD Demo]%'
]) {
  casesBySubject.put(c.Subject, c);
}
List<Case> newCases = new List<Case>();
for (List<Object> d : caseDefs) {
  String subj = PFX + (String) d[0];
  if (!casesBySubject.containsKey(subj)) {
    Contact con = d[2] == null ? null : contactsByKey.get((String) d[2]);
    newCases.add(
      new Case(
        Subject = subj,
        AccountId = accounts[(Integer) d[1]].Id,
        ContactId = con == null ? null : con.Id,
        Status = (String) d[3],
        Priority = (String) d[4],
        Origin = (String) d[5],
        Description = (String) d[6]
      )
    );
  }
}
if (!newCases.isEmpty()) {
  insert newCases;
  List<CaseComment> comments = new List<CaseComment>();
  for (Case c : newCases) {
    if (c.Subject.contains('no comments')) {
      continue;
    }
    comments.add(
      new CaseComment(
        ParentId = c.Id,
        CommentBody = 'Thanks for getting in touch. We are looking into this.',
        IsPublished = true
      )
    );
    comments.add(
      new CaseComment(
        ParentId = c.Id,
        CommentBody = 'Internal: reproduced on the test org.\nSecond line of an internal note.',
        IsPublished = false
      )
    );
    comments.add(
      new CaseComment(
        ParentId = c.Id,
        CommentBody = c.Subject.contains('Long description')
          ? longText
          : 'Update sent to the customer with the workaround. Zo\u00EB confirmed it works.',
        IsPublished = true
      )
    );
  }
  insert comments;
}

System.debug(
  LoggingLevel.INFO,
  'OD_SEED done: accounts=' +
    accounts.size() +
    ' contacts=' +
    contactDefs.size() +
    ' products=' +
    productDefs.size() +
    ' opportunities=' +
    oppDefs.size() +
    ' newLineItems=' +
    lineCount +
    ' newCases=' +
    newCases.size() +
    ' cpuMs=' +
    Limits.getCpuTime() +
    ' dml=' +
    Limits.getDmlStatements() +
    ' dmlRows=' +
    Limits.getDmlRows()
);
