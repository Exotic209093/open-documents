/**
 * REST API for reading templates, so agents and scripts can see a template's settings and body.
 * GET /services/apexrest/opendocs/v1/templates[?object=Opportunity]
 *   → 200 [{ id, name, object, active, version, locked }], by name. `version` is the active
 *     version's number. Templates whose Required_Permission__c the caller lacks are left out.
 * GET /services/apexrest/opendocs/v1/templates/{templateId or name}
 *   → 200 { id, name, object, description, active, activeVersionId, locked, requiredPermission,
 *     canEdit, pageSize, orientation, marginMm, fileNamePattern, preferredRenderer, outputFormat,
 *     emailSubject, emailBody, emailFromAddress, versionId, versionNumber, status, stamp, html, css }
 *     with the draft, or the latest version when there is no draft. `stamp` is the version's
 *     SystemModstamp (the draft-conflict stamp). Every key is present.
 * Reads in user mode through ODTemplateController. A template that is missing, not shared with
 * the caller or restricted by Required_Permission__c is a 404 TEMPLATE_NOT_FOUND; a caller who
 * can't read templates gets 403 NO_ACCESS. Errors are { errorCode, message }.
 */
@RestResource(urlMapping='/opendocs/v1/templates/*')
global with sharing class ODTemplatesRest {
  public static final String ERR_NO_ACCESS = 'NO_ACCESS';
  public static final String ERR_READ_FAILED = 'READ_FAILED';
  private static final String PATH = '/v1/templates';

  @HttpGet
  global static void getTemplates() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    if (
      !Schema.SObjectType.Document_Template__c.isAccessible() ||
      !Schema.SObjectType.Document_Template_Version__c.isAccessible()
    ) {
      ODRest.respondError(
        res,
        403,
        ERR_NO_ACCESS,
        ODTemplateAccess.NO_APP_ACCESS_MESSAGE
      );
      return;
    }
    String key = templateKey(req);
    try {
      if (String.isBlank(key)) {
        ODRest.respond(res, 200, rows(req.params.get('object')), false);
        return;
      }
      Id templateId = resolve(key);
      if (templateId == null) {
        ODRest.respondError(
          res,
          404,
          ODGenerationService.ERR_TEMPLATE_NOT_FOUND,
          'Template "' +
            key +
            '" was not found, or you don\'t have access to it.'
        );
        return;
      }
      ODRest.respond(
        res,
        200,
        detail(ODTemplateController.getTemplate(templateId)),
        false
      );
    } catch (Exception e) {
      ODRest.respondError(res, 500, ERR_READ_FAILED, e.getMessage());
    }
  }

  /** The URL-decoded part after /v1/templates/, or '' for the list. */
  private static String templateKey(RestRequest req) {
    String uri = req.requestURI == null ? '' : req.requestURI;
    String tail = uri.substringAfter(PATH).removeStart('/').removeEnd('/');
    return String.isBlank(tail)
      ? ''
      : EncodingUtil.urlDecode(tail, 'UTF-8').trim();
  }

  private static List<Map<String, Object>> rows(String objectName) {
    String wanted = String.isBlank(objectName) ? null : objectName.trim();
    List<Map<String, Object>> out = new List<Map<String, Object>>();
    for (
      ODTemplateController.TemplateRow r : ODTemplateController.listTemplates()
    ) {
      if (
        (wanted != null && !wanted.equalsIgnoreCase(r.rootObject)) ||
        !ODTemplateAccess.canUse(r.requiredPermission)
      ) {
        continue;
      }
      out.add(
        new Map<String, Object>{
          'id' => r.id,
          'name' => r.name,
          'object' => r.rootObject,
          'active' => r.active == true,
          'version' => r.activeVersionNumber,
          'locked' => r.locked == true
        }
      );
    }
    return out;
  }

  /**
   * The Id of the template the key names (an Id, or a name, ignoring case) that the caller may
   * use, or null. By name it prefers an active template, then the most recently changed.
   */
  private static Id resolve(String key) {
    Id id = ODRest.toId(key);
    if (id != null && id.getSObjectType() != Document_Template__c.SObjectType) {
      id = null;
    }
    List<Document_Template__c> ts = id != null
      ? [
          SELECT Id, Required_Permission__c
          FROM Document_Template__c
          WHERE Id = :id
          WITH USER_MODE
          LIMIT 1
        ]
      : [
          SELECT Id, Required_Permission__c
          FROM Document_Template__c
          WHERE Name = :key
          WITH USER_MODE
          ORDER BY Active__c DESC, LastModifiedDate DESC
          LIMIT 200
        ];
    for (Document_Template__c t : ts) {
      if (ODTemplateAccess.canUse(t)) {
        return t.Id;
      }
    }
    return null;
  }

  private static Map<String, Object> detail(
    ODTemplateController.TemplateDetail d
  ) {
    ODTemplateController.TemplateInfo t = d.template;
    ODTemplateController.DraftInfo v = d.draft;
    Boolean isDraft = v != null && v.id != null;
    // Without a draft, the body is the latest version's: the first of the newest-first list.
    ODTemplateController.VersionRow latest = isDraft || d.versions.isEmpty()
      ? null
      : d.versions[0];
    return new Map<String, Object>{
      'id' => t.id,
      'name' => t.name,
      'object' => t.rootObject,
      'description' => t.description,
      'active' => t.active == true,
      'activeVersionId' => t.activeVersionId,
      'locked' => t.locked == true,
      'requiredPermission' => t.requiredPermission,
      'canEdit' => t.canEdit == true,
      'pageSize' => t.pageSize,
      'orientation' => t.orientation,
      'marginMm' => t.marginMm,
      'fileNamePattern' => t.fileNamePattern,
      'preferredRenderer' => t.preferredRenderer,
      'outputFormat' => t.outputFormat,
      'emailSubject' => t.emailSubject,
      'emailBody' => t.emailBody,
      'emailFromAddress' => t.emailFromAddress,
      'versionId' => isDraft ? v.id : latest?.id,
      'versionNumber' => isDraft ? v.versionNumber : latest?.versionNumber,
      'status' => isDraft ? 'Draft' : latest?.status,
      'stamp' => v?.stamp,
      'html' => v?.bodyHtml,
      'css' => v?.css
    };
  }
}
