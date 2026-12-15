@IsTest
private class ODTemplateAccessTest {
  private static final String BODY = '<p>{{Name}}</p>';
  /** A 1 x 1 PNG. */
  private static final String PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

  /**
   * A user with every object and field permission of Open_Documents_Admin, but not the
   * Manage Locked Templates custom permission: a template author who can't change locked templates.
   */
  private static User authorWithoutLockPermission() {
    System.runAs(new User(Id = UserInfo.getUserId())) {
      Id src = [
        SELECT Id
        FROM PermissionSet
        WHERE Name = 'Open_Documents_Admin'
        LIMIT 1
      ]
      .Id;
      PermissionSet ps = new PermissionSet(
        Name = 'OD_Test_Author',
        Label = 'OD Test Author'
      );
      insert ps;
      List<ObjectPermissions> ops = new List<ObjectPermissions>();
      for (ObjectPermissions op : [
        SELECT
          SobjectType,
          PermissionsRead,
          PermissionsCreate,
          PermissionsEdit,
          PermissionsDelete,
          PermissionsViewAllRecords,
          PermissionsModifyAllRecords
        FROM ObjectPermissions
        WHERE ParentId = :src
      ]) {
        ObjectPermissions c = op.clone(false, true);
        c.ParentId = ps.Id;
        ops.add(c);
      }
      insert ops;
      List<FieldPermissions> fps = new List<FieldPermissions>();
      for (FieldPermissions fp : [
        SELECT SobjectType, Field, PermissionsRead, PermissionsEdit
        FROM FieldPermissions
        WHERE ParentId = :src
      ]) {
        FieldPermissions c = fp.clone(false, true);
        c.ParentId = ps.Id;
        fps.add(c);
      }
      insert fps;
    }
    return ODTestFactory.user(new List<String>{ 'OD_Test_Author' }, null, null);
  }

  private static Document_Template__c lockedTemplate(String name) {
    Document_Template__c t = ODTestFactory.template(name, 'Account', BODY);
    t.Locked__c = true;
    update t;
    return t;
  }

  private static void assertRefused(Exception e, String fragment) {
    Assert.isNotNull(e, 'expected "' + fragment + '"');
    Assert.isTrue(e.getMessage().contains(fragment), e.getMessage());
  }

  // ------------------------------------------------------------------ locked templates

