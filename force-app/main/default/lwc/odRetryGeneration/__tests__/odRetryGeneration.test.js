import { createElement } from "lwc";
import OdRetryGeneration from "c/odRetryGeneration";
import retryOne from "@salesforce/apex/ODRetryGenerationAction.retryOne";
import { getRecord, notifyRecordUpdateAvailable } from "lightning/uiRecordApi";

jest.mock(
  "@salesforce/apex/ODRetryGenerationAction.retryOne",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const GEN_ID = "a03000000000001AAA";
const STORED =
  '{"templateId":"a01000000000001AAA","recordId":"001000000000001AAA"}';

function record(status, requestJson) {
  return {
    fields: {
      Name: { value: "GEN-000001" },
      Status__c: { value: status },
      Request_Json__c: { value: requestJson }
    }
  };
}

function mount(data) {
  const el = createElement("c-od-retry-generation", { is: OdRetryGeneration });
  el.recordId = GEN_ID;
  document.body.appendChild(el);
  const toasts = [];
  el.addEventListener("lightning__showtoast", (e) => toasts.push(e.detail));
  if (data) {
    getRecord.emit(data);
  }
  return { el, toasts };
}

describe("c-od-retry-generation", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it("reads the generation's status and stored request", async () => {
    mount();
    await Promise.resolve();
    expect(getRecord.getLastConfig()).toEqual(
      expect.objectContaining({ recordId: GEN_ID })
    );
  });

  it("retries the record and refreshes it", async () => {
    retryOne.mockResolvedValue({
      success: true,
      message: "Generated Quote.pdf."
    });
    const { el, toasts } = mount(record("Failed", STORED));
    await el.invoke();
    expect(retryOne).toHaveBeenCalledWith({ generationId: GEN_ID });
    expect(toasts).toEqual([
      expect.objectContaining({
        title: "Document generated",
        message: "Generated Quote.pdf.",
        variant: "success"
      })
    ]);
    expect(notifyRecordUpdateAvailable).toHaveBeenCalledWith([
      { recordId: GEN_ID }
    ]);
  });

  it("says when the generation was queued again", async () => {
    retryOne.mockResolvedValue({
      success: true,
      message: "Queued. The document will be generated in the background."
    });
    const { el, toasts } = mount(record("Queued", STORED));
    await el.invoke();
    expect(toasts[0].title).toBe("Generation queued again");
  });

  it("explains, without calling the server, when the request was not stored", async () => {
    const { el, toasts } = mount(record("Failed", null));
    await el.invoke();
    expect(retryOne).not.toHaveBeenCalled();
    expect(notifyRecordUpdateAvailable).not.toHaveBeenCalled();
    expect(toasts).toEqual([
      expect.objectContaining({
        title: "Can't retry",
        message: expect.stringContaining(
          "GEN-000001 can't be retried: its request was not stored"
        ),
        variant: "warning"
      })
    ]);
  });

  it("explains, without calling the server, when the generation is not Failed or Queued", async () => {
    const { el, toasts } = mount(record("Succeeded", null));
    await el.invoke();
    expect(retryOne).not.toHaveBeenCalled();
    expect(toasts[0]).toEqual(
      expect.objectContaining({
        title: "Can't retry",
        message: expect.stringContaining("GEN-000001 is Succeeded."),
        variant: "warning"
      })
    );
  });

  it("leaves the check to the server when the record can't be read", async () => {
    retryOne.mockResolvedValue({
      success: false,
      message: "Generation not found, or you don't have access to it."
    });
    const { el, toasts } = mount();
    getRecord.error({ message: "No access" });
    await el.invoke();
    expect(retryOne).toHaveBeenCalledTimes(1);
    expect(toasts[0]).toEqual(
      expect.objectContaining({ title: "Not retried", variant: "error" })
    );
  });

  it("leaves the check to the server when the record doesn't load in time", async () => {
    jest.useFakeTimers();
    retryOne.mockResolvedValue({ success: true, message: "Generated." });
    const { el } = mount();
    const run = el.invoke();
    await Promise.resolve();
    expect(retryOne).not.toHaveBeenCalled();
    jest.advanceTimersByTime(5000);
    await run;
    expect(retryOne).toHaveBeenCalledTimes(1);
  });

  it("shows why the server would not retry it", async () => {
    retryOne.mockResolvedValue({
      success: false,
      message:
        "Generation GEN-000001 is Queued. Only Failed generations, or Queued ones with no background job, can be retried."
    });
    const { el, toasts } = mount(record("Queued", STORED));
    await el.invoke();
    expect(toasts[0]).toEqual(
      expect.objectContaining({ title: "Not retried", variant: "error" })
    );
  });

  it("reports server errors and ignores a second click while running", async () => {
    let reject;
    retryOne.mockReturnValue(
      new Promise((resolve, rej) => {
        reject = rej;
      })
    );
    const { el, toasts } = mount(record("Failed", STORED));
    const first = el.invoke();
    await el.invoke();
    reject({ body: { message: "Insufficient access" } });
    await first;
    expect(retryOne).toHaveBeenCalledTimes(1);
    expect(toasts).toEqual([
      expect.objectContaining({
        title: "Not retried",
        message: "Insufficient access",
        variant: "error"
      })
    ]);
  });
});
