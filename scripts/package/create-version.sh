#!/usr/bin/env bash
# Cut a package version of Open Documents from the committed state (HEAD), not the working tree.
#
#   scripts/package/create-version.sh --dev-hub <alias> [--tag <text>] [--skip-validation] [--keep]
#
# What it does:
#   1. Exports HEAD with `git archive` into a temporary folder, so half-finished local edits never
#      end up in the package.
#   2. Runs `sf package version create` there, with code coverage (all Apex tests must pass).
#   3. Copies the new `packageAliases` entry back into ./sfdx-project.json.
#
# Needs: git, tar, the Salesforce CLI, and a Dev Hub you are logged in to. It only creates package
# records in the Dev Hub. It never deploys metadata to it.
set -euo pipefail

dev_hub=""
tag=""
skip_validation=""
keep=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dev-hub) dev_hub="${2:-}"; shift 2 ;;
    --tag) tag="${2:-}"; shift 2 ;;
    --skip-validation) skip_validation="--skip-validation"; shift ;;
    --keep) keep="1"; shift ;;
    -h|--help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$dev_hub" ]; then
  echo "Give the Dev Hub alias: --dev-hub <alias>" >&2
  exit 2
fi

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

if [ -n "$(git status --porcelain -- force-app sfdx-project.json)" ]; then
  echo "Note: uncommitted changes in force-app or sfdx-project.json are NOT in this version (only HEAD is)." >&2
fi

work="$(mktemp -d)"
cleanup() {
  if [ -z "$keep" ]; then rm -rf "$work"; else echo "Kept export at $work"; fi
}
trap cleanup EXIT

git archive HEAD | tar -x -C "$work"
# Use the working copy of sfdx-project.json so a new packageAliases entry or version number applies.
cp sfdx-project.json "$work/sfdx-project.json"

# Pass the package Id, not its name: Git Bash on Windows mangles quoted arguments with spaces
# when it calls sf.cmd.
package_id="$(node -p "require('./sfdx-project.json').packageAliases['Open Documents']")"
args=(package version create
  --package "$package_id"
  --installation-key-bypass
  --code-coverage
  --wait 60
  --target-dev-hub "$dev_hub"
  --json)
[ -n "$tag" ] && args+=(--tag "$tag")
[ -n "$skip_validation" ] && args+=("$skip_validation")

echo "Creating the package version from commit $(git rev-parse --short HEAD) (this takes about 4 minutes)..."
result="$work/result.json"
(cd "$work" && sf "${args[@]}" > "$result") || true

node -e '
const fs = require("fs");
const r = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (r.status !== 0) {
  console.error("Version creation failed:", r.message || JSON.stringify(r.result || r, null, 2));
  process.exit(1);
}
const v = r.result;
console.log(`Version ${v.VersionNumber}  04t: ${v.SubscriberPackageVersionId}  coverage: ${v.CodeCoverage}%  status: ${v.Status}`);
' "$result"

# Copy the alias the CLI wrote back to the real project file.
node -e '
const fs = require("fs");
const src = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const dst = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
dst.packageAliases = Object.assign({}, dst.packageAliases, src.packageAliases);
fs.writeFileSync(process.argv[2], JSON.stringify(dst, null, 2) + "\n");
' "$work/sfdx-project.json" sfdx-project.json

echo "Updated packageAliases in sfdx-project.json. Install with:"
echo "  sf package install --package <04t above> --wait 30 --target-org <alias>"
