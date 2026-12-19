import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { unzipSync } from "fflate";

const engineDir = new URL("../engine/", import.meta.url);
const root = new URL("../../", import.meta.url);
const resources = new URL("force-app/main/default/staticresources/", root);

// The source commit the image was built from. The container build passes it as a build argument.
const revision = process.env.OD_REVISION || null;
if (revision !== null && !/^[0-9a-f]{7,40}$/.test(revision)) {
  throw new Error("OD_REVISION must be a git commit hash");
}

await mkdir(engineDir, { recursive: true });
for (const [archive, files] of [
  ["odDocify.resource", ["docify_wasm_bg.wasm", "LICENSE.txt"]],
  [
    "odDocifyFonts.resource",
    [
      "Outfit-Regular.ttf",
      "Outfit-Bold.ttf",
      "DejaVuSans.ttf",
      "Outfit-OFL.txt",
      "DejaVu-LICENSE.txt",
      "Liberation-OFL.txt"
    ]
  ],
  [
    "odDocifyFontsCjk.resource",
    ["NotoSansCJK-OD.ttf", "NotoSansKR-OD.ttf", "NotoSans-OFL.txt"]
  ]
]) {
  const entries = unzipSync(await readFile(new URL(archive, resources)));
  for (const file of files) {
    if (!entries[file]) throw new Error(`${archive} is missing ${file}`);
    await writeFile(new URL(file, engineDir), entries[file]);
  }
}

await copyFile(
  new URL("force-app/main/default/lwc/odDocify/docifyGlue.js", root),
  new URL("docifyGlue.mjs", engineDir)
);
// Shared with odDocify so both renderers write the same Word document properties.
await copyFile(
  new URL("force-app/main/default/lwc/odDocify/docxProperties.js", root),
  new URL("docxProperties.mjs", engineDir)
);
await copyFile(
  new URL("vendor/docify/VERSION", root),
  new URL("version.txt", engineDir)
);
await writeFile(
  new URL("build.json", engineDir),
  JSON.stringify({ revision }, null, 2) + "\n"
);
