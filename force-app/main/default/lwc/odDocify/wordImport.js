// Word import helpers: plain functions with no imports, no DOM and no Salesforce calls, so
// odDocify (in the browser) and the od CLI (in Node, `od import <file.docx>`) turn the Docify
// importer's JSON into the same template. Keep it free of imports for the CLI.

const SEVERITY_ORDER = { loss: 0, changed: 1, info: 2 };

/**
 * The distinct pictures in an import result, once each (keyed by the importer's sha8), with the
 * data URI used for them in the template HTML and their decoded size.
 * @returns {{sha8: string, mime: string, base64: string, src: string, sizeBytes: number}[]}
 */
export function importedImages(result) {
  const seen = new Map();
  ((result && result.images) || []).forEach((img) => {
    if (!img || !img.sha8 || seen.has(img.sha8)) {
      return;
    }
    const base64 = String(img.base64 || "");
    const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
    seen.set(img.sha8, {
      sha8: img.sha8,
      mime: img.mime,
      base64,
      src: `data:${img.mime};base64,${base64}`,
      sizeBytes: Math.max(0, Math.floor((base64.length * 3) / 4) - padding)
    });
  });
  return Array.from(seen.values());
}

const INLINE_TAG = /^<(\/?)(a|b|em|i|s|span|strong|sub|sup|u)(?:\s[^>]*)?>$/i;
const PLAIN_PATH = /^[A-Za-z_][\w.]*$/;
const NOT_FIELDS = new Set(["else", "this", "pageNumber", "pageCount"]);

/**
 * Joins merge tags that Word formatting split across runs, such as `{{Quan<strong>tity}}</strong>`.
 * The whole tag text moves into the element where the tag starts (the first character's formatting
 * wins) and inline elements the move leaves empty are dropped, so the markup stays balanced. Only
 * tags interrupted by inline elements are joined; whole tags, tags that cross block markup and
 * triple-stash tags are left as they are.
 * @param {string} html
 * @returns {{html: string, joined: string[]}} the HTML, and the inside of each tag it joined
 */
export function joinSplitTags(html) {
  const tokens = String(html || "").split(/(<[^>]*>)/);
  const joined = [];
  // Odd indexes are markup. A segment is a run of text tokens with only inline markup between them.
  let i = 0;
  while (i < tokens.length) {
    const texts = [];
    let j = i;
    for (; j < tokens.length; j++) {
      if (j % 2 === 0) {
        texts.push(j);
      } else if (!INLINE_TAG.test(tokens[j])) {
        break;
      }
    }
    joinInSegment(tokens, texts, joined);
    i = j + 1;
  }
  return { html: joined.length ? tokens.join("") : String(html || ""), joined };
}

function joinInSegment(tokens, texts, joined) {
  if (texts.length < 2) {
    return;
  }
  // Each character of the segment's text, as [token index, offset].
  const where = [];
  let text = "";
  texts.forEach((t) => {
    for (let k = 0; k < tokens[t].length; k++) {
      where.push([t, k]);
    }
    text += tokens[t];
  });
  const found = [];
  let pos = text.indexOf("{{");
  while (pos !== -1) {
    if (text[pos + 2] === "{") {
      const end = text.indexOf("}}}", pos + 3);
      pos = end === -1 ? -1 : text.indexOf("{{", end + 3);
    } else {
      const end = text.indexOf("}}", pos + 2);
      if (end === -1) {
        break;
      }
      const inner = text.slice(pos + 2, end);
      if (
        !/[{}]/.test(inner) &&
        text[end + 2] !== "}" &&
        where[pos][0] !== where[end + 1][0]
      ) {
        found.push({ start: pos, end: end + 2, inner });
      }
      pos = text.indexOf("{{", end + 2);
    }
  }
  found.forEach((f) => joined.push(f.inner));
  // Rewrite from the last tag back: a rewrite only changes text at or after its own start, so the
  // offsets of earlier tags stay valid.
  for (let f = found.length - 1; f >= 0; f--) {
    const { start, end, inner } = found[f];
    const [first] = where[start];
    const [last] = where[end - 1];
    const cut = new Map();
    for (let c = start; c < end; c++) {
      const [t, k] = where[c];
      if (!cut.has(t)) {
        cut.set(t, [k, k + 1]);
      } else {
        cut.get(t)[1] = k + 1;
      }
    }
    const emptied = new Set();
    cut.forEach(([from, to], t) => {
      tokens[t] =
        tokens[t].slice(0, from) +
        (t === first ? `{{${inner}}}` : "") +
        tokens[t].slice(to);
      if (!tokens[t]) {
        emptied.add(t);
      }
    });
    dropEmptied(tokens, first, last, emptied);
  }
}

/**
 * Drops inline elements that open after token `first`, up to `last`, and hold nothing now that the
 * join emptied them. Elements that were empty before (such as bookmark anchors) stay.
 */
