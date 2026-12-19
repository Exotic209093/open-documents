/**
 * @jest-environment-options {"url": "https://acme.lightning.force.com/lightning/r/Opportunity/006000000000001AAA/view"}
 */
// The upload bridge only talks to the org's own Visualforce origin, which is derived from the page
// host, so these tests run on a Lightning URL.
jest.mock("../docifyGlue", () => ({ __esModule: true, default: jest.fn() }), {
  virtual: true
});

import { fetchFiles, uploadPdf } from "c/odDocify";

const VF_ORIGIN = "https://acme--c.vf.force.com";

const frameEl = () =>
  Array.from(document.body.children).find((el) => el.tagName === "IFRAME") ||
  null;

async function bridgeFrame() {
  for (let i = 0; i < 20; i++) {
    const frame = frameEl();
    if (frame) {
      return frame;
    }
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
  throw new Error("no bridge frame");
}

function fromBridge(frame, data, origin = VF_ORIGIN) {
  window.dispatchEvent(
    new MessageEvent("message", { data, origin, source: frame.contentWindow })
  );
}

describe("c-od-docify upload bridge", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.restoreAllMocks();
  });

  it("reads Files through the bridge and maps them by ContentVersion Id", async () => {
    const pending = fetchFiles([
      "068000000000001AAA",
      "068000000000002AAA",
      "068000000000001AAA"
    ]);
    const frame = await bridgeFrame();
    expect(frame.getAttribute("src")).toBe("/apex/ODUploadBridge");
    const post = jest.spyOn(frame.contentWindow, "postMessage");

    fromBridge(
      frame,
      { type: "od-bridge-ready" },
      "https://evil--c.vf.force.com"
    );
    expect(post).not.toHaveBeenCalled();

    fromBridge(frame, { type: "od-bridge-ready" });
    const [message, origin] = post.mock.calls[0];
    expect(origin).toBe(VF_ORIGIN);
    expect(message.type).toBe("od-fetch");
    expect(message.contentVersionIds).toEqual([
      "068000000000001AAA",
      "068000000000002AAA"
    ]);

    fromBridge(frame, {
      type: "od-fetch-result",
      id: message.id,
      files: [
        { contentVersionId: "068000000000001AAA", bytes: new ArrayBuffer(3) },
        { contentVersionId: "068000000000002AAA", error: "HTTP 404" }
      ]
    });
    const files = await pending;
    expect(files.get("068000000000001AAA").bytes).toHaveLength(3);
    expect(files.get("068000000000002AAA").error).toBe("HTTP 404");
    expect(frameEl()).toBeNull();
  });

  it("asks for nothing when there are no Files", async () => {
    await expect(fetchFiles([])).resolves.toEqual(new Map());
    expect(frameEl()).toBeNull();
  });

  it("uploads a PDF and resolves with the new ContentVersion Id", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70]);
    const pending = uploadPdf(bytes, "Quote.pdf", "006000000000001AAA");
    const frame = await bridgeFrame();
    const post = jest.spyOn(frame.contentWindow, "postMessage");
    fromBridge(frame, { type: "od-bridge-ready" });
    const [message] = post.mock.calls[0];
    expect(message).toMatchObject({
      type: "od-upload",
      fileName: "Quote.pdf",
      recordId: "006000000000001AAA"
    });
    expect(message.bytes.byteLength).toBe(4);
    // A reply for another request is ignored.
    fromBridge(frame, {
      type: "od-upload-result",
      id: "other",
      contentVersionId: "068000000000009AAA"
    });
    fromBridge(frame, {
      type: "od-upload-result",
      id: message.id,
      contentVersionId: "068000000000003AAA"
    });
    await expect(pending).resolves.toBe("068000000000003AAA");
  });

  it("rejects with the bridge's error when an upload fails", async () => {
    const pending = uploadPdf(
      new Uint8Array([1]),
      "Quote.pdf",
      "006000000000001AAA"
    );
    const frame = await bridgeFrame();
    const post = jest.spyOn(frame.contentWindow, "postMessage");
    fromBridge(frame, { type: "od-bridge-ready" });
    fromBridge(frame, {
      type: "od-upload-result",
      id: post.mock.calls[0][0].id,
      error: "Storage limit exceeded"
    });
    await expect(pending).rejects.toThrow("Storage limit exceeded");
  });
});
