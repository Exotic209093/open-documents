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

| Command                                                                     | What it does                                                                                                 |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `od --help`                                                                 | Shows usage                                                                                                  |
| `od whoami --target-org my-org`                                             | Shows the org ID and username for the alias                                                                  |
| `od whoami -o my-org --json`                                                | The same as JSON: `{ "orgId", "username" }`                                                                  |
| `od init quote --object Opportunity`                                        | Writes a starter template folder `quote/`                                                                    |
| `od generate "Opportunity Quote" -o my-org --record 006... --out quote.pdf` | Generates a document and saves the file                                                                      |
| `od describe Opportunity -o my-org`                                         | Lists fields, lookups and child relationships; `--q amount` filters, `Opportunity.Account` follows a lookup  |
| `od lint quote -o my-org`                                                   | Checks the folder in the org; prints `file:line:col: severity: message`, exit 1 on errors                    |
| `od grammar -o my-org`                                                      | Lists the helpers, blocks, loop variables and globals of the tag language, and the data limits               |
| `od export "Opportunity Quote" -o my-org --out templates.json`              | Writes templates to a template file for another org                                                          |
| `od import templates.json -o my-org`                                        | Creates draft templates from a template file                                                                 |
| `od import Letter.docx --object Contact --dir letter`                       | Turns a Word file into a template folder, offline                                                            |
| `od import quote.docx --from conga --object Opportunity -o my-org`          | Converts a Conga Composer Word template to an Open Documents Word template (a new file, nothing saved)       |
| `od import quote.html --from sdocs --object Opportunity -o my-org`          | Converts the HTML source of an S-Docs template to a template folder (new files, nothing saved in Salesforce) |

### Pull, edit, push and publish

```sh
od pull "Opportunity Quote" --dir quote -o my-org
# Edit quote/template.html, template.css or template.json.
od push quote -o my-org
od publish quote -o my-org
```

Pull reads the draft or latest version into a new or empty folder (by default, the template name). Keep the local `.od-stamp` with the folder while editing. Push lints first and saves a draft only if there are no errors. An unstamped folder from `od init` can create a new template. To update an existing template, start with pull.

If someone else saved first, the conflict names the editor and time. Pull into a separate folder and reconcile the two copies. Use `od push quote --force -o my-org` only to deliberately replace the remote draft. Publish checks the stamp and publishes the **saved** draft, printing any field warnings. Push local edits first.

### Move templates to another org

```sh
od export "Opportunity Quote" "Standard Terms" -o sandbox --out templates.json
od import templates.json -o production
```

