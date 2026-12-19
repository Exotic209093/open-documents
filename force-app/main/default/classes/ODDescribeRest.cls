/**
 * REST API: GET /services/apexrest/opendocs/v1/describe/{path}
 * A compact field list for writing templates, much smaller than the sObject describe. `path` is
 * what ODTemplateController.describeFields accepts: an object (Opportunity) or an object and a
 * relationship path (Opportunity.Account, Opportunity.OpportunityLineItems).
 * Response 200: { o, p?, f: ["Name:string", ...], r: { "Account": "Account" },
 * c: { "OpportunityLineItems": "OpportunityLineItem" } }. Only fields and child objects the caller
 * can read; polymorphic lookups map to Name. A lookup is listed once, in r, not also as its Id
 * field in f. Options: q (filter names), children=false, labels=true. 400 for a blank path or a bad option, 404 OBJECT_NOT_FOUND for an unknown object
 * or relationship.
 */
@RestResource(urlMapping='/opendocs/v1/describe/*')
global with sharing class ODDescribeRest {
  public static final String ERR_OBJECT_NOT_FOUND = 'OBJECT_NOT_FOUND';

  /** The response body. Null keys are left out. */
  public class Compact {
    /** The object the path ends on. */
    public String o;
    /** Merge-path prefix the lookups in the path add (Account.); left out when empty. */
    public String p;
    /** Readable fields as "ApiName:type", or "ApiName:type:Label" with labels=true; no lookups. */
    public List<String> f = new List<String>();
    /** Lookup relationship name to target object ("Name" when polymorphic). */
    public Map<String, String> r = new Map<String, String>();
    /** Child relationship name to child object; left out with children=false. */
    public Map<String, String> c;
  }

  @HttpGet
  global static void describe() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    String path = ODRest.lastSegment(req).trim();
    if (String.isBlank(path)) {
      ODRest.respondError(
        res,
        400,
        ODGenerationService.ERR_INVALID_REQUEST,
        'Put the object or path at the end of the URL: /opendocs/v1/describe/Opportunity or /opendocs/v1/describe/Opportunity.OpportunityLineItems.'
      );
      return;
    }
    Boolean children;
    Boolean labels;
    try {
      children = flag(req, 'children', true);
      labels = flag(req, 'labels', false);
    } catch (ODRest.FieldException e) {
      ODRest.respondError(
        res,
        400,
        ODGenerationService.ERR_INVALID_REQUEST,
        e.getMessage()
      );
      return;
    }
    ODTemplateController.DescribeTarget target;
    try {
      target = ODTemplateController.describeTarget(path);
    } catch (ODException e) {
      ODRest.respondError(res, 404, ERR_OBJECT_NOT_FOUND, e.getMessage());
      return;
    }
    String q = req.params.get('q');
    ODRest.respond(
      res,
      200,
      compact(
        target,
        String.isBlank(q) ? null : q.trim().toLowerCase(),
        children,
        labels
      ),
      true
    );
  }

  /**
   * The compact describe for a walked path. `q` is lower case or null. Shared with
   * ODDescribeFieldsAction.
   */
  public static Compact compact(
    ODTemplateController.DescribeTarget target,
    String q,
    Boolean children,
    Boolean labels
  ) {
    ODQueryPlanner.ObjectInfo info = target.info;
    Compact out = new Compact();
    out.o = info.name;
    out.p = String.isBlank(target.prefix) ? null : target.prefix;
    Map<String, String> fields = new Map<String, String>();
    Map<String, String> lookups = new Map<String, String>();
    for (String k : info.fieldMap.keySet()) {
      Schema.DescribeFieldResult d = info.field(k);
      if (!d.isAccessible()) {
        continue;
      }
      String rel = d.getType() == Schema.DisplayType.REFERENCE
        ? d.getRelationshipName()
        : null;
      if (rel != null) {
        // Listed by relationship name only (Account, not AccountId), which keeps the list small.
        if (matches(rel, q)) {
          List<Schema.SObjectType> refs = d.getReferenceTo();
          lookups.put(
            rel,
            refs.size() == 1 && !d.isNamePointing()
              ? String.valueOf(refs[0])
              : 'Name'
          );
        }
      } else if (matches(d.getName(), q)) {
        fields.put(
          d.getName(),
          d.getName() +
            ':' +
            String.valueOf(d.getType()).toLowerCase() +
            (labels ? ':' + d.getLabel() : '')
        );
      }
    }
    for (String k : sorted(fields.keySet())) {
      out.f.add(fields.get(k));
    }
    for (String k : sorted(lookups.keySet())) {
      out.r.put(k, lookups.get(k));
    }
    if (children) {
      out.c = childMap(info, q, labels);
    }
    return out;
  }

  private static Map<String, String> childMap(
    ODQueryPlanner.ObjectInfo info,
    String q,
    Boolean labels
  ) {
    Map<String, String> found = new Map<String, String>();
    for (Schema.ChildRelationship cr : info.childRelationships()) {
      String name = cr.getRelationshipName();
      if (name == null || !matches(name, q)) {
        continue;
      }
      Schema.DescribeSObjectResult cd = cr.getChildSObject()
        .getDescribe(SObjectDescribeOptions.DEFERRED);
      if (!cd.isAccessible() || !cd.isQueryable()) {
        continue;
      }
      found.put(name, cd.getName() + (labels ? ':' + cd.getLabelPlural() : ''));
    }
    Map<String, String> out = new Map<String, String>();
    for (String k : sorted(found.keySet())) {
      out.put(k, found.get(k));
    }
    return out;
  }

  private static Boolean matches(String name, String q) {
    return q == null || name.toLowerCase().contains(q);
  }

  private static List<String> sorted(Set<String> keys) {
    List<String> out = new List<String>(keys);
    out.sort();
    return out;
  }

  /** A true/false query parameter, or the default when it is missing. */
  private static Boolean flag(RestRequest req, String name, Boolean dflt) {
    String v = req.params.get(name);
    if (String.isBlank(v)) {
      return dflt;
    }
    v = v.trim().toLowerCase();
    if (v == 'true' || v == 'false') {
      return v == 'true';
    }
    throw new ODRest.FieldException('"' + name + '" must be true or false.');
  }
}
