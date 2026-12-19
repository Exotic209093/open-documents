import { createElement } from "lwc";
import OdStudioDiff, {
  DIFF_CONTEXT,
  compareSource,
  diffDisplayRows,
  summarize
} from "c/odStudioDiff";

function mount(props = {}) {
  const el = createElement("c-od-studio-diff", { is: OdStudioDiff });
  Object.assign(el, { title: "Version 1" }, props);
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => [...el.shadowRoot.querySelectorAll(sel)];

describe("c-od-studio-diff", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  describe("diffDisplayRows", () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({
      type: i === 10 ? "add" : "same",
      text: `line ${i}`,
      oldLine: i + 1,
      newLine: i + 1
    }));

    it("collapses long unchanged runs into gap rows", () => {
      const shown = diffDisplayRows(rows, 2);
      expect(shown.map((r) => r.type)).toEqual([
        "gap",
        "same",
        "same",
        "add",
        "same",
        "same",
        "gap"
      ]);
      expect(shown[0].text).toBe("8 unchanged lines");
      expect(shown[0].isGap).toBe(true);
      expect(shown[3].sign).toBe("+");
      expect(shown[3].rowClass).toBe("od-diff-line od-diff-add");
    });

    it("keeps DIFF_CONTEXT lines by default and names a single line", () => {
      const shown = diffDisplayRows(rows.slice(0, 15));
      expect(DIFF_CONTEXT).toBe(3);
      expect(shown[0].text).toBe("7 unchanged lines");
      expect(shown[shown.length - 1].text).toBe("1 unchanged line");
    });
  });

  describe("summarize and compareSource", () => {
    it("counts added and removed lines", () => {
      expect(summarize("a\nb\nc", "a\nB\nc\nd")).toEqual({
        added: 2,
        removed: 1
      });
      expect(summarize("", "")).toEqual({ added: 0, removed: 0 });
    });

    it("reports no differences without rows", () => {
      const src = compareSource("CSS", "p {}", "p {}");
      expect(src.heading).toBe("CSS: No differences");
      expect(src.changed).toBe(false);
      expect(src.rows).toEqual([]);
    });

    it("words the counts", () => {
      expect(compareSource("HTML", "a", "b").heading).toBe(
        "HTML: 1 line added, 1 removed"
      );
      expect(compareSource("HTML", "", "a\nb").summary).toBe(
        "2 lines added, 0 removed"
      );
    });
  });

  it("shows a comparison per source with sentence-case headings", async () => {
    const el = mount({
      title: "Version 1 compared with the current draft",
      sources: [
        { label: "HTML", oldText: "<p>Hello</p>", newText: "<p>Hi</p>" },
        { label: "CSS", oldText: "p {}", newText: "p {}" }
      ]
    });
    await Promise.resolve();
    expect($(el, ".od-version-panel-title").textContent).toContain(
      "Version 1 compared with the current draft"
    );
    const diffs = $$(el, ".od-diff");
    expect(diffs).toHaveLength(2);
    const heading = diffs[0].querySelector("h4");
    expect(heading.textContent).toContain("HTML: 1 line added, 1 removed");
    expect(heading.classList.contains("slds-text-title_caps")).toBe(false);
    expect(diffs[0].querySelector('[data-type="del"]').textContent).toContain(
      "<p>Hello</p>"
    );
    expect(diffs[0].querySelector('[data-type="add"]').textContent).toContain(
      "<p>Hi</p>"
    );
    expect(diffs[1].textContent).toContain("CSS: No differences");
    expect(diffs[1].querySelector(".od-diff-lines")).toBeNull();
    expect($(el, ".od-version-html")).toBeNull();
  });

  it("shows a version read-only when there are no sources", async () => {
    const el = mount({ view: { bodyHtml: "<p>A</p>", css: "p {}" } });
    await Promise.resolve();
    const html = $(el, ".od-version-html");
    expect(html.value).toBe("<p>A</p>");
    expect(html.readOnly).toBe(true);
    expect($(el, ".od-version-css").value).toBe("p {}");
    expect($(el, ".od-diff")).toBeNull();
  });

  it("shows a spinner while loading and nothing else", async () => {
    const el = mount({
      loading: true,
      view: { bodyHtml: "<p>A</p>", css: "" }
    });
    await Promise.resolve();
    expect($(el, "lightning-spinner")).not.toBeNull();
    expect($(el, ".od-version-html")).toBeNull();
  });

  it("shows the error instead of content", async () => {
    const el = mount({
      error: "No version is live yet.",
      sources: [{ label: "HTML", oldText: "a", newText: "b" }]
    });
    await Promise.resolve();
    expect($(el, ".od-version-error").textContent).toContain(
      "No version is live yet."
    );
    expect($(el, ".od-diff")).toBeNull();
  });

  it("fires close from the close button", async () => {
    const el = mount();
    const close = jest.fn();
    el.addEventListener("close", close);
    $(el, ".od-version-panel-close").click();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
