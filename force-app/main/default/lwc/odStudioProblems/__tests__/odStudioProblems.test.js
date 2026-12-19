import {
  VALIDATE_MS,
  Validator,
  fieldWarningPrompt,
  fieldWarningsOf,
  hasNativeInfo,
  locatedFieldWarnings,
  normalizeWarnings,
  warningItems,
  warningText,
  warningsFor
} from "c/odStudioProblems";

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
};

describe("odStudioProblems", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  describe("normalizeWarnings", () => {
    it("accepts strings and objects and fixes source and severity", () => {
      expect(
        normalizeWarnings([
          "Plain",
          null,
          { message: "Css", source: "css", severity: "info", line: 2 },
          { message: "Other", source: "js", severity: "error" }
        ])
      ).toEqual([
        { message: "Plain", severity: "warning", source: "html" },
        { message: "Css", source: "css", severity: "info", line: 2 },
        { message: "Other", source: "html", severity: "warning" }
      ]);
    });

    it("returns an empty list for anything that is not a list", () => {
      expect(normalizeWarnings(undefined)).toEqual([]);
      expect(normalizeWarnings("x")).toEqual([]);
    });
  });

  describe("warningText", () => {
    it("names the line, column, CSS source and count", () => {
      expect(warningText({ message: "Unknown field" })).toBe("Unknown field");
      expect(
        warningText({ message: "Unknown field", line: 3, source: "html" })
      ).toBe("Line 3, column 1: Unknown field");
      expect(
        warningText({
          message: "Unsupported",
          line: 4,
          column: 9,
          source: "css",
          count: 3
        })
      ).toBe("Line 4, column 9 of the CSS: Unsupported (3 places)");
    });
  });

  describe("fieldWarningPrompt", () => {
    it("lists up to five warnings and counts the rest", () => {
      const list = Array.from({ length: 7 }, (_, i) => ({
        message: `Field ${i}`,
        line: i + 1,
        source: "html"
      }));
      const text = fieldWarningPrompt(list).split("\n");
      expect(text[0]).toBe("7 field warnings: these tags will print blank.");
      expect(text[1]).toBe("• Line 1, column 1: Field 0");
      expect(text).toHaveLength(8);
      expect(text[6]).toBe("…and 2 more.");
      expect(text[7]).toBe("Publish anyway?");
    });

    it("uses the singular for one warning", () => {
      expect(fieldWarningPrompt([{ message: "A" }])).toBe(
        "1 field warning: these tags will print blank.\n• A\nPublish anyway?"
      );
    });
  });

  describe("grouping", () => {
    const list = normalizeWarnings([
      { message: "f", feature: "field", line: 2 },
      { message: "r", feature: "relationship" },
      { message: "c", source: "css", line: 1, severity: "info" },
      { message: "h", feature: "helper", line: 5 }
    ]);

    it("picks field and relationship warnings", () => {
      expect(fieldWarningsOf(list).map((w) => w.message)).toEqual(["f", "r"]);
      expect(locatedFieldWarnings(list).map((w) => w.message)).toEqual(["f"]);
    });

    it("splits by source and spots native renderer notes", () => {
      expect(warningsFor(list, "css").map((w) => w.message)).toEqual(["c"]);
      expect(warningsFor(list, "html")).toHaveLength(3);
      expect(hasNativeInfo(list)).toBe(true);
      expect(hasNativeInfo(warningsFor(list, "html"))).toBe(false);
    });

    it("builds display items with icons and jump targets", () => {
      const items = warningItems(list);
      expect(items[0]).toEqual({
        key: "v0",
        text: "Line 2, column 1: f",
        located: true,
        source: "html",
        line: 2,
        column: 1,
        icon: "utility:warning",
        variant: "warning",
        alt: "Warning"
      });
      expect(items[1].located).toBe(false);
      expect(items[2]).toEqual(
        expect.objectContaining({
          icon: "utility:info",
          variant: "",
          alt: "Note",
          source: "css"
        })
      );
    });
  });

  describe("Validator", () => {
    const input = { bodyHtml: "<p/>", css: "", templateId: "a00" };

    it("validates once typing pauses and normalises the result", async () => {
      jest.useFakeTimers();
      const validate = jest.fn().mockResolvedValue({
        errors: [{ message: "bad" }],
        warnings: ["careful"]
      });
      const onResult = jest.fn();
      const v = new Validator({ validate, getInput: () => input, onResult });
      v.schedule();
      jest.advanceTimersByTime(VALIDATE_MS - 1);
      v.schedule();
      jest.advanceTimersByTime(VALIDATE_MS - 1);
      expect(validate).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      await flush();
      expect(validate).toHaveBeenCalledTimes(1);
      expect(validate).toHaveBeenCalledWith(input);
      expect(onResult).toHaveBeenCalledWith({
        errors: [{ message: "bad" }],
        warnings: [{ message: "careful", severity: "warning", source: "html" }]
      });
    });

    it("drops a result that a newer call replaced", async () => {
      let resolveFirst;
      const validate = jest
        .fn()
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
        )
        .mockResolvedValueOnce({ errors: [], warnings: [] });
      const onResult = jest.fn();
      const v = new Validator({ validate, getInput: () => input, onResult });
      const first = v.now();
      await v.now();
      resolveFirst({ errors: [{ message: "stale" }], warnings: [] });
      await first;
      expect(onResult).toHaveBeenCalledTimes(1);
      expect(onResult).toHaveBeenCalledWith({ errors: [], warnings: [] });
    });

    it("clears errors but keeps warnings when the call fails", async () => {
      const validate = jest.fn().mockRejectedValue(new Error("offline"));
      const onResult = jest.fn();
      const v = new Validator({ validate, getInput: () => input, onResult });
      await v.now();
      expect(onResult).toHaveBeenCalledWith({
        errors: [],
        warnings: undefined
      });
    });

    it("stop cancels the timer; cancel also drops a call in flight", async () => {
      jest.useFakeTimers();
      let resolve;
      const validate = jest.fn(
        () =>
          new Promise((r) => {
            resolve = r;
          })
      );
      const onResult = jest.fn();
      const v = new Validator({ validate, getInput: () => input, onResult });
      v.schedule();
      v.stop();
      jest.advanceTimersByTime(VALIDATE_MS * 2);
      expect(validate).not.toHaveBeenCalled();
      const pending = v.now();
      v.cancel();
      resolve({ errors: [{ message: "late" }] });
      await pending;
      expect(onResult).not.toHaveBeenCalled();
    });
  });
});
