/**
 * Record searches that still work when Shield Platform Encryption covers the field being searched.
 * Encrypted fields can't be used in SOQL LIKE filters or ORDER BY, so searches on them use SOSL
 * in user mode, and the caller sorts the rows in Apex with sortBy.
 */
public with sharing class ODRecordSearch {
  /** SOSL search group: the object's name fields only. */
  public static final String SCOPE_NAME = 'NAME';
  /** SOSL search group: all text fields (for Case, whose name field is the case number). */
  public static final String SCOPE_ALL = 'ALL';
  /** SOSL returns at most 2,000 rows per object. */
  public static final Integer MAX_ROWS = 2000;
  private static final Pattern RESERVED = Pattern.compile(
    '([?&|!{}\\[\\]()^~*:\\\\"\'+\\-])'
  );
  private static final Pattern WORD = Pattern.compile('[\\p{L}\\p{N}]');

  /** Tests set this to run the SOSL branch in orgs without Shield Platform Encryption. */
  @TestVisible
  private static Boolean treatAsEncrypted = false;

  /** True when the field is encrypted with Shield Platform Encryption, so LIKE and ORDER BY fail. */
  public static Boolean isEncrypted(Schema.DescribeFieldResult field) {
    return field != null && (treatAsEncrypted || field.isEncrypted());
  }

  /**
   * Rows of `objectName` (with `fields`) whose `scope` fields match any of `texts`, in user mode.
   * A text matches records that contain each of its words, or a word beginning with it. Returns an
   * empty list when SOSL rejects the search text (for example one character).
   */
  public static List<SObject> search(
    String objectName,
    List<String> fields,
    List<String> texts,
    String scope,
    Integer lim
  ) {
    String find = findExpression(texts);
    if (String.isBlank(find)) {
      return new List<SObject>();
    }
    String sosl =
      'FIND \'' +
      find +
      '\' IN ' +
      (scope == SCOPE_ALL ? SCOPE_ALL : SCOPE_NAME) +
      ' FIELDS RETURNING ' +
      objectName +
      '(' +
      String.join(fields, ', ') +
      ' LIMIT ' +
      Math.max(1, Math.min(lim == null ? MAX_ROWS : lim, MAX_ROWS)) +
      ')';
    try {
      List<List<SObject>> found = Search.query(sosl, AccessLevel.USER_MODE);
      return found.isEmpty() ? new List<SObject>() : found[0];
    } catch (SearchException e) {
      return new List<SObject>();
    }
  }

  /** The FIND expression: each text's words joined with AND (each word also matches as a prefix), texts joined with OR. */
  @TestVisible
  private static String findExpression(List<String> texts) {
    List<String> groups = new List<String>();
    for (String text : texts == null ? new List<String>() : texts) {
      List<String> words = new List<String>();
      for (String w : (text == null ? '' : text).normalizeSpace().split(' ')) {
        // Punctuation on its own ("Smith & Jones") is not indexed, so it can't be required.
        if (!WORD.matcher(w).find()) {
          continue;
        }
        String e = escape(w);
        words.add(w.length() >= 2 ? e + '*' : e);
      }
      if (!words.isEmpty()) {
        groups.add('(' + String.join(words, ' AND ') + ')');
      }
    }
    return String.join(groups, ' OR ');
  }

  /**
   * Escapes a word for the FIND string literal: SOSL reserved characters get a backslash so they
   * match literally, then backslashes and quotes are escaped again because dynamic SOSL reads
   * the search text as a string literal first.
   */
  @TestVisible
  private static String escape(String s) {
    String search = RESERVED.matcher(s).replaceAll('\\\\$1');
    return search.replace('\\', '\\\\').replace('\'', '\\\'');
  }

  /** Sorts rows by a field in place: text without regard to case, dates and numbers by value; blanks last. */
  public static void sortBy(
    List<SObject> rows,
    String field,
    Boolean descending
  ) {
    rows.sort(new ByField(field, descending == true));
  }

  private class ByField implements System.Comparator<SObject> {
    private String field;
    private Boolean descending;

    ByField(String field, Boolean descending) {
      this.field = field;
      this.descending = descending;
    }

    public Integer compare(SObject a, SObject b) {
      Object x = a.get(field);
      Object y = b.get(field);
      if (x == null || y == null) {
        return x == null ? (y == null ? 0 : 1) : -1;
      }
      Integer c;
      if (x instanceof Datetime && y instanceof Datetime) {
        Long d = ((Datetime) x).getTime() - ((Datetime) y).getTime();
        c = d == 0 ? 0 : (d < 0 ? -1 : 1);
      } else if (x instanceof Decimal && y instanceof Decimal) {
        Decimal d = (Decimal) x - (Decimal) y;
        c = d == 0 ? 0 : (d < 0 ? -1 : 1);
      } else {
        c = String.valueOf(x)
          .toLowerCase()
          .compareTo(String.valueOf(y).toLowerCase());
      }
      return descending ? -c : c;
    }
  }
}
