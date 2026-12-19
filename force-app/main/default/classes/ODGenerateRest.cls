/**
 * REST API: POST /services/apexrest/opendocs/v1/generate
 * Body: {"templateName": "Quote", "recordId": "006...", "fileName": "optional", "attachToRecord": true}
 *       or {"templateId": "a00...", "recordId": "006..."}. The template may also be given as the
 *       last URL segment: /opendocs/v1/generate/Quote. Optional "renderer" ("Native" or "Hosted"),
 *       "emailTo" (an array, or one string of addresses separated by commas or semicolons),
 *       "emailSubject" and "emailBody" email the file; optional "locale" ("de_DE") formats dates,
 *       numbers and currency; optional "language" ("de") sets {{$Language}}; optional "watermark"
 *       ("DRAFT", at most 50 characters) is drawn diagonally on every page; optional "format" ("PDF" or
 *       "DOCX"; blank: the template's output format). A Word template makes DOCX with no renderer;
 *       PDF from a Word template is converted by the hosted renderer, and without it fails with
 *       errorCode PDF_NEEDS_RENDERER (422).
 *       A pack instead of a template: "packName" or "packId" (not with a template). Every template
 *       of the pack is generated, one File per part; the result adds "contentDocumentIds" and
 *       "parts" (one result per part) and keeps the first part's Ids in the single-file fields.
 * Response: the generation result as JSON. 200 Succeeded, 202 Queued (read it later with
 * GET /opendocs/v1/generations/{generationId}), 400 for bad input (the message names the field),
 * 404 when the template or record is not found, 422 when generation fails otherwise.
 */
@RestResource(urlMapping='/opendocs/v1/generate/*')
global with sharing class ODGenerateRest {
  @HttpPost
  global static void generate() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    ODGenerationService.Request r = new ODGenerationService.Request();
    try {
      Map<String, Object> body = ODRest.parseBody(req);
      r.templateId = ODRest.idField(body, 'templateId');
      r.templateName = ODRest.textField(body, 'templateName');
      r.packId = ODRest.idField(body, 'packId');
      r.packName = ODRest.textField(body, 'packName');
      r.recordId = ODRest.idField(body, 'recordId');
      r.fileName = ODRest.textField(body, 'fileName');
      r.attachToRecord = ODRest.booleanField(body, 'attachToRecord') != false;
      r.renderer = rendererField(body, 'renderer');
      r.emailTo = addressesField(body, 'emailTo');
      r.emailSubject = ODRest.textField(body, 'emailSubject');
      r.emailBody = ODRest.textField(body, 'emailBody');
      r.locale = ODRest.textField(body, 'locale');
      r.language = ODRest.textField(body, 'language');
      r.watermark = ODRest.textField(body, 'watermark');
      r.format = formatField(body, 'format');
    } catch (ODRest.FieldException e) {
      respond(res, 400, error(e.getMessage()));
      return;
    }
    Boolean pack = r.packId != null || String.isNotBlank(r.packName);
    if (pack && (r.templateId != null || String.isNotBlank(r.templateName))) {
      respond(res, 400, error('Provide a template or a pack, not both.'));
      return;
    }
    if (!pack && r.templateId == null && String.isBlank(r.templateName)) {
      String tail = ODRest.lastSegment(req);
      if (String.isNotBlank(tail) && tail != 'generate') {
        r.templateName = tail;
      }
    }
    if (
      r.recordId == null ||
      (!pack &&
      r.templateId == null &&
      String.isBlank(r.templateName))
    ) {
      respond(
        res,
        400,
        error(
          'Provide recordId and templateName or templateId (or packName or packId).'
        )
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

  private static String rendererField(Map<String, Object> body, String key) {
    String v = ODRest.textField(body, key);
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
    throw new ODRest.FieldException(
      '"' + key + '" must be "Native" or "Hosted".'
    );
  }

  /** "PDF" or "DOCX" in any case, as the constant; null when missing or blank. */
  private static String formatField(Map<String, Object> body, String key) {
    String v = ODRest.textField(body, key);
    if (String.isBlank(v)) {
      return null;
    }
    for (
      String allowed : new List<String>{
        ODMergeService.FORMAT_PDF,
        ODMergeService.FORMAT_DOCX
      }
    ) {
      if (allowed.equalsIgnoreCase(v.trim())) {
        return allowed;
      }
    }
    throw new ODRest.FieldException('"' + key + '" must be "PDF" or "DOCX".');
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
      throw new ODRest.FieldException(message);
    }
    for (Object item : (List<Object>) v) {
      if (!(item instanceof String)) {
        throw new ODRest.FieldException(message);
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
    ODRest.respond(res, status, result, true);
  }
}
