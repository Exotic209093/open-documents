/**
 * Image bytes from Salesforce Files for the in-browser renderer (odDocify). On the Lightning
 * domain, /sfc/servlet.shepherd download URLs redirect to the org's file domain, which the
 * browser's CORS rules block for fetch(), so odDocify loads those images through this class.
 * Runs in user mode: users get only images they can already read.
 */
public with sharing class ODFileImageController {
  /** Largest image returned, as for the native renderer and saveTemplateImage. */
  @TestVisible
  private static Integer maxBytes = 3 * 1024 * 1024;
  private static final Map<String, String> IMAGE_TYPES = new Map<String, String>{
    'png' => 'image/png',
    'jpg' => 'image/jpeg',
    'jpeg' => 'image/jpeg',
    'gif' => 'image/gif',
    'bmp' => 'image/bmp',
    'webp' => 'image/webp'
  };

  public class FileImage {
    @AuraEnabled
    public String mimeType;
    @AuraEnabled
    public String base64;
  }

  /**
   * The image in a File: `fileId` is a ContentVersion Id (that version) or a ContentDocument Id
   * (its latest version). Throws when the File is missing, not visible to the user, not a PNG,
   * JPEG, GIF, BMP or WebP image, or over 3 MB.
   */
  @AuraEnabled
  public static FileImage getImage(Id fileId) {
    try {
      if (fileId == null) {
        throw new ODException('No File Id was given.');
      }
      Schema.SObjectType t = fileId.getSObjectType();
      List<ContentVersion> versions;
      if (t == ContentVersion.SObjectType) {
        versions = [
          SELECT Id, FileExtension, ContentSize
          FROM ContentVersion
          WHERE Id = :fileId
          WITH USER_MODE
          LIMIT 1
        ];
      } else if (t == ContentDocument.SObjectType) {
        versions = [
          SELECT Id, FileExtension, ContentSize
          FROM ContentVersion
          WHERE ContentDocumentId = :fileId AND IsLatest = TRUE
          WITH USER_MODE
          LIMIT 1
        ];
      } else {
        throw new ODException('The Id is not a File.');
      }
      if (versions.isEmpty()) {
        throw new ODException(
          'File not found, or you don\'t have access to it.'
        );
      }
      ContentVersion cv = versions[0];
      String mime = IMAGE_TYPES.get(
        cv.FileExtension == null ? '' : cv.FileExtension.toLowerCase()
      );
      if (mime == null) {
        throw new ODException(
          'The File is not a PNG, JPEG, GIF, BMP or WebP image.'
        );
      }
      if (cv.ContentSize > maxBytes) {
        throw new ODException('The image is larger than 3 MB.');
      }
      Blob data = [
        SELECT VersionData
        FROM ContentVersion
        WHERE Id = :cv.Id
        WITH USER_MODE
        LIMIT 1
      ]
      .VersionData;
      FileImage out = new FileImage();
      out.mimeType = mime;
      out.base64 = EncodingUtil.base64Encode(data);
      return out;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }
}
