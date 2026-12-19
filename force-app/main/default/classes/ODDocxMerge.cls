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
  }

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
    Compiled c = compileFile(docx);
    ODDocxPackage pkg = c.pkg;
    List<String> names = c.names;
    ODDocxImages images = c.images;
    ODTemplateCompiler.Template tpl = c.tpl;

    ODQueryPlanner.Plan plan = ODQueryPlanner.plan(
      rootObject,
      tpl.collectFieldPaths()
    );
    String recordType = recordId.getSObjectType().getDescribe().getName();
    if (recordType != plan.objectName) {
      throw new ODException(
        'This template is for ' +
          plan.objectName +
          ' records, not ' +
          recordType +
          '.'
      );
    }
    ODDataResolver.Result data = ODDataResolver.resolve(
      plan,
      new Set<Id>{ recordId }
    );
    Map<String, Object> rec = data.records.get(recordId);
    if (rec == null) {
      throw new ODException(ERR_NO_RECORD);
    }
    Map<String, Object> globals = ODMergeEngine.defaultGlobals(tpl.globals);
    if (tpl.globals.contains('record')) {
      globals.put(
        'record',
        ODMergeService.recordGlobal(recordId, plan.objectName)
      );
    }
    ODMergeEngine.Options mergeOptions = new ODMergeEngine.Options();
    mergeOptions.xmlText = true;
    ODMergeEngine.Output o = ODMergeEngine.render(
      tpl,
      rec,
      globals,
      mergeOptions
    );

    List<String> merged = splitParts(o.html, names.size() + images.size());
    List<String> imageValues = new List<String>();
    for (Integer i = names.size(); i < merged.size(); i++) {
      imageValues.add(merged[i]);
    }
    merged[0] = images.apply(pkg, merged[0], imageValues);
    for (Integer i = 0; i < names.size(); i++) {
      pkg.putText(names[i], breakLines(merged[i]));
    }
    Result r = new Result();
    r.docx = pkg.toBlob();
    r.warnings.addAll(plan.warnings);
    r.warnings.addAll(data.warnings);
    r.warnings.addAll(o.warnings);
    r.warnings.addAll(images.warnings);
    r.cpuMs = Limits.getCpuTime() - cpu0;
    r.heapBytes = Limits.getHeapSize();
    return r;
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
