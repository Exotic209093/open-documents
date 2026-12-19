/**
 * Word templates for Apex tests: small .docx packages built in the test, and Word templates
 * (Template_Type__c Word) whose version holds such a file.
 */
@IsTest
public class ODDocxTestData {
  public static final String W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  private static final String DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

  public static String run(String text) {
    return '<w:r><w:t xml:space="preserve">' + text + '</w:t></w:r>';
  }

  public static String para(String text) {
    return '<w:p>' + run(text) + '</w:p>';
  }

  public static String cell(String text) {
    return '<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>' +
      para(text) +
      '</w:tc>';
  }

  /** word/document.xml with the given body content. */
  public static String document(String body) {
    return DECLARATION +
      '<w:document xmlns:w="' +
      W +
      '"><w:body>' +
      body +
      '<w:sectPr/></w:body></w:document>';
  }

  /** A package with the given body content and the usual parts. */
  public static Blob docx(String body) {
    return docx(
      new Map<String, String>{ ODDocxPackage.DOCUMENT_PART => document(body) }
    );
  }

  /** A package with these parts (name to text), plus [Content_Types].xml and styles when missing. */
  public static Blob docx(Map<String, String> parts) {
    Compression.ZipWriter writer = new Compression.ZipWriter();
    if (!parts.containsKey('[Content_Types].xml')) {
      writer.addEntry(
        '[Content_Types].xml',
        Blob.valueOf(
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'
        )
      );
    }
    for (String name : parts.keySet()) {
      writer.addEntry(name, Blob.valueOf(parts.get(name)));
    }
    if (!parts.containsKey('word/styles.xml')) {
      writer.addEntry(
        'word/styles.xml',
        Blob.valueOf('<w:styles xmlns:w="' + W + '"/>')
      );
    }
    return writer.getArchive();
  }

  /** A Word template for Accounts: a name tag, a contact table row and a conditional paragraph. */
  public static Blob accountLetter() {
    return docx(
      para('Dear {{Name}},') +
        '<w:tbl><w:tr>' +
        cell('{{#each Contacts}}{{LastName}}') +
        cell('{{Title}}{{/each}}') +
        '</w:tr></w:tbl>' +
        para('{{#if Phone}}') +
        para('Phone: {{Phone}}') +
        para('{{/if}}')
    );
  }

  /** The parts of a package, as text. */
  public static Map<String, String> parts(Blob archive) {
    Compression.ZipReader reader = new Compression.ZipReader(archive);
    Map<String, String> out = new Map<String, String>();
    for (Compression.ZipEntry e : reader.getEntries()) {
      out.put(e.getName(), reader.extract(e).toString());
    }
    return out;
  }

  /** The <w:t> text of a part, paragraphs ended with "|". */
  public static String text(String xml) {
    Dom.Document doc = new Dom.Document();
    doc.load(xml);
    List<String> out = new List<String>();
    collect(doc.getRootElement(), out);
    return String.join(out, '');
  }

  private static void collect(Dom.XmlNode node, List<String> out) {
    for (Dom.XmlNode child : node.getChildElements()) {
      if (child.getNamespace() == W && child.getName() == 't') {
        out.add(child.getText());
      } else {
        collect(child, out);
        if (child.getNamespace() == W && child.getName() == 'p') {
          out.add('|');
        }
      }
    }
  }

  /**
   * Inserts an active Word template with one version in `status` (Draft or Published) whose Word file
   * is `docx` (none when null). A published version is the template's active version.
   */
  public static Document_Template__c wordTemplate(
    String name,
    String rootObject,
    Blob docx,
    String status
  ) {
    Document_Template__c t = new Document_Template__c(
      Name = name,
      Root_Object__c = rootObject,
      Template_Type__c = ODMergeService.TEMPLATE_TYPE_WORD,
      Output_Format__c = ODMergeService.FORMAT_DOCX,
      Active__c = true,
      Page_Size__c = 'A4',
      Orientation__c = 'Portrait',
      Margin_mm__c = 20,
      Preferred_Renderer__c = 'Auto'
    );
    insert t;
    Document_Template_Version__c v = new Document_Template_Version__c(
      Template__c = t.Id,
      Version_Number__c = 1,
      Status__c = 'Draft'
    );
    insert v;
    // A new record, so the master-detail field (not updateable) is not part of the update.
    v = new Document_Template_Version__c(Id = v.Id);
    if (docx != null) {
      ContentVersion cv = new ContentVersion(
        Title = name,
        PathOnClient = name + '.docx',
        VersionData = docx,
        FirstPublishLocationId = v.Id
      );
      insert cv;
      v.Source_Docx_Id__c = [
        SELECT ContentDocumentId
        FROM ContentVersion
        WHERE Id = :cv.Id
      ]
      .ContentDocumentId;
    }
    if (status == 'Published') {
      v.Status__c = 'Published';
    }
    update v;
    if (status == 'Published') {
      t.Active_Version__c = v.Id;
      update t;
    }
    return t;
  }

  /** The template's only (or latest) version Id. */
  public static Id versionId(Id templateId) {
    return [
      SELECT Id
      FROM Document_Template_Version__c
      WHERE Template__c = :templateId
      ORDER BY Version_Number__c DESC
      LIMIT 1
    ]
    .Id;
  }
}
