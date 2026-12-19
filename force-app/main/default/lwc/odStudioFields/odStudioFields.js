import describeFields from "@salesforce/apex/ODTemplateController.describeFields";

/*
 * Field data for Template Studio, shared by the field picker and anything else that
 * offers fields (no template). See docs/contracts.md, "Template Studio field data".
 */

/** SOQL allows five levels of parent relationships. */
export const MAX_DEPTH = 4;

const SYSTEM_FIELDS = new Set([
  "Id",
  "IsDeleted",
  "CreatedById",
  "CreatedDate",
  "LastModifiedById",
  "LastModifiedDate",
  "SystemModstamp",
  "LastActivityDate",
  "LastViewedDate",
  "LastReferencedDate"
]);
const SCAFFOLD_TYPES = new Set([
  "string",
  "currency",
  "double",
  "integer",
  "percent",
  "date",
  "datetime",
  "picklist"
]);

/** Loaded field lists by object path, for the life of the page. */
const cache = new Map();

/**
 * The fields of an object or relationship path (see describeFields), loaded once per
 * page. A failed load is not cached, so the next call tries again. Callers must not
 * change the returned list: it is shared.
 * @param {string} objectPath object API name or path, e.g. "Opportunity.Account"
 * @returns {Promise<object[]>}
 */
export function loadFields(objectPath) {
  if (!objectPath) {
    return Promise.resolve([]);
  }
  let pending = cache.get(objectPath);
  if (!pending) {
    pending = Promise.resolve(describeFields({ objectApiName: objectPath }))
      .then((fields) => fields || [])
      .catch((error) => {
        cache.delete(objectPath);
        throw error;
      });
    cache.set(objectPath, pending);
  }
  return pending;
}

/** Forgets every loaded field list (tests, or after the schema changes). */
export function clearFieldCache() {
  cache.clear();
}

/**
 * Whether a field is a standard system field (Id, audit fields and the like).
 * @param {object|string} field a describeFields entry or an API name
 */
export function isSystemField(field) {
  const apiName = typeof field === "string" ? field : field && field.apiName;
  return SYSTEM_FIELDS.has(apiName);
}

/**
 * Fields whose label, API name or path contains the term (ignoring case). Fields where
 * one of them starts with the term come first, and system fields come last; otherwise
 * the input order is kept. A blank term returns every field in that order.
 * @param {object[]} fields describeFields entries (or field picker nodes)
 * @param {string} term
 * @returns {object[]}
 */
export function searchFields(fields, term) {
  const needle = String(term || "")
    .trim()
    .toLowerCase();
  const ranked = [];
  (fields || []).forEach((field, index) => {
    const values = [field.label, field.apiName, field.path].map((v) =>
      String(v || "").toLowerCase()
    );
    if (!values.some((v) => v.includes(needle))) {
      return;
    }
    const prefix = values.some((v) => v.startsWith(needle));
    const rank = (isSystemField(field) ? 2 : 0) + (prefix ? 0 : 1);
    ranked.push({ field, rank, index });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return ranked.map((r) => r.field);
}

/**
 * The tag to insert for a field, by type.
 * @param {string} path full merge path
 * @param {string} type field type from describeFields
 */
export function tagFor(path, type) {
  const t = String(type || "").toLowerCase();
  if (t === "currency") {
    return `{{currency ${path}}}`;
  }
  if (t === "date" || t === "datetime") {
    return `{{date ${path}}}`;
  }
  if (t === "percent") {
    return `{{percent ${path}}}`;
  }
  if (t === "richtext" || t === "html") {
    return `{{{${path}}}}`;
  }
  if (t === "boolean") {
    return `{{yesno ${path} "Yes" "No"}}`;
  }
  return `{{${path}}}`;
}

function escapeText(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Table scaffold for a child relationship.
 * @param {string} relationshipName
 * @param {{label: string, apiName: string, type: string}[]} columns
 */
export function childTableHtml(relationshipName, columns) {
  const cols = columns.length
    ? columns
    : [{ label: "Name", apiName: "Name", type: "string" }];
  const head = cols.map((c) => `<th>${escapeText(c.label)}</th>`).join("");
  const cells = cols
    .map((c) => `<td>${tagFor(c.apiName, c.type)}</td>`)
    .join("");
  return (
    '<table class="od-table" style="width: 100%; border-collapse: collapse">\n' +
    `  <thead><tr>${head}</tr></thead>\n` +
    "  <tbody>\n" +
    `    {{#each ${relationshipName}}}\n` +
    `    <tr>${cells}</tr>\n` +
    "    {{/each}}\n" +
    "  </tbody>\n" +
    "</table>\n"
  );
}

/**
 * Known-good columns for standard line-item objects. A column is kept only when the user can
 * read its field (`field`, or the API name), so the describe result decides what is offered.
 */
const KNOWN_COLUMNS = {
  OpportunityLineItem: lineItemColumns(),
  QuoteLineItem: lineItemColumns(),
  OrderItem: lineItemColumns()
};

function lineItemColumns() {
  return [
    {
      label: "Product",
      apiName: "Product2.Name",
      type: "string",
      field: "Product2Id"
    },
    { label: "Quantity", apiName: "Quantity", type: "double" },
    { label: "Unit Price", apiName: "UnitPrice", type: "currency" },
    { label: "Total", apiName: "TotalPrice", type: "currency" }
  ];
}

/** Audit and sync timestamps that make poor table columns (LastSyncTime, LastActivityDate…). */
const AUDIT_FIELD = /^(Last\w*(Date|Time|Id)|\w*Modstamp)$/;

const NUMBER_TYPES = new Set(["currency", "double", "integer", "percent"]);

/** Lower is more useful: name, quantity, price, amount, other numbers, text, dates. */
function columnRank(field) {
  const apiName = String(field.apiName || "");
  const type = String(field.type || "").toLowerCase();
  if (apiName === "Name") {
    return 0;
  }
  if (/quantity|qty/i.test(apiName)) {
    return 1;
  }
  if (/price/i.test(apiName)) {
    return 2;
  }
  if (type === "currency" || /amount|total/i.test(apiName)) {
    return 3;
  }
  if (NUMBER_TYPES.has(type)) {
    return 4;
  }
  if (type === "date") {
    return 6;
  }
  return type === "datetime" ? 7 : 5;
}

/**
 * Picks up to four useful columns for a child table. A standard line-item object
 * (OpportunityLineItem, QuoteLineItem, OrderItem) starts with Product, Quantity, Unit Price
 * and Total. Other columns are ranked: Name, then quantity, price and amount fields, other
 * numbers, text, then dates; system, audit and sync fields are left out.
 * @param {object[]} fields describeFields result for the child object
 * @param {string} [objectApiName] the child object, e.g. "OpportunityLineItem"
 */
export function pickColumns(fields, objectApiName) {
  const list = fields || [];
  const has = new Set(list.map((f) => f.apiName));
  const known = (KNOWN_COLUMNS[objectApiName] || []).filter((c) =>
    has.has(c.field || c.apiName)
  );
  const taken = new Set(known.map((c) => c.field || c.apiName));
  const ranked = list
    .map((field, index) => ({ field, index, rank: columnRank(field) }))
    .filter(
      ({ field: f }) =>
        !f.isChild &&
        !isSystemField(f) &&
        !AUDIT_FIELD.test(f.apiName) &&
        !taken.has(f.apiName) &&
        SCAFFOLD_TYPES.has(String(f.type || "").toLowerCase())
    )
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ field: f }) => ({
      label: f.label,
      apiName: f.path || f.apiName,
      type: f.type
    }));
  return [
    ...known.map(({ label, apiName, type }) => ({ label, apiName, type })),
    ...ranked
  ].slice(0, 4);
}

