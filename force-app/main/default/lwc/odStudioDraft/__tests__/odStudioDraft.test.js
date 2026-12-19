import {
  AUTOSAVE_MS,
  DraftSession,
  conflictMessage,
  conflictNotice,
  formatWhen,
  normalizeTemplate
} from "c/odStudioDraft";

const TEMPLATE_ID = "a00000000000001AAA";
const DRAFT_ID = "a01000000000002AAA";
const STAMP = "2026-12-14T09:00:00.000Z";
const NEW_STAMP = "2026-12-14T09:05:00.000Z";

const flush = async () => {
  for (let i = 0; i < 10; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
};

const conflictError = (text = "Bo changed this draft at 10:00.") => ({
  body: { message: `DRAFT_CONFLICT: ${text}` }
});

/** A session on an open template with a loaded draft, plus its mocks and content. */
function session(overrides = {}) {
  const content = { bodyHtml: "<p>A</p>", css: "" };
  const mocks = {
    saveDraft: jest
      .fn()
      .mockResolvedValue({ id: DRAFT_ID, stamp: NEW_STAMP, versionNumber: 2 }),
    getTemplate: jest.fn(),
    getVersion: jest.fn(),
    publishVersion: jest.fn().mockResolvedValue({ warnings: [] }),
    onChange: jest.fn(),
    onSaved: jest.fn(),
    reloadDetail: jest.fn().mockResolvedValue(undefined),
    ...overrides
  };
  const draft = new DraftSession({
    ...mocks,
    getContent: () => ({ ...content })
  });
  draft.open(TEMPLATE_ID);
  draft.load({ draft: { id: DRAFT_ID, versionNumber: 2, stamp: STAMP } });
  return { draft, mocks, content };
}

describe("odStudioDraft helpers", () => {
  it("writes the status bar's conflict sentence", () => {
    const now = new Date("2026-12-14T09:07:00.000Z");
    expect(conflictNotice(null, now)).toBe("");
    expect(conflictNotice({ text: "x", who: "Sam", at: NEW_STAMP }, now)).toBe(
      "Sam saved a newer draft 2 minutes ago. Autosave paused."
    );
    expect(
      conflictNotice(
        { text: "x", who: "Sam", at: NEW_STAMP, published: true },
        now
      )
    ).toBe("Sam published a newer version 2 minutes ago. Autosave paused.");
    expect(conflictNotice({ text: "Bo changed this draft." }, now)).toBe(
      "Bo changed this draft. Autosave paused."
    );
  });

  it("normalises template maps and inner classes", () => {
    expect(
      normalizeTemplate({
        Id: TEMPLATE_ID,
        Name: "Quote",
        Root_Object__c: "Opportunity",
        Margin_mm__c: "12",
        Locked__c: true
      })
    ).toEqual(
      expect.objectContaining({
        id: TEMPLATE_ID,
        name: "Quote",
        rootObject: "Opportunity",
        marginMm: 12,
        locked: true,
        canEdit: true,
        pageSize: "A4",
        orientation: "Portrait",
        preferredRenderer: "Auto",
        templateType: "HTML"
      })
    );
    expect(normalizeTemplate({ Template_Type__c: "Word" }).templateType).toBe(
      "Word"
    );
    expect(normalizeTemplate({ templateType: "word" }).templateType).toBe(
      "Word"
    );
    const t = normalizeTemplate({ name: "X", canEdit: false }, "fallback");
    expect(t.id).toBe("fallback");
    expect(t.canEdit).toBe(false);
    expect(t.marginMm).toBeNull();
  });

  it("reads the message of a draft conflict only", () => {
    expect(conflictMessage(conflictError("Bo changed it."))).toBe(
      "Bo changed it."
    );
    expect(conflictMessage({ body: { message: "Other" } })).toBeNull();
  });

  it("formats today's times without the date", () => {
    expect(formatWhen(null)).toBe("");
    expect(formatWhen("not a date")).toBe("");
    const today = new Date();
    expect(formatWhen(today)).not.toContain(String(today.getFullYear()));
    expect(formatWhen("2001-02-03T04:05:06Z")).toContain("2001");
  });
});

describe("DraftSession", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("loads, adopts and resets the draft fields", () => {
    const { draft, mocks } = session();
    expect(draft.state).toEqual(
      expect.objectContaining({
        templateId: TEMPLATE_ID,
        draftId: DRAFT_ID,
        draftVersionNumber: 2,
        draftStamp: STAMP,
        saveState: "idle"
      })
    );
    expect(Object.isFrozen(draft.state)).toBe(true);
    expect(mocks.onChange).toHaveBeenLastCalledWith(draft.state);

    draft.adopt({ draft: { id: "other", versionNumber: 3, stamp: "s2" } });
    expect(draft.state.draftId).toBe("other");
    expect(draft.state.draftStamp).toBe(STAMP);
    draft.adopt(
      { draft: { id: "other", versionNumber: 3, stamp: "s2" } },
      true
    );
    expect(draft.state.draftStamp).toBe("s2");

    draft.reset();
    expect(draft.state).toEqual(
      expect.objectContaining({
        templateId: null,
        draftId: null,
        draftStamp: null,
        saveState: "idle",
        conflict: null
      })
    );
  });

  it("autosaves 1.5 s after the last edit with the expected stamp", async () => {
    jest.useFakeTimers();
    const { draft, mocks } = session();
    draft.markDirty();
    expect(draft.state.saveState).toBe("dirty");
    jest.advanceTimersByTime(AUTOSAVE_MS - 1);
    draft.markDirty();
    jest.advanceTimersByTime(AUTOSAVE_MS - 1);
    expect(mocks.saveDraft).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await flush();
    expect(mocks.saveDraft).toHaveBeenCalledWith({
      templateId: TEMPLATE_ID,
      bodyHtml: "<p>A</p>",
      css: "",
      expectedStamp: STAMP
    });
    expect(draft.state.saveState).toBe("saved");
    expect(draft.state.draftStamp).toBe(NEW_STAMP);
    expect(draft.state.savedAt).toBeInstanceOf(Date);
    expect(mocks.onSaved).toHaveBeenCalled();
    // The draft existed, so the version list needs no reload.
    expect(mocks.reloadDetail).not.toHaveBeenCalled();
  });

  it("does nothing without an open template or unsaved changes", async () => {
    const { draft, mocks } = session();
    expect(await draft.saveNow()).toBeUndefined();
    draft.reset();
    draft.markDirty();
    expect(draft.state.saveState).toBe("idle");
    expect(await draft.saveNow()).toBeUndefined();
    expect(mocks.saveDraft).not.toHaveBeenCalled();
  });

  it("reloads the versions after the first save and accepts a bare Id", async () => {
    const { draft, mocks } = session({
      saveDraft: jest.fn().mockResolvedValue("a01NEW")
    });
    draft.load({ draft: null });
    draft.contentReplaced();
    expect(await draft.saveNow()).toBe("a01NEW");
    expect(draft.state.draftStamp).toBeNull();
    expect(mocks.reloadDetail).toHaveBeenCalledTimes(1);
  });

  it("stays dirty and saves again when the author typed during a save", async () => {
    jest.useFakeTimers();
    let finish;
    const { draft, mocks, content } = session({
      saveDraft: jest.fn(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      )
    });
    draft.markDirty();
    const first = draft.saveNow();
    expect(draft.state.saveState).toBe("saving");
    // A second call waits for the running save instead of sending another.
    const second = draft.saveNow();
    content.bodyHtml = "<p>AB</p>";
    finish({ id: DRAFT_ID, stamp: NEW_STAMP });
    await first;
    // The waiting call saw the newer content and sent it as soon as the first save ended.
    expect(mocks.saveDraft).toHaveBeenCalledTimes(2);
    expect(draft.state.saveState).toBe("saving");
    finish({ id: DRAFT_ID, stamp: "s3" });
    await second;
    expect(mocks.saveDraft).toHaveBeenCalledTimes(2);
    expect(mocks.saveDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({
        bodyHtml: "<p>AB</p>",
        expectedStamp: NEW_STAMP
      })
    );
    expect(draft.state.saveState).toBe("saved");
  });

  it("records a failed save and retries it", async () => {
    const { draft, mocks } = session({
      saveDraft: jest.fn().mockRejectedValueOnce({ body: { message: "Boom" } })
    });
    draft.contentReplaced();
    await draft.saveNow();
    expect(draft.state.saveState).toBe("error");
    expect(draft.state.saveError).toBe("Boom");
    expect(() => draft.assertSaved("publish")).toThrow(
      "The draft could not be saved: Boom"
    );
    mocks.saveDraft.mockResolvedValue({ id: DRAFT_ID, stamp: NEW_STAMP });
    await draft.saveNow();
    expect(draft.state.saveState).toBe("saved");
    expect(draft.state.saveError).toBeNull();
    expect(() => draft.assertSaved("publish")).not.toThrow();
  });

  it("forces a save from idle or saved (Ctrl+S)", async () => {
    const { draft, mocks } = session();
    await draft.forceSave();
    expect(mocks.saveDraft).toHaveBeenCalledTimes(1);
    await draft.forceSave();
    expect(mocks.saveDraft).toHaveBeenCalledTimes(2);
  });

  it("saves pending edits when disposed", async () => {
    const { draft, mocks } = session();
    draft.markDirty();
    draft.dispose();
    await flush();
    expect(mocks.saveDraft).toHaveBeenCalledTimes(1);
  });

  describe("conflicts", () => {
    const theirs = {
      template: { Id: TEMPLATE_ID, Name: "Quote (theirs)" },
      draft: {
        id: DRAFT_ID,
        versionNumber: 2,
        stamp: "2001-02-03T04:05:06Z",
        lastModifiedByName: "Bo Other"
      },
      versions: [{ id: "v1" }]
    };

    it("pauses autosave and names who changed the draft", async () => {
      jest.useFakeTimers();
      const { draft, mocks } = session({
        saveDraft: jest.fn().mockRejectedValue(conflictError()),
        getTemplate: jest.fn().mockResolvedValue(theirs)
      });
      draft.contentReplaced();
      await draft.saveNow();
      expect(draft.state.saveState).toBe("conflict");
      await flush();
      expect(mocks.getTemplate).toHaveBeenCalledWith({
        templateId: TEMPLATE_ID
      });
      expect(draft.state.conflict.loading).toBe(false);
      expect(draft.state.conflict.detail).toBe(theirs);
      expect(draft.conflictText).toMatch(
        /^Bo Other changed this draft at .*2001/
      );
      expect(() => draft.assertSaved("publish")).toThrow(
        /Choose a version in the status bar, then publish\.$/
      );
      // Edits no longer schedule a save.
      draft.markDirty();
      expect(draft.state.saveState).toBe("conflict");
      jest.advanceTimersByTime(AUTOSAVE_MS * 2);
      expect(mocks.saveDraft).toHaveBeenCalledTimes(1);
    });

    it("says published when the draft is gone, and keeps the server text on failure", async () => {
      const { draft } = session({
        getTemplate: jest
          .fn()
          .mockResolvedValueOnce({ draft: null })
          .mockRejectedValueOnce(new Error("offline"))
      });
      await draft.startConflict("Server text.");
      expect(draft.conflictText).toBe("Someone published this draft.");
      await draft.startConflict("Server text.");
      expect(draft.state.conflict).toEqual({
        text: "Server text.",
        detail: null,
        loading: false
      });
    });

    it("ignores the other version when the template was closed meanwhile", async () => {
      let resolve;
      const { draft } = session({
        getTemplate: jest.fn(
          () =>
            new Promise((r) => {
              resolve = r;
            })
        )
      });
      const pending = draft.startConflict("x");
      draft.reset();
      resolve(theirs);
      await pending;
      expect(draft.state.conflict).toBeNull();
    });

    it("keeps mine over their loaded version with their stamp", async () => {
      const { draft, mocks } = session({
        getTemplate: jest.fn().mockResolvedValue(theirs)
      });
      await draft.startConflict("x");
      const applyTheirs = jest.fn();
      await draft.keepMine(applyTheirs);
      expect(applyTheirs).toHaveBeenCalledWith(theirs);
      expect(mocks.saveDraft).toHaveBeenCalledWith(
        expect.objectContaining({ expectedStamp: "2001-02-03T04:05:06Z" })
      );
      expect(draft.state.conflict).toBeNull();
      expect(draft.state.saveState).toBe("saved");
      expect(mocks.reloadDetail).not.toHaveBeenCalled();
    });

    it("overwrites without a check when their version could not be loaded", async () => {
      const { draft, mocks } = session({
        getTemplate: jest.fn().mockRejectedValue(new Error("offline"))
      });
      await draft.startConflict("x");
      const applyTheirs = jest.fn();
      await draft.keepMine(applyTheirs);
      expect(applyTheirs).not.toHaveBeenCalled();
      expect(mocks.saveDraft).toHaveBeenCalledWith(
        expect.objectContaining({ expectedStamp: null })
      );
      expect(mocks.reloadDetail).toHaveBeenCalledTimes(1);
    });

    it("does nothing while the other version is loading or without a conflict", async () => {
      const { draft, mocks } = session({
        getTemplate: jest.fn(() => new Promise(() => {}))
      });
      await draft.keepMine(jest.fn());
      draft.startConflict("x");
      await draft.keepMine(jest.fn());
      expect(mocks.saveDraft).not.toHaveBeenCalled();
    });
  });

  describe("versions", () => {
    it("caches published versions but not drafts", async () => {
      const getVersion = jest.fn(({ versionId }) =>
        Promise.resolve({
          id: versionId,
          status: versionId === "draft" ? "Draft" : "Published",
          bodyHtml: `<p>${versionId}</p>`,
          css: ""
        })
      );
      const { draft } = session({ getVersion });
      await draft.loadVersion("v1");
      await draft.loadVersion("v1");
      await draft.loadVersion("draft");
      await draft.loadVersion("draft");
      expect(getVersion).toHaveBeenCalledTimes(3);
      draft.markPublished();
      await draft.loadVersion("v1");
      expect(getVersion).toHaveBeenCalledTimes(4);
      expect(draft.state.saveState).toBe("saved");
    });

    it("builds view and compare content", async () => {
      const getVersion = jest.fn(({ versionId }) =>
        Promise.resolve({
          status: "Published",
          bodyHtml: `<p>${versionId}</p>`,
          css: `.${versionId} {}`
        })
      );
      const { draft } = session({ getVersion });
      expect(await draft.versionContent("v1", "view")).toEqual({
        view: { bodyHtml: "<p>v1</p>", css: ".v1 {}" },
        sources: null
      });
      expect(await draft.versionContent("v1", "compare", "live", "v2")).toEqual(
        {
          view: null,
          sources: [
            { label: "HTML", oldText: "<p>v1</p>", newText: "<p>v2</p>" },
            { label: "CSS", oldText: ".v1 {}", newText: ".v2 {}" }
          ]
        }
      );
      const withDraft = await draft.versionContent("v1", "compare", "draft");
      expect(withDraft.sources[0].newText).toBe("<p>A</p>");
      await expect(
        draft.versionContent("v1", "compare", "live", null)
      ).rejects.toThrow("No version is live yet.");
    });
  });

  describe("publish", () => {
    it("publishes the draft with its stamp", async () => {
      const { draft, mocks } = session();
      await expect(draft.publish()).resolves.toEqual({ warnings: [] });
      expect(mocks.publishVersion).toHaveBeenCalledWith({
        versionId: DRAFT_ID,
        expectedStamp: STAMP
      });
    });

    it("passes the publish review's note and switch", async () => {
      const { draft, mocks } = session();
      await draft.publish({ note: "Fixed totals", makeActive: true });
      expect(mocks.publishVersion).toHaveBeenCalledWith({
        versionId: DRAFT_ID,
        expectedStamp: STAMP,
        note: "Fixed totals",
        makeActive: true
      });
    });

    it("reports a conflict when the draft changed elsewhere", async () => {
      const { draft } = session({
        publishVersion: jest.fn().mockRejectedValue(conflictError("Bo did.")),
        getTemplate: jest.fn(() => new Promise(() => {}))
      });
      await expect(draft.publish()).rejects.toThrow(
        "Bo did. Choose a version in the status bar, then publish."
      );
      expect(draft.state.saveState).toBe("conflict");
    });

    it("passes other errors through", async () => {
      const error = new Error("Nope");
      const { draft } = session({
        publishVersion: jest.fn().mockRejectedValue(error)
      });
      await expect(draft.publish()).rejects.toBe(error);
      expect(draft.state.saveState).toBe("idle");
    });
  });
});
