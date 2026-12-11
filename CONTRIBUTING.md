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

`npm run verify` runs Prettier, ESLint and the Lightning web component Jest tests.

## Code rules

- Apex changes need Apex tests. Lightning web component changes need Jest tests in a `__tests__` folder next to the component.
- Every Apex data access enforces CRUD and field-level security: run queries and DML in user mode, or use `Security.stripInaccessible`. The package has to pass the AppExchange security review.
- Every new field needs field-level security in both permission sets, `Open_Documents_Admin` and `Open_Documents_User`.
- New objects use the `Document_` prefix.
- Never commit org credentials, auth URLs, org IDs, customer data, or the `.sf/` and `.sfdx/` folders.

## The render engine

The in-browser and hosted renderers use a compiled build of the Docify engine in `vendor/docify/`. That folder has its own licence and is updated only by the maintainer. Engine bugs are welcome as issues, with a minimal HTML and CSS example.

## Licence

By contributing, you agree that your contributions are licensed under [Apache-2.0](LICENSE). This does not cover `vendor/docify/`.
