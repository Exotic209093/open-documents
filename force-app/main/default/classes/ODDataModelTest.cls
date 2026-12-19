/**
 * Data model definitions (Data Models PR 10): ODDataModel.parse and validate, and the schema's
 * access rules (docs/contracts.md, Data models).
 */
@IsTest
private class ODDataModelTest {
  /** The issue codes of a definition, as "severity:code" in order. */
  private static List<String> codes(String json) {
    List<String> out = new List<String>();
    for (ODDataModel.Issue i : ODDataModel.validate(json)) {
      out.add(i.severity + ':' + i.code);
    }
    return out;
  }

  private static ODDataModel.Issue issue(String json, String code) {
    for (ODDataModel.Issue i : ODDataModel.validate(json)) {
      if (i.code == code) {
        return i;
      }
    }
    Assert.fail(code + ' not in ' + codes(json));
    return null;
  }

  /** A format 1 definition on Opportunity with the given nodes (JSON list items). */
  private static String model(String nodes) {
    return '{"format":1,"root":"Opportunity","nodes":[' + nodes + ']}';
  }

  private static final String GOOD = model(
    '{"id":"n1","kind":"children","path":"OpportunityLineItems","alias":"HardwareLines",' +
      '"filter":{"all":[{"field":"Product2.Family","op":"eq","value":"Hardware"},' +
      '{"any":[{"field":"Quantity","op":"gt","value":1},{"field":"Description","op":"isNull"}]}]},' +
      '"sort":[{"field":"SortOrder","dir":"asc"}],"limit":200,"fields":["Quantity","Product2.Name"],' +
      '"nodes":[{"id":"n2","kind":"parent","path":"Product2"}]},' +
      '{"id":"n3","kind":"parent","path":"Account","nodes":[' +
      '{"id":"n4","kind":"children","path":"Contacts","limit":50},' +
      '{"id":"n5","kind":"recursive","path":"Parent","direction":"up","alias":"Ancestors","maxDepth":20},' +
      '{"id":"n6","kind":"rollup","alias":"ContactCount","of":"n4","fn":"count"}]},' +
      '{"id":"n7","kind":"junction","path":"OpportunityContactRoles","rowAs":"Contact","alias":"Buyers","distinct":true,"limit":20},' +
      '{"id":"n8","kind":"query","alias":"Peers","object":"Account","single":false,' +
      '"filter":{"all":[{"field":"Industry","op":"eq","ref":"Account.Industry"},{"field":"CreatedDate","op":"lt","value":"$Now"}]},' +
      '"sort":[{"field":"Name","dir":"asc"}],"limit":5},' +
      '{"id":"n9","kind":"computed","alias":"Tax","expr":"(mul Amount 0.2)"},' +
      '{"id":"n10","kind":"rollup","alias":"Units","of":"n1","fn":"sum","field":"Quantity"},' +
      '{"id":"n12","kind":"children","path":"Tasks","limit":10,"nodes":[' +
      '{"id":"n11","kind":"poly","path":"Who","types":["Contact","Lead"]}]}'
  );

