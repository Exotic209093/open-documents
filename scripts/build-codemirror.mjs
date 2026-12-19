#!/usr/bin/env node
// Rebuilds the CodeMirror 6 bundle that the Template Studio code editors load.
//
//   node scripts/build-codemirror.mjs
//
// Installs the exact package versions pinned in vendor/codemirror/package-lock.json
// (npm ci, in that folder only), bundles vendor/codemirror/entry.mjs with esbuild into one
// minified IIFE whose global is ODCodeMirror, and writes:
//   force-app/main/default/staticresources/odCodeMirror.resource
// The MIT licence (vendor/codemirror/LICENSE) goes at the top of the bundle.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const vendor = join(repo, "vendor", "codemirror");
const out = join(
  repo,
  "force-app",
  "main",
  "default",
  "staticresources",
  "odCodeMirror.resource"
);

execFileSync("npm", ["ci", "--no-audit", "--no-fund"], {
  cwd: vendor,
  stdio: "inherit",
  shell: process.platform === "win32"
});

const esbuild = createRequire(join(vendor, "package.json"))("esbuild");
const licence = readFileSync(join(vendor, "LICENSE"), "utf8").trim();
const versions = JSON.parse(
  readFileSync(join(vendor, "package.json"), "utf8")
).devDependencies;
const packages = Object.entries(versions)
  .filter(([name]) => name !== "esbuild")
  .map(([name, version]) => `${name}@${version}`)
  .join(", ");

await esbuild.build({
  entryPoints: [join(vendor, "entry.mjs")],
  outfile: out,
  bundle: true,
  minify: true,
  format: "iife",
  globalName: "ODCodeMirror",
  target: "es2020",
  charset: "utf8",
  legalComments: "none",
  banner: {
    js: `/*! odCodeMirror for Open Documents: ${packages}\n\n${licence}\n*/`
  },
  logLevel: "warning"
});

console.log(
  `Wrote ${out} (${statSync(out).size.toLocaleString("en-GB")} bytes).`
);
