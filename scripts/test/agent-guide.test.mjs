import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const GUIDE = fileURLToPath(
  new URL("../../docs/agent-guide.md", import.meta.url)
);
const COMPILER = fileURLToPath(
  new URL(
    "../../force-app/main/default/classes/ODTemplateCompiler.cls",
    import.meta.url
  )
);

/** Helper names from ODTemplateCompiler.HELPERS (lower case, as the compiler keys them). */
function compilerHelpers() {
  const source = readFileSync(COMPILER, "utf8");
  const block = source.match(/HELPERS = new Map<[^>]+>>\{([\s\S]*?)\};/);
  assert.ok(block, "ODTemplateCompiler.HELPERS not found");
  const names = [...block[1].matchAll(/'(\w+)'\s*=>/g)].map((m) => m[1]);
  assert.ok(names.length > 30, `only ${names.length} helpers parsed`);
  return names;
}

test("the agent guide is at most 8 KB", () => {
  const bytes = statSync(GUIDE).size;
  assert.ok(bytes <= 8192, `docs/agent-guide.md is ${bytes} bytes`);
});

test("the agent guide shows every compiler helper in a tag", () => {
  const guide = readFileSync(GUIDE, "utf8");
  const used = new Set(
    [...guide.matchAll(/(?:\{\{#?|\()\s*([A-Za-z]+)\b/g)].map((m) =>
      m[1].toLowerCase()
    )
  );
  const missing = compilerHelpers().filter((name) => !used.has(name));
  assert.deepEqual(missing, [], `helpers missing from the guide`);
});
