// Prints whether the fields the Shield check relies on are encrypted in this org.
for (
  String spec : new List<String>{
    'Account.Name',
    'Contact.Email',
    'Contact.LastName',
    'Opportunity.Description',
    'Case.Subject'
  }
) {
  List<String> parts = spec.split('\\.');
  Schema.DescribeFieldResult d = Schema.getGlobalDescribe()
    .get(parts[0])
    .getDescribe()
    .fields.getMap()
    .get(parts[1])
    .getDescribe();
  System.debug(
    LoggingLevel.ERROR,
    'OD_SHIELD ' +
      spec +
      ' encrypted=' +
      d.isEncrypted() +
      ' filterable=' +
      d.isFilterable() +
      ' sortable=' +
      d.isSortable()
  );
}
