// Metric 7, native path (docs/benchmarks.md): generate a document with the native renderer through
// ODGenerateController.generateNative, the method the Generate button calls, and count the callouts
// the transaction made. Pass: 0 callouts. scripts/bench/bench-network.mjs runs this file and also
// reads "Number of callouts" from the log's cumulative limit usage; it can be run on its own too:
//
//   sf apex run --target-org <alias> --file scripts/bench/bench-network-native.apex
//
// Prints one OD_NET line. Edit RECORD_NAME and TEMPLATE_NAME, or let bench-network.mjs set them.
String RECORD_NAME = '[OD Demo] Quote 25 lines';
String TEMPLATE_NAME = 'Opportunity Quote';

Opportunity opp = [
  SELECT Id
  FROM Opportunity
  WHERE Name = :RECORD_NAME
  WITH USER_MODE
  LIMIT 1
];
Document_Template__c t = [
  SELECT Id
  FROM Document_Template__c
  WHERE Name = :TEMPLATE_NAME
  WITH USER_MODE
  LIMIT 1
];

Integer calloutsBefore = Limits.getCallouts();
Long wall0 = System.currentTimeMillis();
ODGenerateController.CompleteResult res = ODGenerateController.generateNative(
  t.Id,
  opp.Id
);
Long wall = System.currentTimeMillis() - wall0;
Integer callouts = Limits.getCallouts() - calloutsBefore;

Document_Generation__c g = [
  SELECT Status__c, Renderer__c
  FROM Document_Generation__c
  WHERE Id = :res.generationId
  WITH USER_MODE
];
Integer bytes = [
  SELECT ContentSize
  FROM ContentVersion
  WHERE Id = :res.contentVersionId
  WITH USER_MODE
]
.ContentSize;
System.debug(
  LoggingLevel.ERROR,
  'OD_NET ' +
  JSON.serialize(
    new Map<String, Object>{
      'record' => RECORD_NAME,
      'status' => g.Status__c,
      'renderer' => g.Renderer__c,
      'callouts' => callouts,
      'calloutsInTransaction' => Limits.getCallouts(),
      'wallMs' => wall,
      'pdfBytes' => bytes
    }
  )
);
