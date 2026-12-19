import { createElement } from "lwc";
import OdStudioSplitter from "c/odStudioSplitter";

function mount(props = {}) {
  const el = createElement("c-od-studio-splitter", { is: OdStudioSplitter });
  Object.assign(el, {
    value: 300,
    min: 240,
    max: 720,
    label: "Resize side panel",
    ...props
  });
  document.body.appendChild(el);
  return el;
}

const handle = (el) => el.shadowRoot.querySelector('[role="separator"]');
const key = (el, k) =>
  handle(el).dispatchEvent(
    new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })
  );
/** jsdom has no PointerEvent; a MouseEvent with the pointer fields stands in. */
function pointer(el, type, clientX) {
  const event = new MouseEvent(type, {
    clientX,
    button: 0,
    bubbles: true,
    cancelable: true
  });
  handle(el).dispatchEvent(event);
}

describe("c-od-studio-splitter", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("is a focusable vertical separator that exposes its value", () => {
    const el = mount();
    const h = handle(el);
    expect(h.getAttribute("tabindex")).toBe("0");
    expect(h.getAttribute("aria-orientation")).toBe("vertical");
    expect(h.getAttribute("aria-label")).toBe("Resize side panel");
    expect(h.getAttribute("aria-valuenow")).toBe("300");
    expect(h.getAttribute("aria-valuemin")).toBe("240");
    expect(h.getAttribute("aria-valuemax")).toBe("720");
    expect(h.getAttribute("aria-valuetext")).toBe("300 pixels wide");
  });

  it("resizes with the arrow keys, Home and End, within its limits", () => {
    const el = mount();
    const onResize = jest.fn();
    el.addEventListener("resize", onResize);
    key(el, "ArrowLeft");
    key(el, "ArrowRight");
    key(el, "Home");
    key(el, "End");
    key(el, "a");
    expect(onResize.mock.calls.map((c) => c[0].detail)).toEqual([
      { width: 316, done: true },
      { width: 284, done: true },
      { width: 240, done: true },
      { width: 720, done: true }
    ]);
  });

  it("clamps a step past the limits", () => {
    const el = mount({ value: 715 });
    const onResize = jest.fn();
    el.addEventListener("resize", onResize);
    key(el, "ArrowLeft");
    expect(onResize.mock.calls[0][0].detail.width).toBe(720);
  });

  it("follows a drag: left widens the pane, and the end of the drag is final", () => {
    const el = mount();
    const onResize = jest.fn();
    el.addEventListener("resize", onResize);
    pointer(el, "pointerdown", 1000);
    pointer(el, "pointermove", 950);
    pointer(el, "pointermove", 1100);
    pointer(el, "pointerup", 1100);
    expect(onResize.mock.calls.map((c) => c[0].detail)).toEqual([
      { width: 350, done: false },
      { width: 240, done: false },
      { width: 240, done: true }
    ]);
    // Moves after the drag ended do nothing.
    pointer(el, "pointermove", 900);
    expect(onResize).toHaveBeenCalledTimes(3);
  });
});
