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
 * Salesforce Files images are inlined as data URIs first (ODFileImages): the service has no
 * Salesforce session. 429, 503 and 504 raise RetryableException, as does a callout Salesforce
 * refuses because the transaction has uncommitted work; ODGenerationService queues those.
 */
public with sharing class ODHostedRenderer implements ODRenderer {
  public static final String RENDER_PATH = '/v1/render';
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
    Document_Settings__mdt s = ODSettings.get();
    if (String.isBlank(s.Named_Credential__c)) {
      throw new ODException(
        'The hosted renderer has no Named Credential. Set one in Document Settings.'
      );
    }
    if (merged.warnings == null) {
      merged.warnings = new List<String>();
    }
    String html = merged.html;
    // The hosted service's engine does not draw SVG (docs/contracts.md, Charts).
    if (ODChart.hasCharts(html)) {
      html = ODChart.asTables(html);
      merged.warnings.add(
        'Charts are drawn by the in-browser renderer only, so the hosted renderer shows them as tables.'
      );
    }
    html = ODFileImages.inline(
      html,
      merged.warnings,
      maxImageBytes(merged.html)
    );
    HttpRequest req = new HttpRequest();
    req.setEndpoint('callout:' + s.Named_Credential__c.trim() + RENDER_PATH);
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
    if (watermark && header(res, 'X-Watermark') != 'applied') {
      merged.warnings.add(WATERMARK_MISSING_WARNING);
    }
    return res.getBodyAsBlob();
  }

  public String name() {
    return 'Hosted';
  }

  /**
   * Total Files image bytes that fit in the request: base64 grows bytes by 4/3, and the JSON
   * must stay under the service's default body limit and the Apex callout size limit.
   */
  private static Integer maxImageBytes(String html) {
    if (maxImageBytesOverride != null) {
      return maxImageBytesOverride;
    }
    Boolean async =
      System.isBatch() ||
      System.isQueueable() ||
      System.isFuture() ||
      System.isScheduled();
    Integer bodyLimit = Math.min(
      SERVICE_MAX_BODY_BYTES,
      async ? ASYNC_CALLOUT_BYTES : SYNC_CALLOUT_BYTES
    );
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
