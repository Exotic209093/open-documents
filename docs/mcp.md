# Open Documents MCP server

`od mcp` lets an AI assistant work with your Open Documents templates: look up fields, check and preview a template against a real record and, if you allow it, save, publish and generate. It is a [Model Context Protocol](https://modelcontextprotocol.io) server that an MCP client such as Claude Code starts on your machine. It is part of the [`od` command-line tool](../cli/README.md).

## Set up

You need:

- Node 24 and the Salesforce CLI, logged in to the org: `sf org login web --alias my-org`.
- This repository on your machine. The server is `cli/bin/od.mjs`; it has no dependencies, so there is nothing to install or build.
- Open Documents installed in the org, and the **Open Documents User** permission set for your user (or **Open Documents Admin** to save and publish templates).

Check the login before you connect a client:

```sh
node cli/bin/od.mjs whoami --target-org my-org
```

### Claude Code

Add a `.mcp.json` file to the folder you start Claude Code in:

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

Or let Claude Code write the same file:

```sh
claude mcp add --scope project open-documents -- node cli/bin/od.mjs mcp --target-org my-org
```

`cli/bin/od.mjs` is relative to that folder. If you work somewhere else, give the full path to `od.mjs`. Start Claude Code, approve the server when it asks, and run `/mcp`: `open-documents` should show as connected with six tools.

`--target-org` is required. There is no default org, so the assistant never works in the wrong one by accident. To use two orgs, add two servers with different names.

### Other clients

Any client that can start a stdio server works. Give it the command `node` with the arguments `<path>/cli/bin/od.mjs mcp --target-org my-org`.

## Tools

Without `--allow-write` the server only reads. It serves six tools:

| Tool              | What it does                                                                  |
| ----------------- | ----------------------------------------------------------------------------- |
| `od_grammar`      | Lists the helpers, blocks, loop variables and globals of the tag language     |
| `od_describe`     | Lists the fields, lookups and child relationships of an object or path        |
| `od_templates`    | Lists the templates you can see, optionally for one object                    |
| `od_template_get` | Reads a template's settings and the HTML, CSS and stamp of its draft          |
| `od_lint`         | Checks HTML and CSS without saving                                            |
| `od_preview`      | Merges unsaved HTML or a published template with one record; nothing is saved |

No tool searches for records. Give the assistant the record Id, which is in the record's URL (`006…` for an opportunity).

### What `--allow-write` enables

Add `--allow-write` to the arguments, after the org alias, to let the assistant change things:

```json
"args": ["cli/bin/od.mjs", "mcp", "--target-org", "my-org", "--allow-write"]
```

That adds three tools:

| Tool               | What it does                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `od_template_save` | Saves a template's draft, or creates the template when the name is new                       |
| `od_publish`       | Publishes the saved draft, so new documents use it                                           |
| `od_generate`      | Generates a document for a record, saved in Salesforce Files, and can also save it to a file |

The limits are the same with any client:

- Without the flag the three tools are not listed, and a call to one is refused before it reaches Salesforce.
- A save cannot overwrite work the assistant has not read. To change a template it reads it first; if someone else saved in between, the save is refused.
- Saving a draft does not change the documents people generate. Only `od_publish` does, and it publishes exactly the draft that was saved.
- `od_generate` attaches the document to the record and logs the generation, as the **Generate Document** button does. It writes a local file only when asked, only inside the folder the server was started in, and never over an existing file.
- Saving and publishing need the Open Documents Admin permission set, as in Template Studio.

Start with the read-only server. Add the flag when you want the assistant to save its work, and prefer a sandbox or scratch org while you learn what it does.

## Where your data goes

- The server runs on your machine and talks only to your org, over https, as your `sf` user. It sees what you can see and nothing more. There is no Open Documents service in between and no telemetry.
- It asks `sf` for a session and keeps the access token in memory. The token is never printed, logged or written to disk, and it is removed from every message the server writes.
- Tool results go to the MCP client, and the client sends them to the AI model it uses. `od_template_get` returns template source; `od_preview` returns record data merged into the document. Connect only a client and a model you trust with that data, and preview with a test record if the real ones are sensitive.
- Nothing is stored outside Salesforce unless you ask `od_generate` for a file.

## Sample prompts

Each prompt below was run once with Claude Code against a scratch org with the sample templates installed. The tools are the ones the assistant chose in that run; another run or client may pick differently. `006…` stands for a record Id.

### Read-only

1. **See what there is.** "Which Open Documents templates can I use for opportunities? Tell me what the Opportunity Quote one prints."
   Tools: `od_templates`, `od_template_get`.
2. **Find the fields for a table.** "I want a table of an opportunity's products in a template. Which fields can I merge for the product name, product code, quantity, unit price and line total, and what does the loop look like?"
   Tools: `od_describe`, `od_grammar`, `od_lint`.
3. **Preview a record.** "Preview the Opportunity Quote template for opportunity 006…. What is the total, and is anything missing or wrong?"
   Tools: `od_templates`, `od_preview`, `od_template_get`.
4. **Find why a field is blank.** "On the Opportunity Quote for opportunity 006… there is no phone number under "From". Find out why and tell me what to change."
   Tools: `od_templates`, `od_template_get`, `od_preview`, `od_describe`. The assistant previews a few tags against the record to see which values are empty.
5. **Review a template.** "Check the Opportunity Quote template for errors and for anything the native renderer cannot draw."
   Tools: `od_templates`, `od_template_get`, `od_lint`, `od_grammar`, `od_describe`.

### With `--allow-write`

6. **Create a template from a Word file.** "quote.docx in this folder is our quote in Word. Turn it into an Open Documents template for Opportunity called "Service Quote": keep the wording, replace the placeholders in square brackets with real fields, check it, preview it for opportunity 006… and save it as a draft. Do not publish it."
   Tools: `od_describe`, `od_grammar`, `od_templates`, `od_template_get`, `od_lint`, `od_preview`, `od_template_save`.
7. **Add a line-item table.** "Add a line-item table to the Service Quote draft: product, quantity, unit price and line total, with a grand total under it. Preview it for opportunity 006… before you save."
   Tools: `od_template_get`, `od_describe`, `od_grammar`, `od_lint`, `od_preview`, `od_template_save`.
8. **Publish and generate for a record.** "Publish Service Quote, then generate it for opportunity 006… and save the PDF here as service-quote.pdf."
   Tools: `od_template_get`, `od_publish`, `od_generate`.

Notes:

- The server does not read Word files; the client does. Claude Code unpacked the `.docx` with `unzip` and carried over the wording and headings, not the layout. To keep the layout, use Word import in Template Studio.
- Ask for a preview before a save, and for a draft before a publish, as prompts 6 and 7 do. You then see the merged document while nothing people use has changed.
- For the tag language itself, point the assistant at the [agent guide](agent-guide.md).

## If something goes wrong

| What you see                                       | What to do                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| The server does not connect                        | Run the `whoami` command above. If it fails, log in again with `sf org login web --alias my-org`.     |
| `… changes data and this server is read-only`      | The assistant tried a write tool. Add `--allow-write` and restart the client if you want to allow it. |
| `… already exists and was not changed`             | The assistant tried to create a template whose name is taken. Ask it to read the template first.      |
| `… now points at another org. Start od mcp again.` | The alias was pointed at a different org while the server ran. Restart the client.                    |
| A save or publish is refused for lack of access    | Your user needs the Open Documents Admin permission set.                                              |

The full tool arguments and error rules are in [contracts.md](contracts.md#mcp-server).
