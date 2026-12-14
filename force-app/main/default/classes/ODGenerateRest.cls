/**
 * REST API: POST /services/apexrest/opendocs/v1/generate
 * Body: {"templateName": "Quote", "recordId": "006...", "fileName": "optional", "attachToRecord": true}
 *       or {"templateId": "a00...", "recordId": "006..."}. The template may also be given as the
 *       last URL segment: /opendocs/v1/generate/Quote. Optional "locale" ("de_DE") formats dates,
 *       numbers and currency; optional "language" ("de") sets {{$Language}}.
 * Response: the generation result as JSON (200 on success, 400 for bad input, 422 when
 * generation fails).
 */
@RestResource(urlMapping='/opendocs/v1/generate/*')
global with sharing class ODGenerateRest {
  @HttpPost
  global static void generate() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    Map<String, Object> body;
    try {
      String raw = req.requestBody == null ? '' : req.requestBody.toString();
      body = String.isBlank(raw)
        ? new Map<String, Object>()
        : (Map<String, Object>) JSON.deserializeUntyped(raw);
    } catch (Exception e) {
      respond(res, 400, error('The request body must be a JSON object.'));
      return;
    }
    ODGenerationService.Request r = new ODGenerationService.Request();
    try {
      r.templateId = toId(body.get('templateId'));
      r.templateName = (String) body.get('templateName');
      r.recordId = toId(body.get('recordId'));
      r.fileName = (String) body.get('fileName');
      r.attachToRecord = body.get('attachToRecord') != false;
    } catch (Exception e) {
      respond(
        res,
        400,
        error('templateId and recordId must be Salesforce Ids.')
      );
      return;
    }
    if (r.templateId == null && String.isBlank(r.templateName)) {
      String tail = req.requestURI == null
        ? ''
        : EncodingUtil.urlDecode(
            req.requestURI.substringAfterLast('/'),
            'UTF-8'
          );
      if (String.isNotBlank(tail) && tail != 'generate') {
        r.templateName = tail;
      }
    }
    if (
      r.recordId == null ||
      (r.templateId == null && String.isBlank(r.templateName))
    ) {
      respond(
        res,
        400,
        error('Provide recordId and templateName or templateId.')
      );
      return;
    }
    r.locale = text(body.get('locale'));
    r.language = text(body.get('language'));
    try {
      ODLocale.resolve(r.locale, r.language);
    } catch (ODException e) {
      respond(res, 400, error(e.getMessage()));
      return;
    }
    ODGenerationService.Result result = ODGenerationService.generate(r);
    respond(res, result.success == true ? 200 : 422, result);
  }

  private static String text(Object v) {
    return v == null ? null : String.valueOf(v);
  }

  private static Id toId(Object v) {
    return v == null || String.isBlank(String.valueOf(v))
      ? null
      : Id.valueOf(String.valueOf(v));
  }

  private static ODGenerationService.Result error(String message) {
    ODGenerationService.Result r = new ODGenerationService.Result();
    r.success = false;
    r.message = message;
    return r;
  }

  private static void respond(
    RestResponse res,
    Integer status,
    ODGenerationService.Result result
  ) {
    res.statusCode = status;
    res.responseBody = Blob.valueOf(JSON.serialize(result, true));
  }
}
