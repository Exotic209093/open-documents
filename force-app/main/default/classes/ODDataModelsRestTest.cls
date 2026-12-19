/**
 * ODDataModelsRest (Data Models PR 15): GET, PUT, POST publish and POST preview on
 * /opendocs/v1/models, with the 400, 403, 404, 409 and 422 answers.
 */
@IsTest
private class ODDataModelsRestTest {
  private static final String GOOD =
    '{"format":1,"root":"Opportunity","nodes":[' +
    '{"id":"n1","kind":"parent","path":"Account"}]}';

  private static Object send(String method, String tail, Object body) {
    RestRequest req = new RestRequest();
    req.requestURI = '/opendocs/v1/models' + tail;
    req.httpMethod = method;
    req.requestBody = Blob.valueOf(
      body == null
        ? ''
        : body instanceof String ? (String) body : JSON.serialize(body)
    );
    RestContext.request = req;
    RestContext.response = new RestResponse();
    if (method == 'GET') {
      ODDataModelsRest.getModels();
    } else if (method == 'PUT') {
      ODDataModelsRest.putModel();
    } else {
      ODDataModelsRest.postModel();
    }
    return JSON.deserializeUntyped(
      RestContext.response.responseBody.toString()
    );
  }

  private static Map<String, Object> call(
    String method,
    String tail,
    Object body
  ) {
    return (Map<String, Object>) send(method, tail, body);
  }

  private static Integer status() {
    return RestContext.response.statusCode;
  }

  private static Object parsed(String text) {
    return JSON.deserializeUntyped(text);
  }

  @IsTest
  static void putCreatesSavesAndPublishes() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> created = call(
        'PUT',
        '/Quote%20data',
        new Map<String, Object>{
          'definition' => parsed(GOOD),
          'description' => 'For quotes'
        }
      );
      Assert.areEqual(201, status(), String.valueOf(created));
      Assert.areEqual(1, created.get('versionNumber'));
      Assert.areEqual(0, ((List<Object>) created.get('e')).size());
      Document_Data_Model__c m = [
        SELECT Name, Root_Object__c, Description__c
        FROM Document_Data_Model__c
      ];
      Assert.areEqual('Quote data', m.Name);
      Assert.areEqual('Opportunity', m.Root_Object__c, 'from the definition');
      Assert.areEqual('For quotes', m.Description__c);

      // Update by Id with the stamp, as a JSON string.
      Map<String, Object> saved = call(
        'PUT',
        '/' + created.get('modelId'),
        new Map<String, Object>{
          'definition' => GOOD,
          'expectedStamp' => created.get('stamp')
        }
      );
      Assert.areEqual(200, status(), String.valueOf(saved));
      Map<String, Object> stale = call(
        'PUT',
        '/Quote data',
        new Map<String, Object>{
          'definition' => GOOD,
          'expectedStamp' => '2000-01-01T00:00:00.000Z'
        }
      );
      Assert.areEqual(409, status(), String.valueOf(stale));
      Assert.areEqual('DRAFT_CONFLICT', stale.get('errorCode'));

      Map<String, Object> published = call(
        'POST',
        '/quote%20data/publish',
        new Map<String, Object>{ 'note' => 'v1' }
      );
      Assert.areEqual(200, status(), String.valueOf(published));
      Assert.areEqual(1, published.get('version'));
      Map<String, Object> again = call('POST', '/Quote data/publish', null);
      Assert.areEqual(422, status());
      Assert.areEqual('NO_DRAFT', again.get('errorCode'));

      Map<String, Object> got = call('GET', '/Quote%20data', null);
      Assert.areEqual(200, status(), String.valueOf(got));
      Assert.areEqual('Opportunity', got.get('object'));
      Assert.areEqual(1, got.get('activeVersion'));
      Assert.areEqual('Published', got.get('status'));
      Assert.areEqual(true, got.get('canEdit'));
      Map<String, Object> def = (Map<String, Object>) got.get('definition');
      Assert.areEqual('v1', def.get('notes'));
      Assert.areEqual(1, ((List<Object>) def.get('nodes')).size());

