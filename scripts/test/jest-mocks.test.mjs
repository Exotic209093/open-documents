import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const LWC = fileURLToPath(
  new URL("../../force-app/main/default/lwc/", import.meta.url)
);

/**
 * A `{ virtual: true }` mock of a component that exists (`c/<name>`) leaks within a Jest worker:
 * a later test file's ordinary `jest.mock` of the same component then misses, and the real module
 * loads (for c/odDocify, the engine glue, which fails with "TextDecoder is not defined"). Which
 * suites fail depends on how Jest orders them, so the failure looked random.
 */
test("Jest tests don't mock existing c/ components as virtual modules", () => {
  const found = [];
  for (const dir of readdirSync(LWC)) {
    const tests = join(LWC, dir, "__tests__");
    if (!existsSync(tests)) {
      continue;
    }
    for (const file of readdirSync(tests).filter((f) => f.endsWith(".js"))) {
      const source = readFileSync(join(tests, file), "utf8");
      const calls = source.split(/(?=jest\.mock\()/).slice(1);
      for (const call of calls) {
        const name = call.match(/^jest\.mock\(\s*["']c\/(\w+)["']/);
        if (
          name &&
          existsSync(join(LWC, name[1])) &&
          /\{\s*virtual:\s*true\s*\}/.test(call)
        ) {
          found.push(`${dir}/__tests__/${file}: c/${name[1]}`);
        }
      }
    }
  }
  assert.deepEqual(found, [], "drop { virtual: true } from these mocks");
});
