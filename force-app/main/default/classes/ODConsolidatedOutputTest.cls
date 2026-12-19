@IsTest
private class ODConsolidatedOutputTest {
  private static List<Id> idsOf(List<SObject> records) {
    List<Id> ids = new List<Id>();
    for (SObject r : records) {
      ids.add(r.Id);
    }
    return ids;
  }

  private static Document_Generation__c consolidated(String format) {
    return [
      SELECT
        Status__c,
        Record_Count__c,
        Output_File_Id__c,
        Error__c,
        Record_Id__c,
        Renderer__c,
        Template_Version__c
      FROM Document_Generation__c
      WHERE Record_Count__c != NULL AND Output_Format__c = :format
    ];
  }

  private static ContentVersion fileOf(Document_Generation__c g) {
    return [
      SELECT Id, Title, PathOnClient, FileExtension, VersionData, ContentSize
      FROM ContentVersion
      WHERE ContentDocumentId = :g.Output_File_Id__c AND IsLatest = TRUE
    ];
  }

  /** True when the bytes start with %PDF (they are binary, so compare as hex). */
  private static Boolean isPdf(Blob data) {
    return EncodingUtil.convertToHex(data).startsWith('25504446');
  }

  private static Map<String, Blob> unzip(Blob archive) {
    Compression.ZipReader reader = new Compression.ZipReader(archive);
    Map<String, Blob> out = new Map<String, Blob>();
    for (Compression.ZipEntry e : reader.getEntries()) {
      out.put(e.getName(), reader.extract(e));
    }
    return out;
  }

  @IsTest
  static void batchBuildsZipAndCombinedPdf() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      Document_Template__c t = ODTestFactory.template(
        'Statement',
        'Account',
        '<div class="od-footer">Page <span class="od-page"></span></div><p>{{Name}}</p>'
      );
      Account target = new Account(Name = 'Campaign holder');
      insert target;
      ODBatchGenerate.Options o = new ODBatchGenerate.Options();
      o.zip = true;
      o.combinedPdf = true;
      o.linkToId = target.Id;
      o.fileName = 'March statements';
      ODBatchGenerate job = new ODBatchGenerate(t.Id, idsOf(accs))
        .withOptions(o);
      Test.startTest();
      Database.executeBatch(job, 20);
      Test.stopTest();

