const fs = require("fs");
const path = require("path");

const LWC_DIR = path.resolve(__dirname, "../..");
const ROLES = [
  "--od-desk",
  "--od-paper",
  "--od-ink",
  "--od-ink-weak",
  "--od-line",
  "--od-action",
  "--od-tag",
  "--od-on-tag",
  "--od-add",
  "--od-del",
  "--od-shadow-page"
];

function studioStylesheets() {
  return fs
    .readdirSync(LWC_DIR)
    .filter(
      (name) => name.startsWith("odStudio") || name === "odTemplateStudio"
    )
    .flatMap((name) =>
      fs
        .readdirSync(path.join(LWC_DIR, name))
        .filter((file) => file.endsWith(".css"))
        .map((file) => path.join(LWC_DIR, name, file))
    );
}

function withoutComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("c-od-studio-styles", () => {
  const tokens = withoutComments(
    fs.readFileSync(
      path.join(LWC_DIR, "odStudioStyles", "odStudioStyles.css"),
      "utf8"
    )
  );

  it("defines every colour role from an SLDS 2 styling hook", () => {
    for (const role of ROLES) {
      const match = tokens.match(new RegExp(`${role}:\\s*([^;]+);`));
      expect(match).not.toBeNull();
      expect(match[1]).toMatch(/var\(\s*--slds-g-/);
    }
  });

  it("removes transitions when reduced motion is requested", () => {
    expect(tokens).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\*,\s*\*::before,\s*\*::after\s*\{\s*transition: none !important;/
    );
  });

  it("leaves no literal colour in any Studio stylesheet", () => {
    const sheets = studioStylesheets();
    expect(sheets.length).toBeGreaterThan(1);
    for (const file of sheets) {
      const css = withoutComments(fs.readFileSync(file, "utf8"));
      expect({
        file: path.basename(file),
        colours: css.match(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/gi)
      }).toEqual({ file: path.basename(file), colours: null });
    }
  });

  it("gives compare view line numbers full-strength ink", () => {
    const css = withoutComments(
      fs.readFileSync(
        path.join(LWC_DIR, "odTemplateStudio", "odTemplateStudio.css"),
        "utf8"
      )
    );
    const rule = css.match(/\.od-diff-num\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule[1]).toMatch(/color: var\(--od-ink\);/);
  });

  it("is imported by the Template Studio stylesheet", () => {
    const css = fs.readFileSync(
      path.join(LWC_DIR, "odTemplateStudio", "odTemplateStudio.css"),
      "utf8"
    );
    expect(css).toMatch(/@import "c\/odStudioStyles";/);
  });
});
