/**
 * Hosted renderer: POSTs the merged HTML and page options as JSON to the renderer service
 * through the Named Credential in Document_Settings__mdt, and receives PDF or DOCX bytes.
 *
 * Request:  POST callout:<NamedCredential>/v1/render
 *           { "html", "pageSize", "orientation", "marginMm", "fileName", "format", "watermark"? }
 *           format is "pdf" or "docx" (from MergeResult.outputFormat); watermark is sent when set
 * Response: 200 with the document bytes (optional headers X-Page-Count, and X-Watermark: applied
 *           when it drew the watermark), or an error status with a JSON body { "error": "..." }.
 *
 * Charts (docs/contracts.md, Charts) are sent as SVG when GET /v1/health lists "charts" in
 * `features` (service 1.2.0 and later), read once per transaction and Named Credential, and only
 * for a document with a chart. Otherwise they are sent as their tables, with a warning.
 *
 * Salesforce Files images are inlined as data URIs first (ODFileImages): the service has no
 * Salesforce session. 429, 503 and 504 raise RetryableException, as does a callout Salesforce
 * refuses because the transaction has uncommitted work; ODGenerationService queues those.
 *
 * convertDocx turns a filled Word file into a PDF through POST /v1/convert, with the same rules.
 * It sends the file as the body when health lists "convert-binary", otherwise as Base64 JSON
 * { "docxBase64", "fileName" } (services before that feature).
 */
