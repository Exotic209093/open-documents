import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = new URL("../../", import.meta.url);
const LLMS = fileURLToPath(new URL("llms.txt", ROOT));

/** Markdown link targets in llms.txt, without anchors. */
function linkTargets() {
  const text = readFileSync(LLMS, "utf8");
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
}

test("llms.txt is under 2 KB", () => {
  const bytes = statSync(LLMS).size;
  assert.ok(bytes < 2048, `llms.txt is ${bytes} bytes`);
});

test("every llms.txt link resolves to a file in the repo", () => {
  const targets = linkTargets();
  assert.ok(targets.length >= 4, `only ${targets.length} links found`);
  const missing = targets.filter((target) => {
    const path = target.split("#")[0];
    return !existsSync(fileURLToPath(new URL(path, ROOT)));
  });
  assert.deepEqual(missing, [], "llms.txt links to missing files");
});

test("llms.txt anchors match a heading in the linked file", () => {
  const slug = (heading) =>
    heading
      .trim()
      .toLowerCase()
      .replace(/[^\w\s-]/g, "")
      .replace(/\s/g, "-");
  const broken = linkTargets()
    .filter((target) => target.includes("#"))
    .filter((target) => {
      const [path, anchor] = target.split("#");
      const text = readFileSync(fileURLToPath(new URL(path, ROOT)), "utf8");
      const slugs = [...text.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) =>
        slug(m[1])
      );
      return !slugs.includes(anchor);
    });
  assert.deepEqual(broken, [], "llms.txt anchors without a heading");
});
