# Agent instructions

Open Documents: open-source Salesforce document generation (Apache-2.0). Read [docs/architecture.md](docs/architecture.md) before changing design-level behaviour. Decisions marked **Decided** there are fixed unless the maintainer reopens them.

## Map

| Path                                     | What                                                                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `force-app/main/default/objects/`        | `Document_Template__c`, `Document_Template_Version__c` (master-detail child), `Document_Generation__c`, `Document_Settings__mdt` |
| `force-app/main/default/permissionsets/` | `Open_Documents_Admin`, `Open_Documents_User` (add FLS here for every new field)                                                 |
| `force-app/main/default/applications/`   | `Open_Documents` Lightning app                                                                                                   |
| `config/project-scratch-def.json`        | Scratch org shape                                                                                                                |
| `docs/architecture.md`                   | Design: template format, merge, renderers, objects, phases                                                                       |

## Commands

Always pass `--target-org` and `--target-dev-hub` explicitly. Local org aliases live in `CLAUDE.local.md` (not committed).

```sh
sf org create scratch --definition-file config/project-scratch-def.json --alias od-<task> --target-dev-hub <dev-hub> --duration-days 1
sf project deploy start --target-org od-<task>
sf apex run test --target-org od-<task> --code-coverage --result-format human --wait 10
sf org delete scratch --target-org od-<task> --no-prompt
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
npm run verify         # prettier:verify, lint, test
sf project deploy start --source-dir force-app --target-org od-<task>
sf apex run test --target-org od-<task> --code-coverage --result-format human --wait 10
```

ESLint stays on 9.x because `@salesforce/eslint-config-lwc` requires it. GitHub Actions can't run on this account, so pull requests record local check results.
