@IsTest
private class ODTemplatesRestTest {
  private static Object call(String tail, String objectName) {
    RestRequest req = new RestRequest();
    req.requestURI = '/opendocs/v1/templates' + tail;
    req.httpMethod = 'GET';
    if (objectName != null) {
      req.addParameter('object', objectName);
    }
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODTemplatesRest.getTemplates();
    return JSON.deserializeUntyped(
      RestContext.response.responseBody.toString()
    );
  }

  private static List<Object> listOf(String objectName) {
    Object out = call('', objectName);
    Assert.areEqual(200, RestContext.response.statusCode, String.valueOf(out));
    return (List<Object>) out;
  }

  private static Map<String, Object> getOne(String tail) {
    return (Map<String, Object>) call('/' + tail, null);
  }

  private static List<String> names(List<Object> rows) {
    List<String> out = new List<String>();
    for (Object o : rows) {
      out.add((String) ((Map<String, Object>) o).get('name'));
    }
    return out;
  }

  @TestSetup
  static void setup() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTestFactory.template('Quote', 'Opportunity', '<p>{{Name}}</p>');
      ODTestFactory.template('Statement', 'Account', '<p>{{Name}}</p>');
      Document_Template__c hidden = ODTestFactory.template(
        'Hidden Quote',
        'Opportunity',
        '<p>{{Name}}</p>'
      );
      hidden.Required_Permission__c = 'OD_No_Such_Permission';
      Document_Template__c managers = ODTestFactory.template(
        'Managers Quote',
        'Opportunity',
        '<p>{{Name}}</p>'
      );
      managers.Required_Permission__c = 'OD_No_Such_Permission, Open_Documents_Manage_Locked_Templates';
      managers.Locked__c = true;
      update new List<Document_Template__c>{ hidden, managers };
    }
  }

  private static Document_Template__c byName(String name) {
    return [
      SELECT Id, Active_Version__c
      FROM Document_Template__c
      WHERE Name = :name
      LIMIT 1
    ];
  }

  @IsTest
  static void listsTemplatesTheUserMayUseForAnObject() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Object> rows = listOf('opportunity');
      Assert.areEqual(
        new List<String>{ 'Managers Quote', 'Quote' },
        names(rows),
        'Required_Permission__c the user lacks is left out; any one listed permission is enough'
      );
      Map<String, Object> quote = (Map<String, Object>) rows[1];
      Assert.areEqual(
        new Set<String>{
          'id',
          'name',
          'object',
          'active',
          'version',
          'locked'
        },
        quote.keySet()
      );
      Assert.areEqual(String.valueOf(byName('Quote').Id), quote.get('id'));
      Assert.areEqual('Opportunity', quote.get('object'));
      Assert.areEqual(true, quote.get('active'));
      Assert.areEqual(1, quote.get('version'));
      Assert.areEqual(false, quote.get('locked'));
      Assert.areEqual(true, ((Map<String, Object>) rows[0]).get('locked'));

      Assert.areEqual(
        new List<String>{ 'Managers Quote', 'Quote', 'Statement' },
        names(listOf(null)),
        'no object lists every object'
      );
    }
    System.runAs(ODTestFactory.basicUser()) {
      Assert.areEqual(
        new List<String>{ 'Quote' },
        names(listOf('Opportunity')),
        'a user without the permissions sees neither restricted template'
      );
    }
  }

  @IsTest
  static void readsTheDraftById() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = byName('Quote');
      ODTemplateController.saveDraft(t.Id, '<h1>{{Name}}</h1>', 'h1 { }');
      Document_Template_Version__c draft = [
        SELECT Id, SystemModstamp
        FROM Document_Template_Version__c
        WHERE Template__c = :t.Id AND Status__c = 'Draft'
      ];
      Map<String, Object> out = getOne(t.Id);
      Assert.areEqual(
        200,
        RestContext.response.statusCode,
        String.valueOf(out)
      );
      Assert.areEqual(String.valueOf(t.Id), out.get('id'));
      Assert.areEqual('Quote', out.get('name'));
      Assert.areEqual('Opportunity', out.get('object'));
      Assert.areEqual('A4', out.get('pageSize'));
      Assert.areEqual('Portrait', out.get('orientation'));
      Assert.areEqual(
        20,
        Decimal.valueOf(String.valueOf(out.get('marginMm'))).intValue()
      );
      Assert.areEqual('PDF', out.get('outputFormat'));
      Assert.areEqual(true, out.get('canEdit'));
      Assert.areEqual(
        String.valueOf(t.Active_Version__c),
        out.get('activeVersionId')
      );
      Assert.areEqual(String.valueOf(draft.Id), out.get('versionId'));
      Assert.areEqual(2, out.get('versionNumber'));
      Assert.areEqual('Draft', out.get('status'));
      Assert.areEqual('<h1>{{Name}}</h1>', out.get('html'));
      Assert.areEqual('h1 { }', out.get('css'));
      Assert.areEqual(
        JSON.serialize(draft.SystemModstamp).remove('"'),
        out.get('stamp')
      );
      Assert.isTrue(out.containsKey('emailBody'), 'every key is present');
      Assert.isNull(out.get('emailBody'));
    }
  }

  @IsTest
  static void readsTheLatestVersionByName() {
    System.runAs(ODTestFactory.basicUser()) {
      Document_Template__c t = byName('Quote');
      Map<String, Object> out = getOne('quote');
      Assert.areEqual(
        200,
        RestContext.response.statusCode,
        String.valueOf(out)
      );
      Assert.areEqual(String.valueOf(t.Id), out.get('id'));
      Assert.areEqual(
        String.valueOf(t.Active_Version__c),
        out.get('versionId')
      );
      Assert.areEqual(1, out.get('versionNumber'));
      Assert.areEqual('Published', out.get('status'));
      Assert.areEqual('<p>{{Name}}</p>', out.get('html'));
      Assert.isNotNull(out.get('stamp'));

      Map<String, Object> spaced = getOne('Managers%20Quote');
      Assert.areEqual(
        404,
        RestContext.response.statusCode,
        'the name is URL-decoded, and the user lacks its permissions'
      );
      Assert.areEqual('TEMPLATE_NOT_FOUND', spaced.get('errorCode'));
    }
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> out = getOne('Managers%20Quote');
      Assert.areEqual(
        200,
        RestContext.response.statusCode,
        String.valueOf(out)
      );
      Assert.areEqual('Managers Quote', out.get('name'));
      Assert.areEqual(true, out.get('locked'));
    }
  }

  @IsTest
  static void templatesTheUserCantSeeAre404() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c hidden = byName('Hidden Quote');
      Map<String, Object> byId = getOne(hidden.Id);
      Assert.areEqual(404, RestContext.response.statusCode);
      Assert.areEqual('TEMPLATE_NOT_FOUND', byId.get('errorCode'));
      Assert.isTrue(
        ((String) byId.get('message')).contains(hidden.Id),
        String.valueOf(byId)
      );
      Assert.isFalse(
        String.valueOf(byId).contains('<p>'),
        'no body leaks for a restricted template'
      );

      getOne('Hidden%20Quote');
      Assert.areEqual(404, RestContext.response.statusCode, 'by name too');

      Document_Template__c gone = byName('Statement');
      delete gone;
      getOne(gone.Id);
      Assert.areEqual(404, RestContext.response.statusCode, 'deleted');

      getOne('No Such Template');
      Assert.areEqual(404, RestContext.response.statusCode, 'unknown name');

      getOne(UserInfo.getUserId());
      Assert.areEqual(
        404,
        RestContext.response.statusCode,
        'an Id of another object is read as a name'
      );
    }
  }

  @IsTest
  static void callersWithoutTemplateAccessGet403() {
    System.runAs(ODTestFactory.noAccessUser()) {
      Map<String, Object> out = (Map<String, Object>) call('', null);
      Assert.areEqual(403, RestContext.response.statusCode);
      Assert.areEqual('NO_ACCESS', out.get('errorCode'));
    }
  }
}