      List<Object> rows = (List<Object>) send('GET', '', null);
      Assert.areEqual(1, rows.size());
      Map<String, Object> row = (Map<String, Object>) rows[0];
      Assert.areEqual(1, row.get('nodes'));
      Assert.areEqual(false, row.get('hasDraft'));
    }
  }

  @IsTest
  static void listFiltersByObject() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDataModelController.createModel('A', 'Account', null);
      ODDataModelController.createModel('O', 'Opportunity', null);
      RestRequest req = new RestRequest();
      req.requestURI = '/opendocs/v1/models';
      req.httpMethod = 'GET';
      req.addParameter('object', 'account');
      RestContext.request = req;
      RestContext.response = new RestResponse();
      ODDataModelsRest.getModels();
      List<Object> rows = (List<Object>) JSON.deserializeUntyped(
        RestContext.response.responseBody.toString()
      );
      Assert.areEqual(1, rows.size());
      Assert.areEqual('A', ((Map<String, Object>) rows[0]).get('name'));
    }
  }

  @IsTest
  static void refusesBadRequests() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDataModelController.createModel('M', 'Opportunity', null);
      List<List<Object>> cases = new List<List<Object>>{
        new List<Object>{
          'PUT',
          '/M',
          new Map<String, Object>(),
          400,
          'INVALID_REQUEST'
        },
        new List<Object>{
          'PUT',
          '',
          new Map<String, Object>{ 'definition' => GOOD },
          400,
          'INVALID_REQUEST'
        },
        new List<Object>{
          'PUT',
          '/M',
          new Map<String, Object>{ 'definition' => 'nope' },
          422,
          'INVALID_MODEL_JSON'
        },
        new List<Object>{
          'PUT',
          '/M',
          new Map<String, Object>{ 'definition' => '{"format":9,"nodes":[]}' },
          422,
          'UNSUPPORTED_MODEL_FORMAT'
        },
        new List<Object>{
          'PUT',
          '/M',
          new Map<String, Object>{
            'definition' => GOOD,
            'rootObject' => 'Account'
          },
          400,
          'INVALID_REQUEST'
        },
        new List<Object>{
          'PUT',
          '/New',
          new Map<String, Object>{ 'definition' => '{"format":1,"nodes":[]}' },
          400,
          'INVALID_REQUEST'
        },
        new List<Object>{
          'PUT',
          '/M',
          new Map<String, Object>{ 'definition' => 5 },
          400,
          'INVALID_REQUEST'
        },
        new List<Object>{
          'PUT',
          '/' + ODTestFactory.fakeId(Document_Data_Model__c.SObjectType),
          new Map<String, Object>{ 'definition' => GOOD },
          404,
          'MODEL_NOT_FOUND'
        },
        new List<Object>{ 'GET', '/Nobody', null, 404, 'MODEL_NOT_FOUND' },
        new List<Object>{
          'POST',
          '/Nobody/publish',
          null,
          404,
          'MODEL_NOT_FOUND'
        },
        new List<Object>{ 'POST', '/M', null, 400, 'INVALID_REQUEST' }
      };
      for (List<Object> c : cases) {
        Map<String, Object> out = call((String) c[0], (String) c[1], c[2]);
        Assert.areEqual(c[3], status(), c[0] + ' ' + c[1] + ': ' + out);
        Assert.areEqual(c[4], out.get('errorCode'), c[0] + ' ' + c[1]);
      }
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM Document_Data_Model__c],
        'nothing created'
      );
    }
  }

  @IsTest
  static void publishRefusesErrors() {
    System.runAs(ODTestFactory.adminUser()) {
      call(
        'PUT',
        '/M',
        new Map<String, Object>{
          'definition' => '{"format":1,"root":"Opportunity","nodes":[{"id":"n1","kind":"parent","path":"Nope"}]}'
        }
      );
      Assert.areEqual(201, status());
      Map<String, Object> out = call('POST', '/M/publish', null);
      Assert.areEqual(422, status(), String.valueOf(out));
      Assert.areEqual('MODEL_ERRORS', out.get('errorCode'));
      List<Object> e = (List<Object>) out.get('e');
      Assert.isFalse(e.isEmpty());
      Assert.areEqual('n1', ((List<Object>) e[0])[0]);
      Assert.areEqual(
        'Draft',
        [SELECT Status__c FROM Document_Data_Model_Version__c].Status__c
      );
    }
  }

  @IsTest
  static void enforcesPermissions() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDataModelController.createModel('M', 'Opportunity', null);
    }
    System.runAs(ODTestFactory.basicUser()) {
      Map<String, Object> got = call('GET', '/M', null);
      Assert.areEqual(200, status(), String.valueOf(got));
      Assert.areEqual(false, got.get('canEdit'));
      Map<String, Object> put = call(
        'PUT',
        '/M',
        new Map<String, Object>{ 'definition' => GOOD }
      );
      Assert.areEqual(403, status());
      Assert.areEqual('NO_ACCESS', put.get('errorCode'));
      call('POST', '/M/publish', null);
      Assert.areEqual(403, status());
    }
    System.runAs(ODTestFactory.noAccessUser()) {
      Map<String, Object> got = call('GET', '/M', null);
      Assert.areEqual(403, status(), String.valueOf(got));
      Assert.areEqual('NO_ACCESS', got.get('errorCode'));
    }
  }

  @IsTest
  static void previewsARecordsData() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 2);
      Opportunity o = new Opportunity(
        Name = 'Deal',
        AccountId = a.Id,
        StageName = 'Prospecting',
        CloseDate = Date.today()
      );
      insert o;
      call(
        'PUT',
        '/M',
        new Map<String, Object>{ 'definition' => parsed(GOOD) }
      );
      Assert.areEqual(201, status());

      Map<String, Object> out = call(
        'POST',
        '/M/preview',
        new Map<String, Object>{ 'recordId' => o.Id }
      );
      Assert.areEqual(200, status(), String.valueOf(out));
      Map<String, Object> data = (Map<String, Object>) out.get('data');
      Assert.areEqual('Deal', data.get('name'));
      Assert.areEqual(
        a.Id,
        ((Map<String, Object>) data.get('account')).get('id'),
        'a lookup node with no fields loads its Id'
      );
      List<Object> nodes = (List<Object>) out.get('nodes');
      Assert.areEqual('n1', ((Map<String, Object>) nodes[0]).get('nodeId'));
      Assert.areEqual(1, ((Map<String, Object>) nodes[0]).get('rows'));
      List<Object> steps = (List<Object>) out.get('steps');
      Assert.isTrue(((Map<String, Object>) steps[0]).containsKey('soql'));
      Assert.isNotNull(out.get('limits'));

      // An unsaved definition, with a list on the looked-up account.
      out = call(
        'POST',
        '/M/preview',
        new Map<String, Object>{
          'recordId' => o.Id,
          'maxRowsPerList' => 1,
          'definition' => parsed(
            '{"format":1,"root":"Opportunity","nodes":[{"id":"n1","kind":"parent","path":"Account",' +
            '"nodes":[{"id":"n2","kind":"children","path":"Contacts","fields":["LastName"],"limit":10}]}]}'
          )
        }
      );
      Assert.areEqual(200, status(), String.valueOf(out));
      Map<String, Object> second = (Map<String, Object>) ((List<Object>) out.get(
        'nodes'
      ))[1];
      Assert.areEqual('Account.Contacts', second.get('path'));
      Assert.areEqual(2, second.get('rows'));
      Assert.areEqual(true, second.get('truncated'));

      // Errors.
      out = call('POST', '/M/preview', new Map<String, Object>());
      Assert.areEqual(400, status());
      out = call(
        'POST',
        '/M/preview',
        new Map<String, Object>{ 'recordId' => o.Id, 'maxRowsPerList' => 'x' }
      );
      Assert.areEqual(400, status());
      out = call(
        'POST',
        '/M/preview',
        new Map<String, Object>{ 'recordId' => a.Id }
      );
      Assert.areEqual(400, status());
      Assert.areEqual('WRONG_OBJECT', out.get('errorCode'));
      out = call(
        'POST',
        '/M/preview',
        new Map<String, Object>{
          'recordId' => ODTestFactory.fakeId(Opportunity.SObjectType)
        }
      );
      Assert.areEqual(404, status());
      Assert.areEqual('RECORD_NOT_FOUND', out.get('errorCode'));
      out = call(
        'POST',
        '/M/preview',
        new Map<String, Object>{
          'recordId' => o.Id,
          'definition' => parsed(
            '{"format":1,"root":"Opportunity","nodes":[{"id":"n1","kind":"parent","path":"Nope"}]}'
          )
        }
      );
      Assert.areEqual(422, status());
      Assert.areEqual('MODEL_ERRORS', out.get('errorCode'));
      out = call(
        'POST',
        '/Nope/preview',
        new Map<String, Object>{ 'recordId' => o.Id }
      );
      Assert.areEqual(404, status());
      Assert.areEqual('MODEL_NOT_FOUND', out.get('errorCode'));
    }
  }
}
