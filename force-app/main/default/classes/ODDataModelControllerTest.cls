/**
 * ODDataModelController (Data Models PR 15): list, read, create (blank and from a template),
 * duplicate, rename, delete, save draft with DRAFT_CONFLICT, publish, bind and permissions.
 */
@IsTest
private class ODDataModelControllerTest {
  private static final String GOOD =
    '{"format":1,"root":"Opportunity","nodes":[' +
    '{"id":"n1","kind":"parent","path":"Account","fields":["Name"]},' +
    '{"id":"n2","kind":"children","path":"OpportunityLineItems","alias":"Lines","limit":50}]}';
  private static final String BROKEN =
    '{"format":1,"root":"Opportunity","nodes":[' +
    '{"id":"n1","kind":"parent","path":"NoSuchLookup"}]}';

  private static Document_Data_Model_Version__c version(Id versionId) {
    return [
      SELECT
        Id,
        Status__c,
        Version_Number__c,
        Definition__c,
        Published_By__c,
        Published_Date__c
      FROM Document_Data_Model_Version__c
      WHERE Id = :versionId
    ];
  }

  private static String messageOf(Exception e) {
    return e.getMessage() == null ? '' : e.getMessage();
  }

  /** A model on Opportunity with GOOD published as version 1. */
  private static Id publishedModel(String name) {
    Id modelId = ODDataModelController.createModel(name, 'Opportunity', null);
    ODDataModelController.DraftSaveResult saved = ODDataModelController.saveDraft(
      modelId,
      GOOD,
      null
    );
    ODDataModelController.publish(saved.id, null, null);
    return modelId;
  }

  @IsTest
  static void createsListsAndReadsABlankModel() {
    System.runAs(ODTestFactory.adminUser()) {
      Id modelId = ODDataModelController.createModel(
        '  Quote data ',
        'opportunity',
        null
      );
      ODDataModelController.createModel('Case summary', 'Case', null);

      List<ODDataModelController.ModelRow> rows = ODDataModelController.listModels(
        null
      );
      Assert.areEqual(2, rows.size());
      Assert.areEqual('Case summary', rows[0].name, 'by name');
      ODDataModelController.ModelRow quote = rows[1];
      Assert.areEqual('Quote data', quote.name, 'trimmed');
      Assert.areEqual('Opportunity', quote.rootObject, 'describe name');
      Assert.isTrue(quote.hasDraft);
      Assert.areEqual(1, quote.draftVersionNumber);
      Assert.isNull(quote.activeVersionNumber);
      Assert.areEqual(0, quote.nodeCount);
      Assert.areEqual(0, quote.templateCount);
      Assert.isNotNull(quote.lastEdited);

      List<ODDataModelController.ModelRow> cases = ODDataModelController.listModels(
        'Case'
      );
      Assert.areEqual(1, cases.size());
      Assert.areEqual('Case summary', cases[0].name);

      ODDataModelController.ModelDetail d = ODDataModelController.getModel(
        modelId
      );
      Assert.areEqual('Quote data', d.model.name);
      Assert.isTrue(d.model.canEdit);
      Assert.isTrue(d.draft.isDraft);
      Assert.areEqual(1, d.draft.versionNumber);
      Assert.isNotNull(d.draft.stamp);
      ODDataModel.Definition def = ODDataModel.parse(d.draft.definition);
      Assert.areEqual('Opportunity', def.root);
      Assert.areEqual(1, def.format);
      Assert.isTrue(def.nodes.isEmpty());
      Assert.isTrue(d.versions.isEmpty());
      Assert.isTrue(d.dependants.isEmpty());
      Assert.isTrue(d.issues.isEmpty(), String.valueOf(d.issues));

      ODDataModelController.DraftInfo v = ODDataModelController.getVersion(
        d.draft.id
      );
      Assert.areEqual(d.draft.definition, v.definition);
    }
  }

