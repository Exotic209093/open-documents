// Field name resolution shared by the migration importers (od import --from conga | sdocs).
//
// Other products name fields their own way (Conga: OPPORTUNITY_CLOSE_DATE, from labels and
// report columns; S-Docs: opportunity.closedate, any case). A name is matched to a real field
// the way the Word import dialog does it: by API name or label, ignoring case, spaces and
// underscores. Nothing is guessed: a name that matches no field stays unresolved.

/** A name reduced for matching: letters and digits only, upper case. */
export function nameKey(name) {
  return String(name ?? "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();
}

/**
 * An index of one object's fields from a describe answer (`GET /describe/<path>?labels=true`,
 * docs/contracts.md): `{ o, f: ["Amount:currency:Amount"], r: { Account: "Account" }, c: {...} }`.
 * @returns {{object: string, fields: Map<string, string>, lookups: Map<string, string>, children: Map<string, string>}}
 *   `fields`: key to API name; `lookups`: key to relationship name; `children`: key to child
 *   relationship name (by relationship name, child object and plural label).
 */
export function indexDescribe(describe) {
  const d = describe || {};
  const fields = new Map();
  const add = (map, key, value) => {
    if (key && !map.has(key)) map.set(key, value);
  };
  // API names win over labels, so index every API name first.
  const parsed = (d.f || []).map((entry) => {
    const [api, , ...label] = String(entry).split(":");
    return { api, label: label.join(":") };
  });
  for (const { api } of parsed) {
    add(fields, nameKey(api), api);
    // Conga and S-Docs users often leave the custom suffix out.
    add(fields, nameKey(api.replace(/__c$/i, "")), api);
  }
  for (const { api, label } of parsed) add(fields, nameKey(label), api);

  const lookups = new Map();
  for (const relationship of Object.keys(d.r || {})) {
    add(lookups, nameKey(relationship), relationship);
    add(lookups, nameKey(relationship.replace(/__r$/i, "")), relationship);
  }
  const children = new Map();
  for (const [relationship, target] of Object.entries(d.c || {})) {
    const [object, ...label] = String(target).split(":");
    add(children, nameKey(relationship), relationship);
    add(children, nameKey(relationship.replace(/__r$/i, "")), relationship);
    add(children, nameKey(object), relationship);
    add(children, nameKey(label.join(":")), relationship);
  }
  return { object: d.o || "", fields, lookups, children };
}

/**
 * What a converter knows about the org: the root object's describe, and the describes of the
 * child relationships and lookups it has been given. Every part is optional.
 * @param {{root?: object, children?: Object<string, object>, lookups?: Object<string, object>}} describes
 */
export function buildSchema(describes = {}) {
  const index = (map) =>
    new Map(
      Object.entries(map || {}).map(([name, d]) => [name, indexDescribe(d)])
    );
  return {
    root: describes.root ? indexDescribe(describes.root) : null,
    children: index(describes.children),
    lookups: index(describes.lookups)
  };
}

/** Looks a key up in a plain object without regard to case, spaces or underscores. */
export function mapped(map, name) {
  const wanted = nameKey(name);
  const hit = Object.keys(map || {}).find((k) => nameKey(k) === wanted);
  return hit === undefined ? undefined : map[hit];
}

/**
 * Resolves a field name against one object.
 * @param {string} name the other product's field name, with any object prefix
 * @param {ReturnType<typeof indexDescribe>|null} object the object the name belongs to
 * @param {object} options
 * @param {string[]} [options.prefixes] object names or aliases the name may start with
 * @param {Map<string, ReturnType<typeof indexDescribe>>} [options.lookups] describes of the
 *   object's lookups, by relationship name
 * @returns {{path: string}|{path: null, lookup?: string}} `lookup` names a lookup whose
 *   describe might resolve the name, when it was not given
 */
export function resolveField(name, object, { prefixes = [], lookups } = {}) {
  if (!object) return { path: null };
  const key = nameKey(name);
  const candidates = [key];
  for (const prefix of [object.object, ...prefixes]) {
    const p = nameKey(prefix);
    if (p && key.startsWith(p) && key.length > p.length) {
      candidates.push(key.slice(p.length));
    }
  }
  for (const candidate of candidates) {
    if (object.fields.has(candidate)) {
      return { path: object.fields.get(candidate) };
    }
  }
  // ACCOUNT_NAME on Opportunity: a lookup's name, then a field of the object it points to.
  let wanted;
  for (const candidate of candidates) {
    for (const [lookupKey, relationship] of object.lookups) {
      if (
        !candidate.startsWith(lookupKey) ||
        candidate.length === lookupKey.length
      ) {
        continue;
      }
      const target = lookups && lookups.get(relationship);
      if (!target) {
        wanted = wanted || relationship;
        continue;
      }
      const rest = candidate.slice(lookupKey.length);
      if (target.fields.has(rest)) {
        return { path: `${relationship}.${target.fields.get(rest)}` };
      }
    }
  }
  return wanted ? { path: null, lookup: wanted } : { path: null };
}
