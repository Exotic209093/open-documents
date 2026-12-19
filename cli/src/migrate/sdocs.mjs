// Converts the HTML source of an S-Docs template into an Open Documents template (HTML, CSS).
//
// The mapping and its limits are in docs/migrating-from-sdocs.md. It comes from the public
// S-Docs knowledge base only; no S-Docs file was used.
//
//   {{!Opportunity.Name}}                         ->  {{Name}}
//   {{{!Opportunity.Description}}}                ->  {{{Description}}}
//   format-number, format-date, ToUpperCase,
//   ToLowerCase, replaceAll, checkbox             ->  number, date, upper, lower, replace, yesno
//   <!--{{!<lineitems>...</lineitems>}}-->        ->  {{#each Relationship}}<tr>...</tr>{{/each}}
//   <!--RENDER=...-->...<!--ENDRENDER-->          ->  {{#if ...}}...{{/if}}
//
// Queries (<lineitemsSOQL>, named queries) and the rest are reported and left where the admin
// can find them. Nothing is dropped without a report line.
import {
  APPROXIMATE,
  CONVERTED,
  UNRESOLVED,
  UNSUPPORTED,
  summarise
} from "./conga.mjs";
import { buildSchema, mapped, nameKey } from "./schema.mjs";

const TOKEN = new RegExp(
  [
    // 1: a related list or query, in an HTML comment, with or without the {{! }} wrapper
    "<!--\\s*(?:\\{\\{!\\s*)?(<lineitems(?:soql)?\\b[\\s\\S]*?</lineitems(?:soql)?>)\\s*(?:\\}\\}\\s*)?-->",
    // 2: a render condition
    "<!--\\s*RENDER\\s*=([\\s\\S]*?)-->",
    "<!--\\s*ENDRENDER\\s*-->",
    // 3: a rich text field; 4: a field
    "\\{\\{\\{!(?!--)([^{}]*)\\}\\}\\}",
    "\\{\\{!(?!--)([^{}]*)\\}\\}"
  ].join("|"),
  "gi"
);

const ATTRIBUTE = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const OPERATORS = {
  "==": "eq",
  "!=": "ne",
  ">=": "gte",
  "<=": "lte",
  ">": "gt",
  "<": "lt"
};

