import { createElement } from "lwc";
import OdOpenInStudio from "c/odOpenInStudio";

const mockNavigate = jest.fn();
jest.mock("lightning/navigation", () => {
  const Navigate = Symbol("Navigate");
  const NavigationMixin = (Base) =>
    class extends Base {
      [Navigate](pageReference, replace) {
        mockNavigate(pageReference, replace);
      }
    };
  NavigationMixin.Navigate = Navigate;
  return { NavigationMixin };
});

const TEMPLATE_ID = "a01000000000001AAA";

describe("c-od-open-in-studio", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("opens Template Studio with the record's template selected", () => {
    const el = createElement("c-od-open-in-studio", { is: OdOpenInStudio });
    el.recordId = TEMPLATE_ID;
    document.body.appendChild(el);
    el.invoke();
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__navItemPage",
      attributes: { apiName: "OD_Template_Studio" },
      state: { c__templateId: TEMPLATE_ID }
    });
  });
});
