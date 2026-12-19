/**
 * Fills a Word template (.docx) for one record. The mergeable parts (word/document.xml, then the
 * headers and footers) are normalised with ODDocxNormalizer, joined into one source with a separator
 * that cannot occur in XML, and compiled once with ODTemplateCompiler (without HTML tracking). The data is planned and
 * resolved in user mode exactly as for an HTML template (ODQueryPlanner, ODDataResolver), the source
 * is rendered once with ODMergeEngine in XML text mode (Options.xmlText), and the result is split back
 * into parts with indexOf. Line feeds in values become <w:br/> in the run they are in. Pictures whose
 * alt text is {{image …}} are replaced through ODDocxImages; their expressions are appended to the
 * source and rendered with it. ODDocxPackage writes the file, copying every other part unchanged.
 *
 * ODDocxMerge.Result r = ODDocxMerge.fill(docxBlob, 'Account', accountId);
 */
public with sharing class ODDocxMerge {
  /** U+0001 is not allowed anywhere in an XML 1.0 document, so it never occurs in a Word part. */
  @TestVisible
  private static final String SEPARATOR = String.fromCharArray(
    new List<Integer>{ 1 }
  );
  private static final String LINE_BREAK = '</w:t><w:br/><w:t xml:space="preserve">';

  public static final String ERR_NO_RECORD = 'Record not found, or you don\'t have access to it.';
  public static final String ERR_PARTS = 'The Word template could not be filled: a block opened in one part (body, header or footer) must be closed in the same part.';

  /** The filled file and what it cost. */
  public class Result {
    public Blob docx;
    /** Planner, data and merge warnings, worded as for an HTML template. */
    public List<String> warnings = new List<String>();
    public Integer cpuMs;
    public Integer heapBytes;
    /** prepare's file name pattern merged for the record, as a .docx file name; null without one. */
    public String fileName;
    /** prepare's plain and HTML texts merged for the record, under the same keys. */
    public Map<String, String> texts = new Map<String, String>();
  }

  /**
   * A Word template compiled once for many records of its root object: prepare, then resolve the
   * records in one query set, then render each record.
   */
  public class Prepared {
    Blob docx;
    List<String> names;
    ODDocxImages images;
    /** Warnings from finding the picture placeholders (pictures in headers): one copy per record. */
    List<String> imageWarnings;
    ODTemplateCompiler.Template tpl;
    ODTemplateCompiler.Template fileTpl;
    Map<String, ODTemplateCompiler.Template> plainTpls = new Map<String, ODTemplateCompiler.Template>();
    Map<String, ODTemplateCompiler.Template> htmlTpls = new Map<String, ODTemplateCompiler.Template>();
    Map<String, String> rawTexts = new Map<String, String>();
    Set<String> globals = new Set<String>();
    List<String> warnings = new List<String>();
    /** The query plan of the tags, the file name pattern and the texts. */
    public ODQueryPlanner.Plan plan;
  }

  /** Times compileFile ran in this transaction (tests check one compile per template). */
  @TestVisible
  private static Integer compiles = 0;

  /**
   * Fills the tags of a .docx for one record of `rootObject`. Throws ODException when the file is not
   * a Word document (see ODDocxPackage.open), when the tags have errors (the first error's message),
   * when the record is of another object, and when the record is missing or not readable.
   */
  public static Result fill(Blob docx, String rootObject, Id recordId) {
    Integer cpu0 = Limits.getCpuTime();
    if (recordId == null) {
      throw new ODException(ERR_NO_RECORD);
    }
    Prepared p = prepare(docx, rootObject, null, null, null);
    String recordType = recordId.getSObjectType().getDescribe().getName();
    if (recordType != p.plan.objectName) {
      throw new ODException(
        'This template is for ' +
          p.plan.objectName +
          ' records, not ' +
          recordType +
          '.'
      );
    }
    ODDataResolver.Result data = resolve(p, new Set<Id>{ recordId });
    Result r = render(p, data, recordId, null);
    r.cpuMs = Limits.getCpuTime() - cpu0;
    return r;
  }

  /**
   * Opens, normalises and compiles the file once and plans its field paths together with those of
   * `fileNamePattern` (blank: no file name) and of the texts, which are merged with each record too:
   * `plainTexts` without escaping (an email subject), `htmlTexts` escaped as HTML (an email body). A
   * file name pattern with errors adds a warning and {{Name}} is used; a text with errors is returned
   * as it is. Throws ODException as fill does for the file.
   */
  public static Prepared prepare(
    Blob docx,
    String rootObject,
    String fileNamePattern,
    Map<String, String> plainTexts,
    Map<String, String> htmlTexts
  ) {
    return prepare(
      docx,
      rootObject,
      fileNamePattern,
      plainTexts,
      htmlTexts,
      null
    );
  }

  /** As above, planned with the pinned data model `model` (null for none). */
  public static Prepared prepare(
    Blob docx,
    String rootObject,
    String fileNamePattern,
    Map<String, String> plainTexts,
    Map<String, String> htmlTexts,
    ODDataModel.Definition model
  ) {
    Compiled c = compileFile(docx);
    Prepared p = new Prepared();
    p.docx = docx;
    p.names = c.names;
    p.images = c.images;
    p.imageWarnings = c.images.warnings.clone();
    p.tpl = c.tpl;
    Map<String, Set<String>> paths = new Map<String, Set<String>>();
    addPaths(paths, p.tpl);
    p.globals.addAll(p.tpl.globals);
    if (fileNamePattern != null) {
      String pattern = String.isBlank(fileNamePattern)
        ? ODMergeService.DEFAULT_FILE_NAME_PATTERN
        : fileNamePattern;
      p.fileTpl = ODTemplateCompiler.compile(pattern);
      if (!p.fileTpl.isValid()) {
        p.warnings.add(
          'The file name pattern has errors, so {{Name}} was used. ' +
          p.fileTpl.errors[0].toString()
        );
        p.fileTpl = ODTemplateCompiler.compile(
          ODMergeService.DEFAULT_FILE_NAME_PATTERN
        );
      }
      addPaths(paths, p.fileTpl);
      p.globals.addAll(p.fileTpl.globals);
    }
    compileTexts(p, plainTexts, p.plainTpls, paths);
    compileTexts(p, htmlTexts, p.htmlTpls, paths);
    p.plan = ODQueryPlanner.plan(rootObject, paths, model);
    return p;
  }

  /** Reads the records for the prepared template in one query set (user mode, ODDataResolver). */
  public static ODDataResolver.Result resolve(Prepared p, Set<Id> recordIds) {
    Set<Id> ids = new Set<Id>();
    for (Id rid : recordIds) {
      if (rid != null) {
        ids.add(rid);
      }
    }
    return ODDataResolver.resolve(p.plan, ids);
  }

  /**
   * Fills the prepared template for one record of `data`, with dates, numbers and currency formatted
   * for `locale` (null: the running user's). Throws ODException ERR_NO_RECORD when the record is not in
   * `data`, and ERR_PARTS when a block spans parts.
   */
  public static Result render(
    Prepared p,
    ODDataResolver.Result data,
    Id recordId,
    ODLocale locale
  ) {
    Integer cpu0 = Limits.getCpuTime();
    Map<String, Object> rec = recordId == null
      ? null
      : data.records.get(recordId);
    ODDataResolver.Failure failure = recordId == null
      ? null
      : data.failures.get(recordId);
    if (failure != null) {
      ODDataResolver.DataException e = new ODDataResolver.DataException(
        failure.message
      );
      e.code = failure.code;
      throw e;
    }
    if (rec == null) {
      throw new ODException(ERR_NO_RECORD);
    }
    Map<String, Object> globals = ODMergeEngine.defaultGlobals(
      p.globals,
      locale
    );
    if (p.globals.contains(ODTemplateCompiler.DATA_GLOBAL)) {
      globals.put(
        ODTemplateCompiler.DATA_GLOBAL,
        ODMergeService.dataGlobal(data, recordId)
      );
    }
    if (p.globals.contains('record')) {
      globals.put(
        'record',
        ODMergeService.recordGlobal(recordId, p.plan.objectName)
      );
    }
    ODMergeEngine.Options mergeOptions = new ODMergeEngine.Options();
    mergeOptions.xmlText = true;
    mergeOptions.locale = locale;
    ODMergeEngine.Output o = ODMergeEngine.render(
      p.tpl,
      rec,
      globals,
      mergeOptions
    );

    ODDocxPackage pkg = ODDocxPackage.open(p.docx);
    List<String> merged = splitParts(o.html, p.names.size() + p.images.size());
    List<String> imageValues = new List<String>();
    for (Integer i = p.names.size(); i < merged.size(); i++) {
      imageValues.add(merged[i]);
    }
    p.images.warnings.clear();
    p.images.warnings.addAll(p.imageWarnings);
    merged[0] = p.images.apply(pkg, merged[0], imageValues);
    for (Integer i = 0; i < p.names.size(); i++) {
      pkg.putText(p.names[i], breakLines(merged[i]));
    }
    merged = null;
    Result r = new Result();
    r.docx = pkg.toBlob();
    r.warnings.addAll(p.warnings);
    r.warnings.addAll(p.plan.warnings);
    r.warnings.addAll(data.warnings);
    r.warnings.addAll(o.warnings);
    r.warnings.addAll(p.images.warnings);

    ODMergeEngine.Options plainOpts = new ODMergeEngine.Options();
    plainOpts.escape = false;
    plainOpts.locale = locale;
    if (p.fileTpl != null) {
      r.fileName = ODMergeService.safeFileName(
        ODMergeEngine.render(p.fileTpl, rec, globals, plainOpts).html,
        ODMergeService.FORMAT_DOCX
      );
    }
    r.texts.putAll(p.rawTexts);
    for (String key : p.plainTpls.keySet()) {
      r.texts.put(
        key,
        ODMergeEngine.render(p.plainTpls.get(key), rec, globals, plainOpts).html
      );
    }
    ODMergeEngine.Options htmlOpts = new ODMergeEngine.Options();
    htmlOpts.locale = locale;
    for (String key : p.htmlTpls.keySet()) {
      r.texts.put(
        key,
        ODMergeEngine.render(p.htmlTpls.get(key), rec, globals, htmlOpts).html
      );
    }
    r.cpuMs = Limits.getCpuTime() - cpu0;
    r.heapBytes = Limits.getHeapSize();
    return r;
  }

  private static void compileTexts(
    Prepared p,
    Map<String, String> texts,
    Map<String, ODTemplateCompiler.Template> target,
    Map<String, Set<String>> paths
  ) {
    if (texts == null) {
      return;
    }
    for (String key : texts.keySet()) {
      String text = texts.get(key);
      ODTemplateCompiler.Template t = String.isBlank(text)
        ? null
        : ODTemplateCompiler.compile(text);
      if (t == null || !t.isValid()) {
        p.rawTexts.put(key, text);
        continue;
      }
      target.put(key, t);
      addPaths(paths, t);
      p.globals.addAll(t.globals);
    }
  }

  private static void addPaths(
    Map<String, Set<String>> paths,
    ODTemplateCompiler.Template t
  ) {
    Map<String, Set<String>> more = t.collectFieldPaths();
    for (String ctx : more.keySet()) {
      if (!paths.containsKey(ctx)) {
        paths.put(ctx, new Set<String>());
      }
      paths.get(ctx).addAll(more.get(ctx));
    }
  }

  /**
   * The field paths of a Word template's tags (body, headers, footers and picture alt texts), keyed by
   * loop context as ODTemplateCompiler.Template.collectFieldPaths returns them, for the query plan
   * stored at publish. Throws ODException as fill does for a file that is not a Word document or whose
   * tags have errors.
   */
  public static Map<String, Set<String>> fieldPaths(Blob docx) {
    return compileFile(docx).tpl.collectFieldPaths();
  }

  /**
   * The latest version of each File (ContentDocument Id) the running user can read, in user mode, by
   * ContentDocument Id. Blank values, values that are not ContentDocument Ids, and Files that are
   * missing or not readable are left out. A Word template's file is
   * Document_Template_Version__c.Source_Docx_Id__c.
   */
  public static Map<Id, Blob> loadFiles(Set<String> contentDocumentIds) {
    Set<Id> ids = new Set<Id>();
    if (contentDocumentIds != null) {
      for (String s : contentDocumentIds) {
        Id did = toDocumentId(s);
        if (did != null) {
          ids.add(did);
        }
      }
    }
    Map<Id, Blob> out = new Map<Id, Blob>();
    if (ids.isEmpty()) {
      return out;
    }
    for (ContentVersion cv : [
      SELECT ContentDocumentId, VersionData
      FROM ContentVersion
      WHERE ContentDocumentId IN :ids AND IsLatest = TRUE
      WITH USER_MODE
    ]) {
      out.put(cv.ContentDocumentId, cv.VersionData);
    }
    return out;
  }

  /** The value as a ContentDocument Id, or null when it is blank or not one. */
  public static Id toDocumentId(String value) {
    if (String.isBlank(value)) {
      return null;
    }
    try {
      Id did = Id.valueOf(value.trim());
      return did.getSObjectType() == ContentDocument.SObjectType ? did : null;
    } catch (Exception e) {
      return null;
    }
  }

  /** The opened package, its mergeable parts, their picture placeholders and the compiled source. */
  private class Compiled {
    ODDocxPackage pkg;
    List<String> names;
    ODDocxImages images;
    ODTemplateCompiler.Template tpl;
  }

  /**
   * Opens and normalises the file and compiles its parts once. Throws ODException for a file that is not
   * a Word document, and with the first compiler error.
   */
  private static Compiled compileFile(Blob docx) {
    compiles++;
    Compiled c = new Compiled();
    c.pkg = ODDocxPackage.open(docx);
    c.names = c.pkg.partNames();
    List<String> sources = new List<String>();
    for (String name : c.names) {
      sources.add(ODDocxNormalizer.normalise(c.pkg.readText(name)));
    }
    c.images = ODDocxImages.prepare(c.pkg, c.names, sources);
    // Tags in a normalised part sit in element text or quoted attributes, where escaping is enough,
    // so HTML tracking is skipped ({{{ }}} is escaped too).
    c.tpl = ODTemplateCompiler.compile(
      String.join(sources, SEPARATOR) + c.images.source(SEPARATOR),
      false
    );
    if (!c.tpl.isValid()) {
      throw new ODException(c.tpl.errors[0].message);
    }
    return c;
  }

  /**
   * Splits the rendered source at SEPARATOR with indexOf (String.split throws "Regex too complicated"
   * on large parts). Throws ODException when the number of parts changed, which happens when a block
   * spans two parts.
   */
  @TestVisible
  private static List<String> splitParts(String rendered, Integer count) {
    List<String> parts = new List<String>();
    Integer start = 0;
    Integer at = rendered.indexOf(SEPARATOR);
    while (at >= 0) {
      parts.add(rendered.substring(start, at));
      start = at + SEPARATOR.length();
      at = rendered.indexOf(SEPARATOR, start);
    }
    parts.add(rendered.substring(start));
    if (parts.size() != count) {
      throw new ODException(ERR_PARTS);
    }
    return parts;
  }

  /**
   * Turns each line feed (with any carriage return just before it) inside a <w:t> element into a line break
   * in the same run: the text element is closed, <w:br/> added and a new text element opened. Line
   * feeds anywhere else (between elements, in attribute values) are left as they are. Normalised
   * parts hold no line feeds of their own, so these come from field values.
   */
  @TestVisible
  private static String breakLines(String xml) {
    Integer nl = xml.indexOf('\n');
    if (nl < 0) {
      return xml;
    }
    List<String> out = new List<String>();
    Integer start = 0;
    while (nl >= 0) {
      if (inText(xml, nl)) {
        Integer cut = nl > start && xml.charAt(nl - 1) == 13 ? nl - 1 : nl;
        out.add(xml.substring(start, cut));
        out.add(LINE_BREAK);
        start = nl + 1;
      }
      nl = xml.indexOf('\n', nl + 1);
    }
    out.add(xml.substring(start));
    return String.join(out, '');
  }

  /** True when the position is in the text of a <w:t> element: the last markup before it opens one. */
  private static Boolean inText(String xml, Integer pos) {
    Integer lt = xml.lastIndexOf('<', pos);
    if (lt < 0) {
      return false;
    }
    String head = xml.substring(lt, Math.min(lt + 5, xml.length()));
    return head == '<w:t>' || head == '<w:t ';
  }
}
