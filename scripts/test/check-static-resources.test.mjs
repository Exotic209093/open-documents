import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LIMIT_BYTES,
  WARN_BYTES,
  checkStaticResources
} from "../check-static-resources.mjs";

const SCRIPT = fileURLToPath(
  new URL("../check-static-resources.mjs", import.meta.url)
);
const REPO_SOURCE = fileURLToPath(new URL("../../force-app", import.meta.url));

/** A temporary source root with one resource per entry of `sizes`, checked by `fn`, then removed. */
function withResources(sizes, fn) {
  const root = mkdtempSync(join(tmpdir(), "od-resources-"));
  try {
    const dir = join(root, "main", "default", "staticresources");
    mkdirSync(dir, { recursive: true });
    for (const [name, bytes] of Object.entries(sizes)) {
      writeFileSync(join(dir, `${name}.resource`), Buffer.alloc(bytes));
      writeFileSync(join(dir, `${name}.resource-meta.xml`), "<x/>");
    }
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function run(root) {
  return spawnSync(process.execPath, [SCRIPT, root], { encoding: "utf8" });
}

test("sizes each resource and ignores meta files", () => {
  const results = withResources({ b: 10, a: 20 }, (root) =>
    checkStaticResources(root)
  );
  assert.deepEqual(results, [
    { name: "a.resource", bytes: 20, status: "ok" },
    { name: "b.resource", bytes: 10, status: "ok" }
  ]);
});

test("passes at the limit, warns above the warning size, fails above the limit", () => {
  const results = withResources(
    { atLimit: LIMIT_BYTES, near: WARN_BYTES + 1, under: WARN_BYTES },
    (root) => checkStaticResources(root)
  );
  assert.deepEqual(
    results.map(({ name, status }) => [name, status]),
    [
      ["atLimit.resource", "warn"],
      ["near.resource", "warn"],
      ["under.resource", "ok"]
    ]
  );
  const over = withResources({ big: LIMIT_BYTES + 1 }, (root) =>
    checkStaticResources(root)
  );
  assert.equal(over[0].status, "fail");
});

test("the command fails for a resource over the limit and names it", () => {
  const result = withResources({ big: LIMIT_BYTES + 1, small: 100 }, run);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /big\.resource: 5,242,881 bytes - FAIL/);
  assert.match(result.stdout, /small\.resource: 100 bytes/);
});

test("the command passes for resources under the limit and prints each size", () => {
  const result = withResources({ near: WARN_BYTES + 1, small: 100 }, run);
  assert.equal(result.status, 0);
  assert.match(result.stderr, /near\.resource: 4,900,001 bytes - WARN/);
  assert.match(result.stdout, /small\.resource: 100 bytes/);
  assert.match(result.stdout, /check passed .*2 resources/);
});

test("the static resources in force-app are under the limit", () => {
  const results = checkStaticResources(REPO_SOURCE);
  assert.ok(results.length > 0);
  assert.deepEqual(
    results.filter((r) => r.status === "fail"),
    []
  );
});
