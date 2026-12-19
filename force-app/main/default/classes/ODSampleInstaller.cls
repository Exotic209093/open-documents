/**
 * Installs the sample templates from the odSamples static resource: a JSON array of template
 * file entries (ODTemplateTransfer.Entry: name, templateType, rootObject, description, pageSize,
 * orientation, marginMm, fileNamePattern, bodyHtml, css), read with ODTemplateTransfer.parse. A content block (templateType Block) carries name, description and bodyHtml
 * only. A Word sample (templateType Word) has docxBase64, the .docx file, and empty bodyHtml and
 * css. installSamples creates each sample not already present (matched by template name) with one
 * published version, blocks first, skipping samples whose root object doesn't exist in the org;
 * a Word sample's file is stored on its version and published as ODTemplateController publishes
 * a Word template. listSamples and createFromSample let Template Studio start one new HTML
 * template, as a draft, from a chosen sample; they leave content blocks and Word samples out.
 */
public with sharing class ODSampleInstaller {
  public static final String RESOURCE_NAME = 'odSamples';

  @TestVisible
  private static String overrideJson;

  public class InstallResult {
    @AuraEnabled
    public Integer created = 0;
    @AuraEnabled
    public Integer createdBlocks = 0;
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

  @AuraEnabled
  public static InstallResult installSamples() {
    try {
      List<ODTemplateTransfer.Entry> blocks = new List<ODTemplateTransfer.Entry>();
      List<ODTemplateTransfer.Entry> documents = new List<ODTemplateTransfer.Entry>();
      for (ODTemplateTransfer.Entry s : readSamples()) {
        if (s.isBlock()) {
          blocks.add(s);
        } else {
          documents.add(s);
        }
      }
      InstallResult result = new InstallResult();
      install(blocks, result);
      result.createdBlocks = result.created;
      install(documents, result);
      return result;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** Only named document samples can start a new draft. */
  @AuraEnabled(cacheable=true)
  public static List<SampleInfo> listSamples() {
    try {
      List<SampleInfo> rows = new List<SampleInfo>();
      for (ODTemplateTransfer.Entry s : readSamples()) {
        if (s.isBlock() || isWord(s) || String.isBlank(s.name)) {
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
   * mode. Publishes missing block dependencies only. Returns the new template Id.
   */
  @AuraEnabled
  public static Id createFromSample(String sampleName, String name) {
    try {
      ODTemplateTransfer.Entry chosen = null;
      String wanted = sampleName == null ? '' : sampleName.trim();
      List<ODTemplateTransfer.Entry> samples = readSamples();
      for (ODTemplateTransfer.Entry s : samples) {
        if (
          !s.isBlock() &&
          !isWord(s) &&
          String.isNotBlank(s.name) &&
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
      ODTemplateCompiler.Template body = ODTemplateCompiler.compile(
        chosen.bodyHtml
      );
      if (!body.includes.isEmpty()) {
        Set<String> needed = new Set<String>();
        for (ODTemplateCompiler.Include inc : body.includes) {
          needed.add(inc.name.toLowerCase());
        }
        List<ODTemplateTransfer.Entry> dependencies = new List<ODTemplateTransfer.Entry>();
        for (ODTemplateTransfer.Entry s : samples) {
          if (
            s.isBlock() &&
            String.isNotBlank(s.name) &&
            needed.contains(blockKey(s.name))
          ) {
            dependencies.add(s);
          }
        }
        install(dependencies, new InstallResult());
        ODContentBlocks.Expansion ex = ODContentBlocks.expand(
          chosen.bodyHtml,
          body,
          null
        );
        if (!ex.errors.isEmpty()) {
          throw new ODException(ex.errors[0].toString());
        }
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
    ODTemplateTransfer.Entry s,
    String name,
    ODQueryPlanner.ObjectInfo info
  ) {
    return new Document_Template__c(
      Name = name.left(80),
      Template_Type__c = s.isBlock()
        ? ODContentBlocks.TEMPLATE_TYPE_BLOCK
        : ODMergeService.TEMPLATE_TYPE_HTML,
      Root_Object__c = info?.name,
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

  private static Boolean isWord(ODTemplateTransfer.Entry s) {
    return s.isWord();
  }

  /** Names of the sample templates in the odSamples resource. */
  public static Set<String> sampleNames() {
    Set<String> names = new Set<String>();
    for (ODTemplateTransfer.Entry s : readSamples()) {
      if (!s.isBlock() && String.isNotBlank(s.name)) {
        names.add(s.name);
      }
    }
    return names;
  }

  private static List<ODTemplateTransfer.Entry> readSamples() {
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
      return ODTemplateTransfer.parse(raw);
    } catch (Exception e) {
      throw new ODException(
        'The sample templates resource is not valid JSON: ' + e.getMessage()
      );
    }
  }

  private static String blockKey(String name) {
    return name.trim().replaceAll('\\s', '_').toLowerCase();
  }

  /**
   * One batch for blocks, then one for documents, so includes see published versions. Word
   * samples in the batch are installed one by one after its HTML samples.
   */
  private static void install(
    List<ODTemplateTransfer.Entry> samples,
    InstallResult res
  ) {
    if (samples.isEmpty()) {
      return;
    }
    Boolean blocks = samples[0].isBlock();
    Set<String> names = new Set<String>();
    for (ODTemplateTransfer.Entry s : samples) {
      if (String.isNotBlank(s.name)) {
        names.add(blocks ? blockKey(s.name) : s.name.trim());
      }
    }
    Set<String> existing = new Set<String>();
    // As in ODContentBlocks, _ matches spaces in a block name. Check the exact key below.
    Set<String> patterns = blocks ? names : new Set<String>();
    for (Document_Template__c t : [
      SELECT Name
      FROM Document_Template__c
      WHERE Name IN :names OR Name LIKE :patterns
      WITH USER_MODE
    ]) {
      existing.add(blocks ? blockKey(t.Name) : t.Name.toLowerCase());
    }

    List<ODTemplateTransfer.Entry> toCreate = new List<ODTemplateTransfer.Entry>();
    List<Document_Template__c> templates = new List<Document_Template__c>();
    List<ODTemplateTransfer.Entry> words = new List<ODTemplateTransfer.Entry>();
    for (ODTemplateTransfer.Entry s : samples) {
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
      String key = blocks ? blockKey(name) : name.toLowerCase();
      if (existing.contains(key)) {
        res.skipped.add(name + ': already installed.');
        continue;
      }
      ODQueryPlanner.ObjectInfo info = blocks
        ? null
        : ODQueryPlanner.info(s.rootObject);
      if (!blocks && info == null) {
        res.skipped.add(
          name + ': object ' + s.rootObject + ' is not available in this org.'
        );
        continue;
      }
      if (word) {
        existing.add(key);
        words.add(s);
        continue;
      }
      ODTemplateCompiler.Template tpl = ODTemplateCompiler.compile(s.bodyHtml);
      List<ODTemplateCompiler.TemplateError> errs = tpl.errors;
      if (errs.isEmpty() && !tpl.includes.isEmpty()) {
        errs = ODContentBlocks.expand(s.bodyHtml, tpl, blocks ? name : null)
          .errors;
      }
      if (!errs.isEmpty()) {
        res.skipped.add(name + ': template error. ' + errs[0].toString());
        continue;
      }
      existing.add(key);
      toCreate.add(s);
      templates.add(templateFor(s, name, info));
    }
    if (!templates.isEmpty()) {
      installHtml(toCreate, templates, blocks, res);
    }
    for (ODTemplateTransfer.Entry s : words) {
      installWord(s, res);
    }
  }

  /** Inserts the HTML sample templates or blocks, each with a published version 1. */
  private static void installHtml(
    List<ODTemplateTransfer.Entry> toCreate,
    List<Document_Template__c> templates,
    Boolean blocks,
    InstallResult res
  ) {
    Database.insert(templates, AccessLevel.USER_MODE);

    List<Document_Template_Version__c> versions = new List<Document_Template_Version__c>();
    for (Integer i = 0; i < templates.size(); i++) {
      ODTemplateTransfer.Entry s = toCreate[i];
      versions.add(
        new Document_Template_Version__c(
          Template__c = templates[i].Id,
          Version_Number__c = 1,
          Status__c = 'Published',
          Published_Date__c = Datetime.now(),
          Body_Html__c = s.bodyHtml,
          Css__c = s.css
        )
      );
      if (blocks) {
        continue;
      }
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
      versions[i].Query_Tree__c = JSON.serialize(plan);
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
  private static void installWord(
    ODTemplateTransfer.Entry s,
    InstallResult res
  ) {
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
