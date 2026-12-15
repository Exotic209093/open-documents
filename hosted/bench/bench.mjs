import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { cpus, platform } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { readConfig } from "../src/config.mjs";
import { createRenderer } from "../src/renderer.mjs";
import { createService } from "../src/server.mjs";
import { wordFile } from "../test/word-file.mjs";

const runs = Number(process.env.OD_BENCH_RUNS ?? 64);
if (!Number.isSafeInteger(runs) || runs < 8)
  throw new Error("OD_BENCH_RUNS must be at least 8");

function quote(rows) {
  const lines = Array.from(
    { length: rows },
    (_, index) =>
      `<tr><td>${index + 1}</td><td><strong>Product ${index + 1}</strong><br><small>SKU-${1000 + index}</small></td><td>2</td><td>£45.00</td><td>£90.00</td></tr>`
  ).join("");
  return {
    html: `<!doctype html><html><head><style>
      body { font-family: Outfit, sans-serif; font-size: 10pt; color: #181818 }
      .od-header, .od-footer { font-size: 8pt; color: #5c5c5c }
      .running { width: 100%; border-collapse: collapse }
      .right { text-align: right }
      .items { width: 100%; border-collapse: collapse }
      .items th { text-align: left; border-bottom: 2px solid #216880 }
      .items td, .items th { padding: 4px 6px }
      .items td { border-bottom: 1px solid #ddd }
      .items tr { page-break-inside: avoid }
      .total { text-align: right; font-weight: bold }
    </style></head><body>
      <div class="od-header"><table class="running"><tr><td>Open Documents</td><td class="right">Quote Q-001</td></tr></table></div>
      <div class="od-footer"><table class="running"><tr><td>Open Documents</td><td class="right">Page <span class="od-page"></span> of <span class="od-pages"></span></td></tr></table></div>
      <h1>Quote Q-001</h1><p>Prepared for Example Account</p>
      <table class="items"><thead><tr><th>#</th><th>Item</th><th>Quantity</th><th>Unit price</th><th>Amount</th></tr></thead>
      <tbody>${lines}</tbody></table><p class="total">Total £${(rows * 90).toFixed(2)}</p>
    </body></html>`,
    format: "pdf",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20,
    fileName: "Quote Q-001.pdf"
  };
}

async function measure(render, concurrency) {
  const latencies = [];
  let next = 0;
  let pages;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next++ < runs) {
        const start = performance.now();
        const count = await render();
        latencies.push(performance.now() - start);
        pages ??= count;
        assert.equal(count, pages);
      }
    })
  );
  const elapsed = performance.now() - started;
  latencies.sort((a, b) => a - b);
  const percentile = (p) =>
    latencies[Math.ceil(p * latencies.length) - 1].toFixed(1);
  return {
    pages,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    docsPerMinute: Math.round((runs * 60_000) / elapsed)
  };
}

const key = randomBytes(32).toString("hex");
const config = readConfig({
  OD_API_KEYS: key,
  OD_WORKERS: process.env.OD_WORKERS ?? "4",
  OD_RATE_PER_MINUTE: "1000000"
});
const version = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
).version;
const engine = readFileSync(
  new URL("../engine/version.txt", import.meta.url),
  "utf8"
).trim();
const directRender = createRenderer(false);
const service = createService(config, { version, engine, log: () => {} });
const results = [];
try {
  service.server.listen(0, "127.0.0.1");
  await once(service.server, "listening");
  const base = `http://127.0.0.1:${service.server.address().port}`;
  const headers = {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json"
  };
  const request = async (payload, path = "/v1/render") => {
    const response = await fetch(base + path, {
      method: "POST",
      headers,
      body: payload
    });
    if (!response.ok)
      throw new Error(
        `Render failed (${response.status}): ${await response.text()}`
      );
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
    return Number(response.headers.get("x-page-count"));
  };

  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    const response = await fetch(base + "/v1/health", { headers });
    ready = (await response.json()).ok;
    if (!ready) await delay(50);
  }
  if (!ready) throw new Error("Render workers did not become ready");
  for (const rows of [1, 25, 200, 1000]) {
    const document = quote(rows);
    const payload = JSON.stringify(document);
    const direct = async () => {
      const { pageCount, bytes } = await directRender(document);
      assert.equal(Buffer.from(bytes.subarray(0, 4)).toString(), "%PDF");
      return pageCount;
    };

    await direct();
    const baseline = await measure(direct, 1);
    results.push({ rows, mode: "direct sequential", ...baseline });
    for (const concurrency of [1, 4, 8]) {
      await Promise.all(
        Array.from({ length: concurrency }, () => request(payload))
      );
      const result = await measure(() => request(payload), concurrency);
      assert.equal(result.pages, baseline.pages);
      results.push({ rows, mode: `HTTP ×${concurrency}`, ...result });
    }
  }

  // One Word file (a letter with a 200-row table) through POST /v1/convert.
  const docx = wordFile("Quote Q-001 for Example Account", { rows: 200 });
  const convertPayload = JSON.stringify({
    docxBase64: Buffer.from(docx).toString("base64"),
    fileName: "Quote Q-001.docx"
  });
  const convertDirect = async () => {
    const { pageCount, bytes } = await directRender({ docx, format: "pdf" });
    assert.equal(Buffer.from(bytes.subarray(0, 4)).toString(), "%PDF");
    return pageCount;
  };
  await convertDirect();
  const baseline = await measure(convertDirect, 1);
  results.push({ rows: 200, mode: "Word direct sequential", ...baseline });
  await request(convertPayload, "/v1/convert");
  const converted = await measure(
    () => request(convertPayload, "/v1/convert"),
    1
  );
  assert.equal(converted.pages, baseline.pages);
  results.push({ rows: 200, mode: "Word HTTP ×1", ...converted });
} finally {
  await service.close();
}

console.log(
  `Node ${process.version}, ${platform()}, ${cpus()[0].model.trim()}, ${config.workers} workers, ${runs} documents per case, Docify ${engine}`
);
console.table(results);
