import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("the sample checker accepts the bundled includes and both copies are current", () => {
  const builder = fileURLToPath(
    new URL("../seed/build-samples.mjs", import.meta.url)
  );
  execFileSync(process.execPath, [builder, "--check"]);
  const samples = read("../../samples/samples.json");
  assert.equal(
    read("../../force-app/main/default/staticresources/odSamples.resource"),
    samples
  );
  const rows = JSON.parse(samples);
  const block = rows.find((s) => s.name === "Project Terms");
  assert.equal(block.templateType, "Block");
  assert.equal(block.rootObject, undefined);
  assert.match(
    rows.find((s) => s.name === "Project Brief").bodyHtml,
    /\{\{> Project_Terms\}\}/
  );
});

// The sample checker in scripts/seed/build-samples.mjs keeps its own list of helpers. It must
// accept exactly the helpers ODTemplateCompiler accepts, or a valid sample fails the build (or an
// invalid one passes it).

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

/** Lower-cased keys of ODTemplateCompiler.HELPERS. */
function compilerHelpers(apex) {
  const block =
    /Map<String, List<Integer>> HELPERS = new Map<String, List<Integer>>\{([\s\S]*?)\};/.exec(
      apex
    );
  assert.ok(block, "ODTemplateCompiler.cls should declare the HELPERS map");
  return [...block[1].matchAll(/'([^']+)'\s*=>/g)]
    .map((m) => m[1].toLowerCase())
    .sort();
}

/** Lower-cased entries of the HELPERS set in build-samples.mjs. */
function checkerHelpers(script) {
  const block = /const HELPERS = new Set\(\[([\s\S]*?)\]\);/.exec(script);
  assert.ok(block, "build-samples.mjs should declare a HELPERS set");
  return [...block[1].matchAll(/"([^"]+)"/g)]
    .map((m) => m[1].toLowerCase())
    .sort();
}

test("the sample checker knows exactly the compiler's helpers", () => {
  const compiler = compilerHelpers(
    read("../../force-app/main/default/classes/ODTemplateCompiler.cls")
  );
  const checker = checkerHelpers(read("../seed/build-samples.mjs"));
  assert.ok(compiler.length > 0, "no helpers found in ODTemplateCompiler.cls");
  assert.deepEqual(
    {
      missingFromChecker: compiler.filter((h) => !checker.includes(h)),
      unknownToCompiler: checker.filter((h) => !compiler.includes(h))
    },
    { missingFromChecker: [], unknownToCompiler: [] }
  );
});

test("the comparison notices a helper added to one side only", () => {
  const apex = `HELPERS = new Map<String, List<Integer>>{\n    'eq' => new List<Integer>{ 2, 2 },\n    'sortby' => new List<Integer>{ 2, 3 }\n  };`;
  const script = `const HELPERS = new Set([\n  "eq",\n  "sortBy"\n]);`;
  const apexMap = `public static final Map<String, List<Integer>> ${apex}`;
  assert.deepEqual(compilerHelpers(apexMap), checkerHelpers(script));
  assert.notDeepEqual(
    compilerHelpers(apexMap.replace("'eq'", "'eq' => null,\n    'mod'")),
    checkerHelpers(script)
  );
  assert.notDeepEqual(
    compilerHelpers(apexMap),
    checkerHelpers(script.replace('"eq"', '"eq",\n  "mod"'))
  );
});
