import {
  DIRECT_UPLOAD_BYTES,
  MAX_TEST_RECORDS,
  branchTitle,
  coverageOf,
  fileSize,
  limitRows,
  loadTestSet,
  recordIdFrom,
  recordIdsFrom,
  saveTestSet,
  stateOf,
  summarize,
  testRunNote,
  testSetKey
} from "../testRun";

const BRANCHES = [
  { id: 0, kind: "if", label: "#if Description", line: 3, column: 5 },
  {
    id: 1,
    kind: "each",
    label: "#each OpportunityLineItems",
    line: 8,
    column: 1
  },
  { id: 2, kind: "unless", label: "#unless IsClosed", line: 12, column: 3 },
  {
    id: 3,
    kind: "elseif",
    label: 'else if (eq StageName "Won")',
    line: 4,
    column: 1
  }
];

function run(id, name, hits, extra = {}) {
  return {
    id,
    name,
    done: true,
    result: {
      output: { html: "<p></p>", warnings: [] },
      branches: BRANCHES,
      hits: hits && hits.map(([shown, other], i) => ({ id: i, shown, other })),
      health: { verdict: "SYNC", near: [] }
    },
    ...extra
  };
}

describe("odStudioTest testRun helpers", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("reads Ids from Ids and record URLs", () => {
    expect(recordIdFrom("006Ad00000Z7kyPIAR")).toBe("006Ad00000Z7kyPIAR");
    expect(recordIdFrom(" 006Ad00000Z7kyP ")).toBe("006Ad00000Z7kyP");
    expect(
      recordIdFrom(
        "https://acme.lightning.force.com/lightning/r/Opportunity/006Ad00000Z7kyPIAR/view"
      )
    ).toBe("006Ad00000Z7kyPIAR");
    expect(
      recordIdFrom(
        "https://acme.lightning.force.com/lightning/r/006Ad00000Z7kyPIAR/view"
      )
    ).toBe("006Ad00000Z7kyPIAR");
    expect(recordIdFrom("https://acme.my.salesforce.com/006Ad00000Z7kyP")).toBe(
      "006Ad00000Z7kyP"
    );
    expect(recordIdFrom("/apex/Page?id=006Ad00000Z7kyPIAR&x=1")).toBe(
      "006Ad00000Z7kyPIAR"
    );
    // A name of an Id's length without a digit stays a name.
    expect(recordIdFrom("Acmeconsultingx")).toBeNull();
    expect(recordIdFrom("Big deal")).toBeNull();
    expect(recordIdFrom("")).toBeNull();
  });

  it("reads several pasted Ids, or none for a name", () => {
    expect(
      recordIdsFrom(
        "006Ad00000Z7kyPIAR, https://x.lightning.force.com/lightning/r/Opportunity/006Ad00000Z7kyIIAR/view\n006Ad00000Z7kyPIAR"
      )
    ).toEqual(["006Ad00000Z7kyPIAR", "006Ad00000Z7kyIIAR"]);
    expect(recordIdsFrom("Big deal")).toEqual([]);
    expect(recordIdsFrom("006Ad00000Z7kyPIAR Big")).toEqual([]);
    expect(recordIdsFrom("")).toEqual([]);
  });

  it("keeps the set in this tab, or in this browser with Remember", () => {
    const key = testSetKey("005x", "a05x");
    expect(key).toBe("od.studioTests.005x.a05x");
    expect(loadTestSet(key)).toEqual({ records: [], remember: false });
    const records = [{ id: "006A", name: "A" }];
    expect(saveTestSet(key, records, false)).toBe(true);
    expect(window.sessionStorage.getItem(key)).not.toBeNull();
    expect(window.localStorage.getItem(key)).toBeNull();
    expect(loadTestSet(key)).toEqual({ records, remember: false });
    saveTestSet(key, records, true);
    expect(window.sessionStorage.getItem(key)).toBeNull();
    expect(loadTestSet(key)).toEqual({ records, remember: true });
  });

  it("caps and cleans a stored set", () => {
    const key = "k";
    const many = Array.from({ length: MAX_TEST_RECORDS + 5 }, (_, i) => ({
      id: `006${i}`
    }));
    window.sessionStorage.setItem(
      key,
      JSON.stringify({ records: [...many, null, { name: "no id" }] })
    );
    const set = loadTestSet(key);
    expect(set.records).toHaveLength(MAX_TEST_RECORDS);
    expect(set.records[0]).toEqual({ id: "0060", name: "0060" });
    window.sessionStorage.setItem(key, "{broken");
    expect(loadTestSet(key).records).toEqual([]);
  });

  it("reports when storage is unavailable", () => {
    const spy = jest
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    expect(saveTestSet("k", [], false)).toBe(false);
    spy.mockRestore();
  });

  it("titles blocks", () => {
    expect(BRANCHES.map(branchTitle)).toEqual([
      "If Description",
      "Each OpportunityLineItems",
      "Unless IsClosed",
      'Else if (eq StageName "Won")'
    ]);
  });

  it("sums coverage across records and names the gaps", () => {
    const c = coverageOf([
      run("1", "Big", [
        [1, 0],
        [3, 0],
        [0, 0],
        [0, 0]
      ]),
      run("2", "Empty", [
        [0, 1],
        [0, 1],
        [1, 0],
        [0, 1]
      ]),
      run("3", "Failed", null, {
        result: { error: "x", branches: BRANCHES, hits: null }
      })
    ]);
    expect(c.measured).toBe(2);
    expect(c.paths).toBe(8);
    expect(c.covered).toBe(6);
    const [ifBlock, list, unless, elseIf] = c.blocks;
    expect(ifBlock.title).toBe("If Description");
    expect(ifBlock.shown.map((r) => r.name)).toEqual(["Big"]);
    expect(ifBlock.other.map((r) => r.name)).toEqual(["Empty"]);
    expect(ifBlock.gap).toBe("");
    expect(list.shownLabel).toBe("1+ rows");
    expect(list.shown[0].label).toBe("Big (3 rows)");
    expect(list.gap).toBe("");
    expect(unless.unreached.map((r) => r.name)).toEqual(["Big"]);
    expect(unless.gap).toBe("No test record hides this block.");
    expect(elseIf.gap).toBe("No test record shows this block.");
    expect(elseIf.line).toBe(4);
  });

  it("names list and unreached gaps", () => {
    const c = coverageOf([
      run("1", "A", [
        [1, 0],
        [2, 0],
        [0, 0],
        [0, 0]
      ])
    ]);
    expect(c.blocks[0].gap).toBe("No test record takes the else path.");
    expect(c.blocks[1].gap).toBe("The empty list hasn’t been tested.");
    expect(c.blocks[2].gap).toBe("No test record reaches this block.");
    expect(coverageOf([]).blocks).toEqual([]);
  });

  it("gives each run a state with reasons", () => {
    expect(stateOf(run("1", "A", []))).toEqual({ state: "ok", reasons: [] });
    expect(stateOf({ error: "Boom" })).toEqual({
      state: "failed",
      reasons: ["Boom"]
    });
    expect(stateOf({ result: { error: "No access" } }).reasons).toEqual([
      "Merge failed: No access"
    ]);
    expect(stateOf({ result: {}, renderError: "bad" }).state).toBe("failed");
    const warned = run("1", "A", [], {
      renderWarnings: ["CSS: grid"],
      pdf: { bytes: DIRECT_UPLOAD_BYTES, pageCount: 1, ms: 1 }
    });
    warned.result.output.warnings = ["{{Fax}} has no value"];
    warned.result.health = { near: ["rows", "heap"], verdict: "ASYNC" };
    expect(stateOf(warned)).toEqual({
      state: "warn",
      reasons: [
        "2 warnings",
        "Near limit: query rows, heap, upload size",
        "A click would generate it in the background"
      ]
    });
    warned.result.health.verdict = "TOO_LARGE";
    expect(stateOf(warned).reasons[2]).toBe(
      "Too large to generate, even in the background"
    );
  });

  it("totals finished runs", () => {
    const runs = [
      {
        done: true,
        state: "ok",
        result: { health: { queryMs: 10, mergeMs: 20 } },
        pdf: { ms: 5, pageCount: 2, bytes: 2048 }
      },
      { done: true, state: "failed", result: {} },
      { done: false, state: "warn" }
    ];
    expect(summarize(runs)).toEqual({
      total: 2,
      ok: 1,
      warn: 0,
      failed: 1,
      ms: 35,
      pages: 2,
      bytes: 2048
    });
  });

  it("builds limit bars", () => {
    const rows = limitRows(
      {
        health: {
          queries: 4,
          queryLimit: 100,
          rows: 45000,
          rowLimit: 50000,
          heapBytes: 1048576,
          heapLimit: 6291456,
          cpuMs: 120,
          cpuLimit: 10000,
          near: ["rows"]
        }
      },
      { bytes: 1048576 }
    );
    expect(rows.map((r) => [r.label, r.text, r.near])).toEqual([
      ["SOQL queries", "4 / 100", false],
      ["Query rows", "45,000 / 50,000", true],
      ["Heap", "1.00 MB / 6.00 MB", false],
      ["CPU time", "120 ms / 10,000 ms", false],
      ["Direct upload", "1.00 MB / 3.00 MB", false]
    ]);
    expect(rows[1].style).toBe("width: 90.0%");
    expect(rows[1].className).toBe("od-limit od-limit_near");
    expect(limitRows({}, null)).toEqual([]);
  });

  it("formats sizes", () => {
    expect(fileSize(640)).toBe("640 B");
    expect(fileSize(175104)).toBe("171 KB");
    expect(fileSize(3313500)).toBe("3.16 MB");
  });

  it("words the publish review's test line", () => {
    const content = { bodyHtml: "<p>", css: "" };
    const base = { ...content, total: 3, ok: 2, warn: 0, failed: 1 };
    expect(testRunNote(null, content)).toBeNull();
    expect(testRunNote({ total: 0 }, content)).toBeNull();
    expect(testRunNote(base, content)).toEqual({
      failed: true,
      warn: false,
      stale: false,
      text: "1 of 3 test records failed in the last test run."
    });
    expect(
      testRunNote({ ...base, failed: 0, warn: 1 }, { bodyHtml: "<b>", css: "" })
        .text
    ).toBe(
      "1 of 3 test records had warnings in the last test run, before your latest changes."
    );
    expect(
      testRunNote({ ...base, total: 1, ok: 1, failed: 0 }, content).text
    ).toBe("The test record passed in the last test run.");
  });
});
