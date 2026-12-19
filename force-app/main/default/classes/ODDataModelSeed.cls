/**
 * A first data model definition from a template's field paths (Data Models PR 15, "Start from a
 * template's fields"): every loop becomes a `children` node and every lookup in a path a `parent`
 * (or `poly`) node, with the fields the template uses listed on the node they belong to. Names
 * that don't resolve against describes are left out, so the result validates. Reads schema only.
 */
public with sharing class ODDataModelSeed {
  /** One node being built; `children` is keyed by the lowercased relationship name. */
  private class Draft {
    String kind;
    String path;
    String objectName;
    Map<String, Draft> children = new Map<String, Draft>();
    List<String> childOrder = new List<String>();
    Set<String> fieldKeys = new Set<String>();
    List<String> fields = new List<String>();
  }

  private Integer count = 0;
  private Integer ids = 0;

  /**
   * The definition (format 1) for `rootObject` from collectFieldPaths-style paths: key '' is the
   * root record, 'Contacts' a loop, 'Contacts.Cases' a loop inside it, and each value holds the
   * paths used relative to that context. At most ODDataModel.MAX_NODES nodes are made.
   */
  public static Map<String, Object> fromPaths(
    String rootObject,
    Map<String, Set<String>> paths
  ) {
    return new ODDataModelSeed().build(rootObject, paths);
  }

  private Map<String, Object> build(
    String rootObject,
    Map<String, Set<String>> paths
  ) {
    Draft root = new Draft();
    root.objectName = rootObject;
    List<String> contexts = new List<String>(
      paths == null ? new Set<String>() : paths.keySet()
    );
    contexts.sort();
    for (String context : contexts) {
      Draft at = String.isBlank(context) ? root : walk(root, context, true);
      if (at == null) {
        continue;
      }
      List<String> used = new List<String>(paths.get(context));
      used.sort();
      for (String p : used) {
        addPath(at, p);
      }
    }
    Map<String, Object> out = new Map<String, Object>{
      'format' => ODDataModel.FORMAT,
      'root' => rootObject,
      'nodes' => new List<Object>()
    };
    List<Object> nodes = (List<Object>) out.get('nodes');
    for (String k : root.childOrder) {
      nodes.add(toJson(root.children.get(k)));
    }
    return out;
  }

  private Map<String, Object> toJson(Draft d) {
    ids++;
    Map<String, Object> m = new Map<String, Object>{
      'id' => 'n' + ids,
      'kind' => d.kind,
      'path' => d.path
    };
    if (!d.fields.isEmpty()) {
      m.put('fields', d.fields);
    }
    if (!d.childOrder.isEmpty()) {
      List<Object> kids = new List<Object>();
      for (String k : d.childOrder) {
        kids.add(toJson(d.children.get(k)));
      }
      m.put('nodes', kids);
    }
    return m;
  }

  /**
   * Adds a field path at a context: the lookups before the last segment become nodes, the last
   * segment a field of the node it lands on (root fields need no node and are not listed).
   */
  private void addPath(Draft at, String path) {
    if (String.isBlank(path)) {
      return;
    }
    String p = path.trim();
    while (p.startsWith('../')) {
      // Paths are already filed at the level they resolve to.
      p = p.substring(3);
    }
    if (p.startsWith('$') || p.startsWith('@') || p.startsWith('this')) {
      return;
    }
    List<String> parts = p.split('\\.');
    Draft node = at;
    if (parts.size() > 1) {
      node = walk(
        at,
        String.join(subList(parts, 0, parts.size() - 1), '.'),
        false
      );
    }
    if (node == null || node.objectName == null) {
      return;
    }
    String fieldName = parts[parts.size() - 1];
    ODQueryPlanner.ObjectInfo oi = ODQueryPlanner.info(node.objectName);
    Schema.DescribeFieldResult f = oi == null ? null : oi.field(fieldName);
    if (f == null || node.kind == null) {
      return;
    }
    if (node.fieldKeys.add(f.getName().toLowerCase())) {
      node.fields.add(f.getName());
    }
  }

  /**
   * Follows a dotted relationship path from `start`, making nodes as needed. Child relationships
   * are followed only when `lists` is true (a loop context). Null when a segment doesn't resolve,
   * a polymorphic lookup has to be crossed, or the node cap is reached.
   */
  private Draft walk(Draft start, String dotted, Boolean lists) {
    Draft at = start;
    for (String seg : dotted.split('\\.')) {
      if (at == null || at.objectName == null) {
        return null;
      }
      String key = seg.toLowerCase();
      Draft next = at.children.get(key);
      if (next == null) {
        next = make(at, seg, lists);
        if (next == null) {
          return null;
        }
        at.children.put(key, next);
        at.childOrder.add(key);
      }
      at = next;
    }
    return at;
  }

  private Draft make(Draft parent, String seg, Boolean lists) {
    if (count >= ODDataModel.MAX_NODES) {
      return null;
    }
    ODQueryPlanner.ObjectInfo oi = ODQueryPlanner.info(parent.objectName);
    if (oi == null) {
      return null;
    }
    Draft d = new Draft();
    Schema.DescribeFieldResult rel = oi.parentRel(seg);
    if (rel != null) {
      List<Schema.SObjectType> targets = rel.getReferenceTo();
      d.path = rel.getRelationshipName();
      if (targets.size() == 1) {
        d.kind = 'parent';
        d.objectName = targets[0].getDescribe().getName();
      } else {
        // The fields under a polymorphic lookup depend on the target; keep the node only.
        d.kind = 'poly';
        d.objectName = null;
      }
    } else if (lists) {
      Schema.ChildRelationship cr = oi.childRel(seg);
      if (cr == null) {
        return null;
      }
      d.kind = 'children';
      d.path = cr.getRelationshipName();
      d.objectName = cr.getChildSObject().getDescribe().getName();
    } else {
      return null;
    }
    count++;
    return d;
  }

  private static List<String> subList(List<String> xs, Integer i, Integer j) {
    List<String> out = new List<String>();
    for (Integer k = i; k < j; k++) {
      out.add(xs[k]);
    }
    return out;
  }
}