const plainQuotes = (text) =>
  text
    .replace(/&quot;|[“”]/g, '"')
    .replace(/&#39;|&apos;|[‘’]/g, "'")
    .replace(/&nbsp;/g, " ");

/** Text that is safe inside an Open Documents comment tag. */
const commentText = (text) =>
  String(text)
    .replace(/[{}]/g, "")
    .replace(/--+/g, "-")
    .replace(/\s+/g, " ")
    .trim();

const comment = (text) => `{{!-- S-Docs ${commentText(text)} --}}`;

const quoted = (text) => `"${text}"`;

/** Decimal places of an S-Docs number pattern: "#,###.##" and "#.###,##" have two. */
export function decimalPlaces(pattern) {
  const p = pattern.trim();
  const last = Math.max(p.lastIndexOf("."), p.lastIndexOf(","));
  if (last < 0) return { places: 0, european: false };
  const tail = p.slice(last + 1).replace(/[^#0]/g, "");
  const both = p.includes(".") && p.includes(",");
  // One separator followed by three digits is a thousands separator: "#,###", "#.###".
  const places = !both && tail.length === 3 ? 0 : tail.length;
  const european =
    (both && p.lastIndexOf(",") > p.lastIndexOf(".")) ||
    (!both && p.includes(".") && tail.length === 3);
  return { places, european };
}

/** Conversion state for one template. */
export function newState({ describes, map, object } = {}) {
  return {
    object: object || (describes && describes.root && describes.root.o) || "",
    schema: buildSchema(describes),
    map: {
      fields: (map && map.fields) || {},
      datasets: (map && map.datasets) || {}
    },
    renders: [],
    datasets: [],
    lookupsWanted: new Set(),
    report: []
  };
}

// The path of a field on one object. With the object's describe the names get the org's
// spelling and an unknown name is unresolved; without it the path is kept as written.
function pathOn(segments, index, lookups, state) {
  if (!index) return segments.join(".");
  if (segments.length === 1) return index.fields.get(nameKey(segments[0]));
  const relationship = index.lookups.get(nameKey(segments[0]));
  if (!relationship) return undefined;
  const rest = segments.slice(1);
  const target = lookups && lookups.get(relationship);
  if (!target) {
    if (lookups && state) state.lookupsWanted.add(relationship);
    return [relationship, ...rest].join(".");
  }
  if (rest.length === 1) {
    const field = target.fields.get(nameKey(rest[0]));
    return field && `${relationship}.${field}`;
  }
  const next = target.lookups.get(nameKey(rest[0]));
  return next && [relationship, next, ...rest.slice(1)].join(".");
}

/** Resolves an S-Docs field name (`Opportunity.Account.Name`) on the template's object. */
function rootPath(name, state) {
  const override = mapped(state.map.fields, name);
  if (override) return { path: override };
  const segments = name.split(".").filter(Boolean);
  if (!segments.every((s) => /^[A-Za-z][A-Za-z0-9_]*$/.test(s))) {
    return { message: `${name} is not a field name.` };
  }
  if (segments.length < 2) {
    return {
      message: `${name} has no object name in front. Add it to the map file ("fields": { "${name}": "Field__c" }).`
    };
  }
  if (!state.object || nameKey(segments[0]) !== nameKey(state.object)) {
    return {
      message: `${segments[0]} is not the template's object${
        state.object ? ` (${state.object})` : ""
      }. If it is a named query, see the guide; otherwise add the field to the map file ("fields": { "${name}": "Path.To.Field" }).`
    };
  }
  const path = pathOn(
    segments.slice(1),
    state.schema.root,
    state.schema.lookups,
    state
  );
  return path
    ? { path }
    : {
        message: `No field of ${state.object} matches ${segments.slice(1).join(".")}. Add it to the map file ("fields": { "${name}": "Field__c" }).`
      };
}

// Applies the attributes of a field or a column to its path.
// Returns { tag, notes }: the tag without braces.
function withAttributes(path, attributes) {
  let expression = path;
  let raw = false;
  const notes = [];
  const wrap = (helper, ...rest) => {
    const inner = expression.includes(" ") ? `(${expression})` : expression;
    expression = [helper, inner, ...rest].join(" ");
  };
  for (const [name, value] of attributes) {
    const key = name.toLowerCase();
    const on = /^true$/i.test(value);
    if (key === "format-number") {
      const { places, european } = decimalPlaces(value);
      wrap("number", String(places));
      if (european) {
        notes.push(
          `"${value}" asks for European separators; number prints in the user's locale.`
        );
      }
    } else if (key === "format-date") {
      const zone = /\s*TZ:\S+/.exec(value);
      wrap("date", quoted(value.replace(/\s*TZ:\S+/, "").trim()));
      if (zone) {
        notes.push(
          `The time zone (${zone[0].trim()}) is not kept; date prints in the user's time zone.`
        );
      }
    } else if (key === "touppercase") {
      if (on) wrap("upper");
    } else if (key === "tolowercase") {
      if (on) wrap("lower");
    } else if (key === "replaceall") {
      const parts = value.split(",");
      if (
        /^\[regex\]/i.test(value) ||
        parts.length % 2 ||
        value.includes('"')
      ) {
        notes.push(`replaceAll="${value}" is not converted.`);
      } else {
        for (let i = 0; i < parts.length; i += 2) {
          wrap("replace", quoted(parts[i]), quoted(parts[i + 1]));
        }
      }
    } else if (key === "checkbox") {
      wrap("yesno", quoted("☑"), quoted("☐"));
      notes.push(
        "The checkbox picture becomes the characters ☑ and ☐; check the font prints them."
      );
    } else if (key === "type" && /^rtf$/i.test(value)) {
      raw = true;
    } else if (key === "type" && /^text$/i.test(value)) {
      // The default.
    } else {
      notes.push(`${name}="${value}" is not converted.`);
    }
  }
  if (raw && expression !== path) {
    notes.push("Rich text is printed as plain text inside a helper.");
    raw = false;
  }
  return { tag: expression, raw, notes };
}

function attributesOf(text) {
  return [...text.matchAll(ATTRIBUTE)].map((m) => [m[1], m[2] ?? m[3]]);
}

function convertField(inner, triple, state) {
  const source = triple ? `{{{!${inner}}}}` : `{{!${inner}}}`;
  const report = (status, result, message) => {
    state.report.push({ status, source, result, message });
    return result;
  };
  const m = /^\s*([^\s"'=]+)\s*([\s\S]*)$/.exec(plainQuotes(inner));
  if (!m) return report(UNSUPPORTED, source, "Not a merge field.");
  const resolved = rootPath(m[1], state);
  if (!resolved.path) return report(UNRESOLVED, source, resolved.message);
  const attributes = attributesOf(m[2]);
  const { tag, notes } = withAttributes(resolved.path, attributes);
  const leftover = m[2].replace(ATTRIBUTE, "").trim();
  if (leftover) notes.push(`Not converted: ${leftover}`);
  const braces = triple && tag === resolved.path ? 3 : 2;
  if (triple && braces === 2) {
    notes.push("Rich text is printed as plain text inside a helper.");
  }
  return report(
    notes.length ? APPROXIMATE : CONVERTED,
    "{".repeat(braces) + tag + "}".repeat(braces),
    notes.join(" ") || undefined
  );
}

// Splits on an operator outside quotes and parentheses.
function splitOutside(text, operator) {
  const parts = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === "'" || c === '"') {
      quote = c;
    } else if (c === "(") {
      depth += 1;
    } else if (c === ")") {
      depth -= 1;
    } else if (depth === 0 && text.startsWith(operator, i)) {
      parts.push(text.slice(start, i));
      start = i + operator.length;
      i = start - 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function wrappedInParentheses(text) {
  if (!text.startsWith("(") || !text.endsWith(")")) return false;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") depth -= 1;
    if (depth === 0 && i < text.length - 1) return false;
  }
  return depth === 0;
}

// One side of a comparison: { path } for a field, { literal } for a value, { empty: true }
// for null or '', or null when it can't be converted.
function operand(text, operator, state, notes) {
  let value = text.trim();
  const wasQuoted = /^(['"])[\s\S]*\1$/.test(value);
  if (wasQuoted) value = value.slice(1, -1);
  const field = /^\{\{!(?!--)\s*([^{}\s]+)\s*\}\}$/.exec(value);
  if (field) {
    const resolved = rootPath(field[1], state);
    if (!resolved.path) notes.push(resolved.message);
    return resolved.path ? { path: resolved.path } : null;
  }
  if (/\{\{|\}\}/.test(value)) return null;
  if (value === "" || (!wasQuoted && /^null$/i.test(value))) {
    return { empty: true };
  }
  if (!wasQuoted && /^(true|false)$/i.test(value)) {
    return { literal: value.toLowerCase() };
  }
  if (/^-?\d+(\.\d+)?$/.test(value)) {
    if (!wasQuoted || !["==", "!="].includes(operator)) {
      return { literal: value };
    }
    notes.push(
      `'${value}' is compared as text. If the field is a number, remove the quotes in the tag.`
    );
  }
  return value.includes('"') ? null : { literal: quoted(value) };
}

/**
 * An S-Docs render condition as an Open Documents expression: a path, or a helper call in
 * parentheses. Returns null when part of it can't be converted.
 */
export function condition(text, state, notes = []) {
  let c = plainQuotes(text).trim();
  while (wrappedInParentheses(c)) c = c.slice(1, -1).trim();
  for (const [operator, helper] of [
    ["||", "or"],
    ["&&", "and"]
  ]) {
    const parts = splitOutside(c, operator);
    if (parts.length > 1) {
      const inner = parts.map((part) => condition(part, state, notes));
      return inner.includes(null) ? null : `(${helper} ${inner.join(" ")})`;
    }
  }
  const comparison = /^([\s\S]+?)\s*(==|!=|>=|<=|>|<)\s*([\s\S]*)$/.exec(c);
  if (!comparison) {
    const only = operand(c, "", state, notes);
    return only && only.path ? only.path : null;
  }
  const operator = comparison[2];
  const left = operand(comparison[1], operator, state, notes);
  const right = operand(comparison[3], operator, state, notes);
  if (!left || !right) return null;
  const [field, other] = left.path ? [left, right] : [right, left];
  if (!field.path) return null;
  if (other.empty) {
    if (operator === "==") return `(not ${field.path})`;
    return operator === "!=" ? field.path : null;
  }
  const a = left.path || left.literal;
  const b = right.path || right.literal;
  return `(${OPERATORS[operator]} ${a} ${b})`;
}

function convertRender(text, state) {
  const source = `<!--RENDER=${text.trim()}-->`;
  const notes = [];
  const expression = condition(text, state, notes);
  if (!expression) {
    const unresolved = notes.length > 0;
    state.renders.push(false);
    const result = comment(`RENDER=${text}`);
    state.report.push({
      status: unresolved ? UNRESOLVED : UNSUPPORTED,
      source,
      result,
      message: unresolved
        ? notes.join(" ")
        : 'This condition is not converted. Write it as {{#if (eq Field "value")}} … {{/if}}; and, or and not combine conditions.'
    });
    return result;
  }
  state.renders.push(true);
  const result = `{{#if ${expression}}}`;
  state.report.push({
    status: notes.length ? APPROXIMATE : CONVERTED,
    source,
    result,
    message: notes.join(" ") || undefined
  });
  return result;
}

function convertEndRender(state) {
  const source = "<!--ENDRENDER-->";
  if (!state.renders.length) {
    const result = comment("ENDRENDER");
    state.report.push({
      status: UNSUPPORTED,
      source,
      result,
      message: "ENDRENDER has no RENDER before it."
    });
    return result;
  }
  return state.renders.pop() ? "{{/if}}" : comment("ENDRENDER");
}

const element = (xml, name) => {
  const m = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(
    xml
  );
  return m ? m[1] : undefined;
};

// A related list: one table row per child record, or with <class>none</class> the columns
// as running text.
function convertList(block, insideTable, state) {
  const xml = plainQuotes(block);
  const report = (status, source, result, message) => {
    state.report.push({ status, source, result, message });
    return result;
  };
  if (/^<lineitemssoql/i.test(xml)) {
    const soql = (element(xml, "soql") || "").trim();
    return report(
      UNSUPPORTED,
      `<lineitemsSOQL> ${soql.replace(/\s+/g, " ").slice(0, 120)}`,
      comment(`lineitemsSOQL: ${soql}`),
      'A template does not hold queries. Loop over a child relationship of the record: {{#each (where Contacts "Level__c" "Primary")}} … {{/each}}, with sortBy and limit as needed.'
    );
  }
  const listName = (element(xml, "listname") || "").trim();
  const source = `<lineitems> ${listName}`;
  if (!state.datasets.includes(listName)) state.datasets.push(listName);
  const root = state.schema.root;
  const relationship =
    mapped(state.map.datasets, listName) ||
    (root ? root.children.get(nameKey(listName)) : listName);
  if (!relationship || !/^[A-Za-z][A-Za-z0-9_]*$/.test(relationship)) {
    return report(
      UNRESOLVED,
      source,
      comment(`lineitems ${listName}`),
      `${listName || "The list"} is not a child relationship of ${state.object || "the object"}. Map it ("datasets": { "${listName}": "OpportunityLineItems" } in the map file), then convert again.`
    );
  }
  const child = state.schema.children.get(relationship);
  const notes = [];
  const cells = [];
  for (const m of xml.matchAll(/<column\b([^>]*)>([\s\S]*?)<\/column>/gi)) {
    const attributes = attributesOf(m[1]);
    const name = m[2].trim();
    const take = (wanted) => {
      const index = attributes.findIndex(
        ([key]) => key.toLowerCase() === wanted
      );
      return index < 0 ? "" : attributes.splice(index, 1)[0][1];
    };
    const prefix = take("prefix") + take("allprefix");
    const postfix = take("postfix") + take("allpostfix");
    let tag;
    if (/^rownum$/i.test(name)) {
      tag = "{{@number}}";
      for (const [key, value] of attributes) {
        notes.push(`${key}="${value}" on rownum is not converted.`);
      }
    } else {
      const path =
        mapped(state.map.fields, `${listName}.${name}`) ||
        (/^[A-Za-z][\w.]*$/.test(name)
          ? pathOn(name.split("."), child, null)
          : undefined);
      if (!path) {
        const render = attributes.find(
          ([key]) => key.toLowerCase() === "render"
        );
        tag = comment(
          `column ${name || (render ? `render ${render[1]}` : "")}`
        );
        report(
          render ? UNSUPPORTED : UNRESOLVED,
          `<column> ${name || m[1].trim()}`,
          tag,
          render
            ? "A column's render is not converted. Use {{#if Field}} … {{else}} … {{/if}} in the cell."
            : `No field of ${relationship} matches ${name}. Add it to the map file ("fields": { "${listName}.${name}": "Field__c" }).`
        );
      } else {
        const applied = withAttributes(path, attributes);
        const braces = applied.raw ? 3 : 2;
        tag = "{".repeat(braces) + applied.tag + "}".repeat(braces);
        notes.push(...applied.notes.map((note) => `${name}: ${note}`));
      }
    }
    cells.push(prefix + tag + postfix);
  }
  for (const m of xml.matchAll(/<([a-z]+)\b[^>]*>/gi)) {
    const name = m[1].toLowerCase();
    if (
      ![
        "lineitems",
        "class",
        "listname",
        "column",
        "prefix",
        "postfix"
      ].includes(name)
    ) {
      notes.push(`<${m[1]}> is not converted.`);
    }
  }
  const cssClass = (element(xml, "class") || "").trim();
  const prefix = element(xml, "prefix") || "";
  const postfix = element(xml, "postfix") || "";
  let result;
  if (/^none$/i.test(cssClass)) {
    result = `${prefix}{{#each ${relationship}}}${cells.join("")}{{/each}}${postfix}`;
  } else {
    const rows = `{{#each ${relationship}}}<tr>${cells
      .map((cell) => `<td>${cell}</td>`)
      .join("")}</tr>{{/each}}`;
    const classAttribute = /^[\w-]+$/.test(cssClass)
      ? ` class="${cssClass}"`
      : "";
    result = insideTable
      ? rows
      : `${prefix}<table${classAttribute}><tbody>${rows}</tbody></table>${postfix}`;
    notes.unshift(
      "Check the table: the header row and the cell styles S-Docs added are not written."
    );
  }
  return report(
    notes.length ? APPROXIMATE : CONVERTED,
    source,
    result,
    notes.join(" ") || undefined
  );
}

/** Moves <style> elements to the CSS and drops the document wrapper, leaving the body. */
export function splitDocument(source) {
  const css = [];
  let html = source.replace(
    /<style\b[^>]*>([\s\S]*?)<\/style>/gi,
    (_, text) => {
      if (text.trim()) css.push(text.trim());
      return "";
    }
  );
  html = html
    .replace(/<!doctype[^>]*>/i, "")
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, "")
    .replace(/<\/?(html|body)\b[^>]*>/gi, "")
    .trim();
  return { html: html + "\n", css: css.length ? css.join("\n\n") + "\n" : "" };
}

/**
 * Converts the HTML source of an S-Docs template.
 * @param {string} source
 * @param {object} [options]
 * @param {{root?: object, children?: object, lookups?: object}} [options.describes] describe
 *   answers (docs/contracts.md): the root object, child relationships by name, lookups by name
 * @param {{fields?: object, datasets?: object}} [options.map] the admin's own mappings
 * @param {string} [options.object] the root object's API name
 * @returns {{html: string, css: string, report: object[], summary: object, datasets: string[], lookupsWanted: string[]}}
 */
export function convertSdocsHtml(source, options = {}) {
  const state = newState(options);
  const { html, css } = splitDocument(String(source));
  const depthAt = (index) => {
    const before = html.slice(0, index);
    return (
      (before.match(/<table\b/gi) || []).length -
      (before.match(/<\/table>/gi) || []).length
    );
  };
  const converted = html.replace(
    TOKEN,
    (_, list, render, triple, field, index) => {
      if (list !== undefined)
        return convertList(list, depthAt(index) > 0, state);
      if (render !== undefined) return convertRender(render, state);
      if (triple !== undefined) return convertField(triple, true, state);
      if (field !== undefined) return convertField(field, false, state);
      return convertEndRender(state);
    }
  );
  for (const open of state.renders) {
    state.report.push({
      status: UNSUPPORTED,
      source: "<!--RENDER=…-->",
      result: null,
      message: open
        ? "A RENDER has no ENDRENDER after it: close the {{#if}} with {{/if}}."
        : "A RENDER has no ENDRENDER after it."
    });
  }
  return {
    html: converted,
    css,
    report: state.report,
    summary: summarise(state.report),
    datasets: state.datasets,
    lookupsWanted: [...state.lookupsWanted]
  };
}
