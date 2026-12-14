/**
 * Installs the sample templates from the odSamples static resource: a JSON array of
 * {name, rootObject, description, pageSize, orientation, marginMm, fileNamePattern, bodyHtml, css}.
 * Each sample not already present (matched by template name) is created with one published
 * version. Samples whose root object doesn't exist in the org are skipped.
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

  private class Sample {
    String name;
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
    for (Sample s : samples) {
      if (String.isBlank(s.name) || String.isBlank(s.bodyHtml)) {
        res.skipped.add(
          (s.name == null ? '(no name)' : s.name) + ': missing name or body.'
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
      List<ODTemplateCompiler.TemplateError> errs = ODTemplateCompiler.validate(
        s.bodyHtml
      );
      if (!errs.isEmpty()) {
        res.skipped.add(name + ': template error. ' + errs[0].toString());
        continue;
      }
      existing.add(name.toLowerCase());
      toCreate.add(s);
      templates.add(
        new Document_Template__c(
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
        )
      );
    }
    if (templates.isEmpty()) {
      return res;
    }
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
    res.created = templates.size();
    return res;
  }
}
