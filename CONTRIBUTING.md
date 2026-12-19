# Contributing

Read [docs/architecture.md](docs/architecture.md) first. Decisions marked **Decided** there are settled; open an issue if you think one should change.

## Setup

You need Node.js 22.22.1 or later, the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli) and a Dev Hub.

```sh
npm ci
```

`npm ci` also installs a pre-commit hook. It formats staged files with Prettier and lints staged Lightning web component JavaScript with ESLint.

## Workflow

1. Pick an issue, or open one before starting anything large.
2. Branch from `main`: `feat/<short-name>`, `fix/<short-name>` or `docs/<short-name>`.
3. Work in your own scratch org:

   ```sh
   sf org create scratch --definition-file config/project-scratch-def.json --alias od-dev --target-dev-hub <your-dev-hub> --duration-days 7
   sf project deploy start --source-dir force-app --target-org od-dev
   sf org assign permset --name Open_Documents_Admin --target-org od-dev
   ```

4. Commit with [Conventional Commits](https://www.conventionalcommits.org/) messages, for example `feat(merge): support {{#if}} blocks`.
5. Open a pull request against `main` and fill in the template.

## Checks

This repository has no CI. Run the checks yourself and record the results in the pull request.

```sh
npm run verify
sf project deploy start --source-dir force-app --target-org od-dev
sf apex run test --target-org od-dev --code-coverage --result-format human --wait 10
```

`npm run verify` runs Prettier, ESLint, the permission set check (`npm run check:permissions`, which fails if a class, field, page or tab is not granted in the permission sets; see [docs/contracts.md](docs/contracts.md#permissions)), the static resource size check (`npm run check:resources`, which prints each static resource's size, warns above 4,900,000 bytes and fails above Salesforce's 5,242,880-byte limit), the script unit tests and the Lightning web component Jest tests.

`npm run test:unit:coverage` runs the Jest tests with line coverage for every component `.js` file (tests and the generated `odDocify/docifyGlue.js` excluded) and writes the report to the git-ignored `coverage/` folder. No coverage threshold is enforced.

### Code Analyzer

```sh
npm run scan
```

`npm run scan` runs [Salesforce Code Analyzer](https://developer.salesforce.com/docs/platform/salesforce-code-analyzer/overview) on `force-app` with the Recommended, AppExchange and Security rule selectors, including the Graph Engine, and compares the findings with [docs/code-analyzer-baseline.json](docs/code-analyzer-baseline.json). It fails on any Security- or AppExchange-tagged finding, or any High or Critical finding, whose rule and file are not in the baseline, and summarises the rest. It takes a few minutes.

It needs the CLI plugin (`sf plugins install code-analyzer`), Java 11 or later, and Python 3.10 or later for the flow engine, so it is not part of `npm run verify`. Running it is optional for a pull request and required before a package version. If it reports a new finding, fix the code. Add a baseline entry (rule, file, reason, and a link to the section of [docs/security-review.md](docs/security-review.md) that explains it) only for a false positive or an accepted design decision, and say so in the pull request. Remove entries the scan reports as matching nothing.

To compare an earlier result without rerunning the analyzer: `npm run scan -- --input <results.json>`.

## Code rules

- Apex changes need Apex tests. Lightning web component changes need Jest tests in a `__tests__` folder next to the component.
- Every Apex data access enforces CRUD and field-level security: run queries and DML in user mode, or use `Security.stripInaccessible`. The package has to pass the AppExchange security review.
- Every new field needs field-level security in both permission sets, `Open_Documents_Admin` and `Open_Documents_User`.
- New objects use the `Document_` prefix.
- Never commit org credentials, auth URLs, org IDs, customer data, or the `.sf/` and `.sfdx/` folders.

### Accessibility

Every Lightning web component with a template asserts accessibility in its Jest tests. Add `await expect(el).toBeAccessible();` at the end of the tests that leave the component in its main states: loaded, empty and error, plus any panel or dialog a test opens. The matcher comes from [`@sa11y/jest`](https://github.com/salesforce/sa11y/tree/master/packages/jest) (registered in `scripts/jest/sa11ySetup.js`) and runs the axe-core rules Salesforce uses, inside the component's shadow DOM.

- It must be awaited, and it needs real timers: call `jest.useRealTimers()` first in a test that uses fake ones.
- Fix a violation in the component, not the test. Lightning base components are stubs in Jest, so their own markup is not checked, but the labels you pass them are your responsibility.
- jsdom can't check colour contrast or anything that needs layout, so check those in a scratch org with the keyboard and a screen reader.
- `scripts/test/lwc-accessibility.test.mjs` (part of `npm run verify`) fails when a component with a template has no `toBeAccessible()` assertion. Its `PENDING` list holds the Template Studio and bulk generation components that don't have one yet; remove a name when you add the assertion.

## The render engine

The in-browser and hosted renderers use a compiled build of the Docify engine in `vendor/docify/`. That folder has its own licence and is updated only by the maintainer. Engine bugs are welcome as issues, with a minimal HTML and CSS example.

## Licence

By contributing, you agree that your contributions are licensed under [Apache-2.0](LICENSE). This does not cover `vendor/docify/`.