  @IsTest
  static void createRefusesBadInput() {
    System.runAs(ODTestFactory.adminUser()) {
      ODDataModelController.createModel('Quote data', 'Opportunity', null);
      Map<String, String> cases = new Map<String, String>{
        '' => 'Give the data model a name.',
        'quote DATA' => 'already exists',
        'Other' => 'does not exist'
      };
      for (String name : cases.keySet()) {
        try {
          ODDataModelController.createModel(
            name,
            name == 'Other' ? 'No_Such_Object__c' : 'Opportunity',
            null
          );
          Assert.fail('Expected a refusal for "' + name + '"');
        } catch (Exception e) {
          Assert.isTrue(messageOf(e).contains(cases.get(name)), messageOf(e));
        }
      }
      Assert.areEqual(1, [SELECT COUNT() FROM Document_Data_Model__c]);
    }
  }

  @IsTest
  static void createsAModelFromATemplatesFields() {
    System.runAs(ODTestFactory.adminUser()) {
      Id templateId = ODTemplateController.createTemplate(
        'Quote',
        'Opportunity',
        'A4',
        'Portrait'
      );
      ODTemplateController.saveDraft(
        templateId,
        '<p>{{Name}} for {{Account.Name}} ({{Account.Owner.Email}}) {{NoSuch.Field}}</p>' +
        '{{#each OpportunityLineItems}}<p>{{Product2.Name}} {{Quantity}} {{../Account.Industry}}</p>{{/each}}',
        ''
      );
      Id modelId = ODDataModelController.createModel(
        'From quote',
        null,
        templateId
      );
      Document_Data_Model__c m = [
        SELECT Root_Object__c
        FROM Document_Data_Model__c
        WHERE Id = :modelId
      ];
      Assert.areEqual('Opportunity', m.Root_Object__c, 'from the template');
      ODDataModelController.ModelDetail d = ODDataModelController.getModel(
        modelId
      );
      ODDataModel.Definition def = ODDataModel.parse(d.draft.definition);
      Assert.isFalse(
        ODDataModel.hasErrors(ODDataModel.validate(def)),
        String.valueOf(d.issues)
      );
      Map<String, ODDataModel.Node> byPath = new Map<String, ODDataModel.Node>();
      for (ODDataModel.Node n : def.nodes) {
        byPath.put(n.path, n);
      }
      Assert.areEqual(
        new Set<String>{ 'Account', 'OpportunityLineItems' },
        byPath.keySet(),
        'NoSuch is left out'
      );
      ODDataModel.Node account = byPath.get('Account');
      Assert.areEqual('parent', account.kind);
      Assert.areEqual(
        new Set<String>{ 'Name', 'Industry' },
        new Set<String>(
          (List<String>) JSON.deserialize(
            JSON.serialize(account.fields),
            List<String>.class
          )
        )
      );
      Assert.areEqual(1, account.nodes.size());
      Assert.areEqual('Owner', account.nodes[0].path);
      ODDataModel.Node lines = byPath.get('OpportunityLineItems');
      Assert.areEqual('children', lines.kind);
      Assert.areEqual(1, lines.nodes.size());
      Assert.areEqual('Product2', lines.nodes[0].path);
      Assert.areEqual(4, ODDataModelController.listModels(null)[0].nodeCount);

      try {
        ODDataModelController.createModel('Wrong', 'Account', templateId);
        Assert.fail('A template for another object is refused');
      } catch (Exception e) {
        Assert.isTrue(
          messageOf(e).contains('is for Opportunity'),
          messageOf(e)
        );
      }
    }
  }

  @IsTest
  static void savesTheDraftWithConflictChecks() {
    System.runAs(ODTestFactory.adminUser()) {
      Id modelId = ODDataModelController.createModel('M', 'Opportunity', null);
      Datetime stamp = ODDataModelController.getModel(modelId).draft.stamp;
      ODDataModelController.DraftSaveResult saved = ODDataModelController.saveDraft(
        modelId,
        GOOD,
        stamp
      );
      Assert.areEqual(1, saved.versionNumber, 'the one draft is updated');
      Assert.isFalse(ODDataModel.hasErrors(saved.issues));
      Assert.areEqual(GOOD, version(saved.id).Definition__c);
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM Document_Data_Model_Version__c],
        'at most one draft'
      );

