import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { WasmLaidOut } from "../engine/docifyGlue.mjs";
import { readBuildInfo } from "../src/build-info.mjs";
import { DEFAULT_BUDGET, readConfig } from "../src/config.mjs";
import { budgetError } from "../src/renderer.mjs";
import { createService } from "../src/server.mjs";
import { bar, pie } from "./chart-fixtures.mjs";
import { wordFile } from "./word-file.mjs";

const key = "test-token-a";
const version = "test-version";
const engine = "docify test-engine";
const image = "test-version-test-engine";
const revision = "0123abc";
const auth = { Authorization: `Bearer ${key}` };
const sample = {
  html: "<!doctype html><style>h1 { color: #285; }</style><h1>Sample</h1>",
  pageSize: "Letter",
  orientation: "Landscape",
  marginMm: 12,
  fileName: "Example.pdf"
};

async function launch(t, env = {}, workerUrl) {
  const lines = [];
  const config = readConfig({
    OD_API_KEYS: `${key}, test-token-b`,
    OD_WORKERS: "1",
    ...env
  });
  const service = createService(config, {
    version,
    engine,
    image,
    revision,
    log: (line) => lines.push(line),
    workerUrl
  });
  t.after(() => service.close());
  service.server.listen(0, "127.0.0.1");
  await once(service.server, "listening");
  const url = `http://127.0.0.1:${service.server.address().port}`;
  const health = () => fetch(url + "/v1/health", { headers: auth });
  const ready = async () => {
    for (let i = 0; i < 100; i++) {
      const response = await health();
      await response.arrayBuffer();
      if (response.ok) return;
      await delay(20);
    }
    assert.fail("Render worker did not become ready");
  };
  const render = (body = sample, headers = auth) =>
    fetch(url + "/v1/render", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body)
    });
  const convert = (body, headers = auth) =>
    fetch(url + "/v1/convert", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body)
    });
  await ready();
  return { url, render, convert, health, ready, lines };
}

async function assertError(response, status) {
  assert.equal(response.status, status);
  assert.match(response.headers.get("content-type"), /^application\/json/);
  assert.equal(typeof (await response.json()).error, "string");
}

async function assertPdf(response, pages = 1) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("x-page-count"), String(pages));
  assert.match(response.headers.get("x-render-ms"), /^\d+$/);
  const pdf = Buffer.from(await response.arrayBuffer());
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  return pdf;
}

test("requires a valid bearer key for render and health", async (t) => {
  const { render, url, lines } = await launch(t);
  await assertError(await render(sample, {}), 401);
  await assertError(
    await render(sample, { Authorization: "Bearer wrong" }),
    401
  );
  await assertError(await fetch(url + "/v1/health"), 401);

  await assertPdf(await render(sample, { Authorization: `bearer ${key}` }));
  assert.ok(
    lines.every((line) => !line.includes(key) && !line.includes(sample.html))
  );
  assert.deepEqual(Object.keys(JSON.parse(lines.at(-1))), [
    "method",
    "path",
    "status",
    "ms",
    "bytes",
    "keyId"
  ]);
  assert.equal(JSON.parse(lines.at(-1)).keyId, "key-1");
});

test("returns the service, engine and image versions from authenticated health", async (t) => {
  const { health } = await launch(t);
  const response = await health();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    version,
    engine,
    image,
    revision,
    features: ["charts"]
  });
});

test("draws charts in a render worker", async (t) => {
  const { render } = await launch(t);
  const response = await render({
    ...sample,
    html: `<!doctype html><body>${bar}${pie}</body>`
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-warnings"), null);
  const pdf = Buffer.from(await response.arrayBuffer()).toString("latin1");
  assert.ok(pdf.match(/\/Subtype\s*\/Image/g)?.length >= 2);
});

test("reports the image tag built from the package version and Docify commit", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const { version: packageVersion } = JSON.parse(read("../package.json"));
  const commit = read("../../vendor/docify/VERSION").trim();
  const info = readBuildInfo();
  assert.equal(info.version, packageVersion);
  assert.equal(info.engine, `docify ${commit}`);
  assert.equal(info.image, `${packageVersion}-${commit}`);
  assert.ok(info.revision === null || /^[0-9a-f]{7,40}$/.test(info.revision));
});

test("limits render requests per key and sets Retry-After", async (t) => {
  const { render, health } = await launch(t, { OD_RATE_PER_MINUTE: "1" });
  await assertPdf(await render());
  const limited = await render();
  await assertError(limited, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
  assert.ok((await health()).ok);
  await assertPdf(
    await render(sample, { Authorization: "Bearer test-token-b" })
  );
});

test("rejects oversized fixed-length and streamed bodies", async (t) => {
  const { url, render } = await launch(t, { OD_MAX_BODY_BYTES: "256" });
  await assertError(await render({ html: "x".repeat(256) }), 413);
  const streamed = await new Promise((resolve, reject) => {
    const req = request(
      url + "/v1/render",
      { method: "POST", headers: auth },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.once("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            body: JSON.parse(Buffer.concat(chunks))
          })
        );
      }
    );
    req.once("error", reject);
    req.write('{"html":"');
    req.write("x".repeat(256));
    req.end('"}');
  });
  assert.equal(streamed.status, 413);
  assert.match(streamed.body.error, /too large/);
  await assertPdf(await render());
});

