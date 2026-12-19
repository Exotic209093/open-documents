/**
 * Data Models controller (Data Models PR 15): list, read, create, duplicate, rename, delete, save
 * a draft (with DRAFT_CONFLICT), validate, preview data, estimate the budget, publish and bind a
 * template to a model. Every query and DML runs in user mode, so object permissions, field-level
 * security and sharing apply: Open Documents User can read models, only Open Documents Admin can
 * change them. See docs/contracts.md, Data models.
 */
public with sharing class ODDataModelController {
  public static final String DRAFT_CONFLICT = ODTemplateController.DRAFT_CONFLICT;
  /** Start of the message when publishing is refused because the definition has errors. */
  public static final String MODEL_ERRORS = 'Fix the data model errors before publishing.';
  public static final String NOT_FOUND = 'Data model not found, or you don\'t have access to it.';
  public static final Integer MAX_DEFINITION = 131072;
  public static final Integer MAX_NOTE = 4000;
  private static final Integer MAX_MODELS = 2000;
  private static final Integer MAX_VERSIONS = 500;
  private static final Integer MAX_DEPENDANTS = 1000;
  /** Dependant template versions whose field warnings publish checks. */
  public static final Integer MAX_CHECKED = 10;

  // ------------------------------------------------------------------ types

  /** One model in the Data Models gallery. */
  public class ModelRow {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String rootObject;
    @AuraEnabled
    public String description;
    @AuraEnabled
    public Id activeVersionId;
    /** The published version's number, or null when the model was never published. */
    @AuraEnabled
    public Integer activeVersionNumber;
    @AuraEnabled
    public Boolean hasDraft = false;
    @AuraEnabled
    public Integer draftVersionNumber;
    /** Nodes in the latest version's definition, or null when it wasn't counted. */
    @AuraEnabled
    public Integer nodeCount;
    /** Templates with a draft or published version bound to any version of the model. */
    @AuraEnabled
    public Integer templateCount = 0;
    @AuraEnabled
    public Datetime lastEdited;
    @AuraEnabled
    public String lastEditedByName;
    @AuraEnabled
    public Id lastEditedById;
  }

  public class ModelInfo {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String rootObject;
    @AuraEnabled
    public String description;
    @AuraEnabled
    public Id activeVersionId;
    @AuraEnabled
    public Integer activeVersionNumber;
    /** True when the user can save drafts and publish (create and edit on model versions). */
    @AuraEnabled
    public Boolean canEdit = false;
  }

  /**
   * The builder's starting definition: the Draft version, or (isDraft false) the latest version
   * with `id` still set, so the builder can show it, and saving creates a new draft.
   */
  public class DraftInfo {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public Integer versionNumber;
    @AuraEnabled
    public String status;
    @AuraEnabled
    public Boolean isDraft = false;
    @AuraEnabled
    public String definition;
    @AuraEnabled
    public Datetime stamp;
  }

  public class VersionRow {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public Integer versionNumber;
    @AuraEnabled
    public String status;
    @AuraEnabled
    public Datetime publishedDate;
    @AuraEnabled
    public String publishedByName;
  }

  /** A template version (Draft or Published) bound to a version of the model. */
  public class Dependant {
    @AuraEnabled
    public Id templateId;
    @AuraEnabled
    public String templateName;
    @AuraEnabled
    public Id templateVersionId;
    @AuraEnabled
    public Integer templateVersionNumber;
    @AuraEnabled
    public String status;
    @AuraEnabled
    public Id modelVersionId;
    @AuraEnabled
    public Integer modelVersionNumber;
    /**
     * publish only: the field warnings this template version would have with the published
     * version (empty for none). Null when it was not checked (beyond MAX_CHECKED versions).
     */
    @AuraEnabled
    public List<String> fieldWarnings;
  }

  public class ModelDetail {
    @AuraEnabled
    public ModelInfo model;
    /** Null when the model has no version. */
    @AuraEnabled
    public DraftInfo draft;
    /** Published and archived versions, newest first. */
    @AuraEnabled
    public List<VersionRow> versions = new List<VersionRow>();
    @AuraEnabled
    public List<Dependant> dependants = new List<Dependant>();
    /** Validation of `draft.definition`. */
    @AuraEnabled
    public List<ODDataModel.Issue> issues = new List<ODDataModel.Issue>();
  }

  public class DraftSaveResult {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public Integer versionNumber;
    @AuraEnabled
    public Datetime stamp;
    @AuraEnabled
    public List<ODDataModel.Issue> issues = new List<ODDataModel.Issue>();
  }

  public class PublishResult {
    @AuraEnabled
    public Id versionId;
    @AuraEnabled
    public Integer versionNumber;
    /** Validation warnings (publishing never blocks on them). */
    @AuraEnabled
    public List<ODDataModel.Issue> issues = new List<ODDataModel.Issue>();
    /** Templates bound to the model. They keep their pinned version until updated and republished. */
    @AuraEnabled
    public List<Dependant> dependants = new List<Dependant>();
  }

  // ------------------------------------------------------------------ reading

  /** Every model the user can read, by name; only those for `rootObject` when it is not blank. */
  @AuraEnabled
  public static List<ModelRow> listModels(String rootObject) {
    try {
      Map<String, Object> binds = new Map<String, Object>();
      String soql =
        'SELECT Id, Name, Root_Object__c, Description__c, Active_Version__c,' +
        ' Active_Version__r.Version_Number__c, LastModifiedDate, LastModifiedById, LastModifiedBy.Name,' +
        ' (SELECT Id, Version_Number__c, Status__c, LastModifiedDate, LastModifiedById, LastModifiedBy.Name' +
        ' FROM Versions__r ORDER BY Version_Number__c DESC LIMIT 1)' +
        ' FROM Document_Data_Model__c';
      if (String.isNotBlank(rootObject)) {
        soql += ' WHERE Root_Object__c = :root';
        binds.put('root', rootObject.trim());
      }
      soql += ' ORDER BY Name LIMIT ' + MAX_MODELS;
      List<ModelRow> out = new List<ModelRow>();
      Map<Id, ModelRow> byLatest = new Map<Id, ModelRow>();
      Map<Id, ModelRow> byId = new Map<Id, ModelRow>();
      for (
        Document_Data_Model__c m : (List<Document_Data_Model__c>) Database.queryWithBinds(
          soql,
          binds,
          AccessLevel.USER_MODE
        )
      ) {
        ModelRow r = new ModelRow();
        r.id = m.Id;
        r.name = m.Name;
        r.rootObject = m.Root_Object__c;
        r.description = m.Description__c;
        r.activeVersionId = m.Active_Version__c;
        r.activeVersionNumber = m.Active_Version__r
          ?.Version_Number__c
          ?.intValue();
        r.lastEdited = m.LastModifiedDate;
        r.lastEditedByName = m.LastModifiedBy?.Name;
        r.lastEditedById = m.LastModifiedById;
        for (Document_Data_Model_Version__c v : m.Versions__r) {
          r.hasDraft = v.Status__c == 'Draft';
          r.draftVersionNumber = r.hasDraft
            ? v.Version_Number__c?.intValue()
            : null;
          byLatest.put(v.Id, r);
          if (v.LastModifiedDate >= r.lastEdited) {
            r.lastEdited = v.LastModifiedDate;
            r.lastEditedByName = v.LastModifiedBy?.Name;
            r.lastEditedById = v.LastModifiedById;
          }
        }
        byId.put(r.id, r);
        out.add(r);
      }
      countNodes(byLatest);
      Map<Id, Integer> counts = templateCounts(byId.keySet());
      for (ModelRow r : out) {
        Integer c = counts.get(r.id);
        r.templateCount = c == null ? 0 : c;
      }
      return out;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Counts the nodes of each latest version, 200 definitions at a time, keeping none of them.
   * Stops (leaving nodeCount null) when half the heap is used.
   */
  private static void countNodes(Map<Id, ModelRow> byLatest) {
    if (byLatest.isEmpty()) {
      return;
    }
    Set<Id> ids = byLatest.keySet();
    for (List<Document_Data_Model_Version__c> chunk : [
      SELECT Id, Definition__c
      FROM Document_Data_Model_Version__c
      WHERE Id IN :ids
      WITH USER_MODE
    ]) {
      for (Document_Data_Model_Version__c v : chunk) {
        if (Limits.getHeapSize() > Limits.getLimitHeapSize() / 2) {
          return;
        }
        try {
          byLatest.get(v.Id).nodeCount = String.isBlank(v.Definition__c)
            ? 0
            : nodeCount(ODDataModel.parse(v.Definition__c).nodes);
        } catch (ODDataModel.ModelException e) {
          byLatest.get(v.Id).nodeCount = null;
        }
      }
    }
  }

  private static Integer nodeCount(List<ODDataModel.Node> nodes) {
    Integer n = 0;
    for (ODDataModel.Node x : nodes) {
      n += 1 + nodeCount(x.nodes);
    }
    return n;
  }

  /** Distinct templates per model with a Draft or Published version bound to it (user mode). */
  private static Map<Id, Integer> templateCounts(Set<Id> modelIds) {
    Map<Id, Integer> out = new Map<Id, Integer>();
    if (modelIds.isEmpty() || !canReadBindings()) {
      return out;
    }
    for (AggregateResult ar : [
      SELECT
        Data_Model_Version__r.Data_Model__c modelId,
        COUNT_DISTINCT(Template__c) n
      FROM Document_Template_Version__c
      WHERE
        Data_Model_Version__r.Data_Model__c IN :modelIds
        AND Status__c IN ('Draft', 'Published')
      WITH USER_MODE
      GROUP BY Data_Model_Version__r.Data_Model__c
    ]) {
      out.put((Id) ar.get('modelId'), (Integer) ar.get('n'));
    }
    return out;
  }

  private static Boolean canReadBindings() {
    return Schema.SObjectType.Document_Template_Version__c.isAccessible() &&
      Schema.SObjectType.Document_Template_Version__c.fields.Data_Model_Version__c.isAccessible();
  }

  /** The model, its draft (or latest version), its versions, its dependants and the draft's issues. */
  @AuraEnabled
  public static ModelDetail getModel(Id modelId) {
    try {
      Document_Data_Model__c m = model(modelId);
      ModelDetail d = new ModelDetail();
      ModelInfo i = new ModelInfo();
      i.id = m.Id;
      i.name = m.Name;
      i.rootObject = m.Root_Object__c;
      i.description = m.Description__c;
      i.activeVersionId = m.Active_Version__c;
      i.activeVersionNumber = m.Active_Version__r
        ?.Version_Number__c
        ?.intValue();
      i.canEdit = canEdit();
      d.model = i;
      Id draftId;
      Id latestId;
      for (Document_Data_Model_Version__c v : [
        SELECT
          Id,
          Version_Number__c,
          Status__c,
          Published_Date__c,
          Published_By__r.Name
        FROM Document_Data_Model_Version__c
        WHERE Data_Model__c = :modelId
        WITH USER_MODE
        ORDER BY Version_Number__c DESC
        LIMIT :MAX_VERSIONS
      ]) {
        latestId = latestId == null ? v.Id : latestId;
        if (v.Status__c == 'Draft') {
          draftId = draftId == null ? v.Id : draftId;
          continue;
        }
        VersionRow vr = new VersionRow();
        vr.id = v.Id;
        vr.versionNumber = v.Version_Number__c?.intValue();
        vr.status = v.Status__c;
        vr.publishedDate = v.Published_Date__c;
        vr.publishedByName = v.Published_By__r?.Name;
        d.versions.add(vr);
      }
      Id shown = draftId != null ? draftId : latestId;
      if (shown != null) {
        Document_Data_Model_Version__c v = [
          SELECT Id, Version_Number__c, Status__c, Definition__c, SystemModstamp
          FROM Document_Data_Model_Version__c
          WHERE Id = :shown
          WITH USER_MODE
        ];
        DraftInfo di = new DraftInfo();
        di.id = v.Id;
        di.versionNumber = v.Version_Number__c?.intValue();
        di.status = v.Status__c;
        di.isDraft = v.Status__c == 'Draft';
        di.definition = v.Definition__c;
        di.stamp = v.SystemModstamp;
        d.draft = di;
        if (String.isNotBlank(v.Definition__c)) {
          d.issues = ODDataModel.validate(v.Definition__c);
        }
      }
      d.dependants = dependants(modelId);
      return d;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** One version's definition (user mode), for viewing, comparing and restoring. */
  @AuraEnabled
  public static DraftInfo getVersion(Id versionId) {
    try {
      List<Document_Data_Model_Version__c> vs = [
        SELECT Id, Version_Number__c, Status__c, Definition__c, SystemModstamp
        FROM Document_Data_Model_Version__c
        WHERE Id = :versionId
        WITH USER_MODE
        LIMIT 1
      ];
      if (vs.isEmpty()) {
        throw new ODException(
          'Version not found, or you don\'t have access to it.'
        );
      }
      DraftInfo di = new DraftInfo();
      di.id = vs[0].Id;
      di.versionNumber = vs[0].Version_Number__c?.intValue();
      di.status = vs[0].Status__c;
      di.isDraft = vs[0].Status__c == 'Draft';
      di.definition = vs[0].Definition__c;
      di.stamp = vs[0].SystemModstamp;
      return di;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** Template versions (Draft or Published) bound to any version of the model, by template name. */
  public static List<Dependant> dependants(Id modelId) {
    List<Dependant> out = new List<Dependant>();
    if (!canReadBindings()) {
      return out;
    }
    for (Document_Template_Version__c v : [
      SELECT
        Id,
        Template__c,
        Template__r.Name,
        Version_Number__c,
        Status__c,
        Data_Model_Version__c,
        Data_Model_Version__r.Version_Number__c
      FROM Document_Template_Version__c
      WHERE
        Data_Model_Version__r.Data_Model__c = :modelId
        AND Status__c IN ('Draft', 'Published')
      WITH USER_MODE
      ORDER BY Template__r.Name, Version_Number__c DESC
      LIMIT :MAX_DEPENDANTS
    ]) {
      Dependant dep = new Dependant();
      dep.templateId = v.Template__c;
      dep.templateName = v.Template__r.Name;
      dep.templateVersionId = v.Id;
      dep.templateVersionNumber = v.Version_Number__c?.intValue();
      dep.status = v.Status__c;
      dep.modelVersionId = v.Data_Model_Version__c;
      dep.modelVersionNumber = v.Data_Model_Version__r
        ?.Version_Number__c
        ?.intValue();
      out.add(dep);
    }
    return out;
  }

  /** Issues of a definition, without saving it (docs/contracts.md, Data models, Validation). */
  @AuraEnabled
  public static List<ODDataModel.Issue> validate(String definition) {
    try {
      return ODDataModel.validate(definition);
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  // ------------------------------------------------------------------ changing

  /**
   * Creates a model and its Draft version 1. The definition is empty, or (fromTemplateId set)
   * made from the fields that template uses (ODDataModelSeed): its draft, live or latest version.
   * `rootObject` may be blank with a template; it then comes from the template. Names are unique
   * (ignoring case). Returns the model Id.
   */
  @AuraEnabled
  public static Id createModel(
    String name,
    String rootObject,
    Id fromTemplateId
  ) {
    Savepoint sp = Database.setSavepoint();
    try {
      String modelName = checkName(name, null);
      String root = String.isBlank(rootObject) ? null : rootObject.trim();
      Map<String, Object> definition;
      if (fromTemplateId != null) {
        TemplateSource src = templateSource(fromTemplateId);
        if (root == null) {
          root = src.rootObject;
        } else if (!root.equalsIgnoreCase(src.rootObject)) {
          throw new ODException(
            'That template is for ' +
              src.rootObject +
              ', not ' +
              root +
              '. Pick a template for the same object.'
          );
        }
        root = readableObject(root);
        definition = ODDataModelSeed.fromPaths(root, src.paths);
      } else {
        root = readableObject(root);
        definition = new Map<String, Object>{
          'format' => ODDataModel.FORMAT,
          'root' => root,
          'nodes' => new List<Object>()
        };
      }
      Document_Data_Model__c m = new Document_Data_Model__c(
        Name = modelName,
        Root_Object__c = root
      );
      Database.insert(m, AccessLevel.USER_MODE);
      Database.insert(
        new Document_Data_Model_Version__c(
          Data_Model__c = m.Id,
          Version_Number__c = 1,
          Status__c = 'Draft',
          Definition__c = JSON.serializePretty(definition)
        ),
        AccessLevel.USER_MODE
      );
      return m.Id;
    } catch (Exception e) {
      Database.rollback(sp);
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Copies a model: its object, description and the definition of its draft, otherwise its live
   * version, otherwise its latest version, as Draft version 1 (without the publish note).
   * A blank name gives "Copy of <name>". Returns the new model Id.
   */
  @AuraEnabled
  public static Id duplicateModel(Id modelId, String name) {
    Savepoint sp = Database.setSavepoint();
    try {
      Document_Data_Model__c s = model(modelId);
      String modelName = checkName(
        String.isBlank(name) ? 'Copy of ' + s.Name : name,
        null
      );
      Id sourceId;
      Id latestId;
      for (Document_Data_Model_Version__c v : [
        SELECT Id, Status__c
        FROM Document_Data_Model_Version__c
        WHERE Data_Model__c = :modelId
        WITH USER_MODE
        ORDER BY Version_Number__c DESC
        LIMIT :MAX_VERSIONS
      ]) {
        latestId = latestId == null ? v.Id : latestId;
        if (v.Status__c == 'Draft' && sourceId == null) {
          sourceId = v.Id;
        }
      }
      if (sourceId == null) {
        sourceId = s.Active_Version__c != null ? s.Active_Version__c : latestId;
      }
      Document_Data_Model__c copy = new Document_Data_Model__c(
        Name = modelName,
        Root_Object__c = s.Root_Object__c,
        Description__c = s.Description__c
      );
      Database.insert(copy, AccessLevel.USER_MODE);
      if (sourceId != null) {
        String definition = [
          SELECT Definition__c
          FROM Document_Data_Model_Version__c
          WHERE Id = :sourceId
          WITH USER_MODE
        ]
        .Definition__c;
        Database.insert(
          new Document_Data_Model_Version__c(
            Data_Model__c = copy.Id,
            Version_Number__c = 1,
            Status__c = 'Draft',
            Definition__c = withoutNotes(definition)
          ),
          AccessLevel.USER_MODE
        );
      }
      return copy.Id;
    } catch (Exception e) {
      Database.rollback(sp);
      throw ODGenerateController.auraError(e);
    }
  }

  /** Renames the model and sets its description (blank clears it). Names are unique, ignoring case. */
  @AuraEnabled
  public static void saveDetails(Id modelId, String name, String description) {
    try {
      Document_Data_Model__c m = model(modelId);
      Database.update(
        new Document_Data_Model__c(
          Id = m.Id,
          Name = checkName(name, m.Id),
          Description__c = String.isBlank(description)
            ? null
            : description.trim()
        ),
        AccessLevel.USER_MODE
      );
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Deletes the model and its versions. Refused while any template version (archived ones too)
   * is bound to one of its versions, naming up to 5 of those templates.
   */
  @AuraEnabled
  public static void deleteModel(Id modelId) {
    try {
      Document_Data_Model__c m = model(modelId);
      List<String> names = new List<String>();
      Set<Id> seen = new Set<Id>();
      // Templates are Public Read/Write and their versions follow them, so every binding that
      // would block the delete (restrict delete) is visible here.
      for (Document_Template_Version__c v : [
        SELECT Template__c
        FROM Document_Template_Version__c
        WHERE Data_Model_Version__r.Data_Model__c = :m.Id
        WITH USER_MODE
        LIMIT 1000
      ]) {
        seen.add(v.Template__c);
      }
      if (!seen.isEmpty()) {
        for (Document_Template__c t : [
          SELECT Name
          FROM Document_Template__c
          WHERE Id IN :seen
          WITH USER_MODE
          ORDER BY Name
          LIMIT 5
        ]) {
          names.add(t.Name);
        }
        throw new ODException(
          seen.size() == 1
            ? 'A template uses this data model' +
              (names.isEmpty() ? '' : ' (' + names[0] + ')') +
              ', so it can\'t be deleted.'
            : seen.size() +
              ' templates use this data model' +
              (names.isEmpty() ? '' : ' (' + String.join(names, ', ') + ')') +
              ', so it can\'t be deleted.'
        );
      }
      Database.delete(m, AccessLevel.USER_MODE);
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Creates or updates the model's Draft version with `definition`. A model has at most one draft.
   * When expectedStamp is not null and the latest version changed since that stamp, saves nothing
   * and throws a DRAFT_CONFLICT error. A definition that can't be read is refused with its code
   * (INVALID_MODEL_JSON, UNSUPPORTED_MODEL_FORMAT) at the start of the message; one with other
   * errors is saved, and the result lists every issue.
   */
  @AuraEnabled
  public static DraftSaveResult saveDraft(
    Id modelId,
    String definition,
    Datetime expectedStamp
  ) {
    try {
      Document_Data_Model__c m = model(modelId);
      checkDefinition(definition, m.Root_Object__c);
      List<Document_Data_Model_Version__c> versions = [
        SELECT
          Id,
          Version_Number__c,
          Status__c,
          SystemModstamp,
          LastModifiedBy.Name
        FROM Document_Data_Model_Version__c
        WHERE Data_Model__c = :modelId
        WITH USER_MODE
        ORDER BY Version_Number__c DESC
        LIMIT 1
      ];
      if (
        expectedStamp != null &&
        !versions.isEmpty() &&
        versions[0].SystemModstamp != expectedStamp
      ) {
        throw conflict(versions[0]);
      }
      Document_Data_Model_Version__c v;
      if (!versions.isEmpty() && versions[0].Status__c == 'Draft') {
        v = new Document_Data_Model_Version__c(
          Id = versions[0].Id,
          Definition__c = definition
        );
        Database.update(v, AccessLevel.USER_MODE);
      } else {
        v = new Document_Data_Model_Version__c(
          Data_Model__c = modelId,
          Version_Number__c = versions.isEmpty() ||
            versions[0].Version_Number__c == null
            ? 1
            : versions[0].Version_Number__c + 1,
          Status__c = 'Draft',
          Definition__c = definition
        );
        Database.insert(v, AccessLevel.USER_MODE);
      }
      Document_Data_Model_Version__c saved = [
        SELECT Id, Version_Number__c, SystemModstamp
        FROM Document_Data_Model_Version__c
        WHERE Id = :v.Id
        WITH USER_MODE
      ];
      DraftSaveResult r = new DraftSaveResult();
      r.id = saved.Id;
      r.versionNumber = saved.Version_Number__c?.intValue();
      r.stamp = saved.SystemModstamp;
      r.issues = ODDataModel.validate(definition);
      return r;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Publishes a Draft version: refuses a definition with errors (MODEL_ERRORS, then up to five
   * messages), stores the note as the definition's `notes` (blank keeps it; over MAX_NOTE
   * characters is refused), archives the model's previous published version, records the date and
   * publisher and makes the version the model's active version. DRAFT_CONFLICT when expectedStamp
   * is not null and the version changed since. Templates keep the version they are pinned to.
   */
  @AuraEnabled
  public static PublishResult publish(
    Id versionId,
    Datetime expectedStamp,
    String note
  ) {
    try {
      String trimmed = String.isBlank(note) ? null : note.trim();
      if (trimmed != null && trimmed.length() > MAX_NOTE) {
        throw new ODException(
          'The publish note is longer than ' + MAX_NOTE + ' characters.'
        );
      }
      List<Document_Data_Model_Version__c> vs = [
        SELECT
          Id,
          Data_Model__c,
          Data_Model__r.Root_Object__c,
          Version_Number__c,
          Status__c,
          Definition__c,
          SystemModstamp,
          LastModifiedBy.Name
        FROM Document_Data_Model_Version__c
        WHERE Id = :versionId
        WITH USER_MODE
        LIMIT 1
      ];
      if (vs.isEmpty()) {
        throw new ODException(
          'Version not found, or you don\'t have access to it.'
        );
      }
      Document_Data_Model_Version__c v = vs[0];
      if (expectedStamp != null && v.SystemModstamp != expectedStamp) {
        throw conflict(v);
      }
      if (v.Status__c != 'Draft') {
        throw new ODException(
          'Version ' +
            v.Version_Number__c?.intValue() +
            ' is already ' +
            v.Status__c.toLowerCase() +
            '. Only a draft can be published.'
        );
      }
      String definition = v.Definition__c;
      checkDefinition(definition, v.Data_Model__r.Root_Object__c);
      List<ODDataModel.Issue> issues = ODDataModel.validate(definition);
      if (ODDataModel.hasErrors(issues)) {
        throw new ODException(MODEL_ERRORS + ' ' + errorMessages(issues));
      }
      if (trimmed != null) {
        Map<String, Object> raw = ODDataModel.parse(definition).raw;
        raw.put('notes', trimmed);
        definition = JSON.serializePretty(raw);
        if (definition.length() > MAX_DEFINITION) {
          throw new ODException(
            'The definition with this publish note is longer than 131,072 characters.'
          );
        }
      }
      List<Document_Data_Model_Version__c> changes = new List<Document_Data_Model_Version__c>();
      for (Document_Data_Model_Version__c old : [
        SELECT Id
        FROM Document_Data_Model_Version__c
        WHERE
          Data_Model__c = :v.Data_Model__c
          AND Status__c = 'Published'
          AND Id != :v.Id
        WITH USER_MODE
      ]) {
        changes.add(
          new Document_Data_Model_Version__c(
            Id = old.Id,
            Status__c = 'Archived'
          )
        );
      }
      Document_Data_Model_Version__c published = new Document_Data_Model_Version__c(
        Id = v.Id,
        Status__c = 'Published',
        Published_Date__c = Datetime.now(),
        Published_By__c = UserInfo.getUserId()
      );
      if (trimmed != null) {
        published.Definition__c = definition;
      }
      changes.add(published);
      Database.update(changes, AccessLevel.USER_MODE);
      Database.update(
        new Document_Data_Model__c(
          Id = v.Data_Model__c,
          Active_Version__c = v.Id
        ),
        AccessLevel.USER_MODE
      );
      PublishResult r = new PublishResult();
      r.versionId = v.Id;
      r.versionNumber = v.Version_Number__c?.intValue();
      r.issues = issues;
      r.dependants = dependants(v.Data_Model__c);
      checkDependants(r.dependants, ODDataModel.parse(definition));
      return r;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Sets the field warnings of the first MAX_CHECKED dependants with model `d`. A template version
   * that can't be read or compiled gets its message as its only warning.
   */
  private static void checkDependants(
    List<Dependant> deps,
    ODDataModel.Definition d
  ) {
    Integer checked = 0;
    for (Dependant dep : deps) {
      if (checked == MAX_CHECKED) {
        break;
      }
      checked++;
      try {
        dep.fieldWarnings = ODDataModelPreview.fieldWarnings(
          d,
          dep.templateVersionId
        );
      } catch (Exception e) {
        dep.fieldWarnings = new List<String>{ e.getMessage() };
      }
    }
  }

  // ------------------------------------------------------------------ dry runs

  /**
   * The data `definition` loads for record `recordId`, without saving anything (user mode, so
   * the rows are the caller's own visible data). Lists are cut to `maxRowsPerList` rows per
   * parent row (default 25, at most 200). Each step's SOQL is returned only to users who can
   * edit models. Refused for a definition with errors (MODEL_ERRORS).
   */
  @AuraEnabled
  public static ODDataModelPreview.Preview previewData(
    String definition,
    Id recordId,
    Integer maxRowsPerList
  ) {
    try {
      return ODDataModelPreview.run(
        runnable(definition),
        recordId,
        maxRowsPerList,
        canEdit()
      );
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * The data budget of `definition` for `recordCount` records generated in the foreground (see
   * ODBudget.estimate): for the fields template version `templateVersionId` uses, or (null) the
   * model's own fields.
   */
  @AuraEnabled
  public static ODBudget.Estimate estimate(
    String definition,
    Id templateVersionId,
    Integer recordCount
  ) {
    try {
      return ODDataModelPreview.estimate(
        runnable(definition),
        templateVersionId,
        recordCount
      );
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * The parsed definition, for a dry run: refuses unreadable JSON (its code first), an object
   * the user can't read, and errors (MODEL_ERRORS, then up to five messages).
   */
  private static ODDataModel.Definition runnable(String definition) {
    if (definition != null && definition.length() > MAX_DEFINITION) {
      throw new ODException(
        'The data model definition is longer than 131,072 characters.'
      );
    }
    ODDataModel.Definition d;
    try {
      d = ODDataModel.parse(definition);
    } catch (ODDataModel.ModelException e) {
      throw new ODException(e.code + ': ' + e.getMessage());
    }
    d.root = readableObject(d.root);
    List<ODDataModel.Issue> issues = ODDataModel.validate(definition);
    if (ODDataModel.hasErrors(issues)) {
      throw new ODException(MODEL_ERRORS + ' ' + errorMessages(issues));
    }
    return d;
  }

  /** Up to five error messages of `issues`, joined by spaces. */
  private static String errorMessages(List<ODDataModel.Issue> issues) {
    List<String> msgs = new List<String>();
    for (ODDataModel.Issue i : issues) {
      if (i.severity == ODDataModel.SEVERITY_ERROR && msgs.size() < 5) {
        msgs.add(i.message);
      }
    }
    return String.join(msgs, ' ');
  }

  /**
   * Binds the template's draft to the model's active (published) version, or unbinds it when
   * modelId is null. The model must be for the template's object. A template without a draft
   * gets one, copied from its latest version. Returns the draft version Id.
   */
  @AuraEnabled
  public static Id bindTemplate(Id templateId, Id modelId) {
    Savepoint sp = Database.setSavepoint();
    try {
      List<Document_Template__c> ts = [
        SELECT Id, Name, Locked__c, Root_Object__c, Template_Type__c
        FROM Document_Template__c
        WHERE Id = :templateId
        WITH USER_MODE
        LIMIT 1
      ];
      if (ts.isEmpty()) {
        throw new ODException(
          'Template not found, or you don\'t have access to it.'
        );
      }
      Document_Template__c t = ts[0];
      ODTemplateAccess.checkEditable(t);
      Id modelVersionId;
      if (modelId != null) {
        Document_Data_Model__c m = model(modelId);
        if (
          String.isBlank(t.Root_Object__c) ||
          !t.Root_Object__c.equalsIgnoreCase(m.Root_Object__c)
        ) {
          throw new ODException(
            'Data model "' +
              m.Name +
              '" is for ' +
              m.Root_Object__c +
              ', and this template is for ' +
              (String.isBlank(t.Root_Object__c)
                ? 'no object'
                : t.Root_Object__c) +
              '. Pick a model for the same object.'
          );
        }
        if (m.Active_Version__c == null) {
          throw new ODException(
            'Publish data model "' +
              m.Name +
              '" before binding templates to it.'
          );
        }
        modelVersionId = m.Active_Version__c;
      }
      List<Document_Template_Version__c> latest = [
        SELECT
          Id,
          Status__c,
          Version_Number__c,
          Body_Html__c,
          Css__c,
          Source_Docx_Id__c
        FROM Document_Template_Version__c
        WHERE Template__c = :templateId
        WITH USER_MODE
        ORDER BY Version_Number__c DESC
        LIMIT 1
      ];
      Document_Template_Version__c draft;
      if (!latest.isEmpty() && latest[0].Status__c == 'Draft') {
        draft = new Document_Template_Version__c(
          Id = latest[0].Id,
          Data_Model_Version__c = modelVersionId
        );
        Database.update(draft, AccessLevel.USER_MODE);
      } else {
        Document_Template_Version__c source = latest.isEmpty()
          ? new Document_Template_Version__c()
          : latest[0];
        draft = new Document_Template_Version__c(
          Template__c = templateId,
          Version_Number__c = source.Version_Number__c == null
            ? 1
            : source.Version_Number__c + 1,
          Status__c = 'Draft',
          Body_Html__c = source.Body_Html__c,
          Css__c = source.Css__c,
          Source_Docx_Id__c = source.Source_Docx_Id__c,
          Data_Model_Version__c = modelVersionId
        );
        Database.insert(draft, AccessLevel.USER_MODE);
      }
      return draft.Id;
    } catch (Exception e) {
      Database.rollback(sp);
      throw ODGenerateController.auraError(e);
    }
  }

  // ------------------------------------------------------------------ helpers

  /** True when the user can save and publish model versions (Open Documents Admin). */
  public static Boolean canEdit() {
    return Schema.SObjectType.Document_Data_Model__c.isUpdateable() &&
      Schema.SObjectType.Document_Data_Model_Version__c.isCreateable() &&
      Schema.SObjectType.Document_Data_Model_Version__c.isUpdateable();
  }

  /** The model (user mode); ODException NOT_FOUND when missing or not shared. */
  private static Document_Data_Model__c model(Id modelId) {
    List<Document_Data_Model__c> ms = modelId == null
      ? new List<Document_Data_Model__c>()
      : [
          SELECT
            Id,
            Name,
            Root_Object__c,
            Description__c,
            Active_Version__c,
            Active_Version__r.Version_Number__c
          FROM Document_Data_Model__c
          WHERE Id = :modelId
          WITH USER_MODE
          LIMIT 1
        ];
    if (ms.isEmpty()) {
      throw new ODException(NOT_FOUND);
    }
    return ms[0];
  }

  /** The trimmed name when it is not blank and no other model has it (ignoring case). */
  private static String checkName(String name, Id exceptId) {
    if (String.isBlank(name)) {
      throw new ODException('Give the data model a name.');
    }
    String n = name.trim().left(80);
    // Models are Public Read/Write, so every name is visible in user mode.
    List<Document_Data_Model__c> same = [
      SELECT Id
      FROM Document_Data_Model__c
      WHERE Name = :n AND Id != :exceptId
      WITH USER_MODE
      LIMIT 1
    ];
    if (!same.isEmpty()) {
      throw new ODException(
        'A data model named "' + n + '" already exists. Pick another name.'
      );
    }
    return n;
  }

  /**
   * Refuses a definition that is too long or can't be read (its code starts the message), or
   * whose root is not the model's object.
   */
  private static void checkDefinition(String definition, String rootObject) {
    if (definition != null && definition.length() > MAX_DEFINITION) {
      throw new ODException(
        'The data model definition is longer than 131,072 characters.'
      );
    }
    ODDataModel.Definition d;
    try {
      d = ODDataModel.parse(definition);
    } catch (ODDataModel.ModelException e) {
      throw new ODException(e.code + ': ' + e.getMessage());
    }
    if (String.isNotBlank(d.root) && !d.root.equalsIgnoreCase(rootObject)) {
      throw new ODException(
        'This data model is for ' +
          rootObject +
          ', but the definition\'s "root" is ' +
          d.root +
          '.'
      );
    }
  }

  /** The definition without its publish note (unchanged when it can't be read). */
  private static String withoutNotes(String definition) {
    if (String.isBlank(definition)) {
      return definition;
    }
    try {
      Map<String, Object> raw = ODDataModel.parse(definition).raw;
      if (!raw.containsKey('notes')) {
        return definition;
      }
      raw.remove('notes');
      return JSON.serializePretty(raw);
    } catch (ODDataModel.ModelException e) {
      return definition;
    }
  }

  private static String readableObject(String objectApiName) {
    ODQueryPlanner.ObjectInfo info = ODQueryPlanner.info(objectApiName);
    if (
      info == null ||
      !info.describe.isAccessible() ||
      !info.describe.isQueryable()
    ) {
      throw new ODException(
        'Object "' +
          (objectApiName == null ? '' : objectApiName) +
          '" does not exist or you can\'t read it.'
      );
    }
    return info.name;
  }

  /** A template's object and the field paths of its draft, live or latest version. */
  private class TemplateSource {
    String rootObject;
    Map<String, Set<String>> paths = new Map<String, Set<String>>();
  }

  private static TemplateSource templateSource(Id templateId) {
    List<Document_Template__c> ts = [
      SELECT Id, Root_Object__c, Active_Version__c, File_Name_Pattern__c
      FROM Document_Template__c
      WHERE Id = :templateId
      WITH USER_MODE
      LIMIT 1
    ];
    if (ts.isEmpty() || String.isBlank(ts[0].Root_Object__c)) {
      throw new ODException(
        'Template not found, or you don\'t have access to it.'
      );
    }
    TemplateSource src = new TemplateSource();
    src.rootObject = ts[0].Root_Object__c;
    Id pick;
    Id latestId;
    for (Document_Template_Version__c v : [
      SELECT Id, Status__c
      FROM Document_Template_Version__c
      WHERE Template__c = :templateId
      WITH USER_MODE
      ORDER BY Version_Number__c DESC
      LIMIT 500
    ]) {
      latestId = latestId == null ? v.Id : latestId;
      if (v.Status__c == 'Draft' && pick == null) {
        pick = v.Id;
      }
    }
    pick = pick != null
      ? pick
      : (ts[0].Active_Version__c != null ? ts[0].Active_Version__c : latestId);
    if (pick == null) {
      return src;
    }
    Document_Template_Version__c v = [
      SELECT Body_Html__c, Source_Docx_Id__c
      FROM Document_Template_Version__c
      WHERE Id = :pick
      WITH USER_MODE
    ];
    src.paths = ODDataModelPreview.sourcePaths(
      v.Body_Html__c,
      v.Source_Docx_Id__c,
      ts[0].File_Name_Pattern__c
    );
    return src;
  }

  private static ODException conflict(Document_Data_Model_Version__c v) {
    String who = String.isBlank(v.LastModifiedBy?.Name)
      ? 'Someone'
      : v.LastModifiedBy.Name;
    return new ODException(
      DRAFT_CONFLICT +
        ': ' +
        who +
        ' changed this data model at ' +
        v.SystemModstamp.format() +
        '.'
    );
  }
}
