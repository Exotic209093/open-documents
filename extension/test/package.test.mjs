import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pushHistory, historyEntry, HISTORY_LIMIT } from "../js/lib/storage.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "test" || name === "tools" || name === "node_modules")
      continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

test("manifest basics", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.type, "module");
  assert.ok(existsSync(join(root, manifest.background.service_worker)));
  assert.ok(existsSync(join(root, manifest.side_panel.default_path)));
  assert.ok(existsSync(join(root, manifest.options_ui.page)));
  for (const f of Object.values(manifest.icons))
    assert.ok(existsSync(join(root, f)), f);
});

test("required host permissions are Salesforce domains only", () => {
  assert.deepEqual(manifest.host_permissions.sort(), [
    "https://*.lightning.force.com/*",
    "https://*.my.salesforce.com/*",
    "https://*.salesforce.com/*"
  ]);
});

test("broad host access is optional only", () => {
  assert.ok(manifest.optional_host_permissions.includes("<all_urls>"));
  assert.ok(!manifest.permissions.includes("<all_urls>"));
  assert.ok(!manifest.permissions.includes("tabs"));
  assert.ok(!manifest.permissions.includes("history"));
});

test("content security policy allows only packaged scripts", () => {
  const csp = manifest.content_security_policy.extension_pages;
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-eval|unsafe-inline|https?:/);
});

test("pages have no inline scripts or event-handler attributes", () => {
  for (const file of walk(root).filter((f) => f.endsWith(".html"))) {
    const html = readFileSync(file, "utf8");
    for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
      assert.match(m[1], /\bsrc="/, `${file}: inline <script>`);
    }
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${file}: inline handler`);
    assert.doesNotMatch(html, /javascript:/i, `${file}: javascript: URL`);
  }
});

test("source files never use eval, Function(), innerHTML or remote code", () => {
  for (const file of walk(root).filter((f) => f.endsWith(".js"))) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /\beval\s*\(/, `${file}: eval`);
    assert.doesNotMatch(src, /new Function\s*\(/, `${file}: new Function`);
    assert.doesNotMatch(
      src,
      /\.innerHTML\s*=|insertAdjacentHTML|document\.write/,
      `${file}: HTML injection`
    );
    assert.doesNotMatch(
      src,
      /import\(\s*["']https?:/,
      `${file}: remote import`
    );
  }
});

test("no source file mentions storage.sync (keys stay local)", () => {
  for (const file of walk(root).filter((f) => f.endsWith(".js"))) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /storage\.sync/, file);
  }
});

test("every local script and stylesheet referenced by a page exists", () => {
  for (const file of walk(root).filter((f) => f.endsWith(".html"))) {
    const html = readFileSync(file, "utf8");
    for (const m of html.matchAll(/(?:src|href)="([^"#?]+\.(?:js|css))"/g)) {
      assert.ok(
        existsSync(join(dirname(file), m[1])),
        `${file} references missing ${m[1]}`
      );
    }
  }
});

test("history keeps the newest 20 and one entry per file", () => {
  let list = [];
  for (let i = 0; i < 25; i++) list = pushHistory(list, { id: `id${i}` });
  assert.equal(list.length, HISTORY_LIMIT);
  assert.equal(list[0].id, "id24");
  assert.equal(list[19].id, "id5");
  list = pushHistory(list, { id: "id10", title: "again" });
  assert.equal(list.length, 20);
  assert.equal(list[0].title, "again");
  assert.equal(list.filter((e) => e.id === "id10").length, 1);
  assert.deepEqual(pushHistory(undefined, { id: "a" }), [{ id: "a" }]);
});

test("historyEntry stores metadata only", () => {
  const e = historyEntry({
    id: "068000000000001AAA",
    title: "Logo",
    fileName: "logo.png",
    host: "a.my.salesforce.com",
    recordId: "001000000000001AAA",
    recordName: "Acme",
    width: 512,
    height: 512,
    bytes: 1234,
    imageData: "data:image/png;base64,AAAA",
    sid: "secret"
  });
  assert.deepEqual(Object.keys(e).sort(), [
    "bytes",
    "fileName",
    "height",
    "host",
    "id",
    "recordId",
    "recordName",
    "savedAt",
    "title",
    "width"
  ]);
  assert.equal(JSON.stringify(e).includes("secret"), false);
  assert.equal(JSON.stringify(e).includes("base64"), false);
});
