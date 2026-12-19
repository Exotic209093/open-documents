/**
 * Finished generations and published template versions are the record of what was sent:
 * the validation rules keep them unchanged while the package's own paths still work.
 */
@IsTest
private class ODRecordIntegrityTest {
  private static final String GENERATION_LOCKED = 'has finished';
  private static final String EMAIL_LOG_KEPT = 'can\'t be cleared';
  private static final String VERSION_LOCKED = 'published or archived';

  private static Id publishedTemplate(String name) {
    Id templateId;
    System.runAs(ODTestFactory.adminUser()) {
      templateId = ODTestFactory.template(name, 'Account', '<p>{{Name}}</p>')
        .Id;
    }
    return templateId;
  }

  private static Document_Generation__c generation(Id generationId) {
    return [
      SELECT
        Status__c,
        Record_Id__c,
        Renderer__c,
        Output_File_Id__c,
        Error__c,
        Emailed_To__c,
        Emailed_At__c
      FROM Document_Generation__c
      WHERE Id = :generationId
    ];
  }

  private static void assertRefused(SObject row, String expected) {
    try {
      Database.update(row, AccessLevel.USER_MODE);
      Assert.fail('The update should have been refused: ' + row);
    } catch (DmlException e) {
      Assert.isTrue(e.getMessage().contains(expected), e.getMessage());
    }
  }

