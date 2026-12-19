/**
 * Data model binding and pinning (Data Models PR 11): publishing a bound draft pins its data model
 * version and stores the plan compiled from it; generation reads that plan, and plans again from
 * the pinned version when it must (docs/contracts.md, Data models).
 */
@IsTest
private class ODDataModelBindingTest {
  private static final String BODY = '{{Name}}:{{#each Managers}}{{LastName}};{{/each}}';

  private static String managers(String title, String dir) {
    return '{"format":1,"root":"Account","nodes":[{"id":"m","kind":"children","path":"Contacts",' +
      '"alias":"Managers","filter":{"all":[{"field":"Title","op":"eq","value":"' +
      title +
      '"}]},"sort":[{"field":"LastName","dir":"' +
      dir +
      '"}],"limit":2}]}';
  }

  private static Document_Data_Model__c newModel(String root) {
    Document_Data_Model__c m = new Document_Data_Model__c(
      Name = 'Team model',
      Root_Object__c = root
    );
    insert m;
    return m;
  }

  private static Document_Data_Model_Version__c addVersion(
    Document_Data_Model__c m,
    Integer n,
    String status,
    String definition
  ) {
    Document_Data_Model_Version__c v = new Document_Data_Model_Version__c(
      Data_Model__c = m.Id,
      Version_Number__c = n,
      Status__c = status,
      Definition__c = definition
    );
    insert v;
    return v;
  }

  private static Account team() {
    Account a = new Account(Name = 'Team');
    insert a;
    insert new List<Contact>{
      new Contact(AccountId = a.Id, LastName = 'Adams', Title = 'Manager'),
      new Contact(AccountId = a.Id, LastName = 'Baker', Title = 'Manager'),
      new Contact(AccountId = a.Id, LastName = 'Clark', Title = 'Manager'),
      new Contact(AccountId = a.Id, LastName = 'Dunn', Title = 'Engineer')
    };
    return a;
  }

  /** A draft template bound to `modelVersionId`; returns the draft version's Id. */
  private static Id boundDraft(Id modelVersionId, String root) {
    Document_Template__c t = ODTestFactory.draftTemplate('Bound', root, BODY);
    Document_Template_Version__c v = [
      SELECT Id
      FROM Document_Template_Version__c
      WHERE Template__c = :t.Id
    ];
    v.Data_Model_Version__c = modelVersionId;
    update v;
    return v.Id;
  }

  private static String generate(Id versionId, Id recordId) {
    return ODMergeService.mergeVersion(versionId, recordId)
      .html.substringAfter('<body>');
  }

  @IsTest
  static void publishingPinsTheModelVersionAndItsPlan() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = team();
      Document_Data_Model__c m = newModel('Account');
      Document_Data_Model_Version__c mv = addVersion(
        m,
        1,
        'Published',
        managers('Manager', 'desc')
      );
      Id versionId = boundDraft(mv.Id, 'Account');
      ODTemplateController.PublishResult r = ODTemplateController.publishReviewed(
        versionId,
        null,
        null,
        true
      );
      Assert.areEqual(versionId, r.versionId);
      Document_Template_Version__c v = [
        SELECT Status__c, Data_Model_Version__c, Query_Tree__c
        FROM Document_Template_Version__c
        WHERE Id = :versionId
      ];
      Assert.areEqual('Published', v.Status__c);
      Assert.areEqual(mv.Id, v.Data_Model_Version__c);
      Assert.isTrue(
        v.Query_Tree__c.contains('"alias":"Managers"'),
        v.Query_Tree__c
      );
      // The model's names are known, so they raise no field warnings.
      for (ODNativeCompat.Warning w : r.warnings) {
        Assert.isFalse(w.message.contains('Managers'), w.message);
      }
      Assert.isTrue(generate(versionId, a.Id).startsWith('Team:Clark;Baker;'));

