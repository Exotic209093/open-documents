/**
 * REST API for reading and saving templates, so agents and scripts can see and change a
 * template's settings and body through the same checks as Template Studio.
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
 * PUT /services/apexrest/opendocs/v1/templates/{templateId or name}
 *   with { html, css?, rootObject? (new templates only), settings?, expectedStamp? }
 *   → 201 (created) or 200 { templateId, versionId, stamp, lint }. A name no template has creates
 *     one (createTemplate); then saveSettings (settings use the GET's keys) and saveDraft with
 *     expectedStamp. Leaving css out keeps the current CSS. `lint` is the lint endpoint's terse
 *     form. Nothing is saved on an error: 409 DRAFT_CONFLICT, 403 TEMPLATE_LOCKED, 403 NO_ACCESS
 *     without create and edit access to templates (Admin only), 404, or 400 INVALID_REQUEST.
 * POST /services/apexrest/opendocs/v1/templates/{templateId or name}/publish with { expectedStamp? }
 *   → 200 { versionId, version, w } after publishing the Draft version with publishVersion
 *     (validation, archiving, Active_Version__c, Query_Tree__c); `w` is the field warnings in the
 *     lint endpoint's terse form. 422 TEMPLATE_ERRORS with `e` (terse errors) when the template has
 *     errors, 422 NO_DRAFT, 409 DRAFT_CONFLICT for a stale expectedStamp, and the PUT's 403 and 404.
 */
