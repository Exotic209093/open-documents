// Converts a Conga Composer Word template (.docx) into an Open Documents Word template.
//
// The file stays a Word file: only the merge fields change, so the layout is untouched.
// The mapping and its limits are in docs/migrating-from-conga.md. It comes from Conga's
// public documentation only; no Conga file was used.
//
//   {{OPPORTUNITY_NAME}}, «OPPORTUNITY_NAME», MERGEFIELD  ->  {{Name}}
//   \@ "MMMM d, yyyy"                                     ->  {{date CloseDate "MMMM d, yyyy"}}
//   \# Currency, \# "#,##0.00", \# "0%"                   ->  {{currency X}}, {{number X 2}}, {{percent X}}
//   \* Upper, \* Lower, \* FirstCap                       ->  {{upper X}}, {{lower X}}, {{capitalize X}}
//   {{TableStart:Alias}} ... {{TableEnd:Alias}}           ->  {{#each Relationship}} ... {{/each}}
//
// Anything else (TableHide, TableGroup, IMAGE, IF fields, unknown fields) is reported and
// left where the admin can find it. Nothing is dropped without a report line.
import { entryData, newEntry, readZip, writeZip } from "../zip.mjs";
import { buildSchema, mapped, nameKey, resolveField } from "./schema.mjs";

export const CONVERTED = "converted";
/** Converted, but the result is not exactly what Conga printed. */
export const APPROXIMATE = "approximate";
/** A field or dataset that matched nothing: needs a mapping. */
export const UNRESOLVED = "unresolved";
/** A Conga feature with no automatic conversion. */
export const UNSUPPORTED = "unsupported";

const TAG = /\{\{([^{}]*)\}\}|«([^«»]*)»/g;
const PART = /^word\/(document|header\d*|footer\d*)\.xml$/;

const decodeXml = (text) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
      String.fromCodePoint(parseInt(n, 16))
    )
    .replace(/&amp;/g, "&");

const encodeXml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Text that is safe inside an Open Documents comment tag. */
const commentText = (text) =>
  String(text).replace(/[{}]/g, "").replace(/--/g, "-").trim();

const comment = (text) => `{{!-- Conga ${commentText(text)} --}}`;

/** A Word date picture as a pattern for the `date` helper. */
export function datePattern(picture) {
  return picture
    .replace(/am\/pm/gi, "a")
    .replace(/dddd/g, "EEEE")
    .replace(/ddd/g, "EEE");
}

/**
 * The helper for a Word numeric picture (`\# ...`).
 * @returns {{helper: string, places?: number, note?: string}}
 */