  @IsTest
  static void lockedTemplateRefusedWithoutPermission() {
    User author = authorWithoutLockPermission();
    Document_Template__c locked;
    Document_Template__c open;
    Id draftId;
    System.runAs(ODTestFactory.adminUser()) {
      locked = lockedTemplate('Branded Quote');
      draftId = ODTemplateController.saveDraft(locked.Id, '<p>v2</p>', null);
      open = ODTestFactory.template('Open Quote', 'Account', BODY);
    }
    String lockedMsg = ODTemplateAccess.lockedMessage('Branded Quote');
    System.runAs(author) {
      Assert.isFalse(ODTemplateAccess.canManageLocked());
      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        locked.Id
      );
      Assert.isTrue(d.template.locked);
      Assert.isFalse(d.template.canEdit);
      Assert.isFalse(d.template.canManageLocked);
      Boolean listed = false;
      for (
        ODTemplateController.TemplateRow r : ODTemplateController.listTemplates()
      ) {
        listed = listed || (r.id == locked.Id && r.locked == true);
      }
      Assert.isTrue(listed, 'the list shows the lock');

      Exception err;
      try {
        ODTemplateController.saveDraft(locked.Id, '<p>changed</p>', null);
      } catch (Exception e) {
        err = e;
      }
      assertRefused(err, lockedMsg);

      err = null;
      try {
        ODTemplateController.publish(draftId);
      } catch (Exception e) {
        err = e;
      }
      assertRefused(err, lockedMsg);

      err = null;
      try {
        ODTemplateController.saveSettings(
          locked.Id,
          new Map<String, Object>{ 'Name' => 'Renamed' }
        );
      } catch (Exception e) {
        err = e;
      }
      assertRefused(err, lockedMsg);

      err = null;
      try {
        ODTemplateController.saveSourceDocx(
          draftId,
          'q.docx',
          EncodingUtil.base64Encode(Blob.valueOf('PK'))
        );
      } catch (Exception e) {
        err = e;
      }
      assertRefused(err, lockedMsg);

      err = null;
      try {
        ODTemplateController.saveTemplateImage(locked.Id, 'logo', PNG_BASE64);
      } catch (Exception e) {
        err = e;
      }
      assertRefused(err, lockedMsg);

      err = null;
      try {
        ODTemplateController.saveThumbnail(locked.Id, PNG_BASE64);
      } catch (Exception e) {
        err = e;
      }
      assertRefused(err, lockedMsg);

      // The validation rules refuse direct DML too (record pages, the API).
      err = null;
      try {
        update new Document_Template_Version__c(
          Id = draftId,
          Body_Html__c = '<p>direct</p>'
        );
      } catch (DmlException e) {
        err = e;
      }
      assertRefused(err, 'locked');
      err = null;
      try {
        update new Document_Template__c(Id = locked.Id, Locked__c = false);
      } catch (DmlException e) {
        err = e;
      }
      assertRefused(err, 'locked');

      // An unlocked template stays editable, but this user can't lock it.
      Assert.isNotNull(
        ODTemplateController.saveDraft(open.Id, '<p>edited</p>', null)
      );
      ODTemplateController.saveSettings(
        open.Id,
        new Map<String, Object>{
          'Name' => 'Open Quote 2',
          'Locked__c' => false
        }
      );
      err = null;
      try {
        ODTemplateController.saveSettings(
          open.Id,
          new Map<String, Object>{ 'Locked__c' => true }
        );
      } catch (Exception e) {
        err = e;
      }
      assertRefused(err, 'lock or unlock');
    }
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        '<p>v2</p>',
        [
          SELECT Body_Html__c
          FROM Document_Template_Version__c
          WHERE Id = :draftId
        ]
        .Body_Html__c
      );
      Document_Template__c after = [
        SELECT Name, Locked__c, Active_Version__c
        FROM Document_Template__c
        WHERE Id = :locked.Id
      ];
      Assert.areEqual('Branded Quote', after.Name);
      Assert.isTrue(after.Locked__c);
      Assert.areNotEqual(draftId, after.Active_Version__c);
    }
  }

  @IsTest
  static void duplicatingALockedTemplateGivesAnUnlockedCopy() {
    User author = authorWithoutLockPermission();
    Document_Template__c locked;
    System.runAs(ODTestFactory.adminUser()) {
      locked = lockedTemplate('Branded Quote');
    }
    Id copyId;
    System.runAs(author) {
      copyId = ODTemplateController.duplicateTemplate(locked.Id, null);
      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        copyId
      );
      Assert.areEqual('Copy of Branded Quote', d.template.name);
      Assert.isFalse(d.template.locked, 'the copy is not locked');
      Assert.isTrue(d.template.canEdit, 'the author can edit the copy');
      Assert.isFalse(d.template.active);
      Assert.areEqual(BODY, d.draft.bodyHtml);
      // The copy is the author's to change.
      ODTemplateController.saveDraft(copyId, '<p>mine</p>', null);
    }
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c source = [
        SELECT Locked__c, Active__c
        FROM Document_Template__c
        WHERE Id = :locked.Id
      ];
      Assert.isTrue(source.Locked__c, 'the source stays locked');
      Assert.isTrue(source.Active__c);
    }
  }

  @IsTest
  static void lockedTemplateAllowedWithPermission() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.isTrue(ODTemplateAccess.canManageLocked());
      Id tid = ODTemplateController.createTemplate(
        'Letterhead',
        'Account',
        'A4',
        'Portrait'
      );
      ODTemplateController.saveSettings(
        tid,
        new Map<String, Object>{ 'Locked__c' => true }
      );
      Assert.isTrue(
        [SELECT Locked__c FROM Document_Template__c WHERE Id = :tid].Locked__c
      );
      ODTemplateController.TemplateDetail d = ODTemplateController.getTemplate(
        tid
      );
      Assert.isTrue(d.template.locked);
      Assert.isTrue(d.template.canEdit);
      Assert.isTrue(d.template.canManageLocked);

      Id draftId = ODTemplateController.saveDraft(tid, BODY, null);
      ODTemplateController.saveSourceDocx(
        draftId,
        'letterhead.docx',
        EncodingUtil.base64Encode(Blob.valueOf('PK'))
      );
      Assert.areEqual(draftId, ODTemplateController.publish(draftId));
      ODTemplateController.saveSettings(
        tid,
        new Map<String, Object>{
          'Name' => 'Letterhead 2',
          'Locked__c' => 'false'
        }
      );
      Document_Template__c t = [
        SELECT Name, Locked__c, Active_Version__c
        FROM Document_Template__c
        WHERE Id = :tid
      ];
      Assert.areEqual('Letterhead 2', t.Name);
      Assert.isFalse(t.Locked__c);
      Assert.areEqual(draftId, t.Active_Version__c);
    }
  }

  // ------------------------------------------------------------------ restricted templates

  @IsTest
  static void restrictedTemplateHiddenAndRefusedWithoutAccess() {
    User basic = ODTestFactory.basicUser();
    Document_Template__c open;
    Document_Template__c restricted;
    Document_Pack__c pack;
    System.runAs(ODTestFactory.adminUser()) {
      open = ODTestFactory.template('Public Letter', 'Account', BODY);
      restricted = ODTestFactory.template('HR Letter', 'Account', BODY);
      restricted.Required_Permission__c =
        'No_Such_Permission, ' + ODTemplateAccess.MANAGE_LOCKED;
      update restricted;
      pack = new Document_Pack__c(
        Name = 'HR Pack',
        Root_Object__c = 'Account',
        Active__c = true
      );
      insert pack;
      insert new List<Document_Pack_Item__c>{
        new Document_Pack_Item__c(
          Pack__c = pack.Id,
          Template__c = open.Id,
          Order__c = 1
        ),
        new Document_Pack_Item__c(
          Pack__c = pack.Id,
          Template__c = restricted.Id,
          Order__c = 2
        )
      };
    }
    String noAccess = ODTemplateAccess.noAccessMessage('HR Letter');
    System.runAs(basic) {
      Account a = new Account(Name = 'Restricted Co');
      insert a;
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Assert.isFalse(ODTemplateAccess.canUse(restricted));

      List<ODGenerateController.TemplateOption> options = ODGenerateController.getTemplates(
        a.Id
      );
      Assert.areEqual(1, options.size(), JSON.serialize(options));
      Assert.areEqual(open.Id, options[0].id);
      Assert.isTrue(ODGenerateController.getPacks(a.Id).isEmpty());

      ODFindTemplatesAction.Input fi = new ODFindTemplatesAction.Input();
      fi.recordId = a.Id;
      ODFindTemplatesAction.Output fo = ODFindTemplatesAction.find(
        new List<ODFindTemplatesAction.Input>{ fi }
      )[0];
      Assert.areEqual(new List<String>{ 'Public Letter' }, fo.templateNames);

      Exception err;
      try {
        ODGenerateController.prepare(restricted.Id, a.Id);
      } catch (Exception e) {
        err = e;
      }
      assertRefused(err, noAccess);
      err = null;
      try {
        ODGenerateController.generateNative(restricted.Id, a.Id);
      } catch (Exception e) {
        err = e;
      }
      assertRefused(err, noAccess);
      err = null;
      try {
        ODGenerateController.preparePack(pack.Id, a.Id);
      } catch (Exception e) {
        err = e;
      }
      assertRefused(err, noAccess);

      // Server-side generation: the service, the Flow action and REST.
      ODGenerationService.Request req = new ODGenerationService.Request();
      req.templateName = 'HR Letter';
      req.recordId = a.Id;
      ODGenerationService.Result res = ODGenerationService.generate(req);
      Assert.isFalse(res.success);
      Assert.areEqual(noAccess, res.message);

      ODGenerateDocumentAction.Input ai = new ODGenerateDocumentAction.Input();
      ai.templateId = restricted.Id;
      ai.recordId = a.Id;
      ODGenerateDocumentAction.Output ao = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{ ai }
      )[0];
      Assert.isFalse(ao.success);
      Assert.areEqual(noAccess, ao.message);

      RestRequest rr = new RestRequest();
      rr.requestURI = '/services/apexrest/opendocs/v1/generate';
      rr.httpMethod = 'POST';
      rr.requestBody = Blob.valueOf(
        '{"templateId":"' + restricted.Id + '","recordId":"' + a.Id + '"}'
      );
      RestContext.request = rr;
      RestContext.response = new RestResponse();
      ODGenerateRest.generate();
      Assert.areEqual(422, RestContext.response.statusCode);
      Assert.isTrue(
        RestContext.response.responseBody.toString().contains('permission'),
        RestContext.response.responseBody.toString()
      );

      List<ODGenerationService.Result> packResults = ODGenerationService.generatePack(
        pack.Id,
        a.Id
      );
      Assert.areEqual(2, packResults.size());
      Assert.isFalse(packResults[1].success);
      Assert.areEqual(noAccess, packResults[1].message);

      // The unrestricted template still works for this user.
      ODGenerationService.Request ok = new ODGenerationService.Request();
      ok.templateId = open.Id;
      ok.recordId = a.Id;
      ODGenerationService.Result okRes = ODGenerationService.generate(ok);
      Assert.isTrue(okRes.success, okRes.message);
      Integer refused = 0;
      for (Document_Generation__c g : [
        SELECT Error__c
        FROM Document_Generation__c
        WHERE Status__c = 'Failed'
      ]) {
        refused += g.Error__c == noAccess ? 1 : 0;
      }
      Assert.isTrue(refused >= 3, 'refusals are logged as Failed generations');
    }
  }

  @IsTest
  static void restrictedTemplateUsableWithPermission() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Allowed Co');
      insert a;
      Document_Template__c t = ODTestFactory.template(
        'Manager Letter',
        'Account',
        BODY
      );
      ODTemplateController.saveSettings(
        t.Id,
        new Map<String, Object>{
          'Required_Permission__c' => ' ' +
          ODTemplateAccess.MANAGE_LOCKED +
          ' ,'
        }
      );
      Assert.areEqual(
        ODTemplateAccess.MANAGE_LOCKED,
        [
          SELECT Required_Permission__c
          FROM Document_Template__c
          WHERE Id = :t.Id
        ]
        .Required_Permission__c
      );
      Assert.areEqual(1, ODGenerateController.getTemplates(a.Id).size());
      Map<String, Object> prepared = ODGenerateController.prepare(t.Id, a.Id);
      Assert.isNotNull(prepared.get('generationId'));
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.Request req = new ODGenerationService.Request();
      req.templateId = t.Id;
      req.recordId = a.Id;
      ODGenerationService.Result res = ODGenerationService.generate(req);
      Assert.isTrue(res.success, res.message);
    }
  }

  // ------------------------------------------------------------------ helpers

  @IsTest
  static void normalisesAndChecksPermissionNames() {
    System.runAs(ODTestFactory.sysAdminUser()) {
      Assert.isNull(ODTemplateAccess.normalise('  , '));
      Assert.areEqual(
        ODTemplateAccess.MANAGE_LOCKED,
        ODTemplateAccess.normalise(
          ODTemplateAccess.MANAGE_LOCKED +
            ';' +
            ODTemplateAccess.MANAGE_LOCKED.toLowerCase()
        )
      );
      Exception err;
      try {
        ODTemplateAccess.normalise('Not a name');
      } catch (ODException e) {
        err = e;
      }
      assertRefused(err, 'is not a custom permission API name');
      err = null;
      try {
        ODTemplateAccess.normalise('No_Such_Permission_OD');
      } catch (ODException e) {
        err = e;
      }
      assertRefused(err, 'No custom permission is named No_Such_Permission_OD');

      Assert.isTrue(ODTemplateAccess.canUse((String) null));
      Assert.isTrue(ODTemplateAccess.canUse((Document_Template__c) null));
      Assert.isFalse(ODTemplateAccess.canUse('No_Such_Permission_OD'));
      Assert.isFalse(ODTemplateAccess.hasPermission(' '));
      Assert.areEqual(
        new List<String>{ 'A', 'b' },
        ODTemplateAccess.permissionNames('A, b ,B\nA')
      );
    }
  }
}
