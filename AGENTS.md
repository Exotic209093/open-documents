# Agent instructions

Open Documents: open-source Salesforce document generation (Apache-2.0). Read [docs/architecture.md](docs/architecture.md) before changing design-level behaviour. Decisions marked **Decided** there are fixed unless the maintainer reopens them.

## Map

| Path | What |
|---|---|
| `force-app/main/default/` | Package source (Apex, LWC, objects, permission sets) |
| `config/project-scratch-def.json` | Scratch org shape |
| `docs/architecture.md` | Design: template format, merge, renderers, objects, phases |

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

## Verify

Cheapest first: deploy to a scratch org, then run Apex tests with coverage. LWC Jest is added with the first component.
