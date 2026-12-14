@IsTest
public class ODFileImagesTest {
  public static final String PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  public static final String VERSION_PATH = '/sfc/servlet.shepherd/version/download/';
  public static final String DOCUMENT_PATH = '/sfc/servlet.shepherd/document/download/';

  /** Inserts a 1x1 PNG as the running user and returns it with its ContentDocumentId. */
  public static ContentVersion png(String title) {
    ContentVersion cv = new ContentVersion(
      Title = title,
      PathOnClient = title + '.png',
      VersionData = EncodingUtil.base64Decode(PNG_BASE64)
    );
    insert cv;
    return [
      SELECT Id, ContentDocumentId
      FROM ContentVersion
      WHERE Id = :cv.Id
    ];
  }

  /** Inserts a text file as the running user. */
  public static ContentVersion textFile(String title) {
    ContentVersion cv = new ContentVersion(
      Title = title,
      PathOnClient = title + '.txt',
      VersionData = Blob.valueOf('not an image')
    );
    insert cv;
    return cv;
  }

  /** A PNG owned by another user and shared with no one, so adminUser() can't see it. */
  public static Id hiddenPng() {
    ContentVersion cv;
    System.runAs(ODTestFactory.basicUser()) {
      cv = png('private');
    }
    return cv.Id;
  }

  public static String img(String path, Id fileId) {
    return '<img src="' + path + fileId + '" alt="">';
  }

  @IsTest
  static void inlinesVersionAndDocumentReferencesAndShortIds() {
    Id hidden = hiddenPng();
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion logo = png('logo');
      ContentVersion notes = textFile('notes');
      String html =
        '<body>' +
        img(VERSION_PATH, logo.Id) +
        img(DOCUMENT_PATH, logo.ContentDocumentId) +
        '<img src="' +
        VERSION_PATH +
        String.valueOf(logo.Id).left(15) +
        '">' +
        img(VERSION_PATH, notes.Id) +
        img(VERSION_PATH, hidden) +
        '</body>';
      List<String> warnings = new List<String>();
      Test.startTest();
      String out = ODFileImages.inline(html, warnings, 1000000);
      Test.stopTest();
      Assert.areEqual(3, out.countMatches('data:image/png;base64,'), out);
      Assert.areEqual(
        2,
        out.countMatches('/sfc/servlet.shepherd/'),
        'the text file and the hidden file stay as links: ' + out
      );
      Assert.areEqual(2, warnings.size(), String.valueOf(warnings));
      String all = String.join(warnings, ' ');
      Assert.isTrue(
        all.contains('"notes.txt" is not a PNG, JPEG, GIF or BMP image'),
        all
      );
      Assert.isTrue(
        all.contains(
          'An image from Files (' +
            hidden +
            ') was not found, or you don\'t have access to it'
        ),
        all
      );
    }
  }

  @IsTest
  static void olderVersionDoesNotReplaceTheDocumentLink() {
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion first = png('logo');
      // The document's latest version is not an image, so the document link is left out.
      insert new ContentVersion(
        ContentDocumentId = first.ContentDocumentId,
        Title = 'logo',
        PathOnClient = 'logo.txt',
        VersionData = Blob.valueOf('not an image')
      );
      String html =
        img(VERSION_PATH, first.Id) +
        img(DOCUMENT_PATH, first.ContentDocumentId);
      List<String> warnings = new List<String>();
      String out = ODFileImages.inline(html, warnings, 1000000);
      Assert.areEqual(1, out.countMatches('data:image/png;base64,'), out);
      Assert.isTrue(
        out.contains(DOCUMENT_PATH + first.ContentDocumentId),
        'the document link keeps its latest version: ' + out
      );
      Assert.areEqual(1, warnings.size(), String.valueOf(warnings));
      Assert.isTrue(
        warnings[0].contains('"logo.txt" is not a PNG'),
        warnings[0]
      );
    }
  }

  @IsTest
  static void warnsAboutImagesOverTheByteBudget() {
    System.runAs(ODTestFactory.adminUser()) {
      ContentVersion logo = png('big logo');
      List<String> warnings = new List<String>();
      String out = ODFileImages.inline(
        img(VERSION_PATH, logo.Id),
        warnings,
        10
      );
      Assert.isFalse(out.contains('data:'), out);
      Assert.areEqual(1, warnings.size(), String.valueOf(warnings));
      Assert.isTrue(
        warnings[0]
          .startsWith('The image "big logo.png" (0.1 MB) is too large'),
        warnings[0]
      );
    }
  }

  @IsTest
  static void warnsAboutImagesOverTheCountLimit() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ContentVersion> files = new List<ContentVersion>();
      for (Integer i = 0; i <= ODFileImages.MAX_FILES; i++) {
        files.add(
          new ContentVersion(
            Title = 'img' + i,
            PathOnClient = 'img' + i + '.png',
            VersionData = EncodingUtil.base64Decode(PNG_BASE64)
          )
        );
      }
      insert files;
      String html = '';
      for (ContentVersion cv : files) {
        html += img(VERSION_PATH, cv.Id);
      }
      List<String> warnings = new List<String>();
      String out = ODFileImages.inline(html, warnings, 1000000);
      Assert.areEqual(
        ODFileImages.MAX_FILES,
        out.countMatches('data:image/png;base64,')
      );
      Assert.areEqual(1, warnings.size(), String.valueOf(warnings));
      Assert.isTrue(
        warnings[0].contains('Only 20 images from Files') &&
        warnings[0].contains('"img20.png"'),
        warnings[0]
      );
    }
  }

  @IsTest
  static void leavesHtmlWithoutFilesAlone() {
    List<String> warnings = new List<String>();
    Assert.isNull(ODFileImages.inline(null, warnings, 100));
    Assert.areEqual('<p>x</p>', ODFileImages.inline('<p>x</p>', warnings, 100));
    String odd = '<img src="' + VERSION_PATH + '068ABCDEFGHIJKLM">';
    Assert.areEqual(
      odd,
      ODFileImages.inline(odd, warnings, 100),
      'a 16-character Id is not a Files reference'
    );
    Assert.isTrue(warnings.isEmpty(), String.valueOf(warnings));
    Assert.areEqual(0, ODFileImages.queriesFor('<p>x</p>'));
    Assert.areEqual(3, ODFileImages.queriesFor(odd));
  }

  @IsTest
  static void inlinesFilesReadableThroughARecord() {
    // Another user's image on a record the running user can read: not owned, but visible.
    Account a;
    ContentVersion shared;
    System.runAs(ODTestFactory.basicUser()) {
      a = new Account(Name = 'Shared logo');
      insert a;
      shared = new ContentVersion(
        Title = 'shared',
        PathOnClient = 'shared.png',
        VersionData = EncodingUtil.base64Decode(PNG_BASE64),
        FirstPublishLocationId = a.Id
      );
      insert shared;
      shared = [
        SELECT Id, ContentDocumentId
        FROM ContentVersion
        WHERE Id = :shared.Id
      ];
    }
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM ContentVersion WHERE Id = :shared.Id],
        'the File is visible through the Account'
      );
      List<String> warnings = new List<String>();
      String out = ODFileImages.inline(
        img(VERSION_PATH, shared.Id) +
        img(DOCUMENT_PATH, shared.ContentDocumentId),
        warnings,
        1000000
      );
      Assert.areEqual(2, out.countMatches('data:image/png;base64,'), out);
      Assert.isTrue(warnings.isEmpty(), String.valueOf(warnings));
    }
  }
}
