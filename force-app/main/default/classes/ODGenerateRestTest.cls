@IsTest
private class ODGenerateRestTest {
  private static Map<String, Object> call(String uri, String body) {
    RestRequest req = new RestRequest();
    req.requestURI = uri;
    req.httpMethod = 'POST';
    req.requestBody = body == null ? null : Blob.valueOf(body);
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
  static void generatesByNameIdOrUrl() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Rest Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Rest Quote',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();

      Map<String, Object> byName = call(
        '/services/apexrest/opendocs/v1/generate',
        '{"templateName":"Rest Quote","recordId":"' +
          a.Id +
          '","fileName":"api","attachToRecord":true}'
      );
      Assert.areEqual(200, byName.get('_status'));
      Assert.areEqual(true, byName.get('success'));
      Assert.isNotNull(byName.get('contentDocumentId'));

      Map<String, Object> byId = call(
        '/services/apexrest/opendocs/v1/generate',
        '{"templateId":"' + t.Id + '","recordId":"' + a.Id + '"}'
      );
      Assert.areEqual(200, byId.get('_status'));

      Map<String, Object> byUrl = call(
        '/services/apexrest/opendocs/v1/generate/Rest%20Quote',
        '{"recordId":"' + a.Id + '"}'
      );
      Assert.areEqual(200, byUrl.get('_status'), String.valueOf(byUrl));
      Assert.areEqual(
        3,
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = 'Succeeded'
        ]
      );
    }
  }

  @IsTest
  static void rejectsBadRequests() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Bad Co');
      insert a;
      Assert.areEqual(
        400,
        call('/services/apexrest/opendocs/v1/generate', '[1,2]').get('_status')
      );
      Assert.areEqual(
        400,
        call(
            '/services/apexrest/opendocs/v1/generate',
            '{"templateName":"X","recordId":"nope"}'
          )
          .get('_status')
      );
      Map<String, Object> missing = call(
        '/services/apexrest/opendocs/v1/generate',
        null
      );
      Assert.areEqual(400, missing.get('_status'));
      Assert.isTrue(
        ((String) missing.get('message')).contains('Provide recordId')
      );
      Map<String, Object> notFound = call(
        '/services/apexrest/opendocs/v1/generate',
        '{"templateName":"Nope","recordId":"' + a.Id + '"}'
      );
      Assert.areEqual(404, notFound.get('_status'));
      Assert.areEqual(false, notFound.get('success'));
      Assert.areEqual('Failed', notFound.get('status'));
      Assert.areEqual('TEMPLATE_NOT_FOUND', notFound.get('errorCode'));
    }
  }

  @IsTest
  static void namesTheFieldWithTheWrongType() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Types Co');
      insert a;
      String rid = '"recordId":"' + a.Id + '"';
      Map<String, String> bad = new Map<String, String>{
        'templateName' => '{"templateName":42,' +
        rid +
        '}',
        'templateId' => '{"templateId":["a"],' +
        rid +
        '}',
        'recordId' => '{"templateName":"X","recordId":123}',
        'fileName' => '{"templateName":"X",' +
        rid +
        ',"fileName":{}}',
        'attachToRecord' => '{"templateName":"X",' +
        rid +
        ',"attachToRecord":"no"}',
        'renderer' => '{"templateName":"X",' +
        rid +
        ',"renderer":"Fast"}',
        'emailTo' => '{"templateName":"X",' +
        rid +
        ',"emailTo":5}',
        'emailSubject' => '{"templateName":"X",' +
        rid +
        ',"emailSubject":true}',
        'emailBody' => '{"templateName":"X",' +
        rid +
        ',"emailBody":[1]}',
        'locale' => '{"templateName":"X",' +
        rid +
        ',"locale":7}'
      };
      for (String field : bad.keySet()) {
        Map<String, Object> res = call(
          '/services/apexrest/opendocs/v1/generate',
          bad.get(field)
        );
        Assert.areEqual(400, res.get('_status'), field);
        Assert.areEqual('INVALID_REQUEST', res.get('errorCode'), field);
        Assert.isTrue(
          ((String) res.get('message')).startsWith('"' + field + '"'),
          field + ': ' + res.get('message')
        );
      }
      Map<String, Object> listItem = call(
        '/services/apexrest/opendocs/v1/generate',
        '{"templateName":"X",' + rid + ',"emailTo":["a@example.com",3]}'
      );
      Assert.areEqual(400, listItem.get('_status'));
      Assert.isTrue(((String) listItem.get('message')).contains('"emailTo"'));
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM Document_Generation__c],
        'bad requests are not logged'
      );
    }
  }

  @IsTest
  static void acceptsRendererAndEmailFields() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Mail Co');
      insert a;
      ODTestFactory.template('Rest Mail', 'Account', '<p>{{Name}}</p>');
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Boolean canSend = ODTestFactory.canSendEmail();
      Test.startTest();
      Map<String, Object> asString = call(
        '/services/apexrest/opendocs/v1/generate/Rest%20Mail',
        '{"recordId":"' +
          a.Id +
          '","renderer":"native","emailTo":"one@example.com; two@example.com",' +
          '"emailSubject":"Your document","emailBody":"Attached."}'
      );
      Map<String, Object> asList = call(
        '/services/apexrest/opendocs/v1/generate/Rest%20Mail',
        '{"recordId":"' +
          a.Id +
          '","emailTo":["three@example.com"],"attachToRecord":false}'
      );
      Test.stopTest();
      for (
        Map<String, Object> res : new List<Map<String, Object>>{
          asString,
          asList
        }
      ) {
        Assert.areEqual(200, res.get('_status'), String.valueOf(res));
        Assert.areEqual('Succeeded', res.get('status'));
        if (canSend) {
          Assert.areEqual(true, res.get('emailed'), String.valueOf(res));
        } else {
          // Deliverability is off in this org: the email failure is a warning, not an error.
          Assert.areEqual(false, res.get('emailed'));
          Assert.isFalse(
            ((List<Object>) res.get('warnings')).isEmpty(),
            String.valueOf(res)
          );
        }
      }
      if (canSend) {
        Id firstId = (Id) asString.get('generationId');
        Assert.areEqual(
          'one@example.com, two@example.com',
          [
            SELECT Emailed_To__c
            FROM Document_Generation__c
            WHERE Id = :firstId
          ]
          .Emailed_To__c
        );
      }
    }
  }

  @IsTest
  static void queuedIs202AndMissingRecordIs404() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Codes Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Rest Codes',
        'Account',
        '{{Name}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.maxSyncDocuments = 0;
      Test.startTest();
      Map<String, Object> queued = call(
        '/services/apexrest/opendocs/v1/generate',
        '{"templateId":"' + t.Id + '","recordId":"' + a.Id + '"}'
      );
      Assert.areEqual(202, queued.get('_status'), String.valueOf(queued));
      Assert.areEqual('Queued', queued.get('status'));
      Assert.areEqual(true, queued.get('success'));
      Assert.isNull(queued.get('contentDocumentId'));
      ODGenerationService.maxSyncDocuments = null;
      Test.stopTest();
      Id queuedId = (Id) queued.get('generationId');
      Assert.areEqual(
        'Succeeded',
        [
          SELECT Status__c
          FROM Document_Generation__c
          WHERE Id = :queuedId
        ]
        .Status__c
      );

      Account gone = new Account(Name = 'Gone');
      insert gone;
      Id goneId = gone.Id;
      delete gone;
      Map<String, Object> missing = call(
        '/services/apexrest/opendocs/v1/generate',
        '{"templateId":"' + t.Id + '","recordId":"' + goneId + '"}'
      );
      Assert.areEqual(404, missing.get('_status'), String.valueOf(missing));
      Assert.areEqual('RECORD_NOT_FOUND', missing.get('errorCode'));

      update new Document_Template__c(Id = t.Id, Active__c = false);
      Map<String, Object> inactive = call(
        '/services/apexrest/opendocs/v1/generate',
        '{"templateId":"' + t.Id + '","recordId":"' + a.Id + '"}'
      );
      Assert.areEqual(422, inactive.get('_status'));
      Assert.areEqual('TEMPLATE_INACTIVE', inactive.get('errorCode'));
    }
  }

  @IsTest
  static void passesLocaleAndLanguage() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Locale Co', AnnualRevenue = 1234);
      insert a;
      ODTestFactory.template(
        'Rest Locale',
        'Account',
        '{{number AnnualRevenue 2}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Map<String, Object> ok = call(
        '/services/apexrest/opendocs/v1/generate/Rest%20Locale',
        '{"recordId":"' + a.Id + '","locale":"de-DE","language":"de"}'
      );
      Assert.areEqual(200, ok.get('_status'), String.valueOf(ok));

      Map<String, Object> unsupported = call(
        '/services/apexrest/opendocs/v1/generate/Rest%20Locale',
        '{"recordId":"' + a.Id + '","locale":"tr_TR"}'
      );
      Assert.areEqual(400, unsupported.get('_status'));
      Assert.isTrue(
        ((String) unsupported.get('message')).contains('not supported'),
        String.valueOf(unsupported)
      );

      Map<String, Object> badLanguage = call(
        '/services/apexrest/opendocs/v1/generate/Rest%20Locale',
        '{"recordId":"' + a.Id + '","language":42}'
      );
      Assert.areEqual(400, badLanguage.get('_status'));
      Assert.areEqual(
        '"language" must be a string.',
        badLanguage.get('message'),
        String.valueOf(badLanguage)
      );

      Map<String, Object> malformedLanguage = call(
        '/services/apexrest/opendocs/v1/generate/Rest%20Locale',
        '{"recordId":"' + a.Id + '","language":"42"}'
      );
      Assert.areEqual(400, malformedLanguage.get('_status'));
      Assert.areEqual('INVALID_LOCALE', malformedLanguage.get('errorCode'));
      Assert.isTrue(
        ((String) malformedLanguage.get('message')).contains('Language "42"'),
        String.valueOf(malformedLanguage)
      );
    }
  }

  @IsTest
  static void passesWatermark() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Draft Co');
      insert a;
      ODTestFactory.template('Rest Draft', 'Account', '{{Name}}');
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      ODGenerationService.rendererOverride = fake;
      Map<String, Object> ok = call(
        '/services/apexrest/opendocs/v1/generate/Rest%20Draft',
        '{"recordId":"' + a.Id + '","watermark":"DRAFT"}'
      );
      Assert.areEqual(200, ok.get('_status'), String.valueOf(ok));
      Assert.areEqual(new List<String>{ 'DRAFT' }, fake.watermarks);

      Map<String, Object> wrongType = call(
        '/services/apexrest/opendocs/v1/generate/Rest%20Draft',
        '{"recordId":"' + a.Id + '","watermark":true}'
      );
      Assert.areEqual(400, wrongType.get('_status'));
      Assert.areEqual(
        '"watermark" must be a string.',
        wrongType.get('message'),
        String.valueOf(wrongType)
      );

      Map<String, Object> tooLong = call(
        '/services/apexrest/opendocs/v1/generate/Rest%20Draft',
        '{"recordId":"' +
          a.Id +
          '","watermark":"' +
          'x'.repeat(ODGenerationService.MAX_WATERMARK_CHARS + 1) +
          '"}'
      );
      Assert.areEqual(400, tooLong.get('_status'), String.valueOf(tooLong));
      Assert.areEqual('INVALID_REQUEST', tooLong.get('errorCode'));
    }
  }
}
