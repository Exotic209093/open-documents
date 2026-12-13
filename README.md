# Open Documents

Open-source document generation for Salesforce. Design a template once, then generate PDFs from any record: from a button, a Flow, an Agentforce agent, a batch job or the REST API.

**Status:** working end to end in a sandbox: template design, generation from record pages, history, automation and usage metrics. Not yet on AppExchange. See [docs/architecture.md](docs/architecture.md) for the design and [docs/benchmarks.md](docs/benchmarks.md) for measured performance.

## Why it's different

- **Renders inside Salesforce.** A WebAssembly layout engine runs in the user's browser, inside Lightning. Record data never goes to a third-party document service.
- **Fast.** In a sandbox, a 1-page quote goes from click to saved PDF in under 1 second. A 1,000-line, 74-page quote takes 1.6 seconds, of which rendering is 130 ms. Details in [docs/benchmarks.md](docs/benchmarks.md).
- **Takes on your org's brand.** The app uses only standard Lightning components, so it follows your org's theme. Templates use `{{$Brand.PrimaryColor}}`, `{{$Org.Name}}` and the rest, so documents pick up your theme colour, logo and company details without editing.
- **Free and open.** The package source is Apache-2.0.

## How it works

Templates are HTML with merge tags, edited in Template Studio inside Salesforce. Apex reads the tags, builds the queries itself (in user mode, so sharing and field-level security apply), and merges the data into HTML. A renderer then turns that HTML into a PDF:

| Renderer   | Runs in                                           | Used for                                  | Data leaves the org            |
| ---------- | ------------------------------------------------- | ----------------------------------------- | ------------------------------ |
| In-browser | WebAssembly inside a Lightning web component      | Anything a user clicks (default)          | Never                          |
| Native     | Salesforce's built-in PDF renderer                | Flow, Agentforce, batch and API; fallback | Never                          |
| Hosted     | A stateless render service you or a provider host | Planned: automation at full fidelity      | Merged HTML only, never stored |

```handlebars
<div class="od-header">{{$Org.Name}}</div>
<h1 style="color: {{$Brand.PrimaryColor}}">Quote for {{Account.Name}}</h1>
{{#each OpportunityLineItems}}
  <p>{{@number}}. {{Product2.Name}}: {{Quantity}} × {{currency UnitPrice}}</p>
{{/each}}
<p>Total: {{currency (sum OpportunityLineItems "TotalPrice")}}</p>
<div class="od-footer">Page
  <span class="od-page"></span>
  of
  <span class="od-pages"></span></div>
```

The full tag language is in [docs/contracts.md](docs/contracts.md).

## What's in the package

- **Template Studio:** visual and code editors, a field picker that writes the tags for you, and a live preview against a real record, drawn by the same engine that makes the PDF. Draft, publish and versions.
- **Generate Document:** a record page component and quick action for Account, Contact, Opportunity and Case (it works on any object). It shows a preview, step-by-step timings, and the saved File.
- **Automation:**
  - Flow and Agentforce actions: Generate Document, Find Document Templates.
  - A batch class.
  - A REST endpoint: `POST /services/apexrest/opendocs/v1/generate`.
- **History and metrics:** every generation is logged with renderer, timings and outcome. The home page shows a getting-started checklist and usage metrics.
- **Five sample templates**, installed with one click: quote, proposal, account statement, letter, case summary.
- **[Open Documents Companion](docs/extension.md):** an optional browser extension. It makes images for templates (screenshots, signatures, banners, QR codes, or AI images with your own provider key) and saves them to Salesforce Files.

## Repository layout

| Path             | What it is                                                             |
| ---------------- | ---------------------------------------------------------------------- |
| `force-app/`     | The Salesforce package: Apex, Lightning web components, objects, pages |
| `extension/`     | The Open Documents Companion browser extension                         |
| `samples/`       | Sample templates (HTML and CSS) and the generated `samples.json`       |
| `scripts/`       | Demo data, benchmarks and build scripts                                |
| `vendor/docify/` | Licence and version of the compiled render engine                      |
| `config/`        | Scratch org definition                                                 |
| `docs/`          | Architecture, contracts, benchmarks, competitor research, extension    |

## Try it

You need the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli) and a Dev Hub.

```sh
sf org create scratch --definition-file config/project-scratch-def.json --alias od-dev --target-dev-hub <your-dev-hub> --duration-days 7
sf project deploy start --source-dir force-app --target-org od-dev
sf org assign permset --name Open_Documents_Admin --target-org od-dev
sf apex run --file scripts/seed/seed-demo-data.apex --target-org od-dev
sf org open --target-org od-dev --path /lightning/app/c__Open_Documents
```

On the Open Documents home page, click **Install sample templates**, open one of the `[OD Demo]` opportunities, pick a template and click **Generate PDF**.

## The render engine

The in-browser renderer uses Docify, a Rust HTML and CSS layout engine. It ships as a compiled WebAssembly binary with [its own free licence](vendor/docify/LICENSE). Everything else here is Apache-2.0.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md).

## Licence

[Apache-2.0](LICENSE), except `vendor/docify/` and the compiled engine files it lists.
