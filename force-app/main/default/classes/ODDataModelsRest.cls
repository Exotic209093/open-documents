/**
 * REST API for data models, mirroring the templates resource, so agents and scripts can read,
 * save and publish models through the same checks as the Data Models builder
 * (ODDataModelController). Everything runs in user mode.
 * GET /services/apexrest/opendocs/v1/models[?object=Opportunity]
 *   → 200 [{ id, name, object, version, hasDraft, nodes, templates }], by name. `version` is the
 *     active version's number (null when never published).
 * GET /services/apexrest/opendocs/v1/models/{modelId or name}
 *   → 200 { id, name, object, description, activeVersionId, activeVersion, canEdit, versionId,
 *     versionNumber, status, stamp, definition, e, w, dependants } with the draft, or the latest
 *     version when there is no draft. `definition` is the JSON object (null when it can't be read),
 *     `e` and `w` the errors and warnings as [nodeId, "message"], `dependants` the bound template
 *     versions [{ templateId, templateName, templateVersion, status, modelVersion }].
 * PUT /services/apexrest/opendocs/v1/models/{modelId or name}
 *   with { definition (object or JSON string), rootObject? (new models only), description?,
 *   expectedStamp? } → 201 (created) or 200 { modelId, versionId, versionNumber, stamp, e, w }.
 *   A name no model has creates one (rootObject, or the definition's root). Nothing is saved on
 *   an error: 409 DRAFT_CONFLICT, 422 INVALID_MODEL_JSON or UNSUPPORTED_MODEL_FORMAT, 400
 *   INVALID_REQUEST.
 * POST /services/apexrest/opendocs/v1/models/{modelId or name}/publish with { expectedStamp?, note? }
 *   → 200 { versionId, version, w, dependants }, each dependant with `fieldWarnings` (the first
 *   10; null after them). 422 MODEL_ERRORS with `e`, 422 NO_DRAFT, 409 DRAFT_CONFLICT.
 * POST /services/apexrest/opendocs/v1/models/{modelId or name}/preview with { recordId,
 *   maxRowsPerList?, definition? } → 200 { data, nodes, steps, limits, w }: the data the draft (or
 *   latest version, or `definition` when given) loads for the record, in user mode, nothing saved.
 *   `steps[].soql` only for users who can edit models. 422 MODEL_ERRORS with `e`, 422
 *   DATA_TOO_LARGE, 404 RECORD_NOT_FOUND, 400 WRONG_OBJECT.
 * Reading and preview need read access to models (403 NO_ACCESS); PUT and publish need create and
 * edit access (Open Documents Admin; 403 NO_ACCESS). A model that is missing or not shared is a 404
 * MODEL_NOT_FOUND. Errors are { errorCode, message }.
 */
