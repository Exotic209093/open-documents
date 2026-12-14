/**
 * REST API: POST /services/apexrest/opendocs/v1/generate
 * Body: {"templateName": "Quote", "recordId": "006...", "fileName": "optional", "attachToRecord": true}
 *       or {"templateId": "a00...", "recordId": "006..."}. The template may also be given as the
 *       last URL segment: /opendocs/v1/generate/Quote. Optional "renderer" ("Native" or "Hosted"),
 *       "emailTo" (an array, or one string of addresses separated by commas or semicolons),
 *       "emailSubject" and "emailBody" email the file; optional "locale" ("de_DE") formats dates,
 *       numbers and currency; optional "language" ("de") sets {{$Language}}.
 * Response: the generation result as JSON. 200 Succeeded, 202 Queued (read it later with
 * GET /opendocs/v1/generations/{generationId}), 400 for bad input (the message names the field),
 * 404 when the template or record is not found, 422 when generation fails otherwise.
 */
@RestResource(urlMapping='/opendocs/v1/generate/*')
global with sharing class ODGenerateRest {
  /** A field of the request body with the wrong type. */
  private class FieldException extends Exception {
  }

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
      r.templateId = idField(body, 'templateId');
      r.templateName = textField(body, 'templateName');
      r.recordId = idField(body, 'recordId');
      r.fileName = textField(body, 'fileName');
      r.attachToRecord = booleanField(body, 'attachToRecord') != false;
      r.renderer = rendererField(body, 'renderer');
      r.emailTo = addressesField(body, 'emailTo');
      r.emailSubject = textField(body, 'emailSubject');
      r.emailBody = textField(body, 'emailBody');
      r.locale = textField(body, 'locale');
      r.language = textField(body, 'language');
    } catch (FieldException e) {
      respond(res, 400, error(e.getMessage()));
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
    try {
      ODLocale.resolve(r.locale, r.language);
    } catch (ODException e) {
      ODGenerationService.Result bad = error(e.getMessage());
      bad.errorCode = ODGenerationService.ERR_INVALID_LOCALE;
      respond(res, 400, bad);
      return;
    }
    ODGenerationService.Result result = ODGenerationService.generate(r);
    respond(res, statusCode(result), result);
  }

  /** 200 Succeeded, 202 Queued, 404 template or record not found, 400 bad input, else 422. */
  @TestVisible
  private static Integer statusCode(ODGenerationService.Result result) {
    if (result.status == ODGenerationService.STATUS_QUEUED) {
      return 202;
    }
    if (result.success == true) {
      return 200;
    }
    switch on result.errorCode {
      when 'TEMPLATE_NOT_FOUND', 'RECORD_NOT_FOUND' {
        return 404;
      }
      when 'INVALID_REQUEST', 'INVALID_LOCALE' {
        return 400;
      }
      when else {
        return 422;
      }
    }
  }

  private static String textField(Map<String, Object> body, String key) {
    Object v = body.get(key);
    if (v == null) {
      return null;
    }
    if (!(v instanceof String)) {
      throw new FieldException('"' + key + '" must be a string.');
    }
    return (String) v;
  }

  private static Id idField(Map<String, Object> body, String key) {
    Object v = body.get(key);
    String message = '"' + key + '" must be a Salesforce Id, as a string.';
    if (v != null && !(v instanceof String)) {
      throw new FieldException(message);
    }
    String s = (String) v;
    if (String.isBlank(s)) {
      return null;
    }
    try {
      return Id.valueOf(s.trim());
    } catch (Exception e) {
      throw new FieldException(message);
    }
  }

  private static Boolean booleanField(Map<String, Object> body, String key) {
    Object v = body.get(key);
    if (v != null && !(v instanceof Boolean)) {
      throw new FieldException('"' + key + '" must be true or false.');
    }
    return (Boolean) v;
  }

  private static String rendererField(Map<String, Object> body, String key) {
    String v = textField(body, key);
    if (String.isBlank(v)) {
      return null;
    }
    for (
      String allowed : new List<String>{
        ODGenerationService.RENDERER_NATIVE,
        ODGenerationService.RENDERER_HOSTED
      }
    ) {
      if (allowed.equalsIgnoreCase(v.trim())) {
        return allowed;
      }
    }
    throw new FieldException('"' + key + '" must be "Native" or "Hosted".');
  }

  /** An array of strings, or one string of addresses separated by commas or semicolons. */
  private static List<String> addressesField(
    Map<String, Object> body,
    String key
  ) {
    Object v = body.get(key);
    if (v == null) {
      return null;
    }
    String message =
      '"' +
      key +
      '" must be an array of email addresses or a comma-separated string.';
    List<String> out = new List<String>();
    if (v instanceof String) {
      for (String part : ((String) v).split('[,;]')) {
        if (String.isNotBlank(part)) {
          out.add(part.trim());
        }
      }
      return out;
    }
    if (!(v instanceof List<Object>)) {
      throw new FieldException(message);
    }
    for (Object item : (List<Object>) v) {
      if (!(item instanceof String)) {
        throw new FieldException(message);
      }
      if (String.isNotBlank((String) item)) {
        out.add(((String) item).trim());
      }
    }
    return out;
  }

  private static ODGenerationService.Result error(String message) {
    ODGenerationService.Result r = new ODGenerationService.Result();
    r.success = false;
    r.status = ODGenerationService.STATUS_FAILED;
    r.errorCode = ODGenerationService.ERR_INVALID_REQUEST;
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
