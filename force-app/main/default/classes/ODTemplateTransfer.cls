/**
 * Template files (docs/contracts.md, Export and import templates): moves templates between orgs as
 * one JSON object, { format, formatVersion, exportedAt, templates: [Entry] }. parse() also reads a
 * bare array of entries, the form of the odSamples resource, so samples and exports share one
 * parser. exportTemplates writes a file from templates the user can use; importTemplates creates a
 * new template with a Draft version for every valid entry and reports the rest. User mode
 * throughout.
 */
public with sharing class ODTemplateTransfer {
  public static final String FORMAT = 'open-documents-templates';
  public static final Integer FORMAT_VERSION = 1;
  public static final Integer MAX_TEMPLATES = 50;
  public static final String NOT_FOUND = 'Template not found, or you don\'t have access to it: ';
  public static final String NO_CREATE_ACCESS = 'Importing templates needs create access to templates and their versions, which the Open Documents Admin permission set grants.';
  public static final String INVALID_FILE = 'The file is not a valid Open Documents template file.';
  public static final String NO_TEMPLATES = 'The file has no templates.';
  private static final Integer MAX_NAME = 80;
  private static final Integer MAX_ERRORS = 3;
  private static final Pattern FILE_ID = Pattern.compile(
    '\\b068[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?\\b'
  );

  /** One template in a file. Word samples add docxBase64; exports never have it. */
  public class Entry {
    public String name;
    public String templateType;
    public String rootObject;
    public String description;
    public String pageSize;
    public String orientation;
    public Decimal marginMm;
    public String fileNamePattern;
    public String preferredRenderer;
    public String outputFormat;
    public String emailSubject;
    public String emailBody;
    public String bodyHtml;
    public String css;
    public String docxBase64;

    public Boolean isBlock() {
      return ODContentBlocks.isBlock(templateType);
    }

    public Boolean isWord() {
      return ODMergeService.TEMPLATE_TYPE_WORD.equalsIgnoreCase(templateType);
    }
  }

  private class TemplateFile {
    String format;
    Integer formatVersion;
    String exportedAt;
    List<Entry> templates;
  }

  public class ImportResult {
    @AuraEnabled
    public List<ImportedTemplate> created = new List<ImportedTemplate>();
    @AuraEnabled
    public List<SkippedTemplate> skipped = new List<SkippedTemplate>();
  }

  public class ImportedTemplate {
    /** The name as created, with any " (2)" suffix. */
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String originalName;
    @AuraEnabled
    public Id templateId;
    @AuraEnabled
    public Id versionId;
    @AuraEnabled
    public List<String> warnings = new List<String>();
  }

  public class SkippedTemplate {
    @AuraEnabled
    public String name;
    @AuraEnabled
    public List<String> reasons = new List<String>();
  }

  /** Bad input: an unreadable file, or a template that can't be exported. */
  public class TransferException extends Exception {
  }

  /** The entries of a template file, or of a bare array of entries (the odSamples form). */
  public static List<Entry> parse(String raw) {
    Object untyped;
    try {
      untyped = JSON.deserializeUntyped(raw);
    } catch (Exception e) {
      throw new TransferException(INVALID_FILE);
    }
    if (untyped instanceof List<Object>) {
      try {
        return (List<Entry>) JSON.deserialize(raw, List<Entry>.class);
      } catch (Exception e) {
        throw new TransferException(INVALID_FILE + ' ' + e.getMessage());
      }
    }
    if (!(untyped instanceof Map<String, Object>)) {
      throw new TransferException(INVALID_FILE);
    }
    Map<String, Object> root = (Map<String, Object>) untyped;
    if (
      !FORMAT.equals(root.get('format')) ||
      !(root.get('formatVersion') instanceof Integer)
    ) {
      throw new TransferException(INVALID_FILE);
    }
    Integer version = (Integer) root.get('formatVersion');
    if (version > FORMAT_VERSION) {
      throw new TransferException(
        'This file was made by a newer version of Open Documents (format version ' +
          version +
          '). Update Open Documents, then import it again.'
      );
    }
    TemplateFile file;
    try {
      file = (TemplateFile) JSON.deserialize(raw, TemplateFile.class);
    } catch (Exception e) {
      throw new TransferException(INVALID_FILE + ' ' + e.getMessage());
    }
    return file.templates == null ? new List<Entry>() : file.templates;
  }

  /** The template file for `templateIds`, in that order, each once. */
  public static String exportTemplates(List<Id> templateIds) {
    List<Id> ids = new List<Id>();
    for (Id i : templateIds == null ? new List<Id>() : templateIds) {
      if (i != null && !ids.contains(i)) {
        ids.add(i);
      }
    }
    if (ids.isEmpty()) {
      throw new TransferException('Choose at least one template to export.');
    }
    if (ids.size() > MAX_TEMPLATES) {
      throw new TransferException(
        'Export at most ' + MAX_TEMPLATES + ' templates at a time.'
      );
    }
    Map<Id, Document_Template__c> templates = new Map<Id, Document_Template__c>(
      [
        SELECT
          Id,
          Name,
          Template_Type__c,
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
          Required_Permission__c,
          Active_Version__c
        FROM Document_Template__c
        WHERE Id IN :ids
        WITH USER_MODE
      ]
    );
    for (Id i : ids) {
      Document_Template__c t = templates.get(i);
      if (t == null || !ODTemplateAccess.canUse(t)) {
        throw new TransferException(NOT_FOUND + i);
      }
      if (
        ODMergeService.normaliseTemplateType(t.Template_Type__c) ==
        ODMergeService.TEMPLATE_TYPE_WORD
      ) {
        throw new TransferException(
          'Word templates can\'t be exported yet: ' + t.Name
        );
      }
    }
    Map<Id, Id> sourceVersion = sourceVersions(templates.values());
    Map<Id, Document_Template_Version__c> bodies = new Map<Id, Document_Template_Version__c>(
      [
        SELECT Id, Body_Html__c, Css__c
        FROM Document_Template_Version__c
        WHERE Id IN :sourceVersion.values()
        WITH USER_MODE
      ]
    );
    JSONGenerator g = JSON.createGenerator(true);
    g.writeStartObject();
    g.writeStringField('format', FORMAT);
    g.writeNumberField('formatVersion', FORMAT_VERSION);
    g.writeDateTimeField('exportedAt', Datetime.now());
    g.writeFieldName('templates');
    g.writeStartArray();
    for (Id i : ids) {
      Document_Template__c t = templates.get(i);
      Document_Template_Version__c v = bodies.get(sourceVersion.get(i));
      g.writeStartObject();
      writeText(g, 'name', t.Name);
      writeText(
        g,
        'templateType',
        ODContentBlocks.isBlock(t.Template_Type__c)
          ? ODContentBlocks.TEMPLATE_TYPE_BLOCK
          : ODMergeService.TEMPLATE_TYPE_HTML
      );
      writeText(g, 'rootObject', t.Root_Object__c);
      writeText(g, 'description', t.Description__c);
      writeText(g, 'pageSize', t.Page_Size__c);
      writeText(g, 'orientation', t.Orientation__c);
      if (t.Margin_mm__c == null) {
        g.writeNullField('marginMm');
      } else {
        g.writeNumberField('marginMm', t.Margin_mm__c);
      }
      writeText(g, 'fileNamePattern', t.File_Name_Pattern__c);
      writeText(g, 'preferredRenderer', t.Preferred_Renderer__c);
      writeText(g, 'outputFormat', t.Output_Format__c);
      writeText(g, 'emailSubject', t.Email_Subject__c);
      writeText(g, 'emailBody', t.Email_Body__c);
      writeText(
        g,
        'bodyHtml',
        v == null || v.Body_Html__c == null ? '' : v.Body_Html__c
      );
      writeText(g, 'css', v == null || v.Css__c == null ? '' : v.Css__c);
      g.writeEndObject();
    }
    g.writeEndArray();
    g.writeEndObject();
    return g.getAsString();
  }

  private static void writeText(JSONGenerator g, String key, String value) {
    if (value == null) {
      g.writeNullField(key);
    } else {
      g.writeStringField(key, value);
    }
  }

  /** Template Id => the version to export: live, otherwise Draft, otherwise latest. */
  private static Map<Id, Id> sourceVersions(
    List<Document_Template__c> templates
  ) {
    Map<Id, Id> live = new Map<Id, Id>();
    for (Document_Template__c t : templates) {
      live.put(t.Id, t.Active_Version__c);
    }
    Map<Id, Id> draft = new Map<Id, Id>();
    Map<Id, Id> latest = new Map<Id, Id>();
    Map<Id, Id> chosen = new Map<Id, Id>();
    for (Document_Template_Version__c v : [
      SELECT Id, Template__c, Status__c
      FROM Document_Template_Version__c
      WHERE Template__c IN :live.keySet()
      WITH USER_MODE
      ORDER BY Version_Number__c DESC
      LIMIT 10000
    ]) {
      if (!latest.containsKey(v.Template__c)) {
        latest.put(v.Template__c, v.Id);
      }
      if (v.Status__c == 'Draft' && !draft.containsKey(v.Template__c)) {
        draft.put(v.Template__c, v.Id);
      }
      if (v.Id == live.get(v.Template__c)) {
        chosen.put(v.Template__c, v.Id);
      }
    }
    for (Id t : live.keySet()) {
      if (!chosen.containsKey(t)) {
        Id fallback = draft.containsKey(t) ? draft.get(t) : latest.get(t);
        if (fallback != null) {
          chosen.put(t, fallback);
        }
      }
    }
    return chosen;
  }

  /** Creates a template with a Draft version for every valid entry of the file. */
  public static ImportResult importTemplates(String raw) {
    if (
      !Schema.SObjectType.Document_Template__c.isCreateable() ||
      !Schema.SObjectType.Document_Template_Version__c.isCreateable()
    ) {
      throw new TransferException(NO_CREATE_ACCESS);
    }
    List<Entry> entries = parse(raw == null ? '' : raw);
    if (entries.isEmpty()) {
      throw new TransferException(NO_TEMPLATES);
    }
    if (entries.size() > MAX_TEMPLATES) {
      throw new TransferException(
        'Import at most ' + MAX_TEMPLATES + ' templates at a time.'
      );
    }
    ImportResult result = new ImportResult();
    List<Entry> blocks = new List<Entry>();
    List<Entry> documents = new List<Entry>();
    for (Entry e : entries) {
      if (e == null) {
        continue;
      }
      if (e.isBlock()) {
        blocks.add(e);
      } else {
        documents.add(e);
      }
    }
    Set<String> taken = takenNames(entries);
    importAll(blocks, taken, result);
    importAll(documents, taken, result);
    return result;
  }

  /** Lowercase names of the templates the user can see that an entry or its suffixes could clash with. */
  private static Set<String> takenNames(List<Entry> entries) {
    Set<String> names = new Set<String>();
    Set<String> patterns = new Set<String>();
    for (Entry e : entries) {
      if (e != null && String.isNotBlank(e.name)) {
        String n = e.name.trim().left(MAX_NAME);
        names.add(n);
        patterns.add(n.left(MAX_NAME - 8) + '% (%)');
        if (e.isBlock()) {
          // As in ODContentBlocks, _ matches the spaces of a block name.
          patterns.add(n.replaceAll('\\s', '_'));
        }
      }
    }
    Set<String> taken = new Set<String>();
    for (Document_Template__c t : [
      SELECT Name, Template_Type__c
      FROM Document_Template__c
      WHERE Name IN :names OR Name LIKE :patterns
      WITH USER_MODE
      LIMIT 2000
    ]) {
      taken.add(t.Name.toLowerCase());
      if (ODContentBlocks.isBlock(t.Template_Type__c)) {
        taken.add(blockKey(t.Name));
      }
    }
    return taken;
  }

  private static String blockKey(String name) {
    return 'block:' + name.trim().replaceAll('\\s', '_').toLowerCase();
  }

  private class Pending {
    Entry entry;
    String name;
    List<String> warnings;
    Document_Template__c template;
  }

  /** Checks, then inserts, one batch (blocks or documents). */
  private static void importAll(
    List<Entry> entries,
    Set<String> taken,
    ImportResult result
  ) {
    List<Pending> pending = new List<Pending>();
    for (Entry e : entries) {
      String original = e.name == null ? '' : e.name.trim();
      ODTemplateCompiler.Template tpl = String.isBlank(e.bodyHtml)
        ? null
        : ODTemplateCompiler.compile(e.bodyHtml);
      List<String> reasons = check(e, tpl);
      if (
        reasons.isEmpty() &&
        e.isBlock() &&
        taken.contains(blockKey(original))
      ) {
        reasons.add(
          'A content block with this name already exists. Templates include blocks by name, so the existing block was kept.'
        );
      }
      if (!reasons.isEmpty()) {
        skip(result, original, reasons);
        continue;
      }
      Pending p = new Pending();
      p.entry = e;
      p.name = freeName(original, taken);
      taken.add(p.name.toLowerCase());
      if (e.isBlock()) {
        taken.add(blockKey(p.name));
      }
      p.warnings = warnings(e, tpl);
      p.template = templateFor(e, p.name);
      pending.add(p);
    }
    if (pending.isEmpty()) {
      return;
    }
    List<Document_Template__c> templates = new List<Document_Template__c>();
    for (Pending p : pending) {
      templates.add(p.template);
    }
    List<Database.SaveResult> saved = Database.insert(
      templates,
      false,
      AccessLevel.USER_MODE
    );
    List<Pending> inserted = new List<Pending>();
    List<Document_Template_Version__c> versions = new List<Document_Template_Version__c>();
    for (Integer i = 0; i < pending.size(); i++) {
      Pending p = pending[i];
      if (!saved[i].isSuccess()) {
        skip(result, p.entry.name.trim(), messages(saved[i].getErrors()));
        continue;
      }
      inserted.add(p);
      versions.add(
        new Document_Template_Version__c(
          Template__c = p.template.Id,
          Version_Number__c = 1,
          Status__c = 'Draft',
          Body_Html__c = p.entry.bodyHtml,
          Css__c = p.entry.css
        )
      );
    }
    if (versions.isEmpty()) {
      return;
    }
    List<Database.SaveResult> savedVersions = Database.insert(
      versions,
      false,
      AccessLevel.USER_MODE
    );
    List<Document_Template__c> orphans = new List<Document_Template__c>();
    for (Integer i = 0; i < inserted.size(); i++) {
      Pending p = inserted[i];
      if (!savedVersions[i].isSuccess()) {
        orphans.add(p.template);
        skip(
          result,
          p.entry.name.trim(),
          messages(savedVersions[i].getErrors())
        );
        continue;
      }
      ImportedTemplate row = new ImportedTemplate();
      row.name = p.name;
      row.originalName = p.entry.name.trim();
      row.templateId = p.template.Id;
      row.versionId = versions[i].Id;
      row.warnings = p.warnings;
      result.created.add(row);
    }
    if (!orphans.isEmpty()) {
      Database.delete(orphans, AccessLevel.USER_MODE);
    }
  }

  private static void skip(
    ImportResult result,
    String name,
    List<String> reasons
  ) {
    SkippedTemplate s = new SkippedTemplate();
    s.name = String.isBlank(name) ? '(no name)' : name;
    s.reasons = reasons;
    result.skipped.add(s);
  }

  private static List<String> messages(List<Database.Error> errors) {
    List<String> out = new List<String>();
    for (Database.Error err : errors) {
      out.add(err.getMessage());
    }
    return out;
  }

  /** `name`, or the first of "name (2)", "name (3)"… that no template has, within 80 characters. */
  private static String freeName(String name, Set<String> taken) {
    String base = name.left(MAX_NAME);
    if (!taken.contains(base.toLowerCase())) {
      return base;
    }
    Integer n = 2;
    String candidate;
    do {
      String suffix = ' (' + n++ + ')';
      candidate = name.left(MAX_NAME - suffix.length()).trim() + suffix;
    } while (taken.contains(candidate.toLowerCase()));
    return candidate;
  }

  /** Why the entry can't be imported; empty when it can. */
  private static List<String> check(Entry e, ODTemplateCompiler.Template tpl) {
    List<String> reasons = new List<String>();
    if (String.isBlank(e.name)) {
      reasons.add('The template has no name.');
    }
    if (
      String.isNotBlank(e.templateType) &&
      !e.isBlock() &&
      !ODMergeService.TEMPLATE_TYPE_HTML.equalsIgnoreCase(e.templateType)
    ) {
      reasons.add(
        'Template type ' +
          e.templateType +
          ' can\'t be imported; only HTML templates and content blocks can.'
      );
      return reasons;
    }
    if (!e.isBlock()) {
      ODQueryPlanner.ObjectInfo info = ODQueryPlanner.info(e.rootObject);
      if (
        info == null ||
        !info.describe.isAccessible() ||
        !info.describe.isQueryable()
      ) {
        reasons.add(
          'Object ' +
            e.rootObject +
            ' does not exist in this org, or you can\'t read it.'
        );
      }
    }
    checkChoice(
      reasons,
      'pageSize',
      e.pageSize,
      Document_Template__c.Page_Size__c
    );
    checkChoice(
      reasons,
      'orientation',
      e.orientation,
      Document_Template__c.Orientation__c
    );
    checkChoice(
      reasons,
      'preferredRenderer',
      e.preferredRenderer,
      Document_Template__c.Preferred_Renderer__c
    );
    checkChoice(
      reasons,
      'outputFormat',
      e.outputFormat,
      Document_Template__c.Output_Format__c
    );
    if (e.marginMm != null && (e.marginMm < 0 || e.marginMm > 999.9)) {
      reasons.add('marginMm must be between 0 and 999.9.');
    }
    if (tpl == null) {
      reasons.add('The template has no body.');
      return reasons;
    }
    List<ODTemplateCompiler.TemplateError> errors = tpl.errors;
    for (Integer i = 0; i < errors.size() && i < MAX_ERRORS; i++) {
      reasons.add(errors[i].toString());
    }
    return reasons;
  }

  private static void checkChoice(
    List<String> reasons,
    String key,
    String value,
    Schema.SObjectField field
  ) {
    if (value == null) {
      return;
    }
    List<String> allowed = new List<String>();
    for (Schema.PicklistEntry p : field.getDescribe().getPicklistValues()) {
      if (p.isActive()) {
        allowed.add(p.getValue());
        if (p.getValue() == value) {
          return;
        }
      }
    }
    reasons.add(key + ' must be one of ' + String.join(allowed, ', ') + '.');
  }

  /** Problems that don't stop the import: File Ids and includes of blocks this org lacks. */
  private static List<String> warnings(
    Entry e,
    ODTemplateCompiler.Template tpl
  ) {
    List<String> out = new List<String>();
    String text =
      (e.bodyHtml == null ? '' : e.bodyHtml) +
      '\n' +
      (e.css == null ? '' : e.css);
    if (FILE_ID.matcher(text).find()) {
      out.add(
        'References a File by Id (068…). That File doesn\'t exist in this org: upload it again and update the reference.'
      );
    }
    // Each expansion can take a few queries; leave room for the inserts.
    if (
      !tpl.includes.isEmpty() &&
      Limits.getQueries() < Limits.getLimitQueries() - 20
    ) {
      for (
        ODTemplateCompiler.TemplateError err : ODContentBlocks.expand(
            e.bodyHtml,
            tpl,
            e.isBlock() ? e.name.trim() : null
          )
          .errors
      ) {
        out.add(
          err.toString() +
          ' Publish the content block in this org before you publish this template.'
        );
      }
    }
    return out;
  }

  private static Document_Template__c templateFor(Entry e, String name) {
    Document_Template__c t = new Document_Template__c(
      Name = name,
      Template_Type__c = e.isBlock()
        ? ODContentBlocks.TEMPLATE_TYPE_BLOCK
        : ODMergeService.TEMPLATE_TYPE_HTML,
      Root_Object__c = e.isBlock()
        ? null
        : ODQueryPlanner.info(e.rootObject).name,
      Description__c = e.description,
      Page_Size__c = e.pageSize == null ? 'A4' : e.pageSize,
      Orientation__c = e.orientation == null ? 'Portrait' : e.orientation,
      Margin_mm__c = e.marginMm == null ? 20 : e.marginMm,
      File_Name_Pattern__c = e.fileNamePattern,
      Preferred_Renderer__c = e.preferredRenderer == null
        ? 'Auto'
        : e.preferredRenderer,
      Email_Subject__c = e.emailSubject,
      Email_Body__c = e.emailBody,
      Active__c = true,
      Locked__c = false
    );
    if (e.outputFormat != null) {
      t.Output_Format__c = e.outputFormat;
    }
    return t;
  }
}
