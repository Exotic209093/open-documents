/**
 * Invocable action for Agentforce and Flow: finds records of an object by name, so an agent can
 * turn "the Acme opportunity" into a record Id before generating a document. Searches the
 * object's name field (and Subject where the name field is an auto-number, as on Case) with
 * SOQL in user mode, so sharing and field-level security apply. Bulk-safe: requests for the same
 * object share queries (up to 20 search texts per query).
 */
public with sharing class ODFindRecordsAction {
  public static final Integer DEFAULT_LIMIT = 5;
  public static final Integer MAX_LIMIT = 20;
  private static final Integer TERMS_PER_QUERY = 20;
  private static final Integer ROWS_PER_QUERY = 2000;

  public class Input {
    @InvocableVariable(
      label='Object API Name'
      description='API name of the object to search, for example Opportunity, Account, Contact or Case.'
      required=true
    )
    public String objectApiName;

    @InvocableVariable(
      label='Search Text'
      description='Text to look for in the record name, for example "Acme". Case-insensitive; matches anywhere in the name. On Case it also matches the case number and subject.'
      required=true
    )
    public String searchText;

    @InvocableVariable(
      label='Limit'
      description='Optional maximum number of matches to return, from 1 to 20. Default 5.'
    )
    public Integer limitSize;
  }

  /** One matching record. */
  public class Match {
    @AuraEnabled
    @InvocableVariable(
      label='Record Id'
      description='Id of the matching record.'
    )
    public Id recordId;

    @AuraEnabled
    @InvocableVariable(
      label='Name'
      description='Name of the matching record (case number and subject for cases).'
    )
    public String name;

    @AuraEnabled
    @InvocableVariable(
      label='Object API Name'
      description='API name of the record\'s object.'
    )
    public String objectApiName;
  }

  public class Output {
    @InvocableVariable(
      label='Matches'
      description='Matching records, sorted by name: each has a Record Id, Name and Object API Name. Empty when nothing matches.'
    )
    public List<Match> matches = new List<Match>();

    @InvocableVariable(
      label='Record Ids'
      description='Ids of the matching records, in the same order as Matches.'
    )
    public List<Id> recordIds = new List<Id>();

    @InvocableVariable(
      label='Message'
      description='What happened, in plain language: how many records matched, or why the search could not run. When several records match, ask the user which one they mean.'
    )
    public String message;
  }

  private class Target {
    String objectName;
    String label;
    String nameField;
    String subjectField;
  }

  @InvocableMethod(
    label='Find Records by Name'
    description='Finds records of an object (for example Opportunity, Account or Case) whose name contains the search text, and returns their Ids and names. Use it to get the Id of the record to generate a document for.'
    category='Open Documents'
  )
  public static List<Output> find(List<Input> inputs) {
    List<Output> outs = new List<Output>();
    // Object (lowercase) => request indexes; search texts per object, in first-seen order.
    Map<String, List<Integer>> byObject = new Map<String, List<Integer>>();
    Map<String, Target> targets = new Map<String, Target>();
    List<String> terms = new List<String>();
    for (Integer i = 0; i < inputs.size(); i++) {
      Output o = new Output();
      outs.add(o);
      Input inp = inputs[i];
      String term = inp == null ||
        inp.searchText == null
        ? ''
        : inp.searchText.trim();
      terms.add(term);
      if (inp == null || String.isBlank(inp.objectApiName)) {
        o.message = 'Provide the API name of the object to search, for example Opportunity.';
        continue;
      }
      if (String.isBlank(term)) {
        o.message = 'Provide the text to search for.';
        continue;
      }
      String key = inp.objectApiName.trim().toLowerCase();
      if (!targets.containsKey(key)) {
        targets.put(key, target(inp.objectApiName.trim()));
      }
      Target t = targets.get(key);
      if (t == null) {
        o.message =
          'Object "' +
          inp.objectApiName.trim() +
          '" does not exist, or you can\'t search its records.';
        continue;
      }
      if (!byObject.containsKey(key)) {
        byObject.put(key, new List<Integer>());
      }
      byObject.get(key).add(i);
    }

    for (String key : byObject.keySet()) {
      Target t = targets.get(key);
      List<Integer> idxs = byObject.get(key);
      Map<String, List<SObject>> hits = search(t, idxs, terms);
      for (Integer i : idxs) {
        Output o = outs[i];
        Integer lim = clampLimit(inputs[i].limitSize);
        for (SObject row : hits.get(terms[i].toLowerCase())) {
          if (o.matches.size() >= lim) {
            break;
          }
          Match m = new Match();
          m.recordId = row.Id;
          m.name = displayName(t, row);
          m.objectApiName = t.objectName;
          o.matches.add(m);
          o.recordIds.add(row.Id);
        }
        o.message = o.matches.isEmpty()
          ? 'No ' +
            t.label +
            ' records match "' +
            terms[i] +
            '". Try a shorter or different search text.'
          : 'Found ' +
            o.matches.size() +
            ' ' +
            t.label +
            (o.matches.size() == 1 ? ' record' : ' records') +
            ' matching "' +
            terms[i] +
            '".';
      }
    }
    return outs;
  }

  /** Search text (lowercase) => matching rows sorted by name, for the requests in `idxs`. */
  private static Map<String, List<SObject>> search(
    Target t,
    List<Integer> idxs,
    List<String> terms
  ) {
    List<String> distinct = new List<String>();
    Map<String, List<SObject>> hits = new Map<String, List<SObject>>();
    for (Integer i : idxs) {
      String k = terms[i].toLowerCase();
      if (!hits.containsKey(k)) {
        hits.put(k, new List<SObject>());
        distinct.add(terms[i]);
      }
    }
    for (Integer start = 0; start < distinct.size(); start += TERMS_PER_QUERY) {
      List<String> chunk = new List<String>();
      for (
        Integer j = start;
        j < Math.min(distinct.size(), start + TERMS_PER_QUERY);
        j++
      ) {
        chunk.add(distinct[j]);
      }
      Integer lim = chunk.size() == 1 ? MAX_LIMIT : ROWS_PER_QUERY;
      List<SObject> rows = query(t, chunk, lim);
      if (
        chunk.size() > 1 &&
        rows.size() >= lim &&
        Limits.getQueries() + chunk.size() < Limits.getLimitQueries()
      ) {
        // A very common search text filled the shared query: search each text on its own.
        for (String term : chunk) {
          assign(
            t,
            new List<String>{ term },
            query(t, new List<String>{ term }, MAX_LIMIT),
            hits
          );
        }
        continue;
      }
      assign(t, chunk, rows, hits);
    }
    return hits;
  }

  private static List<SObject> query(
    Target t,
    List<String> chunk,
    Integer lim
  ) {
    Map<String, Object> binds = new Map<String, Object>{ 'lim' => lim };
    List<String> clauses = new List<String>();
    for (Integer j = 0; j < chunk.size(); j++) {
      String bind = 't' + j;
      binds.put(bind, '%' + escapeLike(chunk[j]) + '%');
      clauses.add(t.nameField + ' LIKE :' + bind);
      if (t.subjectField != null) {
        clauses.add(t.subjectField + ' LIKE :' + bind);
      }
    }
    String soql =
      'SELECT Id, ' +
      t.nameField +
      (t.subjectField == null ? '' : ', ' + t.subjectField) +
      ' FROM ' +
      t.objectName +
      ' WHERE ' +
      String.join(clauses, ' OR ') +
      ' ORDER BY ' +
      t.nameField +
      ' LIMIT :lim';
    return Database.queryWithBinds(soql, binds, AccessLevel.USER_MODE);
  }

  private static void assign(
    Target t,
    List<String> chunk,
    List<SObject> rows,
    Map<String, List<SObject>> hits
  ) {
    for (String term : chunk) {
      String needle = term.toLowerCase();
      List<SObject> found = hits.get(needle);
      for (SObject row : rows) {
        if (found.size() >= MAX_LIMIT) {
          break;
        }
        if (
          contains(row.get(t.nameField), needle) ||
          (t.subjectField != null && contains(row.get(t.subjectField), needle))
        ) {
          found.add(row);
        }
      }
    }
  }

  private static Boolean contains(Object value, String needle) {
    return value != null &&
      String.valueOf(value).toLowerCase().contains(needle);
  }

  /** The object's searchable name field (and Subject for auto-number names), or null when the user can't search it. */
  private static Target target(String objectApiName) {
    ODQueryPlanner.ObjectInfo info = ODQueryPlanner.info(objectApiName);
    if (
      info == null ||
      !info.describe.isAccessible() ||
      !info.describe.isQueryable() ||
      info.describe.isCustomSetting()
    ) {
      return null;
    }
    Schema.DescribeFieldResult name = info.field('Name');
    if (name == null || !name.isNameField()) {
      name = null;
      for (String k : info.fieldMap.keySet()) {
        Schema.DescribeFieldResult d = info.field(k);
        if (d.isNameField()) {
          name = d;
          break;
        }
      }
    }
    if (name == null || !name.isAccessible() || !name.isFilterable()) {
      return null;
    }
    Target t = new Target();
    t.objectName = info.name;
    t.label = info.describe.getLabel();
    t.nameField = name.getName();
    if (name.isAutoNumber()) {
      Schema.DescribeFieldResult subject = info.field('Subject');
      if (
        subject != null &&
        subject.isAccessible() &&
        subject.isFilterable() &&
        subject.getType() == Schema.DisplayType.STRING
      ) {
        t.subjectField = subject.getName();
      }
    }
    return t;
  }

  private static String displayName(Target t, SObject row) {
    String n = String.valueOf(row.get(t.nameField));
    if (t.subjectField != null && row.get(t.subjectField) != null) {
      n += ' ' + String.valueOf(row.get(t.subjectField));
    }
    return n;
  }

  /** Escapes LIKE wildcards so the search text matches literally. */
  @TestVisible
  private static String escapeLike(String s) {
    return s.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_');
  }

  private static Integer clampLimit(Integer lim) {
    if (lim == null || lim < 1) {
      return DEFAULT_LIMIT;
    }
    return Math.min(lim, MAX_LIMIT);
  }
}
