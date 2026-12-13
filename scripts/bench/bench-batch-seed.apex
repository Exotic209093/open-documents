// Seeds 1,000 Contacts under one demo Account for the batch throughput benchmark
// (scripts/bench/bench-batch-run.apex). Idempotent: tops up to 1,000.
Account a;
List<Account> accounts = [SELECT Id FROM Account WHERE Name = '[OD Demo] Batch Benchmark' LIMIT 1];
if (accounts.isEmpty()) {
  a = new Account(Name = '[OD Demo] Batch Benchmark', BillingCity = 'Leeds', BillingCountry = 'United Kingdom', Industry = 'Other');
  insert a;
} else {
  a = accounts[0];
}
Integer existing = [SELECT COUNT() FROM Contact WHERE AccountId = :a.Id];
List<Contact> cs = new List<Contact>();
for (Integer i = existing; i < 1000; i++) {
  cs.add(
    new Contact(
      AccountId = a.Id,
      FirstName = 'Batch',
      LastName = '[OD Demo] Contact ' + String.valueOf(i + 1).leftPad(4, '0'),
      Email = 'batch' + (i + 1) + '@example.com',
      MailingCity = 'Leeds',
      MailingCountry = 'United Kingdom'
    )
  );
}
insert cs;
System.debug('OD_SEED contacts=' + (existing + cs.size()));
