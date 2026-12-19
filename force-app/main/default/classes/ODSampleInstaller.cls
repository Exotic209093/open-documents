/**
 * Installs the sample templates from the odSamples static resource: a JSON array of
 * {name, templateType, rootObject, description, pageSize, orientation, marginMm, fileNamePattern,
 * bodyHtml, css}, where a Word sample (templateType Word) has docxBase64, the .docx file, and
 * empty bodyHtml and css. installSamples creates each sample not already present (matched by
 * template name) with one published version, skipping samples whose root object doesn't exist in
 * the org; a Word sample's file is stored on its version and published as ODTemplateController
 * publishes a Word template. listSamples and createFromSample let Template Studio start one new
 * HTML template, as a draft, from a chosen sample; they leave Word samples out.
 */
public with sharing class ODSampleInstaller {
  public static final String RESOURCE_NAME = 'odSamples';

  @TestVisible
  private static String overrideJson;

  public class InstallResult {
    @AuraEnabled
    public Integer created = 0;
    @AuraEnabled
    public List<String> createdNames = new List<String>();
    @AuraEnabled
    public List<String> skipped = new List<String>();
  }

  /** One sample in the odSamples resource, for the Template Studio "From a sample" choice. */
  public class SampleInfo {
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
    /** False when the sample's root object does not exist in this org. */
    @AuraEnabled
    public Boolean available;
  }

  private class Sample {
    String name;
    String templateType;
    String docxBase64;
    String rootObject;
    String description;
    String pageSize;
    String orientation;
    Decimal marginMm;
    String fileNamePattern;
    String bodyHtml;
    String css;
  }

  @AuraEnabled
  public static InstallResult installSamples() {
    try {
      return install(readSamples());
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** The samples in the odSamples resource, in resource order, leaving out any without a name. */
  @AuraEnabled(cacheable=true)
  public static List<SampleInfo> listSamples() {
    try {
      List<SampleInfo> rows = new List<SampleInfo>();
      for (Sample s : readSamples()) {
        if (String.isBlank(s.name) || isWord(s)) {
          continue;
        }
        SampleInfo row = new SampleInfo();
        row.name = s.name.trim();
        row.rootObject = s.rootObject;
        row.description = s.description;
        row.pageSize = String.isBlank(s.pageSize) ? 'A4' : s.pageSize;
        row.orientation = String.isBlank(s.orientation)
          ? 'Portrait'
          : s.orientation;
        row.available = ODQueryPlanner.info(s.rootObject) != null;
        rows.add(row);
      }
      return rows;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Creates one template named `name` (blank: the sample's name) from the sample called
   * `sampleName` (any case), with a Draft version 1 holding the sample's HTML and CSS, in user
   * mode. Does not publish. Returns the new template Id.
   */
  @AuraEnabled
  public static Id createFromSample(String sampleName, String name) {
    try {
      Sample chosen = null;
      String wanted = sampleName == null ? '' : sampleName.trim();
      for (Sample s : readSamples()) {
        if (
          String.isNotBlank(s.name) &&
          !isWord(s) &&
          s.name.trim().equalsIgnoreCase(wanted)
        ) {
          chosen = s;
          break;
        }
      }
      if (chosen == null || String.isBlank(wanted)) {
        throw new ODException('Sample "' + wanted + '" was not found.');
      }
      if (String.isBlank(chosen.bodyHtml)) {
        throw new ODException('Sample "' + wanted + '" has no template body.');
      }
      ODQueryPlanner.ObjectInfo info = ODQueryPlanner.info(chosen.rootObject);
      if (info == null) {
        throw new ODException(
          'Object ' + chosen.rootObject + ' is not available in this org.'
        );
      }
      Document_Template__c t = templateFor(
        chosen,
        String.isBlank(name) ? chosen.name.trim() : name.trim(),
        info
      );
      Database.insert(t, AccessLevel.USER_MODE);
      Database.insert(
        new Document_Template_Version__c(
          Template__c = t.Id,
          Version_Number__c = 1,
          Status__c = 'Draft',
          Body_Html__c = chosen.bodyHtml,
          Css__c = chosen.css
        ),
        AccessLevel.USER_MODE
      );
      return t.Id;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  private static Document_Template__c templateFor(
    Sample s,
    String name,
    ODQueryPlanner.ObjectInfo info
  ) {
    return new Document_Template__c(
      Name = name.left(80),
      Root_Object__c = info.name,
      Description__c = s.description,
      Page_Size__c = String.isBlank(s.pageSize) ? 'A4' : s.pageSize,
      Orientation__c = String.isBlank(s.orientation)
        ? 'Portrait'
        : s.orientation,
      Margin_mm__c = s.marginMm == null ? 20 : s.marginMm,
      File_Name_Pattern__c = s.fileNamePattern,
      Preferred_Renderer__c = 'Auto',
      Active__c = true
    );
  }

  private static Boolean isWord(Sample s) {
    return ODMergeService.normaliseTemplateType(s.templateType) ==
      ODMergeService.TEMPLATE_TYPE_WORD;
  }

  /** Names of the sample templates in the odSamples resource. */
  public static Set<String> sampleNames() {
    Set<String> names = new Set<String>();
    for (Sample s : readSamples()) {
      if (String.isNotBlank(s.name)) {
        names.add(s.name);
      }
    }
    return names;
  }

  private static List<Sample> readSamples() {
    String raw = overrideJson;
    if (raw == null) {
      List<StaticResource> rs = [
        SELECT Body, NamespacePrefix
        FROM StaticResource
        WHERE Name = :RESOURCE_NAME
        WITH USER_MODE
        ORDER BY NamespacePrefix NULLS LAST
        LIMIT 5
      ];
      if (rs.isEmpty()) {
        throw new ODException(
          'The sample templates resource (odSamples) is not installed.'
        );
      }
      String ns = ODSampleInstaller.class.getName().contains('.')
        ? ODSampleInstaller.class.getName().substringBefore('.')
        : null;
      StaticResource chosen = rs[0];
      for (StaticResource r : rs) {
        if (r.NamespacePrefix == ns) {
          chosen = r;
        }
      }
      raw = chosen.Body.toString();
    }
    try {
      return (List<Sample>) JSON.deserialize(raw, List<Sample>.class);
    } catch (Exception e) {
      throw new ODException(
        'The sample templates resource is not valid JSON: ' + e.getMessage()
      );
    }
  }

  private static InstallResult install(List<Sample> samples) {
    InstallResult res = new InstallResult();
    Set<String> names = new Set<String>();
    for (Sample s : samples) {
      if (String.isNotBlank(s.name)) {
        names.add(s.name.trim());
      }
    }
    Set<String> existing = new Set<String>();
    for (Document_Template__c t : [
      SELECT Name
      FROM Document_Template__c
      WHERE Name IN :names
      WITH USER_MODE
    ]) {
      existing.add(t.Name.toLowerCase());
    }

    List<Sample> toCreate = new List<Sample>();
    List<Document_Template__c> templates = new List<Document_Template__c>();
    List<Sample> words = new List<Sample>();
    for (Sample s : samples) {
      Boolean word = isWord(s);
      if (
        String.isBlank(s.name) ||
        String.isBlank(word ? s.docxBase64 : s.bodyHtml)
      ) {
        res.skipped.add(
          (s.name == null ? '(no name)' : s.name) +
          (word ? ': missing name or Word file.' : ': missing name or body.')
        );
        continue;
      }
      String name = s.name.trim();
      if (existing.contains(name.toLowerCase())) {
        res.skipped.add(name + ': already installed.');
        continue;
      }
      ODQueryPlanner.ObjectInfo info = ODQueryPlanner.info(s.rootObject);
      if (info == null) {
        res.skipped.add(
          name + ': object ' + s.rootObject + ' is not available in this org.'
        );
        continue;
      }
      if (word) {
        existing.add(name.toLowerCase());
        words.add(s);
        continue;
      }
      List<ODTemplateCompiler.TemplateError> errs = ODTemplateCompiler.validate(
        s.bodyHtml
      );
      if (!errs.isEmpty()) {
        res.skipped.add(name + ': template error. ' + errs[0].toString());
        continue;
      }
      existing.add(name.toLowerCase());
      toCreate.add(s);
      templates.add(templateFor(s, name, info));
    }
    if (!templates.isEmpty()) {
      installHtml(toCreate, templates, res);
    }
    for (Sample s : words) {
      installWord(s, res);
    }
    return res;
  }

  /** Inserts the HTML sample templates, each with a published version 1. */
  private static void installHtml(
    List<Sample> toCreate,
    List<Document_Template__c> templates,
    InstallResult res
  ) {
    Database.insert(templates, AccessLevel.USER_MODE);

    List<Document_Template_Version__c> versions = new List<Document_Template_Version__c>();
    for (Integer i = 0; i < templates.size(); i++) {
      Sample s = toCreate[i];
      ODTemplateCompiler.Template body = ODTemplateCompiler.compile(s.bodyHtml);
      Map<String, Set<String>> paths = body.collectFieldPaths();
      ODTemplateCompiler.Template fileTpl = ODTemplateCompiler.compile(
        String.isBlank(s.fileNamePattern)
          ? ODMergeService.DEFAULT_FILE_NAME_PATTERN
          : s.fileNamePattern
      );
      if (fileTpl.isValid()) {
        paths.get('').addAll(fileTpl.collectFieldPaths().get(''));
      }
      ODQueryPlanner.Plan plan = ODQueryPlanner.plan(
        templates[i].Root_Object__c,
        paths
      );
      versions.add(
        new Document_Template_Version__c(
          Template__c = templates[i].Id,
          Version_Number__c = 1,
          Status__c = 'Published',
          Published_Date__c = Datetime.now(),
          Body_Html__c = s.bodyHtml,
          Css__c = s.css,
          Query_Tree__c = JSON.serialize(plan)
        )
      );
    }
    Database.insert(versions, AccessLevel.USER_MODE);
    ODTemplateController.recordPublisher(
      new Map<Id, Document_Template_Version__c>(versions).keySet()
    );
    for (Integer i = 0; i < templates.size(); i++) {
      templates[i].Active_Version__c = versions[i].Id;
      res.createdNames.add(templates[i].Name);
    }
    Database.update(templates, AccessLevel.USER_MODE);
    res.created += templates.size();
  }

  /**
   * Inserts one Word sample template with a Draft version 1, stores its file on the version
   * (ODTemplateController.saveSourceDocx) and publishes it (ODTemplateController.publishVersion,
   * which checks the file and plans its fields). When a step fails, nothing of this sample is kept
   * and it is listed in skipped with the reason.
   */
  private static void installWord(Sample s, InstallResult res) {
    String name = s.name.trim();
    ODQueryPlanner.ObjectInfo info = ODQueryPlanner.info(s.rootObject);
    Savepoint sp = Database.setSavepoint();
    try {
      Document_Template__c t = templateFor(s, name, info);
      t.Template_Type__c = ODMergeService.TEMPLATE_TYPE_WORD;
      t.Output_Format__c = 'DOCX';
      Database.insert(t, AccessLevel.USER_MODE);
      Document_Template_Version__c v = new Document_Template_Version__c(
        Template__c = t.Id,
        Version_Number__c = 1,
        Status__c = 'Draft'
      );
      Database.insert(v, AccessLevel.USER_MODE);
      ODTemplateController.saveSourceDocx(v.Id, name + '.docx', s.docxBase64);
      ODTemplateController.publishVersion(v.Id);
      res.createdNames.add(t.Name);
      res.created++;
    } catch (Exception e) {
      Database.rollback(sp);
      res.skipped.add(name + ': ' + e.getMessage());
    }
  }
}
