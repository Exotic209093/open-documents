## What this changes

<!-- One change per pull request. Link the issue it closes, e.g. "Closes #5". -->

## How it was checked

This repository has no CI, so record what you ran locally.

- [ ] `npm run verify` (Prettier, ESLint, permission set check, static resource size check, script tests, LWC Jest tests)
- [ ] `npm run scan` (Code Analyzer against the baseline; required before a package version)
- [ ] Deployed to a fresh scratch org: `sf project deploy start --source-dir force-app --target-org <alias>`
- [ ] Apex tests pass in that scratch org: `sf apex run test --target-org <alias> --code-coverage --wait 10`
- [ ] Not applicable (documentation only)

## Security

- [ ] Every new Apex data access runs in user mode or uses `Security.stripInaccessible`
- [ ] Every new field has field-level security in both permission sets
- [ ] No credentials, auth URLs, org IDs or customer data are committed
