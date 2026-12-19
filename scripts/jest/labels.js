// Reads the package's Custom Labels (CustomLabels.labels-meta.xml) for the Jest
// transformer and the label checks. No XML library: the file has one flat list of
// <labels> elements with text-only children.
const fs = require("fs");
const path = require("path");

const LABELS_FILE = path.resolve(
  __dirname,
  "../../force-app/main/default/labels/CustomLabels.labels-meta.xml"
);

/** How a component imports a label: `import NAME from "@salesforce/label/c.Label_Name";` */
const LABEL_IMPORT =
  /^([ \t]*)import\s+([A-Za-z_$][\w$]*)\s+from\s+(["'])@salesforce\/label\/c\.([A-Za-z0-9_]+)\3;?[ \t]*$/gm;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => {
    if (name[0] === "#") {
      const code =
        name[1].toLowerCase() === "x"
          ? parseInt(name.slice(2), 16)
          : parseInt(name.slice(1), 10);
      return String.fromCodePoint(code);
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, name)
      ? ENTITIES[name]
      : match;
  });
}

/**
 * The labels in a CustomLabels file, in file order.
 * @param {string} xml
 * @returns {{fullName: string, value: string, language: string, shortDescription: string, categories: string, protected: string}[]}
 */
function parseLabels(xml) {
  const labels = [];
  for (const [, body] of xml.matchAll(/<labels>([\s\S]*?)<\/labels>/g)) {
    const label = {};
    for (const [, tag, text] of body.matchAll(/<(\w+)\s*>([\s\S]*?)<\/\1>/g)) {
      label[tag] = decode(text);
    }
    labels.push(label);
  }
  return labels;
}

/** Label name to English value; an empty map when the package has no labels file. */
function readLabels(file = LABELS_FILE) {
  if (!fs.existsSync(file)) {
    return new Map();
  }
  return new Map(
    parseLabels(fs.readFileSync(file, "utf8")).map((l) => [l.fullName, l.value])
  );
}

/**
 * Replaces each Custom Label import with a constant holding the label's English value,
 * so Jest tests read the text users see instead of the stock stub's "c.Label_Name".
 * A label that is not in the labels file is an error.
 * @param {string} source
 * @param {Map<string, string>} labels
 * @param {string} [sourcePath] named in the error
 */
function inlineLabels(source, labels, sourcePath = "") {
  return source.replace(LABEL_IMPORT, (match, indent, name, _quote, label) => {
    if (!labels.has(label)) {
      throw new Error(
        `Custom Label ${label} is not in CustomLabels.labels-meta.xml${sourcePath ? ` (imported by ${sourcePath})` : ""}`
      );
    }
    return `${indent}const ${name} = ${JSON.stringify(labels.get(label))};`;
  });
}

module.exports = {
  LABELS_FILE,
  LABEL_IMPORT,
  parseLabels,
  readLabels,
  inlineLabels
};
