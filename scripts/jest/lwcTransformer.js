// Wraps @lwc/jest-transformer so its cache key includes whether Jest is
// collecting coverage. The stock key ignores that flag, so after a plain
// `npm test` a coverage run reuses the cached, uninstrumented transforms and
// reports almost no component files.
const lwcTransformer = require("@lwc/jest-transformer");

module.exports = {
  ...lwcTransformer,
  getCacheKey(sourceText, sourcePath, options) {
    const key = lwcTransformer.getCacheKey(sourceText, sourcePath, options);
    return options.instrument ? `${key}:instrument` : key;
  }
};