@RestResource(urlMapping='/opendocs/v1/templates/*')
global with sharing class ODTemplatesRest {
  public static final String ERR_NO_ACCESS = 'NO_ACCESS';
  public static final String ERR_READ_FAILED = 'READ_FAILED';
  public static final String ERR_TEMPLATE_LOCKED = 'TEMPLATE_LOCKED';
  public static final String NO_SAVE_ACCESS_MESSAGE = 'Saving templates needs create and edit access to templates and their versions, which the Open Documents Admin permission set grants.';
  public static final String ERR_NO_DRAFT = 'NO_DRAFT';
  public static final String ERR_TEMPLATE_ERRORS = 'TEMPLATE_ERRORS';
  private static final String PATH = '/v1/templates';
  private static final String PUBLISH_SUFFIX = '/publish';
  /** PUT settings keys, as the GET names them, and the Document_Template__c fields they set. */
  private static final Map<String, String> SETTING_FIELDS = new Map<String, String>{
    'name' => 'Name',
    'description' => 'Description__c',
    'active' => 'Active__c',
    'locked' => 'Locked__c',
    'requiredPermission' => 'Required_Permission__c',
    'pageSize' => 'Page_Size__c',
    'orientation' => 'Orientation__c',
    'marginMm' => 'Margin_mm__c',
    'fileNamePattern' => 'File_Name_Pattern__c',
    'preferredRenderer' => 'Preferred_Renderer__c',
    'outputFormat' => 'Output_Format__c',
    'emailSubject' => 'Email_Subject__c',
    'emailBody' => 'Email_Body__c',
    'emailFromAddress' => 'Email_From_Address__c'
  };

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
   * Creates the template when the name is new, then saves its settings and draft in one
   * transaction (all or nothing). See the class comment.
   */
  @HttpPut
  global static void putTemplate() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    if (!canSave()) {
      ODRest.respondError(res, 403, ERR_NO_ACCESS, NO_SAVE_ACCESS_MESSAGE);
      return;
    }
    String key = templateKey(req);
    String html;
    String css;
    String rootObject;
    Datetime expectedStamp;
    Map<String, Object> settings;
    try {
      Map<String, Object> body = ODRest.parseBody(req);
      html = ODRest.textField(body, 'html');
      css = ODRest.textField(body, 'css');
      rootObject = ODRest.textField(body, 'rootObject');
      expectedStamp = ODRest.datetimeField(body, 'expectedStamp');
      settings = settingsField(body);
      if (String.isBlank(key)) {
        throw new ODRest.FieldException(
          'Put the template Id or name in the URL: /opendocs/v1/templates/{idOrName}.'
        );
      }
      if (html == null) {
        throw new ODRest.FieldException('Provide "html", the template body.');
      }
    } catch (ODRest.FieldException e) {
      ODRest.respondError(
        res,
        400,
        ODGenerationService.ERR_INVALID_REQUEST,
        e.getMessage()
      );
      return;
    }
    List<Document_Template__c> found = candidates(key);
    Document_Template__c t = usable(found);
    if (t == null && (!found.isEmpty() || ODRest.toId(key) != null)) {
      ODRest.respondError(
        res,
        404,
        ODGenerationService.ERR_TEMPLATE_NOT_FOUND,
        'Template "' + key + '" was not found, or you don\'t have access to it.'
      );
      return;
    }
    String badRoot = t == null
      ? (String.isBlank(rootObject)
          ? 'A new template needs "rootObject", the API name of its object.'
          : null)
      : (String.isNotBlank(rootObject) &&
          !rootObject.trim().equalsIgnoreCase(t.Root_Object__c)
          ? '"rootObject" can only be set when creating a template; this one uses ' +
            t.Root_Object__c +
            '.'
          : null);
    if (badRoot != null) {
      ODRest.respondError(
        res,
        400,
        ODGenerationService.ERR_INVALID_REQUEST,
        badRoot
      );
      return;
    }
    if (t != null && !ODTemplateAccess.canEdit(t)) {
      ODRest.respondError(
        res,
        403,
        ERR_TEMPLATE_LOCKED,
        ODTemplateAccess.lockedMessage(t.Name)
      );
      return;
    }
    Savepoint sp = Database.setSavepoint();
    try {
      Id templateId = t != null
        ? t.Id
        : ODTemplateController.createTemplate(
            key,
            rootObject.trim(),
            null,
            null
          );
      ODTemplateController.saveSettings(templateId, fieldNames(settings));
      if (css == null) {
        css = currentCss(templateId);
      }
      ODTemplateController.DraftSaveResult saved = ODTemplateController.saveDraft(
        templateId,
        html,
        css,
        t == null ? null : expectedStamp
      );
      Map<String, Object> lint = ODTemplateLintRest.terse(
        ODTemplateController.lint(
          html,
          css,
          ODTemplateController.templateFor(templateId),
          null
        )
      );
      ODRest.respond(
        res,
        t == null ? 201 : 200,
        new Map<String, Object>{
          'templateId' => templateId,
          'versionId' => saved.id,
          'stamp' => saved.stamp,
          'lint' => lint
        },
        false
      );
    } catch (Exception e) {
      Database.rollback(sp);
      String message = e.getMessage();
      Boolean conflict =
        message != null &&
        message.startsWith(ODTemplateController.DRAFT_CONFLICT);
      ODRest.respondError(
        res,
        conflict ? 409 : 400,
        conflict
          ? ODTemplateController.DRAFT_CONFLICT
          : ODGenerationService.ERR_INVALID_REQUEST,
        message
      );
    }
  }

  /**
   * POST /opendocs/v1/templates/{idOrName}/publish with { expectedStamp? }: publishes the
   * template's Draft version through ODTemplateController.publishVersion (validation, archiving,
   * Active_Version__c and the cached query plan). See the class comment.
   */
  @HttpPost
  global static void publishTemplate() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    if (!canSave()) {
      ODRest.respondError(res, 403, ERR_NO_ACCESS, NO_SAVE_ACCESS_MESSAGE);
      return;
    }
    String uri = req.requestURI == null ? '' : req.requestURI;
    String tail = uri.substringAfter(PATH).removeStart('/').removeEnd('/');
    String key = tail.endsWith(PUBLISH_SUFFIX)
      ? EncodingUtil.urlDecode(tail.removeEnd(PUBLISH_SUFFIX), 'UTF-8').trim()
      : '';
    Datetime expectedStamp;
    try {
      if (String.isBlank(key)) {
        throw new ODRest.FieldException(
          'Publish with POST /opendocs/v1/templates/{idOrName}/publish.'
        );
      }
      expectedStamp = ODRest.datetimeField(
        ODRest.parseBody(req),
        'expectedStamp'
      );
    } catch (ODRest.FieldException e) {
      ODRest.respondError(
        res,
        400,
        ODGenerationService.ERR_INVALID_REQUEST,
        e.getMessage()
      );
      return;
    }
    Document_Template__c t = usable(candidates(key));
    if (t == null) {
      ODRest.respondError(
        res,
        404,
        ODGenerationService.ERR_TEMPLATE_NOT_FOUND,
        'Template "' + key + '" was not found, or you don\'t have access to it.'
      );
      return;
    }
    if (!ODTemplateAccess.canEdit(t)) {
      ODRest.respondError(
        res,
        403,
        ERR_TEMPLATE_LOCKED,
        ODTemplateAccess.lockedMessage(t.Name)
      );
      return;
    }
    List<Document_Template_Version__c> drafts = [
      SELECT Id, Version_Number__c, Body_Html__c
      FROM Document_Template_Version__c
      WHERE Template__c = :t.Id AND Status__c = 'Draft'
      WITH USER_MODE
      ORDER BY Version_Number__c DESC
      LIMIT 1
    ];
    if (drafts.isEmpty()) {
      ODRest.respondError(
        res,
        422,
        ERR_NO_DRAFT,
        'Template "' +
          t.Name +
          '" has no draft to publish. Save one with PUT first.'
      );
      return;
    }
    Document_Template_Version__c draft = drafts[0];
    Savepoint sp = Database.setSavepoint();
    try {
      ODTemplateController.PublishResult published = ODTemplateController.publishVersion(
        draft.Id,
        expectedStamp
      );
      List<Object> w = new List<Object>();
      for (ODNativeCompat.Warning x : published.warnings) {
        w.add(new List<Object>{ x.line, x.column, x.feature, x.message });
      }
      ODRest.respond(
        res,
        200,
        new Map<String, Object>{
          'versionId' => published.versionId,
          'version' => draft.Version_Number__c?.intValue(),
          'w' => w
        },
        false
      );
    } catch (Exception e) {
      Database.rollback(sp);
      String message = e.getMessage() == null ? '' : e.getMessage();
      if (message.startsWith(ODTemplateController.DRAFT_CONFLICT)) {
        ODRest.respondError(
          res,
          409,
          ODTemplateController.DRAFT_CONFLICT,
          message
        );
      } else if (message.startsWith(ODTemplateController.PUBLISH_ERRORS)) {
        ODRest.respond(
          res,
          422,
          new Map<String, Object>{
            'errorCode' => ERR_TEMPLATE_ERRORS,
            'message' => ODTemplateController.PUBLISH_ERRORS,
            'e' => errorRows(draft.Body_Html__c)
          },
          false
        );
      } else {
        ODRest.respondError(
          res,
          400,
          ODGenerationService.ERR_INVALID_REQUEST,
          message
        );
      }
    }
  }

  /** The errors that block publishing (template errors and helper arguments) as [line, col, message]. */
  private static List<Object> errorRows(String bodyHtml) {
    ODTemplateCompiler.Template body = ODTemplateCompiler.compile(bodyHtml);
    List<ODTemplateCompiler.TemplateError> errors = new List<ODTemplateCompiler.TemplateError>(
      body.errors
    );
    errors.addAll(body.lint);
    List<Object> out = new List<Object>();
    for (ODTemplateCompiler.TemplateError x : errors) {
      out.add(new List<Object>{ x.line, x.column, x.message });
    }
    return out;
  }

  /** True when the caller can create and edit templates and versions (Open Documents Admin). */
  private static Boolean canSave() {
    return Schema.SObjectType.Document_Template__c.isCreateable() &&
      Schema.SObjectType.Document_Template__c.isUpdateable() &&
      Schema.SObjectType.Document_Template_Version__c.isCreateable() &&
      Schema.SObjectType.Document_Template_Version__c.isUpdateable();
  }

  /** "settings" as a map, or an empty map when it is missing. */
  private static Map<String, Object> settingsField(Map<String, Object> body) {
    Object v = body.get('settings');
    if (v != null && !(v instanceof Map<String, Object>)) {
      throw new ODRest.FieldException('"settings" must be a JSON object.');
    }
    return v == null ? new Map<String, Object>() : (Map<String, Object>) v;
  }

  /** The settings with the GET's keys (pageSize) turned into field names (Page_Size__c). */
  private static Map<String, Object> fieldNames(Map<String, Object> settings) {
    Map<String, Object> out = new Map<String, Object>();
    for (String key : settings.keySet()) {
      String field = SETTING_FIELDS.get(key);
      out.put(field == null ? key : field, settings.get(key));
    }
    return out;
  }

  /** The CSS of the template's latest version, kept when a save leaves "css" out. */
  private static String currentCss(Id templateId) {
    List<Document_Template_Version__c> vs = [
      SELECT Css__c
      FROM Document_Template_Version__c
      WHERE Template__c = :templateId
      WITH USER_MODE
      ORDER BY Version_Number__c DESC
      LIMIT 1
    ];
    return vs.isEmpty() ? null : vs[0].Css__c;
  }

  /** The Id of the template the key names that the caller may use, or null (see candidates). */
  private static Id resolve(String key) {
    return usable(candidates(key))?.Id;
  }

  /**
   * The templates the key names (an Id, or a name, ignoring case) in user mode. By name, active
   * templates first, then the most recently changed.
   */
  private static List<Document_Template__c> candidates(String key) {
    Id id = ODRest.toId(key);
    if (id != null && id.getSObjectType() != Document_Template__c.SObjectType) {
      id = null;
    }
    return id != null
      ? [
          SELECT Id, Name, Root_Object__c, Locked__c, Required_Permission__c
          FROM Document_Template__c
          WHERE Id = :id
          WITH USER_MODE
          LIMIT 1
        ]
      : [
          SELECT Id, Name, Root_Object__c, Locked__c, Required_Permission__c
          FROM Document_Template__c
          WHERE Name = :key
          WITH USER_MODE
          ORDER BY Active__c DESC, LastModifiedDate DESC
          LIMIT 200
        ];
  }

  /** The first template the caller may use (Required_Permission__c), or null. */
  private static Document_Template__c usable(List<Document_Template__c> ts) {
    for (Document_Template__c t : ts) {
      if (ODTemplateAccess.canUse(t)) {
        return t;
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
