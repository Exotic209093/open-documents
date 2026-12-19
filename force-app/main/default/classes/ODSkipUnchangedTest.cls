/**
 * Request.skipUnchanged (issue #274): a record whose merged document equals its newest generated
 * file of the template is left out, in ODGenerationService, bulk runs, their progress and the
 * Flow action.
 */
@IsTest
private class ODSkipUnchangedTest {
  private static final String BODY = '<p>{{Name}}</p>';

  private static List<Id> idsOf(List<SObject> rows) {
    List<Id> ids = new List<Id>();
    for (SObject r : rows) {
      ids.add(r.Id);
    }
    return ids;
  }

  private static List<ODGenerationService.Result> generate(
    Id templateId,
    List<Id> recordIds,
    Boolean skipUnchanged
  ) {
    List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
    for (Id rid : recordIds) {
      ODGenerationService.Request r = new ODGenerationService.Request();
      r.templateId = templateId;
      r.recordId = rid;
      r.skipUnchanged = skipUnchanged;
      reqs.add(r);
    }
    return ODGenerationService.generateAll(reqs);
  }

  /** Dates every generation five minutes back, as an earlier run would have left them. */
  private static void age() {
    for (Document_Generation__c g : [SELECT Id FROM Document_Generation__c]) {
      Test.setCreatedDate(g.Id, Datetime.now().addMinutes(-5));
    }
  }

  private static Integer files() {
    return [SELECT COUNT() FROM ContentVersion];
  }

  private static Integer generations() {
    return [SELECT COUNT() FROM Document_Generation__c];
  }

