// Wraps @lwc/jest-transformer for two things the stock transformer doesn't do.
//
// 1. Its cache key ignores whether Jest is collecting coverage, so after a plain
//    `npm test` a coverage run reuses the cached, uninstrumented transforms and
//    reports almost no component files. The key here includes that flag.
// 2. It stubs a Custom Label import with the label's name ("c.OD_Some_Label"). Here
//    the import becomes the label's English value from CustomLabels.labels-meta.xml,
//    so tests assert the text users see, and a label that doesn't exist fails the test.
const crypto = require("crypto");
const fs = require("fs");
const lwcTransformer = require("@lwc/jest-transformer");
const { LABELS_FILE, inlineLabels, readLabels } = require("./labels");

const USES_LABEL = "@salesforce/label/c.";

/** Changes when the labels file does, so cached transforms don't keep old text. */
function labelsHash() {
  if (!fs.existsSync(LABELS_FILE)) {
    return "none";
  }
  return crypto
    .createHash("sha1")
    .update(fs.readFileSync(LABELS_FILE))
    .digest("hex");
}

module.exports = {
  ...lwcTransformer,
  process(sourceText, sourcePath, options) {
    const source = sourceText.includes(USES_LABEL)
      ? inlineLabels(sourceText, readLabels(), sourcePath)
      : sourceText;
    return lwcTransformer.process(source, sourcePath, options);
  },
  getCacheKey(sourceText, sourcePath, options) {
    let key = lwcTransformer.getCacheKey(sourceText, sourcePath, options);
    if (sourceText.includes(USES_LABEL)) {
      key = `${key}:labels-${labelsHash()}`;
    }
    return options.instrument ? `${key}:instrument` : key;
  }
};
