# Packaging Open Documents

Open Documents ships as a package built from `force-app/`. Today it is an **unlocked package with no namespace**. That proves the metadata installs cleanly and the tests pass. The AppExchange version will be a **managed second-generation package** under the `opendocs` namespace.

| Item                   | Value                                                  |
| ---------------------- | ------------------------------------------------------ |
| Package name           | Open Documents                                         |
| Type                   | Unlocked, no namespace                                 |
| Package Id             | `0Hod30000000KgHCAU` (in the maintainer's Dev Hub)     |
| First version          | `0.1.0-1`, subscriber version `04td300000OtoETAAZ`     |
| Code coverage (Apex)   | 96% (all tests pass; the minimum for promotion is 75%) |
| Version build time     | about 4 minutes                                        |
| Install time (scratch) | about 1 minute                                         |

The ids live in `sfdx-project.json` under `packageAliases`. The Dev Hub is where package records are created. Never deploy metadata to a Dev Hub.

## Cut a version

Run from the repository root, with a Dev Hub you are logged in to:

```sh
scripts/package/create-version.sh --dev-hub <dev-hub-alias>
```

The script:

1. Exports the **committed** state (`git archive HEAD`) into a temporary folder. Local, uncommitted edits are not in the package.
2. Runs `sf package version create --package "Open Documents" --installation-key-bypass --code-coverage --wait 60`.
3. Prints the version number, the `04t` id and the coverage, and copies the new alias back into `sfdx-project.json`.

Commit the updated `sfdx-project.json` afterwards.

Version numbers come from `versionNumber` in `sfdx-project.json` (`0.1.0.NEXT`). The `NEXT` build number counts up on its own. Change `0.1.0` to `0.2.0` (or `1.0.0`) before cutting a version when you want a new minor or major.

If version creation fails, the script prints the error. The usual causes are a failing Apex test (the build runs every test in the package) and metadata that does not deploy to an empty org.

## Test an install

```sh
sf org create scratch --definition-file config/project-scratch-def.json --alias od-install --target-dev-hub <dev-hub-alias> --duration-days 1
sf package install --package <04t id> --wait 30 --target-org od-install --no-prompt
sf org assign permset --name Open_Documents_Admin --target-org od-install
sf org open --target-org od-install --path /lightning/app/Open_Documents
sf org delete scratch --target-org od-install --no-prompt
```

An install with `SecurityType: None` (the CLI default for `sf package install`) gives access to administrators only, which is what you want. Everyone else gets access through the permission sets.

## Promote a version

A version you can install in sandboxes and scratch orgs is a **beta**. Only a promoted (released) version can be installed in production, and a released version can never be changed or deleted.

```sh
sf package version promote --package "Open Documents@0.1.0-1" --target-dev-hub <dev-hub-alias>
```

Check first that:

- The coverage shown by `sf package version report --package <04t id> --target-dev-hub <alias>` is at least 75%.
- `npm run verify` passes on the commit the version was built from.
- `npm run scan` (Code Analyzer against `docs/code-analyzer-baseline.json`, see [CONTRIBUTING.md](../../CONTRIBUTING.md#code-analyzer)) passes on that commit.
- You installed the version in a clean scratch org and generated a document.

## Switch to managed (namespace `opendocs`)

Salesforce links a namespace to a Dev Hub through a **namespace registry** org. The `opendocs` namespace is not linked yet. When it is:

1. Register the namespace in a Developer Edition org that stays open as the namespace org, and link it to the Dev Hub (Setup, **Namespace Registries**, **Link Namespace**).
2. Create the managed package. This is a new package record. An unlocked package cannot be converted to managed.

   ```sh
   sf package create --name "Open Documents" --package-type Managed --path force-app --target-dev-hub <dev-hub-alias>
   ```

   If the name `Open Documents` is already taken by the unlocked package, give the managed one a different name, or delete the unlocked package first.

3. In `sfdx-project.json`, set `"namespace": "opendocs"`. Keep the package directory entry, and add the new alias under `packageAliases`.
4. Fix the places that depend on the namespace (next section), then build a version and promote it as above.
5. Submit the promoted version for AppExchange security review. See [../../docs/security-review.md](../../docs/security-review.md).

### Namespace checklist

A managed package prefixes custom metadata, Apex and Visualforce. Check each of these before the first managed version:

- **Upload bridge domain.** `ODUploadBridge` works out the Lightning origin from the Visualforce host name by looking for `--c.` (the host of a page in an org without a namespace). A page from a package in the `opendocs` namespace is served from `<domain>--opendocs.vf.force.com`. Change the bridge to read the segment between `--` and `.vf` (or compare against the page's own `window.location.hostname` pattern), and update the check in `odDocify.uploadPdf`. Test the over-3 MB upload path in a scratch org with the managed version installed.
- **`/apex/ODUploadBridge` URL.** In a namespaced package the Visualforce page is `/apex/opendocs__ODUploadBridge`. Use the namespace-aware path in `odDocify`.
- **REST resources.** `ODGenerateRest` is at `/services/apexrest/opendocs/v1/generate`, `ODGenerationStatusRest` at `/services/apexrest/opendocs/v1/generations/{id}`, `ODDescribeRest` at `/services/apexrest/opendocs/v1/describe/{path}` and `ODPreviewRest` at `/services/apexrest/opendocs/v1/preview`. Apex REST adds the namespace as the first URL segment (`/services/apexrest/opendocs/opendocs/v1/generate` if the `urlMapping` still starts with `/opendocs/`). Decide on one path for all of them, and update the REST API section of `docs/admin-guide.md`.
- **Custom object and field names in Apex strings.** Dynamic SOQL, `Schema.describe` calls and `Document_Template__c`-style names in strings need the `opendocs__` prefix. The code reads sObject names through `Schema` where it can; search for string literals that contain `__c` before the first managed build.
- **Flow and Agentforce actions.** The invocable action names change from `ODGenerateDocumentAction` to `opendocs__ODGenerateDocumentAction`. Tell action users.
- **Static resources.** `@salesforce/resourceUrl/odDocify` resolves with the namespace. The LWC imports need no change.
- **Custom metadata record.** `Document_Settings.Default` is part of the package and keeps its API name; subscribers edit it from Setup.
- **Permission set names.** They gain the prefix: `opendocs__Open_Documents_Admin`. Update the docs and the scripts that assign them.
- **Tests.** Apex tests that hard-code `Document_Template__c` as a string need the namespace. Run the whole suite in a scratch org with the namespace set (`"namespace": "opendocs"` in `config/project-scratch-def.json`).

After the first managed version, later versions use `--code-coverage` and `--installation-key-bypass` the same way, and the package becomes upgradable. Keep `versionNumber` ascending.

**App navigation on upgrade.** The tabs in `Open_Documents.app-meta.xml` are package metadata. An unlocked upgrade replaces them like any other component. Whether a managed upgrade changes the navigation bar of an app already installed in a subscriber org is not tested yet ([#245](https://github.com/Exotic209093/open-documents/issues/245)): before relying on it, install one managed version in a scratch org, then upgrade to a version with a different tab list and open the app. Users who personalised their navigation bar can keep their own list until they reset it.

## Files

| File                                | What                                                               |
| ----------------------------------- | ------------------------------------------------------------------ |
| `scripts/package/create-version.sh` | Exports HEAD, creates a version with coverage, copies aliases back |
| `sfdx-project.json`                 | Package directory, version number, `packageAliases`                |