  @IsTest
  static void aGoodDefinitionHasNoErrors() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ODDataModel.Issue> issues = ODDataModel.validate(GOOD);
      Assert.isFalse(
        ODDataModel.hasErrors(issues),
        String.valueOf(codes(GOOD))
      );
      Assert.isTrue(issues.isEmpty(), String.valueOf(codes(GOOD)));
      ODDataModel.Definition d = ODDataModel.parse(GOOD);
      Assert.areEqual(1, d.format);
      Assert.areEqual('Opportunity', d.root);
      Assert.areEqual(7, d.nodes.size());
      Assert.areEqual('HardwareLines', d.nodes[0].alias);
      Assert.areEqual(200, d.nodes[0].rowLimit);
      Assert.areEqual('n2', d.nodes[0].nodes[0].id);
      Assert.areEqual('Account', d.nodes[3].objectName);
    }
  }

  @IsTest
  static void unknownKeysAreKept() {
    ODDataModel.Definition d = ODDataModel.parse(
      '{"format":1,"root":"Account","future":{"x":1},"nodes":[{"id":"a","kind":"parent","path":"Owner","hint":"keep"}]}'
    );
    Assert.areEqual(1, ((Map<String, Object>) d.raw.get('future')).get('x'));
    Assert.areEqual('keep', d.nodes[0].raw.get('hint'));
  }

  @IsTest
  static void unreadableDefinitionsAreRefused() {
    for (
      String bad : new List<String>{
        '',
        'not json',
        '[1,2]',
        '{"format":1,"nodes":{}}',
        '{"format":1,"nodes":[1]}'
      }
    ) {
      try {
        ODDataModel.parse(bad);
        Assert.fail('parsed: ' + bad);
      } catch (ODDataModel.ModelException e) {
        Assert.areEqual('INVALID_MODEL_JSON', e.code, bad);
      }
      Assert.areEqual(
        new List<String>{ 'error:INVALID_MODEL_JSON' },
        codes(bad),
        bad
      );
    }
    try {
      ODDataModel.parse('{"format":2,"root":"Account"}');
      Assert.fail('format 2 parsed');
    } catch (ODDataModel.ModelException e) {
      Assert.areEqual('UNSUPPORTED_MODEL_FORMAT', e.code);
    }
    Assert.areEqual(
      new List<String>{ 'error:UNSUPPORTED_MODEL_FORMAT' },
      codes('{"format":2,"root":"Account"}')
    );
  }

  @IsTest
  static void definitionLevelErrors() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        new List<String>{ 'error:INVALID_FORMAT', 'error:UNKNOWN_OBJECT' },
        codes('{"root":"No_Such_Object__c","nodes":[]}')
      );
      Assert.areEqual(
        new List<String>{ 'error:UNKNOWN_OBJECT' },
        codes('{"format":1,"nodes":[]}')
      );
      List<String> many = new List<String>();
      for (Integer i = 0; i <= ODDataModel.MAX_NODES; i++) {
        many.add('{"id":"p' + i + '","kind":"parent","path":"Account"}');
      }
      Assert.isTrue(
        codes(model(String.join(many, ','))).contains('error:TOO_MANY_NODES')
      );
    }
  }

  @IsTest
  static void idsAndKinds() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        new List<String>{
          'error:MISSING_ID',
          'error:DUPLICATE_ID',
          'error:UNKNOWN_KIND'
        },
        codes(
          model(
            '{"kind":"parent","path":"Account"},' +
              '{"id":"a","kind":"parent","path":"Account"},' +
              '{"id":"a","kind":"parent","path":"Owner"},' +
              '{"id":"b","kind":"magic"}'
          )
        )
      );
      ODDataModel.Issue dup = issue(
        model(
          '{"id":"a","kind":"parent","path":"Account"},{"id":"a","kind":"parent","path":"Owner"}'
        ),
        'DUPLICATE_ID'
      );
      Assert.areEqual('a', dup.nodeId);
      Assert.areEqual('nodes[1].id', dup.path);
    }
  }

  @IsTest
  static void aliases() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        'nodes[0].alias',
        issue(
            model(
              '{"id":"a","kind":"children","path":"OpportunityLineItems","alias":"Amount","limit":5}'
            ),
            'ALIAS_COLLIDES'
          )
          .path
      );
      issue(
        model(
          '{"id":"a","kind":"children","path":"OpportunityLineItems","alias":"9lines","limit":5}'
        ),
        'INVALID_ALIAS'
      );
      issue(
        model(
          '{"id":"a","kind":"children","path":"OpportunityLineItems","alias":"Lines","limit":5},' +
          '{"id":"b","kind":"children","path":"OpportunityLineItems","alias":"lines","limit":5}'
        ),
        'DUPLICATE_ALIAS'
      );
      issue(
        model(
          '{"id":"a","kind":"query","alias":"T","object":"Account","limit":1},' +
          '{"id":"b","kind":"query","alias":"T","object":"Contact","limit":1}'
        ),
        'DUPLICATE_ALIAS'
      );
      issue(
        model('{"id":"a","kind":"computed","expr":"(mul Amount 2)"}'),
        'MISSING_ALIAS'
      );
      // No alias: the node overrides the relationship it names.
      Assert.isTrue(
        codes(
            model(
              '{"id":"a","kind":"children","path":"OpportunityLineItems","limit":5}'
            )
          )
          .isEmpty()
      );
    }
  }

  @IsTest
  static void relationships() {
    System.runAs(ODTestFactory.adminUser()) {
      issue(
        model('{"id":"a","kind":"parent","path":"Nope"}'),
        'UNKNOWN_RELATIONSHIP'
      );
      issue(model('{"id":"a","kind":"parent"}'), 'MISSING_PATH');
      issue(
        model('{"id":"a","kind":"children","path":"Nopes","limit":1}'),
        'UNKNOWN_RELATIONSHIP'
      );
      // A list on a looked-up record.
      Assert.isTrue(
        codes(
            model(
              '{"id":"a","kind":"children","path":"Account.Contacts","limit":1}'
            )
          )
          .isEmpty()
      );
      String task = '{"format":1,"root":"Task","nodes":[';
      issue(
        task + '{"id":"a","kind":"parent","path":"What"}]}',
        'POLYMORPHIC_PATH'
      );
      issue(
        model('{"id":"a","kind":"poly","path":"Account","types":["Account"]}'),
        'NOT_POLYMORPHIC'
      );
      issue(
        task + '{"id":"a","kind":"poly","path":"What","types":["Nope__c"]}]}',
        'UNKNOWN_TYPE'
      );
      Assert.areEqual(
        new List<String>{ 'warning:POLY_NO_TYPES' },
        codes(task + '{"id":"a","kind":"poly","path":"What"}]}')
      );
      issue(
        task +
        '{"id":"a","kind":"poly","path":"What","nodes":[{"id":"b","kind":"parent","path":"Owner"}]}]}',
        'NODES_NOT_ALLOWED'
      );
      List<String> hops = new List<String>();
      for (Integer i = 0; i <= ODDataModel.MAX_LOOKUPS; i++) {
        hops.add('Parent');
      }
      issue(
        '{"format":1,"root":"Account","nodes":[{"id":"a","kind":"parent","path":"' +
          String.join(hops, '.') +
          '"}]}',
        'TOO_MANY_LOOKUPS'
      );
      issue(
        model(
          '{"id":"a","kind":"junction","path":"OpportunityContactRoles","limit":5}'
        ),
        'MISSING_ROW_AS'
      );
    }
  }

  @IsTest
  static void listLimitsAndDepth() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        new List<String>{ 'warning:NO_LIMIT' },
        codes(
          model('{"id":"a","kind":"children","path":"OpportunityLineItems"}')
        )
      );
      issue(
        model(
          '{"id":"a","kind":"children","path":"OpportunityLineItems","limit":0}'
        ),
        'INVALID_LIMIT'
      );
      issue(
        model(
          '{"id":"a","kind":"children","path":"OpportunityLineItems","limit":"5"}'
        ),
        'INVALID_LIMIT'
      );
      issue(
        model(
          '{"id":"a","kind":"children","path":"OpportunityLineItems","limit":' +
            (ODQueryPlanner.rowCap() + 1) +
            '}'
        ),
        'INVALID_LIMIT'
      );
      // Eleven levels of lists: Account > ChildAccounts > … (each a children node).
      String nested = '{"id":"x11","kind":"children","path":"ChildAccounts","limit":1}';
      for (Integer i = 10; i >= 1; i--) {
        nested =
          '{"id":"x' +
          i +
          '","kind":"children","path":"ChildAccounts","limit":1,"nodes":[' +
          nested +
          ']}';
      }
      issue(
        '{"format":1,"root":"Account","nodes":[' + nested + ']}',
        'TOO_DEEP'
      );
    }
  }

  @IsTest
  static void recursiveNodes() {
    System.runAs(ODTestFactory.adminUser()) {
      String acct = '{"format":1,"root":"Account","nodes":[';
      Assert.isTrue(
        codes(
            acct +
            '{"id":"a","kind":"recursive","path":"ChildAccounts","direction":"down"}]}'
          )
          .isEmpty()
      );
      issue(
        acct +
        '{"id":"a","kind":"recursive","path":"Owner","direction":"up"}]}',
        'NOT_SELF_RELATIONSHIP'
      );
      issue(
        acct +
        '{"id":"a","kind":"recursive","path":"Parent","direction":"sideways"}]}',
        'INVALID_DIRECTION'
      );
      issue(
        acct +
        '{"id":"a","kind":"recursive","path":"Parent","direction":"up","maxDepth":101}]}',
        'INVALID_DEPTH'
      );
      issue(
        acct +
        '{"id":"a","kind":"recursive","path":"Parent","direction":"up","maxDepth":0}]}',
        'INVALID_DEPTH'
      );
      Assert.areEqual(
        new List<String>{ 'warning:MAX_DEPTH' },
        codes(
          acct +
          '{"id":"a","kind":"recursive","path":"Parent","direction":"up","maxDepth":100}]}'
        )
      );
    }
  }

  @IsTest
  static void queryNodes() {
    System.runAs(ODTestFactory.adminUser()) {
      issue(
        model(
          '{"id":"a","kind":"query","alias":"T","object":"Nope__c","limit":1}'
        ),
        'UNKNOWN_OBJECT'
      );
      Assert.areEqual(
        new List<String>{ 'warning:NO_LIMIT' },
        codes(model('{"id":"a","kind":"query","alias":"T","object":"Account"}'))
      );
      issue(
        model(
          '{"id":"p","kind":"parent","path":"Account","nodes":[{"id":"a","kind":"query","alias":"T","object":"Account","limit":1}]}'
        ),
        'QUERY_NOT_TOP_LEVEL'
      );
      issue(
        model(
          '{"id":"a","kind":"query","alias":"T","object":"Account","limit":1,"filter":{"all":[{"field":"Name","op":"eq","ref":"Account.Nope"}]}}'
        ),
        'UNKNOWN_FIELD'
      );
    }
  }

  @IsTest
  static void filters() {
    System.runAs(ODTestFactory.adminUser()) {
      String pre = '{"id":"a","kind":"children","path":"OpportunityLineItems","limit":5,"filter":';
      issue(model(pre + '{"all":[],"any":[]}}'), 'INVALID_FILTER');
      issue(model(pre + '{"all":{}}}'), 'INVALID_FILTER');
      issue(model(pre + '{"all":["x"]}}'), 'INVALID_CONDITION');
      issue(
        model(pre + '{"all":[{"field":"Quantity","op":"between","value":1}]}}'),
        'UNKNOWN_OPERATOR'
      );
      issue(
        model(pre + '{"all":[{"field":"Quantity","op":"eq"}]}}'),
        'INVALID_CONDITION'
      );
      issue(
        model(
          pre +
          '{"all":[{"field":"Quantity","op":"eq","value":1,"ref":"Name"}]}}'
        ),
        'INVALID_CONDITION'
      );
      issue(
        model(pre + '{"all":[{"field":"Quantity","op":"isNull","value":1}]}}'),
        'INVALID_CONDITION'
      );
      issue(
        model(pre + '{"all":[{"field":"Quantity","op":"in","value":1}]}}'),
        'INVALID_VALUE'
      );
      issue(
        model(
          pre + '{"all":[{"field":"Quantity","op":"eq","value":{"x":1}}]}}'
        ),
        'INVALID_VALUE'
      );
      issue(
        model(
          pre +
          '{"all":[{"field":"ServiceDate","op":"lt","value":"$Tomorrow"}]}}'
        ),
        'INVALID_VALUE'
      );
      issue(
        model(pre + '{"all":[{"field":"Nope","op":"eq","value":1}]}}'),
        'UNKNOWN_FIELD'
      );
      issue(
        model(pre + '{"all":[{"field":"Quantity","op":"like","value":"1%"}]}}'),
        'OPERATOR_TYPE'
      );
      issue(model(pre + '{"all":[{"op":"eq","value":1}]}}'), 'UNKNOWN_FIELD');
      Assert.isTrue(
        codes(
            model(
              pre +
              '{"any":[{"field":"Product2.Name","op":"like","value":"%x%"},{"field":"Quantity","op":"in","value":[1,2]}]}}'
            )
          )
          .isEmpty()
      );
      // Long text can't be filtered.
      String acct = '{"format":1,"root":"Account","nodes":[{"id":"a","kind":"children","path":"Contacts","limit":5,"filter":';
      issue(
        acct + '{"all":[{"field":"Description","op":"eq","value":"x"}]}}]}',
        'FIELD_NOT_FILTERABLE'
      );
      Assert.isTrue(ODDataModel.opSuits('gt', Schema.DisplayType.DATE));
      Assert.isFalse(ODDataModel.opSuits('gt', Schema.DisplayType.BOOLEAN));
      Assert.isFalse(
        ODDataModel.opSuits('eq', Schema.DisplayType.MULTIPICKLIST)
      );
      Assert.isTrue(
        ODDataModel.opSuits('notNull', Schema.DisplayType.MULTIPICKLIST)
      );
    }
  }

  @IsTest
  static void sortAndFields() {
    System.runAs(ODTestFactory.adminUser()) {
      String pre = '{"id":"a","kind":"children","path":"OpportunityLineItems","limit":5,';
      issue(
        model(
          pre +
          '"sort":[{"field":"A"},{"field":"B"},{"field":"C"},{"field":"D"}]}'
        ),
        'INVALID_SORT'
      );
      issue(
        model(pre + '"sort":[{"field":"Quantity","dir":"up"}]}'),
        'INVALID_SORT'
      );
      issue(model(pre + '"sort":[{"field":"Nope"}]}'), 'UNKNOWN_FIELD');
      issue(model(pre + '"sort":"Quantity"}'), 'INVALID_SORT');
      issue(model(pre + '"fields":["Nope"]}'), 'UNKNOWN_FIELD');
      issue(model(pre + '"fields":[1]}'), 'INVALID_FIELDS');
      issue(model(pre + '"fields":"Quantity"}'), 'INVALID_FIELDS');
      String acct = '{"format":1,"root":"Account","nodes":[{"id":"a","kind":"children","path":"Contacts","limit":5,';
      issue(acct + '"sort":[{"field":"Description"}]}]}', 'FIELD_NOT_SORTABLE');
      String task = '{"format":1,"root":"Task","nodes":[{"id":"a","kind":"children","path":"Attachments","limit":5,';
      Assert.isTrue(codes(task + '"fields":["Name"]}]}').size() <= 1);
    }
  }

  @IsTest
  static void rollupsAndComputedValues() {
    System.runAs(ODTestFactory.adminUser()) {
      String lines = '{"id":"l","kind":"children","path":"OpportunityLineItems","limit":5}';
      issue(
        model(
          lines +
          ',{"id":"r","kind":"rollup","alias":"X","of":"l","fn":"median","field":"Quantity"}'
        ),
        'INVALID_FUNCTION'
      );
      issue(
        model(
          lines +
          ',{"id":"r","kind":"rollup","alias":"X","of":"nope","fn":"count"}'
        ),
        'UNKNOWN_NODE'
      );
      issue(
        model(
          lines + ',{"id":"r","kind":"rollup","alias":"X","of":"l","fn":"sum"}'
        ),
        'MISSING_FIELD'
      );
      issue(
        model(
          lines +
          ',{"id":"r","kind":"rollup","alias":"X","of":"l","fn":"sum","field":"Description"}'
        ),
        'INVALID_FIELD_TYPE'
      );
      issue(
        model(
          lines +
          ',{"id":"r","kind":"rollup","alias":"X","of":"l","fn":"max","field":"Description"}'
        ),
        'INVALID_FIELD_TYPE'
      );
      Assert.isTrue(
        codes(
            model(
              lines +
              ',{"id":"r","kind":"rollup","alias":"X","of":"l","fn":"max","field":"ServiceDate"}'
            )
          )
          .isEmpty()
      );
      // The list may come after the rollup.
      Assert.isTrue(
        codes(
            model(
              '{"id":"r","kind":"rollup","alias":"X","of":"l","fn":"count"},' +
              lines
            )
          )
          .isEmpty()
      );
      // A rollup inside a node summarises a list at or below that node only.
      issue(
        model(
          lines +
          ',{"id":"p","kind":"parent","path":"Account","nodes":[{"id":"r","kind":"rollup","alias":"X","of":"l","fn":"count"}]}'
        ),
        'UNKNOWN_NODE'
      );
      issue(
        model('{"id":"c","kind":"computed","alias":"X","expr":"(mul Amount"}'),
        'INVALID_EXPRESSION'
      );
      issue(
        model(
          '{"id":"c","kind":"computed","alias":"X","expr":"$Data.Terms.Name"}'
        ),
        'INVALID_EXPRESSION'
      );
      issue(
        model(
          '{"id":"c","kind":"computed","alias":"X","expr":"Name}}{{Amount"}'
        ),
        'INVALID_EXPRESSION'
      );
      issue(
        model('{"id":"c","kind":"computed","alias":"X"}'),
        'INVALID_EXPRESSION'
      );
      issue(
        model(
          '{"id":"c","kind":"computed","alias":"X","expr":"Name","nodes":[{"id":"d","kind":"parent","path":"Owner"}]}'
        ),
        'NODES_NOT_ALLOWED'
      );
    }
  }

  @IsTest
  static void statsHoldCountsOnly() {
    System.runAs(ODTestFactory.adminUser()) {
      String base = '{"format":1,"root":"Opportunity","nodes":[{"id":"n1","kind":"children","path":"OpportunityLineItems","limit":5}],"stats":';
      Assert.isTrue(
        codes(
            base +
            '{"n1":{"p50":6,"p95":40,"max":212,"measured":"2026-12-19","records":25}}}'
          )
          .isEmpty()
      );
      issue(base + '{"n1":{"p50":"Acme Corp"}}}', 'INVALID_STATS');
      issue(base + '{"n1":{"names":["Acme"]}}}', 'INVALID_STATS');
      issue(base + '{"n1":{"p50":-1}}}', 'INVALID_STATS');
      issue(base + '{"n1":"Acme"}}', 'INVALID_STATS');
      issue(base + '{"n1":{"measured":"yesterday"}}}', 'INVALID_STATS');
      Assert.areEqual(
        new List<String>{ 'warning:UNKNOWN_STATS_NODE' },
        codes(base + '{"gone":{"p50":1}}}')
      );
    }
  }

  @IsTest
  static void aFieldTheAuthorCantReadIsAWarning() {
    // Validation sees the schema as the running user does.
    System.runAs(ODTestFactory.basicUser()) {
      List<String> c = codes(
        '{"format":1,"root":"Document_Template__c","nodes":[{"id":"a","kind":"children","path":"Versions","limit":5,"fields":["Name"]}]}'
      );
      Assert.isFalse(c.contains('error:UNKNOWN_OBJECT'), String.valueOf(c));
    }
    System.runAs(ODTestFactory.noAccessUser()) {
      Assert.areEqual(
        new List<String>{ 'error:UNKNOWN_OBJECT' },
        codes('{"format":1,"root":"Document_Data_Model__c","nodes":[]}')
      );
      // A field on a readable object that this Standard User can't read: a warning, not an error.
      String hidden = hiddenField(Account.SObjectType);
      if (hidden != null) {
        ODDataModel.Issue i = issue(
          '{"format":1,"root":"Opportunity","nodes":[{"id":"a","kind":"query","alias":"Peers","object":"Account","limit":1,"fields":["' +
            hidden +
            '"]}]}',
          'FIELD_NOT_READABLE'
        );
        Assert.areEqual('warning', i.severity);
        Assert.areEqual('nodes[0].fields[0]', i.path);
      }
    }
  }

  /** A field of `t` the running user can't read, or null when they can read them all. */
  private static String hiddenField(Schema.SObjectType t) {
    for (Schema.SObjectField f : t.getDescribe().fields.getMap().values()) {
      Schema.DescribeFieldResult d = f.getDescribe();
      if (!d.isAccessible() && d.getCompoundFieldName() == null) {
        return d.getName();
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ schema

  @IsTest
  static void adminsEditModelsAndUsersReadThem() {
    Id versionId;
    System.runAs(ODTestFactory.adminUser()) {
      Document_Data_Model__c m = new Document_Data_Model__c(
        Name = 'Quote Data',
        Root_Object__c = 'Opportunity',
        Description__c = 'Lines and the account'
      );
      insert as user m;
      Document_Data_Model_Version__c v = new Document_Data_Model_Version__c(
        Data_Model__c = m.Id,
        Version_Number__c = 1,
        Status__c = 'Published',
        Definition__c = GOOD,
        Published_Date__c = Datetime.now(),
        Published_By__c = UserInfo.getUserId()
      );
      insert as user v;
      m.Active_Version__c = v.Id;
      update as user m;
      versionId = v.Id;
      Assert.areEqual(
        'Draft',
        Document_Data_Model_Version__c.SObjectType.newSObject(null, true)
          .get('Status__c'),
        'Draft is the default status'
      );
    }
    System.runAs(ODTestFactory.basicUser()) {
      Document_Data_Model_Version__c read = [
        SELECT
          Definition__c,
          Data_Model__r.Root_Object__c,
          Data_Model__r.Active_Version__c
        FROM Document_Data_Model_Version__c
        WHERE Id = :versionId
        WITH USER_MODE
      ];
      Assert.areEqual('Opportunity', read.Data_Model__r.Root_Object__c);
      Assert.isFalse(
        ODDataModel.hasErrors(ODDataModel.validate(read.Definition__c))
      );
      Assert.isFalse(Schema.SObjectType.Document_Data_Model__c.isCreateable());
      Assert.isFalse(
        Schema.SObjectType.Document_Data_Model_Version__c.isUpdateable()
      );
      Assert.isFalse(
        Schema.SObjectType.Document_Template_Version__c.fields.Data_Model_Version__c.isUpdateable()
      );
      Assert.isTrue(
        Schema.SObjectType.Document_Template_Version__c.fields.Data_Model_Version__c.isAccessible()
      );
    }
  }

  @IsTest
  static void aModelVersionInUseCantBeDeleted() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Data_Model__c m = new Document_Data_Model__c(
        Name = 'Bound',
        Root_Object__c = 'Account'
      );
      insert m;
      Document_Data_Model_Version__c v = new Document_Data_Model_Version__c(
        Data_Model__c = m.Id,
        Version_Number__c = 1,
        Definition__c = '{"format":1,"root":"Account","nodes":[]}'
      );
      insert v;
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Bound template',
        'Account',
        '{{Name}}'
      );
      Document_Template_Version__c tv = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :t.Id
        LIMIT 1
      ];
      tv.Data_Model_Version__c = v.Id;
      update tv;
      try {
        delete v;
        Assert.fail('deleted a model version in use');
      } catch (DmlException e) {
        Assert.areEqual(
          StatusCode.DELETE_FAILED,
          e.getDmlType(0),
          e.getMessage()
        );
      }
      tv.Data_Model_Version__c = null;
      update tv;
      delete v;
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM Document_Data_Model_Version__c WHERE Id = :v.Id]
      );
    }
  }

  @IsTest
  static void publishedVersionsStayAsTheyWere() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Data_Model__c m = new Document_Data_Model__c(
        Name = 'Pinned',
        Root_Object__c = 'Account'
      );
      insert m;
      Document_Data_Model_Version__c v = new Document_Data_Model_Version__c(
        Data_Model__c = m.Id,
        Version_Number__c = 1,
        Definition__c = '{"format":1,"root":"Account","nodes":[]}'
      );
      insert v;
      // A draft can change, and Published By can be set once, to the running user.
      // (A fresh record: the master-detail field can't be in an update.)
      update new Document_Data_Model_Version__c(
        Id = v.Id,
        Definition__c = '{"format":1,"root":"Account","nodes":[],"notes":"x"}',
        Status__c = 'Published',
        Published_Date__c = System.now(),
        Published_By__c = UserInfo.getUserId()
      );
      assertRefused(
        new Document_Data_Model_Version__c(
          Id = v.Id,
          Definition__c = '{"format":1,"root":"Account","nodes":[{}]}'
        )
      );
      assertRefused(
        new Document_Data_Model_Version__c(Id = v.Id, Version_Number__c = 2)
      );
      assertRefused(
        new Document_Data_Model_Version__c(Id = v.Id, Status__c = 'Draft')
      );
      assertRefused(
        new Document_Data_Model_Version__c(Id = v.Id, Published_By__c = null)
      );
      // Archiving a published version is allowed.
      update new Document_Data_Model_Version__c(
        Id = v.Id,
        Status__c = 'Archived'
      );

      // A published template version's binding can't change.
      Document_Template__c t = ODTestFactory.template(
        'Published template',
        'Account',
        '{{Name}}'
      );
      Document_Template_Version__c tv = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :t.Id
        LIMIT 1
      ];
      tv.Data_Model_Version__c = v.Id;
      try {
        update tv;
        Assert.fail('changed the binding of a published template version');
      } catch (DmlException e) {
        Assert.areEqual(
          StatusCode.FIELD_CUSTOM_VALIDATION_EXCEPTION,
          e.getDmlType(0),
          e.getMessage()
        );
      }
    }
  }

  private static void assertRefused(Document_Data_Model_Version__c change) {
    try {
      update change;
      Assert.fail('changed a published data model version: ' + change);
    } catch (DmlException e) {
      Assert.areEqual(
        StatusCode.FIELD_CUSTOM_VALIDATION_EXCEPTION,
        e.getDmlType(0),
        e.getMessage()
      );
    }
  }
}
