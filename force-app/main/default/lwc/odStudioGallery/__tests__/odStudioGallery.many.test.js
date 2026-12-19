import { createElement } from "lwc";
import OdStudioGallery from "c/odStudioGallery";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";

jest.mock(
  "@salesforce/apex/ODTemplateController.listTemplates",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.listObjects",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.createTemplate",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.saveSettings",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSampleInstaller.installSamples",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODFileImageController.getImage",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock("c/odStudioNewTemplate", () => ({
  __esModule: true,
  default: { open: jest.fn() }
}));
// Rendering 200 real cards in jsdom took about 2 s (#472). This file is about the gallery's
// list, so the card is a stub that takes the same `row` and renders nothing. The real card is
// rendered by odStudioGallery.test.js and tested in c/odStudioTemplateCard. A mock factory
// can't use the @api decorator, so `row` is made public the way the compiler does it.
jest.mock("c/odStudioTemplateCard", () => {
  const { LightningElement, registerDecorators } = require("lwc");
  class TemplateCardStub extends LightningElement {}
  registerDecorators(TemplateCardStub, { publicProps: { row: { config: 0 } } });
  return { __esModule: true, default: TemplateCardStub };
});

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const COUNT = 200;

/** 200 templates, oldest edit first, so the gallery's default order (newest first) reverses them. */
const MANY = Array.from({ length: COUNT }, (_, i) => ({
  id: `a0000000000${String(i).padStart(4, "0")}AAA`,
  name: `Template ${i}`,
  rootObject: "Opportunity",
  description: "Customer quote",
  active: true,
  activeVersionNumber: 3,
  pageSize: "A4",
  orientation: "Portrait",
  lastEdited: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString()
}));

const cards = (el) => [
  ...el.shadowRoot.querySelectorAll("c-od-studio-template-card")
];

describe("c-od-studio-gallery with many templates", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    window.localStorage.clear();
  });

  it("renders 200 templates", async () => {
    listTemplates.mockResolvedValue(MANY);
    const el = createElement("c-od-studio-gallery", { is: OdStudioGallery });
    document.body.appendChild(el);
    await flush();

    const all = cards(el);
    expect(all).toHaveLength(COUNT);
    // Every template gets one card, in the gallery's order, each in its own list item.
    expect(new Set(all.map((card) => card.row.id)).size).toBe(COUNT);
    expect(all.map((card) => card.row.name)).toEqual(
      MANY.map((row) => row.name).reverse()
    );
    expect(
      el.shadowRoot.querySelectorAll("li c-od-studio-template-card")
    ).toHaveLength(COUNT);
  });
});
