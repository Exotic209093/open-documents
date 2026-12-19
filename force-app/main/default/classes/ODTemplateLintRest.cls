/**
 * REST API: POST /services/apexrest/opendocs/v1/lint
 * Body: {"html": "...", "css": "optional", "rootObject": "Account", "templateId": "a00..."}.
 * Checks a template body without saving it, like the Studio's validate: template and helper
 * errors, field warnings (from rootObject, or else the template's Root_Object__c), then native
 * renderer warnings. Response 200, terse by default:
 *   {"ok": true, "e": [[line, col, "message"]], "w": [[line, col, "feature", "message"]]}
 * (line and col are null for warnings about the whole template). ?verbose=1 returns the
 * ODTemplateController.ValidationResult shape instead. 400 for bad input (the message names the
 * field), 404 when templateId is given but not found or not visible.
 */
@RestResource(urlMapping='/opendocs/v1/lint')
global with sharing class ODTemplateLintRest {
  @HttpPost
  global static void lint() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    String html;
    String css;
    String rootObject;
    Id templateId;
    try {
      Map<String, Object> body = ODRest.parseBody(req);
      html = ODRest.textField(body, 'html');
      css = ODRest.textField(body, 'css');
      rootObject = ODRest.textField(body, 'rootObject');
      templateId = ODRest.idField(body, 'templateId');
    } catch (ODRest.FieldException e) {
      ODRest.respondError(
        res,
        400,
        ODGenerationService.ERR_INVALID_REQUEST,
        e.getMessage()
      );
      return;
    }
    if (html == null) {
      ODRest.respondError(
        res,
        400,
        ODGenerationService.ERR_INVALID_REQUEST,
        'Provide "html", the template body.'
      );
      return;
    }
    Document_Template__c tpl = templateId == null
      ? null
      : ODTemplateController.templateFor(templateId);
    if (templateId != null && tpl == null) {
      ODRest.respondError(
        res,
        404,
        ODGenerationService.ERR_TEMPLATE_NOT_FOUND,
        'Template ' +
          templateId +
          ' was not found, or you don\'t have access to it.'
      );
      return;
    }
    ODTemplateController.ValidationResult r = ODTemplateController.lint(
      html,
      css,
      tpl,
      rootObject == null ? null : rootObject.trim()
    );
    String verbose = req.params == null ? null : req.params.get('verbose');
    Object out = r;
    if (verbose != '1' && verbose != 'true') {
      out = terse(r);
    }
    ODRest.respond(res, 200, out, false);
  }

  /** {ok, e: [[line, col, message]], w: [[line, col, feature, message]]}. Also used by ODTemplatesRest. */
  public static Map<String, Object> terse(
    ODTemplateController.ValidationResult r
  ) {
    List<Object> e = new List<Object>();
    for (ODTemplateCompiler.TemplateError x : r.errors) {
      e.add(new List<Object>{ x.line, x.column, x.message });
    }
    List<Object> w = new List<Object>();
    for (ODNativeCompat.Warning x : r.warnings) {
      w.add(new List<Object>{ x.line, x.column, x.feature, x.message });
    }
    return new Map<String, Object>{ 'ok' => r.valid, 'e' => e, 'w' => w };
  }
}
