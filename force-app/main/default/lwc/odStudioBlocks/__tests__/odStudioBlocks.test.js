import { createElement } from "lwc";
import OdStudioBlocks from "c/odStudioBlocks";
import { HELPER_GROUPS } from "../helpers";

const flush = () => Promise.resolve();

function mount() {
  const el = createElement("c-od-studio-blocks", { is: OdStudioBlocks });
  document.body.appendChild(el);
  return el;
}

const all = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));
const one = (el, sel) => el.shadowRoot.querySelector(sel);

describe("c-od-studio-blocks", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("lists every group as a disclosure with the first one open", () => {
    const el = mount();
    const toggles = all(el, ".od-group-toggle");
    expect(
      toggles.map((t) => t.querySelector(".od-group-label").textContent)
    ).toEqual(HELPER_GROUPS.map((g) => g.label));
    expect(toggles.map((t) => t.getAttribute("aria-expanded"))).toEqual(
      HELPER_GROUPS.map((g, i) => String(i === 0))
    );
    expect(all(el, ".od-snippets")).toHaveLength(1);
    expect(all(el, ".od-snippet")).toHaveLength(HELPER_GROUPS[0].items.length);
    // Group headings are body text, not caps titles.
    expect(one(el, ".slds-text-title_caps")).toBeNull();
  });

  it("opens and closes a group", async () => {
    const el = mount();
    const pages = one(el, '.od-group-toggle[data-group="pages"]');
    pages.click();
    await flush();
    expect(pages.getAttribute("aria-expanded")).toBe("true");
    expect(one(el, '.od-snippet[data-group="pages"]')).not.toBeNull();
    pages.click();
    await flush();
    expect(pages.getAttribute("aria-expanded")).toBe("false");
    expect(one(el, '.od-snippet[data-group="pages"]')).toBeNull();
  });

  it("inserts a snippet as text or HTML", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("insert", handler);
    all(el, ".od-snippet")[0].click();
    expect(handler.mock.calls[0][0].detail).toEqual({
      text: HELPER_GROUPS[0].items[0].text,
      isHtml: false
    });
    one(el, '.od-group-toggle[data-group="pages"]').click();
    await flush();
    one(el, '.od-snippet[data-group="pages"]').click();
    expect(handler.mock.calls[1][0].detail.isHtml).toBe(true);
  });

  it("offers a snippet for every tag in the template language", () => {
    const text = HELPER_GROUPS.flatMap((g) => g.items.map((i) => i.text)).join(
      " "
    );
    [
      "{{{",
      "#each",
      "{{else}}",
      "@index",
      "@number",
      "@first",
      "@last",
      "../",
      "#if",
      "#unless",
      "(eq ",
      "(ne ",
      "(gt ",
      "(gte ",
      "(lt ",
      "(lte ",
      "(and ",
      "(or ",
      "(not ",
      "{{date ",
      "{{number ",
      "{{currency ",
      "{{percent ",
      "(sum ",
      "{{count ",
      "(where ",
      '"gt" ',
      "(sortBy ",
      "(limit ",
      "(groupBy ",
      "{{chart ",
      "{{Key}}",
      "{{Count}}",
      "Rows",
      "{{concat ",
      "{{default ",
      "{{upper ",
      "{{lower ",
      "(addDays ",
      "(addMonths ",
      "{{daysBetween ",
      "{{truncate ",
      "{{replace ",
      "{{trim ",
      "{{capitalize ",
      "{{lines ",
      "{{value ",
      "{{yesno ",
      "{{image ",
      "{{qr ",
      "$Org.Name",
      "$Org.Street",
      "$Org.City",
      "$Org.PostalCode",
      "$Org.Country",
      "$Org.Phone",
      "$User.Name",
      "$User.Email",
      "$User.Title",
      "$Brand.PrimaryColor",
      "$Brand.TextColor",
      "$Brand.LogoUrl",
      "$Brand.CompanyName",
      "$Today",
      "$Now",
      "$Locale",
      "(eq $Language ",
      'class="od-page"',
      'class="od-pages"',
      'class="od-header"',
      'class="od-footer"',
      "page-break-after",
      "{{!--"
    ].forEach((needle) => expect(text).toContain(needle));
  });
});
