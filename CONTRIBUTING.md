# Contributing

Open Documents is at the design stage. Issues and discussion about [the architecture](docs/architecture.md) are the most useful contributions right now.

## Pull requests

- One change per pull request, with a short description of what it changes and how you checked it.
- Apex changes need tests. Lightning web component changes need Jest tests.
- Keep CRUD and field-level security enforced (user mode or `Security.stripInaccessible`). The package has to pass the AppExchange security review.
- Never commit org credentials, auth URLs or `.sf/` and `.sfdx/` folders.

## Licence

By contributing, you agree that your contributions are licensed under [Apache-2.0](LICENSE).
