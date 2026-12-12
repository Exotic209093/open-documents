import { createElement } from "lwc";
import OdStudioVisualEditor from "c/odStudioVisualEditor";
import {
  fromVisual,
  isSafeImageUrl,
  protectTableTags,
  restoreTableTags,
  toVisualFragment
} from "../visualHtml";

// Built at runtime so the linter does not flag a script URL literal.
const SCRIPT_URL = ["javascript", "alert(1)"].join(":");

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function roundTrip(html) {
  const div = document.createElement("div");
  div.appendChild(toVisualFragment(html));
  return { div, html: fromVisual(div) };
}

describe("visualHtml", () => {
  it("turns merge tags in text into non-editable chips", () => {
    const { div } = roundTrip(
      '<p>Dear {{Contact.FirstName}}, total {{currency Amount}}</p><img src="{{Logo_Url__c}}">'
    );
    const chips = div.querySelectorAll(".od-tag");
    expect(chips).toHaveLength(2);
    expect(chips[0].getAttribute("contenteditable")).toBe("false");
    expect(chips[0].dataset.odTag).toBe("{{Contact.FirstName}}");
    expect(chips[1].textContent).toBe("{{currency Amount}}");
    // tags in attributes stay as they are
    expect(div.querySelector("img").getAttribute("src")).toBe(
      "{{Logo_Url__c}}"
    );
  });

  it("round-trips a template without changing it", () => {
    const html =
      '<div class="od-header"><p>{{$Org.Name}}</p></div>' +
      "<h1>Quote {{Name}}</h1>" +
      "<p>{{#if Description}}{{{Description}}}{{else}}None{{/if}}</p>" +
      '<table class="od-table"><thead><tr><th>Item</th></tr></thead><tbody>' +
      "{{#each OpportunityLineItems}}<tr><td>{{Name}}</td><td>{{currency TotalPrice}}</td></tr>{{/each}}" +
      "</tbody></table>" +
      '<div style="page-break-after: always"></div>' +
      '<div class="od-footer"><p>Page <span class="od-page"></span> of <span class="od-pages"></span></p></div>';
    expect(roundTrip(html).html).toBe(html);
  });

  it("keeps loop tags between table rows inside the table", () => {
    const html =
      "<table><tbody>{{#each Lines}}<tr><td>{{Name}}</td></tr>{{else}}<tr><td>None</td></tr>{{/each}}</tbody></table>";
    const protectedHtml = protectTableTags(html);
    expect(protectedHtml).toContain("<!--od:{{#each Lines}}-->");
    expect(protectedHtml).toContain("<!--od:{{/each}}-->");
    expect(protectedHtml).toContain("<td>{{Name}}</td>");
    expect(restoreTableTags(protectedHtml)).toBe(html);
    const { div, html: out } = roundTrip(html);
    expect(out).toBe(html);
    // the parser did not move the loop out of the table
    expect(div.firstChild.nodeName).toBe("TABLE");
  });

  it("does not escape characters inside merge tags", () => {
    const html = '<p>{{default Phone "a & b"}}</p>';
    expect(roundTrip(html).html).toBe(html);
  });

  it("accepts only safe image URLs", () => {
    expect(isSafeImageUrl("https://example.com/a.png")).toBe(true);
    expect(isSafeImageUrl("/resource/logo")).toBe(true);
    expect(isSafeImageUrl("{{Logo_Url__c}}")).toBe(true);
    expect(isSafeImageUrl(SCRIPT_URL)).toBe(false);
    expect(isSafeImageUrl("//evil.example/x.png")).toBe(false);
  });
});

describe("c-od-studio-visual-editor", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  function mount(value) {
    const el = createElement("c-od-studio-visual-editor", {
      is: OdStudioVisualEditor
    });
    el.value = value;
    document.body.appendChild(el);
    return el;
  }

  it("shows the template with chips", async () => {
    const el = mount("<p>Hello {{Name}}</p>");
    await flush();
    const surface = el.shadowRoot.querySelector(".od-surface");
    expect(surface.getAttribute("contenteditable")).toBe("true");
    expect(surface.querySelector(".od-tag").textContent).toBe("{{Name}}");
  });

  it("inserts snippets and fires edit with template HTML", async () => {
    const el = mount("<p>Hello</p>");
    await flush();
    const handler = jest.fn();
    el.addEventListener("edit", handler);
    el.insertSnippet({ text: "{{Account.Name}}" });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail.value).toBe(
      "<p>Hello</p>{{Account.Name}}"
    );
    el.insertSnippet({
      text: '<div style="page-break-after: always"></div>',
      isHtml: true
    });
    expect(handler.mock.calls[1][0].detail.value).toContain(
      '<div style="page-break-after: always"></div>'
    );
  });

  it("fires edit when the user types", async () => {
    const el = mount("<p>Hi</p>");
    await flush();
    const handler = jest.fn();
    el.addEventListener("edit", handler);
    const surface = el.shadowRoot.querySelector(".od-surface");
    surface.querySelector("p").textContent = "Hi there";
    surface.dispatchEvent(new CustomEvent("input"));
    expect(handler.mock.calls[0][0].detail.value).toBe("<p>Hi there</p>");
  });

  it("does not reload its content when the parent echoes its own edit", async () => {
    const el = mount("<p>One</p>");
    await flush();
    const surface = el.shadowRoot.querySelector(".od-surface");
    const p = surface.querySelector("p");
    p.textContent = "Two";
    surface.dispatchEvent(new CustomEvent("input"));
    el.value = "<p>Two</p>";
    await flush();
    expect(surface.querySelector("p")).toBe(p);

    el.value = "<p>Three</p>";
    await flush();
    expect(surface.querySelector("p").textContent).toBe("Three");
  });

  it("inserts tables, page breaks, headers and footers from the toolbar", async () => {
    const el = mount("");
    await flush();
    const handler = jest.fn();
    el.addEventListener("edit", handler);
    const click = (cmd) =>
      el.shadowRoot
        .querySelector(`[data-cmd="${cmd}"]`)
        .dispatchEvent(new CustomEvent("click"));
    click("table");
    click("pagebreak");
    click("header");
    click("footer");
    const html = handler.mock.calls[3][0].detail.value;
    expect(html).toContain("<table");
    expect(html).toContain('<div style="page-break-after: always"></div>');
    expect(html).toContain('<div class="od-header">');
    expect(html).toContain('<span class="od-page"></span>');
  });

  it("validates image URLs before inserting", async () => {
    const el = mount("");
    await flush();
    el.shadowRoot
      .querySelector('[data-cmd="image"]')
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    const input = el.shadowRoot.querySelector(".od-image-form lightning-input");
    input.dispatchEvent(
      new CustomEvent("change", { detail: { value: SCRIPT_URL } })
    );
    el.shadowRoot
      .querySelector(".od-insert-image")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(el.shadowRoot.querySelector(".od-image-error")).not.toBeNull();

    const handler = jest.fn();
    el.addEventListener("edit", handler);
    input.dispatchEvent(
      new CustomEvent("change", {
        detail: { value: "https://example.com/logo.png" }
      })
    );
    el.shadowRoot
      .querySelector(".od-insert-image")
      .dispatchEvent(new CustomEvent("click"));
    expect(handler.mock.calls[0][0].detail.value).toContain(
      '<img src="https://example.com/logo.png"'
    );
  });
});
