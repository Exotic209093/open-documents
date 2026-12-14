import { createElement } from "lwc";
import OdRetryGeneration from "c/odRetryGeneration";
import retryOne from "@salesforce/apex/ODRetryGenerationAction.retryOne";
import { notifyRecordUpdateAvailable } from "lightning/uiRecordApi";

jest.mock(
  "@salesforce/apex/ODRetryGenerationAction.retryOne",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const GEN_ID = "a03000000000001AAA";

function mount() {
  const el = createElement("c-od-retry-generation", { is: OdRetryGeneration });
  el.recordId = GEN_ID;
  document.body.appendChild(el);
  const toasts = [];
  el.addEventListener("lightning__showtoast", (e) => toasts.push(e.detail));
  return { el, toasts };
}

describe("c-od-retry-generation", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("retries the record and refreshes it", async () => {
    retryOne.mockResolvedValue({
      success: true,
      message: "Generated Quote.pdf."
    });
    const { el, toasts } = mount();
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
    const { el, toasts } = mount();
    await el.invoke();
    expect(toasts[0].title).toBe("Generation queued again");
  });

  it("shows why a generation can't be retried", async () => {
    retryOne.mockResolvedValue({
      success: false,
      message: "Generation GEN-000001 can't be retried."
    });
    const { el, toasts } = mount();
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
    const { el, toasts } = mount();
    const first = el.invoke();
    await el.invoke();
    expect(retryOne).toHaveBeenCalledTimes(1);
    reject({ body: { message: "Insufficient access" } });
    await first;
    expect(toasts[0]).toEqual(
      expect.objectContaining({
        title: "Not retried",
        message: "Insufficient access",
        variant: "error"
      })
    );
  });
});