  @IsTest
  static void userCannotEditTheirOwnSucceededGeneration() {
    Id templateId = publishedTemplate('Audit');
    System.runAs(ODTestFactory.basicUser()) {
      Account a = new Account(Name = 'Audit Co');
      insert a;
      Account other = new Account(Name = 'Other Co');
      insert other;
      Map<String, Object> prep = ODGenerateController.prepare(templateId, a.Id);
      Id genId = (Id) prep.get('generationId');
      ODGenerateController.CompleteResult done = ODGenerateController.complete(
        genId,
        'Audit.pdf',
        EncodingUtil.base64Encode(Blob.valueOf('%PDF-1.7 audit')),
        50,
        1
      );
      Document_Generation__c g = generation(genId);
      Assert.areEqual('Succeeded', g.Status__c, 'complete still works');
      Assert.areEqual(done.contentDocumentId, g.Output_File_Id__c);

      assertRefused(
        new Document_Generation__c(Id = genId, Status__c = 'Failed'),
        GENERATION_LOCKED
      );
      assertRefused(
        new Document_Generation__c(Id = genId, Record_Id__c = other.Id),
        GENERATION_LOCKED
      );
      assertRefused(
        new Document_Generation__c(Id = genId, Renderer__c = 'Hosted'),
        GENERATION_LOCKED
      );
      assertRefused(
        new Document_Generation__c(Id = genId, Output_File_Id__c = null),
        GENERATION_LOCKED
      );
      g = generation(genId);
      Assert.areEqual('Succeeded', g.Status__c);
      Assert.areEqual(String.valueOf(a.Id), g.Record_Id__c);
      Assert.areEqual('In_Browser', g.Renderer__c);
      Assert.areEqual(done.contentDocumentId, g.Output_File_Id__c);

      // Completing it a second time is refused too.
      try {
        ODGenerateController.fail(genId, 'Rewritten');
        Assert.fail('A finished generation cannot be failed afterwards');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains(GENERATION_LOCKED),
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void failAndCancelStillFinishRunningRows() {
    Id templateId = publishedTemplate('Failing');
    System.runAs(ODTestFactory.basicUser()) {
      Account a = new Account(Name = 'Fail Co');
      insert a;
      Id failed = (Id) ODGenerateController.prepare(templateId, a.Id)
        .get('generationId');
      ODGenerateController.fail(failed, 'Engine crashed');
      Document_Generation__c g = generation(failed);
      Assert.areEqual('Failed', g.Status__c);
      Assert.areEqual('Engine crashed', g.Error__c);
      assertRefused(
        new Document_Generation__c(Id = failed, Error__c = null),
        GENERATION_LOCKED
      );
      assertRefused(
        new Document_Generation__c(Id = failed, Status__c = 'Succeeded'),
        GENERATION_LOCKED
      );

      Id cancelled = (Id) ODGenerateController.prepare(templateId, a.Id)
        .get('generationId');
      ODGenerateController.fail(cancelled, 'Cancelled: dialog closed');
      Assert.areEqual('Cancelled', generation(cancelled).Status__c);
      assertRefused(
        new Document_Generation__c(Id = cancelled, Status__c = 'Running'),
        GENERATION_LOCKED
      );
    }
  }

  @IsTest
  static void backgroundJobFinishesQueuedRows() {
    Id templateId = publishedTemplate('Queued');
    System.runAs(ODTestFactory.basicUser()) {
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Integer i = 0; i < 2; i++) {
        Account a = new Account(Name = 'Queue Co ' + i);
        insert a;
        ODGenerationService.Request r = new ODGenerationService.Request();
        r.templateId = templateId;
        r.recordId = a.Id;
        reqs.add(r);
      }
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.maxSyncDocuments = 1;
      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Assert.isTrue(rs[1].message.startsWith('Queued'), rs[1].message);
      Id queuedId = rs[1].generationId;
      Assert.areEqual('Queued', generation(queuedId).Status__c);
      ODGenerationService.maxSyncDocuments = null;
      Test.stopTest();
      Document_Generation__c g = generation(queuedId);
      Assert.areEqual('Succeeded', g.Status__c, String.valueOf(g));
      Assert.isNotNull(g.Output_File_Id__c);
      assertRefused(
        new Document_Generation__c(Id = queuedId, Status__c = 'Queued'),
        GENERATION_LOCKED
      );
      Assert.isNotNull(
        [
          SELECT Content_Hash__c
          FROM Document_Generation__c
          WHERE Id = :queuedId
        ]
        .Content_Hash__c,
        'the background job stores the content hash'
      );
      assertRefused(
        new Document_Generation__c(
          Id = queuedId,
          Content_Hash__c = '0'.repeat(64)
        ),
        GENERATION_LOCKED
      );
    }
  }

  @IsTest
  static void emailCanBeLoggedAfterSuccessButNotCleared() {
    Id templateId = publishedTemplate('Emailed');
    System.runAs(ODTestFactory.basicUser()) {
      Account a = new Account(Name = 'Mail Co');
      insert a;
      Id genId = (Id) ODGenerateController.prepare(templateId, a.Id)
        .get('generationId');
      ODGenerateController.CompleteResult done = ODGenerateController.complete(
        genId,
        'Mail.pdf',
        EncodingUtil.base64Encode(Blob.valueOf('%PDF-1.7 mail')),
        10,
        1
      );

      // The same update ODEmailService makes after a send.
      Datetime sentAt = Datetime.now();
      Database.update(
        new Document_Generation__c(
          Id = genId,
          Emailed_To__c = 'first@example.com',
          Emailed_At__c = sentAt
        ),
        AccessLevel.USER_MODE
      );
      // A later email replaces the log.
      Database.update(
        new Document_Generation__c(
          Id = genId,
          Emailed_To__c = 'second@example.com',
          Emailed_At__c = sentAt.addMinutes(5)
        ),
        AccessLevel.USER_MODE
      );
      Document_Generation__c g = generation(genId);
      Assert.areEqual('second@example.com', g.Emailed_To__c);
      Assert.areEqual('Succeeded', g.Status__c);

      assertRefused(
        new Document_Generation__c(Id = genId, Emailed_To__c = null),
        EMAIL_LOG_KEPT
      );
      assertRefused(
        new Document_Generation__c(Id = genId, Emailed_At__c = null),
        EMAIL_LOG_KEPT
      );

      if (ODTestFactory.canSendEmail()) {
        ODEmailService.Result res = ODEmailService.send(
          done.contentVersionId,
          new List<String>{ 'third@example.com' },
          null,
          'Your document',
          'Attached.',
          a.Id
        );
        Assert.isTrue(res.success, res.message);
        Assert.areEqual('third@example.com', generation(genId).Emailed_To__c);
      }
    }
  }

  @IsTest
  static void publishRecordsWhoPublishedAndLocksTheVersion() {
    Id otherUserId = ODTestFactory.basicUser().Id;
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Versioned',
        'Account',
        'A4',
        'Portrait'
      );
      Id v1 = ODTemplateController.saveDraft(tid, '<p>{{Name}} one</p>', '');
      Assert.areEqual(v1, ODTemplateController.publish(v1));
      Document_Template_Version__c published = [
        SELECT Status__c, Published_By__c, Published_Date__c
        FROM Document_Template_Version__c
        WHERE Id = :v1
      ];
      Assert.areEqual('Published', published.Status__c);
      Assert.areEqual(UserInfo.getUserId(), published.Published_By__c);
      Assert.isNotNull(published.Published_Date__c);

      // Draft saves still work: a new draft, then edits to it.
      Id v2 = ODTemplateController.saveDraft(tid, '<p>{{Name}} two</p>', '');
      Assert.areNotEqual(v1, v2);
      Assert.areEqual(
        v2,
        ODTemplateController.saveDraft(tid, '<p>{{Name}} two!</p>', 'p{}')
      );
      ODTemplateController.publish(v2);
      Assert.areEqual(
        'Archived',
        [SELECT Status__c FROM Document_Template_Version__c WHERE Id = :v1]
        .Status__c,
        'publishing archives the previous version'
      );

      for (Id vid : new List<Id>{ v1, v2 }) {
        assertRefused(
          new Document_Template_Version__c(
            Id = vid,
            Body_Html__c = '<p>rewritten</p>'
          ),
          VERSION_LOCKED
        );
        assertRefused(
          new Document_Template_Version__c(Id = vid, Css__c = 'p{color:red}'),
          VERSION_LOCKED
        );
        assertRefused(
          new Document_Template_Version__c(Id = vid, Query_Tree__c = '{}'),
          VERSION_LOCKED
        );
        assertRefused(
          new Document_Template_Version__c(
            Id = vid,
            Publish_Note__c = 'Rewritten'
          ),
          VERSION_LOCKED
        );
        assertRefused(
          new Document_Template_Version__c(Id = vid, Version_Number__c = 99),
          VERSION_LOCKED
        );
        assertRefused(
          new Document_Template_Version__c(Id = vid, Status__c = 'Draft'),
          VERSION_LOCKED
        );
      }
      Assert.areEqual(
        '<p>{{Name}} one</p>',
        [SELECT Body_Html__c FROM Document_Template_Version__c WHERE Id = :v1]
        .Body_Html__c
      );

      // Published By is read-only for authors, and the rule refuses any other path.
      Boolean refused = false;
      try {
        Database.update(
          new Document_Template_Version__c(
            Id = v2,
            Published_By__c = otherUserId
          ),
          AccessLevel.USER_MODE
        );
      } catch (Exception e) {
        refused = true;
      }
      Assert.isTrue(refused, 'Published By is read-only');
      try {
        Database.update(
          new Document_Template_Version__c(
            Id = v2,
            Published_By__c = otherUserId
          ),
          AccessLevel.SYSTEM_MODE
        );
        Assert.fail('Published By cannot be changed');
      } catch (DmlException e) {
        Assert.isTrue(e.getMessage().contains(VERSION_LOCKED), e.getMessage());
      }
      Assert.areEqual(
        UserInfo.getUserId(),
        [
          SELECT Published_By__c
          FROM Document_Template_Version__c
          WHERE Id = :v2
        ]
        .Published_By__c
      );

      // The Word source of a published version is fixed.
      try {
        ODTemplateController.saveSourceDocx(
          v2,
          'late.docx',
          EncodingUtil.base64Encode(Blob.valueOf('PK late'))
        );
        Assert.fail('saveSourceDocx on a published version');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('only be saved on a draft'),
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void sampleInstallerRecordsThePublisher() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = '[{"name":"Sample Card","rootObject":"Account","bodyHtml":"<h1>{{Name}}</h1>"}]';
      ODSampleInstaller.InstallResult r = ODSampleInstaller.installSamples();
      Assert.areEqual(1, r.created, String.valueOf(r.skipped));
      Document_Template_Version__c v = [
        SELECT Status__c, Published_By__c
        FROM Document_Template_Version__c
        WHERE Template__r.Name = 'Sample Card'
      ];
      Assert.areEqual('Published', v.Status__c);
      Assert.areEqual(UserInfo.getUserId(), v.Published_By__c);
    }
  }
}
