// Creates "[OD Demo] Quote <TARGET> lines" and tops its line items up towards TARGET, at most
// PER_RUN per transaction (5,000 in one transaction passed the CPU limit). Run it until OD_SEED reports TARGET
// lines; scripts/bench/bench-max-lines.mjs --seed does that.
// Needs scripts/seed/seed-demo-data.apex first (demo products in the standard price book).
final Integer TARGET = 10000;
final Integer PER_RUN = 2000;

String name = '[OD Demo] Quote ' + TARGET + ' lines';
List<Opportunity> opps = [
  SELECT Id
  FROM Opportunity
  WHERE Name = :name
  LIMIT 1
];
Opportunity o;
if (opps.isEmpty()) {
  Account a = [
    SELECT Id
    FROM Account
    WHERE Name LIKE '[OD Demo]%' AND BillingCity != NULL
    ORDER BY Name
    LIMIT 1
  ];
  o = new Opportunity(
    Name = name,
    AccountId = a.Id,
    StageName = 'Proposal/Price Quote',
    CloseDate = Date.today().addDays(60),
    Description = 'Stress quote with ' + TARGET.format() + ' line items.'
  );
  insert o;
} else {
  o = opps[0];
}
List<PricebookEntry> entries = [
  SELECT Id, UnitPrice
  FROM PricebookEntry
  WHERE
    Pricebook2.IsStandard = TRUE
    AND Product2.Name LIKE '[OD Demo]%'
    AND IsActive = TRUE
  ORDER BY Product2.Name
];
Integer existing = [
  SELECT COUNT()
  FROM OpportunityLineItem
  WHERE OpportunityId = :o.Id
];
List<OpportunityLineItem> lines = new List<OpportunityLineItem>();
for (Integer i = existing; i < TARGET && lines.size() < PER_RUN; i++) {
  PricebookEntry e = entries[Math.mod(i, entries.size())];
  lines.add(
    new OpportunityLineItem(
      OpportunityId = o.Id,
      PricebookEntryId = e.Id,
      Quantity = Math.mod(i, 9) + 1,
      UnitPrice = e.UnitPrice,
      Description = 'Line ' + (i + 1) + ' of ' + TARGET.format() + '.'
    )
  );
}
insert lines;
System.debug(
  'OD_SEED ' +
  JSON.serialize(
    new Map<String, Object>{
      'lines' => existing + lines.size(),
      'target' => TARGET
    }
  )
);
