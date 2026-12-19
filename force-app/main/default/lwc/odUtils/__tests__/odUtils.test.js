import {
  diffLines,
  splitLines,
  MAX_DIFF_CELLS,
  formatRelativeTime,
  formatDateTime,
  templateStudioPageRef,
  samplesInstalledToast,
  formatLabel
} from "c/odUtils";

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

describe("c/odUtils formatRelativeTime", () => {
  // Local noon, so the calendar dates below hold in every time zone.
  const from = new Date(2026, 11, 15, 12);
  const ago = (seconds) => new Date(from.getTime() - seconds * 1000);

  it.each([
    [10, "just now"],
    [5 * 60, "5 minutes ago"],
    [2 * 3600, "2 hours ago"],
    [86400, "yesterday"],
    [3 * 86400, "3 days ago"]
  ])("describes %i seconds ago as %s", (seconds, text) => {
    expect(formatRelativeTime(ago(seconds), from)).toBe(text);
  });

  it.each([
    [59.6 * 60, "1 hour ago"],
    [23.7 * 3600, "yesterday"]
  ])("rounds %f seconds ago up into the next unit: %s", (seconds, text) => {
    expect(formatRelativeTime(ago(seconds), from)).toBe(text);
  });

  it("gives a date when the days round up to a week", () => {
    expect(formatRelativeTime(ago(6.6 * 86400), from)).toMatch(/^on /);
  });

  it("treats a time slightly in the future as just now", () => {
    expect(formatRelativeTime(ago(-5 * 60), from)).toBe("just now");
  });

  it("gives a date for anything a week or more ago", () => {
    // Day and month order follow the locale.
    expect(formatRelativeTime(new Date(2026, 11, 3, 12), from)).toMatch(
      /^on (Dec 3|3 Dec)$/
    );
    expect(formatRelativeTime(new Date(2025, 5, 1, 12), from)).toMatch(
      /^on (Jun 1, 2025|1 Jun 2025)$/
    );
  });

  it("gives nothing for a missing or invalid value", () => {
    expect(formatRelativeTime(null, from)).toBe("");
    expect(formatRelativeTime("not a date", from)).toBe("");
    expect(formatDateTime(undefined)).toBe("");
  });

  it("gives the full date and time for a tooltip", () => {
    expect(formatDateTime("2026-12-15T12:00:00Z")).toMatch(
      /^(Dec 15, 2026|15 Dec 2026), \d/
    );
  });
});

describe("templateStudioPageRef", () => {
  const TAB = {
    type: "standard__navItemPage",
    attributes: { apiName: "OD_Template_Studio" }
  };

  it("opens the list, a template, or the New template dialog", () => {
    expect(templateStudioPageRef()).toEqual(TAB);
    expect(templateStudioPageRef("a00000000000001AAA")).toEqual({
      ...TAB,
      state: { c__templateId: "a00000000000001AAA" }
    });
    expect(templateStudioPageRef(null, { newTemplate: true })).toEqual({
      ...TAB,
      state: { c__new: "1" }
    });
    expect(
      templateStudioPageRef(null, {
        newTemplate: true,
        objectApiName: "Opportunity"
      })
    ).toEqual({ ...TAB, state: { c__new: "1", c__object: "Opportunity" } });
  });

  it("prefers the template Id and ignores an object without newTemplate", () => {
    expect(
      templateStudioPageRef("a00000000000001AAA", { newTemplate: true })
    ).toEqual({ ...TAB, state: { c__templateId: "a00000000000001AAA" } });
    expect(templateStudioPageRef(null, { objectApiName: "Account" })).toEqual(
      TAB
    );
  });
});

describe("samplesInstalledToast", () => {
  it("counts newly installed blocks separately from document templates", () => {
    expect(
      samplesInstalledToast({ created: 11, createdBlocks: 1 }).message
    ).toBe("Installed 10 sample templates and 1 content block.");
    expect(
      samplesInstalledToast({ created: 1, createdBlocks: 1 }).message
    ).toBe("Installed 1 content block.");
  });

  it("counts the templates it created", () => {
    expect(samplesInstalledToast({ created: 5 })).toEqual({
      title: "Sample templates installed",
      message: "5 sample templates are ready in Template Studio.",
      variant: "success"
    });
    expect(samplesInstalledToast({ created: 1 }).message).toBe(
      "1 sample template is ready in Template Studio."
    );
  });

  it("says so when every sample already exists", () => {
    expect(samplesInstalledToast({ created: 0 })).toEqual({
      title: "Samples already installed",
      message: "Every sample template already exists.",
      variant: "success"
    });
    expect(samplesInstalledToast(null).title).toBe("Samples already installed");
  });
});

describe("formatLabel", () => {
  it("fills numbered placeholders, in any order and more than once", () => {
    expect(formatLabel("Saved {0} of {1}", 2, 5)).toBe("Saved 2 of 5");
    expect(formatLabel("{1}: {0} ({1})", "a", "b")).toBe("b: a (b)");
    expect(formatLabel("{0} documents", 0)).toBe("0 documents");
  });

  it("leaves a placeholder with no value, and other braces, as they are", () => {
    expect(formatLabel("Hello {0}, {1}", "Ada")).toBe("Hello Ada, {1}");
    expect(formatLabel("Use {{Name}} and {x}", "v")).toBe(
      "Use {{Name}} and {x}"
    );
    expect(formatLabel(undefined, "v")).toBe("");
  });
});
