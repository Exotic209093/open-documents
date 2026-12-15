const { jestConfig } = require("@salesforce/sfdx-lwc-jest/config");

module.exports = {
  ...jestConfig,
  // @lwc/engine-dom 9.x points "main" at an ES module build, which Jest's CommonJS
  // runtime can't load. sfdx-lwc-jest 8.0.0 resolves "lwc" to that file, so map it
  // to the CommonJS build the package also ships.
  moduleNameMapper: {
    "^lwc$": "<rootDir>/node_modules/@lwc/engine-dom/dist/index.cjs",
    // CSS-only modules have no JavaScript entry for the LWC resolver to find.
    "^c/odStudioStyles$":
      "<rootDir>/force-app/main/default/lwc/odStudioStyles/odStudioStyles.css"
  },
  modulePathIgnorePatterns: ["<rootDir>/.localdevserver"],
  // The browser extension has its own node:test suite (node --test "extension/test/*.test.mjs").
  testPathIgnorePatterns: ["/node_modules/", "<rootDir>/extension/"]
};
