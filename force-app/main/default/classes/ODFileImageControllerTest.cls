@IsTest
private class ODFileImageControllerTest {
  /** A 1 x 1 PNG. */
  private static final String PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

  private static void assertRefused(Id fileId, String fragment) {
    try {
      ODFileImageController.getImage(fileId);
      Assert.fail('expected "' + fragment + '"');
    } catch (AuraHandledException e) {
      Assert.isTrue(e.getMessage().contains(fragment), e.getMessage());
    }
  }

  @IsTest
  static void returnsImagesUsersCanReadThroughTheTemplate() {
    User reader = ODTestFactory.basicUser();
    Id cvId;
    Id docId;
    Id textId;
    System.runAs(ODTestFactory.adminUser()) {
      Id tid = ODTemplateController.createTemplate(
        'Letterhead',
        'Account',
        'A4',
        'Portrait'
      );
      cvId = ODTemplateController.saveTemplateImage(tid, 'logo', PNG_BASE64);
      docId = [SELECT ContentDocumentId FROM ContentVersion WHERE Id = :cvId]
      .ContentDocumentId;
      ContentVersion text = new ContentVersion(
        Title = 'notes',
        PathOnClient = 'notes.txt',
        VersionData = Blob.valueOf('hello'),
        FirstPublishLocationId = tid
      );
      insert text;
      textId = text.Id;
    }
    System.runAs(reader) {
      ODFileImageController.FileImage byVersion = ODFileImageController.getImage(
        cvId
      );
      Assert.areEqual('image/png', byVersion.mimeType);
      Assert.areEqual(PNG_BASE64, byVersion.base64);
      Assert.areEqual(
        PNG_BASE64,
        ODFileImageController.getImage(docId).base64,
        'a ContentDocument Id gives its latest version'
      );
      assertRefused(textId, 'not a PNG');
      ODFileImageController.maxBytes = 10;
      assertRefused(cvId, '3 MB');
    }
  }

  @IsTest
  static void refusesMissingAndInaccessibleFiles() {
    User outsider = ODTestFactory.user(new List<String>(), null, null);
    Id cvId;
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion cv = new ContentVersion(
        Title = 'private',
        PathOnClient = 'private.png',
        VersionData = EncodingUtil.base64Decode(PNG_BASE64)
      );
      insert cv;
      cvId = cv.Id;
      assertRefused(null, 'No File Id');
      assertRefused(
        ODTestFactory.fakeId(Document_Template__c.SObjectType),
        'not a File'
      );
      assertRefused(
        ODTestFactory.fakeId(ContentVersion.SObjectType),
        'not found'
      );
    }
    System.runAs(outsider) {
      // A File in the admin's private library is not visible to another user.
      assertRefused(cvId, 'not found');
    }
  }
}