test("renders the Apex request shape and returns PDF and page headers", async (t) => {
  const { render } = await launch(t);
  const pdf = await assertPdf(await render());
  assert.match(pdf.toString("latin1"), /\/MediaBox\s*\[0 0 792 612\]/);
});

test("draws a watermark on every page and says so in a header", async (t) => {
  const { render } = await launch(t);
  const twoPages = {
    ...sample,
    html: '<p>One</p><p style="break-before: page">Two</p>'
  };
  const plain = await render(twoPages);
  assert.equal(plain.headers.get("x-watermark"), null);
  const plainPdf = await assertPdf(plain, 2);

  twoPages.watermark = " DRAFT ";
  const marked = await render(twoPages);
  assert.equal(marked.headers.get("x-watermark"), "applied");
  const markedPdf = await assertPdf(marked, 2);
  assert.ok(markedPdf.length > plainPdf.length);

  const docx = await render({ ...twoPages, format: "docx" });
  if (typeof WasmLaidOut.prototype.toDocx === "function") {
    assert.equal(docx.headers.get("x-watermark"), "applied");
    await docx.arrayBuffer();
  } else {
    await assertError(docx, 501);
  }

  const blank = await render({ ...sample, watermark: "  " });
  assert.equal(blank.headers.get("x-watermark"), null);
  await assertPdf(blank);

  await assertError(await render({ ...sample, watermark: 7 }), 400);
  await assertError(
    await render({ ...sample, watermark: "x".repeat(51) }),
    400
  );
});

/** A grey PNG of `width` × `height` pixels: tiny when compressed, large when decoded. */
function bigPng(width, height) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // greyscale
  const rows = Buffer.alloc((width + 1) * height, 0x80);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0; // filter: none
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

test("reads the render budget from the environment, with defaults", () => {
  const base = { OD_API_KEYS: key };
  assert.deepEqual(readConfig(base).budget, DEFAULT_BUDGET);
  assert.deepEqual(
    readConfig({
      ...base,
      OD_MAX_PAGES: "10",
      OD_MAX_DOM_NODES: "500",
      OD_MAX_IMAGE_PIXELS: "1000"
    }).budget,
    { maxPages: 10, maxDomNodes: 500, maxImagePixels: 1000 }
  );
  assert.throws(
    () => readConfig({ ...base, OD_MAX_PAGES: "0" }),
    /OD_MAX_PAGES/
  );
  assert.equal(
    budgetError(
      new Error(
        "docify render failed: render budget exceeded: pages is 2001, over the limit of 2000"
      )
    ),
    "The document is too large to render: 2,001 pages, over the limit of 2,000. Raise OD_MAX_PAGES on the service to allow more."
  );
  assert.equal(budgetError(new Error("something else")), null);
});

test("refuses a document over the image pixel budget with 422 and keeps serving", async (t) => {
  const { render } = await launch(t, { OD_MAX_IMAGE_PIXELS: "1000000" });
  const png = bigPng(2000, 2000);
  assert.ok(png.length < 50_000, `${png.length} bytes compressed`);
  const html = `<p>Big</p><img src="data:image/png;base64,${png.toString("base64")}" style="width: 100px">`;
  const response = await render({ ...sample, html });
  assert.equal(response.status, 422);
  const { error } = await response.json();
  assert.match(error, /4,000,000 image pixels, over the limit of 1,000,000/);
  assert.match(error, /OD_MAX_IMAGE_PIXELS/);
  // The same worker renders the next document.
  await assertPdf(await render());
});

test("refuses a document over the page budget", async (t) => {
  const { render } = await launch(t, { OD_MAX_PAGES: "1" });
  const response = await render({
    ...sample,
    html: '<p>One</p><p style="break-before: page">Two</p>'
  });
  assert.equal(response.status, 422);
  assert.match(
    (await response.json()).error,
    /over the limit of 1\. Raise OD_MAX_PAGES/
  );
  await assertPdf(await render());
});

test("returns the DOCX MIME type or an explicit 501 for the bundled engine", async (t) => {
  const { render } = await launch(t);
  const response = await render({ ...sample, format: "docx" });
  if (typeof WasmLaidOut.prototype.toDocx !== "function") {
    await assertError(response, 501);
  } else {
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get("content-type"),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert.equal(response.headers.get("x-page-count"), "1");
    assert.equal(
      Buffer.from(await response.arrayBuffer())
        .subarray(0, 2)
        .toString(),
      "PK"
    );
  }
});