function dropEmptied(tokens, first, last, emptied) {
  let changed = true;
  while (changed) {
    changed = false;
    for (let t = first + 1; t <= last; t += 2) {
      const open = INLINE_TAG.exec(tokens[t]);
      if (!open || open[1]) {
        continue;
      }
      let n = t + 1;
      let joinedInside = false;
      while (n < tokens.length && tokens[n] === "") {
        joinedInside = joinedInside || emptied.has(n);
        n++;
      }
      const close = INLINE_TAG.exec(tokens[n] || "");
      if (
        joinedInside &&
        n % 2 === 1 &&
        close &&
        close[1] &&
        close[2].toLowerCase() === open[2].toLowerCase()
      ) {
        tokens[t] = "";
        tokens[n] = "";
        emptied.add(t).add(n);
        changed = true;
      }
    }
  }
}

/**
 * The importer's tags plus each joined plain field tag it did not list.
 * @param {object[]} tags the importer's tags
 * @param {string[]} joined the inside of each tag joinSplitTags joined
 */
function withJoinedTags(tags, joined) {
  const listed = new Set(tags.map((t) => t.path));
  const added = new Map();
  joined.forEach((inner) => {
    const path = inner.trim();
    if (!PLAIN_PATH.test(path) || NOT_FIELDS.has(path) || listed.has(path)) {
      return;
    }
    const tag = added.get(path);
    if (tag) {
      tag.occurrences++;
    } else {
      added.set(path, {
        path,
        syntax: "idoc",
        original: `{{${path}}}`,
        occurrences: 1,
        renamed: false
      });
    }
  });
  return [...tags, ...added.values()];
}

/**
 * Turns the importer's template-mode body into Open Documents template HTML: inline images,
 * Word headers and footers as .od-header / .od-footer, page number fields as .od-page / .od-pages.
 * Merge fields are already {{Path}} tokens; ones Word formatting split are joined (joinSplitTags).
 * @param {object} result the importer's JSON result
 * @param {string[]} [joined] receives the inside of each tag that was joined
 */
export function docxBodyToTemplate(result, joined = []) {
  const images = new Map(
    importedImages(result).map((img) => [img.sha8, img.src])
  );
  const whole = joinSplitTags(result.body);
  joined.push(...whole.joined);
  let html = whole.html;
  html = html.replace(
    /\{\{idoc_image 'img-([0-9a-f]{8})'\}\}/g,
    (m, sha) => images.get(sha) || ""
  );
  html = html.replace(
    /\{\{#section name="(header|footer)"(?: firstPage="skip")?\}\}([\s\S]*?)\{\{\/section\}\}/g,
    (m, kind, inner) => `<div class="od-${kind}">${inner}</div>`
  );
  html = html.replace(/\{\{pageNumber\}\}/g, '<span class="od-page"></span>');
  html = html.replace(/\{\{pageCount\}\}/g, '<span class="od-pages"></span>');
  return html;
}

/**
 * The template an importer result (template mode) becomes: the HTML, the pictures it uses, page
 * settings from the file, warnings (most serious first) and the merge fields found. No engine,
 * DOM or Salesforce calls, so the od CLI uses it too.
 * @param {object} result the importer's JSON result
 * @returns {{html: string, css: string, pageSize: string, orientation: string, marginMm: number,
 *   warnings: {severity: string, code: string, message: string, count: number}[],
 *   tags: {path: string, syntax: string, original: string, occurrences: number, renamed: boolean}[],
 *   images: {sha8: string, mime: string, base64: string, src: string, sizeBytes: number}[]}}
 */
export function templateFromImport(result) {
  const setup = (result && result.pageSetup) || {};
  const marginsCm = [
    setup.marginTopCm,
    setup.marginRightCm,
    setup.marginBottomCm,
    setup.marginLeftCm
  ].filter((n) => typeof n === "number");
  const marginMm = marginsCm.length
    ? Math.round((Math.min(...marginsCm) * 10 + Number.EPSILON) * 10) / 10
    : 20;
  const joined = [];
  const html = docxBodyToTemplate(result, joined);
  return {
    html,
    css: "",
    // Only pictures the HTML uses; Template Studio stores each one as a File.
    images: importedImages(result).filter((img) => html.includes(img.src)),
    pageSize: setup.pageSize || "A4",
    orientation: setup.orientation || "Portrait",
    marginMm,
    warnings: ((result && result.warnings) || [])
      .map((w) => ({
        severity: w.severity,
        code: w.code,
        message: w.message,
        count: w.count || 1
      }))
      .sort(
        (a, b) =>
          (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3)
      ),
    // Page number fields become .od-page / .od-pages, not merge fields.
    tags: withJoinedTags(
      ((result && result.tags) || []).filter(
        (t) => t.path !== "pageNumber" && t.path !== "pageCount"
      ),
      joined
    )
  };
}
