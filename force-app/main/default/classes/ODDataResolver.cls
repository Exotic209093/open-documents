/**
 * Runs a query plan in user mode and converts the results to Map<String, Object> trees
 * (lowercase field and relationship names as keys, child relationships as List<Object>,
 * '@type' = SObject API name). If user mode fails on field access, the query is retried and
 * the results are passed through Security.stripInaccessible, with a warning per removed field.
 */
public with sharing class ODDataResolver {
  private static Map<Schema.SObjectType, String> typeNames = new Map<Schema.SObjectType, String>();

  /** Resolved data for a set of records. */
  public class Result {
    public Map<Id, Map<String, Object>> records = new Map<Id, Map<String, Object>>();
    public List<String> warnings = new List<String>();
    public Integer queryMs = 0;
  }

  public static Result resolve(ODQueryPlanner.Plan plan, Set<Id> recordIds) {
    Long t0 = System.currentTimeMillis();
    Result res = new Result();
    if (recordIds == null || recordIds.isEmpty()) {
      return res;
    }
    Set<String> warned = new Set<String>();
    Integer cap = ODQueryPlanner.rowCap();
    List<SObject> rows = query(
      ODQueryPlanner.rootSoql(plan),
      new Map<String, Object>{ 'ids' => recordIds },
      plan.objectName,
      res,
      warned
    );

    Map<String, Map<Id, Map<String, Object>>> levelOneById = new Map<String, Map<Id, Map<String, Object>>>();
    for (ODQueryPlanner.ChildPlan c : plan.children) {
      if (!c.children.isEmpty()) {
        levelOneById.put(c.key, new Map<Id, Map<String, Object>>());
      }
    }

    for (SObject row : rows) {
      Map<String, Object> m = toMap(row);
      for (ODQueryPlanner.ChildPlan c : plan.children) {
        List<Object> kids = new List<Object>();
        // Large subquery results arrive in batches as they are iterated. Only a for loop
        // directly over row.getSObjects() fetches every batch: the list inside
        // getPopulatedFieldsAsMap() stops after the first batch (about 1,000 rows, silently
        // dropping the rest), and assigning getSObjects() to a variable throws "Aggregate query
        // has too many rows for direct assignment". toMap(row) has the key only when the
        // relationship has rows.
        if (m.containsKey(c.key)) {
          Integer i = 0;
          Map<Id, Map<String, Object>> index = levelOneById.get(c.key);
          for (SObject child : row.getSObjects(c.relationshipName)) {
            if (i == cap) {
              addWarning(
                res,
                warned,
                'Only the first ' +
                  cap.format() +
                  ' ' +
                  c.relationshipName +
                  ' rows are included.'
              );
              break;
            }
            Map<String, Object> cm = toMap(child);
            kids.add(cm);
            if (index != null) {
              index.put(child.Id, cm);
            }
            i++;
          }
        }
        m.put(c.key, kids);
      }
      res.records.put(row.Id, m);
    }

    for (ODQueryPlanner.ChildPlan c : plan.children) {
      Map<Id, Map<String, Object>> parents = levelOneById.get(c.key);
      if (parents == null) {
        continue;
      }
      for (ODQueryPlanner.ChildPlan g : c.children) {
        loadGrandchildren(g, parents, res, warned, cap);
      }
    }
    res.queryMs = (Integer) (System.currentTimeMillis() - t0);
    return res;
  }

  private static void loadGrandchildren(
    ODQueryPlanner.ChildPlan g,
    Map<Id, Map<String, Object>> parents,
    Result res,
    Set<String> warned,
    Integer cap
  ) {
    for (Map<String, Object> pm : parents.values()) {
      pm.put(g.key, new List<Object>());
    }
    if (parents.isEmpty()) {
      return;
    }
    Integer remaining = Limits.getLimitQueryRows() - Limits.getQueryRows();
    Integer lim = Math.max(
      1,
      Math.min(remaining, Math.min(50000, cap * parents.size() + 1))
    );
    List<SObject> rows = query(
      ODQueryPlanner.grandchildSoql(g),
      new Map<String, Object>{ 'parentIds' => parents.keySet(), 'lim' => lim },
      g.objectName,
      res,
      warned
    );
    if (rows.size() >= lim) {
      addWarning(
        res,
        warned,
        'Some ' +
          g.relationshipName +
          ' rows were left out because of query limits.'
      );
    }
    String parentKey = g.parentField.toLowerCase();
    for (SObject row : rows) {
      Map<String, Object> m = toMap(row);
      Object pid = m.get(parentKey);
      Map<String, Object> parent = pid == null ? null : parents.get((Id) pid);
      if (parent == null) {
        continue;
      }
      List<Object> kids = (List<Object>) parent.get(g.key);
      if (kids.size() >= cap) {
        addWarning(
          res,
          warned,
          'Only the first ' +
            cap.format() +
            ' ' +
            g.relationshipName +
            ' rows are included.'
        );
        continue;
      }
      kids.add(m);
    }
  }

  private static List<SObject> query(
    String soql,
    Map<String, Object> binds,
    String objectName,
    Result res,
    Set<String> warned
  ) {
    try {
      return Database.queryWithBinds(soql, binds, AccessLevel.USER_MODE);
    } catch (QueryException e) {
      // Field or relationship not readable in user mode: retry and strip what the user can't read.
      // A fresh describe (not the cached one) reflects the running user's object access.
      List<Schema.DescribeSObjectResult> d = Schema.describeSObjects(
        new List<String>{ objectName },
        SObjectDescribeOptions.DEFERRED
      );
      if (d.isEmpty() || !d[0].isAccessible()) {
        throw new ODException(
          'You don\'t have access to ' + objectName + ' records.'
        );
      }
      List<SObject> raw = Database.queryWithBinds(
        soql,
        binds,
        AccessLevel.SYSTEM_MODE
      );
      SObjectAccessDecision decision;
      try {
        decision = Security.stripInaccessible(AccessType.READABLE, raw);
      } catch (NoAccessException nae) {
        throw new ODException(
          'You don\'t have access to ' + objectName + ' records.'
        );
      }
      Map<String, Set<String>> removed = decision.getRemovedFields();
      List<String> objs = new List<String>(removed.keySet());
      objs.sort();
      for (String obj : objs) {
        List<String> fields = new List<String>(removed.get(obj));
        fields.sort();
        for (String f : fields) {
          addWarning(
            res,
            warned,
            'You don\'t have access to ' +
              obj +
              '.' +
              f +
              ', so it was left blank.'
          );
        }
      }
      return decision.getRecords();
    }
  }

  private static void addWarning(
    Result res,
    Set<String> warned,
    String message
  ) {
    if (!warned.contains(message)) {
      warned.add(message);
      res.warnings.add(message);
    }
  }

  private static final Integer KIND_PLAIN = 0;
  private static final Integer KIND_LIST = 1;
  private static final Integer KIND_SOBJECT = 2;
  private static final Integer KIND_ADDRESS = 3;
  private static final Integer KIND_LOCATION = 4;

  /** Lowercase key and value kind of one field of one SObject type, learned from the first value seen. */
  private class FieldKey {
    String lower;
    Integer kind;
  }

  // Object type => field name => FieldKey. A field's value kind is fixed by its type (a lookup is
  // always an SObject, a child relationship always a list), so it is worked out once per
  // transaction instead of with toLowerCase and four instanceof checks per field per row.
  private static Map<String, Map<String, FieldKey>> fieldKeys = new Map<String, Map<String, FieldKey>>();

  /** Converts an SObject (with parents and child lists) to a lowercase-keyed map. */
  public static Map<String, Object> toMap(SObject s) {
    Map<String, Object> pop = s.getPopulatedFieldsAsMap();
    Map<String, Object> m = new Map<String, Object>();
    String type = typeName(s);
    m.put('@type', type);
    Map<String, FieldKey> keys = fieldKeys.get(type);
    if (keys == null) {
      keys = new Map<String, FieldKey>();
      fieldKeys.put(type, keys);
    }
    for (String k : pop.keySet()) {
      Object v = pop.get(k);
      FieldKey fk = keys.get(k);
      if (fk == null) {
        fk = new FieldKey();
        fk.lower = k.toLowerCase();
        fk.kind = kindOf(v);
        keys.put(k, fk);
      }
      Integer kind = fk.kind;
      if (kind == KIND_PLAIN || kind == KIND_LIST) {
        m.put(fk.lower, v);
      } else if (kind == KIND_SOBJECT) {
        m.put(fk.lower, toMap((SObject) v));
      } else if (kind == KIND_ADDRESS) {
        m.put(fk.lower, addressMap((Address) v));
      } else {
        m.put(fk.lower, locationMap((Location) v));
      }
    }
    return m;
  }

  private static Integer kindOf(Object v) {
    // Check lists first: a List<SObject> also passes "instanceof SObject".
    if (v instanceof List<SObject>) {
      return KIND_LIST;
    }
    if (v instanceof SObject) {
      return KIND_SOBJECT;
    }
    if (v instanceof Address) {
      return KIND_ADDRESS;
    }
    if (v instanceof Location) {
      return KIND_LOCATION;
    }
    return KIND_PLAIN;
  }

  private static String typeName(SObject s) {
    Schema.SObjectType t = s.getSObjectType();
    String n = typeNames.get(t);
    if (n == null) {
      n = String.valueOf(t);
      typeNames.put(t, n);
    }
    return n;
  }

  @TestVisible
  private static Map<String, Object> locationMap(Location loc) {
    return new Map<String, Object>{
      'latitude' => loc.getLatitude(),
      'longitude' => loc.getLongitude(),
      '@display' => loc.getLatitude() +
      ', ' +
      loc.getLongitude()
    };
  }

  private static Map<String, Object> addressMap(Address a) {
    List<String> parts = new List<String>();
    for (
      String p : new List<String>{
        a.getStreet(),
        a.getCity(),
        a.getState(),
        a.getPostalCode(),
        a.getCountry()
      }
    ) {
      if (String.isNotBlank(p)) {
        parts.add(p.replace('\n', ', ').replace('\r', ''));
      }
    }
    return new Map<String, Object>{
      'street' => a.getStreet(),
      'city' => a.getCity(),
      'state' => a.getState(),
      'postalcode' => a.getPostalCode(),
      'country' => a.getCountry(),
      'statecode' => a.getStateCode(),
      'countrycode' => a.getCountryCode(),
      'latitude' => a.getLatitude(),
      'longitude' => a.getLongitude(),
      'geocodeaccuracy' => a.getGeocodeAccuracy(),
      '@display' => String.join(parts, ', ')
    };
  }
}