test("embeds the Noto CJK fallback fonts for Chinese, Japanese and Korean text only", async (t) => {
  const { render } = await launch(t);
  const fonts = (pdf) =>
    pdf.toString("latin1").match(/\/FontName\s*\/[^\s/<>[\]()]+/g) ?? [];
  const cjk = fonts(
    await assertPdf(await render({ html: "<p>日本語 中文 한국어</p>" }))
  );
  assert.ok(
    cjk.some((name) => /\+NotoSans(SC|CJK)/.test(name)),
    cjk.join()
  );
  assert.ok(
    cjk.some((name) => /\+NotoSansKR/.test(name)),
    cjk.join()
  );
  const latin = fonts(await assertPdf(await render({ html: "<p>Latin</p>" })));
  assert.ok(latin.length > 0);
  assert.ok(
    latin.every((name) => !name.includes("NotoSans")),
    latin.join()
  );
});

test("renders QR, Code 128 and inline image assets", async (t) => {
  const { render } = await launch(t);
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==";
  for (const html of [
    '<img src="od-qr:1" data-od-qr="Open Documents">',
    '<img src="od-bc:1" data-od-barcode="OD12345">',
    `<img src="data:image/png;base64,${png}">`
  ]) {
    const pdf = await assertPdf(await render({ html }));
    assert.match(
      pdf.toString("latin1"),
      /\/Subtype\s*\/Image/,
      html.slice(0, 30)
    );
  }
});

test("reports skipped relative and disabled remote images without leaking URLs", async (t) => {
  const { render, lines } = await launch(t);
  const response = await render({
    html: '<img src="/sfc/servlet.shepherd/test"><img src="https://example.org/p.png?secret=example">'
  });
  await assertPdf(response);
  assert.match(response.headers.get("x-warnings"), /Salesforce session/);
  assert.match(
    response.headers.get("x-warnings"),
    /remote images are disabled/
  );
  assert.doesNotMatch(
    response.headers.get("x-warnings"),
    /shepherd|secret|example/
  );
  assert.ok(
    lines.every(
      (line) => !line.includes("shepherd") && !line.includes("secret")
    )
  );
});

test("replaces a crashed worker and a timed-out worker", async (t) => {
  const workerUrl = new URL(
    "data:text/javascript," +
      encodeURIComponent(`
    import { parentPort } from "node:worker_threads";
    parentPort.on("message", ({ html }) => {
      if (html === "crash") process.exit(1);
      if (html === "hang") { for (;;) {} }
      parentPort.postMessage({
        bytes: new TextEncoder().encode("%PDF fixture"), pageCount: 1, ms: 0, warnings: []
      });
    });
    parentPort.postMessage("ready");
  `)
  );
  const { render, ready } = await launch(
    t,
    { OD_RENDER_TIMEOUT_MS: "250" },
    workerUrl
  );
  await assertError(await render({ html: "crash" }), 503);
  await ready();
  await assertError(await render({ html: "hang" }), 504);
  await ready();
  await assertPdf(await render());
});

test("converts a Word file to PDF with its page setup, footer and picture", async (t) => {
  const { convert, lines } = await launch(t);
  const docxBase64 = Buffer.from(wordFile("Secret {{Name}} text")).toString(
    "base64"
  );
  const response = await convert({ docxBase64, fileName: "Letter.docx" });
  const pdf = (await assertPdf(response)).toString("latin1");
  assert.match(pdf, /\/MediaBox\s*\[0 0 792 612\]/);
  assert.match(pdf, /\/Subtype\s*\/Image/);
  assert.equal(response.headers.get("x-warnings"), null);
  assert.ok(lines.every((line) => !line.includes("Secret")));
  assert.equal(JSON.parse(lines.at(-1)).path, "/v1/convert");
});

test("rejects a convert body that is not a Word package", async (t) => {
  const { convert, lines } = await launch(t);
  for (const body of [
    {},
    { docxBase64: 42 },
    { docxBase64: "not base64!" },
    { docxBase64: Buffer.from("plain text").toString("base64") },
    { docxBase64: Buffer.from(wordFile("x")).toString("base64"), fileName: 7 }
  ]) {
    await assertError(await convert(body), 400);
  }
  const zipWithoutDocument = Buffer.from(
    wordFile("Hidden content", { document: false })
  ).toString("base64");
  const response = await convert({ docxBase64: zipWithoutDocument });
  assert.equal(response.status, 400);
  assert.doesNotMatch(JSON.stringify(await response.json()), /Hidden/);
  assert.ok(lines.every((line) => !line.includes("Hidden")));
});

test("applies the body limit and rate limit to convert", async (t) => {
  const docxBase64 = Buffer.from(wordFile("x".repeat(4096))).toString("base64");
  const { convert } = await launch(t, {
    OD_MAX_BODY_BYTES: String(docxBase64.length),
    OD_RATE_PER_MINUTE: "2"
  });
  await assertError(await convert({ docxBase64 }), 413);
  const small = Buffer.from(wordFile("Hello")).toString("base64");
  await assertPdf(await convert({ docxBase64: small }));
  await assertError(await convert({ docxBase64: small }), 429);
});