      // A newer model version doesn't change the published template: it keeps its pinned plan.
      update new Document_Data_Model_Version__c(
        Id = mv.Id,
        Status__c = 'Archived'
      );
      addVersion(m, 2, 'Published', managers('Engineer', 'asc'));
      Integer q0 = Limits.getQueries();
      Assert.isTrue(generate(versionId, a.Id).startsWith('Team:Clark;Baker;'));
      // The stored plan is used: the model definition is not read.
      Assert.isTrue(
        Limits.getQueries() - q0 <= 2,
        String.valueOf(Limits.getQueries() - q0)
      );
    }
  }

  @IsTest
  static void aVersionWithoutAStoredPlanIsPlannedFromItsPinnedModel() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = team();
      Document_Data_Model__c m = newModel('Account');
      Document_Data_Model_Version__c mv = addVersion(
        m,
        1,
        'Published',
        managers('Manager', 'asc')
      );
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Pinned',
        'Account',
        BODY
      );
      List<Document_Template_Version__c> vs = new List<Document_Template_Version__c>{
        // No stored plan.
        new Document_Template_Version__c(
          Template__c = t.Id,
          Version_Number__c = 2,
          Status__c = 'Published',
          Body_Html__c = BODY,
          Data_Model_Version__c = mv.Id
        ),
        // A stored plan that no longer queries (a field that doesn't exist).
        new Document_Template_Version__c(
          Template__c = t.Id,
          Version_Number__c = 3,
          Status__c = 'Archived',
          Body_Html__c = BODY,
          Data_Model_Version__c = mv.Id,
          Query_Tree__c = '{"v":2,"objectName":"Account","fields":["Id","Name","No_Such_Field__c"],"children":[],"reroots":[]}'
        )
      };
      insert vs;
      for (Document_Template_Version__c v : vs) {
        Assert.isTrue(
          generate(v.Id, a.Id).startsWith('Team:Adams;Baker;'),
          generate(v.Id, a.Id)
        );
      }
    }
  }

  @IsTest
  static void publishingRefusesABindingThatCantBePinned() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Data_Model__c m = newModel('Account');
      Document_Data_Model__c other = newModel('Opportunity');
      Map<Id, String> cases = new Map<Id, String>{
        addVersion(m, 1, 'Draft', managers('Manager', 'asc'))
          .Id => 'not published',
        addVersion(
            other,
            1,
            'Published',
            managers('Manager', 'asc').replace('"Account"', '"Opportunity"')
          )
          .Id => 'is for Opportunity records, not Account',
        addVersion(
            m,
            2,
            'Published',
            '{"format":1,"root":"Account","nodes":[{"id":"x","kind":"children","path":"Nope","limit":1}]}'
          )
          .Id => 'has errors'
      };
      for (Id modelVersionId : cases.keySet()) {
        Id versionId = boundDraft(modelVersionId, 'Account');
        try {
          ODTemplateController.publishReviewed(versionId, null, null, false);
          Assert.fail('published with ' + cases.get(modelVersionId));
        } catch (Exception e) {
          Assert.isTrue(
            e.getMessage().contains(cases.get(modelVersionId)),
            e.getMessage()
          );
        }
        Assert.areEqual(
          'Draft',
          [
            SELECT Status__c
            FROM Document_Template_Version__c
            WHERE Id = :versionId
          ]
          .Status__c
        );
      }
    }
  }

  @IsTest
  static void getTemplateReturnsTheBinding() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Data_Model__c m = newModel('Account');
      Document_Data_Model_Version__c mv = addVersion(
        m,
        1,
        'Published',
        managers('Manager', 'asc')
      );
      addVersion(m, 2, 'Published', managers('Engineer', 'asc'));
      Id versionId = boundDraft(mv.Id, 'Account');
      Id templateId = [
        SELECT Template__c
        FROM Document_Template_Version__c
        WHERE Id = :versionId
      ]
      .Template__c;
      ODDataModel.Binding b = ODTemplateController.getTemplate(templateId)
        .dataModel;
      Assert.areEqual(m.Id, b.modelId);
      Assert.areEqual('Team model', b.name);
      Assert.areEqual(mv.Id, b.versionId);
      Assert.areEqual(1, b.versionNumber);
      Assert.areEqual(2, b.latestVersionNumber);

      Document_Template__c unbound = ODTestFactory.draftTemplate(
        'Unbound',
        'Account',
        BODY
      );
      Assert.isNull(ODTemplateController.getTemplate(unbound.Id).dataModel);
      Assert.isNull(ODDataModel.binding(null));
      Assert.isNull(ODDataModel.pinned(null));
      Assert.isNull(ODDataModel.forPublish(null, 'Account'));
    }
  }
}