@RestResource(urlMapping='/opendocs/v1/models/*')
global with sharing class ODDataModelsRest {
  public static final String ERR_MODEL_NOT_FOUND = 'MODEL_NOT_FOUND';
  public static final String ERR_MODEL_ERRORS = 'MODEL_ERRORS';
  public static final String ERR_UNSUPPORTED_FORMAT = 'UNSUPPORTED_MODEL_FORMAT';
  public static final String ERR_INVALID_JSON = 'INVALID_MODEL_JSON';
  public static final String NO_READ_ACCESS_MESSAGE = 'Reading data models needs read access to data models and their versions, which the Open Documents permission sets grant.';
  public static final String NO_SAVE_ACCESS_MESSAGE = 'Saving data models needs create and edit access to data models and their versions, which the Open Documents Admin permission set grants.';
  private static final String PATH = '/v1/models';
  private static final String PUBLISH_SUFFIX = '/publish';
  private static final String PREVIEW_SUFFIX = '/preview';

  @HttpGet
  global static void getModels() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    if (!canRead()) {
      ODRest.respondError(
        res,
        403,
        ODTemplatesRest.ERR_NO_ACCESS,
        NO_READ_ACCESS_MESSAGE
      );
      return;
    }
    String key = tail(req);
    try {
      if (String.isBlank(key)) {
        ODRest.respond(res, 200, rows(req.params.get('object')), false);
        return;
      }
      Document_Data_Model__c m = find(key);
      if (m == null) {
        notFound(res, key);
        return;
      }
      ODRest.respond(
        res,
        200,
        detail(ODDataModelController.getModel(m.Id)),
        false
      );
    } catch (Exception e) {
      ODRest.respondError(
        res,
        500,
        ODTemplatesRest.ERR_READ_FAILED,
        e.getMessage()
      );
    }
  }

  @HttpPut
  global static void putModel() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    if (!canSave()) {
      ODRest.respondError(
        res,
        403,
        ODTemplatesRest.ERR_NO_ACCESS,
        NO_SAVE_ACCESS_MESSAGE
      );
      return;
    }
    String key = tail(req);
    String definition;
    String rootObject;
    String description;
    Boolean hasDescription;
    Datetime expectedStamp;
    try {
      Map<String, Object> body = ODRest.parseBody(req);
      definition = definitionField(body);
      rootObject = ODRest.textField(body, 'rootObject');
      hasDescription = body.containsKey('description');
      description = ODRest.textField(body, 'description');
      expectedStamp = ODRest.datetimeField(body, 'expectedStamp');
      if (String.isBlank(key)) {
        throw new ODRest.FieldException(
          'Put the data model Id or name in the URL: /opendocs/v1/models/{idOrName}.'
        );
      }
      if (definition == null) {
        throw new ODRest.FieldException(
          'Provide "definition", the data model JSON.'
        );
      }
    } catch (ODRest.FieldException e) {
      badRequest(res, e.getMessage());
      return;
    }
    Document_Data_Model__c m = find(key);
    if (m == null && ODRest.toId(key) != null) {
      notFound(res, key);
      return;
    }
    if (m == null && String.isBlank(rootObject)) {
      rootObject = rootOf(definition);
    }
    if (m == null && String.isBlank(rootObject)) {
      badRequest(
        res,
        'A new data model needs "rootObject", or a "root" in its definition.'
      );
      return;
    }
    if (
      m != null &&
      String.isNotBlank(rootObject) &&
      !rootObject.trim().equalsIgnoreCase(m.Root_Object__c)
    ) {
      badRequest(
        res,
        '"rootObject" can only be set when creating a data model; this one uses ' +
          m.Root_Object__c +
          '.'
      );
      return;
    }
    Savepoint sp = Database.setSavepoint();
    try {
      Id modelId = m != null
        ? m.Id
        : ODDataModelController.createModel(key, rootObject.trim(), null);
      if (hasDescription) {
        ODDataModelController.saveDetails(
          modelId,
          m != null ? m.Name : key,
          description
        );
      }
      ODDataModelController.DraftSaveResult saved = ODDataModelController.saveDraft(
        modelId,
        definition,
        m == null ? null : expectedStamp
      );
      Map<String, Object> out = new Map<String, Object>{
        'modelId' => modelId,
        'versionId' => saved.id,
        'versionNumber' => saved.versionNumber,
        'stamp' => saved.stamp
      };
      out.putAll(terse(saved.issues));
      ODRest.respond(res, m == null ? 201 : 200, out, false);
    } catch (Exception e) {
      Database.rollback(sp);
      respondFailure(res, e.getMessage());
    }
  }

  @HttpPost
  global static void postModel() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    if (rawTail(req).endsWith(PREVIEW_SUFFIX)) {
      preview(req, res);
    } else {
      publish(req, res);
    }
  }

  /** POST /{idOrName}/preview: the data the model loads for one record; nothing is saved. */
  private static void preview(RestRequest req, RestResponse res) {
    if (!canRead()) {
      ODRest.respondError(
        res,
        403,
        ODTemplatesRest.ERR_NO_ACCESS,
        NO_READ_ACCESS_MESSAGE
      );
      return;
    }
    String key = EncodingUtil.urlDecode(
        rawTail(req).removeEnd(PREVIEW_SUFFIX),
        'UTF-8'
      )
      .trim();
    Id recordId;
    Integer maxRows;
    String definition;
    try {
      if (String.isBlank(key)) {
        throw new ODRest.FieldException(
          'Preview with POST /opendocs/v1/models/{idOrName}/preview.'
        );
      }
      Map<String, Object> body = ODRest.parseBody(req);
      recordId = ODRest.idField(body, 'recordId');
      if (recordId == null) {
        throw new ODRest.FieldException('"recordId" is required.');
      }
      maxRows = intField(body, 'maxRowsPerList');
      definition = definitionField(body);
    } catch (ODRest.FieldException e) {
      badRequest(res, e.getMessage());
      return;
    }
    Document_Data_Model__c m = find(key);
    if (m == null) {
      notFound(res, key);
      return;
    }
    if (definition == null) {
      definition = ODDataModelController.getModel(m.Id).draft?.definition;
    }
    try {
      ODDataModelPreview.Preview p = ODDataModelController.previewData(
        definition,
        recordId,
        maxRows
      );
      List<Object> nodes = new List<Object>();
      for (ODDataModelPreview.NodeRows n : p.nodes) {
        nodes.add(
          new Map<String, Object>{
            'nodeId' => n.nodeId,
            'path' => n.path,
            'rows' => n.rows,
            'truncated' => n.truncated
          }
        );
      }
      List<Object> steps = new List<Object>();
      for (ODDataModelPreview.StepInfo s : p.steps) {
        Map<String, Object> step = new Map<String, Object>{
          'step' => s.step,
          'kind' => s.kind,
          'node' => s.node
        };
        if (s.soql != null) {
          step.put('soql', s.soql);
        }
        steps.add(step);
      }
      ODRest.respond(
        res,
        200,
        new Map<String, Object>{
          'data' => JSON.deserializeUntyped(p.data),
          'nodes' => nodes,
          'steps' => steps,
          'limits' => p.limits,
          'w' => p.warnings
        },
        false
      );
    } catch (Exception e) {
      String message = e.getMessage() == null ? '' : e.getMessage();
      if (message.startsWith(ODDataModelController.MODEL_ERRORS)) {
        ODRest.respond(
          res,
          422,
          new Map<String, Object>{
            'errorCode' => ERR_MODEL_ERRORS,
            'message' => ODDataModelController.MODEL_ERRORS,
            'e' => terse(ODDataModel.validate(definition)).get('e')
          },
          false
        );
      } else if (message.startsWith(ODDataModelPreview.TOO_LARGE)) {
        ODRest.respondError(
          res,
          422,
          ODGenerationService.ERR_DATA_TOO_LARGE,
          message
        );
      } else if (message == ODDataModelPreview.NO_RECORD) {
        ODRest.respondError(
          res,
          404,
          ODGenerationService.ERR_RECORD_NOT_FOUND,
          message
        );
      } else if (message.startsWith(ODDataModelPreview.WRONG_OBJECT)) {
        ODRest.respondError(
          res,
          400,
          ODGenerationService.ERR_WRONG_OBJECT,
          message
        );
      } else {
        respondFailure(res, message);
      }
    }
  }

  /** POST /{idOrName}/publish: publishes the model's draft. */
  private static void publish(RestRequest req, RestResponse res) {
    if (!canSave()) {
      ODRest.respondError(
        res,
        403,
        ODTemplatesRest.ERR_NO_ACCESS,
        NO_SAVE_ACCESS_MESSAGE
      );
      return;
    }
    String rest = rawTail(req);
    String key = rest.endsWith(PUBLISH_SUFFIX)
      ? EncodingUtil.urlDecode(rest.removeEnd(PUBLISH_SUFFIX), 'UTF-8').trim()
      : '';
    Datetime expectedStamp;
    String note;
    try {
      if (String.isBlank(key)) {
        throw new ODRest.FieldException(
          'Publish with POST /opendocs/v1/models/{idOrName}/publish.'
        );
      }
      Map<String, Object> body = ODRest.parseBody(req);
      expectedStamp = ODRest.datetimeField(body, 'expectedStamp');
      note = ODRest.textField(body, 'note');
    } catch (ODRest.FieldException e) {
      badRequest(res, e.getMessage());
      return;
    }
    Document_Data_Model__c m = find(key);
    if (m == null) {
      notFound(res, key);
      return;
    }
    List<Document_Data_Model_Version__c> drafts = [
      SELECT Id, Definition__c
      FROM Document_Data_Model_Version__c
      WHERE Data_Model__c = :m.Id AND Status__c = 'Draft'
      WITH USER_MODE
      ORDER BY Version_Number__c DESC
      LIMIT 1
    ];
    if (drafts.isEmpty()) {
      ODRest.respondError(
        res,
        422,
        ODTemplatesRest.ERR_NO_DRAFT,
        'Data model "' +
          m.Name +
          '" has no draft to publish. Save one with PUT first.'
      );
      return;
    }
    Savepoint sp = Database.setSavepoint();
    try {
      ODDataModelController.PublishResult published = ODDataModelController.publish(
        drafts[0].Id,
        expectedStamp,
        note
      );
      ODRest.respond(
        res,
        200,
        new Map<String, Object>{
          'versionId' => published.versionId,
          'version' => published.versionNumber,
          'w' => terse(published.issues).get('w'),
          'dependants' => dependants(published.dependants)
        },
        false
      );
    } catch (Exception e) {
      Database.rollback(sp);
      String message = e.getMessage() == null ? '' : e.getMessage();
      if (message.startsWith(ODDataModelController.MODEL_ERRORS)) {
        ODRest.respond(
          res,
          422,
          new Map<String, Object>{
            'errorCode' => ERR_MODEL_ERRORS,
            'message' => ODDataModelController.MODEL_ERRORS,
            'e' => terse(ODDataModel.validate(drafts[0].Definition__c)).get('e')
          },
          false
        );
      } else {
        respondFailure(res, message);
      }
    }
  }

  // ------------------------------------------------------------------ helpers

  /** Maps a controller error message to its status and code. */
  private static void respondFailure(RestResponse res, String message) {
    String m = message == null ? '' : message;
    if (m.startsWith(ODDataModelController.DRAFT_CONFLICT)) {
      ODRest.respondError(res, 409, ODDataModelController.DRAFT_CONFLICT, m);
    } else if (m.startsWith(ERR_UNSUPPORTED_FORMAT)) {
      ODRest.respondError(res, 422, ERR_UNSUPPORTED_FORMAT, m);
    } else if (m.startsWith(ERR_INVALID_JSON)) {
      ODRest.respondError(res, 422, ERR_INVALID_JSON, m);
    } else {
      badRequest(res, m);
    }
  }

  private static void badRequest(RestResponse res, String message) {
    ODRest.respondError(
      res,
      400,
      ODGenerationService.ERR_INVALID_REQUEST,
      message
    );
  }

  private static void notFound(RestResponse res, String key) {
    ODRest.respondError(
      res,
      404,
      ERR_MODEL_NOT_FOUND,
      'Data model "' + key + '" was not found, or you don\'t have access to it.'
    );
  }

  private static Boolean canRead() {
    return Schema.SObjectType.Document_Data_Model__c.isAccessible() &&
      Schema.SObjectType.Document_Data_Model_Version__c.isAccessible();
  }

  private static Boolean canSave() {
    return Schema.SObjectType.Document_Data_Model__c.isCreateable() &&
      ODDataModelController.canEdit();
  }

  /** The part after /v1/models/, without slashes at either end, not decoded. */
  private static String rawTail(RestRequest req) {
    String uri = req.requestURI == null ? '' : req.requestURI;
    return uri.substringAfter(PATH).removeStart('/').removeEnd('/');
  }

  /** The URL-decoded part after /v1/models/, or '' for the list. */
  private static String tail(RestRequest req) {
    String t = rawTail(req);
    return String.isBlank(t) ? '' : EncodingUtil.urlDecode(t, 'UTF-8').trim();
  }

  /** The model an Id or name (ignoring case) names, in user mode, or null. */
  private static Document_Data_Model__c find(String key) {
    Id id = ODRest.toId(key);
    if (
      id != null &&
      id.getSObjectType() != Document_Data_Model__c.SObjectType
    ) {
      id = null;
    }
    List<Document_Data_Model__c> ms = id != null
      ? [
          SELECT Id, Name, Root_Object__c
          FROM Document_Data_Model__c
          WHERE Id = :id
          WITH USER_MODE
          LIMIT 1
        ]
      : [
          SELECT Id, Name, Root_Object__c
          FROM Document_Data_Model__c
          WHERE Name = :key
          WITH USER_MODE
          ORDER BY LastModifiedDate DESC
          LIMIT 1
        ];
    return ms.isEmpty() ? null : ms[0];
  }

  /** A whole number field, or null when absent; FieldException for anything else. */
  private static Integer intField(Map<String, Object> body, String key) {
    Object v = body.get(key);
    if (v == null) {
      return null;
    }
    if (v instanceof Integer) {
      return (Integer) v;
    }
    throw new ODRest.FieldException('"' + key + '" must be a whole number.');
  }

  /** "definition" as JSON text: a JSON object is serialised, a string is taken as it is. */
  private static String definitionField(Map<String, Object> body) {
    Object v = body.get('definition');
    if (v == null) {
      return null;
    }
    if (v instanceof String) {
      return (String) v;
    }
    if (v instanceof Map<String, Object>) {
      return JSON.serializePretty(v);
    }
    throw new ODRest.FieldException(
      '"definition" must be a JSON object, or a string holding one.'
    );
  }

  /** The definition's "root", or null when it has none or can't be read. */
  private static String rootOf(String definition) {
    try {
      return ODDataModel.parse(definition).root;
    } catch (ODDataModel.ModelException e) {
      return null;
    }
  }

  /** Issues as { e: [[nodeId, message]], w: [[nodeId, message]] }. */
  private static Map<String, Object> terse(List<ODDataModel.Issue> issues) {
    List<Object> e = new List<Object>();
    List<Object> w = new List<Object>();
    if (issues != null) {
      for (ODDataModel.Issue i : issues) {
        List<Object> row = new List<Object>{ i.nodeId, i.message };
        if (i.severity == ODDataModel.SEVERITY_ERROR) {
          e.add(row);
        } else {
          w.add(row);
        }
      }
    }
    return new Map<String, Object>{ 'e' => e, 'w' => w };
  }

  private static List<Object> dependants(
    List<ODDataModelController.Dependant> deps
  ) {
    List<Object> out = new List<Object>();
    for (ODDataModelController.Dependant d : deps) {
      out.add(
        new Map<String, Object>{
          'templateId' => d.templateId,
          'templateName' => d.templateName,
          'templateVersion' => d.templateVersionNumber,
          'status' => d.status,
          'modelVersion' => d.modelVersionNumber,
          'fieldWarnings' => d.fieldWarnings
        }
      );
    }
    return out;
  }

  private static List<Map<String, Object>> rows(String objectName) {
    List<Map<String, Object>> out = new List<Map<String, Object>>();
    for (
      ODDataModelController.ModelRow r : ODDataModelController.listModels(
        objectName
      )
    ) {
      out.add(
        new Map<String, Object>{
          'id' => r.id,
          'name' => r.name,
          'object' => r.rootObject,
          'version' => r.activeVersionNumber,
          'hasDraft' => r.hasDraft == true,
          'nodes' => r.nodeCount,
          'templates' => r.templateCount
        }
      );
    }
    return out;
  }

  private static Map<String, Object> detail(
    ODDataModelController.ModelDetail d
  ) {
    ODDataModelController.ModelInfo m = d.model;
    ODDataModelController.DraftInfo v = d.draft;
    Object definition;
    if (v != null && String.isNotBlank(v.definition)) {
      try {
        definition = JSON.deserializeUntyped(v.definition);
      } catch (Exception e) {
        definition = null;
      }
    }
    Map<String, Object> out = new Map<String, Object>{
      'id' => m.id,
      'name' => m.name,
      'object' => m.rootObject,
      'description' => m.description,
      'activeVersionId' => m.activeVersionId,
      'activeVersion' => m.activeVersionNumber,
      'canEdit' => m.canEdit == true,
      'versionId' => v?.id,
      'versionNumber' => v?.versionNumber,
      'status' => v?.status,
      'stamp' => v?.stamp,
      'definition' => definition,
      'dependants' => dependants(d.dependants)
    };
    out.putAll(terse(d.issues));
    return out;
  }
}
