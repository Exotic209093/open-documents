/** Word templates in the Flow actions, the REST resource and template search. */
@IsTest
private class ODWordActionsTest {
  private static Document_Template__c letter() {
    Document_Template__c t = ODDocxTestData.wordTemplate(
      'Word Letter',
      'Account',
      ODDocxTestData.accountLetter(),
      'Published'
    );
    update new Document_Template__c(
      Id = t.Id,
      File_Name_Pattern__c = 'Letter {{Name}}',
      Description__c = 'Letter in Word'
    );
    return t;
  }

  private static Map<String, Object> rest(String body) {
    RestRequest req = new RestRequest();
    req.requestURI = '/services/apexrest/opendocs/v1/generate';
    req.httpMethod = 'POST';
    req.requestBody = Blob.valueOf(body);
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODGenerateRest.generate();
    Map<String, Object> out = (Map<String, Object>) JSON.deserializeUntyped(
      RestContext.response.responseBody.toString()
    );
    out.put('_status', RestContext.response.statusCode);
    return out;
  }

  @IsTest
  static void flowActionMakesDocxAndRefusesPdfWithoutARenderer() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter();
      Account a = ODTestFactory.accountWithContacts('Acme', 1);
      ODGenerateDocumentAction.Input docx = new ODGenerateDocumentAction.Input();
      docx.templateName = 'Word Letter';
      docx.recordId = a.Id;
      docx.format = 'DOCX';
      ODGenerateDocumentAction.Input pdf = new ODGenerateDocumentAction.Input();
      pdf.templateId = t.Id;
      pdf.recordId = a.Id;
      pdf.format = 'PDF';
      List<ODGenerateDocumentAction.Output> outs = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ docx, pdf }
      );
      Assert.areEqual('Succeeded', outs[0].status, outs[0].message);
      Assert.isNotNull(outs[0].contentDocumentId);
      Assert.areEqual(
        'Letter Acme.docx',
        [
          SELECT PathOnClient
          FROM ContentVersion
          WHERE Id = :outs[0].contentVersionId
        ]
        .PathOnClient
      );
      Assert.areEqual('Failed', outs[1].status);
      Assert.isFalse(outs[1].success);
      Assert.areEqual(
        ODGenerationService.ERR_PDF_NEEDS_RENDERER,
        outs[1].errorCode,
        outs[1].message
      );
      Assert.isNull(outs[1].contentDocumentId);
    }
  }

  @IsTest
  static void restMakesDocxAndRefusesPdfOrABadFormat() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter();
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      Map<String, Object> ok = rest(
        '{"templateId":"' +
          t.Id +
          '","recordId":"' +
          a.Id +
          '","format":"docx"}'
      );
      Assert.areEqual(200, ok.get('_status'), String.valueOf(ok));
      Assert.areEqual('Succeeded', ok.get('status'));
      Assert.isNotNull(ok.get('contentDocumentId'));

      // Blank format: the template's own (DOCX here).
      Map<String, Object> byDefault = rest(
        '{"templateName":"Word Letter","recordId":"' + a.Id + '"}'
      );
      Assert.areEqual(200, byDefault.get('_status'), String.valueOf(byDefault));

      Map<String, Object> pdf = rest(
        '{"templateId":"' + t.Id + '","recordId":"' + a.Id + '","format":"PDF"}'
      );
      Assert.areEqual(422, pdf.get('_status'), String.valueOf(pdf));
      Assert.areEqual(
        ODGenerationService.ERR_PDF_NEEDS_RENDERER,
        pdf.get('errorCode')
      );

      Map<String, Object> bad = rest(
        '{"templateId":"' + t.Id + '","recordId":"' + a.Id + '","format":"RTF"}'
      );
      Assert.areEqual(400, bad.get('_status'), String.valueOf(bad));
      Assert.areEqual('INVALID_REQUEST', bad.get('errorCode'));
      Assert.isTrue(
        String.valueOf(bad.get('message')).contains('"format"'),
        String.valueOf(bad)
      );
    }
  }

  @IsTest
  static void templateSearchShowsTypeAndFormat() {
    System.runAs(ODTestFactory.adminUser()) {
      letter();
      ODTestFactory.template('Html Quote', 'Account', '<p>{{Name}}</p>');
      ODFindTemplatesAction.Input i = new ODFindTemplatesAction.Input();
      i.objectApiName = 'Account';
      ODFindTemplatesAction.Output o = ODFindTemplatesAction.find(
        new List<ODFindTemplatesAction.Input>{ i }
      )[0];
      Assert.areEqual(
        new List<String>{ 'Html Quote', 'Word Letter' },
        o.templateNames
      );
      Assert.areEqual(new List<String>{ 'HTML', 'Word' }, o.templateTypes);
      Assert.areEqual(new List<String>{ 'PDF', 'DOCX' }, o.outputFormats);
      Assert.isTrue(
        o.summary.contains('Word Letter [Word, DOCX]: Letter in Word'),
        o.summary
      );
      Assert.isTrue(o.summary.contains('Html Quote [HTML, PDF]'), o.summary);
    }
  }

  @IsTest
  static void bulkRunRefusesACombinedPdfOfAWordTemplate() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = letter();
      List<Account> accs = ODTestFactory.accounts(2);
      List<Id> ids = new List<Id>{ accs[0].Id, accs[1].Id };
      ODBatchGenerateAction.Input combined = new ODBatchGenerateAction.Input();
      combined.templateId = t.Id;
      combined.recordIds = ids;
      combined.combinedPdf = true;
      ODBatchGenerateAction.Input byName = new ODBatchGenerateAction.Input();
      byName.templateName = 'Word Letter';
      byName.recordIds = ids;
      byName.combinedPdf = true;
      ODBatchGenerateAction.Input files = new ODBatchGenerateAction.Input();
      files.templateId = t.Id;
      files.recordIds = ids;
      files.zip = true;
      // The template type is read once for all inputs, not once per input.
      Integer q0 = Limits.getQueries();
      List<ODBatchGenerateAction.Output> refused = ODBatchGenerateAction.start(
        new List<ODBatchGenerateAction.Input>{ combined, byName, combined }
      );
      Assert.areEqual(
        1,
        Limits.getQueries() - q0,
        'one query for three inputs'
      );
      Assert.areEqual(3, refused.size());
      Assert.isFalse(refused[2].success);

      Test.startTest();
      List<ODBatchGenerateAction.Output> outs = ODBatchGenerateAction.start(
        new List<ODBatchGenerateAction.Input>{ combined, byName, files }
      );
      Test.stopTest();
      for (Integer k = 0; k < 2; k++) {
        Assert.isFalse(outs[k].success);
        Assert.isNull(outs[k].jobId);
        Assert.isTrue(
          outs[k].message.contains('Word template') &&
          outs[k].message.contains('combined PDF'),
          outs[k].message
        );
      }
      Assert.isTrue(outs[2].success, outs[2].message);
      // Each record got a Word file.
      Assert.areEqual(
        2,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded' AND Output_Format__c = 'DOCX'
        ]
      );
    }
  }
}
