import {
  COALESCE_MS,
  MAX_HISTORY_CHARS,
  StudioHistory,
  firstDifference,
  lineColumnAt
} from "c/odStudioHistory";

/** A history with a clock the test moves. */
function history(options = {}) {
  let t = 0;
  const h = new StudioHistory({ now: () => t, ...options });
  h.tick = (ms) => {
    t += ms;
  };
  return h;
}

const doc = (bodyHtml, css = "") => ({ bodyHtml, css });

describe("StudioHistory", () => {
  it("starts with nothing to undo or redo", () => {
    const h = history();
    h.reset(doc("<p>a</p>"));
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
  });

  it("coalesces typing into one step per 500 ms pause", () => {
    const h = history();
    h.reset(doc(""));
    h.record(doc("H"));
    h.tick(100);
    h.record(doc("He"));
    h.tick(COALESCE_MS - 1);
    h.record(doc("Hel"));
    h.tick(COALESCE_MS);
    h.record(doc("Hello"));
    expect(h.undo()).toEqual(doc("Hel"));
    expect(h.undo()).toEqual(doc(""));
    expect(h.canUndo).toBe(false);
  });

  it("does not join typing in the HTML with typing in the CSS", () => {
    const h = history();
    h.reset(doc("a", "b"));
    h.record(doc("a", "b1"));
    h.tick(10);
    h.record(doc("a2", "b1"));
    expect(h.undo()).toEqual(doc("a", "b1"));
  });

  it("keeps each insert, restore or import as its own step", () => {
    const h = history();
    h.reset(doc("<p>a</p>"));
    h.record(doc("<p>ab</p>"));
    h.record(doc("<p>ab{{Name}}</p>"), { step: true });
    h.record(doc("<p>ab{{Name}}c</p>"));
    expect(h.undo()).toEqual(doc("<p>ab{{Name}}</p>"));
    expect(h.undo()).toEqual(doc("<p>ab</p>"));
    expect(h.undo()).toEqual(doc("<p>a</p>"));
  });

  it("covers the HTML and the CSS together", () => {
    const h = history();
    h.reset(doc("<p>a</p>", "p{}"));
    h.record(doc("<p>a</p>", "p{color:red}"), { step: true });
    h.record(doc("<p>b</p>", "p{color:red}"), { step: true });
    expect(h.undo()).toEqual(doc("<p>a</p>", "p{color:red}"));
    expect(h.undo()).toEqual(doc("<p>a</p>", "p{}"));
  });

  it("redoes what was undone, and a new change drops the redo steps", () => {
    const h = history();
    h.reset(doc("1"));
    h.record(doc("2"), { step: true });
    h.record(doc("3"), { step: true });
    h.undo();
    h.undo();
    expect(h.redo()).toEqual(doc("2"));
    expect(h.canRedo).toBe(true);
    h.record(doc("2b"), { step: true });
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBeNull();
  });

  it("does not coalesce typing after an undo", () => {
    const h = history();
    h.reset(doc("a"));
    h.record(doc("ab"));
    h.undo();
    h.record(doc("ac"));
    expect(h.undo()).toEqual(doc("a"));
  });

  it("ignores a record that changes nothing", () => {
    const h = history();
    h.reset(doc("a"));
    expect(h.record(doc("a"))).toBe(false);
    expect(h.canUndo).toBe(false);
  });

  it("caps memory by characters with 131,072-character bodies, keeping the newest steps", () => {
    expect(MAX_HISTORY_CHARS).toBe(8 * 1024 * 1024);
    const h = history();
    const body = (i) => String(i % 10).repeat(131072);
    h.reset(doc(body(0), "x".repeat(131072)));
    for (let i = 1; i <= 100; i++) {
      h.record(doc(body(i), "x".repeat(131072)), { step: true });
    }
    expect(h.chars).toBeLessThanOrEqual(MAX_HISTORY_CHARS);
    // 262,144 characters a snapshot: 32 fit, so 31 undo steps remain.
    expect(h.past).toHaveLength(31);
    expect(h.present.bodyHtml).toBe(body(100));
    let last;
    while (h.canUndo) {
      last = h.undo();
    }
    expect(last.bodyHtml).toBe(body(69));
  });

  it("always keeps the current snapshot, even over the cap", () => {
    const h = history({ maxChars: 10 });
    h.reset(doc("short"));
    h.record(doc("a much longer body than the cap"), { step: true });
    expect(h.canUndo).toBe(false);
    expect(h.present.bodyHtml).toBe("a much longer body than the cap");
  });
});

describe("caret helpers", () => {
  it("finds where two texts first differ", () => {
    expect(firstDifference("abc", "abc")).toBe(-1);
    expect(firstDifference("abc", "abX")).toBe(2);
    expect(firstDifference("ab", "abc")).toBe(2);
    expect(firstDifference("", "a")).toBe(0);
  });

  it("turns an offset into a line and column", () => {
    expect(lineColumnAt("ab\ncd\nef", 0)).toEqual({ line: 1, column: 1 });
    expect(lineColumnAt("ab\ncd\nef", 4)).toEqual({ line: 2, column: 2 });
    expect(lineColumnAt("ab\ncd\nef", 6)).toEqual({ line: 3, column: 1 });
  });
});
