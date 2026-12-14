/**
 * Inlines Salesforce Files images (/sfc/servlet.shepherd/version|document/download/<id>) as data
 * URIs, for a renderer that can't load them with a Salesforce session: the hosted renderer (a
 * service outside the org). The native renderer keeps the URLs, because Blob.toPdf loads them
 * itself and ignores data URIs (ODNativeRenderer).
 *
 * Files are read in user mode. A ContentDocument Id uses its latest version. Every Files image
 * that is left out adds a warning naming the file and the reason.
 */
public with sharing class ODFileImages {
  /** Most Files images inlined into one document. */
  public static final Integer MAX_FILES = 20;
  /** Heap needed per inlined image byte: the file, its base64 text and the HTML copies. */
  private static final Integer HEAP_FACTOR = 5;
  private static final Integer MAX_REFERENCES = 1000;
  private static final String VERSION_PATH = '/sfc/servlet.shepherd/version/download/';
  private static final String DOCUMENT_PATH = '/sfc/servlet.shepherd/document/download/';
  private static final Pattern FILE_URL = Pattern.compile(
    '/sfc/servlet\\.shepherd/(version|document)/download/((?:068|069)[A-Za-z0-9]{12,15})'
  );
  private static final Map<String, String> IMAGE_TYPES = new Map<String, String>{
    'png' => 'image/png',
    'jpg' => 'image/jpeg',
    'jpeg' => 'image/jpeg',
    'gif' => 'image/gif',
    'bmp' => 'image/bmp'
  };

  /** One Files reference in the HTML, in order of first appearance. */
  private class Ref {
    Boolean isVersion;
    Id fileId;
    ContentVersion cv;
  }

  /** SOQL queries `inline` can run for this HTML: 3 when it references Files, otherwise 0. */
  public static Integer queriesFor(String html) {
    return html != null && html.contains('/sfc/servlet.shepherd/') ? 3 : 0;
  }

  /**
   * Returns `html` with Files images replaced by data URIs. Inlines at most MAX_FILES images and
   * `maxBytes` bytes in total (less when the remaining Apex heap can't hold them). Adds a
   * warning to `warnings` for every Files image left out.
   */
  public static String inline(
    String html,
    List<String> warnings,
    Integer maxBytes
  ) {
    if (html == null || !html.contains('/sfc/servlet.shepherd/')) {
      return html;
    }
    List<Ref> refs = references(html);
    if (refs.isEmpty()) {
      return html;
    }
    attachVersions(refs);

    Integer heapRoom =
      (Limits.getLimitHeapSize() - Limits.getHeapSize() - 2 * html.length()) /
      HEAP_FACTOR;
    Integer budget = Math.max(0, Math.min(maxBytes, heapRoom));
    Integer total = 0;
    Integer count = 0;
    Map<Id, String> mimeByVersion = new Map<Id, String>();
    // Versions a ContentDocument reference resolved to: only these replace document links.
    Set<Id> documentVersions = new Set<Id>();
    for (Ref r : refs) {
      if (!r.isVersion && r.cv != null) {
        documentVersions.add(r.cv.Id);
      }
    }
    Set<Id> seen = new Set<Id>();
    for (Ref r : refs) {
      if (r.cv == null) {
        warnings.add(
          'An image from Files (' +
            r.fileId +
            ') was not found, or you don\'t have access to it, so it was left out.'
        );
        continue;
      }
      if (seen.contains(r.cv.Id)) {
        continue;
      }
      seen.add(r.cv.Id);
      String name = fileName(r.cv);
      String mime = IMAGE_TYPES.get(
        r.cv.FileExtension == null ? '' : r.cv.FileExtension.toLowerCase()
      );
      if (mime == null) {
        warnings.add(
          'The file "' +
            name +
            '" is not a PNG, JPEG, GIF or BMP image, so it was left out.'
        );
        continue;
      }
      if (count >= MAX_FILES) {
        warnings.add(
          'Only ' +
            MAX_FILES +
            ' images from Files can be included in one document, so "' +
            name +
            '" was left out.'
        );
        continue;
      }
      if (r.cv.ContentSize == null || total + r.cv.ContentSize > budget) {
        warnings.add(
          'The image "' +
            name +
            '" (' +
            megabytes(r.cv.ContentSize) +
            ') is too large: images from Files can use up to ' +
            megabytes(budget) +
            ' in total in this document, so it was left out.'
        );
        continue;
      }
      total += r.cv.ContentSize;
      count++;
      mimeByVersion.put(r.cv.Id, mime);
    }
    if (mimeByVersion.isEmpty()) {
      return html;
    }

    String out = html;
    Set<Id> versionIds = mimeByVersion.keySet();
    for (ContentVersion cv : [
      SELECT Id, ContentDocumentId, VersionData
      FROM ContentVersion
      WHERE Id IN :versionIds
      WITH USER_MODE
    ]) {
      String dataUri =
        'data:' +
        mimeByVersion.get(cv.Id) +
        ';base64,' +
        EncodingUtil.base64Encode(cv.VersionData);
      cv.VersionData = null;
      out = replaceIds(out, VERSION_PATH, cv.Id, dataUri);
      if (documentVersions.contains(cv.Id)) {
        out = replaceIds(out, DOCUMENT_PATH, cv.ContentDocumentId, dataUri);
      }
    }
    return out;
  }

  /** Distinct Files references in order of first appearance. */
  private static List<Ref> references(String html) {
    List<Ref> refs = new List<Ref>();
    Set<String> keys = new Set<String>();
    Matcher m = FILE_URL.matcher(html);
    while (m.find() && refs.size() < MAX_REFERENCES) {
      String raw = m.group(2);
      if (raw.length() != 15 && raw.length() != 18) {
        continue;
      }
      Id fileId;
      try {
        fileId = (Id) raw;
      } catch (Exception e) {
        continue;
      }
      Boolean isVersion = m.group(1) == 'version';
      String key = (isVersion ? 'v' : 'd') + fileId;
      if (keys.add(key)) {
        Ref r = new Ref();
        r.isVersion = isVersion;
        r.fileId = fileId;
        refs.add(r);
      }
    }
    return refs;
  }

  /** Reads the size and type of every referenced version (no file bytes), in user mode. */
  private static void attachVersions(List<Ref> refs) {
    Set<Id> versionIds = new Set<Id>();
    Set<Id> documentIds = new Set<Id>();
    for (Ref r : refs) {
      if (r.isVersion) {
        versionIds.add(r.fileId);
      } else {
        documentIds.add(r.fileId);
      }
    }
    Map<Id, ContentVersion> byVersion = new Map<Id, ContentVersion>();
    Map<Id, ContentVersion> byDocument = new Map<Id, ContentVersion>();
    // Two queries: an OR across Id and ContentDocumentId returns only Files the user owns,
    // hiding Files they can read through a record (such as images stored on a template).
    if (!versionIds.isEmpty()) {
      for (ContentVersion cv : [
        SELECT
          Id,
          ContentDocumentId,
          Title,
          FileExtension,
          ContentSize,
          IsLatest
        FROM ContentVersion
        WHERE Id IN :versionIds
        WITH USER_MODE
        LIMIT :MAX_REFERENCES
      ]) {
        byVersion.put(cv.Id, cv);
      }
    }
    if (!documentIds.isEmpty()) {
      for (ContentVersion cv : [
        SELECT
          Id,
          ContentDocumentId,
          Title,
          FileExtension,
          ContentSize,
          IsLatest
        FROM ContentVersion
        WHERE ContentDocumentId IN :documentIds AND IsLatest = TRUE
        WITH USER_MODE
        LIMIT :MAX_REFERENCES
      ]) {
        byDocument.put(cv.ContentDocumentId, cv);
      }
    }
    for (Ref r : refs) {
      r.cv = r.isVersion ? byVersion.get(r.fileId) : byDocument.get(r.fileId);
    }
  }

  private static String replaceIds(
    String html,
    String path,
    Id fileId,
    String dataUri
  ) {
    String full = String.valueOf(fileId);
    String out = html.replace(path + full, dataUri);
    return out.replace(path + full.left(15), dataUri);
  }

  private static String fileName(ContentVersion cv) {
    String title = String.isBlank(cv.Title) ? String.valueOf(cv.Id) : cv.Title;
    return String.isBlank(cv.FileExtension) ||
      title.endsWithIgnoreCase('.' + cv.FileExtension)
      ? title
      : title + '.' + cv.FileExtension;
  }

  private static String megabytes(Integer bytes) {
    Decimal mb = Decimal.valueOf(bytes == null ? 0 : bytes) / 1000000;
    return mb.setScale(1, System.RoundingMode.UP).toPlainString() + ' MB';
  }
}
