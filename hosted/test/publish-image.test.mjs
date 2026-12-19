import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_REPOSITORY,
  IMAGE_SOURCES,
  imageCommands
} from "../scripts/publish-image.mjs";
import { readBuildInfo } from "../src/build-info.mjs";

const release = {
  repository: DEFAULT_REPOSITORY,
  version: "1.1.0",
  commit: "9829e47",
  revision: "0123456789abcdef0123456789abcdef01234567",
  hostPlatform: "linux/amd64"
};

test("builds both architectures and loads the local one without --push", () => {
  const { tag, commands } = imageCommands({ ...release, push: false });
  assert.equal(tag, "1.1.0-9829e47");
  assert.equal(commands.length, 2);
  const [all, local] = commands.map((args) => args.join(" "));
  assert.match(all, /--platform linux\/amd64,linux\/arm64/);
  assert.match(local, /--platform linux\/amd64 --load/);
  for (const command of [all, local]) {
    assert.doesNotMatch(command, /--push/);
    assert.match(command, /--file hosted\/Dockerfile/);
    assert.match(
      command,
      /--tag ghcr\.io\/exotic209093\/open-documents-hosted:1\.1\.0-9829e47 /
    );
    assert.match(command, /:latest /);
    assert.match(command, /--build-arg OD_VERSION=1\.1\.0-9829e47 /);
    assert.match(command, new RegExp(`OD_REVISION=${release.revision} `));
    assert.ok(command.endsWith(" ."));
  }
});

test("pushes both architectures in one build only with --push", () => {
  const { commands } = imageCommands({ ...release, push: true });
  assert.equal(commands.length, 1);
  assert.match(
    commands[0].join(" "),
    /--platform linux\/amd64,linux\/arm64 --push \.$/
  );
});

test("rejects repository names a registry would refuse", () => {
  assert.throws(
    () => imageCommands({ ...release, repository: "ghcr.io/Owner/Image" }),
    /lowercase/
  );
});

test("prints the release commands in a dry run", () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("../scripts/publish-image.mjs", import.meta.url)),
      "--dry-run",
      "--repository",
      "registry.example.com/od/renderer"
    ],
    { encoding: "utf8" }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /docker buildx build .*registry\.example\.com\/od\/renderer:\d+\.\d+\.\d+-[0-9a-f]+ /
  );
  assert.match(result.stdout, /Dry run: nothing was built or pushed\./);
});

test("the Compose example and the deployment guide use the current image tag", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const { image } = readBuildInfo();
  assert.match(
    read("../docker-compose.example.yml"),
    new RegExp(`\\$\\{OD_IMAGE:-${DEFAULT_REPOSITORY}:${image}\\}`)
  );
  const guide = read("../../docs/hosted.md");
  assert.ok(guide.includes(`TAG=${image}\n`), "docs/hosted.md TAG=");
  assert.ok(guide.includes(`${DEFAULT_REPOSITORY}:${image}\n`));
});

test("the push check covers every file the Docker build context allows", () => {
  const allowed = readFileSync(
    new URL("../Dockerfile.dockerignore", import.meta.url),
    "utf8"
  )
    .split("\n")
    .filter((line) => line.startsWith("!") && !line.endsWith("/"))
    .map((line) => line.slice(1).replace(/\/\*\*$/, "/"));
  assert.ok(allowed.length > 0);
  for (const path of allowed) {
    assert.ok(
      IMAGE_SOURCES.some((source) =>
        source.endsWith("/") ? path.startsWith(source) : path === source
      ),
      `${path} is in the build context but not in IMAGE_SOURCES`
    );
  }
});
