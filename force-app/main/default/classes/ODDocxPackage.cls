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

  private static final Pattern HEADER_FOOTER = Pattern.compile(
    '^word/(header|footer)[0-9]*\\.xml$'
  );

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
