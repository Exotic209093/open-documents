// Builds the hosted renderer image for linux/amd64 and linux/arm64 and, only with --push, publishes it.
// Run from anywhere: node hosted/scripts/publish-image.mjs [--push] [--repository <name>] [--dry-run]
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { imageTag } from "../src/build-info.mjs";

export const DEFAULT_REPOSITORY = "ghcr.io/exotic209093/open-documents-hosted";
export const PLATFORMS = ["linux/amd64", "linux/arm64"];

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** The docker commands for one release. Without push, the host platform is also loaded locally. */
export function imageCommands({
  repository,
  version,
  commit,
  revision,
  push,
  hostPlatform
}) {
  if (!/^[a-z0-9]+([._/:-][a-z0-9]+)*$/.test(repository)) {
    throw new Error("The repository must be a lowercase image name");
  }
  const tag = imageTag(version, commit);
  const common = [
    "buildx",
    "build",
    "--file",
    "hosted/Dockerfile",
    "--build-arg",
    `OD_VERSION=${tag}`,
    "--build-arg",
    `OD_REVISION=${revision}`,
    "--tag",
    `${repository}:${tag}`,
    "--tag",
    `${repository}:latest`
  ];
  const all = [...common, "--platform", PLATFORMS.join(",")];
  return {
    tag,
    commands: push
      ? [[...all, "--push", "."]]
      : [
          [...all, "."],
          [...common, "--platform", hostPlatform, "--load", "."]
        ]
  };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    stdio: options.capture ? "pipe" : "inherit"
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(`${command} ${args.slice(0, 2).join(" ")} failed`);
  }
  return result;
}

function main() {
  const { values } = parseArgs({
    options: {
      push: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      repository: {
        type: "string",
        default: process.env.OD_IMAGE_REPOSITORY || DEFAULT_REPOSITORY
      }
    }
  });
  const { version } = JSON.parse(read("../package.json"));
  const commit = read("../../vendor/docify/VERSION").trim();
  const revision = run("git", ["rev-parse", "HEAD"], {
    capture: true
  }).stdout.trim();
  const dirty = run("git", ["status", "--porcelain"], { capture: true })
    .stdout.trim()
    .split("\n")
    .filter(Boolean);
  if (dirty.length && values.push) {
    throw new Error(
      "Commit or remove local changes before pushing: the image must match its revision label"
    );
  }

  const { tag, commands } = imageCommands({
    repository: values.repository,
    version,
    commit,
    revision,
    push: values.push,
    hostPlatform: process.arch === "arm64" ? "linux/arm64" : "linux/amd64"
  });
  if (values.push && !values["dry-run"]) {
    const existing = run(
      "docker",
      ["buildx", "imagetools", "inspect", `${values.repository}:${tag}`],
      { capture: true, allowFailure: true }
    );
    if (existing.status === 0) {
      throw new Error(
        `${values.repository}:${tag} is already published. Raise the version in hosted/package.json.`
      );
    }
  }
  if (dirty.length) {
    console.warn(
      "Warning: the working tree has local changes, so this image does not match its revision label."
    );
  }
  for (const args of commands) {
    console.log(`docker ${args.join(" ")}`);
    if (!values["dry-run"]) run("docker", args);
  }
  console.log(
    values["dry-run"]
      ? "Dry run: nothing was built or pushed."
      : values.push
        ? `Published ${values.repository}:${tag} and :latest`
        : `Built ${PLATFORMS.join(" and ")} for ${values.repository}:${tag}; loaded the local platform. Nothing was pushed.`
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
