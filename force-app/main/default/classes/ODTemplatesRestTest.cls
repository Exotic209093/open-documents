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

  private static Map<String, Object> put(String tail, Object body) {
    RestRequest req = new RestRequest();
    req.requestURI = '/opendocs/v1/templates/' + tail;
    req.httpMethod = 'PUT';
    req.requestBody = Blob.valueOf(
      body instanceof String ? (String) body : JSON.serialize(body)
    );
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODTemplatesRest.putTemplate();
    return (Map<String, Object>) JSON.deserializeUntyped(
      RestContext.response.responseBody.toString()
    );
  }

  private static Map<String, Object> publish(String tail, Object body) {
    RestRequest req = new RestRequest();
    req.requestURI = '/opendocs/v1/templates/' + tail;
    req.httpMethod = 'POST';
    req.requestBody = Blob.valueOf(
      body == null
        ? ''
        : body instanceof String ? (String) body : JSON.serialize(body)
    );
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODTemplatesRest.publishTemplate();
    return (Map<String, Object>) JSON.deserializeUntyped(
      RestContext.response.responseBody.toString()
    );
  }

  private static String stampOf(Datetime stamp) {
    return JSON.serialize(stamp).remove('"');
  }

  private static Document_Template_Version__c latestVersion(Id templateId) {
    return [
      SELECT Id, Version_Number__c, Status__c, Body_Html__c, Css__c
      FROM Document_Template_Version__c
      WHERE Template__c = :templateId
      ORDER BY Version_Number__c DESC
      LIMIT 1
    ];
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

  @IsTest
  static void putCreatesATemplateWithSettingsAndDraft() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> out = put(
        'New%20Quote',
        new Map<String, Object>{
          'rootObject' => 'Opportunity',
          'html' => '<p>{{Name}}</p>{{#if IsWon}}',
          'css' => 'p { }',
          'settings' => new Map<String, Object>{
            'pageSize' => 'Letter',
            'Description__c' => 'From an agent',
            'marginMm' => 15
          }
        }
      );
      Assert.areEqual(
        201,
        RestContext.response.statusCode,
        String.valueOf(out)
      );
      Assert.areEqual(
        new Set<String>{ 'templateId', 'versionId', 'stamp', 'lint' },
        out.keySet()
      );
      Id createdId = Id.valueOf((String) out.get('templateId'));
      Document_Template__c t = [
        SELECT
          Id,
          Name,
          Root_Object__c,
          Page_Size__c,
          Description__c,
          Margin_mm__c
        FROM Document_Template__c
        WHERE Id = :createdId
      ];
      Assert.areEqual('New Quote', t.Name);
      Assert.areEqual('Opportunity', t.Root_Object__c);
      Assert.areEqual('Letter', t.Page_Size__c);
      Assert.areEqual('From an agent', t.Description__c);
      Assert.areEqual(15, t.Margin_mm__c);
      Document_Template_Version__c v = latestVersion(t.Id);
      Assert.areEqual(String.valueOf(v.Id), out.get('versionId'));
      Assert.areEqual(1, v.Version_Number__c);
      Assert.areEqual('Draft', v.Status__c);
      Assert.areEqual('<p>{{Name}}</p>{{#if IsWon}}', v.Body_Html__c);
      Assert.areEqual('p { }', v.Css__c);
      Assert.isNotNull(out.get('stamp'));
      Map<String, Object> lint = (Map<String, Object>) out.get('lint');
      Assert.areEqual(
        false,
        lint.get('ok'),
        'the unclosed {{#if}} is reported'
      );
      Assert.isFalse(
        ((List<Object>) lint.get('e')).isEmpty(),
        String.valueOf(lint)
      );

      Map<String, Object> noRoot = put(
        'Another%20Quote',
        new Map<String, Object>{ 'html' => '<p></p>' }
      );
      Assert.areEqual(400, RestContext.response.statusCode);
      Assert.areEqual('INVALID_REQUEST', noRoot.get('errorCode'));
      Assert.isTrue(((String) noRoot.get('message')).contains('rootObject'));

      put(
        'Bad%20Object',
        new Map<String, Object>{ 'rootObject' => 'No_Such__c', 'html' => '' }
      );
      Assert.areEqual(400, RestContext.response.statusCode, 'unknown object');
      Assert.areEqual(
        0,
        [
          SELECT COUNT()
          FROM Document_Template__c
          WHERE Name IN ('Another Quote', 'Bad Object')
        ],
        'nothing is created on an error'
      );
    }
  }

  @IsTest
  static void putUpdatesTheDraftAndChecksTheStamp() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = byName('Quote');
      Map<String, Object> got = getOne(t.Id);
      Map<String, Object> out = put(
        'quote',
        new Map<String, Object>{
          'html' => '<h1>{{Name}}</h1>',
          'expectedStamp' => got.get('stamp'),
          'settings' => new Map<String, Object>{ 'orientation' => 'Landscape' }
        }
      );
      Assert.areEqual(
        200,
        RestContext.response.statusCode,
        String.valueOf(out)
      );
      Document_Template_Version__c draft = latestVersion(t.Id);
      Assert.areEqual(String.valueOf(draft.Id), out.get('versionId'));
      Assert.areEqual(
        2,
        draft.Version_Number__c,
        'a new draft after the published version'
      );
      Assert.areEqual('<h1>{{Name}}</h1>', draft.Body_Html__c);
      Assert.areEqual(
        latestVersion(t.Id).Css__c,
        [
          SELECT Css__c
          FROM Document_Template_Version__c
          WHERE Id = :t.Active_Version__c
        ]
        .Css__c,
        'leaving css out keeps the current CSS'
      );
      Assert.areEqual(true, ((Map<String, Object>) out.get('lint')).get('ok'));

      Map<String, Object> again = put(
        t.Id,
        new Map<String, Object>{
          'html' => '<h2>{{Name}}</h2>',
          'css' => '',
          'expectedStamp' => out.get('stamp')
        }
      );
      Assert.areEqual(
        200,
        RestContext.response.statusCode,
        String.valueOf(again)
      );
      Assert.areEqual(
        out.get('versionId'),
        again.get('versionId'),
        'the same draft'
      );

      Map<String, Object> stale = put(
        t.Id,
        new Map<String, Object>{
          'html' => '<h3>stale</h3>',
          'expectedStamp' => JSON.serialize(Datetime.newInstanceGmt(2000, 1, 1))
            .remove('"'),
          'settings' => new Map<String, Object>{ 'description' => 'stale' }
        }
      );
      Assert.areEqual(
        409,
        RestContext.response.statusCode,
        String.valueOf(stale)
      );
      Assert.areEqual('DRAFT_CONFLICT', stale.get('errorCode'));
      Assert.isTrue(
        ((String) stale.get('message')).startsWith('DRAFT_CONFLICT: ')
      );
      Assert.areEqual('<h2>{{Name}}</h2>', latestVersion(t.Id).Body_Html__c);
      Assert.areEqual(
        null,
        [SELECT Description__c FROM Document_Template__c WHERE Id = :t.Id]
        .Description__c,
        'the settings are rolled back with the conflict'
      );
      Assert.areEqual(
        'Landscape',
        [SELECT Orientation__c FROM Document_Template__c WHERE Id = :t.Id]
        .Orientation__c
      );

      Map<String, Object> moved = put(
        t.Id,
        new Map<String, Object>{
          'html' => '<p></p>',
          'rootObject' => 'Account'
        }
      );
      Assert.areEqual(
        400,
        RestContext.response.statusCode,
        'rootObject is for new templates'
      );
      Assert.isTrue(((String) moved.get('message')).contains('Opportunity'));

      put(t.Id, new Map<String, Object>{ 'css' => 'p { }' });
      Assert.areEqual(400, RestContext.response.statusCode, 'html is required');
      put(
        t.Id,
        new Map<String, Object>{ 'html' => '', 'settings' => 'Letter' }
      );
      Assert.areEqual(
        400,
        RestContext.response.statusCode,
        'settings must be an object'
      );
      put(
        t.Id,
        new Map<String, Object>{
          'html' => '',
          'settings' => new Map<String, Object>{ 'Owner' => 'x' }
        }
      );
      Assert.areEqual(400, RestContext.response.statusCode, 'unknown setting');
      put(t.Id, '{"html": "", "expectedStamp": "yesterday"}');
      Assert.areEqual(400, RestContext.response.statusCode, 'bad stamp');

      Document_Template__c hidden = byName('Hidden Quote');
      put(hidden.Id, new Map<String, Object>{ 'html' => '<p></p>' });
      Assert.areEqual(
        404,
        RestContext.response.statusCode,
        'restricted by Required_Permission__c'
      );
      put(
        'Hidden%20Quote',
        new Map<String, Object>{
          'html' => '<p></p>',
          'rootObject' => 'Opportunity'
        }
      );
      Assert.areEqual(
        404,
        RestContext.response.statusCode,
        'not a second template with that name'
      );
      put(
        UserInfo.getUserId(),
        new Map<String, Object>{
          'html' => '<p></p>',
          'rootObject' => 'Opportunity'
        }
      );
      Assert.areEqual(
        404,
        RestContext.response.statusCode,
        'an Id never creates a template'
      );
    }
  }

  @IsTest
  static void putRefusesALockedTemplateWithoutThePermission() {
    User author = ODTestFactory.authorWithoutLockPermission();
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      t = byName('Quote');
      update new Document_Template__c(Id = t.Id, Locked__c = true);
    }
    System.runAs(author) {
      Map<String, Object> out = put(
        t.Id,
        new Map<String, Object>{ 'html' => '<p>changed</p>' }
      );
      Assert.areEqual(
        403,
        RestContext.response.statusCode,
        String.valueOf(out)
      );
      Assert.areEqual('TEMPLATE_LOCKED', out.get('errorCode'));
      Assert.areEqual(
        ODTemplateAccess.lockedMessage('Quote'),
        out.get('message')
      );
    }
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM Document_Template_Version__c
          WHERE Template__c = :t.Id
        ]
      );
      put(t.Id, new Map<String, Object>{ 'html' => '<p>changed</p>' });
      Assert.areEqual(
        200,
        RestContext.response.statusCode,
        'Manage Locked Templates may change it'
      );
    }
  }

  @IsTest
  static void putNeedsEditAccess() {
    System.runAs(ODTestFactory.basicUser()) {
      Map<String, Object> out = put(
        'User%20Quote',
        new Map<String, Object>{
          'html' => '<p></p>',
          'rootObject' => 'Account'
        }
      );
      Assert.areEqual(403, RestContext.response.statusCode);
      Assert.areEqual('NO_ACCESS', out.get('errorCode'));
      put('Quote', new Map<String, Object>{ 'html' => '<p></p>' });
      Assert.areEqual(403, RestContext.response.statusCode);
    }
    System.runAs(ODTestFactory.noAccessUser()) {
      put('Quote', new Map<String, Object>{ 'html' => '<p></p>' });
      Assert.areEqual(403, RestContext.response.statusCode);
    }
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM Document_Template__c WHERE Name = 'User Quote']
      );
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM Document_Template_Version__c
          WHERE Template__c = :byName('Quote').Id
        ]
      );
    }
  }

  @IsTest
  static void publishPublishesTheDraft() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = byName('Quote');
      ODTemplateController.DraftSaveResult saved = ODTemplateController.saveDraft(
        t.Id,
        '<h1>{{Nmae}}</h1>',
        null,
        null
      );
      Map<String, Object> out = publish(
        'quote/publish',
        new Map<String, Object>{ 'expectedStamp' => stampOf(saved.stamp) }
      );
      Assert.areEqual(
        200,
        RestContext.response.statusCode,
        String.valueOf(out)
      );
      Assert.areEqual(
        new Set<String>{ 'versionId', 'version', 'w' },
        out.keySet()
      );
      Assert.areEqual(String.valueOf(saved.id), out.get('versionId'));
      Assert.areEqual(2, out.get('version'));
      List<Object> w = (List<Object>) out.get('w');
      Assert.areEqual(1, w.size(), String.valueOf(w));
      List<Object> row = (List<Object>) w[0];
      Assert.areEqual(1, row[0], 'line');
      Assert.areEqual('field', row[2]);
      Assert.isTrue(((String) row[3]).contains('Nmae'), String.valueOf(row));

      Document_Template_Version__c v = [
        SELECT Status__c, Query_Tree__c, Published_Date__c
        FROM Document_Template_Version__c
        WHERE Id = :saved.id
      ];
      Assert.areEqual('Published', v.Status__c);
      Assert.isNotNull(v.Published_Date__c);
      Assert.isTrue(String.isNotBlank(v.Query_Tree__c), 'the plan is cached');
      Assert.areEqual(
        'Archived',
        [
          SELECT Status__c
          FROM Document_Template_Version__c
          WHERE Id = :t.Active_Version__c
        ]
        .Status__c,
        'the previous version is archived'
      );
      Assert.areEqual(
        saved.id,
        [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id]
        .Active_Version__c
      );

      Map<String, Object> none = publish(t.Id + '/publish', null);
      Assert.areEqual(422, RestContext.response.statusCode);
      Assert.areEqual('NO_DRAFT', none.get('errorCode'));
    }
  }

  @IsTest
  static void publishRefusesTemplateErrorsAndAStaleStamp() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = byName('Quote');
      ODTemplateController.DraftSaveResult saved = ODTemplateController.saveDraft(
        t.Id,
        '<p>{{Name}}</p>\n{{#if IsWon}}',
        null,
        null
      );
      Map<String, Object> bad = publish(t.Id + '/publish', null);
      Assert.areEqual(
        422,
        RestContext.response.statusCode,
        String.valueOf(bad)
      );
      Assert.areEqual('TEMPLATE_ERRORS', bad.get('errorCode'));
      List<Object> e = (List<Object>) bad.get('e');
      Assert.isFalse(e.isEmpty(), String.valueOf(bad));
      List<Object> first = (List<Object>) e[0];
      Assert.areEqual(3, first.size(), String.valueOf(first));
      Assert.isTrue(((String) first[2]).contains('#if'), String.valueOf(first));

      ODTemplateController.saveDraft(t.Id, '<p>{{Name}}</p>', null, null);
      Map<String, Object> stale = publish(
        'Quote/publish',
        new Map<String, Object>{
          'expectedStamp' => stampOf(Datetime.newInstanceGmt(2000, 1, 1))
        }
      );
      Assert.areEqual(
        409,
        RestContext.response.statusCode,
        String.valueOf(stale)
      );
      Assert.areEqual('DRAFT_CONFLICT', stale.get('errorCode'));
      Assert.isTrue(
        ((String) stale.get('message')).startsWith('DRAFT_CONFLICT: ')
      );
      Assert.areEqual('Draft', latestVersion(t.Id).Status__c);
      Assert.areEqual(
        t.Active_Version__c,
        [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id]
        .Active_Version__c,
        'nothing is published'
      );

      publish('Quote', null);
      Assert.areEqual(400, RestContext.response.statusCode, 'no /publish');
      publish('No%20Such/publish', null);
      Assert.areEqual(404, RestContext.response.statusCode, 'unknown name');
      publish(byName('Hidden Quote').Id + '/publish', null);
      Assert.areEqual(
        404,
        RestContext.response.statusCode,
        'restricted by Required_Permission__c'
      );
      publish('Quote/publish', '{"expectedStamp": "yesterday"}');
      Assert.areEqual(400, RestContext.response.statusCode, 'bad stamp');
    }
  }

  @IsTest
  static void publishNeedsEditAccessAndTheLockPermission() {
    User author = ODTestFactory.authorWithoutLockPermission();
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      t = byName('Quote');
      ODTemplateController.saveDraft(t.Id, '<p>{{Name}}</p>', null);
      update new Document_Template__c(Id = t.Id, Locked__c = true);
    }
    System.runAs(ODTestFactory.basicUser()) {
      Map<String, Object> out = publish('Quote/publish', null);
      Assert.areEqual(403, RestContext.response.statusCode);
      Assert.areEqual('NO_ACCESS', out.get('errorCode'));
    }
    System.runAs(author) {
      Map<String, Object> out = publish('Quote/publish', null);
      Assert.areEqual(
        403,
        RestContext.response.statusCode,
        String.valueOf(out)
      );
      Assert.areEqual('TEMPLATE_LOCKED', out.get('errorCode'));
    }
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual('Draft', latestVersion(t.Id).Status__c);
    }
  }

  /**
   * Creating an AuraHandledException in a REST request is an uncatchable LimitException in an
   * org (500 APEX_ERROR), though not in a test. So the controller must raise the conflict as an
   * ODException there, for the resource to answer 409. Save path.
   */
  @IsTest
  static void saveConflictInARestRequestIsNotAnAuraException() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = byName('Quote');
      RestContext.request = new RestRequest();
      Exception thrown;
      try {
        ODTemplateController.saveDraft(
          t.Id,
          '<h3>stale</h3>',
          null,
          Datetime.newInstanceGmt(2000, 1, 1)
        );
      } catch (Exception e) {
        thrown = e;
      }
      Assert.isInstanceOfType(thrown, ODException.class);
      Assert.isTrue(
        thrown.getMessage().startsWith('DRAFT_CONFLICT: '),
        thrown.getMessage()
      );
      Assert.areEqual('<p>{{Name}}</p>', latestVersion(t.Id).Body_Html__c);

      Map<String, Object> stale = put(
        'Quote',
        new Map<String, Object>{
          'html' => '<h3>stale</h3>',
          'expectedStamp' => stampOf(Datetime.newInstanceGmt(2000, 1, 1))
        }
      );
      Assert.areEqual(
        409,
        RestContext.response.statusCode,
        String.valueOf(stale)
      );
      Assert.areEqual('DRAFT_CONFLICT', stale.get('errorCode'));
    }
  }

  /** As saveConflictInARestRequestIsNotAnAuraException, for the publish path. */
  @IsTest
  static void publishConflictInARestRequestIsNotAnAuraException() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = byName('Quote');
      Id draftId = ODTemplateController.saveDraft(
        t.Id,
        '<p>{{Name}}</p>',
        null
      );
      RestContext.request = new RestRequest();
      Exception thrown;
      try {
        ODTemplateController.publishVersion(
          draftId,
          Datetime.newInstanceGmt(2000, 1, 1)
        );
      } catch (Exception e) {
        thrown = e;
      }
      Assert.isInstanceOfType(thrown, ODException.class);
      Assert.isTrue(
        thrown.getMessage().startsWith('DRAFT_CONFLICT: '),
        thrown.getMessage()
      );

      Map<String, Object> stale = publish(
        'Quote/publish',
        new Map<String, Object>{
          'expectedStamp' => stampOf(Datetime.newInstanceGmt(2000, 1, 1))
        }
      );
      Assert.areEqual(
        409,
        RestContext.response.statusCode,
        String.valueOf(stale)
      );
      Assert.areEqual('DRAFT_CONFLICT', stale.get('errorCode'));
      Assert.areEqual('Draft', latestVersion(t.Id).Status__c);
    }
  }
}
