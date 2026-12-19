/**
 * Native renderer: Salesforce's built-in PDF engine through Blob.toPdf (CSS 2.1 only).
 * Before rendering it moves running headers and footers to the top of the body (the engine
 * needs running elements before the content), draws QR codes and barcodes as tables (ODBarcodes),
 * shows charts as tables (with a warning), and checks Salesforce Files images. Blob.toPdf loads
 * /sfc/servlet.shepherd URLs itself, as the running user, in synchronous and asynchronous Apex;
 * it ignores data URI images (measured, API 68.0), so Files images are left as URLs. A watermark
 * (MergeResult.watermark) is a fixed element after <body>, which Blob.toPdf repeats on every page.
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
  /** QR codes and barcodes are drawn while the transaction has used less than this share of its CPU. */
  @TestVisible
  private static Decimal codeCpuShare = 0.5;
  /** Largest Files image (and total per document) that is inlined. */
  public static final Integer MAX_INLINE_IMAGE_BYTES = 3000000;
  /** File types Blob.toPdf draws, with their MIME types. */
  private static final Map<String, String> IMAGE_TYPES = new Map<String, String>{
    'png' => 'image/png',
    'jpg' => 'image/jpeg',
    'jpeg' => 'image/jpeg',
    'gif' => 'image/gif',
    'bmp' => 'image/bmp'
  };
  /** Page width and height in mm, portrait. Unknown sizes use A4. */
  private static final Map<String, List<Decimal>> PAGE_MM = new Map<String, List<Decimal>>{
    'a4' => new List<Decimal>{ 210, 297 },
    'a3' => new List<Decimal>{ 297, 420 },
    'letter' => new List<Decimal>{ 215.9, 279.4 },
    'legal' => new List<Decimal>{ 215.9, 355.6 }
  };
  private static final Pattern BODY_OPEN = Pattern.compile(
    '(?i)<body\\b[^>]*>'
  );

  public Blob render(ODMergeService.MergeResult merged) {
    if (merged.warnings == null) {
      merged.warnings = new List<String>();
    }
    String html = prepareHtml(merged.html, merged.warnings);
    if (String.isNotBlank(merged.watermark)) {
      html = addAfterBody(
        html,
        watermarkHtml(
          merged.watermark,
          merged.pageSize,
          merged.orientation,
          merged.marginMm
        )
      );
    }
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
   * As prepareHtml(html, warnings); with `inlineImages` false, Salesforce Files images are not
   * checked, so it runs no query (the caller handles them, for example once per combined PDF).
   */
  public static String prepareHtml(
    String html,
    List<String> warnings,
    Boolean inlineImages
  ) {
    String out = html == null ? '' : html;
    if (out.contains('od-qr')) {
      out = drawCodes(out, QR_IMG, 'data-od-qr', true, warnings);
    }
    if (out.contains('od-barcode')) {
      out = drawCodes(out, BARCODE_IMG, 'data-od-barcode', false, warnings);
    }
    if (ODChart.hasCharts(out)) {
      out = ODChart.asTables(out);
      warnings.add(
        'Charts are drawn by the in-browser and hosted renderers only, so this PDF shows them as tables.'
      );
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
      checkFileImages(out, warnings);
    }
    return out;
  }

  /**
   * Replaces each QR code (`qr` true) or barcode placeholder the merge engine wrote
   * (`<img class="od-qr" data-od-qr="…">`, `<img class="od-barcode" data-od-barcode="…">`) with
   * the code drawn as a table (ODBarcodes). A value that can't be encoded, and every code once
   * the transaction has used codeCpuShare of its CPU limit, is left out with one warning.
   */
  private static String drawCodes(
    String html,
    Pattern img,
    String attr,
    Boolean qr,
    List<String> warnings
  ) {
    Matcher m = img.matcher(html);
    List<String> parts = new List<String>();
    Map<String, String> drawn = new Map<String, String>();
    Integer last = 0;
    Integer unencodable = 0;
    Integer noTime = 0;
    Integer cpuBudget = (Integer) (Limits.getLimitCpuTime() * codeCpuShare);
    while (m.find()) {
      parts.add(html.substring(last, m.start()));
      last = m.end();
      String value = attributeValue(m.group(0), attr);
      String code = drawn.get(value);
      if (code == null && String.isNotEmpty(value)) {
        if (Limits.getCpuTime() > cpuBudget) {
          noTime++;
          continue;
        }
        code = qr ? ODBarcodes.qrHtml(value) : ODBarcodes.code128Html(value);
        if (code != null) {
          drawn.put(value, code);
        }
      }
      if (code == null) {
        unencodable++;
      } else {
        parts.add(code);
      }
    }
    if (parts.isEmpty()) {
      return html;
    }
    parts.add(html.substring(last));
    String what = qr ? 'QR code' : 'barcode';
    if (unencodable > 0) {
      warnings.add(
        qr
          ? 'A QR code in a PDF from the native renderer holds at most ' +
            ODBarcodes.QR_MAX_BYTES +
            ' bytes, so a longer value was left out.'
          : 'A barcode in a PDF from the native renderer holds only letters, digits, spaces and ' +
            'printable punctuation (ASCII), so a value with other characters was left out.'
      );
    }
    if (noTime > 0) {
      warnings.add(
        'The PDF ran short of CPU time, so ' +
          noTime +
          ' ' +
          what +
          (noTime == 1 ? ' was' : 's were') +
          ' left out.'
      );
    }
    return String.join(parts, '');
  }

  /** The unescaped value of attribute `name` in an element written by the merge engine. */
  @TestVisible
  private static String attributeValue(String element, String name) {
    Integer at = element.indexOf(name + '="');
    if (at < 0) {
      return null;
    }
    Integer start = at + name.length() + 2;
    Integer stop = element.indexOf('"', start);
    if (stop < 0) {
      return null;
    }
    return element.substring(start, stop)
      .replace('&quot;', '"')
      .replace('&#39;', '\'')
      .replace('&lt;', '<')
      .replace('&gt;', '>')
      .replace('&amp;', '&');
  }

  /**
   * A watermark for Blob.toPdf: a fixed element the size of the page area (repeated on every page,
   * behind the content) holding the letters of `text`, upright, stepped along a 45 degree diagonal
   * through its centre. The native engine can't rotate text. Empty for blank text.
   */
  public static String watermarkHtml(
    String text,
    String pageSize,
    String orientation,
    Decimal marginMm
  ) {
    if (String.isBlank(text)) {
      return '';
    }
    String word = text.trim();
    List<Decimal> size = PAGE_MM.get(
      pageSize == null ? '' : pageSize.toLowerCase()
    );
    if (size == null) {
      size = PAGE_MM.get('a4');
    }
    Boolean landscape = 'Landscape'.equalsIgnoreCase(orientation);
    Decimal margin = marginMm == null ? 20 : Math.max(0, marginMm);
    Decimal width = Math.max(20, (landscape ? size[1] : size[0]) - 2 * margin);
    Decimal height = Math.max(20, (landscape ? size[0] : size[1]) - 2 * margin);
    Integer n = word.length();
    Decimal span = Math.min(width, height) * 0.8;
    Decimal font = Math.min(40, span / n * 1.3);
    List<String> letters = new List<String>();
    for (Integer i = 0; i < n; i++) {
      String ch = word.substring(i, i + 1);
      if (String.isBlank(ch)) {
        continue;
      }
      // Centre of letter i along the diagonal, from bottom left to top right.
      Decimal offset = span * ((i + 0.5) / n - 0.5);
      letters.add(
        '<div style="position: absolute; left: ' +
          mm(width / 2 + offset - font * 0.35) +
          '; top: ' +
          mm(height / 2 - offset - font * 0.5) +
          ';">' +
          ch.escapeHtml4() +
          '</div>'
      );
    }
    return '<div class="od-watermark" style="position: fixed; left: 0; top: 0; width: ' +
      mm(width) +
      '; height: ' +
      mm(height) +
      '; z-index: -1; color: #d9d9d9; font-family: Helvetica, Arial, sans-serif; font-weight: bold; font-size: ' +
      mm(font) +
      '; line-height: 1;">' +
      String.join(letters, '') +
      '</div>';
  }

  private static String mm(Decimal value) {
    return value.setScale(1).stripTrailingZeros().toPlainString() + 'mm';
  }

  /** Inserts `element` just after the opening <body> tag, or at the start when there is none. */
  private static String addAfterBody(String html, String element) {
    Matcher m = BODY_OPEN.matcher(html);
    if (!m.find()) {
      return element + html;
    }
    return html.substring(0, m.end()) + element + html.substring(m.end());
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

  /**
   * Warns about Files images the PDF will not show: Files the user can't read, and types
   * Blob.toPdf can't draw. The URLs stay as they are.
   */
  private static void checkFileImages(String html, List<String> warnings) {
    Matcher m = FILE_URL.matcher(html);
    Set<Id> versionIds = new Set<Id>();
    Set<Id> documentIds = new Set<Id>();
    while (m.find() && versionIds.size() + documentIds.size() < 50) {
      Id fileId = (Id) m.group(2);
      if (m.group(1) == 'version') {
        versionIds.add(fileId);
      } else {
        documentIds.add(fileId);
      }
    }
    if (versionIds.isEmpty() && documentIds.isEmpty()) {
      return;
    }
    // Two queries: an OR across Id and ContentDocumentId returns only Files the user owns,
    // hiding Files they can read through a record (such as images stored on a template).
    List<ContentVersion> files = new List<ContentVersion>();
    if (!versionIds.isEmpty()) {
      files.addAll(
        [
          SELECT Id, ContentDocumentId, FileExtension
          FROM ContentVersion
          WHERE Id IN :versionIds
          WITH USER_MODE
        ]
      );
    }
    if (!documentIds.isEmpty()) {
      files.addAll(
        [
          SELECT Id, ContentDocumentId, FileExtension
          FROM ContentVersion
          WHERE ContentDocumentId IN :documentIds AND IsLatest = TRUE
          WITH USER_MODE
        ]
      );
    }
    Integer missing = versionIds.size() + documentIds.size();
    Integer unsupported = 0;
    for (ContentVersion cv : files) {
      if (
        versionIds.contains(cv.Id) || documentIds.contains(cv.ContentDocumentId)
      ) {
        missing--;
        if (
          !IMAGE_TYPES.containsKey(
            cv.FileExtension == null ? '' : cv.FileExtension.toLowerCase()
          )
        ) {
          unsupported++;
        }
      }
    }
    if (missing > 0 || unsupported > 0) {
      warnings.add(
        'An image from Files could not be included in the PDF (not found, no access, or not a PNG, JPEG, GIF or BMP image).'
      );
    }
  }
}
