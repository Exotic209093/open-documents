/**
 * ODDataModelPreview through ODDataModelController (Data Models PR 15): model field paths, the
 * data preview, the budget estimate and the field warnings of dependant templates at publish.
 */
@IsTest
private class ODDataModelPreviewTest {
  private static final String ACCOUNT_MODEL =
    '{"format":1,"root":"Account","nodes":[' +
    '{"id":"n1","kind":"parent","path":"Owner","fields":["Name"]},' +
    '{"id":"n2","kind":"children","path":"Contacts","alias":"People","fields":["LastName"],"limit":50,' +
    '"nodes":[{"id":"n3","kind":"parent","path":"ReportsTo","fields":["LastName"]}]}]}';

  private static String messageOf(Exception e) {
    return e.getMessage() == null ? '' : e.getMessage();
  }

  private static ODDataModelPreview.NodeRows node(
    ODDataModelPreview.Preview p,
    String nodeId
  ) {
    for (ODDataModelPreview.NodeRows n : p.nodes) {
      if (n.nodeId == nodeId) {
        return n;
      }
    }
    return null;
  }

  @IsTest
  static void pathsFollowTheModelsNodes() {
    ODDataModel.Definition d = ODDataModel.parse(ACCOUNT_MODEL);
    Set<String> skipped = new Set<String>();
    Map<String, Set<String>> paths = ODDataModelPreview.paths(d, skipped);
    Assert.areEqual(
      new Set<String>{ 'Id', 'Name', 'Owner.Id', 'Owner.Name' },
      paths.get('')
    );
    Assert.areEqual(
      new Set<String>{ 'Id', 'LastName', 'ReportsTo.Id', 'ReportsTo.LastName' },
      paths.get('People')
    );
    Assert.isTrue(skipped.isEmpty());

    // Lists on looked-up records, polymorphic lookups and kinds not loaded yet.
    ODDataModel.Definition onCase = ODDataModel.parse(
      '{"format":1,"root":"Case","nodes":[' +
        '{"id":"n1","kind":"parent","path":"Account","nodes":[' +
        '{"id":"n2","kind":"children","path":"Contacts","fields":["Email"]}]},' +
        '{"id":"n3","kind":"poly","path":"Owner"},' +
        '{"id":"n4","kind":"computed","path":"Total","expr":"1"}]}'
    );
    paths = ODDataModelPreview.paths(onCase, skipped);
    Assert.isTrue(paths.get('').contains('Account.Id'));
    Assert.isTrue(paths.get('').contains('Owner.Name'));
    Assert.isFalse(paths.get('').contains('Name'), 'Case has no Name field');
    Assert.areEqual(
      new Set<String>{ 'Id', 'Email' },
      paths.get('Account.Contacts')
    );
    Assert.areEqual(new Set<String>{ 'computed' }, skipped);
  }

