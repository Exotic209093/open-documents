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
      Assert.areEqual(422, notFound.get('_status'));
      Assert.areEqual(false, notFound.get('success'));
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
      Assert.isTrue(
        ((String) badLanguage.get('message')).contains('Language "42"'),
        String.valueOf(badLanguage)
      );
    }
  }
}
