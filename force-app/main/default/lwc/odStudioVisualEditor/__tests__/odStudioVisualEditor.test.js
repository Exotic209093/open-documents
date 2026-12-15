import { createElement } from "lwc";
import OdStudioVisualEditor from "c/odStudioVisualEditor";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";
import { clearFieldCache } from "c/odStudioFields";
import {
  fromVisual,
  isSafeImageUrl,
  isUnsafeUrl,
  protectTableTags,
  restoreTableTags,
  sanitizeVisualMarkup,
  stripUnsafeSource,
  toVisualFragment
} from "../visualHtml";

jest.mock(
  "@salesforce/apex/ODTemplateController.describeFields",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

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

  describe("sanitising", () => {
    const SCHEME = ["javascript", ""].join(":");
    // Entity-encoded scheme, as an attacker would store it in the template.
    const ENCODED_SCHEME = "jav&#x61;script&#58;";

    function visual(html) {
      const report = { removed: 0 };
      const div = document.createElement("div");
      div.appendChild(toVisualFragment(html, document, report));
      return { div, removed: report.removed };
    }

    function attributesOf(div) {
      const all = [];
      div.querySelectorAll("*").forEach((el) => {
        Array.from(el.attributes).forEach((attr) =>
          all.push({ el: el.localName, name: attr.name, value: attr.value })
        );
      });
      return all;
    }

    function expectClean(div) {
      const attrs = attributesOf(div);
      expect(attrs.filter((a) => /^on/i.test(a.name))).toEqual([]);
      expect(attrs.filter((a) => a.name === "srcdoc")).toEqual([]);
      expect(
        attrs.filter((a) =>
          /^(javascript|vbscript):/i.test(a.value.replace(/\s/g, ""))
        )
      ).toEqual([]);
      expect(
        div.querySelector(
          "script, iframe, frame, object, embed, base, link, meta, form, noscript"
        )
      ).toBeNull();
    }

    it("drops event handler attributes, including the slash-separated form", () => {
      const { div, removed } = visual(
        '<p onclick="alert(1)">Hi {{Name}}</p>' +
          '<img src="x" onerror="window.__od=1">' +
          '<img/src="x"/onerror="alert(1)">' +
          '<svg onload="alert(1)"><circle r="1"></circle></svg>' +
          '<div ONMOUSEOVER="alert(1)">x</div>'
      );
      expectClean(div);
      expect(removed).toBeGreaterThan(0);
      expect(div.querySelectorAll("img")).toHaveLength(2);
      expect(div.querySelector("img").getAttribute("src")).toBe("x");
      // merge-tag chips still work
      expect(div.querySelector(".od-tag").dataset.odTag).toBe("{{Name}}");
    });

    it("drops script, frame, object and other unsafe elements", () => {
      const { div, removed } = visual(
        "<p>Before</p>" +
          "<script>window.__od=1</script>" +
          '<iframe src="https://example.com"></iframe>' +
          '<iframe srcdoc="<script>alert(1)</script>"></iframe>' +
          '<object data="x.swf"></object><embed src="x.swf">' +
          '<base href="https://evil.example/">' +
          '<link rel="stylesheet" href="https://evil.example/a.css">' +
          '<meta http-equiv="refresh" content="0;url=https://evil.example">' +
          '<form action="https://evil.example"><input name="q"></form>' +
          "<noscript><p>No</p></noscript>" +
          "<svg><script>alert(1)</script></svg>" +
          "<p>After</p>"
      );
      expectClean(div);
      expect(removed).toBeGreaterThan(0);
      expect(
        Array.from(div.querySelectorAll("p")).map((p) => p.textContent)
      ).toEqual(["Before", "After"]);
    });

    it("drops script URLs, including encoded and obfuscated forms", () => {
      const { div } = visual(
        `<a href="${SCHEME}alert(1)">a</a>` +
          `<a href="${ENCODED_SCHEME}alert(1)">b</a>` +
          '<a href="java&#x09;script:alert(1)">c</a>' +
          '<a href=" &#14; JAVASCRIPT:alert(1)">d</a>' +
          '<a href="vbscript:msgbox(1)">e</a>' +
          '<a href="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;">f</a>' +
          `<button formaction="${SCHEME}alert(1)">g</button>` +
          `<svg><a xlink:href="${SCHEME}alert(1)"><text>h</text></a></svg>` +
          `<svg><a><animate attributeName="href" to="${SCHEME}alert(1)"></animate><text>i</text></a></svg>`
      );
      expectClean(div);
      div.querySelectorAll("a").forEach((a) => {
        expect(a.hasAttribute("href")).toBe(false);
        expect(a.hasAttribute("xlink:href")).toBe(false);
      });
      expect(div.querySelector("button").hasAttribute("formaction")).toBe(
        false
      );
      expect(div.querySelector("animate")).toBeNull();
    });

    it("drops unsafe markup inside template elements", () => {
      const { div } = visual(
        '<template><img src="x" onerror="alert(1)"><script>alert(1)</script></template>'
      );
      const content = div.querySelector("template").content;
      expect(content.querySelector("script")).toBeNull();
      expect(content.querySelector("img").hasAttribute("onerror")).toBe(false);
    });

    it("keeps safe markup, styles, links, images and attribute merge tags", () => {
      const html =
        "<style>.od-table td { padding: 4px; }</style>" +
        '<p style="color: #333">Hi {{Name}}</p>' +
        '<a href="https://example.com/terms" title="Data: terms">Terms</a>' +
        '<a href="mailto:sales@example.com">Mail</a>' +
        '<img src="data:image/png;base64,iVBORw0KGgo=" alt="Data: chart">' +
        '<img src="{{Logo_Url__c}}" alt="">' +
        '<table class="od-table"><tbody>{{#each Lines}}<tr><td>{{Name}}</td></tr>{{/each}}</tbody></table>';
      const { div, removed } = visual(html);
      expect(removed).toBe(0);
      expect(fromVisual(div)).toBe(html);
      expect(div.querySelector("style").textContent).toContain(".od-table");
    });

    it("classifies URLs", () => {
      expect(isUnsafeUrl(`${SCHEME}alert(1)`)).toBe(true);
      expect(isUnsafeUrl(" \tJaVaScRiPt:alert(1)")).toBe(true);
      expect(isUnsafeUrl("vbscript:x")).toBe(true);
      expect(isUnsafeUrl("data:text/html,x")).toBe(true);
      expect(isUnsafeUrl("data:image/svg+xml,<svg/>")).toBe(true);
      expect(isUnsafeUrl("data:image/svg+xml,<svg/>", true)).toBe(false);
      expect(isUnsafeUrl("data:image/png;base64,AAAA")).toBe(false);
      expect(isUnsafeUrl("https://example.com")).toBe(false);
      expect(isUnsafeUrl("/resource/logo")).toBe(false);
      expect(isUnsafeUrl("{{Url__c}}")).toBe(false);
    });

    it("sanitises a parsed tree directly", () => {
      const doc = new DOMParser().parseFromString(
        '<body><p onclick="x()">a</p><script>x()</script></body>',
        "text/html"
      );
      expect(sanitizeVisualMarkup(doc.body)).toBe(2);
      expect(doc.body.querySelector("script")).toBeNull();
    });

    it("strips handlers from the source text before it is parsed", () => {
      const strip = (html) => stripUnsafeSource(html);
      expect(strip('<img src="x" onerror="window.__od=1">')).toEqual({
        html: '<img src="x" >',
        removed: 1
      });
      // slash separators, unquoted values, upper case, no space after a quoted value
      expect(strip('<img/src="x"/onerror="a()">').html).toBe('<img/src="x"/>');
      expect(strip("<img src=x onerror=a()>").html).toBe("<img src=x >");
      expect(strip('<p title="x"ONCLICK="a()">t</p>').html).toBe(
        '<p title="x">t</p>'
      );
      // a quote inside an unquoted value does not start a quoted value
      expect(strip("<img src=x' onerror=a()>").html).toBe("<img src=x' >");
      // ">" inside a quoted value does not end the tag
      expect(strip('<p title="a>b" onclick="c()">t</p>').html).toBe(
        '<p title="a>b" >t</p>'
      );
      // tags inside <style> and comments are scanned too (they can break out of foreign content)
      expect(
        strip('<svg><style><img src="x" onerror="a()"></style></svg>').html
      ).not.toContain("onerror");
      expect(
        strip('<style><!--</style><img src="x" onerror="a()">-->').html
      ).not.toContain("onerror");
      // encoded script URLs
      expect(strip(`<a href="${ENCODED_SCHEME}alert(1)">a</a>`).html).toBe(
        "<a >a</a>"
      );
      expect(
        strip('<a href="java&Tab;script&colon;alert(1)">a</a>').removed
      ).toBe(1);
      // unsafe elements are counted (the parsed-tree pass removes them)
      expect(strip("<script>a()</script><iframe></iframe>").removed).toBe(2);
    });

    // Parses source text the way toVisualFragment does, without the parsed-tree pass.
    function handlersAfterParse(html) {
      const doc = new DOMParser().parseFromString(
        `<!doctype html><html><body>${protectTableTags(html)}</body></html>`,
        "text/html"
      );
      const found = [];
      const walk = (root) =>
        root.querySelectorAll("*").forEach((el) => {
          Array.from(el.attributes).forEach((attr) => {
            if (/^on/i.test(attr.name) || attr.name === "srcdoc") {
              found.push(`${el.localName} ${attr.name}`);
            }
          });
          if (el.localName === "template" && el.content) {
            walk(el.content);
          }
        });
      walk(doc);
      return found;
    }

    it("strips handlers from tags that follow comments, raw text and CDATA", () => {
      // In each case the handler is real but sits inside what looks like a quoted value.
      const img = '<img src=x onerror="a()">';
      [
        `<!--<a title="-->${img}">`,
        `<!--x--!><!--<a title="--!>${img}">`,
        `<style><a title="</style>${img}"></style>`,
        `<textarea><a title="</textarea>${img}"></textarea>`,
        `<title><a title="</title>${img}"></title>`,
        `<xmp><a title="</xmp>${img}"></xmp>`,
        `<script><a title="</script>${img}"></script>`,
        `<svg><![CDATA[<a title="]]>${img}">]]></svg>`,
        `<![CDATA[ <a title="]]>${img}">`,
        `</p title="<a title='">${img}'>`,
        `<? <a title="?>${img}">`,
        `<a title='<a onclick="x'>${img}">`
      ].forEach((html) => {
        const out = stripUnsafeSource(html);
        expect(out.removed).toBeGreaterThan(0);
        expect(handlersAfterParse(out.html)).toEqual([]);
        expect(handlersAfterParse(html).length).toBeGreaterThan(0);
        const { div } = visual(html);
        expectClean(div);
      });
    });

    it("leaves no handler in the parsed source, whatever the context", () => {
      // Seeded so failures repeat. Each case opens a context, hides a quote in it, closes the
      // context, adds a handler and ends the quote, with noise around.
      const contexts = [
        "",
        "<!--",
        "<!-",
        "<!",
        "<?",
        "</p ",
        "<style>",
        "<textarea>",
        "<title>",
        "<script>",
        "<noscript>",
        "<xmp>",
        "<svg>",
        "<svg><style>",
        "<math><mtext>",
        "<svg><foreignObject>",
        "<![CDATA[",
        "<svg><![CDATA[",
        "<template>",
        "<table><tr>",
        "<plaintext>"
      ];
      const hiders = ['<a title="', "<a title='", "<a title=", "<p ", "", '"'];
      const closers = [
        "",
        "-->",
        "--!>",
        ">",
        "?>",
        "</style>",
        "</textarea>",
        "</title>",
        "</script>",
        "</noscript>",
        "</xmp>",
        "</svg>",
        "]]>",
        "</template>",
        "{{x}}",
        "</p>"
      ];
      const payloads = [
        "<img src=x onerror=a()>",
        '<img src=x onerror="a()">',
        " onclick=b() ",
        "/onclick='b()'",
        '"onload="c()"',
        "<svg onload=c()>",
        "<iframe srcdoc=x>"
      ];
      const noise = ["", '"', "'", ">", " ", "/", "=", "\n", "<b>", "{{y}}"];
      let seed = 20261214;
      const pick = (list) => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return list[seed % list.length];
      };
      const failures = [];
      for (let c = 0; c < 2000; c++) {
        let html = pick(noise);
        const parts = c % 3 === 0 ? 2 : 1;
        for (let p = 0; p < parts; p++) {
          html +=
            pick(contexts) +
            pick(hiders) +
            pick(closers) +
            pick(payloads) +
            pick(noise) +
            pick(closers);
        }
        const found = handlersAfterParse(stripUnsafeSource(html).html);
        if (found.length) {
          failures.push({ html, found });
        }
      }
      expect(failures).toEqual([]);
    });

    it("strips source text with many unclosed tags quickly", () => {
      const html = '<a title="'.repeat(20000);
      const started = Date.now();
      stripUnsafeSource(html);
      expect(Date.now() - started).toBeLessThan(2000);
    });

    it("leaves clean source text unchanged", () => {
      const html =
        '<p class="x" data-on="1" title="Turn on=off">if a < b and c > d {{default Phone "a & b"}}</p>' +
        '<img src="{{Logo_Url__c}}" alt="Data: chart">' +
        "<table><tbody><!--od:{{#each Lines}}--><tr><td>{{Name}}</td></tr></tbody></table>" +
        "<style>p::after { content: '<b>'; }</style><";
      expect(stripUnsafeSource(html)).toEqual({ html, removed: 0 });
      expect(stripUnsafeSource(null)).toEqual({ html: "", removed: 0 });
    });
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

  it("does not run script from the template and warns that markup was dropped", async () => {
    delete window.__od;
    const el = mount(
      '<p>Hello {{Name}}</p><img src="x" onerror="window.__od=1"><script>window.__od=2</script>'
    );
    await flush();
    const surface = el.shadowRoot.querySelector(".od-surface");
    expect(surface.querySelector("img").hasAttribute("onerror")).toBe(false);
    expect(surface.querySelector("script")).toBeNull();
    surface.querySelector("img").dispatchEvent(new CustomEvent("error"));
    expect(window.__od).toBeUndefined();
    expect(surface.querySelector(".od-tag").textContent).toBe("{{Name}}");
    expect(el.shadowRoot.querySelector(".od-unsafe-warning")).not.toBeNull();

    // A clean template clears the warning.
    el.value = "<p>Clean</p>";
    await flush();
    expect(el.shadowRoot.querySelector(".od-unsafe-warning")).toBeNull();
  });

  it("shows no warning for a clean template", async () => {
    const el = mount('<p style="color: red">Hello {{Name}}</p>');
    await flush();
    expect(el.shadowRoot.querySelector(".od-unsafe-warning")).toBeNull();
  });

  it("sanitises HTML snippets inserted from the toolbar or field picker", async () => {
    const el = mount("<p>Hello</p>");
    await flush();
    const handler = jest.fn();
    el.addEventListener("edit", handler);
    el.insertSnippet({
      text: '<img src="x" onerror="window.__od=1">',
      isHtml: true
    });
    expect(handler.mock.calls[0][0].detail.value).toBe(
      '<p>Hello</p><img src="x">'
    );
    await flush();
    expect(el.shadowRoot.querySelector(".od-unsafe-warning")).not.toBeNull();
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

describe("c-od-studio-visual-editor field menu", () => {
  const FIELDS = [
    { apiName: "Amount", label: "Amount", type: "currency", path: "Amount" },
    {
      apiName: "CloseDate",
      label: "Close Date",
      type: "date",
      path: "CloseDate"
    },
    {
      apiName: "IsClosed",
      label: "Closed",
      type: "boolean",
      path: "IsClosed"
    },
    { apiName: "Name", label: "Name", type: "string", path: "Name" },
    {
      apiName: "OpportunityLineItems",
      label: "Opportunity Product (OpportunityLineItems)",
      type: "child",
      path: "OpportunityLineItems",
      isChild: true
    }
  ];

  beforeEach(() => {
    clearFieldCache();
    describeFields.mockReset();
    describeFields.mockResolvedValue(FIELDS);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  async function mount(props = {}) {
    const el = createElement("c-od-studio-visual-editor", {
      is: OdStudioVisualEditor
    });
    Object.assign(
      el,
      { value: "<p>Due </p>", rootObject: "Opportunity" },
      props
    );
    document.body.appendChild(el);
    await flush();
    const surface = el.shadowRoot.querySelector(".od-surface");
    const text = surface.querySelector("p").firstChild;
    window.getSelection().collapse(text, text.nodeValue.length);
    return { el, surface, text };
  }

  /** Types at the caret the way a browser does: change the text, then fire input. */
  async function type(surface, chars, inputType = "insertText") {
    const sel = window.getSelection();
    for (const ch of inputType === "insertText" ? [...chars] : [chars]) {
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      const offset = range.startOffset;
      node.nodeValue =
        node.nodeValue.slice(0, offset) + ch + node.nodeValue.slice(offset);
      sel.collapse(node, offset + ch.length);
      surface.dispatchEvent(
        new InputEvent("input", { inputType, data: ch, bubbles: true })
      );
      // eslint-disable-next-line no-await-in-loop
      await flush();
    }
  }

  function key(surface, name) {
    const event = new KeyboardEvent("keydown", {
      key: name,
      bubbles: true,
      cancelable: true
    });
    surface.dispatchEvent(event);
    return event;
  }

  const menuOf = (el) => el.shadowRoot.querySelector("c-od-studio-tag-menu");
  const labels = (el) =>
    [...menuOf(el).shadowRoot.querySelectorAll(".od-option-label")].map(
      (n) => n.textContent
    );

  it("opens the field menu at the caret when {{ is typed", async () => {
    const { el, surface } = await mount();
    await type(surface, "{{");
    const menu = menuOf(el);
    expect(menu).not.toBeNull();
    expect(describeFields).toHaveBeenCalledWith({
      objectApiName: "Opportunity"
    });
    // Fields only: child relationships are not offered as a field tag.
    expect(labels(el)).toEqual(["Amount", "Close Date", "Closed", "Name"]);
    // The surface keeps focus and points at the listbox and active option.
    const listbox = menu.shadowRoot.querySelector('[role="listbox"]');
    const options = menu.shadowRoot.querySelectorAll('[role="option"]');
    expect(surface.getAttribute("aria-controls")).toBe(listbox.id);
    expect(surface.getAttribute("aria-activedescendant")).toBe(options[0].id);
  });

  it("filters as the author types and inserts the chosen tag as a chip", async () => {
    const { el, surface } = await mount();
    const handler = jest.fn();
    el.addEventListener("edit", handler);
    await type(surface, "{{clo");
    expect(labels(el)).toEqual(["Close Date", "Closed"]);

    const event = key(surface, "Enter");
    expect(event.defaultPrevented).toBe(true);
    await flush();
    expect(menuOf(el)).toBeNull();
    const value =
      handler.mock.calls[handler.mock.calls.length - 1][0].detail.value;
    expect(value).toBe("<p>Due {{date CloseDate}}</p>");
    const chip = surface.querySelector(".od-tag");
    expect(chip.dataset.odTag).toBe("{{date CloseDate}}");
    expect(surface.hasAttribute("aria-controls")).toBe(false);
    expect(surface.hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("moves the highlight with the arrow keys and inserts with Tab", async () => {
    const { el, surface } = await mount();
    const handler = jest.fn();
    el.addEventListener("edit", handler);
    await type(surface, "{{clo");
    key(surface, "ArrowDown");
    await flush();
    const active = menuOf(el).shadowRoot.querySelector(
      '[aria-selected="true"]'
    );
    expect(active.textContent).toContain("Closed");
    expect(surface.getAttribute("aria-activedescendant")).toBe(active.id);
    key(surface, "ArrowUp");
    key(surface, "ArrowUp");
    expect(key(surface, "Tab").defaultPrevented).toBe(true);
    const value =
      handler.mock.calls[handler.mock.calls.length - 1][0].detail.value;
    expect(value).toBe('<p>Due {{yesno IsClosed "Yes" "No"}}</p>');
  });

  it("inserts the clicked option", async () => {
    const { el, surface } = await mount();
    await type(surface, "{{am");
    menuOf(el)
      .shadowRoot.querySelector('[role="option"]')
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(surface.querySelector(".od-tag").dataset.odTag).toBe(
      "{{currency Amount}}"
    );
  });

  it("closes on Escape and leaves the typed text", async () => {
    const { el, surface } = await mount();
    const handler = jest.fn();
    el.addEventListener("edit", handler);
    await type(surface, "{{clo");
    expect(key(surface, "Escape").defaultPrevented).toBe(true);
    await flush();
    expect(menuOf(el)).toBeNull();
    expect(surface.querySelector(".od-tag")).toBeNull();
    expect(surface.querySelector("p").textContent).toBe("Due {{clo");
    // Enter now behaves as usual.
    expect(key(surface, "Enter").defaultPrevented).toBe(false);
  });

  it("closes when the typed text no longer reads as a tag", async () => {
    const { el, surface } = await mount();
    await type(surface, "{{Name}");
    expect(menuOf(el)).toBeNull();
  });

  it("does not open for a single brace or pasted braces", async () => {
    const { el, surface } = await mount();
    await type(surface, "{a");
    expect(menuOf(el)).toBeNull();
    await type(surface, "{{Name}} and {{", "insertFromPaste");
    expect(menuOf(el)).toBeNull();
    expect(describeFields).not.toHaveBeenCalled();
  });

  it("does not open without a root object or when read-only", async () => {
    const plain = await mount({ rootObject: undefined });
    await type(plain.surface, "{{");
    expect(menuOf(plain.el)).toBeNull();
    document.body.removeChild(plain.el);

    const locked = await mount({ readOnly: true });
    await type(locked.surface, "{{");
    expect(menuOf(locked.el)).toBeNull();
    expect(describeFields).not.toHaveBeenCalled();
  });

  it("says when the fields could not be loaded", async () => {
    describeFields.mockRejectedValue(new Error("no access"));
    const { el, surface } = await mount();
    await type(surface, "{{");
    await flush();
    expect(
      menuOf(el).shadowRoot.querySelector(".od-tag-menu-note").textContent
    ).toBe("Fields could not be loaded.");
    // Enter with nothing to choose closes the menu and types as usual.
    expect(key(surface, "Enter").defaultPrevented).toBe(false);
    await flush();
    expect(menuOf(el)).toBeNull();
  });
});
