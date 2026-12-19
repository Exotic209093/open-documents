// Removes everything created by seed-demo-data.apex: all records keyed on the "[OD Demo]" prefix,
// and the generation log rows from seed-generations.apex (Job_Id__c 'od-demo').
//
//   sf apex run --file scripts/seed/cleanup-demo-data.apex --target-org <alias>
//
// Safe to re-run. Only records whose name or subject starts with "[OD Demo]" (and the
// contacts under those accounts) and generations with Job_Id__c 'od-demo' are touched. The standard price book stays active.

// Demo generation log rows from seed-generations.apex
List<Document_Generation__c> generations = [
  SELECT Id
  FROM Document_Generation__c
  WHERE Job_Id__c = 'od-demo'
];
delete generations;

// Cases (comments go with them)
List<Case> cases = [SELECT Id FROM Case WHERE Subject LIKE '[OD Demo]%'];
delete cases;

// Opportunities (line items and contact roles go with them)
List<Opportunity> opps = [
  SELECT Id
  FROM Opportunity
  WHERE Name LIKE '[OD Demo]%'
];
delete opps;
if (!opps.isEmpty()) {
  Database.emptyRecycleBin(opps);
}

// Contacts under demo accounts, then the accounts
List<Contact> contacts = [
  SELECT Id
  FROM Contact
  WHERE Account.Name LIKE '[OD Demo]%'
];
delete contacts;
List<Account> accounts = [SELECT Id FROM Account WHERE Name LIKE '[OD Demo]%'];
delete accounts;

// Products (their standard price book entries go with them). A product still referenced
// elsewhere cannot be deleted; deactivate it instead and report it.
List<Product2> products = [
  SELECT Id, Name
  FROM Product2
  WHERE Name LIKE '[OD Demo]%'
];
Integer deletedProducts = 0;
Integer deactivatedProducts = 0;
for (Product2 p : products) {
  Database.DeleteResult dr = Database.delete(p, false);
  if (dr.isSuccess()) {
    deletedProducts++;
  } else {
    p.IsActive = false;
    Database.update(p, false);
    deactivatedProducts++;
  }
}

System.debug(
  LoggingLevel.INFO,
  'OD_CLEANUP done: generations=' +
    generations.size() +
    ' cases=' +
    cases.size() +
    ' opportunities=' +
    opps.size() +
    ' contacts=' +
    contacts.size() +
    ' accounts=' +
    accounts.size() +
    ' productsDeleted=' +
    deletedProducts +
    ' productsDeactivated=' +
    deactivatedProducts +
    ' cpuMs=' +
    Limits.getCpuTime()
);
