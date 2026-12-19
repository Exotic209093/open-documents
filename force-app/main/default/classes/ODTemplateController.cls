/**
 * Lightning controller for the Template Studio (odTemplateStudio): templates, drafts,
 * publishing, validation, the field picker, the preview record picker and live preview.
 */
public with sharing class ODTemplateController {
  public static final String STARTER_BODY = '<h1>{{Name}}</h1>\n<p>Generated on {{date $Today}}.</p>';
  /** Start of the error message when a draft changed since the stamp the caller sent (docs/contracts.md, Concurrent edits). */
  public static final String DRAFT_CONFLICT = 'DRAFT_CONFLICT';
  /** How publishVersion's error starts when the template has errors (ODTemplatesRest answers 422). */
  public static final String PUBLISH_ERRORS = 'Fix the template errors before publishing.';
  /** A Word template version without a readable Word file (validateWord, publish). */
  public static final String NO_WORD_FILE = 'This version has no Word file. Upload the Word template first.';
  public static final String NOT_WORD_TEMPLATE = 'This is not a Word template.';
  /** Document_Template_Version__c.Publish_Note__c length. */
  public static final Integer MAX_PUBLISH_NOTE = 4000;
  public static final String PUBLISH_NOTE_TOO_LONG =
    'The publish note is longer than ' +
    MAX_PUBLISH_NOTE +
    ' characters. Shorten it and publish again.';
  /** ODNativeCompat.Warning.source of the publish warnings of a Word template. */
  public static final String WORD_SOURCE = 'docx';
  private static final Integer MAX_BODY = 131072;
  /** Word files above this size can't be sent through a Lightning request. */
  @TestVisible
  private static Integer maxDocxBytes = 3 * 1024 * 1024;
  private static final Set<String> FORMATS = new Set<String>{ 'PDF', 'DOCX' };
  private static final Set<String> PAGE_SIZES = new Set<String>{
    'A4',
    'Letter',
    'Legal',
    'A3'
  };
  private static final Set<String> ORIENTATIONS = new Set<String>{
    'Portrait',
    'Landscape'
  };
  private static final Set<String> RENDERERS = new Set<String>{
    'Auto',
    'In_Browser',
    'Hosted',
    'Native'
  };
  private static final List<String> HIDDEN_SUFFIXES = new List<String>{
    'History',
    'Share',
    'Feed',
    'ChangeEvent',
    '__mdt',
    '__e',
    '__b',
    '__x',
    'Tag',
    '__kav',
    '__ka',
    '__VersionHistory'
  };

  public class TemplateRow {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String rootObject;
    @AuraEnabled
    public String description;
    @AuraEnabled
    public Boolean active;
    @AuraEnabled
    public Integer activeVersionNumber;
    @AuraEnabled
    public Datetime lastModified;
    @AuraEnabled
    public Boolean locked;
    /** False when the template is locked and the user lacks Manage Locked Templates. */
    @AuraEnabled
    public Boolean canEdit;
    @AuraEnabled
    public String requiredPermission;
    /** The latest version (highest Version_Number__c) is a Draft. */
    @AuraEnabled
    public Boolean hasDraft;
    @AuraEnabled
    public Integer draftVersionNumber;
    /** The later of the template's and its latest version's LastModifiedDate; saveThumbnail changes neither. */
    @AuraEnabled
    public Datetime lastEdited;
    @AuraEnabled
    public String lastEditedByName;
    /** The user who made the lastEdited change. */
    @AuraEnabled
    public Id lastEditedById;
    @AuraEnabled
    public String outputFormat;
    /** HTML or Word (ODMergeService.normaliseTemplateType); null when the user can't read the type. */
    @AuraEnabled
    public String templateType;
    @AuraEnabled
    public String pageSize;
    @AuraEnabled
    public String orientation;
    /** ContentVersion Id of the image of the first page (saveThumbnail), or null. */
    @AuraEnabled
    public String thumbnailVersionId;
  }

  public class TemplateInfo {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String rootObject;
    @AuraEnabled
    public String description;
    @AuraEnabled
    public String pageSize;
    @AuraEnabled
    public String orientation;
    @AuraEnabled
    public Decimal marginMm;
    @AuraEnabled
    public String fileNamePattern;
    @AuraEnabled
    public String preferredRenderer;
    @AuraEnabled
    public Boolean active;
    @AuraEnabled
    public Id activeVersionId;
    @AuraEnabled
    public String outputFormat;
    /** HTML or Word; set when the template is created. */
    @AuraEnabled
    public String templateType;
    @AuraEnabled
    public String emailSubject;
    @AuraEnabled
    public String emailBody;
    /** Org-wide address the template's emails come from; blank uses the default. */
    @AuraEnabled
    public String emailFromAddress;
    @AuraEnabled
    public Boolean locked;
    /** Custom permission API names (comma-separated) a user needs to generate from the template. */
    @AuraEnabled
    public String requiredPermission;
    /** False when the template is locked and the user lacks the Manage Locked Templates permission. */
    @AuraEnabled
    public Boolean canEdit;
    /** True when the user can lock and unlock templates and edit locked ones. */
    @AuraEnabled
    public Boolean canManageLocked;
    /** ContentVersion Id of the gallery thumbnail (saveThumbnail), or null. */
    @AuraEnabled
    public String thumbnailVersionId;
  }

  public class DraftInfo {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public Integer versionNumber;
    @AuraEnabled
    public String bodyHtml;
    @AuraEnabled
    public String css;
    /** SystemModstamp of this version: send it back as saveDraft's and publish's expectedStamp. */
    @AuraEnabled
    public Datetime stamp;
    @AuraEnabled
    public String lastModifiedByName;
  }

  /** A field a Word template's tags read: its tag and the list it is read in. */
  public class WordField {
    /** {{Path}} for a field, {{#each Name}} for a list. */
    @AuraEnabled
    public String tag;
    /** The list the tag is in (ODTemplateCompiler context, such as OpportunityLineItems); null at the top. */
    @AuraEnabled
    public String context;
  }

  /** A Word template version's file and the check of its tags, for Template Studio (checkWord). */
  public class WordCheck {
    /** False when the version has no Word file, or its File can't be read. */
    @AuraEnabled
    public Boolean hasFile;
    /** ContentDocument Id of the file. */
    @AuraEnabled
    public Id contentDocumentId;
    @AuraEnabled
    public String fileName;
    @AuraEnabled
    public Integer fileSize;
    /** ODDocxLint.validateFile of the file; empty when it is valid. */
    @AuraEnabled
    public List<ODDocxLint.Finding> findings;
    /** The fields and lists the tags read, in context then path order; empty when a finding is an error. */
    @AuraEnabled
    public List<WordField> fields;
  }

  /** What saveDraft saved: the Draft version and its new stamp. */
  public class DraftSaveResult {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public Integer versionNumber;
    @AuraEnabled
    public Datetime stamp;
  }

  /** One version's content, for viewing, comparing and restoring. */
  public class VersionDetail {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public Integer versionNumber;
    @AuraEnabled
    public String status;
    @AuraEnabled
    public String bodyHtml;
    @AuraEnabled
    public String css;
    @AuraEnabled
    public Datetime publishedDate;
    @AuraEnabled
    public String lastModifiedByName;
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
    /** Publish_Note__c, or null when the user can't read the field. */
    @AuraEnabled
    public String publishNote;
  }

  public class TemplateDetail {
    @AuraEnabled
    public TemplateInfo template;
    @AuraEnabled
    public DraftInfo draft;
    @AuraEnabled
    public List<VersionRow> versions = new List<VersionRow>();
    /** The data model the draft (or, with no draft, the latest version) is bound to, or null. */
    @AuraEnabled
    public ODDataModel.Binding dataModel;
  }

  public class ValidationResult {
    @AuraEnabled
    public Boolean valid;
    @AuraEnabled
    public List<ODTemplateCompiler.TemplateError> errors = new List<ODTemplateCompiler.TemplateError>();
    /** Constructs the native renderer cannot draw, with line and column (ODNativeCompat). */
    @AuraEnabled
    public List<ODNativeCompat.Warning> warnings = new List<ODNativeCompat.Warning>();
  }

  /** publishVersion's result: the published version and its field warnings (ODTemplateLint). */
  public class PublishResult {
    @AuraEnabled
    public Id versionId;
    @AuraEnabled
    public List<ODNativeCompat.Warning> warnings = new List<ODNativeCompat.Warning>();
  }

  public class FieldNode {
    @AuraEnabled
    public String apiName;
    @AuraEnabled
    public String label;
    @AuraEnabled
    public String type;
    @AuraEnabled
    public String path;
    @AuraEnabled
    public String referenceTo;
    @AuraEnabled
    public String relationshipName;
    @AuraEnabled
    public Boolean isChild = false;
  }

  public class RecordOption {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public String name;
  }

  public class ObjectOption {
    @AuraEnabled
    public String apiName;
    @AuraEnabled
    public String label;
  }

  // ------------------------------------------------------------------ templates

  /** Document_Template__c fields of a TemplateRow that can be left out when the user can't read them. */
  private static final List<Schema.SObjectField> TEMPLATE_ROW_FIELDS = new List<Schema.SObjectField>{
    Document_Template__c.Root_Object__c,
    Document_Template__c.Description__c,
    Document_Template__c.Active__c,
    Document_Template__c.Active_Version__c,
    Document_Template__c.Locked__c,
    Document_Template__c.Required_Permission__c,
    Document_Template__c.Output_Format__c,
    Document_Template__c.Template_Type__c,
    Document_Template__c.Page_Size__c,
    Document_Template__c.Orientation__c,
    Document_Template__c.Thumbnail_Version_Id__c
  };

  /**
   * Every template the user can read, by name, in one query in user mode: the latest version
   * (highest Version_Number__c, as saveDraft picks it) comes from a subquery. Fields the user
   * can't read are left out of the query and their properties stay null.
   */
  @AuraEnabled
  public static List<TemplateRow> listTemplates() {
    try {
      Set<Schema.SObjectField> readable = new Set<Schema.SObjectField>();
      List<String> fields = new List<String>{
        'Id',
        'Name',
        'LastModifiedDate',
        'LastModifiedById',
        'LastModifiedBy.Name'
      };
      for (Schema.SObjectField f : TEMPLATE_ROW_FIELDS) {
        Schema.DescribeFieldResult d = f.getDescribe();
        if (d.isAccessible()) {
          readable.add(f);
          fields.add(d.getName());
        }
      }
      Boolean versions =
        Schema.SObjectType.Document_Template_Version__c.isAccessible() &&
        Schema.SObjectType.Document_Template_Version__c.fields.Version_Number__c.isAccessible() &&
        Schema.SObjectType.Document_Template_Version__c.fields.Status__c.isAccessible();
      Boolean activeNumber =
        versions && readable.contains(Document_Template__c.Active_Version__c);
      if (activeNumber) {
        fields.add('Active_Version__r.Version_Number__c');
      }
      if (versions) {
        fields.add(
          '(SELECT Version_Number__c, Status__c, LastModifiedDate, LastModifiedById, LastModifiedBy.Name' +
          ' FROM Versions__r ORDER BY Version_Number__c DESC LIMIT 1)'
        );
      }
      // The thumbnail File comes from the same query, so listing stays one query round.
      fields.add(
        '(SELECT ContentDocument.LatestPublishedVersionId FROM ContentDocumentLinks' +
          ' WHERE ContentDocument.Title = :thumbnailTitle' +
          ' AND ContentDocument.FileExtension IN :thumbnailExtensions' +
          ' ORDER BY ContentDocument.ContentModifiedDate DESC, ContentDocumentId DESC LIMIT 1)'
      );
      String soql =
        'SELECT ' +
        String.join(fields, ', ') +
        ' FROM Document_Template__c ORDER BY Name LIMIT 2000';
      List<TemplateRow> out = new List<TemplateRow>();
      for (
        Document_Template__c t : (List<Document_Template__c>) Database.queryWithBinds(
          soql,
          new Map<String, Object>{
            'thumbnailTitle' => THUMBNAIL_TITLE,
            'thumbnailExtensions' => THUMBNAIL_EXTENSIONS
          },
          AccessLevel.USER_MODE
        )
      ) {
        TemplateRow r = new TemplateRow();
        r.id = t.Id;
        r.name = t.Name;
        r.lastModified = t.LastModifiedDate;
        r.lastEdited = t.LastModifiedDate;
        r.lastEditedByName = t.LastModifiedBy?.Name;
        r.lastEditedById = t.LastModifiedById;
        r.rootObject = readable.contains(Document_Template__c.Root_Object__c)
          ? t.Root_Object__c
          : null;
        r.description = readable.contains(Document_Template__c.Description__c)
          ? t.Description__c
          : null;
        r.active = readable.contains(Document_Template__c.Active__c)
          ? t.Active__c
          : null;
        r.locked =
          readable.contains(Document_Template__c.Locked__c) &&
          t.Locked__c == true;
        r.canEdit = !r.locked || ODTemplateAccess.canManageLocked();
        r.requiredPermission = readable.contains(
            Document_Template__c.Required_Permission__c
          )
          ? t.Required_Permission__c
          : null;
        r.outputFormat = readable.contains(
            Document_Template__c.Output_Format__c
          )
          ? ODMergeService.normaliseFormat(t.Output_Format__c)
          : null;
        r.templateType = readable.contains(
            Document_Template__c.Template_Type__c
          )
          ? ODMergeService.normaliseTemplateType(t.Template_Type__c)
          : null;
        r.pageSize = readable.contains(Document_Template__c.Page_Size__c)
          ? t.Page_Size__c
          : null;
        r.orientation = readable.contains(Document_Template__c.Orientation__c)
          ? t.Orientation__c
          : null;
        r.thumbnailVersionId = readable.contains(
            Document_Template__c.Thumbnail_Version_Id__c
          )
          ? t.Thumbnail_Version_Id__c
          : null;
        for (ContentDocumentLink l : t.ContentDocumentLinks) {
          r.thumbnailVersionId = l.ContentDocument.LatestPublishedVersionId;
        }
        r.hasDraft = false;
        if (activeNumber) {
          r.activeVersionNumber = t.Active_Version__r
            ?.Version_Number__c
            ?.intValue();
        }
        if (versions) {
          for (Document_Template_Version__c v : t.Versions__r) {
            r.hasDraft = v.Status__c == 'Draft';
            r.draftVersionNumber = r.hasDraft
              ? v.Version_Number__c?.intValue()
              : null;
            // Publishing updates the version and the template together; the version wins a tie.
            if (v.LastModifiedDate >= r.lastEdited) {
              r.lastEdited = v.LastModifiedDate;
              r.lastEditedByName = v.LastModifiedBy?.Name;
              r.lastEditedById = v.LastModifiedById;
            }
          }
        }
        out.add(r);
      }
      return out;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Publish notes of a template's versions (user mode), by version Id. Empty when the user can't
   * read Publish_Note__c, so getTemplate still works without it.
   */
  private static Map<Id, String> publishNotes(Id templateId) {
    Map<Id, String> notes = new Map<Id, String>();
    if (
      !Schema.sObjectType.Document_Template_Version__c.fields.Publish_Note__c.isAccessible()
    ) {
      return notes;
    }
    for (Document_Template_Version__c v : [
      SELECT Id, Publish_Note__c
      FROM Document_Template_Version__c
      WHERE Template__c = :templateId AND Status__c != 'Draft'
      WITH USER_MODE
      LIMIT 500
    ]) {
      if (String.isNotBlank(v.Publish_Note__c)) {
        notes.put(v.Id, v.Publish_Note__c);
      }
    }
    return notes;
  }

  @AuraEnabled
  public static TemplateDetail getTemplate(Id templateId) {
    try {
      List<Document_Template__c> ts = [
        SELECT
          Id,
          Name,
          Root_Object__c,
          Description__c,
          Page_Size__c,
          Orientation__c,
          Margin_mm__c,
          File_Name_Pattern__c,
          Preferred_Renderer__c,
          Active__c,
          Active_Version__c,
          Output_Format__c,
          Template_Type__c,
          Email_Subject__c,
          Email_Body__c,
          Email_From_Address__c,
          Locked__c,
          Required_Permission__c,
          Thumbnail_Version_Id__c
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
      TemplateDetail d = new TemplateDetail();
      TemplateInfo i = new TemplateInfo();
      i.id = t.Id;
      i.name = t.Name;
      i.rootObject = t.Root_Object__c;
      i.description = t.Description__c;
      i.pageSize = t.Page_Size__c;
      i.orientation = t.Orientation__c;
      i.marginMm = t.Margin_mm__c;
      i.fileNamePattern = t.File_Name_Pattern__c;
      i.preferredRenderer = t.Preferred_Renderer__c;
      i.active = t.Active__c;
      i.activeVersionId = t.Active_Version__c;
      i.outputFormat = ODMergeService.normaliseFormat(t.Output_Format__c);
      i.templateType = ODMergeService.normaliseTemplateType(t.Template_Type__c);
      i.emailSubject = t.Email_Subject__c;
      i.emailBody = t.Email_Body__c;
      i.emailFromAddress = t.Email_From_Address__c;
      i.locked = t.Locked__c == true;
      i.requiredPermission = t.Required_Permission__c;
      i.canEdit = ODTemplateAccess.canEdit(t);
      i.canManageLocked = ODTemplateAccess.canManageLocked();
      ContentDocument thumb = thumbnailDocuments(new Set<Id>{ t.Id }).get(t.Id);
      // The field is only a fallback for older thumbnails, and only while its File still exists, so
      // the Studio captures a new thumbnail when that File was deleted.
      i.thumbnailVersionId = thumb != null
        ? thumb.LatestPublishedVersionId
        : thumbnailDocument(t.Thumbnail_Version_Id__c) != null
            ? t.Thumbnail_Version_Id__c
            : null;
      d.template = i;
      // List versions without their bodies (up to 128 KB each), then load one body.
      Id draftId;
      Id latestId;
      for (Document_Template_Version__c v : [
        SELECT Id, Version_Number__c, Status__c, Published_Date__c
        FROM Document_Template_Version__c
        WHERE Template__c = :templateId
        WITH USER_MODE
        ORDER BY Version_Number__c DESC
        LIMIT 500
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
        d.versions.add(vr);
      }
      Map<Id, String> notes = publishNotes(templateId);
      for (VersionRow vr : d.versions) {
        vr.publishNote = notes.get(vr.id);
      }
      d.draft = draftInfo(
        draftId != null ? draftId : latestId,
        draftId != null
      );
      d.dataModel = ODDataModel.binding(draftId != null ? draftId : latestId);
      return d;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  @AuraEnabled
  public static Id createTemplate(
    String name,
    String rootObject,
    String pageSize,
    String orientation
  ) {
    try {
      if (String.isBlank(name)) {
        throw new ODException('Give the template a name.');
      }
      String objectName = readableObject(rootObject);
      Document_Template__c t = new Document_Template__c(
        Name = name.trim().left(80),
        Root_Object__c = objectName,
        Page_Size__c = PAGE_SIZES.contains(pageSize) ? pageSize : 'A4',
        Orientation__c = ORIENTATIONS.contains(orientation)
          ? orientation
          : 'Portrait',
        Margin_mm__c = 20,
        Preferred_Renderer__c = 'Auto',
        Active__c = true
      );
      Database.insert(t, AccessLevel.USER_MODE);
      Document_Template_Version__c v = new Document_Template_Version__c(
        Template__c = t.Id,
        Version_Number__c = 1,
        Status__c = 'Draft',
        Body_Html__c = STARTER_BODY,
        Css__c = 'body { font-family: sans-serif; font-size: 11pt; }\n'
      );
      Database.insert(v, AccessLevel.USER_MODE);
      return t.Id;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Creates a Word template (Template_Type__c Word, Output_Format__c DOCX) for `rootObject` with a
   * Draft version 1 whose Word file is `base64Docx` (saveSourceDocx, which refuses a file that is
   * unsafe to open). When the file is refused nothing is kept and the server's reason is thrown.
   * Runs in user mode. Returns the new template Id.
   */
  @AuraEnabled
  public static Id createWordTemplate(
    String name,
    String rootObject,
    String fileName,
    String base64Docx
  ) {
    Savepoint sp = Database.setSavepoint();
    try {
      if (String.isBlank(name)) {
        throw new ODException('Give the template a name.');
      }
      if (String.isBlank(base64Docx)) {
        throw new ODException('Choose a Word document (.docx).');
      }
      String objectName = readableObject(rootObject);
      Document_Template__c t = new Document_Template__c(
        Name = name.trim().left(80),
        Root_Object__c = objectName,
        Template_Type__c = ODMergeService.TEMPLATE_TYPE_WORD,
        Output_Format__c = ODMergeService.FORMAT_DOCX,
        Page_Size__c = 'A4',
        Orientation__c = 'Portrait',
        Margin_mm__c = 20,
        Preferred_Renderer__c = 'Auto',
        Active__c = true
      );
      Database.insert(t, AccessLevel.USER_MODE);
      Document_Template_Version__c v = new Document_Template_Version__c(
        Template__c = t.Id,
        Version_Number__c = 1,
        Status__c = 'Draft'
      );
      Database.insert(v, AccessLevel.USER_MODE);
      saveSourceDocx(v.Id, fileName, base64Docx);
      return t.Id;
    } catch (Exception e) {
      Database.rollback(sp);
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Copies a template: its settings (the copy is inactive and unlocked) and one Draft version
   * from the source's draft, otherwise its live version, otherwise its latest version. A source
   * with no versions gives a copy with none. Runs in user mode. Returns the new template Id.
   */
  @AuraEnabled
  public static Id duplicateTemplate(Id templateId, String name) {
    Savepoint sp = Database.setSavepoint();
    try {
      List<Document_Template__c> ts = [
        SELECT
          Name,
          Root_Object__c,
          Description__c,
          Page_Size__c,
          Orientation__c,
          Margin_mm__c,
          File_Name_Pattern__c,
          Preferred_Renderer__c,
          Output_Format__c,
          Email_Subject__c,
          Email_Body__c,
          Email_From_Address__c,
          Required_Permission__c,
          Template_Type__c,
          Active_Version__c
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
      Document_Template__c s = ts[0];
      String copyName = String.isBlank(name)
        ? 'Copy of ' + s.Name
        : name.trim();
      Document_Template__c t = new Document_Template__c(
        Name = copyName.left(80),
        Root_Object__c = s.Root_Object__c,
        Description__c = s.Description__c,
        Page_Size__c = s.Page_Size__c,
        Orientation__c = s.Orientation__c,
        Margin_mm__c = s.Margin_mm__c,
        File_Name_Pattern__c = s.File_Name_Pattern__c,
        Preferred_Renderer__c = s.Preferred_Renderer__c,
        Output_Format__c = s.Output_Format__c,
        Email_Subject__c = s.Email_Subject__c,
        Email_Body__c = s.Email_Body__c,
        Email_From_Address__c = s.Email_From_Address__c,
        Required_Permission__c = s.Required_Permission__c,
        Active__c = false,
        Locked__c = false
      );
      // The type can't change after insert, so a copy of a content block is a block too.
      if (ODContentBlocks.isBlock(s.Template_Type__c)) {
        t.Template_Type__c = s.Template_Type__c;
      }
      Database.insert(t, AccessLevel.USER_MODE);
      // Pick the version without loading every body (up to 128 KB each), then load one.
      Id draftId;
      Id liveId;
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
        if (v.Status__c == 'Draft' && draftId == null) {
          draftId = v.Id;
        }
        if (v.Id == s.Active_Version__c) {
          liveId = v.Id;
        }
      }
      Id sourceVersionId = draftId != null
        ? draftId
        : (liveId != null ? liveId : latestId);
      if (sourceVersionId != null) {
        Document_Template_Version__c sv = [
          SELECT Body_Html__c, Css__c
          FROM Document_Template_Version__c
          WHERE Id = :sourceVersionId
          WITH USER_MODE
        ];
        Database.insert(
          new Document_Template_Version__c(
            Template__c = t.Id,
            Version_Number__c = 1,
            Status__c = 'Draft',
            Body_Html__c = sv.Body_Html__c,
            Css__c = sv.Css__c
          ),
          AccessLevel.USER_MODE
        );
      }
      return t.Id;
    } catch (Exception e) {
      Database.rollback(sp);
      throw ODGenerateController.auraError(e);
    }
  }

  /** The template file (ODTemplateTransfer) for the templates, as JSON. */
  @AuraEnabled
  public static String exportTemplates(List<Id> templateIds) {
    try {
      return ODTemplateTransfer.exportTemplates(templateIds);
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** Creates a template with a Draft version for every valid entry of a template file. */
  @AuraEnabled
  public static ODTemplateTransfer.ImportResult importTemplates(String json) {
    try {
      return ODTemplateTransfer.importTemplates(json);
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** Saves the draft without a concurrency check. For Apex callers; returns the Draft version Id. */
  public static Id saveDraft(Id templateId, String bodyHtml, String css) {
    return saveDraft(templateId, bodyHtml, css, null).id;
  }

  /**
   * Creates or updates the Draft version. When expectedStamp is not null and the template's latest
   * version changed since that stamp, saves nothing and throws a DRAFT_CONFLICT error.
   */
  @AuraEnabled
  public static DraftSaveResult saveDraft(
    Id templateId,
    String bodyHtml,
    String css,
    Datetime expectedStamp
  ) {
    try {
      if (bodyHtml != null && bodyHtml.length() > MAX_BODY) {
        throw new ODException(
          'The template HTML is longer than 131,072 characters.'
        );
      }
      if (css != null && css.length() > MAX_BODY) {
        throw new ODException('The CSS is longer than 131,072 characters.');
      }
      Document_Template__c tpl = editableTemplate(templateId);
      ODTemplateAccess.checkEditable(tpl);
      // A Word template's content is its Word file (saveSourceDocx); HTML and CSS are not stored.
      if (isWord(tpl)) {
        bodyHtml = null;
        css = null;
      }
      List<Document_Template_Version__c> versions = [
        SELECT
          Id,
          Version_Number__c,
          Status__c,
          SystemModstamp,
          LastModifiedBy.Name
        FROM Document_Template_Version__c
        WHERE Template__c = :templateId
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
      Document_Template_Version__c v;
      if (!versions.isEmpty() && versions[0].Status__c == 'Draft') {
        v = new Document_Template_Version__c(Id = versions[0].Id);
        if (!isWord(tpl)) {
          v.Body_Html__c = bodyHtml;
          v.Css__c = css;
        }
        Database.update(v, AccessLevel.USER_MODE);
      } else {
        Decimal next = versions.isEmpty() ||
          versions[0].Version_Number__c == null
          ? 1
          : versions[0].Version_Number__c + 1;
        v = new Document_Template_Version__c(
          Template__c = templateId,
          Version_Number__c = next,
          Status__c = 'Draft',
          Body_Html__c = bodyHtml,
          Css__c = css
        );
        Database.insert(v, AccessLevel.USER_MODE);
      }
      Document_Template_Version__c saved = [
        SELECT Id, Version_Number__c, SystemModstamp
        FROM Document_Template_Version__c
        WHERE Id = :v.Id
        WITH USER_MODE
      ];
      DraftSaveResult r = new DraftSaveResult();
      r.id = saved.Id;
      r.versionNumber = saved.Version_Number__c?.intValue();
      r.stamp = saved.SystemModstamp;
      return r;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** Publishes without a concurrency check. For Apex callers. */
  public static Id publish(Id versionId) {
    return publishVersion(versionId, null).versionId;
  }

  /**
   * Validates, publishes, archives the previous published version, activates and caches the query plan.
   * When expectedStamp is not null and the version changed since that stamp, throws a DRAFT_CONFLICT error.
   */
  @AuraEnabled
  public static Id publish(Id versionId, Datetime expectedStamp) {
    return publishVersion(versionId, expectedStamp).versionId;
  }

  /** As publish without a concurrency check, returning the field warnings too. For Apex callers. */
  public static PublishResult publishVersion(Id versionId) {
    return publishVersion(versionId, null);
  }

  /**
   * As publish(versionId, expectedStamp), and also returns the field warnings of the published
   * version (they never block). The REST API uses this one.
   */
  @AuraEnabled
  public static PublishResult publishVersion(
    Id versionId,
    Datetime expectedStamp
  ) {
    return publishReviewed(versionId, expectedStamp, null, false);
  }

  /**
   * As publishVersion, and also stores the publish note (trimmed; blank leaves Publish_Note__c
   * empty; over MAX_PUBLISH_NOTE characters is refused) and, when makeActive is true, sets the
   * template's Active__c, in the same user-mode updates. Template Studio's publish review uses this.
   */
  @AuraEnabled
  public static PublishResult publishReviewed(
    Id versionId,
    Datetime expectedStamp,
    String note,
    Boolean makeActive
  ) {
    try {
      String trimmed = String.isBlank(note) ? null : note.trim();
      if (trimmed != null && trimmed.length() > MAX_PUBLISH_NOTE) {
        throw new ODException(PUBLISH_NOTE_TOO_LONG);
      }
      PublishOptions options = new PublishOptions();
      options.note = trimmed;
      options.makeActive = makeActive == true;
      List<Document_Template_Version__c> vs = [
        SELECT
          Id,
          Template__c,
          Body_Html__c,
          Status__c,
          SystemModstamp,
          LastModifiedBy.Name,
          Template__r.Name,
          Template__r.Locked__c,
          Template__r.Root_Object__c,
          Template__r.Template_Type__c,
          Template__r.File_Name_Pattern__c,
          Source_Docx_Id__c,
          Data_Model_Version__c
        FROM Document_Template_Version__c
        WHERE Id = :versionId
        WITH USER_MODE
        LIMIT 1
      ];
      if (vs.isEmpty()) {
        throw new ODException(
          'Version not found, or you don\'t have access to it.'
        );
      }
      Document_Template_Version__c v = vs[0];
      ODTemplateAccess.checkEditable(v.Template__r);
      // The bound data model version is pinned: the plan is compiled from it (docs/contracts.md,
      // Data models). A content block has no root object, so no model.
      options.model = String.isBlank(v.Template__r.Root_Object__c)
        ? null
        : ODDataModel.forPublish(
            v.Data_Model_Version__c,
            v.Template__r.Root_Object__c
          );
      if (expectedStamp != null && v.SystemModstamp != expectedStamp) {
        throw conflict(v);
      }
      if (isWord(v.Template__r)) {
        return publishWord(v, options);
      }
      ODTemplateCompiler.Template body = ODTemplateCompiler.compile(
        v.Body_Html__c
      );
      // Helper arguments of the wrong kind block publishing too, but not merging.
      List<ODTemplateCompiler.TemplateError> problems = new List<ODTemplateCompiler.TemplateError>(
        body.errors
      );
      problems.addAll(body.lint);
      ODContentBlocks.Expansion ex = ODContentBlocks.expand(
        v.Body_Html__c,
        body,
        blockName(v.Template__r)
      );
      problems.addAll(ex.errors);
      if (!problems.isEmpty()) {
        List<String> msgs = new List<String>();
        for (Integer i = 0; i < Math.min(5, problems.size()); i++) {
          msgs.add(problems[i].toString());
        }
        throw new ODException(PUBLISH_ERRORS + ' ' + String.join(msgs, ' '));
      }
      Map<String, Set<String>> paths = body.collectFieldPaths();
      addFileNamePaths(paths, v.Template__r.File_Name_Pattern__c);
      // A content block has no root object and no query plan of its own.
      ODQueryPlanner.Plan plan = String.isBlank(v.Template__r.Root_Object__c)
        ? null
        : ODQueryPlanner.plan(
            v.Template__r.Root_Object__c,
            paths,
            options.model
          );

      markPublished(v, plan, options);
      PublishResult result = new PublishResult();
      result.versionId = v.Id;
      result.warnings = ODTemplateLint.fieldWarnings(
        v.Body_Html__c,
        body,
        plan
      );
      if (!ex.versions.isEmpty()) {
        result.warnings.addAll(
          onlyInBlocks(
            ODTemplateLint.fieldWarnings(ex.body, v.Template__r.Root_Object__c),
            result.warnings
          )
        );
      }
      return result;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** Adds the field paths of the file name pattern (blank: the default) when it compiles. */
  private static void addFileNamePaths(
    Map<String, Set<String>> paths,
    String pattern
  ) {
    ODTemplateCompiler.Template fileTpl = ODTemplateCompiler.compile(
      String.isBlank(pattern)
        ? ODMergeService.DEFAULT_FILE_NAME_PATTERN
        : pattern
    );
    if (fileTpl.isValid()) {
      if (!paths.containsKey('')) {
        paths.put('', new Set<String>());
      }
      paths.get('').addAll(fileTpl.collectFieldPaths().get(''));
    }
  }

  /** The publish review's choices: the note (trimmed, or null) and whether to make the template active. */
  private class PublishOptions {
    String note;
    Boolean makeActive = false;
    // The definition of the pinned data model version, or null.
    ODDataModel.Definition model;
  }

  /**
   * Archives the template's other published versions, publishes `v` with the query plan and the
   * note, records the publisher and makes `v` the template's active version, activating the
   * template when asked (user mode).
   */
  private static void markPublished(
    Document_Template_Version__c v,
    ODQueryPlanner.Plan plan,
    PublishOptions options
  ) {
    List<Document_Template_Version__c> changes = new List<Document_Template_Version__c>();
    for (Document_Template_Version__c old : [
      SELECT Id
      FROM Document_Template_Version__c
      WHERE
        Template__c = :v.Template__c
        AND Status__c = 'Published'
        AND Id != :v.Id
      WITH USER_MODE
    ]) {
      changes.add(
        new Document_Template_Version__c(Id = old.Id, Status__c = 'Archived')
      );
    }
    Document_Template_Version__c published = new Document_Template_Version__c(
      Id = v.Id,
      Status__c = 'Published',
      Published_Date__c = Datetime.now(),
      Query_Tree__c = plan == null ? null : JSON.serialize(plan)
    );
    // Only set when given, so publishing without a note needs no access to the field.
    if (options.note != null) {
      published.Publish_Note__c = options.note;
    }
    changes.add(published);
    Database.update(changes, AccessLevel.USER_MODE);
    recordPublisher(new Set<Id>{ v.Id });
    Document_Template__c template = new Document_Template__c(
      Id = v.Template__c,
      Active_Version__c = v.Id
    );
    if (options.makeActive) {
      template.Active__c = true;
    }
    Database.update(template, AccessLevel.USER_MODE);
  }

  /** True for a Word template (Template_Type__c Word). */
  private static Boolean isWord(Document_Template__c t) {
    return t != null &&
      ODMergeService.normaliseTemplateType(t.Template_Type__c) ==
      ODMergeService.TEMPLATE_TYPE_WORD;
  }

  /**
   * The version's Word file (Source_Docx_Id__c, user mode). Throws ODException when there is none or
   * the user can't read it.
   */
  private static Blob wordFile(Document_Template_Version__c v) {
    Id docId = ODDocxMerge.toDocumentId(v.Source_Docx_Id__c);
    Blob docx = docId == null
      ? null
      : ODDocxMerge.loadFiles(new Set<String>{ docId }).get(docId);
    if (docx == null) {
      throw new ODException(NO_WORD_FILE);
    }
    return docx;
  }

  /**
   * Publishes a Word template version: refuses when it has no Word file or the file has an error
   * finding (ODDocxLint.validateFile), and stores the query plan of the file's tags and the file name
   * pattern. The warning findings are returned as the publish warnings.
   */
  private static PublishResult publishWord(
    Document_Template_Version__c v,
    PublishOptions options
  ) {
    String root = v.Template__r.Root_Object__c;
    Blob docx = wordFile(v);
    List<ODDocxLint.Finding> findings = ODDocxLint.validateFile(docx, root);
    if (ODDocxLint.hasErrors(findings)) {
      List<String> msgs = new List<String>();
      for (ODDocxLint.Finding f : findings) {
        if (f.severity == ODDocxPackage.SEVERITY_ERROR && msgs.size() < 5) {
          msgs.add(ODDocxLint.describe(f));
        }
      }
      throw new ODException(PUBLISH_ERRORS + ' ' + String.join(msgs, ' '));
    }
    Map<String, Set<String>> paths = ODDocxMerge.fieldPaths(docx);
    addFileNamePaths(paths, v.Template__r.File_Name_Pattern__c);
    ODQueryPlanner.Plan plan = String.isBlank(root)
      ? null
      : ODQueryPlanner.plan(root, paths, options.model);
    markPublished(v, plan, options);
    PublishResult result = new PublishResult();
    result.versionId = v.Id;
    for (ODDocxLint.Finding f : findings) {
      result.warnings.add(
        new ODNativeCompat.Warning(
          f.code,
          ODDocxLint.describe(f),
          WORD_SOURCE,
          f.severity
        )
      );
    }
    return result;
  }

  /**
   * Validates a Word template version's file without publishing it: ODDocxLint.validateFile with the
   * template's root object. Empty when the file is valid. Throws when the version is missing or not
   * visible, the template is not a Word template, or the version has no Word file.
   */
  @AuraEnabled
  public static List<ODDocxLint.Finding> validateWord(Id versionId) {
    try {
      List<Document_Template_Version__c> vs = [
        SELECT
          Id,
          Source_Docx_Id__c,
          Template__r.Root_Object__c,
          Template__r.Template_Type__c
        FROM Document_Template_Version__c
        WHERE Id = :versionId
        WITH USER_MODE
        LIMIT 1
      ];
      if (vs.isEmpty()) {
        throw new ODException(
          'Version not found, or you don\'t have access to it.'
        );
      }
      if (!isWord(vs[0].Template__r)) {
        throw new ODException(NOT_WORD_TEMPLATE);
      }
      return ODDocxLint.validateFile(
        wordFile(vs[0]),
        vs[0].Template__r.Root_Object__c
      );
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * The Word file of a Word template version and the check of its tags (user mode): the file's
   * ContentDocument Id, name and size, validateWord's findings and, when no finding is an error,
   * the fields and lists the tags read (ODDocxMerge.fieldPaths). A version without a readable file
   * gives hasFile false and no findings. Errors: version not found or not visible, and
   * NOT_WORD_TEMPLATE.
   */
  @AuraEnabled
  public static WordCheck checkWord(Id versionId) {
    try {
      List<Document_Template_Version__c> vs = [
        SELECT
          Id,
          Source_Docx_Id__c,
          Template__r.Root_Object__c,
          Template__r.Template_Type__c
        FROM Document_Template_Version__c
        WHERE Id = :versionId
        WITH USER_MODE
        LIMIT 1
      ];
      if (vs.isEmpty()) {
        throw new ODException(
          'Version not found, or you don\'t have access to it.'
        );
      }
      if (!isWord(vs[0].Template__r)) {
        throw new ODException(NOT_WORD_TEMPLATE);
      }
      WordCheck c = new WordCheck();
      c.hasFile = false;
      c.findings = new List<ODDocxLint.Finding>();
      c.fields = new List<WordField>();
      Id docId = ODDocxMerge.toDocumentId(vs[0].Source_Docx_Id__c);
      Blob docx = docId == null
        ? null
        : ODDocxMerge.loadFiles(new Set<String>{ docId }).get(docId);
      if (docx == null) {
        return c;
      }
      c.hasFile = true;
      c.contentDocumentId = docId;
      for (ContentDocument d : [
        SELECT Title, FileExtension, ContentSize
        FROM ContentDocument
        WHERE Id = :docId
        WITH USER_MODE
      ]) {
        c.fileName =
          d.Title +
          (String.isBlank(d.FileExtension) ? '' : '.' + d.FileExtension);
        c.fileSize = d.ContentSize;
      }
      c.findings = ODDocxLint.validateFile(
        docx,
        vs[0].Template__r.Root_Object__c
      );
      if (!ODDocxLint.hasErrors(c.findings)) {
        c.fields = wordFields(ODDocxMerge.fieldPaths(docx));
      }
      return c;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  // ------------------------------------------------------------------ Word tag sheet (#222)

  /** The static resource holding the tag sheet template (scripts/seed/word-tag-sheet.mjs). */
  private static final String TAG_SHEET_RESOURCE = 'odWordTagSheet';
  /** Columns in each list's table on the sheet (word-tag-sheet.mjs LIST_COLUMN_COUNT). */
  @TestVisible
  private static final Integer TAG_SHEET_COLUMNS = 5;
  /** System fields left out of a list's table: they rarely belong in a document. */
  private static final Set<String> TAG_SHEET_SKIP = new Set<String>{
    'id',
    'isdeleted',
    'createdbyid',
    'createddate',
    'lastmodifiedbyid',
    'lastmodifieddate',
    'systemmodstamp',
    'lastactivitydate',
    'lastvieweddate',
    'lastreferenceddate'
  };
  /** The rules printed on the sheet, in order. */
  @TestVisible
  private static final List<String> TAG_SHEET_RULES = new List<String>{
    'Paste a tag as text, or type it. The value takes the formatting of the tag\'s first character, so a bold {{Name}} prints a bold name.',
    'Format a value with a helper: {{date CreatedDate "d MMMM yyyy"}}, {{currency Amount}}, {{number Quantity 2}}.',
    'To repeat a table row once per record in a list, put {{#each List}} at the start of the row\'s first cell and {{/each}} at the end of its last cell. The tables under Lists are ready to copy.',
    'Block tags such as {{#if Field}}, {{else}} and {{/if}} on a line of their own show or hide the paragraphs between them, and leave no empty line.',
    'To fill a picture from Files, insert any picture and set its alt text to {{image Field}}. It is replaced in the same box.'
  };

  /**
   * A Word file listing the tags for `rootObject` (#222), as base64: every field the user can read
   * with its tag (and each lookup's name, such as {{Account.Name}}), the child lists the user can
   * read as ready-made tables of up to five fields, and the rules for tags in Word. The odWordTagSheet
   * template is filled with ODDocxMerge from describe data; every tag on the sheet is a merged value,
   * so none is merged itself. Errors: blank, dotted, unknown or unreadable object; resource missing.
   */
  @AuraEnabled
  public static String tagSheet(String rootObject) {
    try {
      if (String.isBlank(rootObject) || rootObject.contains('.')) {
        throw new ODException('Choose an object.');
      }
      ODQueryPlanner.ObjectInfo info = describeTarget(rootObject).info;
      ODDocxMerge.Prepared p = ODDocxMerge.prepare(
        tagSheetFile(),
        info.name,
        null,
        null,
        null
      );
      // The data is not a record: it goes in under a placeholder key, which render only looks up.
      Id key = UserInfo.getUserId();
      ODDataResolver.Result data = new ODDataResolver.Result();
      data.records.put(key, tagSheetData(info));
      return EncodingUtil.base64Encode(
        ODDocxMerge.render(p, data, key, null).docx
      );
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  private static Blob tagSheetFile() {
    List<StaticResource> rs = [
      SELECT Body, NamespacePrefix
      FROM StaticResource
      WHERE Name = :TAG_SHEET_RESOURCE
      WITH USER_MODE
      ORDER BY NamespacePrefix NULLS LAST
      LIMIT 5
    ];
    if (rs.isEmpty()) {
      throw new ODException(
        'The Word tag sheet (odWordTagSheet) is not installed.'
      );
    }
    String ns = ODTemplateController.class.getName().contains('.')
      ? ODTemplateController.class.getName().substringBefore('.')
      : null;
    StaticResource chosen = rs[0];
    for (StaticResource r : rs) {
      if (r.NamespacePrefix == ns) {
        chosen = r;
      }
    }
    return chosen.Body;
  }

  @TestVisible
  private static Map<String, Object> tagSheetData(
    ODQueryPlanner.ObjectInfo info
  ) {
    List<Object> fields = new List<Object>();
    List<Object> lists = new List<Object>();
    for (FieldNode n : describeNodes(info, '')) {
      if (n.isChild) {
        lists.add(tagSheetList(n));
        continue;
      }
      fields.add(tagSheetRow(n.label, n.apiName));
      if (n.relationshipName != null) {
        ODQueryPlanner.ObjectInfo target = ODQueryPlanner.info(n.referenceTo);
        Schema.DescribeFieldResult name = target == null
          ? null
          : nameField(target);
        if (name != null) {
          fields.add(
            tagSheetRow(
              n.label.removeEndIgnoreCase(' ID') + ' > ' + name.getLabel(),
              n.relationshipName + '.' + name.getName()
            )
          );
        }
      }
    }
    List<Object> rules = new List<Object>();
    for (String text : TAG_SHEET_RULES) {
      rules.add(new Map<String, Object>{ 'text' => text });
    }
    return new Map<String, Object>{
      'objectLabel' => info.describe.getLabel(),
      'objectName' => info.name,
      'rowStart' => '{{#each …}}',
      'rowEnd' => '{{/each}}',
      'rules' => rules,
      'fields' => fields,
      'lists' => lists
    };
  }

  private static Map<String, Object> tagSheetRow(String label, String path) {
    return new Map<String, Object>{
      'label' => label,
      'apiName' => path,
      'tag' => '{{' +
      path +
      '}}'
    };
  }

  /**
   * One child list as a ready-made table: the name field first, then readable fields by label
   * (no Ids, lookups or system fields), up to TAG_SHEET_COLUMNS. h1.. are the column labels and
   * c1.. the row that repeats, with {{#each}} opening in c1 and {{/each}} closing in the last cell.
   */
  private static Map<String, Object> tagSheetList(FieldNode n) {
    List<Schema.DescribeFieldResult> cols = new List<Schema.DescribeFieldResult>();
    ODQueryPlanner.ObjectInfo child = ODQueryPlanner.info(n.referenceTo);
    if (child != null) {
      Schema.DescribeFieldResult name = nameField(child);
      if (name != null) {
        cols.add(name);
      }
      Map<String, Schema.DescribeFieldResult> byLabel = new Map<String, Schema.DescribeFieldResult>();
      for (String k : child.fieldMap.keySet()) {
        if (TAG_SHEET_SKIP.contains(k)) {
          continue;
        }
        Schema.DescribeFieldResult d = child.field(k);
        Schema.DisplayType t = d.getType();
        if (
          !d.isAccessible() ||
          d.isNameField() ||
          t == Schema.DisplayType.REFERENCE ||
          t == Schema.DisplayType.ID ||
          t == Schema.DisplayType.ADDRESS ||
          t == Schema.DisplayType.LOCATION ||
          t == Schema.DisplayType.BASE64
        ) {
          continue;
        }
        byLabel.put(d.getLabel().toLowerCase() + '\u0000' + d.getName(), d);
      }
      List<String> keys = new List<String>(byLabel.keySet());
      keys.sort();
      for (String k : keys) {
        if (cols.size() >= TAG_SHEET_COLUMNS) {
          break;
        }
        cols.add(byLabel.get(k));
      }
    }
    Map<String, Object> table = new Map<String, Object>{ 'label' => n.label };
    for (Integer i = 1; i <= TAG_SHEET_COLUMNS; i++) {
      Schema.DescribeFieldResult d = i <= cols.size() ? cols[i - 1] : null;
      table.put('h' + i, d == null ? '' : d.getLabel());
      String tag = d == null ? '' : '{{' + d.getName() + '}}';
      if (i == 1) {
        tag = '{{#each ' + n.relationshipName + '}}' + tag;
      }
      if (i == TAG_SHEET_COLUMNS) {
        tag += '{{/each}}';
      }
      table.put('c' + i, tag);
    }
    return table;
  }

  /** The object's readable name field (Name, CaseNumber, Subject…), or null. */
  private static Schema.DescribeFieldResult nameField(
    ODQueryPlanner.ObjectInfo info
  ) {
    Schema.DescribeFieldResult found = info.fieldMap.containsKey('name')
      ? info.field('name')
      : null;
    if (found == null || !found.isNameField()) {
      found = null;
      for (String k : info.fieldMap.keySet()) {
        Schema.DescribeFieldResult d = info.field(k);
        if (d.isNameField()) {
          found = d;
          break;
        }
      }
    }
    return found != null && found.isAccessible() ? found : null;
  }

  /** Field paths by context as tags: each list as {{#each Name}} before the fields read in it. */
  private static List<WordField> wordFields(Map<String, Set<String>> paths) {
    List<String> contexts = new List<String>(paths.keySet());
    contexts.sort();
    List<WordField> out = new List<WordField>();
    for (String ctx : contexts) {
      if (String.isNotBlank(ctx)) {
        Integer dot = ctx.lastIndexOf('.');
        WordField eachTag = new WordField();
        eachTag.tag = '{{#each ' + ctx.substring(dot + 1) + '}}';
        eachTag.context = dot < 0 ? null : ctx.left(dot);
        out.add(eachTag);
      }
      List<String> sorted = new List<String>(paths.get(ctx));
      sorted.sort();
      for (String path : sorted) {
        WordField f = new WordField();
        f.tag = '{{' + path + '}}';
        f.context = String.isBlank(ctx) ? null : ctx;
        out.add(f);
      }
    }
    return out;
  }

  /**
   * Sets Published_By__c to the running user on versions that user has just published. The field is
   * read-only in both permission sets, so nobody can name someone else as the publisher; this one field
   * is written in system mode, only on Published versions the user can see that have no publisher yet,
   * and after the user-mode DML that published them. The Published_Version_Read_Only rule still applies.
   */
  public static void recordPublisher(Set<Id> versionIds) {
    List<Document_Template_Version__c> rows = [
      SELECT Id
      FROM Document_Template_Version__c
      WHERE
        Id IN :versionIds
        AND Status__c = 'Published'
        AND Published_By__c = NULL
      WITH USER_MODE
    ];
    for (Document_Template_Version__c row : rows) {
      row.Published_By__c = UserInfo.getUserId();
    }
    if (!rows.isEmpty()) {
      Database.update(rows, AccessLevel.SYSTEM_MODE);
    }
  }

  /** One version's HTML and CSS (user mode), for viewing, comparing and restoring in Template Studio. */
  @AuraEnabled
  public static VersionDetail getVersion(Id versionId) {
    try {
      List<Document_Template_Version__c> vs;
      try {
        vs = [
          SELECT
            Id,
            Version_Number__c,
            Status__c,
            Body_Html__c,
            Css__c,
            Published_Date__c,
            LastModifiedBy.Name
          FROM Document_Template_Version__c
          WHERE Id = :versionId
          WITH USER_MODE
          LIMIT 1
        ];
      } catch (QueryException e) {
        // No access to the object or one of its fields.
        vs = new List<Document_Template_Version__c>();
      }
      if (vs.isEmpty()) {
        throw new ODException(
          'Version not found, or you don\'t have access to it.'
        );
      }
      Document_Template_Version__c v = vs[0];
      VersionDetail d = new VersionDetail();
      d.id = v.Id;
      d.versionNumber = v.Version_Number__c?.intValue();
      d.status = v.Status__c;
      d.bodyHtml = v.Body_Html__c;
      d.css = v.Css__c;
      d.publishedDate = v.Published_Date__c;
      d.lastModifiedByName = v.LastModifiedBy?.Name;
      return d;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  @AuraEnabled
  public static void saveSettings(Id templateId, Map<String, Object> settings) {
    try {
      if (settings == null || settings.isEmpty()) {
        return;
      }
      Document_Template__c current = editableTemplate(templateId);
      ODTemplateAccess.checkEditable(current);
      Document_Template__c t = new Document_Template__c(Id = templateId);
      for (String key : settings.keySet()) {
        Object v = settings.get(key);
        String s = v == null ? null : String.valueOf(v).trim();
        switch on key {
          when 'Name' {
            if (String.isBlank(s)) {
              throw new ODException('Give the template a name.');
            }
            t.Name = s.left(80);
          }
          when 'Description__c' {
            t.Description__c = s;
          }
          when 'Page_Size__c' {
            t.Page_Size__c = checkValue(s, PAGE_SIZES, 'page size');
          }
          when 'Orientation__c' {
            t.Orientation__c = checkValue(s, ORIENTATIONS, 'orientation');
          }
          when 'Preferred_Renderer__c' {
            t.Preferred_Renderer__c = checkValue(s, RENDERERS, 'renderer');
          }
          when 'Margin_mm__c' {
            Decimal d = ODMergeEngine.toDecimal(v);
            if (d == null || d < 0 || d > 100) {
              throw new ODException(
                'The margin must be a number from 0 to 100 mm.'
              );
            }
            t.Margin_mm__c = d;
          }
          when 'File_Name_Pattern__c' {
            if (String.isNotBlank(s)) {
              List<ODTemplateCompiler.TemplateError> errs = ODTemplateCompiler.validate(
                s
              );
              if (!errs.isEmpty()) {
                throw new ODException('File name pattern: ' + errs[0].message);
              }
            }
            t.File_Name_Pattern__c = String.isBlank(s) ? null : s.left(255);
          }
          when 'Output_Format__c' {
            t.Output_Format__c = checkValue(s, FORMATS, 'output format');
          }
          when 'Email_Subject__c' {
            checkTags(s, 'Email subject');
            t.Email_Subject__c = String.isBlank(s) ? null : s.left(255);
          }
          when 'Email_Body__c' {
            checkTags(s, 'Email body');
            if (s != null && s.length() > 32768) {
              throw new ODException(
                'The email body is longer than 32,768 characters.'
              );
            }
            t.Email_Body__c = String.isBlank(s) ? null : s;
          }
          when 'Email_From_Address__c' {
            if (String.isNotBlank(s) && !ODEmailService.isAddress(s)) {
              throw new ODException(
                '"' + s + '" is not a valid email address for Email from.'
              );
            }
            t.Email_From_Address__c = String.isBlank(s) ? null : s;
          }
          when 'Active__c' {
            t.Active__c = v instanceof Boolean
              ? (Boolean) v
              : 'true'.equalsIgnoreCase(s);
          }
          when 'Locked__c' {
            Boolean locked = v instanceof Boolean
              ? (Boolean) v
              : 'true'.equalsIgnoreCase(s);
            if (
              locked != (current.Locked__c == true) &&
              !ODTemplateAccess.canManageLocked()
            ) {
              throw new ODException(
                'Only users with the Manage Locked Templates permission can lock or unlock templates.'
              );
            }
            t.Locked__c = locked;
          }
          when 'Required_Permission__c' {
            t.Required_Permission__c = ODTemplateAccess.normalise(s);
          }
          when else {
            throw new ODException(
              '"' +
                key +
                '" is not a template setting that can be changed here.'
            );
          }
        }
      }
      Database.update(t, AccessLevel.USER_MODE);
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Sends a short test email, with no attachment, to the running user from `fromAddress` (blank:
   * the template's saved Email From Address, then the Document Settings default), to check the
   * From address works. Returns what happened; throws a readable error when nothing was sent.
   */
  @AuraEnabled
  public static String sendTestEmail(Id templateId, String fromAddress) {
    try {
      List<Document_Template__c> ts = [
        SELECT Id, Name, Email_From_Address__c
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
      String sender = String.isNotBlank(fromAddress)
        ? fromAddress.trim()
        : t.Email_From_Address__c;
      if (String.isNotBlank(sender) && !ODEmailService.isAddress(sender)) {
        throw new ODException(
          '"' + sender + '" is not a valid email address for Email from.'
        );
      }
      ODEmailService.Result r = ODEmailService.sendTest(
        sender,
        'Open Documents test email: ' + t.Name,
        '<p>This is a test email from the Open Documents template ' +
          ODMergeEngine.escapeHtml(t.Name) +
          '. Emails with its documents come from the same address as this one.</p>'
      );
      if (r.success != true) {
        throw new ODException(r.message);
      }
      return r.message;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Stores the Word file a version was imported from (as a File linked to the version) and sets
   * Source_Docx_Id__c to its ContentDocument Id. Returns the ContentVersion Id.
   */
  @AuraEnabled
  public static Id saveSourceDocx(
    Id versionId,
    String fileName,
    String base64Docx
  ) {
    try {
      List<Document_Template_Version__c> vs = [
        SELECT
          Id,
          Status__c,
          Source_Docx_Id__c,
          Template__r.Name,
          Template__r.Locked__c,
          Template__r.Template_Type__c
        FROM Document_Template_Version__c
        WHERE Id = :versionId
        WITH USER_MODE
        LIMIT 1
      ];
      if (vs.isEmpty()) {
        throw new ODException(
          'Version not found, or you don\'t have access to it.'
        );
      }
      ODTemplateAccess.checkEditable(vs[0].Template__r);
      // A published or archived version keeps the source it was published with.
      if (vs[0].Status__c != 'Draft') {
        throw new ODException(
          'The Word file can only be saved on a draft version.'
        );
      }
      if (String.isBlank(base64Docx)) {
        throw new ODException('The Word file is empty.');
      }
      Blob docx = EncodingUtil.base64Decode(base64Docx);
      if (docx.size() > maxDocxBytes) {
        throw new ODException('The Word file is larger than 3 MB.');
      }
      if (isWord(vs[0].Template__r)) {
        // For a Word template the file is the template: refuse one that is unsafe to open.
        List<String> errors = new List<String>();
        for (ODDocxPackage.Problem p : ODDocxPackage.open(docx).check()) {
          if (p.severity == ODDocxPackage.SEVERITY_ERROR) {
            errors.add(p.message);
          }
        }
        if (!errors.isEmpty()) {
          throw new ODException(
            'The Word file can\'t be used as a template. ' +
            String.join(errors, ' ')
          );
        }
      }
      String name = String.isBlank(fileName)
        ? vs[0].Template__r.Name
        : fileName.trim();
      name = name.replaceAll('[\\\\/:*?"<>|\\u0000-\\u001F]', '-').left(200);
      if (!name.toLowerCase().endsWith('.docx')) {
        name += '.docx';
      }
      ContentVersion cv = new ContentVersion(
        Title = name.removeEndIgnoreCase('.docx'),
        PathOnClient = name,
        VersionData = docx
      );
      Id existing = existingDocument(vs[0].Source_Docx_Id__c);
      if (existing != null) {
        // Re-import: a new version of the same file, not a second file.
        cv.ContentDocumentId = existing;
      } else {
        cv.FirstPublishLocationId = versionId;
      }
      Database.insert(cv, AccessLevel.USER_MODE);
      Id docId = [
        SELECT ContentDocumentId
        FROM ContentVersion
        WHERE Id = :cv.Id
        WITH USER_MODE
      ]
      .ContentDocumentId;
      Database.update(
        new Document_Template_Version__c(
          Id = versionId,
          Source_Docx_Id__c = docId
        ),
        AccessLevel.USER_MODE
      );
      return cv.Id;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Saves one image from a Word import as a File linked to the template (FirstPublishLocationId),
   * so users who can read the template can read the image. Returns the ContentVersion Id; the
   * template HTML refers to it as /sfc/servlet.shepherd/version/download/<Id>. The type comes
   * from the bytes (PNG, JPEG, GIF, BMP, WebP). Images over 3 MB are refused.
   */
  @AuraEnabled
  public static Id saveTemplateImage(
    Id templateId,
    String fileName,
    String base64
  ) {
    try {
      List<Document_Template__c> ts = [
        SELECT Id, Name, Locked__c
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
      checkCanChange(t);
      Blob bytes = decodeImage(base64, maxImageBytes, '3 MB');
      String ext = imageExtension(base64.deleteWhitespace());
      String name = String.isBlank(fileName) ? 'image' : fileName.trim();
      name = name.replaceAll('[\\\\/:*?"<>|\\u0000-\\u001F]', '-')
        .replaceAll('(?i)\\.(png|jpe?g|gif|bmp|webp|emf|wmf|tiff?|svg)$', '')
        .left(200);
      if (String.isBlank(name)) {
        name = 'image';
      }
      ContentVersion cv = new ContentVersion(
        Title = name,
        PathOnClient = name + '.' + ext,
        VersionData = bytes,
        FirstPublishLocationId = t.Id
      );
      Database.insert(cv, AccessLevel.USER_MODE);
      return cv.Id;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** Images above this size are refused by saveTemplateImage (the native renderer's limit). */
  @TestVisible
  private static Integer maxImageBytes = 3 * 1024 * 1024;

  /**
   * Stores the image of the template's first page for the template gallery and returns its
   * ContentVersion Id. The first save creates a File named Thumbnail linked to the template; later
   * saves add a version to that File while the user can see it. The template record is not
   * updated, so saving a thumbnail doesn't change its last-edited date. Thumbnail_Version_Id__c is
   * only read, for thumbnails saved before this. The type and access checks of saveTemplateImage
   * apply; images over 500 KB are refused.
   */
  @AuraEnabled
  public static Id saveThumbnail(Id templateId, String base64Png) {
    try {
      List<Document_Template__c> ts = [
        SELECT Id, Name, Locked__c, Thumbnail_Version_Id__c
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
      checkCanChange(t);
      Blob bytes = decodeImage(base64Png, maxThumbnailBytes, '500 KB');
      ContentVersion cv = new ContentVersion(
        Title = THUMBNAIL_TITLE,
        PathOnClient = 'Thumbnail.' +
          imageExtension(base64Png.deleteWhitespace()),
        VersionData = bytes
      );
      ContentDocument linked = thumbnailDocuments(new Set<Id>{ t.Id })
        .get(t.Id);
      Id existing = linked != null
        ? linked.Id
        : thumbnailDocument(t.Thumbnail_Version_Id__c);
      if (existing != null) {
        cv.ContentDocumentId = existing;
      } else {
        cv.FirstPublishLocationId = t.Id;
      }
      // The template record is not updated, so its last-edited date and user stay as they were.
      Database.insert(cv, AccessLevel.USER_MODE);
      return cv.Id;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** Thumbnails above this size are refused by saveThumbnail. */
  @TestVisible
  private static Integer maxThumbnailBytes = 500 * 1024;

  /**
   * The thumbnail File (an image File titled THUMBNAIL_TITLE) linked to each template the user
   * can see, by template Id, in one query in user mode. Where a template has more than one, the
   * most recently changed wins, as in listTemplates.
   */
  private static Map<Id, ContentDocument> thumbnailDocuments(
    Set<Id> templateIds
  ) {
    Map<Id, ContentDocument> out = new Map<Id, ContentDocument>();
    if (templateIds.isEmpty()) {
      return out;
    }
    for (ContentDocumentLink l : [
      SELECT
        LinkedEntityId,
        ContentDocument.Id,
        ContentDocument.LatestPublishedVersionId
      FROM ContentDocumentLink
      WHERE
        LinkedEntityId IN :templateIds
        AND ContentDocument.Title = :THUMBNAIL_TITLE
        AND ContentDocument.FileExtension IN :THUMBNAIL_EXTENSIONS
      WITH USER_MODE
      ORDER BY ContentDocument.ContentModifiedDate ASC, ContentDocumentId ASC
    ]) {
      out.put(l.LinkedEntityId, l.ContentDocument);
    }
    return out;
  }

  private static final String THUMBNAIL_TITLE = 'Thumbnail';
  /** The extensions saveThumbnail writes (imageExtension), so other Files named Thumbnail are ignored. */
  private static final List<String> THUMBNAIL_EXTENSIONS = new List<String>{
    'png',
    'jpg',
    'gif',
    'bmp',
    'webp'
  };

  /** The ContentDocument Id of a ContentVersion Id that is valid and visible to the user, else null. */
  private static Id thumbnailDocument(String versionId) {
    Id vid;
    try {
      vid = Id.valueOf(versionId);
    } catch (Exception e) {
      return null;
    }
    if (vid.getSObjectType() != ContentVersion.SObjectType) {
      return null;
    }
    List<ContentVersion> versions = [
      SELECT ContentDocumentId
      FROM ContentVersion
      WHERE Id = :vid
      WITH USER_MODE
      LIMIT 1
    ];
    return versions.isEmpty() ? null : versions[0].ContentDocumentId;
  }

  /** Throws when the user can't edit the template record, or it is locked and they can't change it. */
  private static void checkCanChange(Document_Template__c t) {
    if (!canEditRecord(t.Id)) {
      throw new ODException(
        'You don\'t have permission to change template "' + t.Name + '".'
      );
    }
    ODTemplateAccess.checkEditable(t);
  }

  /**
   * Decodes base64 image data. Refuses empty data, types other than PNG, JPEG, GIF, BMP and
   * WebP, and images over maxBytes (sizeText, such as "3 MB", names the limit in the error).
   */
  private static Blob decodeImage(
    String base64,
    Integer maxBytes,
    String sizeText
  ) {
    if (String.isBlank(base64)) {
      throw new ODException('The image is empty.');
    }
    // Refuse oversized images before decoding them, to keep heap use down.
    String data = base64.deleteWhitespace();
    Integer padding = data.endsWith('==') ? 2 : (data.endsWith('=') ? 1 : 0);
    Long approxBytes = ((Long) data.length() * 3) / 4 - padding;
    if (approxBytes > maxBytes) {
      throw new ODException('The image is larger than ' + sizeText + '.');
    }
    if (imageExtension(data) == null) {
      throw new ODException(
        'The image type is not supported. Use PNG, JPEG, GIF, BMP or WebP.'
      );
    }
    Blob bytes = EncodingUtil.base64Decode(data);
    if (bytes.size() == 0) {
      throw new ODException('The image is empty.');
    }
    if (bytes.size() > maxBytes) {
      throw new ODException('The image is larger than ' + sizeText + '.');
    }
    return bytes;
  }

  /** True when the running user can edit the record (object permission and sharing). */
  private static Boolean canEditRecord(Id recordId) {
    if (!Schema.SObjectType.Document_Template__c.isUpdateable()) {
      return false;
    }
    List<UserRecordAccess> access = [
      SELECT RecordId, HasEditAccess
      FROM UserRecordAccess
      WHERE UserId = :UserInfo.getUserId() AND RecordId = :recordId
      WITH USER_MODE
      LIMIT 1
    ];
    return !access.isEmpty() && access[0].HasEditAccess;
  }

  /**
   * The file extension for base64 image data, from its first bytes, or null when the data is
   * not a PNG, JPEG, GIF, BMP or WebP image.
   */
  @TestVisible
  private static String imageExtension(String base64) {
    if (String.isBlank(base64) || base64.length() < 16) {
      return null;
    }
    String hex;
    try {
      hex = EncodingUtil.convertToHex(
          EncodingUtil.base64Decode(base64.left(16))
        )
        .toLowerCase();
    } catch (Exception e) {
      return null;
    }
    if (hex.startsWith('89504e470d0a1a0a')) {
      return 'png';
    }
    if (hex.startsWith('ffd8ff')) {
      return 'jpg';
    }
    if (hex.startsWith('474946383761') || hex.startsWith('474946383961')) {
      return 'gif';
    }
    if (hex.startsWith('424d')) {
      return 'bmp';
    }
    if (hex.startsWith('52494646') && hex.substring(16, 24) == '57454250') {
      return 'webp';
    }
    return null;
  }

  /** The ContentDocument Id when it is valid and visible to the user, else null. */
  private static Id existingDocument(String docId) {
    Id did;
    try {
      did = Id.valueOf(docId);
    } catch (Exception e) {
      return null;
    }
    if (did.getSObjectType() != ContentDocument.SObjectType) {
      return null;
    }
    List<ContentDocument> docs = [
      SELECT Id
      FROM ContentDocument
      WHERE Id = :did
      WITH USER_MODE
      LIMIT 1
    ];
    return docs.isEmpty() ? null : docs[0].Id;
  }

  // ------------------------------------------------------------------ validation and preview

  /**
   * Template errors and helper arguments of the wrong kind (ODTemplateCompiler lint), plus
   * warnings: fields and relationships that don't exist on the template's root object
   * (ODTemplateLint, with a templateId only), then CSS and helpers the native renderer cannot
   * draw. `css` and `templateId` are optional; the template's Preferred_Renderer__c sets the
   * native warnings' severity (ODNativeCompat.severityFor).
   */
  @AuraEnabled
  public static ValidationResult validate(
    String bodyHtml,
    String css,
    Id templateId
  ) {
    try {
      return lint(bodyHtml, css, templateFor(templateId), null);
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * validate for a template row read with templateFor (or null), used by ODTemplateLintRest.
   * `rootObject`, when not blank, replaces the template's Root_Object__c for the field warnings.
   */
  public static ValidationResult lint(
    String bodyHtml,
    String css,
    Document_Template__c tpl,
    String rootObject
  ) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(bodyHtml);
    ValidationResult r = new ValidationResult();
    r.errors = new List<ODTemplateCompiler.TemplateError>(t.errors);
    r.errors.addAll(t.lint);
    ODContentBlocks.Expansion ex = ODContentBlocks.expand(
      bodyHtml,
      t,
      blockName(tpl)
    );
    r.errors.addAll(ex.errors);
    r.valid = r.errors.isEmpty();
    if (String.isBlank(rootObject) && tpl != null) {
      rootObject = tpl.Root_Object__c;
    }
    String severity = ODNativeCompat.severityFor(
      tpl == null ? null : tpl.Preferred_Renderer__c
    );
    r.warnings = withoutErrorPositions(
      ODTemplateLint.fieldWarnings(bodyHtml, t, rootObject),
      r.errors
    );
    r.warnings.addAll(ODNativeCompat.check(bodyHtml, css, severity));
    if (ex.errors.isEmpty() && !ex.versions.isEmpty()) {
      List<ODNativeCompat.Warning> expanded = ODTemplateLint.fieldWarnings(
        ex.body,
        rootObject
      );
      expanded.addAll(ODNativeCompat.check(ex.body, null, severity));
      r.warnings.addAll(onlyInBlocks(expanded, r.warnings));
    }
    if (bodyHtml != null && bodyHtml.length() > MAX_BODY) {
      r.valid = false;
      r.warnings.add(
        new ODNativeCompat.Warning(
          'size',
          'The template HTML is longer than 131,072 characters and cannot be saved.',
          ODNativeCompat.SOURCE_HTML,
          ODNativeCompat.SEVERITY_WARNING
        )
      );
    }
    return r;
  }

  /**
   * The warnings of a body with its content blocks in place that the template's own warnings
   * don't have. They have no line or column (the cause is inside a block) and say so.
   */
  private static List<ODNativeCompat.Warning> onlyInBlocks(
    List<ODNativeCompat.Warning> expanded,
    List<ODNativeCompat.Warning> own
  ) {
    Set<String> seen = new Set<String>();
    for (ODNativeCompat.Warning w : own) {
      seen.add(w.feature + '\n' + w.message);
    }
    List<ODNativeCompat.Warning> out = new List<ODNativeCompat.Warning>();
    for (ODNativeCompat.Warning w : expanded) {
      if (seen.add(w.feature + '\n' + w.message)) {
        w.message = 'In a content block: ' + w.message;
        w.line = null;
        w.column = null;
        out.add(w);
      }
    }
    return out;
  }

  /** The template's name when it is a content block, else null (ODContentBlocks.expand). */
  private static String blockName(Document_Template__c tpl) {
    return tpl != null && ODContentBlocks.isBlock(tpl.Template_Type__c)
      ? tpl.Name
      : null;
  }

  /** Drops warnings at the position of an error: the error already explains that tag. */
  private static List<ODNativeCompat.Warning> withoutErrorPositions(
    List<ODNativeCompat.Warning> warnings,
    List<ODTemplateCompiler.TemplateError> errors
  ) {
    Set<String> taken = new Set<String>();
    for (ODTemplateCompiler.TemplateError e : errors) {
      taken.add(e.line + ':' + e.column);
    }
    List<ODNativeCompat.Warning> out = new List<ODNativeCompat.Warning>();
    for (ODNativeCompat.Warning w : warnings) {
      if (w.line == null || !taken.contains(w.line + ':' + w.column)) {
        out.add(w);
      }
    }
    return out;
  }

  /** The template's Name, type, Preferred_Renderer__c and Root_Object__c in user mode; null when not found. */
  public static Document_Template__c templateFor(Id templateId) {
    if (templateId == null) {
      return null;
    }
    List<Document_Template__c> ts = [
      SELECT Name, Template_Type__c, Preferred_Renderer__c, Root_Object__c
      FROM Document_Template__c
      WHERE Id = :templateId
      WITH USER_MODE
      LIMIT 1
    ];
    return ts.isEmpty() ? null : ts[0];
  }

  /**
   * Merges an unsaved draft for the preview. `plan` is MergeResult.plan from the previous preview
   * (or null): it is reused while it covers the draft's field paths, which skips planning.
   */
  @AuraEnabled
  public static ODMergeService.MergeResult previewDraft(
    String bodyHtml,
    String css,
    String rootObject,
    Id recordId,
    String plan
  ) {
    try {
      return ODMergeService.mergeDraft(
        bodyHtml,
        css,
        rootObject,
        recordId,
        plan
      );
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Test mode: merges an unsaved draft for one test record as previewDraft does, with the limits
   * the merge used and the branches the record took (ODStudioTestRun). A failed merge comes back
   * in `error`, so one bad record doesn't stop a run.
   */
  @AuraEnabled
  public static ODStudioTestRun.Result testDraft(
    String bodyHtml,
    String css,
    String rootObject,
    Id recordId,
    String plan
  ) {
    try {
      return ODStudioTestRun.run(bodyHtml, css, rootObject, recordId, plan);
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  // ------------------------------------------------------------------ schema helpers

  /**
   * Fields, lookups and child relationships for the field picker. `objectApiName` is an object
   * (Opportunity) or an object followed by a relationship path (Opportunity.Account,
   * Opportunity.OpportunityLineItems.Product2). `path` on each node is the merge path to insert:
   * lookups add a prefix (Account.Name, and Account.Contacts for a list on the looked-up record);
   * a child relationship starts a new loop context, so the paths of its fields are relative to the
   * loop (Quantity).
   */
  @AuraEnabled(cacheable=true)
  public static List<FieldNode> describeFields(String objectApiName) {
    try {
      DescribeTarget t = describeTarget(objectApiName);
      return describeNodes(t.info, t.prefix);
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** Where a describeFields path ends: the object, and the merge-path prefix its lookups add. */
  public class DescribeTarget {
    public ODQueryPlanner.ObjectInfo info;
    public String prefix;
  }

  /**
   * Walks a describeFields path (Opportunity, Opportunity.Account,
   * Opportunity.OpportunityLineItems). Throws ODException when the path is blank, the root object
   * does not exist or can't be read, or a segment is not a relationship. Shared with ODDescribeRest.
   */
  public static DescribeTarget describeTarget(String objectApiName) {
    if (String.isBlank(objectApiName)) {
      throw new ODException('Choose an object.');
    }
    List<String> segs = objectApiName.trim().split('\\.');
    ODQueryPlanner.ObjectInfo cur = ODQueryPlanner.info(segs[0]);
    if (cur == null || !cur.describe.isAccessible()) {
      throw new ODException(
        'Object "' + segs[0] + '" does not exist or you can\'t read it.'
      );
    }
    String prefix = '';
    for (Integer i = 1; i < segs.size(); i++) {
      String s = segs[i];
      Schema.DescribeFieldResult rel = cur.parentRel(s);
      if (rel != null) {
        prefix += rel.getRelationshipName() + '.';
        List<Schema.SObjectType> refs = rel.getReferenceTo();
        cur = ODQueryPlanner.info(
          refs.size() == 1 && !rel.isNamePointing()
            ? String.valueOf(refs[0])
            : 'Name'
        );
      } else {
        Schema.ChildRelationship cr = cur.childRel(s);
        if (cr == null) {
          throw new ODException(
            '"' + s + '" is not a relationship on ' + cur.name + '.'
          );
        }
        prefix = '';
        cur = ODQueryPlanner.info(String.valueOf(cr.getChildSObject()));
      }
      if (cur == null) {
        throw new ODException('The related object is not available.');
      }
    }
    DescribeTarget t = new DescribeTarget();
    t.info = cur;
    t.prefix = prefix;
    return t;
  }

  private static List<FieldNode> describeNodes(
    ODQueryPlanner.ObjectInfo info,
    String prefix
  ) {
    List<FieldNode> fields = new List<FieldNode>();
    for (String k : info.fieldMap.keySet()) {
      Schema.DescribeFieldResult d = info.field(k);
      if (!d.isAccessible()) {
        continue;
      }
      FieldNode n = new FieldNode();
      n.apiName = d.getName();
      n.label = d.getLabel();
      n.type = String.valueOf(d.getType()).toLowerCase();
      n.path = prefix + d.getName();
      if (
        d.getType() == Schema.DisplayType.REFERENCE &&
        d.getRelationshipName() != null
      ) {
        List<Schema.SObjectType> refs = d.getReferenceTo();
        n.relationshipName = d.getRelationshipName();
        n.referenceTo = refs.size() == 1 && !d.isNamePointing()
          ? String.valueOf(refs[0])
          : 'Name';
      }
      fields.add(n);
    }
    List<FieldNode> children = new List<FieldNode>();
    for (Schema.ChildRelationship cr : info.childRelationships()) {
      Schema.DescribeSObjectResult cd = cr.getChildSObject()
        .getDescribe(SObjectDescribeOptions.DEFERRED);
      if (
        cr.getRelationshipName() == null ||
        !cd.isAccessible() ||
        !cd.isQueryable()
      ) {
        continue;
      }
      FieldNode n = new FieldNode();
      n.apiName = cr.getRelationshipName();
      n.label = cd.getLabelPlural() + ' (' + cr.getRelationshipName() + ')';
      n.type = 'child';
      // Under a lookup the list is on the looked-up record: {{#each Account.Contacts}}.
      n.path = prefix + cr.getRelationshipName();
      n.referenceTo = cd.getName();
      n.relationshipName = cr.getRelationshipName();
      n.isChild = true;
      children.add(n);
    }
    List<FieldNode> out = sortByLabel(fields);
    out.addAll(sortByLabel(children));
    return out;
  }

  private static List<FieldNode> sortByLabel(List<FieldNode> nodes) {
    Map<String, FieldNode> byKey = new Map<String, FieldNode>();
    for (FieldNode n : nodes) {
      byKey.put(n.label.toLowerCase() + '\u0000' + n.apiName, n);
    }
    List<String> keys = new List<String>(byKey.keySet());
    keys.sort();
    List<FieldNode> out = new List<FieldNode>();
    for (String k : keys) {
      out.add(byKey.get(k));
    }
    return out;
  }

  /**
   * Up to 20 records of the object whose name matches `term` (most recently changed first).
   * A blank `term` lists the records the user most recently viewed first (RecentlyViewed, for
   * objects with LastViewedDate), then the most recently changed, so the preview defaults to a
   * record the author has just looked at.
   * An encrypted name field (Shield Platform Encryption) is searched with SOSL and sorted in Apex.
   * A `term` that is a record Id of the object returns that record, if the user can read it.
   */
  @AuraEnabled(cacheable=true)
  public static List<RecordOption> searchRecords(
    String objectApiName,
    String term
  ) {
    try {
      String objectName = readableObject(objectApiName);
      ODQueryPlanner.ObjectInfo info = ODQueryPlanner.info(objectName);
      String nameField = nameFieldOf(info);
      Boolean sorted = info.field('LastModifiedDate') != null;
      Id recordId = recordIdOf(term, info);
      List<SObject> rows;
      if (
        String.isNotBlank(term) &&
        recordId == null &&
        ODRecordSearch.isEncrypted(info.field(nameField))
      ) {
        List<String> fields = new List<String>{ 'Id', nameField };
        if (sorted) {
          fields.add('LastModifiedDate');
        }
        rows = ODRecordSearch.search(
          info.name,
          fields,
          new List<String>{ term.trim() },
          ODRecordSearch.SCOPE_NAME,
          20
        );
        if (sorted) {
          ODRecordSearch.sortBy(rows, 'LastModifiedDate', true);
        }
      } else {
        String soql = 'SELECT Id, ' + nameField + ' FROM ' + info.name;
        Map<String, Object> binds = new Map<String, Object>();
        // A blank term starts with the user's recently viewed records (from RecentlyViewed, a
        // short per-user list, so large objects are not sorted by LastViewedDate).
        List<SObject> recent = String.isBlank(term) &&
          info.field('LastViewedDate') != null
          ? recentlyViewed(info.name, nameField)
          : new List<SObject>();
        if (!recent.isEmpty()) {
          soql += ' WHERE Id NOT IN :recent';
          binds.put('recent', recent);
        }
        if (recordId != null) {
          soql += ' WHERE Id = :recordId';
          binds.put('recordId', recordId);
        } else if (String.isNotBlank(term)) {
          soql += ' WHERE ' + nameField + ' LIKE :term';
          binds.put('term', '%' + term.trim() + '%');
        }
        if (sorted) {
          soql += ' ORDER BY LastModifiedDate DESC';
        }
        rows = recent;
        if (recent.size() < 20) {
          soql += ' LIMIT ' + (20 - recent.size());
          rows.addAll(
            Database.queryWithBinds(soql, binds, AccessLevel.USER_MODE)
          );
        }
      }
      List<RecordOption> out = new List<RecordOption>();
      for (SObject s : rows) {
        RecordOption o = new RecordOption();
        o.id = s.Id;
        Object n = s.get(nameField);
        o.name = n == null ? String.valueOf(s.Id) : String.valueOf(n);
        out.add(o);
      }
      return out;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Up to 20 records of the object the user viewed most recently, latest first, read in user mode
   * (records the user can no longer read are left out).
   */
  private static List<SObject> recentlyViewed(
    String objectName,
    String nameField
  ) {
    List<Id> ids = new List<Id>();
    for (RecentlyViewed r : [
      SELECT Id
      FROM RecentlyViewed
      WHERE Type = :objectName
      WITH USER_MODE
      ORDER BY LastViewedDate DESC
      LIMIT 20
    ]) {
      ids.add(r.Id);
    }
    if (ids.isEmpty()) {
      return new List<SObject>();
    }
    Map<Id, SObject> byId = new Map<Id, SObject>(
      Database.queryWithBinds(
        'SELECT Id, ' + nameField + ' FROM ' + objectName + ' WHERE Id IN :ids',
        new Map<String, Object>{ 'ids' => ids },
        AccessLevel.USER_MODE
      )
    );
    List<SObject> out = new List<SObject>();
    for (Id i : ids) {
      if (byId.containsKey(i)) {
        out.add(byId.get(i));
      }
    }
    return out;
  }

  /** Queryable, non-setup objects the user can read, sorted by label. */
  @AuraEnabled(cacheable=true)
  public static List<ObjectOption> listObjects() {
    try {
      Map<String, ObjectOption> byKey = new Map<String, ObjectOption>();
      for (Schema.SObjectType t : Schema.getGlobalDescribe().values()) {
        Schema.DescribeSObjectResult d = t.getDescribe(
          SObjectDescribeOptions.DEFERRED
        );
        String name = d.getName();
        if (
          !d.isQueryable() ||
          !d.isAccessible() ||
          d.isCustomSetting() ||
          !d.isUpdateable() ||
          d.isDeprecatedAndHidden() ||
          hiddenName(name)
        ) {
          continue;
        }
        ObjectOption o = new ObjectOption();
        o.apiName = name;
        o.label = d.getLabel();
        byKey.put(o.label.toLowerCase() + '\u0000' + name, o);
      }
      List<String> keys = new List<String>(byKey.keySet());
      keys.sort();
      List<ObjectOption> out = new List<ObjectOption>();
      for (String k : keys) {
        out.add(byKey.get(k));
      }
      return out;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  // ------------------------------------------------------------------ helpers

  /** The template's name and lock state (user mode). Throws when it is missing or not visible. */
  private static Document_Template__c editableTemplate(Id templateId) {
    List<Document_Template__c> ts = [
      SELECT Id, Name, Locked__c, Template_Type__c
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
    return ts[0];
  }

  /**
   * The editor's starting content: the Draft version, or (isDraft false) the latest version's
   * HTML and CSS with id and versionNumber null, so saving creates a new draft. Null when there is no version.
   */
  private static DraftInfo draftInfo(Id versionId, Boolean isDraft) {
    if (versionId == null) {
      return null;
    }
    Document_Template_Version__c v = [
      SELECT
        Id,
        Version_Number__c,
        Body_Html__c,
        Css__c,
        SystemModstamp,
        LastModifiedBy.Name
      FROM Document_Template_Version__c
      WHERE Id = :versionId
      WITH USER_MODE
    ];
    DraftInfo di = new DraftInfo();
    di.id = isDraft ? v.Id : null;
    di.versionNumber = isDraft ? v.Version_Number__c?.intValue() : null;
    di.bodyHtml = v.Body_Html__c;
    di.css = v.Css__c;
    di.stamp = v.SystemModstamp;
    di.lastModifiedByName = v.LastModifiedBy?.Name;
    return di;
  }

  /**
   * The DRAFT_CONFLICT error for a version that changed since the caller's stamp. An ODException,
   * so it can be raised in a REST request too; auraError turns it into an AuraHandledException
   * for Lightning.
   */
  private static ODException conflict(Document_Template_Version__c v) {
    String who = String.isBlank(v.LastModifiedBy?.Name)
      ? 'Someone'
      : v.LastModifiedBy.Name;
    String msg =
      DRAFT_CONFLICT +
      ': ' +
      who +
      ' changed this draft at ' +
      v.SystemModstamp.format() +
      '.';
    return new ODException(msg);
  }

  private static Boolean hiddenName(String name) {
    for (String suffix : HIDDEN_SUFFIXES) {
      if (name.endsWith(suffix)) {
        return true;
      }
    }
    return name.startsWith('Document_');
  }

  private static String readableObject(String objectApiName) {
    ODQueryPlanner.ObjectInfo info = ODQueryPlanner.info(objectApiName);
    if (
      info == null ||
      !info.describe.isAccessible() ||
      !info.describe.isQueryable()
    ) {
      throw new ODException(
        'Object "' + objectApiName + '" does not exist or you can\'t read it.'
      );
    }
    return info.name;
  }

  /** `term` as an Id when it is a record Id of the object, otherwise null. */
  private static Id recordIdOf(String term, ODQueryPlanner.ObjectInfo info) {
    String t = term == null ? '' : term.trim();
    if (t.length() != 15 && t.length() != 18) {
      return null;
    }
    try {
      Id candidate = Id.valueOf(t);
      return candidate.getSObjectType() == info.describe.getSObjectType()
        ? candidate
        : null;
    } catch (Exception e) {
      // Not an Id, or a key prefix no object uses: search it as a name.
      return null;
    }
  }

  private static String nameFieldOf(ODQueryPlanner.ObjectInfo info) {
    if (info.field('Name') != null && info.field('Name').isNameField()) {
      return 'Name';
    }
    for (String k : info.fieldMap.keySet()) {
      Schema.DescribeFieldResult d = info.field(k);
      if (d.isNameField()) {
        return d.getName();
      }
    }
    return 'Id';
  }

  private static void checkTags(String text, String label) {
    if (String.isBlank(text)) {
      return;
    }
    List<ODTemplateCompiler.TemplateError> errs = ODTemplateCompiler.validate(
      text
    );
    if (!errs.isEmpty()) {
      throw new ODException(label + ': ' + errs[0].toString());
    }
  }

  private static String checkValue(
    String value,
    Set<String> allowed,
    String label
  ) {
    if (String.isBlank(value)) {
      return null;
    }
    for (String a : allowed) {
      if (a.equalsIgnoreCase(value)) {
        return a;
      }
    }
    throw new ODException('"' + value + '" is not a valid ' + label + '.');
  }
}
