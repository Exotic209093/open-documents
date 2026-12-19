// Checks that every static resource stays under Salesforce's 5 MB static resource limit.
// Static: reads file sizes in force-app, needs no org. Run with `npm run check:resources`.
// Tests: node --test "scripts/test/*.test.mjs"
//
// Prints each `*.resource` file in staticresources with its size. Warns above WARN_BYTES and
// fails above LIMIT_BYTES, so an engine or font update that breaks the limit fails here
// instead of at deploy time.
//
// Exit code 0 when every resource is at or under the limit (warnings included), 1 otherwise.

import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Salesforce's maximum static resource size: 5 MB. */
export const LIMIT_BYTES = 5_242_880;
/** Above this a resource still deploys, but the check warns that it is near the limit. */
export const WARN_BYTES = 4_900_000;

const RESOURCE_DIR = join("main", "default", "staticresources");

/**
 * Sizes every `*.resource` file under `<root>/main/default/staticresources`.
 * Returns `[{ name, bytes, status }]` sorted by name; status is "ok", "warn" or "fail".
 */
export function checkStaticResources(
  root,
  { limit = LIMIT_BYTES, warn = WARN_BYTES } = {}
) {
  const dir = join(root, RESOURCE_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".resource"))
    .sort()
    .map((name) => {
      const bytes = statSync(join(dir, name)).size;
      let status = "ok";
      if (bytes > limit) status = "fail";
      else if (bytes > warn) status = "warn";
      return { name, bytes, status };
    });
}

const fmt = (bytes) => bytes.toLocaleString("en-US");

function main(argv) {
  const root = resolve(argv[0] ?? "force-app");
  const results = checkStaticResources(root);
  const where = relative(process.cwd(), root) || ".";
  let failed = 0;
  for (const { name, bytes, status } of results) {
    const line = `  ${name}: ${fmt(bytes)} bytes`;
    if (status === "fail") {
      failed++;
      console.error(`${line} - FAIL: over the ${fmt(LIMIT_BYTES)} byte limit`);
    } else if (status === "warn") {
      console.warn(
        `${line} - WARN: over ${fmt(WARN_BYTES)} bytes, near the ${fmt(LIMIT_BYTES)} byte limit`
      );
    } else {
      console.log(line);
    }
  }
  if (failed) {
    console.error(
      `Static resource size check failed (${where}): ${failed} over the limit.`
    );
    process.exitCode = 1;
  } else {
    console.log(
      `Static resource size check passed (${where}): ${results.length} resources.`
    );
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2));
}