// ---------- tags to copy into Word (#221) ----------

/** A column's tag in Word: as tagFor, but never {{{ }}}, which Word templates refuse. */
export function wordCellTag(path, type) {
  const tag = tagFor(path, type);
  return tag.startsWith("{{{") ? `{{${path}}}` : tag;
}

/**
 * Formatted variants of a field's tag for its type, each `{ label, text }`: dates, currency,
 * numbers, percentages and checkboxes. Empty for other types.
 * @param {string} path full merge path
 * @param {string} type field type from describeFields
 */
export function wordVariants(path, type) {
  const t = String(type || "").toLowerCase();
  if (t === "date" || t === "datetime") {
    return [
      { label: "Date, 5 March 2027", text: `{{date ${path} "d MMMM yyyy"}}` },
      { label: "Date, 05/03/2027", text: `{{date ${path} "dd/MM/yyyy"}}` },
      { label: "Date, the reader's short date", text: `{{date ${path}}}` }
    ];
  }
  if (t === "currency") {
    return [{ label: "Currency", text: `{{currency ${path}}}` }];
  }
  if (t === "double" || t === "integer" || t === "long") {
    return [
      { label: "Number, no decimals", text: `{{number ${path} 0}}` },
      { label: "Number, 2 decimals", text: `{{number ${path} 2}}` }
    ];
  }
  if (t === "percent") {
    return [{ label: "Percent", text: `{{percent ${path}}}` }];
  }
  if (t === "boolean") {
    return [{ label: "Yes or No", text: `{{yesno ${path} "Yes" "No"}}` }];
  }
  return [];
}

/** A condition to paste on lines of its own: {{#if Path}}, an empty line, {{/if}}. */
export function wordCondition(path) {
  return `{{#if ${path}}}\n\n{{/if}}`;
}

function columnTags(columns) {
  const cols =
    columns && columns.length ? columns : [{ apiName: "Name", type: "string" }];
  return cols.map((c) => wordCellTag(c.apiName, c.type));
}

/**
 * One Word table row that repeats for each child record, as tab-separated cell text: the first
 * cell starts with {{#each Rel}} and the last ends with {{/each}}. Pasted into a table row, each
 * tab moves to the next cell.
 */
export function wordTableRow(relationshipName, columns) {
  const cells = columnTags(columns);
  cells[0] = `{{#each ${relationshipName}}}${cells[0]}`;
  cells[cells.length - 1] = `${cells[cells.length - 1]}{{/each}}`;
  return cells.join("\t");
}

/** A paragraph loop: {{#each Rel}}, the fields on one line, {{/each}}, each on a line of its own. */
export function wordList(relationshipName, columns) {
  return `{{#each ${relationshipName}}}\n${columnTags(columns).join(" ")}\n{{/each}}`;
}
