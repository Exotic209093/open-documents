@IsTest
private class ODTemplateLintRestTest {
  private static final String BODY = '<p>{{Nmae}}</p>\n{{#if Name}}\n<div style="display: flex">x</div>';

  private static RestResponse post(String json, String verbose) {
    RestRequest req = new RestRequest();
    req.requestURI = '/services/apexrest/opendocs/v1/lint';
    req.httpMethod = 'POST';
    req.requestBody = Blob.valueOf(json);
    if (verbose != null) {
      req.params.put('verbose', verbose);
    }
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODTemplateLintRest.lint();
    return RestContext.response;
  }

  private static Map<String, Object> read(RestResponse res) {
    return (Map<String, Object>) JSON.deserializeUntyped(
      res.responseBody.toString()
    );
  }

  private static String body(Map<String, Object> m) {
    return JSON.serialize(m);
  }

  @IsTest
  static void terseHasErrorsAndWarningsWithPositions() {
    System.runAs(ODTestFactory.adminUser()) {
      RestResponse res = post(
        body(
          new Map<String, Object>{ 'html' => BODY, 'rootObject' => 'Account' }
        ),
        null
      );
      Assert.areEqual(200, res.statusCode, res.responseBody.toString());
      Map<String, Object> out = read(res);
      Assert.areEqual(false, out.get('ok'));

      List<Object> e = (List<Object>) out.get('e');
      Assert.areEqual(1, e.size(), String.valueOf(e));
      List<Object> unclosed = (List<Object>) e[0];
      Assert.areEqual(3, unclosed.size());
      Assert.areEqual(2, unclosed[0], 'line of {{#if}}');
      Assert.areEqual(1, unclosed[1], 'column of {{#if}}');
      Assert.isTrue(
        ((String) unclosed[2]).contains('if'),
        (String) unclosed[2]
      );

      List<Object> w = (List<Object>) out.get('w');
      Assert.areEqual(2, w.size(), String.valueOf(w));
      List<Object> field = (List<Object>) w[0];
      Assert.areEqual(1, field[0]);
      Assert.areEqual(6, field[1], 'column of Nmae in {{Nmae}}');
      Assert.areEqual(ODTemplateLint.FEATURE_FIELD, field[2]);
      Assert.isTrue(((String) field[3]).contains('Nmae'), (String) field[3]);
      List<Object> flex = (List<Object>) w[1];
      Assert.areEqual(3, flex[0], 'line of display: flex');
      Assert.isNotNull(flex[1]);
      Assert.areEqual('flexbox', flex[2]);
    }
  }

  @IsTest
  static void terseIsSmallerThanValidate() {
    System.runAs(ODTestFactory.adminUser()) {
      String terse = post(
          body(
            new Map<String, Object>{ 'html' => BODY, 'rootObject' => 'Account' }
          ),
          null
        )
        .responseBody.toString();
      Document_Template__c t = ODTestFactory.template(
        'Lint Doc',
        'Account',
        '{{Name}}'
      );
      String validate = JSON.serialize(
        ODTemplateController.validate(BODY, null, t.Id)
      );
      Assert.isTrue(
        terse.length() <= validate.length() * 0.6,
        terse.length() + ' vs ' + validate.length()
      );
    }
  }

  @IsTest
  static void verboseIsValidationResultWithoutOffset() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODTestFactory.template(
        'Lint Verbose',
        'Account',
        '{{Name}}'
      );
      RestResponse res = post(
        body(new Map<String, Object>{ 'html' => BODY, 'templateId' => t.Id }),
        '1'
      );
      Assert.areEqual(200, res.statusCode);
      Map<String, Object> out = read(res);
      Assert.areEqual(false, out.get('valid'));
      Assert.areEqual(1, ((List<Object>) out.get('errors')).size());
      List<Object> warnings = (List<Object>) out.get('warnings');
      Assert.areEqual(2, warnings.size(), String.valueOf(warnings));
      Map<String, Object> first = (Map<String, Object>) warnings[0];
      Assert.areEqual(ODTemplateLint.FEATURE_FIELD, first.get('feature'));
      Assert.areEqual(1, first.get('line'));
      for (Object o : warnings) {
        Assert.isFalse(
          ((Map<String, Object>) o).containsKey('offset'),
          'the internal offset is not serialised'
        );
      }
    }
  }

  @IsTest
  static void cleanBodyWithoutRootObjectIsOk() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> out = read(
        post(body(new Map<String, Object>{ 'html' => '<p>{{Nmae}}</p>' }), null)
      );
      Assert.areEqual(true, out.get('ok'));
      Assert.isTrue(((List<Object>) out.get('e')).isEmpty());
      Assert.isTrue(
        ((List<Object>) out.get('w')).isEmpty(),
        'no field warnings without a root object'
      );
    }
  }

  @IsTest
  static void badInputIs400AndMissingTemplateIs404() {
    System.runAs(ODTestFactory.adminUser()) {
      RestResponse missing = post('{}', null);
      Assert.areEqual(400, missing.statusCode);
      Assert.areEqual(
        ODGenerationService.ERR_INVALID_REQUEST,
        read(missing).get('errorCode')
      );

      RestResponse wrongType = post('{"html": 5}', null);
      Assert.areEqual(400, wrongType.statusCode);
      Assert.areEqual(
        '"html" must be a string.',
        read(wrongType).get('message')
      );

      RestResponse notJson = post('[1]', null);
      Assert.areEqual(400, notJson.statusCode);

      Document_Template__c t = ODTestFactory.template(
        'Lint Gone',
        'Account',
        '{{Name}}'
      );
      Id gone = t.Id;
      delete t;
      RestResponse notFound = post(
        body(
          new Map<String, Object>{ 'html' => '{{Name}}', 'templateId' => gone }
        ),
        null
      );
      Assert.areEqual(404, notFound.statusCode);
      Assert.areEqual(
        ODGenerationService.ERR_TEMPLATE_NOT_FOUND,
        read(notFound).get('errorCode')
      );
    }
  }
}
