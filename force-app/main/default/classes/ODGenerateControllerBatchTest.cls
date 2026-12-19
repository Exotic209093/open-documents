/**
 * The list view entry points of ODGenerateController: getTemplatesForObject, startBatch and
 * getBatchProgress.
 */
@IsTest
private class ODGenerateControllerBatchTest {
  private static List<Id> idsOf(List<SObject> rows) {
    List<Id> out = new List<Id>();
    for (SObject r : rows) {
      out.add(r.Id);
    }
    return out;
  }

  /** Batch jobs the running user started in this test. */
  private static Integer myBatchJobs() {
    Id me = UserInfo.getUserId();
    return [
      SELECT COUNT()
      FROM AsyncApexJob
      WHERE JobType = 'BatchApex' AND CreatedById = :me
    ];
  }

  private static void expectError(
    Id templateId,
    List<Id> recordIds,
    String fragment
  ) {
    try {
      ODGenerateController.startBatch(templateId, recordIds);
      Assert.fail('expected an error containing: ' + fragment);
    } catch (AuraHandledException e) {
      Assert.isTrue(e.getMessage().contains(fragment), e.getMessage());
    }
  }

  @IsTest
  static void templatesForAnObject() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.template(
        'Renewal',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODTestFactory.template('Other object', 'Contact', '{{LastName}}');
      ODTestFactory.draftTemplate('Unpublished', 'Account', '{{Name}}');
      List<ODGenerateController.TemplateOption> opts = ODGenerateController.getTemplatesForObject(
        ' Account '
      );
      Assert.areEqual(1, opts.size());
      Assert.areEqual(t.Id, opts[0].id);
      Assert.areEqual(0, ODGenerateController.getTemplatesForObject('').size());
      Assert.areEqual(
        0,
        ODGenerateController.getTemplatesForObject(null).size()
      );
    }
  }

  @IsTest
  static void startsTheBatchAndReportsProgress() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      Account notInJob = ODTestFactory.accounts(1)[0];
      Document_Template__c t = ODTestFactory.template(
        'Renewal',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<Id> ids = idsOf(accs);
      // Blanks and repeats are dropped.
      List<Id> selection = new List<Id>(ids);
      selection.add(null);
      selection.add(ids[0]);

      Test.startTest();
      Id jobId = ODGenerateController.startBatch(t.Id, selection);
      ODGenerateController.BatchProgress before = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        selection
      );
      Test.stopTest();

      Assert.isNotNull(jobId);
      Assert.areEqual(3, before.total);
      Assert.areEqual(3, before.queued);
      Assert.areEqual(0, before.succeeded);
      Assert.isFalse(before.finished);
      Assert.isNotNull(before.jobStatus);
      Assert.areEqual(0, before.outputs.size());

      ODGenerateController.BatchProgress after = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        ids
      );
      Assert.areEqual('Completed', after.jobStatus);
      Assert.areEqual(3, after.succeeded);
      Assert.areEqual(0, after.failed);
      Assert.areEqual(0, after.queued);
      Assert.isTrue(after.finished);
      Assert.areEqual(0, after.failures.size());
      Assert.areEqual(
        3,
        [
          SELECT COUNT()
          FROM ContentDocumentLink
          WHERE LinkedEntityId IN :ids
        ]
      );
      // Each succeeded record comes with its generation and file, in selection order.
      Map<Id, Account> byId = new Map<Id, Account>(
        [SELECT Id, Name FROM Account WHERE Id IN :ids]
      );
      Assert.areEqual(3, after.outputs.size());
      for (Integer i = 0; i < ids.size(); i++) {
        ODGenerateController.BatchOutput o = after.outputs[i];
        Assert.areEqual(ids[i], o.recordId);
        Assert.areEqual(byId.get(ids[i]).Name, o.recordName);
        Assert.isNotNull(o.generationId);
        Assert.isNotNull(o.generationName);
        Assert.areEqual(
          1,
          [
            SELECT COUNT()
            FROM ContentDocumentLink
            WHERE
              LinkedEntityId = :ids[i]
              AND ContentDocumentId = :o.contentDocumentId
          ]
        );
      }

      // A record the job never processed counts as failed once the job is done, with its name.
      List<Id> withExtra = new List<Id>(ids);
      withExtra.add(notInJob.Id);
      ODGenerateController.BatchProgress extra = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        withExtra
      );
      Assert.isTrue(extra.finished);
      Assert.areEqual(3, extra.succeeded);
      Assert.areEqual(1, extra.failed);
      Assert.areEqual(notInJob.Id, extra.failures[0].recordId);
      Assert.isNull(extra.failures[0].generationId);
      Assert.areEqual(
        [SELECT Name FROM Account WHERE Id = :notInJob.Id].Name,
        extra.failures[0].recordName
      );
      Assert.areEqual('No document was generated.', extra.failures[0].error);
    }
  }

  @IsTest
  static void startsParallelSlicesWhenTheSettingIsAboveOne() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt(
        Bulk_Parallel_Jobs__c = 3
      );
      List<Id> ids = idsOf(ODTestFactory.accounts(75));
      Document_Template__c t = ODTestFactory.template(
        'Renewal',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();

      Test.startTest();
      Id jobId = ODGenerateController.startBatch(t.Id, ids);
      Assert.areEqual(3, Limits.getQueueableJobs(), 'one job per slice');
      Test.stopTest();

      AsyncApexJob first = [
        SELECT JobType, ApexClass.Name
        FROM AsyncApexJob
        WHERE Id = :jobId
      ];
      Assert.areEqual('Queueable', first.JobType);
      Assert.areEqual('ODGenerationJob', first.ApexClass.Name);
      Assert.areEqual(0, myBatchJobs());
      ODGenerateController.BatchProgress after = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        ids
      );
      Assert.isTrue(after.finished);
      Assert.areEqual(75, after.succeeded);
      Assert.areEqual(0, after.failed);
      Assert.areEqual(75, after.outputs.size());
    }
  }

  private static ODGenerationJob sliceJob(Id templateId, Id recordId) {
    ODGenerationService.Request r = new ODGenerationService.Request();
    r.templateId = templateId;
    r.recordId = recordId;
    return new ODGenerationJob(new List<ODGenerationService.Request>{ r });
  }

  @IsTest
  static void aRunIsNotFinishedWhileAnotherSliceHasYetToEnd() {
    Id second;
    System.runAs(ODTestFactory.adminUser()) {
      List<Id> ids = idsOf(ODTestFactory.accounts(2));
      Document_Template__c t = ODTestFactory.template(
        'Renewal',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();

      Test.startTest();
      Id first = System.enqueueJob(sliceJob(t.Id, ids[0]));
      Test.stopTest();
      // The second slice's job is still waiting: enqueued after stopTest, it does not run here.
      second = System.enqueueJob(sliceJob(t.Id, ids[1]));

      ODGenerateController.BatchProgress p = ODGenerateController.getBatchProgress(
        first,
        t.Id,
        ids
      );
      Assert.areEqual('Completed', p.jobStatus, 'the first slice ended');
      Assert.isFalse(p.finished, 'the second slice has not ended');
      Assert.areEqual(1, p.succeeded);
      Assert.areEqual(0, p.failed);
      Assert.areEqual(1, p.queued);
      Assert.areEqual(0, p.failures.size());
    }
    System.abortJob(second);
  }

  @IsTest
  static void anOpenGenerateCardDoesNotHoldUpProgress() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Renewal',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      List<Id> ids = idsOf(accs);
      Test.startTest();
      Id jobId = ODGenerateController.startBatch(t.Id, ids);
      Test.stopTest();

      // The Generate card opens on one of the records after the run: a newer Prepared row.
      Id preparedId = (Id) ODGenerateController.prepare(t.Id, accs[0].Id)
        .get('generationId');
      Assert.areEqual(
        ODGenerationService.STATUS_PREPARED,
        [SELECT Status__c FROM Document_Generation__c WHERE Id = :preparedId]
        .Status__c
      );

      ODGenerateController.BatchProgress p = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        ids
      );
      // The record's batch row decides the outcome; the Prepared row is ignored.
      Assert.isTrue(p.finished);
      Assert.areEqual(2, p.succeeded);
      Assert.areEqual(0, p.queued);
      Assert.areEqual(0, p.failed);
    }
  }

  @IsTest
  static void failedGenerationsAreListedWithTheirRows() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(2);
      Document_Template__c t = ODTestFactory.template(
        'Renewal',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      fake.fail = true;
      ODGenerationService.rendererOverride = fake;
      List<Id> ids = idsOf(accs);
      Test.startTest();
      Id jobId = ODGenerateController.startBatch(t.Id, ids);
      Test.stopTest();
      ODGenerateController.BatchProgress p = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        ids
      );
      Assert.isTrue(p.finished);
      Assert.areEqual(0, p.succeeded);
      Assert.areEqual(2, p.failed);
      Assert.areEqual(2, p.failures.size());
      for (ODGenerateController.BatchFailure f : p.failures) {
        Assert.isNotNull(f.generationId);
        Assert.isNotNull(f.generationName);
        Assert.isNotNull(f.recordName);
        Assert.isTrue(f.error.contains('Fake renderer failure'), f.error);
      }
    }
  }

  @IsTest
  static void progressWithoutTheJobUsesTheRows() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(1);
      Document_Template__c t = ODTestFactory.template(
        'Renewal',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerateController.BatchProgress none = ODGenerateController.getBatchProgress(
        null,
        t.Id,
        idsOf(accs)
      );
      Assert.isNull(none.jobStatus);
      Assert.isFalse(none.finished);
      Assert.areEqual(1, none.queued);

      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.Request r = new ODGenerationService.Request();
      r.templateId = t.Id;
      r.recordId = accs[0].Id;
      Assert.isTrue(ODGenerationService.generate(r).success);
      ODGenerateController.BatchProgress rows = ODGenerateController.getBatchProgress(
        ODTestFactory.fakeId(AsyncApexJob.SObjectType),
        t.Id,
        idsOf(accs)
      );
      Assert.isNull(rows.jobStatus);
      Assert.isTrue(rows.finished);
      Assert.areEqual(1, rows.succeeded);
      Assert.areEqual(0, rows.queued);
    }
  }

  @IsTest
  static void refusesAnEmptySelectionAndTooManyRecords() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.template(
        'Renewal',
        'Account',
        '{{Name}}'
      );
      expectError(t.Id, null, 'Select at least one record.');
      expectError(t.Id, new List<Id>(), 'Select at least one record.');
      expectError(t.Id, new List<Id>{ null }, 'Select at least one record.');

      List<Id> tooMany = new List<Id>();
      for (Integer i = 0; i <= ODGenerateController.MAX_BATCH_RECORDS; i++) {
        tooMany.add(Id.valueOf('001' + String.valueOf(i + 1).leftPad(12, '0')));
      }
      expectError(
        t.Id,
        tooMany,
        'Select at most 2,000 records at a time. You selected 2,001.'
      );
      try {
        ODGenerateController.getBatchProgress(null, t.Id, tooMany);
        Assert.fail('expected the cap on progress too');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('at most 2,000'));
      }
      Assert.areEqual(0, myBatchJobs());
    }
  }

  @IsTest
  static void appliesTheTemplateChecksOfSingleGeneration() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Id> accIds = idsOf(ODTestFactory.accounts(1));
      Contact c = new Contact(LastName = 'Wrong type');
      insert c;
      Document_Template__c t = ODTestFactory.template(
        'Renewal',
        'Account',
        '{{Name}}'
      );
      expectError(
        ODTestFactory.fakeId(Document_Template__c.SObjectType),
        accIds,
        'Template not found'
      );
      expectError(
        t.Id,
        new List<Id>{ accIds[0], c.Id },
        'is for Account records, not Contact.'
      );
      Document_Template__c draft = ODTestFactory.draftTemplate(
        'Never published',
        'Account',
        '{{Name}}'
      );
      expectError(draft.Id, accIds, 'has no published version');

      t.Required_Permission__c = 'OD_No_Such_Permission';
      update t;
      expectError(
        t.Id,
        accIds,
        'You don\'t have permission to use template "Renewal".'
      );
      t.Required_Permission__c = null;
      t.Active__c = false;
      update t;
      expectError(t.Id, accIds, 'Template "Renewal" is not active.');
      Assert.areEqual(0, myBatchJobs());
    }
  }

  @IsTest
  static void openDocumentsUserCanStartAndFollowABatch() {
    User u = ODTestFactory.basicUser();
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      t = ODTestFactory.template('Renewal', 'Account', '<p>{{Name}}</p>');
    }
    System.runAs(u) {
      List<Account> accs = new List<Account>{
        new Account(Name = 'User Co 1'),
        new Account(Name = 'User Co 2')
      };
      insert accs;
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      Id jobId = ODGenerateController.startBatch(t.Id, idsOf(accs));
      Test.stopTest();
      ODGenerateController.BatchProgress p = ODGenerateController.getBatchProgress(
        jobId,
        t.Id,
        idsOf(accs)
      );
      Assert.areEqual('Completed', p.jobStatus);
      Assert.areEqual(2, p.succeeded);
      Assert.isTrue(p.finished);
    }
  }

  @IsTest
  static void usersWithoutAccessAreRefused() {
    Document_Template__c t;
    List<Id> accIds;
    System.runAs(ODTestFactory.adminUser()) {
      t = ODTestFactory.template('Renewal', 'Account', '{{Name}}');
      accIds = idsOf(ODTestFactory.accounts(1));
    }
    // Open Documents User, but no access to Accounts.
    User noAccounts = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      null,
      null
    );
    System.runAs(noAccounts) {
      expectError(t.Id, accIds, 'You don\'t have access to Accounts.');
    }
    // No Open Documents permission set: the template can't be read.
    User outsider = ODTestFactory.user(
      new List<String>(),
      new List<String>{ 'Phone' },
      null
    );
    System.runAs(outsider) {
      try {
        ODGenerateController.startBatch(t.Id, accIds);
        Assert.fail('expected an error for a user without Open Documents');
      } catch (AuraHandledException e) {
        Assert.isNotNull(e.getMessage());
      }
    }
    Assert.areEqual(
      0,
      [
        SELECT COUNT()
        FROM AsyncApexJob
        WHERE
          JobType = 'BatchApex'
          AND CreatedById IN :new List<Id>{ noAccounts.Id, outsider.Id }
      ]
    );
  }
}
