# Agent instructions

Open Documents: open-source Salesforce document generation (Apache-2.0). Read [docs/architecture.md](docs/architecture.md) before changing design-level behaviour. Decisions marked **Decided** there are fixed unless the maintainer reopens them.

## Map

| Path                                      | What                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `force-app/main/default/objects/`         | `Document_Template__c`, `Document_Template_Version__c` (master-detail child), `Document_Data_Model__c` + `Document_Data_Model_Version__c`, `Document_Generation__c`, `Document_Settings__mdt`                                                                                                                        |
| `force-app/main/default/permissionsets/`  | `Open_Documents_Admin`, `Open_Documents_User` (add FLS here for every new field)                                                                                                                                                                                                                                     |
| `force-app/main/default/applications/`    | `Open_Documents` Lightning app                                                                                                                                                                                                                                                                                       |
| `force-app/main/default/reports/`         | Generation log reports (`Open_Documents` folder); report type in `reportTypes/`, dashboard in `dashboards/`. Demo log rows: `scripts/seed/seed-generations.apex`                                                                                                                                                     |
| `force-app/main/default/classes/`         | Apex, all `OD*`: compiler/merge engine/planner/resolver (merge core), `ODGenerationService`, controllers, invocables, batch, REST. Tests run as `ODTestFactory.adminUser()`                                                                                                                                          |
| `force-app/main/default/lwc/`             | `odDocify` (WebAssembly renderer: PDF, DOCX, PNG/SVG preview, Word import, PDF merge, upload bridge), `odGenerateDocument`, `odEmailComposer`, `odTemplateStudio` + `odStudio*` (incl. `odStudioWordImport`), `odGenerationHistory`, `odHome` (Overview and Settings tabs), `odSetupWizard`, `odSettings`, `odUtils` |
| `force-app/main/default/lwc/odDataModel*` | Data Models tab (`odDataModels`): gallery, New model, builder; tab `OD_Data_Models` (Admin only)                                                                                                                                                                                                                     |
| `force-app/main/default/staticresources/` | `odDocify` (engine wasm, `scripts/build-docify.mjs`), `odDocifyFonts`, `odDocifyFontsCjk` (`scripts/fonts/build-cjk-fonts.py`), `odPdfLib` (pdf-lib, packs), `odCodeMirror` (`scripts/build-codemirror.mjs`), `odSamples` (`scripts/seed/build-samples.mjs`)                                                         |
| `force-app/main/default/labels/`          | Custom Labels for user-facing LWC text (`OD_<Area>_<Name>`; rules in `docs/contracts.md`, "Custom labels"). Add with `node scripts/labels/add-labels.mjs labels.json`; Jest reads the English values (`scripts/jest/`)                                                                                               |
| `force-app/main/default/pages/`           | `ODUploadBridge`: REST upload for PDFs over 3 MB; `ODListViewGenerate<Object>`: list buttons that open `odBulkGenerate`                                                                                                                                                                                              |
| `extension/`                              | Open Documents Companion browser extension; tests: `node --test "extension/test/*.test.mjs"`                                                                                                                                                                                                                         |
| `cli/`                                    | `od` command-line tool (Node 24, no runtime dependencies, sf CLI auth); tests: `node --test "cli/test/*.test.mjs"`; docs: `cli/README.md`                                                                                                                                                                            |
| `hosted/`                                 | Hosted render service (Node 24, same engine); tests: `cd hosted && npm run build && npm test`; docs: `docs/hosted.md`                                                                                                                                                                                                |
| `agentforce/`                             | Optional Agentforce kit (agent metadata using the invocable actions); docs: `docs/agentforce.md`                                                                                                                                                                                                                     |
| `scripts/package/`                        | Unlocked/managed package version scripts (build from `git archive HEAD`, not the working tree)                                                                                                                                                                                                                       |
| `samples/templates/`                      | Sample templates; run `node scripts/seed/build-samples.mjs` after editing (the Word sample `.docx` is generated from `scripts/seed/word-sample.mjs`)                                                                                                                                                                 |
| `samples/flows/`                          | Example flows, approval process and field for `docs/recipes.md`; not in the package. Deploy with `--source-dir samples/flows`; flows ship as Draft                                                                                                                                                                   |
| `scripts/seed/`, `scripts/bench/`         | Demo data (`seed-demo-data.apex`) and benchmarks (browser, native, bulk)                                                                                                                                                                                                                                             |
| `config/project-scratch-def.json`         | Scratch org shape                                                                                                                                                                                                                                                                                                    |
| `scripts/shield/`                         | Shield Platform Encryption check (scripts, README); org shape `config/shield-scratch-def.json`                                                                                                                                                                                                                       |
| `docs/architecture.md`                    | Design: template format, merge, renderers, objects, phases                                                                                                                                                                                                                                                           |
| `docs/contracts.md`                       | Shared names, tag language, Apex and LWC interfaces. Change a contract here first                                                                                                                                                                                                                                    |
| `docs/agent-guide.md`                     | Short tag grammar and authoring workflow for agents writing templates; at most 8 KB, lists every compiler helper (`scripts/test/agent-guide.test.mjs`)                                                                                                                                                               |

## Commands

Always pass `--target-org` and `--target-dev-hub` explicitly. Local org aliases live in `CLAUDE.local.md` (not committed).

```sh
sf org create scratch --definition-file config/project-scratch-def.json --alias od-<task> --target-dev-hub <dev-hub> --duration-days 1
sf project deploy start --target-org od-<task>
sf apex run test --target-org od-<task> --code-coverage --result-format human --wait 10
sf org delete scratch --target-org od-<task> --no-prompt
```

Project snapshot (tracked files and lines by area, Apex test methods, Jest test files, static resource sizes, accepted Code Analyzer baseline entries; `git ls-files` only, no org or network):

```sh
npm run stats              # Markdown tables
npm run stats -- --json    # the same figures as JSON
```

## Rules

- This repository is public. Never commit credentials, auth URLs, customer data, or names of client orgs.
- Agents test in their own scratch org and delete it when finished. The long-lived sandbox is for the maintainer's manual testing.
- Enforce CRUD and FLS in every Apex data access (user mode or `Security.stripInaccessible`).
- Never commit Docify engine source. Only compiled builds go in `vendor/docify/`, and only the maintainer updates them.
- Branch from `main` and use Conventional Commits. The PR template lists the checks to record.

## Verify

Cheapest first:

```sh
npm ci                 # also installs the husky pre-commit hook (lint-staged: Prettier + ESLint on staged files)
npm run verify         # prettier:verify, lint, check:permissions (permission set coverage), check:resources (static resources under 5 MB), test:scripts, test
npm run scan           # Code Analyzer vs docs/code-analyzer-baseline.json; needs the code-analyzer plugin, required before a package version
sf project deploy start --source-dir force-app --target-org od-<task>
sf apex run test --target-org od-<task> --code-coverage --result-format human --wait 10
```

ESLint stays on 9.x because `@salesforce/eslint-config-lwc` requires it. GitHub Actions can't run on this account, so pull requests record local check results.
