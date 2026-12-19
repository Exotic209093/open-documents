// Creates an Account and an Opportunity with three line items, so a fresh org has "an Opportunity
// with line items" for the time-to-first-document benchmark (docs/benchmarks.md, metric 1; issue
// #39). Run it before the stopwatch starts: a real org already has this data. The Opportunity gets
// a name of its own, because sample data has Opportunities that share a name. Prints the Id and
// Name as JSON after an OD_BENCH marker.
Id standardBook = [SELECT Id FROM Pricebook2 WHERE IsStandard = TRUE LIMIT 1]
.Id;
String stamp = Datetime.now().formatGmt('yyyyMMddHHmmss');
Account account = new Account(Name = 'First Document Bench ' + stamp);
insert account;
Opportunity opp = new Opportunity(
  Name = 'First Document Bench ' + stamp,
  AccountId = account.Id,
  StageName = 'Prospecting',
  CloseDate = Date.today().addDays(30),
  Pricebook2Id = standardBook
);
insert opp;
List<Product2> products = new List<Product2>();
for (Integer i = 1; i <= 3; i++) {
  products.add(
    new Product2(
      Name = 'Bench Product ' + i,
      ProductCode = 'BENCH-' + stamp + '-' + i,
      IsActive = true
    )
  );
}
insert products;
List<PricebookEntry> entries = new List<PricebookEntry>();
for (Product2 product : products) {
  entries.add(
    new PricebookEntry(
      Pricebook2Id = standardBook,
      Product2Id = product.Id,
      UnitPrice = 100,
      IsActive = true
    )
  );
}
insert entries;
List<OpportunityLineItem> lines = new List<OpportunityLineItem>();
for (Integer i = 0; i < entries.size(); i++) {
  lines.add(
    new OpportunityLineItem(
      OpportunityId = opp.Id,
      PricebookEntryId = entries[i].Id,
      Quantity = i + 1,
      UnitPrice = 100
    )
  );
}
insert lines;
System.debug(
  'OD_BENCH ' +
  JSON.serialize(new Map<String, Object>{ 'id' => opp.Id, 'name' => opp.Name })
);