  @IsTest
  static void previewsTheDataForOneRecord() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 3);
      ODDataModelPreview.Preview p = ODDataModelController.previewData(
        ACCOUNT_MODEL,
        a.Id,
        2
      );
      Map<String, Object> data = (Map<String, Object>) JSON.deserializeUntyped(
        p.data
      );
      Assert.areEqual('Acme', data.get('name'));
      Assert.areEqual(2, ((List<Object>) data.get('people')).size());
      Assert.isNotNull(data.get('owner'));

      Assert.areEqual(1, node(p, 'n1').rows);
      Assert.areEqual('Owner', node(p, 'n1').path);
      Assert.areEqual(3, node(p, 'n2').rows, 'counted before cutting');
      Assert.isTrue(node(p, 'n2').truncated);
      Assert.areEqual('People', node(p, 'n2').path);
      Assert.areEqual(0, node(p, 'n3').rows, 'no ReportsTo');
      Assert.areEqual('People.ReportsTo', node(p, 'n3').path);

      Assert.isFalse(p.steps.isEmpty());
      Assert.areEqual(ODQueryGraph.KIND_ROOT, p.steps[0].kind);
      Assert.isTrue(p.steps[0].soql.contains('FROM Account'), p.steps[0].soql);
      Assert.isTrue(p.limits.queries >= 1);
      Assert.isTrue(p.limits.rows >= 4);

      // The default is 25 rows per list; nothing is cut.
      p = ODDataModelController.previewData(ACCOUNT_MODEL, a.Id, null);
      Assert.isFalse(node(p, 'n2').truncated);
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM Document_Data_Model__c],
        'nothing is saved'
      );
    }
  }

  @IsTest
  static void previewRefusesBadInput() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      Map<String, String> cases = new Map<String, String>{
        '{"format":1,"root":"Opportunity","nodes":[]}' => ODDataModelPreview.WRONG_OBJECT,
        '{"format":1,"root":"Account","nodes":[{"id":"n1","kind":"parent","path":"NoSuchLookup"}]}' => ODDataModelController.MODEL_ERRORS,
        '{"format":1,"root":"NoSuchObject__c","nodes":[]}' => 'NoSuchObject__c',
        'not json' => 'INVALID_MODEL_JSON'
      };
      for (String definition : cases.keySet()) {
        try {
          ODDataModelController.previewData(definition, a.Id, null);
          Assert.fail('Refused: ' + definition);
        } catch (Exception e) {
          Assert.isTrue(
            messageOf(e).contains(cases.get(definition)),
            messageOf(e)
          );
        }
      }
      try {
        ODDataModelController.previewData(
          ACCOUNT_MODEL,
          ODTestFactory.fakeId(Account.SObjectType),
          null
        );
        Assert.fail('A missing record is refused');
      } catch (Exception e) {
        Assert.areEqual(ODDataModelPreview.NO_RECORD, messageOf(e));
      }
      try {
        ODDataModelController.previewData(ACCOUNT_MODEL, null, null);
        Assert.fail('A record is required');
      } catch (Exception e) {
        Assert.isTrue(messageOf(e).contains('Choose a record'), messageOf(e));
      }
    }
  }

  @IsTest
  static void aUserSeesTheirDataButNotTheQueries() {
    System.runAs(ODTestFactory.basicUser()) {
      Account a = ODTestFactory.accountWithContacts('Mine', 1);
      ODDataModelPreview.Preview p = ODDataModelController.previewData(
        ACCOUNT_MODEL,
        a.Id,
        null
      );
      Assert.areEqual(1, node(p, 'n2').rows);
      Assert.isFalse(p.steps.isEmpty());
      for (ODDataModelPreview.StepInfo s : p.steps) {
        Assert.isNull(s.soql, 'SOQL only for users who can edit models');
      }
    }
  }

  @IsTest
  static void estimatesTheBudget() {
    System.runAs(ODTestFactory.adminUser()) {
      ODBudget.Estimate own = ODDataModelController.estimate(
        ACCOUNT_MODEL,
        null,
        1
      );
      Assert.isTrue(own.queries >= 1);
      Assert.areEqual(ODBudget.SYNC, own.verdict);

      Document_Template__c t = ODTestFactory.template(
        'Contacts',
        'Account',
        '<p>{{Name}}</p>{{#each People}}<p>{{LastName}}</p>{{/each}}'
      );
      Id versionId = [
        SELECT Active_Version__c
        FROM Document_Template__c
        WHERE Id = :t.Id
      ]
      .Active_Version__c;
      ODBudget.Estimate forTemplate = ODDataModelController.estimate(
        ACCOUNT_MODEL,
        versionId,
        10
      );
      Assert.isTrue(forTemplate.rowsWorst >= 1);
      Assert.isNotNull(forTemplate.verdict);

      Document_Template__c other = ODTestFactory.template(
        'Deal',
        'Opportunity',
        '<p>{{Name}}</p>'
      );
      Id otherVersion = [
        SELECT Active_Version__c
        FROM Document_Template__c
        WHERE Id = :other.Id
      ]
      .Active_Version__c;
      try {
        ODDataModelController.estimate(ACCOUNT_MODEL, otherVersion, 1);
        Assert.fail('A template for another object is refused');
      } catch (Exception e) {
        Assert.isTrue(messageOf(e).contains('Opportunity'), messageOf(e));
      }
    }
  }

  @IsTest
  static void publishReportsDependantFieldWarnings() {
    System.runAs(ODTestFactory.adminUser()) {
      Id modelId = ODDataModelController.createModel('People', 'Account', null);
      ODDataModelController.DraftSaveResult saved = ODDataModelController.saveDraft(
        modelId,
        ACCOUNT_MODEL,
        null
      );
      ODDataModelController.publish(saved.id, null, null);
      Id templateId = ODTemplateController.createTemplate(
        'Contacts',
        'Account',
        'A4',
        'Portrait'
      );
      ODTemplateController.saveDraft(
        templateId,
        '<p>{{Name}} {{NoSuchField__c}}</p>{{#each People}}{{LastName}}{{/each}}',
        ''
      );
      ODDataModelController.bindTemplate(templateId, modelId);

      ODDataModelController.ModelDetail d = ODDataModelController.getModel(
        modelId
      );
      ODDataModelController.DraftSaveResult next = ODDataModelController.saveDraft(
        modelId,
        ACCOUNT_MODEL,
        null
      );
      ODDataModelController.PublishResult r = ODDataModelController.publish(
        next.id,
        null,
        null
      );
      Assert.areEqual(1, r.dependants.size());
      List<String> warnings = r.dependants[0].fieldWarnings;
      Assert.isNotNull(warnings);
      Assert.areEqual(1, warnings.size(), String.valueOf(warnings));
      Assert.isTrue(warnings[0].contains('NoSuchField__c'), warnings[0]);
      Assert.isNull(
        d.dependants[0].fieldWarnings,
        'only publish checks dependants'
      );
    }
  }
}
