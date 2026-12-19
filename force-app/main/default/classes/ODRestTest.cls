@IsTest
private class ODRestTest {
  private static Map<String, Object> body(String raw) {
    return (Map<String, Object>) JSON.deserializeUntyped(raw);
  }

  private static String fieldError(Map<String, Object> b, String reader) {
    try {
      switch on reader {
        when 'text' {
          ODRest.textField(b, 'f');
        }
        when 'id' {
          ODRest.idField(b, 'f');
        }
        when else {
          ODRest.booleanField(b, 'f');
        }
      }
    } catch (ODRest.FieldException e) {
      return e.getMessage();
    }
    return null;
  }

  @IsTest
  static void readersReturnValuesAndNulls() {
    System.runAs(ODTestFactory.adminUser()) {
      Id userId = UserInfo.getUserId();
      Map<String, Object> b = body(
        '{"t":"hi","i":" ' + userId + ' ","blank":"  ","b":false}'
      );
      Assert.areEqual('hi', ODRest.textField(b, 't'));
      Assert.areEqual(userId, ODRest.idField(b, 'i'));
      Assert.isNull(ODRest.idField(b, 'blank'));
      Assert.areEqual(false, ODRest.booleanField(b, 'b'));
      Assert.isNull(ODRest.textField(b, 'missing'));
      Assert.isNull(ODRest.idField(b, 'missing'));
      Assert.isNull(ODRest.booleanField(b, 'missing'));
    }
  }

  @IsTest
  static void wrongTypeNamesTheField() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        '"f" must be a string.',
        fieldError(body('{"f":1}'), 'text')
      );
      String idMessage = '"f" must be a Salesforce Id, as a string.';
      Assert.areEqual(idMessage, fieldError(body('{"f":12}'), 'id'));
      Assert.areEqual(idMessage, fieldError(body('{"f":"nope"}'), 'id'));
      Assert.areEqual(
        '"f" must be true or false.',
        fieldError(body('{"f":"true"}'), 'boolean')
      );
    }
  }

  @IsTest
  static void readsDatetimes() {
    System.runAs(ODTestFactory.adminUser()) {
      Datetime stamp = Datetime.newInstanceGmt(2026, 12, 15, 9, 30, 5);
      Map<String, Object> b = body(
        '{"s":' + JSON.serialize(stamp) + ',"z":"2026-12-15T09:30:05Z"}'
      );
      Assert.areEqual(
        stamp,
        ODRest.datetimeField(b, 's'),
        'a stamp round-trips'
      );
      Assert.areEqual(stamp, ODRest.datetimeField(b, 'z'));
      Assert.isNull(ODRest.datetimeField(b, 'missing'));
      String message = '"f" must be a date and time, as an ISO 8601 string.';
      for (String bad : new List<String>{ '{"f":1}', '{"f":"yesterday"}' }) {
        try {
          ODRest.datetimeField(body(bad), 'f');
          Assert.fail('Expected a FieldException for ' + bad);
        } catch (ODRest.FieldException e) {
          Assert.areEqual(message, e.getMessage());
        }
      }
    }
  }

  @IsTest
  static void parsesTheBody() {
    System.runAs(ODTestFactory.adminUser()) {
      RestRequest req = new RestRequest();
      Assert.isTrue(ODRest.parseBody(req).isEmpty());
      req.requestBody = Blob.valueOf('{"a":"b"}');
      Assert.areEqual('b', ODRest.parseBody(req).get('a'));
      for (String bad : new List<String>{ '[1]', '{not json' }) {
        req.requestBody = Blob.valueOf(bad);
        try {
          ODRest.parseBody(req);
          Assert.fail('Expected a FieldException for ' + bad);
        } catch (ODRest.FieldException e) {
          Assert.areEqual(
            'The request body must be a JSON object.',
            e.getMessage()
          );
        }
      }
    }
  }

  @IsTest
  static void readsTheLastSegmentAndIds() {
    System.runAs(ODTestFactory.adminUser()) {
      RestRequest req = new RestRequest();
      Assert.areEqual('', ODRest.lastSegment(req));
      req.requestURI = '/opendocs/v1/generate/My%20Quote';
      Assert.areEqual('My Quote', ODRest.lastSegment(req));
      Assert.areEqual(UserInfo.getUserId(), ODRest.toId(UserInfo.getUserId()));
      Assert.isNull(ODRest.toId(' '));
      Assert.isNull(ODRest.toId('nope'));
    }
  }

  @IsTest
  static void respondsWithJson() {
    System.runAs(ODTestFactory.adminUser()) {
      RestResponse res = new RestResponse();
      ODRest.respondError(res, 404, 'NOT_FOUND', 'Gone.');
      Assert.areEqual(404, res.statusCode);
      Assert.areEqual(
        new Map<String, Object>{
          'errorCode' => 'NOT_FOUND',
          'message' => 'Gone.'
        },
        JSON.deserializeUntyped(res.responseBody.toString())
      );
      ODGenerationService.Result r = new ODGenerationService.Result();
      r.message = 'Hi';
      ODRest.respond(res, 200, r, true);
      Assert.areEqual(200, res.statusCode);
      Map<String, Object> out = (Map<String, Object>) JSON.deserializeUntyped(
        res.responseBody.toString()
      );
      Assert.areEqual('Hi', out.get('message'));
      Assert.isFalse(out.containsKey('errorCode'));
    }
  }
}
