import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  chromeBox,
  CJK_TEXT,
  docxToHtml,
  extractChrome,
  needsCjkFonts
} from "../src/html.mjs";
import { isPublicAddress, loadImages } from "../src/images.mjs";

test("matches odDocify browser chrome extraction, including HTML5 normalization", () => {
  const html =
    "<!doctype html><html lang=en><head><style>.quote {color: navy}</style>" +
    "<style data-od-native>@page {size: letter}</style></head><body>" +
    '<DIV data-title="A &amp; B" class="od-header wide"><table><tr><td>Résumé&nbsp;' +
    "<span class=od-page>0</span></table></DIV>" +
    "<template><style>ignore</style><div class=od-footer>ignore</div></template>" +
    "<p>Quote &lt;1&gt;<style>p { font-weight: 700 }</style>" +
    "<div class=od-footer>Page <b class=od-page>0</b> of <span class=od-pages>0</span></div>" +
    "<div class=od-footer>second footer stays in body</div></body></html>";
  // Captured from odDocify's DOMParser-based implementation with the same inputs.
  const parts = extractChrome(html);
  assert.equal(
    parts.header,
    '<div data-title="A &amp; B" class="od-header wide"><table><tbody><tr><td>Résumé&nbsp;{{page}}</td></tr></tbody></table></div>'
  );
  assert.equal(
    parts.footer,
    '<div class="od-footer">Page {{page}} of {{pages}}</div>'
  );
  assert.equal(parts.css, ".quote {color: navy}\np { font-weight: 700 }");
  assert.equal(
    parts.html,
    '<!DOCTYPE html><html lang="en"><head></head><body>' +
      '<template><style>ignore</style><div class="od-footer">ignore</div></template>' +
      '<p>Quote &lt;1&gt;</p><div class="od-footer">second footer stays in body</div></body></html>'
  );
  assert.equal(
    chromeBox(parts.footer, {
      pageSize: "LEGAL",
      orientation: "Landscape",
      marginMm: 25.4
    }),
    '<div style="box-sizing:border-box;width:1344px;padding:0 96px"><div class="od-footer">Page {{page}} of {{pages}}</div></div>'
  );
  assert.equal(
    chromeBox("x", { pageSize: "A3", marginMm: -1 }),
    '<div style="box-sizing:border-box;width:794px;padding:0 0px">x</div>'
  );
});

test("blocks downloads from non-public IPs and accepts percent-escaped data URIs", async () => {
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "169.254.169.254",
    "100.64.0.1",
    "::1",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "2001:db8::1",
    "2002:a00:1::1"
  ]) {
    assert.equal(isPublicAddress(ip), false);
  }
  for (const ip of ["1.1.1.1", "2606:4700:4700::1111"])
    assert.equal(isPublicAddress(ip), true);
  const data = "data:application/octet-stream,%89PNG";
  const { images, warnings } = await loadImages(
    ["https://127.0.0.1/image", "https://[::1]/image", data],
    true
  );
  assert.deepEqual(images, [[data, Uint8Array.of(0x89, 80, 78, 71)]]);
  assert.deepEqual(warnings, [
    "2 image(s) skipped (remote image could not be loaded)"
  ]);
});

test("detects CJK text with the same pattern as odDocify", () => {
  const browser = readFileSync(
    new URL(
      "../../force-app/main/default/lwc/odDocify/odDocify.js",
      import.meta.url
    ),
    "utf8"
  );
  const source = /const CJK_TEXT =\s*\/(.+)\/;/.exec(browser)?.[1];
  assert.equal(CJK_TEXT.source, source);
  for (const text of [
    "日本語",
    "中文",
    "한국어",
    "カタカナ",
    "\u3002",
    "\uff21"
  ]) {
    assert.ok(needsCjkFonts(`<p>${text}</p>`), text);
  }
  for (const text of ["Résumé", "Ελληνικά", "Кириллица", "العربية", "", null]) {
    assert.equal(needsCjkFonts(text), false, String(text));
  }
});

test("turns a literal Word import into HTML with page chrome and inline pictures", () => {
  const converted = docxToHtml({
    body:
      '{{#section name="header" firstPage="skip"}}<p>Head</p>{{/section}}' +
      '{{#section name="footer"}}<p>Page {{pageNumber}} of {{pageCount}}</p>{{/section}}' +
      "<p>Dear &#123;&#123;Name&#125;&#125;</p><img src=\"{{idoc_image 'img-0123abcd'}}\">" +
      "<img src=\"{{idoc_image 'img-ffffffff'}}\">",
    pageSetup: {
      pageSize: "Letter",
      orientation: "Landscape",
      marginTopCm: 2.54,
      marginRightCm: 1.9,
      marginBottomCm: 2.54,
      marginLeftCm: 1.9
    },
    images: [{ sha8: "0123abcd", mime: "image/png", base64: "AAAA" }]
  });
  assert.deepEqual(converted, {
    html:
      '<!doctype html><html><body><div class="od-header"><p>Head</p></div>' +
      '<div class="od-footer"><p>Page <span class="od-page"></span> of <span class="od-pages"></span></p></div>' +
      '<p>Dear &#123;&#123;Name&#125;&#125;</p><img src="data:image/png;base64,AAAA"><img src="">' +
      "</body></html>",
    pageSize: "Letter",
    orientation: "Landscape",
    marginMm: 19
  });
  assert.deepEqual(docxToHtml({ body: "<p>x</p>" }), {
    html: "<!doctype html><html><body><p>x</p></body></html>",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20
  });
});
