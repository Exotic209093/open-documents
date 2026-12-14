/**
 * Native renderer: Salesforce's built-in PDF engine through Blob.toPdf (CSS 2.1 only).
 * Before rendering it moves running headers and footers to the top of the body (the engine
 * needs running elements before the content), drops QR codes and barcodes (with a warning) and inlines
 * Salesforce Files images as data URIs.
 */
public with sharing class ODNativeRenderer implements ODRenderer {
  private static final Pattern QR_IMG = Pattern.compile(
    '(?i)<img\\b[^>]*\\bclass\\s*=\\s*"od-qr"[^>]*>'
  );
  private static final Pattern BARCODE_IMG = Pattern.compile(
    '(?i)<img\\b[^>]*\\bclass\\s*=\\s*"od-barcode"[^>]*>'
  );
  private static final Pattern MODERN_CSS = Pattern.compile(
    '(?i)display\\s*:\\s*(flex|inline-flex|grid|inline-grid)'
  );
  private static final Pattern FILE_URL = Pattern.compile(
    '/sfc/servlet\\.shepherd/(version|document)/download/((?:068|069)[A-Za-z0-9]{12,15})'
  );
  /** Largest Files image (and total per document) that is inlined. */
  public static final Integer MAX_INLINE_IMAGE_BYTES = 3000000;
  private static final Map<String, String> IMAGE_TYPES = new Map<String, String>{
    'png' => 'image/png',
    'jpg' => 'image/jpeg',
    'jpeg' => 'image/jpeg',
    'gif' => 'image/gif',
    'bmp' => 'image/bmp'
  };

  public Blob render(ODMergeService.MergeResult merged) {
    if (merged.warnings == null) {
      merged.warnings = new List<String>();
    }
    String html = prepareHtml(merged.html, merged.warnings);
    try {
      return Blob.toPdf(html);
    } catch (Exception e) {
      throw new ODException(
        'The native renderer could not create the PDF: ' + e.getMessage()
      );
    }
  }

  public String name() {
    return 'Native';
  }

  /** Adjusts merged HTML for the native engine. Adds warnings to `warnings`. */
  public static String prepareHtml(String html, List<String> warnings) {
    return prepareHtml(html, warnings, true);
  }

  /**
   * As prepareHtml(html, warnings); with `inlineImages` false, Salesforce Files images are left
   * as links, so it runs no query (the caller inlines them, for example once per combined PDF).
   */
  public static String prepareHtml(
    String html,
    List<String> warnings,
    Boolean inlineImages
  ) {
    String out = html == null ? '' : html;
    if (out.contains('od-qr')) {
      Matcher m = QR_IMG.matcher(out);
      if (m.find()) {
        out = QR_IMG.matcher(out).replaceAll('');
        warnings.add(
          'QR codes are drawn only by the in-browser renderer, so they were left out of this PDF.'
        );
      }
    }
    if (out.contains('od-barcode')) {
      Matcher m = BARCODE_IMG.matcher(out);
      if (m.find()) {
        out = m.replaceAll('');
        warnings.add(
          'Barcodes are drawn by the in-browser and hosted renderers only, so they were left out of this PDF.'
        );
      }
    }
    Document_Settings__mdt s = ODSettings.get();
    if (
      s.Warn_On_Native_Fallback__c != false && MODERN_CSS.matcher(out).find()
    ) {
      warnings.add(
        'This template uses flexbox or grid layout, which the native renderer can\'t draw. The PDF may look different from the preview.'
      );
    }
    out = moveToBodyStart(out, 'od-footer');
    out = moveToBodyStart(out, 'od-header');
    if (inlineImages != false && out.contains('/sfc/servlet.shepherd/')) {
      out = inlineFileImages(out, warnings);
    }
    return out;
  }

  /** The Salesforce Files image links in `html` (…/version/download/068… or …/document/download/069…), in order. */
  public static List<String> fileLinks(String html) {
    List<String> links = new List<String>();
    if (html == null || !html.contains('/sfc/servlet.shepherd/')) {
      return links;
    }
    Matcher m = FILE_URL.matcher(html);
    while (m.find()) {
      links.add(m.group(0));
    }
    return links;
  }

  /** Replaces each Files link in `html` that has a data URI in `uris` (keyed by link), in one pass. */
  public static String replaceFileLinks(String html, Map<String, String> uris) {
    if (
      html == null ||
      uris.isEmpty() ||
      !html.contains('/sfc/servlet.shepherd/')
    ) {
      return html;
    }
    List<String> parts = new List<String>();
    Matcher m = FILE_URL.matcher(html);
    Integer pos = 0;
    while (m.find()) {
      String uri = uris.get(m.group(0));
      if (uri != null) {
        parts.add(html.substring(pos, m.start()));
        parts.add(uri);
        pos = m.end();
      }
    }
    if (parts.isEmpty()) {
      return html;
    }
    parts.add(html.substring(pos));
    return String.join(parts, '');
  }

  /** The MIME type the native engine can draw for a file extension, or null. */
  public static String imageMimeType(String fileExtension) {
    return IMAGE_TYPES.get(
      fileExtension == null ? '' : fileExtension.toLowerCase()
    );
  }

  /** Moves the first <div class="... className ..."> element to just after <body>. */
  @TestVisible
  private static String moveToBodyStart(String html, String className) {
    Integer idx = html.indexOf(className);
    if (idx < 0) {
      return html;
    }
    Pattern open = Pattern.compile(
      '(?i)<div\\b[^>]*\\bclass\\s*=\\s*["\'][^"\']*\\b' +
        className +
        '\\b[^"\']*["\'][^>]*>'
    );
    Matcher m = open.matcher(html);
    if (!m.find()) {
      return html;
    }
    Integer start = m.start();
    Integer pos = m.end();
    Integer depth = 1;
    String lower = html.toLowerCase();
    while (depth > 0) {
      Integer nextOpen = lower.indexOf('<div', pos);
      Integer nextClose = lower.indexOf('</div', pos);
      if (nextClose < 0) {
        return html;
      }
      if (nextOpen >= 0 && nextOpen < nextClose) {
        depth++;
        pos = nextOpen + 4;
      } else {
        depth--;
        pos = lower.indexOf('>', nextClose) + 1;
        if (pos <= 0) {
          return html;
        }
      }
    }
    String element = html.substring(start, pos);
    String rest = html.substring(0, start) + html.substring(pos);
    Integer bodyIdx = rest.toLowerCase().indexOf('<body');
    if (bodyIdx < 0) {
      return element + rest;
    }
    Integer bodyEnd = rest.indexOf('>', bodyIdx) + 1;
    return rest.substring(0, bodyEnd) + element + rest.substring(bodyEnd);
  }

  private static String inlineFileImages(String html, List<String> warnings) {
    Matcher m = FILE_URL.matcher(html);
    Set<Id> versionIds = new Set<Id>();
    Set<Id> documentIds = new Set<Id>();
    while (m.find()) {
      Id fileId = (Id) m.group(2);
      if (m.group(1) == 'version') {
        versionIds.add(fileId);
      } else {
        documentIds.add(fileId);
      }
    }
    if (versionIds.isEmpty() && documentIds.isEmpty()) {
      return html;
    }
    List<ContentVersion> files = [
      SELECT Id, ContentDocumentId, FileExtension, ContentSize, VersionData
      FROM ContentVersion
      WHERE
        (Id IN :versionIds
        OR (ContentDocumentId IN :documentIds
        AND IsLatest = TRUE))
        AND ContentSize <= :MAX_INLINE_IMAGE_BYTES
      WITH USER_MODE
      LIMIT 20
    ];
    String out = html;
    Integer total = 0;
    for (ContentVersion cv : files) {
      String mime = IMAGE_TYPES.get(
        cv.FileExtension == null ? '' : cv.FileExtension.toLowerCase()
      );
      if (mime == null || total + cv.ContentSize > MAX_INLINE_IMAGE_BYTES) {
        warnings.add(
          'An image from Files could not be included in the PDF (unsupported type or too large).'
        );
        continue;
      }
      total += cv.ContentSize;
      String dataUri =
        'data:' +
        mime +
        ';base64,' +
        EncodingUtil.base64Encode(cv.VersionData);
      out = out.replace(
        '/sfc/servlet.shepherd/version/download/' + String.valueOf(cv.Id),
        dataUri
      );
      out = out.replace(
        '/sfc/servlet.shepherd/version/download/' +
        String.valueOf(cv.Id).left(15),
        dataUri
      );
      out = out.replace(
        '/sfc/servlet.shepherd/document/download/' +
        String.valueOf(cv.ContentDocumentId),
        dataUri
      );
      out = out.replace(
        '/sfc/servlet.shepherd/document/download/' +
        String.valueOf(cv.ContentDocumentId).left(15),
        dataUri
      );
    }
    return out;
  }
}
