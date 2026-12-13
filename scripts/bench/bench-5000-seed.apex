// Creates "[OD Demo] Quote 5000 lines" (5,000 line items) for the large-document check.
// Needs scripts/seed/seed-demo-data.apex first (demo products in the standard price book).
// Idempotent: tops the line items up to 5,000.
List<Opportunity> opps = [SELECT Id FROM Opportunity WHERE Name = '[OD Demo] Quote 5000 lines' LIMIT 1];
Opportunity o;
if (opps.isEmpty()) {
  Account a = [SELECT Id FROM Account WHERE Name LIKE '[OD Demo]%' AND BillingCity != null ORDER BY Name LIMIT 1];
  o = new Opportunity(
    Name = '[OD Demo] Quote 5000 lines',
    AccountId = a.Id,
    StageName = 'Proposal/Price Quote',
    CloseDate = Date.today().addDays(60),
    Description = 'Stress quote with 5,000 line items.'
  );
  insert o;
} else {
  o = opps[0];
}
List<PricebookEntry> entries = [
  SELECT Id, UnitPrice FROM PricebookEntry
  WHERE Pricebook2.IsStandard = true AND Product2.Name LIKE '[OD Demo]%' AND IsActive = true
  ORDER BY Product2.Name
];
Integer existing = [SELECT COUNT() FROM OpportunityLineItem WHERE OpportunityId = :o.Id];
List<OpportunityLineItem> lines = new List<OpportunityLineItem>();
for (Integer i = existing; i < 5000; i++) {
  PricebookEntry e = entries[Math.mod(i, entries.size())];
  lines.add(
    new OpportunityLineItem(
      OpportunityId = o.Id,
      PricebookEntryId = e.Id,
      Quantity = Math.mod(i, 9) + 1,
      UnitPrice = e.UnitPrice,
      Description = 'Line ' + (i + 1) + ' of 5,000.'
    )
  );
}
insert lines;
System.debug('OD_SEED lines=' + (existing + lines.size()));
