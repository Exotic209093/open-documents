// Peak memory of the service by worker count and document size. Each case runs in a fresh process,
// because WebAssembly memory grows to fit the largest document and is never returned.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { cpus, platform, totalmem } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { readConfig } from "../src/config.mjs";
import { createService } from "../src/server.mjs";
import { quote } from "./quote.mjs";

const MiB = 1024 * 1024;
const rounds = 3;

async function runCase(workers, rows) {
  const key = randomBytes(32).toString("hex");
  const config = readConfig({
    OD_API_KEYS: key,
    OD_WORKERS: String(workers),
    OD_RATE_PER_MINUTE: "1000000",
    OD_MAX_BODY_BYTES: String(64 * MiB)
  });
  const service = createService(config, {
    version: "bench",
    engine: "bench",
    log: () => {}
  });
  try {
    service.server.listen(0, "127.0.0.1");
    await once(service.server, "listening");
    const base = `http://127.0.0.1:${service.server.address().port}`;
    const headers = {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json"
    };
    let pages = 0;
    const renderAll = (payload) =>
      Promise.all(
        Array.from({ length: workers }, async () => {
          const response = await fetch(base + "/v1/render", {
            method: "POST",
            headers,
            body: payload
          });
          assert.equal(response.status, 200, await response.clone().text());
          await response.arrayBuffer();
          pages = Number(response.headers.get("x-page-count"));
        })
      );
    // Give every worker time to load the engine and fonts, then render a small document on each.
    for (let i = 0; i < 100; i++) {
      const response = await fetch(base + "/v1/health", { headers });
      if ((await response.json()).ok) break;
      await delay(50);
    }
    await delay(1000);
    await renderAll(JSON.stringify(quote(1)));
    const idle = process.memoryUsage().rss;
    pages = 0;
    if (rows) {
      const payload = JSON.stringify(quote(rows));
      for (let round = 0; round < rounds; round++) await renderAll(payload);
    }
    return {
      idleMiB: Math.round(idle / MiB),
      peakMiB: Math.round((process.resourceUsage().maxRSS * 1024) / MiB),
      pages
    };
  } finally {
    await service.close();
  }
}

if (process.argv[2] === "--case") {
  const result = await runCase(
    Number(process.argv[3]),
    Number(process.argv[4])
  );
  console.log(JSON.stringify(result));
} else {
  const self = fileURLToPath(import.meta.url);
  const results = [];
  for (const rows of [0, 1000, 5000]) {
    for (const workers of [1, 2, 4]) {
      const child = spawnSync(
        process.execPath,
        [self, "--case", String(workers), String(rows)],
        { encoding: "utf8", maxBuffer: 16 * MiB }
      );
      if (child.status !== 0) throw new Error(child.stderr);
      results.push({
        rows: rows || "idle",
        workers,
        ...JSON.parse(child.stdout.trim().split("\n").at(-1))
      });
    }
  }
  const engine = readFileSync(
    new URL("../engine/version.txt", import.meta.url),
    "utf8"
  ).trim();
  console.log(
    `Node ${process.version}, ${platform()}, ${cpus()[0].model.trim()}, ${Math.round(totalmem() / 1024 ** 3)} GiB, Docify ${engine}, ${rounds} rounds of one document per worker at once`
  );
  console.table(results);
}
