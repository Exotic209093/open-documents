import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

// The container image tag for a service version and Docify commit, such as 1.1.0-9829e47.
export const imageTag = (version, commit) => `${version}-${commit}`;

// What GET /v1/health reports. `revision` is null when the engine was built outside the container.
export function readBuildInfo() {
  const { version } = JSON.parse(read("../package.json"));
  const commit = read("../engine/version.txt").trim();
  const { revision } = JSON.parse(read("../engine/build.json"));
  return {
    version,
    engine: `docify ${commit}`,
    image: imageTag(version, commit),
    revision
  };
}
