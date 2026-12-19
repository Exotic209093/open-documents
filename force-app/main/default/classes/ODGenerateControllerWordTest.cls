@IsTest
private class ODGenerateControllerWordTest {
  @IsTest
  static void generateWordSavesTheWordFile() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODDocxTestData.wordTemplate(
        'Word Letter',
        'Account',
        ODDocxTestData.accountLetter(),
        'Published'
      );
      // The card asks for Word output even when the template's default format is PDF.
      update new Document_Template__c(
        Id = t.Id,
        Output_Format__c = ODMergeService.FORMAT_PDF,
        File_Name_Pattern__c = 'Letter {{Name}}'
      );
      Account a = ODTestFactory.accountWithContacts('Acme', 1);
      ODGenerateController.CompleteResult r = ODGenerateController.generateWord(
        t.Id,
        a.Id
      );
      Assert.isNotNull(r.generationId);
      Assert.isNotNull(r.contentDocumentId);
      Assert.areEqual('Letter Acme.docx', r.fileName);
      ContentVersion cv = [
        SELECT VersionData, FirstPublishLocationId
        FROM ContentVersion
        WHERE Id = :r.contentVersionId
      ];
      Assert.areEqual(a.Id, cv.FirstPublishLocationId);
      Assert.isTrue(
        ODDocxTestData.text(
            ODDocxTestData.parts(cv.VersionData)
              .get(ODDocxPackage.DOCUMENT_PART)
          )
          .contains('Dear Acme,'),
        'filled'
      );
      Document_Generation__c g = [
        SELECT Renderer__c, Output_Format__c, Status__c
        FROM Document_Generation__c
        WHERE Id = :r.generationId
      ];
      Assert.areEqual('Native', g.Renderer__c);
      Assert.areEqual('DOCX', g.Output_Format__c);
      Assert.areEqual('Succeeded', g.Status__c);
    }
  }

  @IsTest
  static void generateWordRefusesHtmlTemplatesAndReportsFailures() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      Document_Template__c html = ODTestFactory.template(
        'Html',
        'Account',
        '<p>{{Name}}</p>'
      );
      try {
        ODGenerateController.generateWord(html.Id, a.Id);
        Assert.fail('HTML template');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains(ODTemplateController.NOT_WORD_TEMPLATE),
          e.getMessage()
        );
      }
      Document_Template__c empty = ODDocxTestData.wordTemplate(
        'Empty',
        'Account',
        null,
        'Published'
      );
      try {
        ODGenerateController.generateWord(empty.Id, a.Id);
        Assert.fail('no Word file');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('no Word file'), e.getMessage());
      }
    }
  }
}
