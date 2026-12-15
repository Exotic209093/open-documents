/**
 * Opens a Word file (.docx) and writes it back. The mergeable parts are read as text; every part the
 * caller does not replace is copied into the new archive as it was (ZipWriter.addEntry(ZipEntry)),
 * so large parts such as styles.xml are never decompressed into Apex strings.
 *
 * ODDocxPackage pkg = ODDocxPackage.open(docxBlob);
 * for (String name : pkg.partNames()) { pkg.putText(name, fill(pkg.readText(name))); }
 * Blob filled = pkg.toBlob();
 */
public with sharing class ODDocxPackage {
  public static final String DOCUMENT_PART = 'word/document.xml';
  public static final String ERR_NOT_ZIP = 'The file is not a Word document (.docx): it could not be opened as a zip package.';
  public static final String ERR_NO_DOCUMENT = 'The file is not a Word document (.docx): it has no word/document.xml part.';

  /** Limits for check(). A package over any of them is refused. */
  public static final Integer MAX_ENTRIES = 2000;
  public static final Integer MAX_PART_BYTES = 4 * 1024 * 1024;
  public static final Integer MAX_TOTAL_BYTES = 20 * 1024 * 1024;

  public static final String SEVERITY_ERROR = 'error';
  public static final String SEVERITY_WARNING = 'warning';

  public static final String CODE_MACROS = 'MACROS';
  public static final String CODE_TOO_MANY_PARTS = 'TOO_MANY_PARTS';
  public static final String CODE_PART_TOO_LARGE = 'PART_TOO_LARGE';
  public static final String CODE_TOO_LARGE = 'TOO_LARGE';
  public static final String CODE_EXTERNAL_LINK = 'EXTERNAL_LINK';

  private static final String CONTENT_TYPES_PART = '[Content_Types].xml';
  private static final String VBA_PART = 'word/vbaProject.bin';

  /** Lowered by tests so the size limits can be reached without building megabytes in Apex. */
  @TestVisible
  private static Integer maxEntries = MAX_ENTRIES;
  @TestVisible
  private static Integer maxPartBytes = MAX_PART_BYTES;
  @TestVisible
  private static Integer maxTotalBytes = MAX_TOTAL_BYTES;

  private static final Pattern HEADER_FOOTER = Pattern.compile(
    '^word/(header|footer)[0-9]*\\.xml$'
  );

  /** One finding of check(). */
  public class Problem {
    /** `error` (the file is refused) or `warning`. */
    @AuraEnabled
    public String severity;
    /** Stable key: one of the CODE_ constants. */
    @AuraEnabled
    public String code;
    /** The part the problem is in; null when it is about the whole file. */
    @AuraEnabled
    public String part;
    @AuraEnabled
    public String message;

    public Problem(String severity, String code, String part, String message) {
      this.severity = severity;
      this.code = code;
      this.part = part;
      this.message = message;
    }
  }

  private final Compression.ZipReader reader;
  private final List<Compression.ZipEntry> entries;
  private final Map<String, Compression.ZipEntry> entriesByName = new Map<String, Compression.ZipEntry>();
  /** Replaced or added parts, by name. */
  private final Map<String, Blob> written = new Map<String, Blob>();
  /** Names of added parts that the archive did not have, in the order they were put. */
  private final List<String> added = new List<String>();

  private ODDocxPackage(
    Compression.ZipReader reader,
    List<Compression.ZipEntry> entries
  ) {
    this.reader = reader;
    this.entries = entries;
    for (Compression.ZipEntry e : entries) {
      entriesByName.put(e.getName(), e);
    }
  }

  /**
   * Opens a .docx. Throws ODException (ERR_NOT_ZIP) when the bytes are not a zip archive and
   * (ERR_NO_DOCUMENT) when the archive has no word/document.xml.
   */
  public static ODDocxPackage open(Blob docx) {
    if (docx == null || docx.size() == 0) {
      throw new ODException(ERR_NOT_ZIP);
    }
    ODDocxPackage pkg;
    try {
      Compression.ZipReader reader = new Compression.ZipReader(docx);
      pkg = new ODDocxPackage(reader, reader.getEntries());
    } catch (Exception e) {
      throw new ODException(ERR_NOT_ZIP);
    }
    if (!pkg.entriesByName.containsKey(DOCUMENT_PART)) {
      throw new ODException(ERR_NO_DOCUMENT);
    }
    return pkg;
  }

  /**
   * The parts that can hold tags: word/document.xml first, then word/header*.xml and
   * word/footer*.xml in name order.
   */
  public List<String> partNames() {
    List<String> others = new List<String>();
    for (String name : entriesByName.keySet()) {
      if (HEADER_FOOTER.matcher(name).matches()) {
        others.add(name);
      }
    }
    others.sort();
    List<String> names = new List<String>{ DOCUMENT_PART };
    names.addAll(others);
    return names;
  }

  /**
   * Checks the file as it was opened, before it becomes a template. Errors: macros
   * (word/vbaProject.bin or a macro-enabled content type such as .docm or .dotm), more than
   * MAX_ENTRIES entries, a mergeable part (see partNames) over MAX_PART_BYTES uncompressed, or
   * more than MAX_TOTAL_BYTES uncompressed in all. Warnings: relationships with
   * TargetMode="External" other than hyperlinks (an attached template, a linked picture), one per
   * part. Sizes come from the zip directory, so no part is decompressed to measure it. An empty list
   * means the file passed.
   */
  public List<Problem> check() {
    List<Problem> problems = new List<Problem>();
    if (entries.size() > maxEntries) {
      problems.add(
        new Problem(
          SEVERITY_ERROR,
          CODE_TOO_MANY_PARTS,
          null,
          'The Word file has ' +
            entries.size() +
            ' parts; the limit is ' +
            maxEntries +
            '.'
        )
      );
    }
    if (hasMacros()) {
      problems.add(
        new Problem(
          SEVERITY_ERROR,
          CODE_MACROS,
          entriesByName.containsKey(VBA_PART) ? VBA_PART : CONTENT_TYPES_PART,
          'The Word file contains macros. Save it as a Word Document (.docx) without macros and upload it again.'
        )
      );
    }
    Long total = 0;
    for (Compression.ZipEntry e : entries) {
      total += uncompressedSize(e);
    }
    if (total > maxTotalBytes) {
      problems.add(
        new Problem(
          SEVERITY_ERROR,
          CODE_TOO_LARGE,
          null,
          'The Word file is ' +
            megabytes(total) +
            ' MB when unpacked; the limit is ' +
            megabytes(maxTotalBytes) +
            ' MB.'
        )
      );
    }
    for (String name : partNames()) {
      Long size = uncompressedSize(entriesByName.get(name));
      if (size > maxPartBytes) {
        problems.add(
          new Problem(
            SEVERITY_ERROR,
            CODE_PART_TOO_LARGE,
            name,
            name +
              ' is ' +
              megabytes(size) +
              ' MB when unpacked; the limit for a part with tags is ' +
              megabytes(maxPartBytes) +
              ' MB.'
          )
        );
      }
    }
    for (Compression.ZipEntry e : entries) {
      String name = e.getName();
      if (name.endsWith('.rels') && uncompressedSize(e) <= maxPartBytes) {
        List<String> types = externalTypes(reader.extract(e).toString());
        if (!types.isEmpty()) {
          String part = sourcePart(name);
          problems.add(
            new Problem(
              SEVERITY_WARNING,
              CODE_EXTERNAL_LINK,
              part,
              part +
                ' links to content outside the file (' +
                String.join(types, ', ') +
                '). Word may fetch it when the document is opened; remove the link or embed the content.'
            )
          );
        }
      }
    }
    return problems;
  }

  private Boolean hasMacros() {
    if (entriesByName.containsKey(VBA_PART)) {
      return true;
    }
    Compression.ZipEntry types = entriesByName.get(CONTENT_TYPES_PART);
    return types != null &&
      uncompressedSize(types) <= maxPartBytes &&
      reader.extract(types).toString().containsIgnoreCase('macroEnabled');
  }

  private static Long uncompressedSize(Compression.ZipEntry e) {
    Long size = e == null ? null : e.getUncompressedSize();
    return size == null ? 0 : size;
  }

  private static String megabytes(Long bytes) {
    return String.valueOf(
      Decimal.valueOf(bytes).divide(1024 * 1024, 1, System.RoundingMode.UP)
    );
  }

  /**
   * The short relationship types (attachedTemplate, image, …) of external relationships in a .rels
   * part, hyperlinks excepted, without repeats. Scans with indexOf, so a part of any size is safe.
   */
  @TestVisible
  private static List<String> externalTypes(String rels) {
    Set<String> types = new Set<String>();
    Integer at = rels.indexOf('<Relationship ');
    while (at >= 0) {
      Integer close = rels.indexOf('>', at);
      if (close < 0) {
        break;
      }
      String element = rels.substring(at, close);
      if (attribute(element, 'TargetMode') == 'External') {
        String type = attribute(element, 'Type');
        String shortType = type == null ? '' : type.substringAfterLast('/');
        if (shortType != 'hyperlink') {
          types.add(String.isBlank(shortType) ? 'unknown' : shortType);
        }
      }
      at = rels.indexOf('<Relationship ', close);
    }
    return new List<String>(types);
  }

  private static String attribute(String element, String name) {
    for (String quote : new List<String>{ '"', '\'' }) {
      Integer start = element.indexOf(' ' + name + '=' + quote);
      if (start >= 0) {
        start += name.length() + 3;
        Integer stop = element.indexOf(quote, start);
        return stop < 0 ? null : element.substring(start, stop);
      }
    }
    return null;
  }

  /** word/_rels/settings.xml.rels → word/settings.xml; _rels/.rels (the package's own) stays as it is. */
  private static String sourcePart(String relsName) {
    String dir = relsName.substringBeforeLast('_rels/');
    String file = relsName.substringAfterLast('_rels/').removeEnd('.rels');
    return String.isBlank(file) ? relsName : dir + file;
  }

  /** True when the package has a part of that name (in the file or put since it was opened). */
  public Boolean hasPart(String name) {
    return written.containsKey(name) || entriesByName.containsKey(name);
  }

  /** A part as UTF-8 text (the replaced text when it was put); null when there is no such part. */
  public String readText(String name) {
    if (written.containsKey(name)) {
      return written.get(name).toString();
    }
    Compression.ZipEntry e = entriesByName.get(name);
    return e == null ? null : reader.extract(e).toString();
  }

  /** Replaces a part, or adds it, with UTF-8 text. */
  public void putText(String name, String xml) {
    putBinary(name, Blob.valueOf(xml == null ? '' : xml));
  }

  /** Replaces a part, or adds it (for example word/media/od1.png), with bytes. */
  public void putBinary(String name, Blob data) {
    if (String.isBlank(name)) {
      throw new ODException('A part of a Word file needs a name.');
    }
    if (!hasPart(name)) {
      added.add(name);
    }
    written.put(name, data == null ? Blob.valueOf('') : data);
  }

  /**
   * Writes the package: parts that were put are compressed again, every other entry is copied
   * unchanged, in the original order; added parts follow.
   */
  public Blob toBlob() {
    Compression.ZipWriter writer = new Compression.ZipWriter();
    for (Compression.ZipEntry e : entries) {
      String name = e.getName();
      if (written.containsKey(name)) {
        writer.addEntry(name, written.get(name));
      } else {
        writer.addEntry(e);
      }
    }
    for (String name : added) {
      writer.addEntry(name, written.get(name));
    }
    return writer.getArchive();
  }
}
