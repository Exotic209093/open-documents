import { diffLines, splitLines, MAX_DIFF_CELLS } from "c/odUtils";

const kinds = (rows) =>
  rows.map((r) => `${{ same: " ", add: "+", del: "-" }[r.type]}${r.text}`);

describe("c/odUtils diffLines", () => {
  it("reports unchanged text as unchanged lines", () => {
    const rows = diffLines("a\nb\nc", "a\nb\nc");
    expect(rows.every((r) => r.type === "same")).toBe(true);
    expect(rows.map((r) => [r.oldLine, r.newLine])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3]
    ]);
  });

  it("finds insertions with their new line numbers", () => {
    const rows = diffLines("a\nc", "a\nb\nc\nd");
    expect(kinds(rows)).toEqual([" a", "+b", " c", "+d"]);
    expect(rows[1]).toEqual({
      type: "add",
      text: "b",
      oldLine: null,
      newLine: 2
    });
    expect(rows[2]).toEqual({
      type: "same",
      text: "c",
      oldLine: 2,
      newLine: 3
    });
    expect(rows[3].newLine).toBe(4);
  });

  it("finds deletions with their old line numbers", () => {
    const rows = diffLines("a\nb\nc\nd", "a\nd");
    expect(kinds(rows)).toEqual([" a", "-b", "-c", " d"]);
    expect(rows[2]).toEqual({
      type: "del",
      text: "c",
      oldLine: 3,
      newLine: null
    });
    expect(rows[3]).toEqual({
      type: "same",
      text: "d",
      oldLine: 4,
      newLine: 2
    });
  });

  it("puts deletions before insertions in a changed line and keeps moved context", () => {
    expect(
      kinds(
        diffLines("<h1>{{Name}}</h1>\n<p>x</p>", "<h1>{{Name}}</h1>\n<p>y</p>")
      )
    ).toEqual([" <h1>{{Name}}</h1>", "-<p>x</p>", "+<p>y</p>"]);
    expect(kinds(diffLines("a\nb\nc\nd\ne", "a\nx\nc\ny\ne"))).toEqual([
      " a",
      "-b",
      "+x",
      " c",
      "-d",
      "+y",
      " e"
    ]);
  });

  it("handles empty, missing and CRLF text", () => {
    expect(diffLines("", "")).toEqual([]);
    expect(kinds(diffLines(null, "a\nb"))).toEqual(["+a", "+b"]);
    expect(kinds(diffLines("a\r\nb", undefined))).toEqual(["-a", "-b"]);
    expect(kinds(diffLines("a\r\nb", "a\nb"))).toEqual([" a", " b"]);
    expect(splitLines("a\rb\r\nc")).toEqual(["a", "b", "c"]);
  });

  it("falls back to a replacement when the change is too large to compare", () => {
    const side = Math.ceil(Math.sqrt(MAX_DIFF_CELLS)) + 1;
    const oldText = Array.from({ length: side }, (_, i) => `old ${i}`);
    const newText = Array.from({ length: side }, (_, i) => `new ${i}`);
    const rows = diffLines(
      ["top", ...oldText, "end"].join("\n"),
      ["top", ...newText, "end"].join("\n")
    );
    expect(rows).toHaveLength(side * 2 + 2);
    expect(rows[0].type).toBe("same");
    expect(rows[1]).toEqual(
      expect.objectContaining({ type: "del", text: "old 0" })
    );
    expect(rows[side + 1]).toEqual(
      expect.objectContaining({ type: "add", text: "new 0" })
    );
    expect(rows[rows.length - 1]).toEqual(
      expect.objectContaining({
        type: "same",
        oldLine: side + 2,
        newLine: side + 2
      })
    );
  });
});
