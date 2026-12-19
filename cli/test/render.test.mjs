// od preview --pdf: local rendering through the hosted renderer module and engine files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { main, API } from "../src/cli.mjs";
import { starterTemplate, writeTemplateFolder } from "../src/format.mjs";
import {
  REPO_ROOT,
  SETUP_HINT,
  loadRenderer,
  pageOptions,
  renderPdf
} from "../src/render.mjs";

const TOKEN = "00DTOKEN000000!AQ.secret-token-value_789";
const INSTANCE = "https://example.my.salesforce.com";
const RECORD = "006000000000001";

// Built by `cd hosted && npm ci && npm run build`; the real render test needs it.
const ENGINE_BUILT =
  existsSync(path.join(REPO_ROOT, "hosted", "engine", "docify_wasm_bg.wasm")) &&
  existsSync(path.join(REPO_ROOT, "hosted", "node_modules", "parse5"));
const NO_ENGINE = ENGINE_BUILT ? false : SETUP_HINT;

// Three pages: each section breaks to the next page.
const THREE_PAGES = `<!DOCTYPE html><html><head><style>
  .page { page-break-after: always; }
  .page:last-child { page-break-after: auto; }
</style></head><body>
  <div class="page"><h1>One</h1></div>
  <div class="page"><h1>Two</h1></div>
  <div class="page"><h1>Three</h1></div>
</body></html>`;

function sink() {
  let text = "";
  return {
    write(chunk) {
      text += chunk;
      return true;
    },
    get text() {
      return text;
    }
  };
}

async function stubSf(args) {
  const result =
    args[1] === "display"
      ? { id: "00DTEST", username: "a@example.com", instanceUrl: INSTANCE }
      : { accessToken: TOKEN };
  return JSON.stringify({ status: 0, result });
}

function sequence(...responses) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push([
      url.slice((INSTANCE + API).length),
      init.method,
      init.body && JSON.parse(init.body)
    ]);
    return Response.json(responses.shift());
  };
  fetch.calls = calls;
  return fetch;
}

async function od(argv, deps = {}) {
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, { stdout, stderr, runSf: stubSf, ...deps });
  assert.ok(!stdout.text.includes(TOKEN) && !stderr.text.includes(TOKEN));
  return { code, stdout: stdout.text, stderr: stderr.text };
}

async function tempDir(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "od-pdf-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
}

async function quoteFolder(cwd, settings = {}) {
  const tpl = starterTemplate("Opportunity");
  await writeTemplateFolder(path.join(cwd, "quote"), {
    settings: { ...tpl.settings, ...settings },
    html: "{{Name}}",
    css: ""
  });
}

test("pageOptions takes template.json settings with the template defaults", () => {
  assert.deepEqual(pageOptions({}), {
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20
  });
  assert.deepEqual(
    pageOptions({ pageSize: "Letter", orientation: "Landscape", marginMm: 0 }),
    { pageSize: "Letter", orientation: "Landscape", marginMm: 0 }
  );
});

test(
  "the engine renders a fixture HTML to a PDF with the expected page count",
  { skip: NO_ENGINE },
  async () => {
    const render = await loadRenderer();
    const result = await renderPdf(THREE_PAGES, { pageSize: "A4" }, { render });
    assert.equal(result.pageCount, 3);
    assert.equal(Buffer.from(result.bytes.slice(0, 5)).toString(), "%PDF-");
    assert.ok(result.ms >= 0);
    // Landscape Letter changes the page, not the content.
    const wide = await renderPdf(
      THREE_PAGES,
      { pageSize: "Letter", orientation: "Landscape", marginMm: 10 },
      { render }
    );
    assert.equal(wide.pageCount, 3);
  }
);

test("loadRenderer explains how to build the engine files when they are missing", async (t) => {
  const root = await tempDir(t);
  await assert.rejects(loadRenderer({ root }), { message: SETUP_HINT });
});

test("preview --pdf renders a folder's merged HTML with its template.json settings", async (t) => {
  const cwd = await tempDir(t);
  await quoteFolder(cwd, { pageSize: "Letter", marginMm: 12.5 });
  const fetch = sequence({ out: "<p>Acme</p>", w: ["Blank field"] });
  const requests = [];
  const render = async (request) => {
    requests.push(request);
    return {
      bytes: new TextEncoder().encode("%PDF-1.7 stub"),
      pageCount: 2,
      ms: 42,
      warnings: ["Image skipped"]
    };
  };
  const argv = ["preview", "quote", "-r", RECORD, "-o", "test"];
  const result = await od([...argv, "--pdf", "out.pdf"], {
    cwd,
    fetch,
    render
  });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(
    result.stdout,
    "Saved: out.pdf (2 pages, rendered locally in 42 ms)\n"
  );
  assert.equal(result.stderr, "Warning: Blank field\nWarning: Image skipped\n");
  assert.equal(fetch.calls[0][2].as, "html");
  assert.deepEqual(requests, [
    {
      html: "<p>Acme</p>",
      format: "pdf",
      pageSize: "Letter",
      orientation: "Portrait",
      marginMm: 12.5
    }
  ]);
  assert.equal(
    await readFile(path.join(cwd, "out.pdf"), "utf8"),
    "%PDF-1.7 stub"
  );
  // Never overwrites a file.
  const again = await od([...argv, "--pdf", "out.pdf"], {
    cwd,
    fetch: sequence({ out: "<p>Acme</p>" }),
    render
  });
  assert.equal(again.code, 1);
  assert.match(again.stderr, /out\.pdf already exists/);
});

test("preview --pdf by name uses the published template's page settings", async (t) => {
  const cwd = await tempDir(t);
  const fetch = sequence(
    { id: "template", pageSize: "A4", orientation: "Landscape", marginMm: 5 },
    { out: "<p>Acme</p>" }
  );
  let request;
  const render = async (r) => {
    request = r;
    return { bytes: new Uint8Array([37]), pageCount: 1, ms: 1, warnings: [] };
  };
  const result = await od(
    [
      "preview",
      "My Quote",
      "-r",
      RECORD,
      "-o",
      "test",
      "--pdf",
      "q.pdf",
      "--json"
    ],
    { cwd, fetch, render }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    file: "q.pdf",
    pages: 1,
    renderMs: 1,
    w: []
  });
  assert.deepEqual(fetch.calls[1], [
    "/preview",
    "POST",
    { templateId: "template", recordId: RECORD, as: "html" }
  ]);
  assert.equal(request.orientation, "Landscape");
  assert.equal(request.marginMm, 5);
});

test("preview refuses --pdf with --html and an empty --pdf", async () => {
  const base = ["preview", "quote", "-r", RECORD, "-o", "test"];
  assert.equal((await od([...base, "--pdf", "a.pdf", "--html"])).code, 2);
  assert.equal((await od([...base, "--pdf", " "])).code, 2);
});

test("a render error is reported without writing a file", async (t) => {
  const cwd = await tempDir(t);
  await quoteFolder(cwd);
  const result = await od(
    ["preview", "quote", "-r", RECORD, "-o", "test", "--pdf", "x.pdf"],
    {
      cwd,
      fetch: sequence({ out: "<p>x</p>" }),
      render: async () => ({ status: 501, error: "No PDF support" })
    }
  );
  assert.equal(result.code, 1);
  assert.equal(
    result.stderr,
    "Error: The PDF was not rendered: No PDF support\n"
  );
  assert.equal(existsSync(path.join(cwd, "x.pdf")), false);
});