  @IsTest
  static void skipsAnUnchangedRecordAndGeneratesAChangedOne() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        BODY
      );
      ODTestFactory.FakeRenderer renderer = new ODTestFactory.FakeRenderer();
      ODGenerationService.rendererOverride = renderer;
      List<Id> ids = idsOf(accs);
      List<ODGenerationService.Result> first = generate(t.Id, ids, true);
      for (ODGenerationService.Result r : first) {
        Assert.areEqual('Succeeded', r.status, 'nothing to compare with yet');
      }
      Assert.areEqual(3, renderer.calls);
      accs[1].Name = 'Renamed';
      update accs[1];

      List<ODGenerationService.Result> second = generate(t.Id, ids, true);

      for (Integer i : new List<Integer>{ 0, 2 }) {
        ODGenerationService.Result r = second[i];
        Assert.isTrue(r.success, r.message);
        Assert.areEqual(ODGenerationService.STATUS_SKIPPED, r.status);
        Assert.isNull(r.errorCode);
        Assert.areEqual(first[i].generationId, r.generationId);
        Assert.areEqual(first[i].contentDocumentId, r.contentDocumentId);
        Assert.areEqual(first[i].contentVersionId, r.contentVersionId);
        Assert.areEqual(first[i].downloadUrl, r.downloadUrl);
        Assert.areEqual(
          'Skipped: Bulk ' +
            i +
            '.pdf is unchanged since it was last generated.',
          r.message
        );
      }
      Assert.areEqual('Succeeded', second[1].status);
      Assert.areNotEqual(first[1].generationId, second[1].generationId);
      Assert.areNotEqual(
        first[1].contentDocumentId,
        second[1].contentDocumentId
      );
      Assert.areEqual(4, renderer.calls, 'only the changed record is rendered');
      Assert.areEqual(4, files(), 'no file for a skipped record');
      Assert.areEqual(4, generations(), 'no row for a skipped record');

      // Not asked: generated again.
      for (ODGenerationService.Result r : generate(t.Id, ids, false)) {
        Assert.areEqual('Succeeded', r.status);
      }
      Assert.areEqual(7, files());
    }
  }

  @IsTest
  static void theLookupIsOneQueryForTheWholeCall() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Id> ids = idsOf(ODTestFactory.accounts(6));
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        BODY
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      // The first call also loads what later calls find cached.
      generate(t.Id, new List<Id>{ ids[0], ids[1] }, false);
      Integer q0 = Limits.getQueries();
      generate(t.Id, new List<Id>{ ids[2], ids[3] }, false);
      Integer notAsked = Limits.getQueries() - q0;
      q0 = Limits.getQueries();
      generate(t.Id, new List<Id>{ ids[4], ids[5] }, true);
      Integer asked = Limits.getQueries() - q0;
      Assert.areEqual(
        notAsked + 1,
        asked,
        'one generation lookup for both records; no file lookup without a match'
      );
      q0 = Limits.getQueries();
      generate(t.Id, new List<Id>{ ids[4], ids[5] }, true);
      Integer skipping = Limits.getQueries() - q0;
      Assert.isTrue(
        skipping <= notAsked + 2,
        'at most the lookup and one file query more: ' +
          skipping +
          ' against ' +
          notAsked
      );
    }
  }

  @IsTest
  static void generatesAgainWhenTheFileWasDeleted() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        BODY
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<Id> ids = idsOf(accs);
      List<ODGenerationService.Result> first = generate(t.Id, ids, false);
      delete [
        SELECT Id
        FROM ContentDocument
        WHERE Id = :first[0].contentDocumentId
      ];

      List<ODGenerationService.Result> second = generate(t.Id, ids, true);

      Assert.areEqual('Succeeded', second[0].status, 'its file is gone');
      Assert.isNotNull(second[0].contentDocumentId);
      Assert.areNotEqual(
        first[0].contentDocumentId,
        second[0].contentDocumentId
      );
      Assert.areEqual(ODGenerationService.STATUS_SKIPPED, second[1].status);
      // The new file is what the next run compares with.
      Assert.areEqual(
        ODGenerationService.STATUS_SKIPPED,
        generate(t.Id, ids, true)[0].status
      );
    }
  }

  @IsTest
  static void timeBasedTemplatesAreAlwaysGenerated() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Id> ids = idsOf(ODTestFactory.accounts(1));
      Document_Template__c dated = ODTestFactory.template(
        'Dated',
        'Account',
        '<p>{{Name}} on {{date $Today}}</p>'
      );
      Document_Template__c datedName = ODTestFactory.template(
        'Dated name',
        'Account',
        BODY
      );
      update new Document_Template__c(
        Id = datedName.Id,
        File_Name_Pattern__c = '{{Name}} {{date $Today}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      for (
        Document_Template__c t : new List<Document_Template__c>{
          dated,
          datedName
        }
      ) {
        generate(t.Id, ids, true);
        ODGenerationService.Result again = generate(t.Id, ids, true)[0];
        Assert.areEqual(
          'Succeeded',
          again.status,
          'the output changes with time, so there is no hash to compare'
        );
      }
      Assert.areEqual(4, files());
    }
  }

  @IsTest
  static void comparesWithTheNewestFileOfTheSameTemplate() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accounts(1)[0];
      List<Id> ids = new List<Id>{ a.Id };
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        BODY
      );
      Document_Template__c other = ODTestFactory.template(
        'Other letter',
        'Account',
        BODY
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      generate(t.Id, ids, false);
      // Another template with the same output is not a match.
      Assert.areEqual('Succeeded', generate(other.Id, ids, true)[0].status);
      a.Name = 'Second name';
      update a;
      generate(t.Id, ids, false);
      a.Name = 'Bulk 0';
      update a;
      // Equal to the first file, not to the newest one.
      Assert.areEqual('Succeeded', generate(t.Id, ids, true)[0].status);
      Assert.areEqual(
        ODGenerationService.STATUS_SKIPPED,
        generate(t.Id, ids, true)[0].status
      );

      // A newest generation without a hash (the Generate card stores none) is not a match.
      Document_Generation__c newest = [
        SELECT Template_Version__c, Record_Id__c, Output_File_Id__c
        FROM Document_Generation__c
        WHERE Template_Version__r.Template__c = :t.Id
        ORDER BY Name DESC
        LIMIT 1
      ];
      insert new Document_Generation__c(
        Template_Version__c = newest.Template_Version__c,
        Record_Id__c = newest.Record_Id__c,
        Output_File_Id__c = newest.Output_File_Id__c,
        Status__c = 'Succeeded',
        Renderer__c = 'In_Browser'
      );
      Assert.areEqual('Succeeded', generate(t.Id, ids, true)[0].status);
      Assert.areEqual(
        ODGenerationService.STATUS_SKIPPED,
        generate(t.Id, ids, true)[0].status
      );

      // Beyond the rows one lookup reads, the record is generated.
      ODGenerationService.unchangedLookupRows = 0;
      Assert.areEqual('Succeeded', generate(t.Id, ids, true)[0].status);
    }
  }

  @IsTest
  static void aWatermarkOrAnEmailIsNotSkipped() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accounts(1)[0];
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        BODY
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      generate(t.Id, new List<Id>{ a.Id }, false);

      ODGenerationService.Request draft = new ODGenerationService.Request();
      draft.templateId = t.Id;
      draft.recordId = a.Id;
      draft.skipUnchanged = true;
      draft.watermark = 'DRAFT';
      Assert.areEqual(
        'Succeeded',
        ODGenerationService.generate(draft).status,
        'the watermark is part of the hash'
      );
      Assert.areEqual(
        ODGenerationService.STATUS_SKIPPED,
        ODGenerationService.generate(draft).status
      );

      ODGenerationService.Request mail = new ODGenerationService.Request();
      mail.templateId = t.Id;
      mail.recordId = a.Id;
      mail.skipUnchanged = true;
      mail.watermark = 'DRAFT';
      mail.emailTo = new List<String>{ 'someone@example.com' };
      Assert.areEqual(
        'Succeeded',
        ODGenerationService.generate(mail).status,
        'a request that emails the file is always generated'
      );
    }
  }

  @IsTest
  static void aBatchCountsWhatItSkippedAndItsZipKeepsTheExistingFiles() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        BODY
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<Id> ids = idsOf(accs);
      generate(t.Id, ids, false);
      accs[2].Name = 'Renamed';
      update accs[2];

      ODBatchGenerate.Options o = new ODBatchGenerate.Options();
      o.skipUnchanged = true;
      o.zip = true;
      ODBatchGenerate job = new ODBatchGenerate(t.Id, ids).withOptions(o);
      job.execute(null, ids);
      job.finish(null);

      Assert.areEqual(3, job.succeeded);
      Assert.areEqual(2, job.skipped);
      Assert.areEqual(0, job.failed);
      Assert.areEqual(5, files(), 'one new document, and the ZIP');
      Document_Generation__c zip = [
        SELECT Status__c, Record_Count__c, Error__c
        FROM Document_Generation__c
        WHERE Record_Count__c != NULL
      ];
      Assert.areEqual('Succeeded', zip.Status__c, 'error: ' + zip.Error__c);
      Assert.areEqual(
        3,
        zip.Record_Count__c,
        'skipped records keep their file'
      );
      Assert.isNull(zip.Error__c);

      // Without consolidated output the option alone is kept.
      ODBatchGenerate plain = new ODBatchGenerate(t.Id, ids)
        .withOptions(skipOnly());
      plain.execute(null, ids);
      Assert.areEqual(3, plain.skipped);
      // Off by default.
      ODBatchGenerate off = new ODBatchGenerate(t.Id, ids)
        .withOptions(new ODBatchGenerate.Options());
      off.execute(null, ids);
      Assert.areEqual(0, off.skipped);
    }
  }

  private static ODBatchGenerate.Options skipOnly() {
    ODBatchGenerate.Options o = new ODBatchGenerate.Options();
    o.skipUnchanged = true;
    return o;
  }

  @IsTest
  static void aListViewRunReportsItsSkippedRecords() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(4);
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        BODY
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<Id> ids = idsOf(accs);
      generate(t.Id, ids, false);
      age();
      accs[1].Name = 'Renamed';
      update accs[1];

      Test.startTest();
      Id jobId = ODGenerateController.startBatch(t.Id, ids, false, false, true);
      ODGenerateController.BatchProgress before = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        ids,
        false,
        false,
        true
      );
      Test.stopTest();

      Assert.isFalse(before.finished);
      Assert.areEqual(4, before.queued);
      Assert.areEqual(0, before.skipped, 'counted when the run has finished');
      ODGenerateController.BatchProgress after = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        ids,
        false,
        false,
        true
      );
      Assert.isTrue(after.finished);
      Assert.areEqual(1, after.succeeded);
      Assert.areEqual(3, after.skipped);
      Assert.areEqual(0, after.failed);
      Assert.areEqual(0, after.queued);
      Assert.isTrue(after.failures.isEmpty());
      Assert.areEqual(1, after.outputs.size());
      Assert.areEqual(accs[1].Id, after.outputs[0].recordId);
      Assert.areEqual(5, files());
      Assert.areEqual(5, generations());

      // A run that did not ask has no skipped records: a record without a row is a failure.
      ODGenerateController.BatchProgress plain = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        ids
      );
      Assert.areEqual(0, plain.skipped);
      Assert.areEqual(3, plain.failed);

      // When a job reported an error the run can't tell which records it checked.
      ODGenerateController.runJobsOverride = new List<AsyncApexJob>{
        (AsyncApexJob) JSON.deserialize(
          '{"attributes":{"type":"AsyncApexJob"},"Status":"Completed","ExtendedStatus":"First error: boom"}',
          AsyncApexJob.class
        )
      };
      ODGenerateController.BatchProgress broken = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        ids,
        false,
        false,
        true
      );
      Assert.areEqual(0, broken.skipped);
      Assert.areEqual(3, broken.failed);
      Assert.areEqual('First error: boom', broken.failures[0].error);
    }
  }

  @IsTest
  static void aRecordWithNothingToCompareWithIsNotCountedAsSkipped() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Id> ids = idsOf(ODTestFactory.accounts(2));
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        BODY
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<Id> inRun = new List<Id>{ ids[0] };
      generate(t.Id, inRun, false);
      age();

      Test.startTest();
      Id jobId = ODGenerateController.startBatch(
        t.Id,
        inRun,
        false,
        false,
        true
      );
      Test.stopTest();

      // The second record has no generation at all, as when its chunk never ran.
      ODGenerateController.BatchProgress p = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        ids,
        false,
        false,
        true
      );
      Assert.isTrue(p.finished);
      Assert.areEqual(1, p.skipped);
      Assert.areEqual(1, p.failed);
      Assert.areEqual(ids[1], p.failures[0].recordId);
      Assert.areEqual('No document was generated.', p.failures[0].error);
    }
  }

  @IsTest
  static void parallelSlicesSkipToo() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt(
        Bulk_Parallel_Jobs__c = 2
      );
      List<Id> ids = idsOf(ODTestFactory.accounts(50));
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        BODY
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      generate(t.Id, ids, false);
      age();

      Test.startTest();
      Id jobId = ODGenerateController.startBatch(t.Id, ids, false, false, true);
      Assert.areEqual(2, Limits.getQueueableJobs(), 'one job per slice');
      Test.stopTest();

      Assert.areEqual(50, files());
      Assert.areEqual(50, generations());
      ODGenerateController.BatchProgress p = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        ids,
        false,
        false,
        true
      );
      Assert.isTrue(p.finished);
      Assert.areEqual(50, p.skipped);
      Assert.areEqual(0, p.succeeded);
      Assert.areEqual(0, p.failed);
    }
  }

  @IsTest
  static void theFlowActionSkipsUnchangedRecords() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Id> ids = idsOf(ODTestFactory.accounts(2));
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        BODY
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      generate(t.Id, ids, false);
      ODBatchGenerateAction.Input i = new ODBatchGenerateAction.Input();
      i.templateId = t.Id;
      i.recordIds = ids;
      i.skipUnchanged = true;

      Test.startTest();
      ODBatchGenerateAction.Output out = ODBatchGenerateAction.start(
        new List<ODBatchGenerateAction.Input>{ i }
      )[0];
      Test.stopTest();

      Assert.isTrue(out.success, out.message);
      Assert.areEqual(
        'Started generating 2 documents in the background. Records whose document is unchanged are skipped.',
        out.message
      );
      Assert.areEqual(2, files(), 'nothing changed, so nothing was generated');
      Assert.areEqual(2, generations());
    }
  }
}
