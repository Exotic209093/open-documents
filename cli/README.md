# od: Open Documents command-line tool

A small command-line tool for agents and developers who work with Open Documents from a repository. It uses your Salesforce CLI (`sf`) login and has no runtime dependencies.

## Setup

Requirements: Node 24 and the Salesforce CLI, logged in to the org:

```sh
sf org login web --alias my-org
node cli/bin/od.mjs --help
```

To get an `od` command on your PATH, run `npm link` in `cli/`.

## Commands

| Command                         | What it does                                |
| ------------------------------- | ------------------------------------------- |
| `od --help`                     | Shows usage                                 |
| `od whoami --target-org my-org` | Shows the org ID and username for the alias |
| `od whoami -o my-org --json`    | The same as JSON: `{ "orgId", "username" }` |

`--target-org` is required for every command that talks to an org. There is no default org, so a command never runs against the wrong one by accident.

## Security

- The CLI asks `sf` for the instance URL and access token once per run and keeps the token in memory only.
- The token is sent only to the org's own https instance URL. It is never printed, logged or written to disk, and it is removed from every error message. A test checks this.

## Tests

```sh
node --test "cli/test/*.test.mjs"
```

The tests stub `sf` and `fetch`, so they need no org. `npm run verify` runs them.
