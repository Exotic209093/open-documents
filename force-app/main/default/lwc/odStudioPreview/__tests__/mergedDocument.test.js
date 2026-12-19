import { readFileSync } from "fs";
import path from "path";
import { documentWithCss, mergedBody, templateCss } from "../mergedDocument";

// The sample templates, as shipped in the odSamples static resource.
const SAMPLES = JSON.parse(
  readFileSync(
    path.resolve(__dirname, "../../../../../../samples/samples.json"),
    "utf8"
  )
);

const NATIVE_HEAD =
  '<!doctype html><html><head><meta charset="utf-8"><style data-od-native="true">' +
  "@page { size: A4 portrait; margin: 20mm; @bottom-center { content: element(odFooter); } }\n" +
  ".od-header { position: running(odHeader); }" +
  "</style><style>";

/**
 * The document ODMergeService returns (documentHead plus the merged body), written out as Apex
 * builds it: the template CSS has every case of "</style" replaced with "<\/style", and blank
 * CSS leaves the element empty.
 */
function apexDocument(pageHead, css, body) {
  const blank = css === null || css === undefined || css.trim() === "";
  const escaped = blank ? "" : css.replace(/<\/style/gi, "<\\/style");
  return `${pageHead}${escaped}</style></head><body>${body}</body></html>`;
}

function apexMerge(css, body) {
  return { pageHead: NATIVE_HEAD, html: apexDocument(NATIVE_HEAD, css, body) };
}

describe("mergedDocument", () => {
  it("covers every sample template", () => {
    expect(SAMPLES.length).toBeGreaterThanOrEqual(5);
  });

  it.each(SAMPLES.map((s) => [s.name, s]))(
    "rebuilds the Apex document for %s when its CSS changes",
    (name, sample) => {
      const body = `<h1>${name}</h1>${sample.bodyHtml}`;
      const before = apexMerge("", body);
      // Adding the template's CSS, editing it, then clearing it.
      const steps = ["", sample.css, `${sample.css}\np { color: red; }`, ""];
      let merge = before;
      for (let i = 1; i < steps.length; i++) {
        const html = documentWithCss(merge, steps[i - 1], steps[i]);
        expect(html).toBe(apexDocument(NATIVE_HEAD, steps[i], body));
        merge = { ...merge, html };
      }
    }
  );

  it.each(SAMPLES.map((s) => [s.name, s]))(
    "reads the merged body of %s back out",
    (name, sample) => {
      const merge = apexMerge(sample.css, sample.bodyHtml);
      expect(mergedBody(merge, sample.css)).toBe(sample.bodyHtml);
    }
  );

  it("escapes a closing style tag in any case, as Apex does", () => {
    const css = "a::after { content: '</STYLE><script>'; } b { } </style";
    expect(templateCss(css)).toBe(
      "a::after { content: '<\\/style><script>'; } b { } <\\/style"
    );
    const merge = apexMerge("", "<p>x</p>");
    expect(documentWithCss(merge, "", css)).toBe(
      apexDocument(NATIVE_HEAD, css, "<p>x</p>")
    );
  });

  it("leaves blank CSS out", () => {
    expect(templateCss(null)).toBe("");
    expect(templateCss(undefined)).toBe("");
    expect(templateCss(" \n\t")).toBe("");
    expect(templateCss(" p {} ")).toBe(" p {} ");
  });

  it("refuses a result it can't take apart", () => {
    const merge = apexMerge("p {}", "<p>x</p>");
    expect(documentWithCss(merge, "h1 {}", "h2 {}")).toBeNull();
    expect(documentWithCss({ html: merge.html }, "p {}", "h2 {}")).toBeNull();
    expect(
      documentWithCss({ ...merge, html: merge.html + " " }, "p {}", "h2 {}")
    ).toBeNull();
    expect(documentWithCss(null, "", "")).toBeNull();
  });
});