public with sharing class ODHostedRenderer implements ODRenderer {
  public static final String RENDER_PATH = '/v1/render';
  public static final String CONVERT_PATH = '/v1/convert';
  /** The health `features` entry of a service that takes a Word file as the /v1/convert body. */
  public static final String CONVERT_BINARY_FEATURE = 'convert-binary';
  public static final String HEALTH_PATH = '/v1/health';
  /** The health `features` entry of a service that draws charts. */
  public static final String CHARTS_FEATURE = 'charts';
  public static final String CHARTS_AS_TABLES_WARNING = 'The hosted renderer service did not report that it draws charts, so they are shown as tables. Update it to version 1.2.0 or later.';
  private static final Integer HEALTH_TIMEOUT_MS = 10000;
  /** The service's default OD_MAX_BODY_BYTES (10 MiB). */
  public static final Integer SERVICE_MAX_BODY_BYTES = 10485760;
  private static final Integer TIMEOUT_MS = 120000;
  /** Apex callout request size limits. */
  private static final Integer SYNC_CALLOUT_BYTES = 6000000;
  private static final Integer ASYNC_CALLOUT_BYTES = 12000000;
  /** Room left in the body for page options and JSON escaping. */
  private static final Integer BODY_OVERHEAD_BYTES = 65536;
  private static final Set<Integer> RETRYABLE_STATUSES = new Set<Integer>{
    429,
    503,
    504
  };
  private static final String DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  public static final String WATERMARK_MISSING_WARNING = 'The hosted renderer did not draw the watermark. Update the hosted service.';

  /** Health `features` by Named Credential, read once per transaction. */
  private static Map<String, Set<String>> featuresByCredential = new Map<String, Set<String>>();

  /** Total Files image bytes to inline, for tests. Null: derived from the body size limits. */
  @TestVisible
  private static Integer maxImageBytesOverride;

  /** Page count reported by the last successful render, or null. */
  public Integer lastPageCount;

  /**
   * The service is busy (429, 503 or 504, with statusCode and retryAfterSeconds), or Salesforce
   * refused the callout because of this transaction: uncommitted work (pendingWork) or the
   * transaction's total callout time is used up (calloutTimeUsed).
   */
  public class RetryableException extends ODException {
    public Integer statusCode;
    /** Seconds from the Retry-After header, or null. */
    public Integer retryAfterSeconds;
    public Boolean pendingWork = false;
    public Boolean calloutTimeUsed = false;
  }

  public Blob render(ODMergeService.MergeResult merged) {
    String credential = credential();
    if (merged.warnings == null) {
      merged.warnings = new List<String>();
    }
    String html = merged.html;
    // Older services lay out the SVG's text as stray words, so they get the tables.
    if (
      ODChart.hasCharts(html) && !features(credential).contains(CHARTS_FEATURE)
    ) {
      html = ODChart.asTables(html);
      merged.warnings.add(CHARTS_AS_TABLES_WARNING);
    }
    html = ODFileImages.inline(
      html,
      merged.warnings,
      maxImageBytes(merged.html)
    );
    HttpRequest req = new HttpRequest();
    req.setEndpoint('callout:' + credential + RENDER_PATH);
    req.setMethod('POST');
    req.setTimeout(TIMEOUT_MS);
    req.setHeader('Content-Type', 'application/json');
    Boolean docx = ODMergeService.FORMAT_DOCX.equalsIgnoreCase(
      merged.outputFormat
    );
    req.setHeader('Accept', docx ? DOCX_TYPE : 'application/pdf');
    Map<String, Object> body = new Map<String, Object>{
      'html' => html,
      'pageSize' => merged.pageSize,
      'orientation' => merged.orientation,
      'marginMm' => merged.marginMm,
      'fileName' => merged.fileName,
      'format' => docx ? 'docx' : 'pdf'
    };
    Boolean watermark = String.isNotBlank(merged.watermark);
    if (watermark) {
      body.put('watermark', merged.watermark);
    }
    req.setBody(JSON.serialize(body));
    body = null;
    html = null;
    HttpResponse res = send(req);
    if (watermark && header(res, 'X-Watermark') != 'applied') {
      merged.warnings.add(WATERMARK_MISSING_WARNING);
    }
    return res.getBodyAsBlob();
  }

  /**
   * Converts a filled Word file to a PDF with POST /v1/convert. Throws RetryableException as
   * render does, and ODException when the file is too large to send from this transaction (see
   * convertBodyBytes) or the service fails.
   */
  public Blob convertDocx(Blob docx, String fileName) {
    if (docx == null || docx.size() == 0) {
      throw new ODException('There is no Word file to convert.');
    }
    String credential = credential();
    Boolean binary = features(credential).contains(CONVERT_BINARY_FEATURE);
    Integer bodyBytes = convertBodyBytes(docx.size(), binary);
    Integer limitBytes = calloutLimitBytes();
    if (bodyBytes > limitBytes) {
      throw new ODException(
        'The Word file is too large to convert to PDF here: the request would be ' +
          megabytes(bodyBytes) +
          ' MB, over the ' +
          megabytes(limitBytes) +
          ' MB a callout can send' +
          (binary
            ? '.'
            : '. Update the hosted renderer service, which then takes the file as it is.') +
          ' Ask for DOCX to get the Word file.'
      );
    }
    // Base64 JSON holds the file three times at once: the Blob, its Base64 and the body.
    if (
      !binary &&
      Limits.getHeapSize() + docx.size() + 2 * bodyBytes >
      Limits.getLimitHeapSize()
    ) {
      throw new ODException(
        'The Word file is too large to convert to PDF in this transaction. Update the hosted renderer service, which then takes the file as it is, or ask for DOCX to get the Word file.'
      );
    }
    HttpRequest req = new HttpRequest();
    req.setEndpoint('callout:' + credential + CONVERT_PATH);
    req.setMethod('POST');
    req.setTimeout(TIMEOUT_MS);
    req.setHeader('Accept', 'application/pdf');
    if (binary) {
      req.setHeader('Content-Type', DOCX_TYPE);
      req.setBodyAsBlob(docx);
    } else {
      req.setHeader('Content-Type', 'application/json');
      req.setBody(
        '{"docxBase64":"' +
          EncodingUtil.base64Encode(docx) +
          '","fileName":' +
          JSON.serialize(fileName == null ? '' : fileName) +
          '}'
      );
    }
    return send(req).getBodyAsBlob();
  }

  /**
   * Size of the /v1/convert request for a Word file of `docxBytes`: the file itself, or Base64
   * (4 bytes for every 3) plus BODY_OVERHEAD_BYTES for the JSON around it.
   */
  public static Integer convertBodyBytes(Integer docxBytes, Boolean binary) {
    if (binary) {
      return docxBytes;
    }
    return ((docxBytes + 2) / 3) * 4 + BODY_OVERHEAD_BYTES;
  }

  /** The most a request may hold: the Apex callout limit, and the service's default body limit. */
  public static Integer calloutLimitBytes() {
    return Math.min(
      SERVICE_MAX_BODY_BYTES,
      isAsync() ? ASYNC_CALLOUT_BYTES : SYNC_CALLOUT_BYTES
    );
  }

  private static Boolean isAsync() {
    return System.isBatch() ||
      System.isQueueable() ||
      System.isFuture() ||
      System.isScheduled();
  }

  private static String megabytes(Integer bytes) {
    return String.valueOf(Decimal.valueOf(bytes).divide(1000000, 1));
  }

  private static String credential() {
    Document_Settings__mdt s = ODSettings.get();
    if (String.isBlank(s.Named_Credential__c)) {
      throw new ODException(
        'The hosted renderer has no Named Credential. Set one in Document Settings.'
      );
    }
    return s.Named_Credential__c.trim();
  }

  /**
   * Sends a render or convert request and returns the 200 response, with lastPageCount set from
   * X-Page-Count. Busy answers and callouts Salesforce refuses raise RetryableException.
   */
  private HttpResponse send(HttpRequest req) {
    HttpResponse res;
    try {
      res = new Http().send(req);
    } catch (CalloutException e) {
      if (isPendingWork(e.getMessage())) {
        RetryableException re = new RetryableException(
          'The hosted renderer can\'t be called after a record change in the same transaction: ' +
          e.getMessage()
        );
        re.pendingWork = true;
        throw re;
      }
      if (isCalloutTimeUsed(e.getMessage())) {
        RetryableException re = new RetryableException(
          'The hosted renderer can\'t be called again in this transaction: ' +
          e.getMessage()
        );
        re.calloutTimeUsed = true;
        throw re;
      }
      throw new ODException(
        'The hosted renderer could not be reached: ' + e.getMessage()
      );
    }
    Integer status = res.getStatusCode();
    if (status != 200) {
      String message =
        'The hosted renderer returned ' +
        status +
        ': ' +
        errorText(res);
      if (RETRYABLE_STATUSES.contains(status)) {
        RetryableException re = new RetryableException(message);
        re.statusCode = status;
        re.retryAfterSeconds = retryAfterSeconds(header(res, 'Retry-After'));
        throw re;
      }
      throw new ODException(message);
    }
    String pages = header(res, 'X-Page-Count');
    lastPageCount = String.isNotBlank(pages) && pages.isNumeric()
      ? Integer.valueOf(pages)
      : null;
    return res;
  }

  public String name() {
    return 'Hosted';
  }

  /**
   * The `features` the service reports from GET /v1/health. Empty when health can't be read
   * (a failed callout, an error status or another body): the render callout that follows reports
   * a real connection problem.
   */
  private static Set<String> features(String credential) {
    Set<String> found = featuresByCredential.get(credential);
    if (found != null) {
      return found;
    }
    found = new Set<String>();
    try {
      HttpRequest req = new HttpRequest();
      req.setEndpoint('callout:' + credential + HEALTH_PATH);
      req.setMethod('GET');
      req.setTimeout(HEALTH_TIMEOUT_MS);
      HttpResponse res = new Http().send(req);
      if (res.getStatusCode() == 200) {
        Object reported = ((Map<String, Object>) JSON.deserializeUntyped(
            res.getBody()
          ))
          .get('features');
        if (reported instanceof List<Object>) {
          for (Object feature : (List<Object>) reported) {
            found.add(String.valueOf(feature));
          }
        }
      }
    } catch (Exception e) {
      // CalloutException, or a body that is not a JSON object.
      found.clear();
    }
    featuresByCredential.put(credential, found);
    return found;
  }

  /**
   * Total Files image bytes that fit in the request: base64 grows bytes by 4/3, and the JSON
   * must stay under the service's default body limit and the Apex callout size limit.
   */
  private static Integer maxImageBytes(String html) {
    if (maxImageBytesOverride != null) {
      return maxImageBytesOverride;
    }
    Integer bodyLimit = calloutLimitBytes();
    Integer room =
      bodyLimit -
      (html == null ? 0 : html.length()) -
      BODY_OVERHEAD_BYTES;
    return Math.max(0, room / 4 * 3);
  }

  /** Salesforce refuses callouts after uncommitted DML and in triggers. */
  @TestVisible
  private static Boolean isPendingWork(String message) {
    return message != null &&
      (message.containsIgnoreCase('uncommitted work') ||
      message.containsIgnoreCase('callout from triggers'));
  }

  /** Salesforce allows 120 seconds of callouts in one transaction, in total. */
  @TestVisible
  private static Boolean isCalloutTimeUsed(String message) {
    return message != null &&
      message.containsIgnoreCase('maximum time allotted for callout');
  }

  /** Retry-After in seconds (the service sends whole seconds), or null. */
  @TestVisible
  private static Integer retryAfterSeconds(String value) {
    if (String.isBlank(value) || !value.trim().isNumeric()) {
      return null;
    }
    String digits = value.trim();
    return digits.length() > 6 ? 999999 : Integer.valueOf(digits);
  }

  /** Header value by name, ignoring case (proxies may lower-case header names). */
  @TestVisible
  private static String header(HttpResponse res, String name) {
    String v = res.getHeader(name);
    if (v != null) {
      return v;
    }
    List<String> keys = res.getHeaderKeys();
    if (keys == null) {
      return null;
    }
    for (String k : keys) {
      if (k != null && k.equalsIgnoreCase(name)) {
        return res.getHeader(k);
      }
    }
    return null;
  }

  private static String errorText(HttpResponse res) {
    String body = res.getBody();
    if (String.isBlank(body)) {
      return res.getStatus();
    }
    try {
      Map<String, Object> m = (Map<String, Object>) JSON.deserializeUntyped(
        body
      );
      if (m.get('error') != null) {
        return String.valueOf(m.get('error')).left(500);
      }
    } catch (Exception e) {
      return body.left(500);
    }
    return body.left(500);
  }
}
