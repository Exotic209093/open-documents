/**
 * Hosted renderer: POSTs the merged HTML and page options as JSON to the renderer service
 * through the Named Credential in Document_Settings__mdt, and receives PDF or DOCX bytes.
 *
 * Request:  POST callout:<NamedCredential>/v1/render
 *           { "html", "pageSize", "orientation", "marginMm", "fileName", "format" }
 *           format is "pdf" or "docx" (from MergeResult.outputFormat)
 * Response: 200 with the document bytes (optional header X-Page-Count), or an error status with a
 *           JSON body { "error": "..." }.
 */
public with sharing class ODHostedRenderer implements ODRenderer {
  public static final String RENDER_PATH = '/v1/render';
  private static final Integer TIMEOUT_MS = 120000;
  private static final String DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  /** Page count reported by the last successful render, or null. */
  public Integer lastPageCount;

  public Blob render(ODMergeService.MergeResult merged) {
    Document_Settings__mdt s = ODSettings.get();
    if (String.isBlank(s.Named_Credential__c)) {
      throw new ODException(
        'The hosted renderer has no Named Credential. Set one in Document Settings.'
      );
    }
    HttpRequest req = new HttpRequest();
    req.setEndpoint('callout:' + s.Named_Credential__c.trim() + RENDER_PATH);
    req.setMethod('POST');
    req.setTimeout(TIMEOUT_MS);
    req.setHeader('Content-Type', 'application/json');
    Boolean docx = ODMergeService.FORMAT_DOCX.equalsIgnoreCase(
      merged.outputFormat
    );
    req.setHeader('Accept', docx ? DOCX_TYPE : 'application/pdf');
    req.setBody(
      JSON.serialize(
        new Map<String, Object>{
          'html' => merged.html,
          'pageSize' => merged.pageSize,
          'orientation' => merged.orientation,
          'marginMm' => merged.marginMm,
          'fileName' => merged.fileName,
          'format' => docx ? 'docx' : 'pdf'
        }
      )
    );
    HttpResponse res;
    try {
      res = new Http().send(req);
    } catch (CalloutException e) {
      throw new ODException(
        'The hosted renderer could not be reached: ' + e.getMessage()
      );
    }
    if (res.getStatusCode() != 200) {
      throw new ODException(
        'The hosted renderer returned ' +
          res.getStatusCode() +
          ': ' +
          errorText(res)
      );
    }
    String pages = header(res, 'X-Page-Count');
    lastPageCount = String.isNotBlank(pages) && pages.isNumeric()
      ? Integer.valueOf(pages)
      : null;
    return res.getBodyAsBlob();
  }

  public String name() {
    return 'Hosted';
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