      Assert.areEqual(
        3,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Record_Count__c = NULL AND Status__c = 'Succeeded'
        ]
      );
      Document_Generation__c zipRow = consolidated('ZIP');
      Assert.areEqual('Succeeded', zipRow.Status__c);
      Assert.areEqual(3, zipRow.Record_Count__c);
      Assert.isNull(zipRow.Error__c);
      Assert.areEqual(String.valueOf(target.Id), zipRow.Record_Id__c);
      Assert.areEqual(
        t.Id,
        [
          SELECT Template__c
          FROM Document_Template_Version__c
          WHERE Id = :zipRow.Template_Version__c
        ]
        .Template__c
      );
      ContentVersion zipFile = fileOf(zipRow);
      Assert.areEqual('March statements.zip', zipFile.PathOnClient);
      Assert.areEqual('March statements', zipFile.Title);
      Map<String, Blob> entries = unzip(zipFile.VersionData);
      Assert.areEqual(
        new Set<String>{ 'Bulk 0.pdf', 'Bulk 1.pdf', 'Bulk 2.pdf' },
        entries.keySet()
      );
      Assert.isTrue(
        isPdf(entries.get('Bulk 0.pdf')),
        'ZIP entries are the generated PDFs'
      );

      Document_Generation__c pdfRow = consolidated('PDF');
      Assert.areEqual('Succeeded', pdfRow.Status__c);
      Assert.areEqual(3, pdfRow.Record_Count__c);
      Assert.areEqual('Native', pdfRow.Renderer__c);
      ContentVersion pdf = fileOf(pdfRow);
      Assert.areEqual('March statements.pdf', pdf.PathOnClient);
      Assert.isTrue(isPdf(pdf.VersionData));
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM ContentDocumentLink
          WHERE
            LinkedEntityId = :target.Id
            AND ContentDocumentId = :pdfRow.Output_File_Id__c
        ],
        'Linked to the named record'
      );
    }
  }

  @IsTest
  static void partialFailureKeepsTheRestAndReportsIt() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      ODTestFactory.template('Named', 'Account', '<p>{{Name}}</p>');
      Contact wrongType = new Contact(LastName = 'Wrong');
      insert wrongType;
      ODBatchGenerate.Options o = new ODBatchGenerate.Options();
      o.zip = true;
      o.combinedPdf = true;
      ODBatchGenerate job = new ODBatchGenerate(
          'Named',
          new List<Id>{ accs[0].Id, wrongType.Id, accs[1].Id }
        )
        .withOptions(o);
      Test.startTest();
      Database.executeBatch(job, 20);
      Test.stopTest();

      for (String format : new List<String>{ 'ZIP', 'PDF' }) {
        Document_Generation__c g = consolidated(format);
        Assert.areEqual('Succeeded', g.Status__c, format);
        Assert.areEqual(2, g.Record_Count__c, format);
        Assert.areEqual(
          String.valueOf(UserInfo.getUserId()),
          g.Record_Id__c,
          'No link target: the running user'
        );
        Assert.isTrue(
          g.Error__c.startsWith('Left out 1 of 3 records: ' + wrongType.Id),
          g.Error__c
        );
        Assert.isTrue(
          g.Error__c.contains('is for Account records'),
          g.Error__c
        );
      }
      Map<String, Blob> entries = unzip(
        fileOf(consolidated('ZIP')).VersionData
      );
      Assert.areEqual(3, entries.size(), String.valueOf(entries.keySet()));
      String csv = entries.get('failures.csv').toString();
      Assert.isTrue(csv.startsWith('Record Id,Reason'), csv);
      Assert.isTrue(csv.contains(String.valueOf(wrongType.Id)), csv);
    }
  }

  @IsTest
  static void nothingSucceededLogsFailedOutputs() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTestFactory.template('Only accounts', 'Account', '<p>{{Name}}</p>');
      Contact c = new Contact(LastName = 'Wrong');
      insert c;
      ODBatchGenerate.Options o = new ODBatchGenerate.Options();
      o.zip = true;
      o.combinedPdf = true;
      Test.startTest();
      ODBatchGenerate.run(
        (Id) [SELECT Id FROM Document_Template__c LIMIT 1].Id,
        new List<Id>{ c.Id },
        5,
        o
      );
      Test.stopTest();
      Document_Generation__c zipRow = consolidated('ZIP');
      Assert.areEqual('Failed', zipRow.Status__c);
      Assert.areEqual(0, zipRow.Record_Count__c);
      Assert.isNull(zipRow.Output_File_Id__c);
      Assert.isTrue(zipRow.Error__c.startsWith('No file could be added'));
      Assert.areEqual('Failed', consolidated('PDF').Status__c);
    }
  }

  @IsTest
  static void enforcesTheRecordCap() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Id> ids = new List<Id>();
      Id fake = ODTestFactory.fakeId(Account.SObjectType);
      for (Integer i = 0; i <= ODBatchGenerate.MAX_CONSOLIDATED_RECORDS; i++) {
        ids.add(fake);
      }
      ODBatchGenerate.Options o = new ODBatchGenerate.Options();
      o.zip = true;
      try {
        ODBatchGenerate.run((Id) null, ids, 10, o);
        Assert.fail('Expected the cap to be enforced');
      } catch (ODException e) {
        Assert.isTrue(
          e.getMessage().contains('at most 500 records'),
          e.getMessage()
        );
      }
      // At the cap it is accepted; without consolidated output there is no cap.
      ids.remove(0);
      new ODBatchGenerate((Id) null, ids).withOptions(o);
      ids.add(fake);
      ids.add(fake);
      new ODBatchGenerate((Id) null, ids)
        .withOptions(new ODBatchGenerate.Options());
      // A combined PDF without a ZIP takes more: its heap and CPU budgets decide what fits.
      ODBatchGenerate.Options pdf = new ODBatchGenerate.Options();
      pdf.combinedPdf = true;
      new ODBatchGenerate((Id) null, ids).withOptions(pdf);
      // Adding the ZIP brings its cap back, and the message says what would work.
      pdf.zip = true;
      try {
        new ODBatchGenerate((Id) null, ids).withOptions(pdf);
        Assert.fail('Expected the ZIP cap to be enforced');
      } catch (ODException e) {
        Assert.areEqual(
          'A ZIP can hold at most 500 records, and this run has 502. Split the records into smaller runs, or leave the ZIP off: a combined PDF alone can hold 2,000.',
          e.getMessage()
        );
      }
      pdf.zip = false;
      while (ids.size() <= ODBatchGenerate.MAX_COMBINED_RECORDS) {
        ids.add(fake);
      }
      try {
        new ODBatchGenerate((Id) null, ids).withOptions(pdf);
        Assert.fail('Expected the combined PDF cap to be enforced');
      } catch (ODException e) {
        Assert.areEqual(
          'A combined PDF can hold at most 2,000 records, and this run has 2,001. Split the records into smaller runs.',
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void leavesOutWhatDoesNotFitTheHeapBudget() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      ODTestFactory.template('Budget', 'Account', '<p>{{Name}}</p>');
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        ODGenerationService.Request r = new ODGenerationService.Request();
        r.templateName = 'Budget';
        r.recordId = a.Id;
        reqs.add(r);
      }
      ODConsolidatedOutput.Tracker tracker = new ODConsolidatedOutput.Tracker();
      List<ODGenerationService.Result> results = ODGenerationService.generateAll(
        reqs
      );
      for (Integer i = 0; i < accs.size(); i++) {
        tracker.add(accs[i].Id, results[i]);
      }
      Integer one = [
        SELECT ContentSize
        FROM ContentVersion
        WHERE Id = :results[0].contentVersionId
      ]
      .ContentSize;
      // Room for about one file and one record body.
      Decimal free = Limits.getLimitHeapSize() - Limits.getHeapSize();
      ODConsolidatedOutput.zipHeapRatio = (one * 1.5) / free;
      ODConsolidatedOutput.htmlHeapRatio = 0.0000001;
      ODConsolidatedOutput.Request req = new ODConsolidatedOutput.Request();
      req.templateName = 'Budget';
      req.zip = true;
      req.combinedPdf = true;
      req.tracker = tracker;
      List<Id> ids = ODConsolidatedOutput.build(req);
      Assert.areEqual(2, ids.size());

      Document_Generation__c zipRow = consolidated('ZIP');
      Assert.areEqual('Succeeded', zipRow.Status__c);
      Assert.areEqual(1, zipRow.Record_Count__c);
      Assert.isTrue(
        zipRow.Error__c.contains('Left out 2 of 3') &&
        zipRow.Error__c.contains('size limit'),
        zipRow.Error__c
      );
      Document_Generation__c pdfRow = consolidated('PDF');
      Assert.areEqual('Failed', pdfRow.Status__c);
      Assert.isTrue(pdfRow.Error__c.contains('size limit'), pdfRow.Error__c);
    }
  }

  @IsTest
  static void queuedRecordsAndHostedRenderer() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      ODTestFactory.template('Hosted', 'Account', '<p>{{Name}}</p>');
      ODGenerationService.Request r = new ODGenerationService.Request();
      r.templateName = 'Hosted';
      r.recordId = accs[0].Id;
      ODGenerationService.Result done = ODGenerationService.generate(r);
      // A record ODGenerationJob finished later, one still queued, one failed in the job.
      Document_Generation__c finished = [
        SELECT Id, Output_File_Id__c
        FROM Document_Generation__c
        WHERE Id = :done.generationId
      ];
      Document_Generation__c stillQueued = new Document_Generation__c(
        Status__c = 'Queued',
        Renderer__c = 'Native'
      );
      Document_Generation__c failedLater = new Document_Generation__c(
        Status__c = 'Failed',
        Renderer__c = 'Native',
        Error__c = 'CPU time limit exceeded'
      );
      insert new List<Document_Generation__c>{ stillQueued, failedLater };
      ODConsolidatedOutput.Tracker tracker = new ODConsolidatedOutput.Tracker();
      tracker.add(accs[0].Id, queuedResult(finished.Id));
      tracker.add(accs[1].Id, queuedResult(stillQueued.Id));
      tracker.add(accs[2].Id, queuedResult(failedLater.Id));
      tracker.add(null, null);

      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODTestFactory.HostedMock mock = new ODTestFactory.HostedMock();
      Test.setMock(HttpCalloutMock.class, mock);
      ODConsolidatedOutput.Request req = new ODConsolidatedOutput.Request();
      req.templateName = 'Hosted';
      req.zip = true;
      req.combinedPdf = true;
      req.tracker = tracker;
      Test.startTest();
      ODConsolidatedOutput.build(req);
      Test.stopTest();

      Document_Generation__c pdfRow = consolidated('PDF');
      Assert.areEqual('Succeeded', pdfRow.Status__c);
      Assert.areEqual('Hosted', pdfRow.Renderer__c);
      Assert.areEqual(1, pdfRow.Record_Count__c);
      Assert.isTrue(mock.lastRequest.getBody().contains('Bulk 0'));
      Document_Generation__c zipRow = consolidated('ZIP');
      Assert.areEqual(1, zipRow.Record_Count__c);
      Assert.isTrue(
        zipRow.Error__c.contains('Still being generated') &&
          zipRow.Error__c.contains('CPU time limit exceeded') &&
          zipRow.Error__c.contains('(no record Id): No result.'),
        zipRow.Error__c
      );
    }
  }

  private static ODGenerationService.Result queuedResult(Id generationId) {
    ODGenerationService.Result r = new ODGenerationService.Result();
    r.success = true;
    r.generationId = generationId;
    r.message = 'Queued.';
    return r;
  }

  @IsTest
  static void missingTemplateFailsTheCombinedPdfOnly() {
    System.runAs(ODTestFactory.adminUser()) {
      ODConsolidatedOutput.Tracker tracker = new ODConsolidatedOutput.Tracker();
      ODGenerationService.Result bad = new ODGenerationService.Result();
      bad.success = false;
      bad.message = 'Template "Gone" was not found.';
      tracker.add(ODTestFactory.fakeId(Account.SObjectType), bad);
      ODConsolidatedOutput.Request req = new ODConsolidatedOutput.Request();
      req.templateName = 'Gone';
      req.combinedPdf = true;
      req.tracker = tracker;
      ODConsolidatedOutput.build(req);
      Document_Generation__c g = consolidated('PDF');
      Assert.areEqual('Failed', g.Status__c);
      Assert.isTrue(
        g.Error__c.startsWith('The template was not found'),
        g.Error__c
      );
      Assert.areEqual(0, ODConsolidatedOutput.build(null).size());
    }
  }

  private static final String PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  /** A tracker in which every record succeeded with the file `cvId`. */
  private static ODConsolidatedOutput.Tracker succeeded(
    List<Account> accs,
    Id cvId
  ) {
    ODConsolidatedOutput.Tracker tracker = new ODConsolidatedOutput.Tracker();
    for (Account a : accs) {
      ODGenerationService.Result r = new ODGenerationService.Result();
      r.success = true;
      r.contentVersionId = cvId;
      tracker.add(a.Id, r);
    }
    return tracker;
  }

  /** Renderer double that keeps the HTML it was given. */
  private class CaptureRenderer implements ODRenderer {
    String html;
    public Blob render(ODMergeService.MergeResult merged) {
      html = merged.html;
      return Blob.valueOf('%PDF-1.4 captured');
    }
    public String name() {
      return 'Native';
    }
  }

  @IsTest
  static void nativeCombinedPdfInlinesFilesImagesOnce() {
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion logo = new ContentVersion(
        Title = 'logo',
        PathOnClient = 'logo.png',
        VersionData = EncodingUtil.base64Decode(PNG)
      );
      insert logo;
      ODTestFactory.template(
        'Logo letter',
        'Account',
        '<p>{{image "' + logo.Id + '"}}</p><p>{{Name}}</p>'
      );
      List<Account> accs = ODTestFactory.accounts(150);
      ODConsolidatedOutput.Request req = new ODConsolidatedOutput.Request();
      req.templateName = 'Logo letter';
      req.combinedPdf = true;
      req.tracker = succeeded(accs, logo.Id);
      Test.startTest();
      Integer before = Limits.getQueries();
      ODConsolidatedOutput.build(req);
      Integer used = Limits.getQueries() - before;
      Test.stopTest();

      // One query per record would be 150 and past the limit; the image is looked up once.
      Assert.isTrue(used < 20, 'Queries used: ' + used);
      Document_Generation__c pdfRow = consolidated('PDF');
      Assert.areEqual(
        'Succeeded',
        pdfRow.Status__c,
        'Error: ' + pdfRow.Error__c
      );
      Assert.areEqual(150, pdfRow.Record_Count__c);
      Assert.areEqual('Native', pdfRow.Renderer__c);
      Assert.isTrue(isPdf(fileOf(pdfRow).VersionData));
      String html = ODConsolidatedOutput.lastCombinedHtml;
      Assert.areEqual(150, html.countMatches('data:image/png;base64,'));
      Assert.isFalse(html.contains('/sfc/servlet.shepherd/'));
    }
  }

  @IsTest
  static void combinedPdfJoinsRecordsInInputOrder() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(4);
      ODTestFactory.template('Ordered', 'Account', '<p>Name: {{Name}}</p>');
      // Given order: Bulk 3, Bulk 1, (failed), Bulk 0, Bulk 2.
      List<Account> order = new List<Account>{ accs[3], accs[1] };
      ODConsolidatedOutput.Tracker tracker = succeeded(order, accs[0].Id);
      ODGenerationService.Result bad = new ODGenerationService.Result();
      bad.success = false;
      bad.message = 'Broken';
      tracker.add(accs[2].Id, bad);
      tracker.entries.addAll(
        succeeded(new List<Account>{ accs[0], accs[2] }, accs[0].Id).entries
      );
      CaptureRenderer capture = new CaptureRenderer();
      ODConsolidatedOutput.rendererOverride = capture;
      ODConsolidatedOutput.mergeChunk = 2;
      ODConsolidatedOutput.Request req = new ODConsolidatedOutput.Request();
      req.templateName = 'Ordered';
      req.combinedPdf = true;
      req.tracker = tracker;
      ODConsolidatedOutput.build(req);

      Document_Generation__c pdfRow = consolidated('PDF');
      Assert.areEqual(4, pdfRow.Record_Count__c);
      Assert.isTrue(pdfRow.Error__c.contains('Broken'), pdfRow.Error__c);
      String html = capture.html;
      Assert.areEqual(1, html.countMatches(ODConsolidatedOutput.FIRST_RECORD));
      Assert.areEqual(3, html.countMatches(ODConsolidatedOutput.RECORD_BREAK));
      List<String> records = html.substringAfter(
          ODConsolidatedOutput.FIRST_RECORD
        )
        .split(Pattern.quote(ODConsolidatedOutput.RECORD_BREAK));
      List<String> expected = new List<String>{
        'Bulk 3',
        'Bulk 1',
        'Bulk 0',
        'Bulk 2'
      };
      Assert.areEqual(4, records.size(), html);
      for (Integer r = 0; r < 4; r++) {
        Assert.isTrue(
          records[r].contains('Name: ' + expected[r] + '</p>'),
          records[r]
        );
        Assert.areEqual(1, records[r].countMatches('Name: '), records[r]);
      }
      Assert.isTrue(html.endsWith('</div></body></html>'), html.right(40));
    }
  }

  @IsTest
  static void zipStopsAtTheTimeLimitAndCountsOnlyWrittenFiles() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      ContentVersion file = new ContentVersion(
        Title = 'One',
        PathOnClient = 'One.pdf',
        VersionData = Blob.valueOf('%PDF-1.4 one')
      );
      insert file;
      ODConsolidatedOutput.zipCpuRatio = 0;
      ODConsolidatedOutput.Request req = new ODConsolidatedOutput.Request();
      req.zip = true;
      req.tracker = succeeded(accs, file.Id);
      ODConsolidatedOutput.build(req);

      Document_Generation__c zipRow = consolidated('ZIP');
      Assert.areEqual('Failed', zipRow.Status__c);
      Assert.areEqual(0, zipRow.Record_Count__c);
      Assert.isTrue(
        zipRow.Error__c.contains('Left out 2 of 2') &&
        zipRow.Error__c.contains('time limit'),
        zipRow.Error__c
      );
    }
  }

  @IsTest
  static void combinedPdfOnlySavesNoFilePerRecord() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      Document_Template__c t = ODTestFactory.template(
        'Print run',
        'Account',
        '<p>{{Name}}</p>'
      );
      Contact wrongType = new Contact(LastName = 'Wrong');
      insert wrongType;
      Id gone = accs[2].Id;
      delete accs[2];
      ODBatchGenerate.Options o = new ODBatchGenerate.Options();
      o.combinedPdf = true;
      o.perRecordFiles = false;
      o.fileName = 'Print';
      ODBatchGenerate job = new ODBatchGenerate(
          t.Id,
          new List<Id>{ accs[1].Id, wrongType.Id, gone, accs[0].Id }
        )
        .withOptions(o);
      Integer filesBefore = [SELECT COUNT() FROM ContentVersion];
      // Run the steps in this transaction so the job's counts can be read.
      job.execute(null, new List<Id>{ accs[1].Id, wrongType.Id });
      job.execute(null, new List<Id>{ gone, accs[0].Id });
      job.finish(null);

      Assert.areEqual(2, job.succeeded);
      Assert.areEqual(2, job.failed);
      Assert.areEqual(1, job.consolidatedGenerationIds.size());
      Document_Generation__c pdfRow = consolidated('PDF');
      Assert.areEqual(pdfRow.Id, job.consolidatedGenerationIds[0]);
      Assert.areEqual('Succeeded', pdfRow.Status__c);
      Assert.areEqual(2, pdfRow.Record_Count__c);
      Assert.isTrue(
        pdfRow.Error__c.startsWith('Left out 2 of 4 records: ' + wrongType.Id),
        pdfRow.Error__c
      );
      Assert.isTrue(isPdf(fileOf(pdfRow).VersionData));
      Assert.areEqual(
        filesBefore + 1,
        [SELECT COUNT() FROM ContentVersion],
        'Only the combined PDF is saved'
      );
      String html = ODConsolidatedOutput.lastCombinedHtml;
      Assert.isTrue(
        html.indexOf('Bulk 1') >= 0 &&
          html.indexOf('Bulk 1') < html.indexOf('Bulk 0'),
        'Records in input order'
      );

      Map<String, Document_Generation__c> rows = new Map<String, Document_Generation__c>();
      for (Document_Generation__c g : [
        SELECT
          Record_Id__c,
          Status__c,
          Error__c,
          Output_File_Id__c,
          Output_Format__c,
          Template_Version__c,
          Consolidated_Generation__c
        FROM Document_Generation__c
        WHERE Record_Count__c = NULL
      ]) {
        rows.put(g.Record_Id__c, g);
      }
      Assert.areEqual(4, rows.size(), 'One row per record');
      for (Document_Generation__c g : rows.values()) {
        Assert.areEqual(pdfRow.Id, g.Consolidated_Generation__c);
        Assert.isNull(g.Output_File_Id__c, 'No file per record');
        Assert.areEqual('PDF', g.Output_Format__c);
        Assert.areEqual(pdfRow.Template_Version__c, g.Template_Version__c);
      }
      for (Account a : new List<Account>{ accs[0], accs[1] }) {
        Document_Generation__c g = rows.get(String.valueOf(a.Id));
        Assert.areEqual('Succeeded', g.Status__c);
        Assert.isNull(g.Error__c);
      }
      Document_Generation__c contactRow = rows.get(
        String.valueOf(wrongType.Id)
      );
      Assert.areEqual('Failed', contactRow.Status__c);
      Assert.areEqual(
        'Template "Print run" is for Account records, not Contact.',
        contactRow.Error__c
      );
      Document_Generation__c goneRow = rows.get(String.valueOf(gone));
      Assert.areEqual('Failed', goneRow.Status__c);
      Assert.isTrue(
        goneRow.Error__c.startsWith('Record not found'),
        goneRow.Error__c
      );
    }
  }

  @IsTest
  static void combinedPdfOnlyRunsAsOneChunk() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Print batch',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODBatchGenerate.Options o = new ODBatchGenerate.Options();
      o.combinedPdf = true;
      o.perRecordFiles = false;
      Assert.areEqual(
        ODBatchGenerate.MAX_COMBINED_RECORDS,
        ODBatchGenerate.scopeFor(5, o)
      );
      Assert.areEqual(
        5,
        ODBatchGenerate.scopeFor(5, new ODBatchGenerate.Options())
      );
      Assert.areEqual(
        ODBatchGenerate.DEFAULT_SCOPE,
        ODBatchGenerate.scopeFor(null, null)
      );
      Integer filesBefore = [SELECT COUNT() FROM ContentVersion];
      Test.startTest();
      ODBatchGenerate.run(t.Id, idsOf(accs), 1, o);
      Test.stopTest();
      Assert.areEqual(
        2,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE
            Record_Count__c = NULL
            AND Status__c = 'Succeeded'
            AND Consolidated_Generation__c != NULL
        ]
      );
      Assert.areEqual(2, consolidated('PDF').Record_Count__c);
      Assert.areEqual(filesBefore + 1, [SELECT COUNT() FROM ContentVersion]);
    }
  }

  @IsTest
  static void combinedPdfOnlyWithoutTemplateFailsEveryRecord() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      ODBatchGenerate.Options o = new ODBatchGenerate.Options();
      o.combinedPdf = true;
      o.perRecordFiles = false;
      ODBatchGenerate job = new ODBatchGenerate('Missing', idsOf(accs))
        .withOptions(o);
      job.execute(null, idsOf(accs));
      job.finish(null);
      Assert.areEqual(0, job.succeeded);
      Assert.areEqual(2, job.failed);
      Assert.areEqual('Failed', consolidated('PDF').Status__c);
      for (Document_Generation__c g : [
        SELECT Status__c, Error__c
        FROM Document_Generation__c
        WHERE Record_Count__c = NULL
      ]) {
        Assert.areEqual('Failed', g.Status__c);
        Assert.isTrue(
          g.Error__c.startsWith('The template was not found'),
          g.Error__c
        );
      }
    }
  }

  @IsTest
  static void combinedPdfOnlyChecksTheTemplateLikeGeneration() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c restricted = ODTestFactory.template(
        'Restricted print',
        'Account',
        '<p>{{Name}}</p>'
      );
      update new Document_Template__c(
        Id = restricted.Id,
        Required_Permission__c = 'OD_No_Such_Permission'
      );
      Document_Template__c inactive = ODTestFactory.template(
        'Inactive print',
        'Account',
        '<p>{{Name}}</p>'
      );
      update new Document_Template__c(Id = inactive.Id, Active__c = false);
      Map<String, ODBatchGenerate> jobs = new Map<String, ODBatchGenerate>{
        'You don\'t have permission to use template "Restricted print".' => new ODBatchGenerate(
          restricted.Id,
          idsOf(accs)
        ),
        'Template "Inactive print" is not active.' => new ODBatchGenerate(
          'Inactive print',
          idsOf(accs)
        )
      };
      Integer filesBefore = [SELECT COUNT() FROM ContentVersion];
      for (String expected : jobs.keySet()) {
        ODBatchGenerate.Options o = new ODBatchGenerate.Options();
        o.combinedPdf = true;
        o.perRecordFiles = false;
        ODBatchGenerate job = jobs.get(expected).withOptions(o);
        job.execute(null, idsOf(accs));
        job.finish(null);
        Assert.areEqual(0, job.succeeded, expected);
        Assert.areEqual(2, job.failed, expected);
        Document_Generation__c pdfRow = [
          SELECT Status__c, Error__c, Output_File_Id__c
          FROM Document_Generation__c
          WHERE Id = :job.consolidatedGenerationIds[0]
        ];
        Assert.areEqual('Failed', pdfRow.Status__c);
        Assert.isNull(pdfRow.Output_File_Id__c);
        Assert.isTrue(pdfRow.Error__c.startsWith(expected), pdfRow.Error__c);
        List<Document_Generation__c> rows = [
          SELECT Status__c, Error__c
          FROM Document_Generation__c
          WHERE Consolidated_Generation__c = :pdfRow.Id
        ];
        Assert.areEqual(2, rows.size());
        for (Document_Generation__c g : rows) {
          Assert.areEqual('Failed', g.Status__c);
          Assert.areEqual(expected, g.Error__c);
        }
      }
      Assert.areEqual(
        filesBefore,
        [SELECT COUNT() FROM ContentVersion],
        'No file is saved'
      );
    }
  }

  @IsTest
  static void combinedPdfOnlyPrefersAUsableTemplateByName() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(1);
      ODTestFactory.template('Shared name', 'Account', '<p>Open {{Name}}</p>');
      Document_Template__c restricted = ODTestFactory.template(
        'Shared name',
        'Account',
        '<p>Restricted {{Name}}</p>'
      );
      update new Document_Template__c(
        Id = restricted.Id,
        Required_Permission__c = 'OD_No_Such_Permission'
      );
      ODBatchGenerate.Options o = new ODBatchGenerate.Options();
      o.combinedPdf = true;
      o.perRecordFiles = false;
      ODBatchGenerate job = new ODBatchGenerate('Shared name', idsOf(accs))
        .withOptions(o);
      job.execute(null, idsOf(accs));
      job.finish(null);
      Assert.areEqual(1, job.succeeded);
      Assert.areEqual('Succeeded', consolidated('PDF').Status__c);
      Assert.isTrue(
        ODConsolidatedOutput.lastCombinedHtml.contains('Open Bulk 0'),
        'Uses the template the user may use'
      );
    }
  }

  @IsTest
  static void perRecordFilesOffNeedsACombinedPdfOnly() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Id> ids = new List<Id>{ ODTestFactory.fakeId(Account.SObjectType) };
      ODBatchGenerate.Options noPdf = new ODBatchGenerate.Options();
      noPdf.perRecordFiles = false;
      ODBatchGenerate.Options withZip = new ODBatchGenerate.Options();
      withZip.perRecordFiles = false;
      withZip.combinedPdf = true;
      withZip.zip = true;
      for (
        ODBatchGenerate.Options o : new List<ODBatchGenerate.Options>{
          noPdf,
          withZip
        }
      ) {
        try {
          new ODBatchGenerate((Id) null, ids).withOptions(o);
          Assert.fail('Expected the options to be refused');
        } catch (ODException e) {
          Assert.isTrue(
            e.getMessage().contains('needs a combined PDF and no ZIP'),
            e.getMessage()
          );
        }
      }
    }
  }

  @IsTest
  static void helpers() {
    System.runAs(ODTestFactory.adminUser()) {
      Set<String> used = new Set<String>();
      Assert.areEqual('A.pdf', ODConsolidatedOutput.uniqueName('A.pdf', used));
      Assert.areEqual(
        'a (2).pdf',
        ODConsolidatedOutput.uniqueName('a.pdf', used)
      );
      Assert.areEqual(
        'A (3).pdf',
        ODConsolidatedOutput.uniqueName('A.pdf', used)
      );
      Assert.areEqual(
        'README',
        ODConsolidatedOutput.uniqueName('README', used)
      );
      Assert.areEqual(
        '<p>x</p>',
        ODConsolidatedOutput.innerBody(
          '<html><head></head><body class="a"><p>x</p></body></html>'
        )
      );
      Assert.areEqual('<p>x</p>', ODConsolidatedOutput.innerBody('<p>x</p>'));
    }
  }
}
