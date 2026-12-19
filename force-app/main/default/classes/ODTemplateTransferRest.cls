/**
 * REST API for template files (docs/contracts.md, Export and import templates), so scripts and the
 * od CLI can move templates between orgs.
 * POST /services/apexrest/opendocs/v1/transfer/export with { templates: ["<Id or name>", …] }
 *   → 200 the template file. A name picks the template as GET /templates/{name} does (active
 *     first, then the most recently changed, that the caller may use). 400 INVALID_REQUEST for a
 *     missing or empty list, a Word template or more than 50; 404 TEMPLATE_NOT_FOUND; 403
 *     NO_ACCESS without read access to templates and versions.
 * POST /services/apexrest/opendocs/v1/transfer/import with the template file as the body
 *   → 200 { created, skipped } (ODTemplateTransfer.ImportResult). 400 INVALID_FILE for a file that
 *     isn't valid, is newer or has no templates or more than 50; 403 NO_ACCESS without create
 *     access to templates and versions.
 * Errors are { errorCode, message }. User mode throughout.
 */
@RestResource(urlMapping='/opendocs/v1/transfer/*')
global with sharing class ODTemplateTransferRest {
  public static final String ERR_INVALID_FILE = 'INVALID_FILE';

  @HttpPost
  global static void transfer() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    String action = ODRest.lastSegment(req);
    try {
      if (action == 'export') {
        exportFile(req, res);
      } else if (action == 'import') {
        importFile(req, res);
      } else {
        ODRest.respondError(
          res,
          404,
          ODGenerationService.ERR_INVALID_REQUEST,
          'Use /transfer/export or /transfer/import.'
        );
      }
    } catch (ODRest.FieldException e) {
      ODRest.respondError(
        res,
        400,
        ODGenerationService.ERR_INVALID_REQUEST,
        e.getMessage()
      );
    }
  }

  private static void exportFile(RestRequest req, RestResponse res) {
    if (
      !Schema.SObjectType.Document_Template__c.isAccessible() ||
      !Schema.SObjectType.Document_Template_Version__c.isAccessible()
    ) {
      ODRest.respondError(
        res,
        403,
        ODTemplatesRest.ERR_NO_ACCESS,
        ODTemplateAccess.NO_APP_ACCESS_MESSAGE
      );
      return;
    }
    Object raw = ODRest.parseBody(req).get('templates');
    if (!(raw instanceof List<Object>) || ((List<Object>) raw).isEmpty()) {
      throw new ODRest.FieldException(
        'templates must be a list of template Ids or names.'
      );
    }
    List<Id> ids = new List<Id>();
    for (Object key : (List<Object>) raw) {
      String k = key instanceof String ? ((String) key).trim() : '';
      if (String.isBlank(k)) {
        throw new ODRest.FieldException(
          'templates must be a list of template Ids or names.'
        );
      }
      Id found = resolve(k);
      if (found == null) {
        ODRest.respondError(
          res,
          404,
          ODGenerationService.ERR_TEMPLATE_NOT_FOUND,
          'Template "' + k + '" was not found, or you don\'t have access to it.'
        );
        return;
      }
      ids.add(found);
    }
    String file;
    try {
      file = ODTemplateTransfer.exportTemplates(ids);
    } catch (ODTemplateTransfer.TransferException e) {
      throw new ODRest.FieldException(e.getMessage());
    }
    res.statusCode = 200;
    res.responseBody = Blob.valueOf(file);
  }

  private static void importFile(RestRequest req, RestResponse res) {
    if (
      !Schema.SObjectType.Document_Template__c.isCreateable() ||
      !Schema.SObjectType.Document_Template_Version__c.isCreateable()
    ) {
      ODRest.respondError(
        res,
        403,
        ODTemplatesRest.ERR_NO_ACCESS,
        ODTemplateTransfer.NO_CREATE_ACCESS
      );
      return;
    }
    String body = req.requestBody == null ? '' : req.requestBody.toString();
    try {
      ODRest.respond(res, 200, ODTemplateTransfer.importTemplates(body), false);
    } catch (ODTemplateTransfer.TransferException e) {
      ODRest.respondError(res, 400, ERR_INVALID_FILE, e.getMessage());
    }
  }

  /** The template the key names (an Id, or a name ignoring case) that the caller may use, or null. */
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
}