Export writes the live version of each template (otherwise its draft) and its settings to one [template file](../docs/contracts.md#export-and-import-templates), and never overwrites an existing file. Import creates each template as a new draft. A name that's already taken gets a ` (2)` suffix, and a content block whose name is taken is skipped, so the existing block stays. Import also warns about references to Files by Id (`068…`), which don't exist in the other org. Nothing is published, so review and publish each template in the target org. Word templates can't be exported yet.

Use pull and push to edit a template as files. Use export and import to copy finished templates between orgs, for example from a sandbox to production, or from the unlocked package to the managed one.

### Import a Word file

```sh
od import "Welcome Letter.docx" --object Contact --dir letter
```

This turns a Word file (`.docx`, `.dotx`, `.docm`, `.dotm`) into a template folder (`template.html`, `template.css` and `template.json`) without an org. It runs the same Docify importer and the same conversion as Word import in Template Studio. Word `MERGEFIELD`s and `«Field»` or `{{Field}}` text become `{{Field}}` tags, tags that Word formatting split are joined, headers and footers become `.od-header` and `.od-footer`, and `PAGE` and `NUMPAGES` fields become page numbers. Page size, orientation and the smallest margin come from the file. The template's name is the file name.

The command prints the merge fields it found and the tags it had to rename, such as `«Account Name» -> {{Account_Name}}`, so you can map them by hand, plus the importer's warnings. Pictures stay inline as `data:` URIs in `template.html`; upload them to Files before you publish a large template (uploading from the CLI is a follow-up). The folder must be new or empty. Field names are not checked offline: run `od lint <dir> -o <alias>` next, then `od push`.

Like `od preview --pdf`, it uses the engine files the hosted renderer extracts. Build them once from the repository root with `cd hosted && npm ci && npm run build`.

### Convert a Conga Composer template

```sh
od import quote.docx --from conga --object Opportunity --map map.json -o my-org
```

Writes `quote.open-documents.docx` (or `--out`; never over an existing file) with the Conga merge fields rewritten as Open Documents tags, and prints what was converted, what to check and what was not converted. With `-o` it reads the object's fields from the org to match field names; it saves nothing in Salesforce. Without `-o` only the names in the `--map` file are converted. Upload the result in Template Studio as a Word template. The mapping, the map file and the limits are in [Migrating from Conga Composer](../docs/migrating-from-conga.md).

### Convert an S-Docs template

```sh
od import quote.html --from sdocs --object Opportunity --map map.json -o my-org
```

Reads the HTML source of an S-Docs template and writes a template folder, `quote.open-documents` (or `--out`; never into a folder that has files), with the fields, render conditions and related lists rewritten as Open Documents tags. It prints the same kind of report. With `-o` it checks field names in the org (read only); without it names are kept as written. Then `od lint` and `od push` the folder. See [Migrating from S-Docs](../docs/migrating-from-sdocs.md).

### Preview a record

```sh
od preview quote --record 006... -o my-org
od preview "Opportunity Quote" --record 006... -o my-org --html --out quote.html
od preview quote --record 006... -o my-org --pdf quote.pdf
```

An existing folder previews your local edits. A name previews the published version in Salesforce. Neither operation creates a File or generation log. Text goes to stdout (up to 4,000 characters by default), warnings to stderr. `--html` writes the full document to a new file (`preview.html` by default) and refuses to overwrite an existing file. The file can contain record data. With `--json`, warnings are in `w` alongside `out` or `file` and the merge timings.

`--pdf <file>` draws the merged HTML as a PDF on your machine with the same Docify engine the hosted renderer uses, so you see the layout, not just the data. Page size, orientation and margin come from `template.json` (or, for a name, from the template in Salesforce). Nothing is sent anywhere new: the merge runs in Salesforce as for `--html`, and the render runs locally. The file is never overwritten, and pictures are not fetched (an image the HTML only links to is left out with a warning). With `--json` the result has `file`, `pages` and `renderMs`.

Local rendering loads the hosted renderer's module and the engine files it extracts from the committed static resources. Build them once from the repository root:

```sh
cd hosted && npm ci && npm run build
```

Without them, `--pdf` says how to build them. Charts render as in the hosted service (see its limits).

### od generate

```sh
od generate <template> --record <recordId> --target-org <alias> [--out <file>] [--locale de_DE] [--language de] [--timeout 120] [--json]
od generate --template-id <templateId> --record <recordId> --target-org <alias> [options]
```

- `<template>` is always a template name, even one that looks like an Id. To pick a template by Id, use `--template-id` (15 or 18 characters) instead of `<template>`.
- It calls `POST /opendocs/v1/generate`. When the generation is queued (for example the hosted renderer is busy), it checks `GET /opendocs/v1/generations/{id}` every 2 seconds until it finishes or `--timeout` seconds pass.
- With `--out`, a finished file is downloaded from the ContentVersion `VersionData` endpoint, which works with the CLI's session (the `downloadUrl` in the result only works in a signed-in browser). Without `--out`, nothing is downloaded and the file stays in Salesforce.
- It prints the status, the `errorCode` of a failed generation, the generation and file version Ids and any warnings. It exits 0 when the document was generated and 1 when it failed, was cancelled or is still queued at the timeout, with the message on stderr. When the wait times out or the file cannot be written, the Ids are still printed, so a script can read the generation later. `--json` prints `{ status, errorCode, message, warnings, generationId, contentVersionId, contentDocumentId, file, bytes }`.
- The template decides the output format (PDF or Word).

## Template folders

A template folder holds one template as files, so it can live in git and be edited by agents:

```text
quote/
  template.html   the body, in the Open Documents tag language
  template.css    the styles
  template.json   name, rootObject, description, pageSize, orientation, marginMm,
                  fileNamePattern, outputFormat, preferredRenderer, emailSubject
```

`name` and `rootObject` are required; the other settings are optional. A bad `template.json` gives one error per field. The full rules are in [docs/contracts.md](../docs/contracts.md#template-folder-format). `od init` refuses a folder that already has files.

`od lint` sends the folder's HTML, CSS and `rootObject` to the org and saves nothing. Its output uses the same `file:line:col:` form as compilers, so editors and agents can jump to each problem. Add `--json` to any org command for machine-readable output.

`--target-org` is required for every command that talks to an org. There is no default org, so a command never runs against the wrong one by accident.

## MCP server

`od mcp --target-org my-org` is a [Model Context Protocol](https://modelcontextprotocol.io) server on stdio, so an MCP client such as Claude Code can work with templates without shell scripting. The client starts it; for Claude Code, add it to `.mcp.json`:

```json
{
  "mcpServers": {
    "open-documents": {
      "command": "node",
      "args": ["cli/bin/od.mjs", "mcp", "--target-org", "my-org"]
    }
  }
}
```

It serves six read-only tools:

| Tool              | What it does                                                                  |
| ----------------- | ----------------------------------------------------------------------------- |
| `od_grammar`      | Lists the helpers, blocks, loop variables and globals of the tag language     |
| `od_describe`     | Lists the fields, lookups and child relationships of an object or path        |
| `od_templates`    | Lists the templates you can see, optionally for one object                    |
| `od_template_get` | Reads a template's settings and the HTML, CSS and stamp of its draft          |
| `od_lint`         | Checks HTML and CSS without saving                                            |
| `od_preview`      | Merges unsaved HTML or a published template with one record; nothing is saved |

Setup for other clients, where your data goes and sample prompts are in [docs/mcp.md](../docs/mcp.md).

The tools run as your `sf` user, so they see only what you can see. Results go to the MCP client and the model it uses, and `od_template_get` and `od_preview` return template source and record data: connect only a client you trust with that data.

### Write tools

The server changes nothing unless you start it with `--allow-write` (add it to `args` after the org alias). That adds three tools:

| Tool               | What it does                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `od_template_save` | Saves a template's draft, or creates the template when the name is new                       |
| `od_publish`       | Publishes the saved draft, so new documents use it                                           |
| `od_generate`      | Generates a document for a record, saved in Salesforce Files, and can also save it to a file |

- Without the flag these tools are not listed, and a call to one is refused before it reaches Salesforce.
- `od_template_save` never overwrites blindly. Without `expectedStamp` it can only create a template; to change one, the client reads it with `od_template_get` and sends that stamp. If someone else saved in between, the save is refused.
- `od_publish` needs the stamp the save returned, so it publishes exactly the draft the client saved.
- `od_generate` writes a file only when given `out`, only inside the folder the server was started in, and never over an existing file. It waits up to 50 seconds for a queued generation (`timeoutSeconds`); after that the result has the generation Id and the last status, and the document appears in Files when it finishes.
- Saving and publishing need the Open Documents Admin permission set, as in Template Studio.

## Security

- The CLI asks `sf` for the instance URL and access token once per run and keeps the token in memory only.
- The token is sent only to the org's own https instance URL. It is never printed, logged or written to disk, and it is removed from every error message. A test checks this.
- `od mcp` keeps one session for as long as it runs and asks `sf` for a new one when Salesforce answers 401. Every message it writes is redacted in the same way.

## Tests

```sh
node --test "cli/test/*.test.mjs"
```

The tests stub `sf` and `fetch`, so they need no org. `npm run verify` runs them.