export function numberHelper(picture) {
  const p = picture.trim();
  if (/^currency$/i.test(p)) return { helper: "currency" };
  if (p.includes("%")) return { helper: "percent" };
  if (/[$€£¥]/.test(p)) {
    return {
      helper: "currency",
      note: `The currency symbol in "${p}" is not kept: currency prints the record's currency in the user's locale.`
    };
  }
  const decimals = p.includes(".") ? p.slice(p.lastIndexOf(".") + 1) : "";
  const places = (decimals.match(/[0#]/g) || []).length;
  const literal = p.replace(/[#0.,\s-]/g, "");
  return {
    helper: "number",
    places,
    note: literal
      ? `"${p}" has text the number helper does not print: ${literal}`
      : undefined
  };
}

/**
 * Converts the inside of one Conga merge field.
 * @param {string} raw the text between {{ }} or « », or a MERGEFIELD instruction's argument
 * @param {object} state conversion state (see newState)
 * @returns {string|null} the Open Documents tag, or null to leave the text as it is
 */
export function convertTag(raw, state) {
  const text = raw.replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
  // Already an Open Documents tag: a block, comment, partial or global.
  if (!text || /^(#|\/|!|>|\^|\$|else\b|@)/.test(text)) return null;
  const source = `{{${text}}}`;
  const report = (status, result, message) => {
    state.report.push({ status, source, result, message });
    return result;
  };
  const top = state.regions[state.regions.length - 1];

  const special = /^([A-Za-z]+)\s*:\s*(.+)$/.exec(text);
  if (special) {
    const kind = special[1].toLowerCase();
    const arg = special[2].trim();
    if (kind === "tablestart") {
      if (!state.datasets.includes(arg)) state.datasets.push(arg);
      const relationship =
        mapped(state.map.datasets, arg) ||
        (state.schema.root && state.schema.root.children.get(nameKey(arg)));
      state.regions.push({ alias: arg, relationship: relationship || null });
      if (state.regions.length > 1 && relationship) {
        return report(
          APPROXIMATE,
          `{{#each ${relationship}}}`,
          `${arg} is inside ${top.alias}: check that ${relationship} is a child relationship of that row's object.`
        );
      }
      return relationship
        ? report(CONVERTED, `{{#each ${relationship}}}`)
        : report(
            UNRESOLVED,
            comment(`TableStart:${arg}`),
            `Map the dataset ${arg} to a child relationship ("datasets": { "${arg}": "OpportunityLineItems" } in the map file), then convert again.`
          );
    }
    if (kind === "tableend") {
      const index = state.regions.findLastIndex(
        (r) => nameKey(r.alias) === nameKey(arg)
      );
      const [region] = index < 0 ? [] : state.regions.splice(index);
      if (!region) {
        return report(
          UNSUPPORTED,
          comment(`TableEnd:${arg}`),
          `TableEnd:${arg} has no TableStart before it.`
        );
      }
      return region.relationship
        ? report(CONVERTED, "{{/each}}")
        : report(
            UNRESOLVED,
            comment(`TableEnd:${arg}`),
            `See TableStart:${arg}.`
          );
    }
    if (kind === "tablehide") {
      return report(
        UNSUPPORTED,
        comment(`TableHide:${arg}`),
        `To hide the table when ${arg} has no rows, put {{#if <relationship>}} in a paragraph before it and {{/if}} in a paragraph after it.`
      );
    }
    if (kind.startsWith("tablegroup")) {
      return report(
        UNSUPPORTED,
        comment(text),
        'Grouping is not converted. Use {{#each (groupBy <relationship> "<field>")}} with {{Key}} and {{#each Rows}}.'
      );
    }
    if (kind === "image") {
      const [field] = arg.split(":");
      const resolved = resolve(field, state);
      return report(
        UNSUPPORTED,
        comment(`IMAGE:${arg}`),
        `A picture can't be typed as text in a Word template. Insert a placeholder picture here and set its alt text to {{image ${resolved.path || field}}}.`
      );
    }
    if (kind === "html") {
      const resolved = resolve(arg, state);
      return resolved.path
        ? report(
            APPROXIMATE,
            `{{${resolved.path}}}`,
            "A Word template prints rich text as plain text."
          )
        : report(UNRESOLVED, source, unresolvedMessage(arg, state));
    }
    return report(
      UNSUPPORTED,
      comment(text),
      `${special[1]}: fields are not converted.`
    );
  }

  const field = /^([^\s\\]+)\s*(.*)$/.exec(text);
  // Something with arguments but no Word switch is not a Conga field (a helper call, say).
  if (!field || (field[2] && !field[2].startsWith("\\"))) return null;
  const name = field[1];
  const switches = [
    ...field[2].matchAll(/\\([@#*])\s*("([^"]*)"|[^\s\\]+)/g)
  ].map((m) => ({ kind: m[1], value: m[3] ?? m[2] }));
  const leftover = field[2]
    .replace(/\\([@#*])\s*("([^"]*)"|[^\s\\]+)/g, "")
    .trim();

  let path;
  let status = CONVERTED;
  const notes = [];
  if (/^today$/i.test(name)) {
    path = "$Today";
  } else {
    const resolved = resolve(name, state);
    if (!resolved.path) {
      if (resolved.lookup) state.lookupsWanted.add(resolved.lookup);
      return report(UNRESOLVED, source, unresolvedMessage(name, state));
    }
    path = resolved.path;
  }

  let expression = path;
  const wrap = (helper, ...rest) => {
    const inner = expression.includes(" ") ? `(${expression})` : expression;
    expression = [helper, inner, ...rest].join(" ");
  };
  for (const { kind, value } of switches) {
    if (kind === "@") {
      wrap("date", `"${datePattern(value)}"`);
    } else if (kind === "#") {
      const number = numberHelper(value);
      if (number.helper === "number") wrap("number", String(number.places));
      else wrap(number.helper);
      if (number.note) notes.push(number.note);
    } else if (/^upper$/i.test(value)) {
      wrap("upper");
    } else if (/^lower$/i.test(value)) {
      wrap("lower");
    } else if (/^firstcap$/i.test(value)) {
      wrap("capitalize");
    } else if (/^caps$/i.test(value)) {
      wrap("capitalize");
      notes.push(
        "\\* Caps capitalises every word; capitalize only the first letter."
      );
    } else if (!/^(mergeformat|charformat)$/i.test(value)) {
      notes.push(`The switch \\* ${value} is not converted.`);
    }
  }
  if (leftover) notes.push(`Not converted: ${leftover}`);
  if (notes.length) status = APPROXIMATE;
  return report(status, `{{${expression}}}`, notes.join(" ") || undefined);
}

/** Resolves a Conga field name in the current region, or on the root object. */
function resolve(name, state) {
  const override = mapped(state.map.fields, name);
  if (override) return { path: override };
  const { schema } = state;
  const region = state.regions[state.regions.length - 1];
  const rootPrefixes = [state.object];
  if (region) {
    if (!region.relationship) return { path: null };
    const child = schema.children.get(region.relationship);
    if (child) {
      const inRow = resolveField(name, child, {
        prefixes: [region.alias, region.relationship, state.object]
      });
      if (inRow.path) return inRow;
    }
    // A field of the main record used inside a row.
    const onRoot = resolveField(name, schema.root, {
      prefixes: rootPrefixes,
      lookups: schema.lookups
    });
    return onRoot.path ? { path: `../${onRoot.path}` } : { path: null };
  }
  return resolveField(name, schema.root, {
    prefixes: rootPrefixes,
    lookups: schema.lookups
  });
}

function unresolvedMessage(name, state) {
  const region = state.regions[state.regions.length - 1];
  const where = region
    ? `the rows of ${region.alias}`
    : state.object || "the main object";
  return state.schema.root
    ? `No field of ${where} matches ${name}. Add it to the map file ("fields": { "${name}": "Field__c" }), or fix the tag in Word.`
    : `${name} was not checked against the org. Run with --target-org, or add it to the map file ("fields": { "${name}": "Field__c" }).`;
}

/** Conversion state for one file. */
export function newState({ describes, map, object } = {}) {
  return {
    object: object || (describes && describes.root && describes.root.o) || "",
    schema: buildSchema(describes),
    map: {
      fields: (map && map.fields) || {},
      datasets: (map && map.datasets) || {}
    },
    regions: [],
    datasets: [],
    lookupsWanted: new Set(),
    report: []
  };
}

const run = (properties, text) =>
  `<w:r>${properties}<w:t xml:space="preserve">${encodeXml(text)}</w:t></w:r>`;

const firstRunProperties = (xml) =>
  (/<w:rPr>[\s\S]*?<\/w:rPr>|<w:rPr\/>/.exec(xml) || [""])[0];

/** The argument of a MERGEFIELD instruction (the field name and its switches), or null. */
function mergeFieldArgument(instruction) {
  const m = /^\s*MERGEFIELD\s+([\s\S]+)$/i.exec(instruction);
  if (!m) return null;
  return m[1]
    .replace(/\\\*\s*(MERGEFORMAT|CHARFORMAT)/gi, "")
    .trim()
    .replace(/^"([^"]+)"/, "$1");
}

/**
 * Turns Word merge fields into typed text, so one pass converts both kinds: a MERGEFIELD
 * (simple or complex) becomes a run holding {{NAME switches}}. IF and formula fields are
 * reported and left as they are.
 */
export function flattenMergeFields(xml, state) {
  let out = xml.replace(
    /<w:fldSimple\b[^>]*\bw:instr="([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/w:fldSimple>)/g,
    (match, instruction, inner = "") => {
      const argument = mergeFieldArgument(decodeXml(instruction));
      return argument === null
        ? match
        : run(firstRunProperties(inner), `{{${argument}}}`);
    }
  );

  // Complex fields: runs from a "begin" field character to its "end".
  const replacements = [];
  const stack = [];
  const token =
    /<w:fldChar\b[^>]*w:fldCharType="(begin|separate|end)"[^>]*\/?>|<w:instrText\b[^>]*>([\s\S]*?)<\/w:instrText>/g;
  for (const runMatch of out.matchAll(/<w:r\b[^>]*>[\s\S]*?<\/w:r>/g)) {
    const start = runMatch.index;
    const end = start + runMatch[0].length;
    const current = stack[stack.length - 1];
    if (current && current.separated && !current.properties) {
      current.properties = firstRunProperties(runMatch[0]);
    }
    for (const t of runMatch[0].matchAll(token)) {
      const field = stack[stack.length - 1];
      if (t[1] === "begin") {
        stack.push({ start, instruction: "", nested: false });
      } else if (!field) {
        continue;
      } else if (t[1] === "separate") {
        field.separated = true;
      } else if (t[1] === "end") {
        stack.pop();
        const parent = stack[stack.length - 1];
        if (parent) {
          parent.nested = true;
          parent.instruction += ` ${field.instruction} `;
        } else {
          replacements.push({ ...field, end });
        }
      } else {
        field.instruction += decodeXml(t[2]);
      }
    }
  }
  for (const field of replacements.reverse()) {
    const instruction = field.instruction.trim();
    const argument = field.nested ? null : mergeFieldArgument(instruction);
    const original = out.slice(field.start, field.end);
    if (argument !== null && !original.includes("</w:p>")) {
      out =
        out.slice(0, field.start) +
        run(
          field.properties || firstRunProperties(original),
          `{{${argument}}}`
        ) +
        out.slice(field.end);
    } else if (/^IF\b/i.test(instruction)) {
      state.report.unshift({
        status: UNSUPPORTED,
        source: `IF field: ${instruction.replace(/\s+/g, " ").slice(0, 120)}`,
        result: null,
        message:
          'Word IF fields are not converted and their merge fields will not fill. Replace the field with {{#if (eq Field "value")}} … {{else}} … {{/if}} typed as text.'
      });
    } else if (/^=\s*SUM/i.test(instruction)) {
      state.report.unshift({
        status: UNSUPPORTED,
        source: `Formula field: ${instruction.replace(/\s+/g, " ")}`,
        result: null,
        message:
          'Word totals are calculated from the template, not the merged rows. Use {{sum <relationship> "<field>"}} typed as text.'
      });
    }
  }
  return out;
}

/**
 * Converts the merge fields typed as text in one part. Word may split a field across runs,
 * so the text of each paragraph is read as one string; a converted tag is written into the
 * run its first character was in.
 */
export function rewriteText(xml, state) {
  const textNode = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:t(?:\s[^>]*)?\/>/g;
  return xml
    .split(/(<w:p(?:\s[^>]*)?>|<\/w:p>)/)
    .map((chunk) => {
      const nodes = [...chunk.matchAll(textNode)].map((m) => ({
        index: m.index,
        length: m[0].length,
        text: decodeXml(m[1] || "")
      }));
      for (const node of nodes) node.original = node.text;
      const joined = nodes.map((n) => n.text).join("");
      if (!joined.includes("{{") && !joined.includes("«")) return chunk;

      // Where each node's text starts in the joined text.
      let at = 0;
      for (const node of nodes) {
        node.start = at;
        at += node.text.length;
      }
      const nodeAt = (position) =>
        nodes.findLast((n) => n.start <= position && n.text.length > 0) ||
        nodes[0];

      const edits = [];
      for (const m of joined.matchAll(TAG)) {
        const replacement = convertTag(m[1] ?? m[2], state);
        if (replacement !== null) {
          edits.push({
            start: m.index,
            end: m.index + m[0].length,
            replacement
          });
        }
      }
      if (!edits.length) return chunk;
      for (const edit of edits.reverse()) {
        const first = nodeAt(edit.start);
        const last = nodeAt(edit.end - 1);
        const before = first.text.slice(0, edit.start - first.start);
        const after = last.text.slice(edit.end - last.start);
        for (const node of nodes) {
          if (node.start > first.start && node.start < last.start)
            node.text = "";
        }
        if (first === last) {
          first.text = before + edit.replacement + after;
        } else {
          first.text = before + edit.replacement;
          // Keep `last.start` meaningful for edits still to come (they are all earlier).
          last.text = after;
        }
      }
      let out = "";
      let cursor = 0;
      for (const node of nodes) {
        // A run whose text did not change keeps its markup byte for byte.
        if (node.text === node.original) continue;
        out +=
          chunk.slice(cursor, node.index) +
          `<w:t xml:space="preserve">${encodeXml(node.text)}</w:t>`;
        cursor = node.index + node.length;
      }
      return out + chunk.slice(cursor);
    })
    .join("");
}

/** Converts one part's XML (document, header or footer). */
export function convertPart(xml, state) {
  state.regions = [];
  const out = rewriteText(flattenMergeFields(xml, state), state);
  for (const region of state.regions) {
    state.report.push({
      status: UNSUPPORTED,
      source: `{{TableStart:${region.alias}}}`,
      result: null,
      message: `TableStart:${region.alias} has no TableEnd after it.`
    });
  }
  return out;
}

/**
 * Converts a Conga Composer .docx.
 * @param {Buffer} docx
 * @param {object} [options]
 * @param {{root?: object, children?: object, lookups?: object}} [options.describes] describe
 *   answers (docs/contracts.md): the root object, child relationships by name, lookups by name
 * @param {{fields?: object, datasets?: object}} [options.map] the admin's own mappings
 * @param {string} [options.object] the root object's API name
 * @returns {{docx: Buffer, report: object[], summary: object, datasets: string[], lookupsWanted: string[]}}
 */
export function convertCongaDocx(docx, options = {}) {
  const entries = readZip(docx);
  if (!entries.some((e) => e.name === "word/document.xml")) {
    throw new Error(
      "The file is not a Word document (.docx): it has no word/document.xml part."
    );
  }
  const state = newState(options);
  const out = entries.map((entry) => {
    if (!PART.test(entry.name)) return entry;
    const xml = entryData(entry).toString("utf8");
    const converted = convertPart(xml, state);
    return converted === xml ? entry : newEntry(entry.name, converted);
  });
  return {
    docx: writeZip(out),
    report: state.report,
    summary: summarise(state.report),
    datasets: state.datasets,
    lookupsWanted: [...state.lookupsWanted]
  };
}

/** How many report lines have each status. */
export function summarise(report) {
  const summary = {
    [CONVERTED]: 0,
    [APPROXIMATE]: 0,
    [UNRESOLVED]: 0,
    [UNSUPPORTED]: 0
  };
  for (const item of report) summary[item.status] += 1;
  return summary;
}
