/**
 * Hosted renderer mock that answers callouts in turn from a list of steps: a status code (200
 * returns a PDF), an optional Retry-After header, or a CalloutException. The last step repeats.
 * GET /v1/health is answered apart (200 with `features`) and is not a step or a request.
 */
@IsTest
public class ODHostedSequenceMock implements HttpCalloutMock {
  public class Step {
    public Integer status = 200;
    public String retryAfter;
    /** When set, the callout throws a CalloutException with this message. */
    public String calloutError;
  }

  public List<Step> steps = new List<Step>();
  public List<HttpRequest> requests = new List<HttpRequest>();
  /** Health `features`, for example ODHostedRenderer.CONVERT_BINARY_FEATURE. */
  public List<String> features = new List<String>();
  public Integer healthCalls = 0;

  public ODHostedSequenceMock add(Integer status, String retryAfter) {
    Step s = new Step();
    s.status = status;
    s.retryAfter = retryAfter;
    steps.add(s);
    return this;
  }

  public ODHostedSequenceMock fail(String calloutError) {
    Step s = new Step();
    s.calloutError = calloutError;
    steps.add(s);
    return this;
  }

  public HTTPResponse respond(HttpRequest req) {
    if (req.getEndpoint().endsWith(ODHostedRenderer.HEALTH_PATH)) {
      healthCalls++;
      HttpResponse health = new HttpResponse();
      health.setStatusCode(200);
      health.setBody(
        JSON.serialize(
          new Map<String, Object>{ 'ok' => true, 'features' => features }
        )
      );
      return health;
    }
    requests.add(req);
    Step s = steps.isEmpty()
      ? new Step()
      : steps[Math.min(requests.size(), steps.size()) - 1];
    if (s.calloutError != null) {
      throw new CalloutException(s.calloutError);
    }
    HttpResponse res = new HttpResponse();
    res.setStatusCode(s.status);
    if (s.status == 200) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Page-Count', '1');
      res.setBodyAsBlob(Blob.valueOf('%PDF-1.7 hosted'));
    } else {
      res.setStatus('Error');
      res.setHeader('Content-Type', 'application/json');
      res.setBody('{"error":"Status ' + s.status + '"}');
      if (s.retryAfter != null) {
        res.setHeader('Retry-After', s.retryAfter);
      }
    }
    return res;
  }
}