      // Saving with errors is allowed; the issues say what is wrong.
      ODDataModelController.DraftSaveResult withErrors = ODDataModelController.saveDraft(
        modelId,
        BROKEN,
        saved.stamp
      );
      Assert.isTrue(ODDataModel.hasErrors(withErrors.issues));

      try {
        ODDataModelController.saveDraft(modelId, GOOD, stamp.addSeconds(-5));
        Assert.fail('A stale stamp is a conflict');
      } catch (Exception e) {
        Assert.isTrue(
          messageOf(e).startsWith(ODDataModelController.DRAFT_CONFLICT),
          messageOf(e)
        );
      }
      Map<String, String> refused = new Map<String, String>{
        'not json' => 'INVALID_MODEL_JSON',
        '{"format":99,"nodes":[]}' => 'UNSUPPORTED_MODEL_FORMAT',
        '{"format":1,"root":"Account","nodes":[]}' => 'is for Opportunity'
      };
      for (String text : refused.keySet()) {
        try {
          ODDataModelController.saveDraft(modelId, text, null);
          Assert.fail('Refused: ' + text);
        } catch (Exception e) {
          Assert.isTrue(messageOf(e).contains(refused.get(text)), messageOf(e));
        }
      }
      Assert.areEqual(
        BROKEN,
        version(withErrors.id).Definition__c,
        'unchanged'
      );
      Assert.isTrue(
        ODDataModelController.validate(BROKEN).size() > 0,
        'validate without saving'
      );
    }
  }

  @IsTest
  static void publishesArchivesAndStartsANewDraft() {
    User admin = ODTestFactory.adminUser();
    System.runAs(admin) {
      Id modelId = ODDataModelController.createModel('M', 'Opportunity', null);
      ODDataModelController.DraftSaveResult withErrors = ODDataModelController.saveDraft(
        modelId,
        BROKEN,
        null
      );
      try {
        ODDataModelController.publish(withErrors.id, null, null);
        Assert.fail('Errors block publishing');
      } catch (Exception e) {
        Assert.isTrue(
          messageOf(e).startsWith(ODDataModelController.MODEL_ERRORS),
          messageOf(e)
        );
      }
      Assert.areEqual('Draft', version(withErrors.id).Status__c);

      ODDataModelController.DraftSaveResult v1 = ODDataModelController.saveDraft(
        modelId,
        GOOD,
        withErrors.stamp
      );
      try {
        ODDataModelController.publish(v1.id, v1.stamp.addSeconds(-5), null);
        Assert.fail('A stale stamp is a conflict');
      } catch (Exception e) {
        Assert.isTrue(
          messageOf(e).startsWith(ODDataModelController.DRAFT_CONFLICT),
          messageOf(e)
        );
      }
      ODDataModelController.PublishResult p1 = ODDataModelController.publish(
        v1.id,
        v1.stamp,
        '  First release '
      );
      Assert.areEqual(1, p1.versionNumber);
      Document_Data_Model_Version__c row = version(v1.id);
      Assert.areEqual('Published', row.Status__c);
      Assert.areEqual(admin.Id, row.Published_By__c);
      Assert.isNotNull(row.Published_Date__c);
      Assert.areEqual(
        'First release',
        ODDataModel.parse(row.Definition__c).notes
      );
      Assert.areEqual(
        v1.id,
        [SELECT Active_Version__c FROM Document_Data_Model__c].Active_Version__c
      );
      try {
        ODDataModelController.publish(v1.id, null, null);
        Assert.fail('Only a draft can be published');
      } catch (Exception e) {
        Assert.isTrue(messageOf(e).contains('Only a draft'), messageOf(e));
      }

      ODDataModelController.DraftSaveResult v2 = ODDataModelController.saveDraft(
        modelId,
        GOOD,
        null
      );
      Assert.areEqual(2, v2.versionNumber, 'a new draft after publishing');
      ODDataModelController.publish(v2.id, null, null);
      Assert.areEqual('Archived', version(v1.id).Status__c);
      Assert.areEqual('Published', version(v2.id).Status__c);

      ODDataModelController.ModelDetail d = ODDataModelController.getModel(
        modelId
      );
      Assert.isFalse(d.draft.isDraft, 'no draft: the latest version');
      Assert.areEqual(2, d.draft.versionNumber);
      Assert.areEqual(2, d.model.activeVersionNumber);
      Assert.areEqual(2, d.versions.size());
      Assert.areEqual(2, d.versions[0].versionNumber, 'newest first');
      Assert.isNotNull(d.versions[0].publishedByName);
      ODDataModelController.ModelRow listed = ODDataModelController.listModels(
        null
      )[0];
      Assert.areEqual(2, listed.activeVersionNumber);
      Assert.isFalse(listed.hasDraft);
      Assert.areEqual(2, listed.nodeCount);
    }
  }

  @IsTest
  static void bindsAndUnbindsATemplate() {
    System.runAs(ODTestFactory.adminUser()) {
      Id modelId = publishedModel('Quote data');
      Id templateId = ODTemplateController.createTemplate(
        'Quote',
        'Opportunity',
        'A4',
        'Portrait'
      );
      Id draftId = ODDataModelController.bindTemplate(templateId, modelId);
      Id activeId = [SELECT Active_Version__c FROM Document_Data_Model__c]
      .Active_Version__c;
      Document_Template_Version__c draft = [
        SELECT Status__c, Version_Number__c, Data_Model_Version__c
        FROM Document_Template_Version__c
        WHERE Id = :draftId
      ];
      Assert.areEqual('Draft', draft.Status__c);
      Assert.areEqual(1, draft.Version_Number__c, 'the existing draft');
      Assert.areEqual(activeId, draft.Data_Model_Version__c);

      ODDataModelController.ModelDetail d = ODDataModelController.getModel(
        modelId
      );
      Assert.areEqual(1, d.dependants.size());
      Assert.areEqual('Quote', d.dependants[0].templateName);
      Assert.areEqual(1, d.dependants[0].modelVersionNumber);
      Assert.areEqual(
        1,
        ODDataModelController.listModels(null)[0].templateCount
      );
      try {
        ODDataModelController.deleteModel(modelId);
        Assert.fail('A model in use is not deleted');
      } catch (Exception e) {
        Assert.isTrue(messageOf(e).contains('(Quote)'), messageOf(e));
      }

      // A template without a draft gets one, copied from its latest version.
      ODTemplateController.saveDraft(templateId, '<p>{{Name}}</p>', 'p {}');
      ODDataModelController.bindTemplate(templateId, null);
      ODTemplateController.publish(draftId);
      Id newDraft = ODDataModelController.bindTemplate(templateId, modelId);
      Document_Template_Version__c copy = [
        SELECT Version_Number__c, Body_Html__c, Css__c, Data_Model_Version__c
        FROM Document_Template_Version__c
        WHERE Id = :newDraft
      ];
      Assert.areEqual(2, copy.Version_Number__c);
      Assert.areEqual('<p>{{Name}}</p>', copy.Body_Html__c);
      Assert.areEqual('p {}', copy.Css__c);
      Assert.areEqual(activeId, copy.Data_Model_Version__c);

      ODDataModelController.bindTemplate(templateId, null);
      Assert.isNull(
        [
          SELECT Data_Model_Version__c
          FROM Document_Template_Version__c
          WHERE Id = :newDraft
        ]
        .Data_Model_Version__c,
        'unbound'
      );
    }
  }

  @IsTest
  static void bindingNeedsAPublishedModelForTheSameObject() {
    System.runAs(ODTestFactory.adminUser()) {
      Id templateId = ODTemplateController.createTemplate(
        'Quote',
        'Opportunity',
        'A4',
        'Portrait'
      );
      Id unpublished = ODDataModelController.createModel(
        'Draft only',
        'Opportunity',
        null
      );
      Id accountModel = ODDataModelController.createModel(
        'Accounts',
        'Account',
        null
      );
      Map<Id, String> cases = new Map<Id, String>{
        unpublished => 'before binding',
        accountModel => 'is for Account'
      };
      for (Id modelId : cases.keySet()) {
        try {
          ODDataModelController.bindTemplate(templateId, modelId);
          Assert.fail('Refused: ' + cases.get(modelId));
        } catch (Exception e) {
          Assert.isTrue(
            messageOf(e).contains(cases.get(modelId)),
            messageOf(e)
          );
        }
      }
    }
  }

  @IsTest
  static void duplicatesRenamesAndDeletes() {
    System.runAs(ODTestFactory.adminUser()) {
      Id modelId = publishedModel('Quote data');
      ODDataModelController.saveDetails(modelId, 'Quote data', 'For quotes');
      Id copyId = ODDataModelController.duplicateModel(modelId, null);
      ODDataModelController.ModelDetail copy = ODDataModelController.getModel(
        copyId
      );
      Assert.areEqual('Copy of Quote data', copy.model.name);
      Assert.areEqual('For quotes', copy.model.description);
      Assert.isTrue(copy.draft.isDraft);
      Assert.areEqual(1, copy.draft.versionNumber);
      Assert.areEqual(2, ODDataModel.parse(copy.draft.definition).nodes.size());
      Assert.isNull(copy.model.activeVersionId);

      try {
        ODDataModelController.saveDetails(copyId, 'QUOTE data', null);
        Assert.fail('Names are unique');
      } catch (Exception e) {
        Assert.isTrue(messageOf(e).contains('already exists'), messageOf(e));
      }
      ODDataModelController.saveDetails(copyId, 'Renamed', '  ');
      Document_Data_Model__c renamed = [
        SELECT Name, Description__c
        FROM Document_Data_Model__c
        WHERE Id = :copyId
      ];
      Assert.areEqual('Renamed', renamed.Name);
      Assert.isNull(renamed.Description__c);

      ODDataModelController.deleteModel(copyId);
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM Document_Data_Model__c WHERE Id = :copyId]
      );
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM Document_Data_Model_Version__c],
        'the copy\'s versions go with it'
      );
      try {
        ODDataModelController.getModel(copyId);
        Assert.fail('Deleted');
      } catch (Exception e) {
        Assert.areEqual(ODDataModelController.NOT_FOUND, messageOf(e));
      }
    }
  }

  @IsTest
  static void aUserCanReadButNotChangeModels() {
    Id modelId;
    System.runAs(ODTestFactory.adminUser()) {
      modelId = publishedModel('Quote data');
    }
    System.runAs(ODTestFactory.basicUser()) {
      Assert.areEqual(1, ODDataModelController.listModels(null).size());
      ODDataModelController.ModelDetail d = ODDataModelController.getModel(
        modelId
      );
      Assert.isFalse(d.model.canEdit);
      Assert.isFalse(ODDataModelController.canEdit());
      List<String> refused = new List<String>();
      try {
        ODDataModelController.createModel('Mine', 'Opportunity', null);
      } catch (Exception e) {
        refused.add('create');
      }
      try {
        ODDataModelController.saveDraft(modelId, GOOD, null);
      } catch (Exception e) {
        refused.add('save');
      }
      try {
        ODDataModelController.saveDetails(modelId, 'Mine', null);
      } catch (Exception e) {
        refused.add('rename');
      }
      try {
        ODDataModelController.deleteModel(modelId);
      } catch (Exception e) {
        refused.add('delete');
      }
      Assert.areEqual(
        new List<String>{ 'create', 'save', 'rename', 'delete' },
        refused
      );
    }
  }
}
