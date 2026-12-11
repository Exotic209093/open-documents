# Open Documents

Open-source document generation for Salesforce. Design a template once, then generate PDFs from any record: from a button, a Flow, a batch job or the REST API.

**Status:** design stage. Nothing is installable yet. See [docs/architecture.md](docs/architecture.md) for the plan.

## How it works

Templates are HTML with merge tags, edited inside Salesforce. Apex merges record data into the template once. One of three renderers then turns the merged HTML into a PDF:

| Renderer   | Runs in                                           | Used for                             | Data leaves the org            |
| ---------- | ------------------------------------------------- | ------------------------------------ | ------------------------------ |
| Native     | Salesforce's built-in PDF renderer                | Fallback for simple layouts          | Never                          |
| In-browser | WebAssembly inside a Lightning web component      | Anything a user clicks               | Never                          |
| Hosted     | A stateless render service you or a provider host | Flow, batch and API at full fidelity | Merged HTML only, never stored |

The package picks the best renderer the current context allows. The hosted renderer is optional.

The in-browser and hosted renderers use the Docify engine. It is included as a compiled binary with its own free licence; see [docs/architecture.md](docs/architecture.md#render-engine).

```handlebars
<h1>Quote for {{Account.Name}}</h1>
{{#each OpportunityLineItems}}
  <p>{{Product2.Name}}: {{Quantity}} × {{currency UnitPrice}}</p>
{{/each}}
```

Word (.docx) files can be imported as templates in a later phase. They are converted to HTML once, when the template is saved.

## Repository layout

| Path         | What it is                                                              |
| ------------ | ----------------------------------------------------------------------- |
| `force-app/` | The Salesforce package source (Apex, Lightning web components, objects) |
| `config/`    | Scratch org definition                                                  |
| `docs/`      | Architecture and design notes                                           |

The hosted render service and the WebAssembly build will be added as their own top-level folders.

## Development

You need the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli) and a Dev Hub.

```sh
sf org create scratch --definition-file config/project-scratch-def.json --alias od-dev --target-dev-hub <your-dev-hub> --duration-days 7
sf project deploy start --target-org od-dev
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[Apache-2.0](LICENSE)
