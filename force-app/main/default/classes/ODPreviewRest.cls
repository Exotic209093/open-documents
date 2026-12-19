/**
 * REST API: POST /services/apexrest/opendocs/v1/preview
 * A dry-run merge, so a client (an agent) can check what a template puts in a document without
 * generating a file. Saves nothing: no File, no Document_Generation__c row.
 * Body: {"templateId": "a00...", "recordId": "006..."} merges the template's published version;
 *       {"html": "...", "css": "...", "rootObject": "Opportunity", "recordId": "006..."} merges an
 *       unsaved draft (rootObject defaults to the record's object). Optional "as": "text" (default;
 *       markup stripped, table rows as tab-separated cells) or "html" (the full merged document),
 *       and "maxChars" (text defaults to 4,000; html is whole unless maxChars is given). Text
 *       converts the first 100,000 characters of the body, with a warning when it is longer.
 * Response 200: {out, w, queryMs, mergeMs}; w holds the merge warnings (for example a field the
 * caller can't read, which merges blank). Errors are {errorCode, message}: 400 INVALID_REQUEST,
 * 404 TEMPLATE_NOT_FOUND or RECORD_NOT_FOUND, 422 for the rest.
 */
@RestResource(urlMapping='/opendocs/v1/preview/*')
global with sharing class ODPreviewRest {
  public static final Integer DEFAULT_TEXT_CHARS = 4000;
  public static final Integer MAX_HTML_CHARS = 131072;
  /** The most body HTML converted to text: keeps each regular expression below Apex's limit. */
  public static final Integer TEXT_SOURCE_CHARS = 100000;
  /** The tag patterns run on pieces this long (cut before a tag), as one long string can exceed it. */
  private static final Integer TEXT_PIECE_CHARS = 10000;
  private static final Integer MAX_INTEGER = 2147483647;
  private static final String AS_TEXT = 'text';
  private static final String AS_HTML = 'html';

  /** A failure answered with { errorCode, message } and its status. */
  private class PreviewException extends Exception {
    Integer status;
    String code;
  }

  @HttpPost
  global static void preview() {
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    try {
      ODRest.respond(
        res,
        200,
        run(ODRest.parseBody(RestContext.request)),
        false
      );
    } catch (ODRest.FieldException e) {
      ODRest.respondError(
        res,
        400,
        ODGenerationService.ERR_INVALID_REQUEST,
        e.getMessage()
      );
    } catch (PreviewException e) {
      ODRest.respondError(res, e.status, e.code, e.getMessage());
    } catch (Exception e) {
      ODRest.respondError(
        res,
        422,
        ODGenerationService.ERR_MERGE_FAILED,
        e.getMessage()
      );
    }
  }

  private static Map<String, Object> run(Map<String, Object> body) {
    Id templateId = ODRest.idField(body, 'templateId');
    String html = ODRest.textField(body, 'html');
    String css = ODRest.textField(body, 'css');
    String rootObject = ODRest.textField(body, 'rootObject');
    Id recordId = ODRest.idField(body, 'recordId');
    String mode = asField(body, 'as');
    Integer maxChars = positiveIntegerField(body, 'maxChars');
    if (recordId == null) {
      throw new ODRest.FieldException('Provide recordId.');
    }
    if (templateId == null && String.isBlank(html)) {
      throw new ODRest.FieldException(
        'Provide templateId, or html with the draft template.'
      );
    }
    if (templateId != null && String.isNotBlank(html)) {
      throw new ODRest.FieldException('Provide templateId or html, not both.');
    }
    if (html != null && html.length() > MAX_HTML_CHARS) {
      throw new ODRest.FieldException(
        '"html" is longer than ' + MAX_HTML_CHARS + ' characters.'
      );
    }
    ODMergeService.Source src = templateId != null
      ? publishedSource(templateId)
      : draftSource(html, css, rootObject, recordId);
    String recordType = String.valueOf(recordId.getSObjectType());
    if (!recordType.equalsIgnoreCase(src.rootObject)) {
      throw failure(
        422,
        ODGenerationService.ERR_WRONG_OBJECT,
        'The template is for ' +
          src.rootObject +
          ' records, not ' +
          recordType +
          '.'
      );
    }
    ODMergeService.MergeResult r = ODMergeService.mergeMany(
        src,
        new List<Id>{ recordId }
      )
      .get(recordId);
    if (r == null) {
      throw failure(
        404,
        ODGenerationService.ERR_RECORD_NOT_FOUND,
        'Record ' +
          recordId +
          ' was not found, or you don\'t have access to it.'
      );
    }
    List<String> warnings = r.warnings == null
      ? new List<String>()
      : r.warnings;
    String out = mode == AS_HTML ? r.html : toText(r.html, warnings);
    if (maxChars == null && mode == AS_TEXT) {
      maxChars = DEFAULT_TEXT_CHARS;
    }
    if (maxChars != null && out.length() > maxChars) {
      warnings.add(
        'Cut to ' +
          maxChars +
          ' of ' +
          out.length() +
          ' characters. Send a larger maxChars to see more.'
      );
      out = out.left(maxChars);
    }
    return new Map<String, Object>{
      'out' => out,
      'w' => warnings,
      'queryMs' => r.queryMs,
      'mergeMs' => r.mergeMs
    };
  }

  /** The template's published version, checked like generation checks it (user mode). */
  private static ODMergeService.Source publishedSource(Id templateId) {
    List<Document_Template__c> rows = templateId.getSObjectType() ==
      Document_Template__c.SObjectType
      ? [
          SELECT Id, Name, Active__c, Active_Version__c, Required_Permission__c
          FROM Document_Template__c
          WHERE Id = :templateId
          WITH USER_MODE
          LIMIT 1
        ]
      : new List<Document_Template__c>();
    if (rows.isEmpty()) {
      throw failure(
        404,
        ODGenerationService.ERR_TEMPLATE_NOT_FOUND,
        'Template "' + templateId + '" was not found.'
      );
    }
    Document_Template__c t = rows[0];
    if (!ODTemplateAccess.canUse(t)) {
      throw failure(
        422,
        ODGenerationService.ERR_TEMPLATE_NO_ACCESS,
        ODTemplateAccess.noAccessMessage(t.Name)
      );
    }
    if (t.Active__c != true) {
      throw failure(
        422,
        ODGenerationService.ERR_TEMPLATE_INACTIVE,
        'Template "' + t.Name + '" is not active.'
      );
    }
    if (t.Active_Version__c == null) {
      throw failure(
        422,
        ODGenerationService.ERR_NO_PUBLISHED_VERSION,
        'Template "' +
          t.Name +
          '" has no published version. Send its html to preview a draft.'
      );
    }
    return ODMergeService.loadVersion(t.Active_Version__c);
  }

  /** An unsaved draft, as ODMergeService.mergeDraft builds it. */
  private static ODMergeService.Source draftSource(
    String html,
    String css,
    String rootObject,
    Id recordId
  ) {
    ODMergeService.Source src = new ODMergeService.Source();
    src.bodyHtml = html;
    src.css = css;
    src.rootObject = String.isBlank(rootObject)
      ? String.valueOf(recordId.getSObjectType())
      : rootObject.trim();
    return src;
  }

  /**
   * Readable text from a merged HTML document: the body only, without style and script, each
   * block element on its own line (no blank lines), list items as "- ", each table row on one line
   * with its cells separated by tabs, entities decoded and whitespace collapsed as a browser would.
   * Only the first TEXT_SOURCE_CHARS of the body are converted; a longer body adds a warning.
   */
  @TestVisible
  private static String toText(String html, List<String> warnings) {
    String s = html == null ? '' : html;
    Integer bodyAt = s.indexOfIgnoreCase('<body');
    if (bodyAt >= 0) {
      Integer gt = s.indexOf('>', bodyAt);
      s = gt < 0 ? '' : s.substring(gt + 1);
    }
    if (s.length() > TEXT_SOURCE_CHARS) {
      Integer cut = s.lastIndexOf('<', TEXT_SOURCE_CHARS);
      s = s.left(cut > 0 ? cut : TEXT_SOURCE_CHARS);
      warnings.add(
        'Only the first ' +
          TEXT_SOURCE_CHARS +
          ' characters of the merged HTML were converted to text. Send "as": "html" to see all of it.'
      );
    }
    s = s.replaceAll('(?is)<(style|script)\\b.*?</\\1\\s*>', ' ')
      .replaceAll('(?s)<!--.*?-->', ' ');
    List<String> pieces = new List<String>();
    Integer at = 0;
    while (at < s.length()) {
      Integer to = s.length();
      if (at + TEXT_PIECE_CHARS < to) {
        to = s.lastIndexOf('<', at + TEXT_PIECE_CHARS);
        if (to <= at) {
          to = s.indexOf('<', at + TEXT_PIECE_CHARS);
          to = to < 0 ? s.length() : to;
        }
      }
      pieces.add(tagsToText(s.substring(at, to)));
      at = to;
    }
    s = String.join(pieces, '')
      .unescapeHtml4()
      .replaceAll('\\u00A0', ' ')
      .replaceAll(' *\\t *', '\t')
      .replaceAll(' *\\n *', '\n')
      .replaceAll('\\t+\\n', '\n')
      .replaceAll('\\n{2,}', '\n');
    return s.trim();
  }

  /** Block tags to line breaks and the other tags removed, in a piece of HTML that ends before a tag. */
  private static String tagsToText(String s) {
    return s.replaceAll('\\s+', ' ')
      .replaceAll('(?i)\\s*</t[dh]\\s*>', '\t')
      .replaceAll('(?i)<br\\b[^>]*>', '\n')
      .replaceAll('(?i)<li\\b[^>]*>', '\n- ')
      .replaceAll(
        '(?i)</?(p|div|h[1-6]|tr|table|thead|tbody|tfoot|ul|ol|li|dl|dt|dd|section|article|header|footer|blockquote|pre|hr|caption|figure)\\b[^>]*>',
        '\n'
      )
      .replaceAll('<[^>]*>', '');
  }

  private static String asField(Map<String, Object> body, String key) {
    String v = ODRest.textField(body, key);
    if (String.isBlank(v)) {
      return AS_TEXT;
    }
    String mode = v.trim().toLowerCase();
    if (mode != AS_TEXT && mode != AS_HTML) {
      throw new ODRest.FieldException(
        '"' + key + '" must be "text" or "html".'
      );
    }
    return mode;
  }

  private static Integer positiveIntegerField(
    Map<String, Object> body,
    String key
  ) {
    Object v = body.get(key);
    if (v == null) {
      return null;
    }
    Decimal d = v instanceof Integer
      ? (Decimal) (Integer) v
      : v instanceof Long
          ? (Decimal) (Long) v
          : v instanceof Decimal ? (Decimal) v : null;
    if (d != null && d > 0 && d == d.round(System.RoundingMode.DOWN)) {
      // Above the largest Integer is "all of it".
      return d > MAX_INTEGER ? MAX_INTEGER : d.intValue();
    }
    throw new ODRest.FieldException(
      '"' + key + '" must be a whole number above 0.'
    );
  }

  private static PreviewException failure(
    Integer status,
    String code,
    String message
  ) {
    PreviewException e = new PreviewException(message);
    e.status = status;
    e.code = code;
    return e;
  }
}
