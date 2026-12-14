# Open Documents

Open-source document generation for Salesforce. Design a template once, then generate PDFs from any record: from a button, a Flow, an Agentforce agent, a batch job or the REST API.

**Status:** feature-complete for a first release and installable as an unlocked package (0.2.0). Not yet on AppExchange; the managed package needs the `opendocs` namespace. Guides: [admin](docs/admin-guide.md), [user](docs/user-guide.md), [hosted renderer](docs/hosted.md), [Agentforce](docs/agentforce.md). Design: [architecture](docs/architecture.md). Performance: [benchmarks](docs/benchmarks.md).

## Why it's different

- **Renders inside Salesforce.** A WebAssembly layout engine runs in the user's browser, inside Lightning. Record data never goes to a third-party document service.
- **Fast.** In a sandbox, a 1-page quote goes from click to saved PDF in under 1 second. A 1,000-line, 74-page quote takes 1.6 seconds, of which rendering is 130 ms. Details in [docs/benchmarks.md](docs/benchmarks.md).
- **Takes on your org's brand.** The app uses only standard Lightning components, so it follows your org's theme. Templates use `{{$Brand.PrimaryColor}}`, `{{$Org.Name}}` and the rest, so documents pick up your theme colour, logo and company details without editing.
- **Brings your Word templates.** Import a .docx and its merge fields become tags, whether they were written as Word MERGEFIELDs, «chevrons», PDF Butler `[[!Field!]]` or Salesforce `{!Field}`.
- **Free and open.** The package source is Apache-2.0.

## How it works

Templates are HTML with merge tags, edited in Template Studio inside Salesforce. Apex reads the tags, builds the queries itself (in user mode, so sharing and field-level security apply), and merges the data into HTML. A renderer then turns that HTML into a PDF:

| Renderer   | Runs in                                         | Used for                                  | Data leaves the org            |
| ---------- | ----------------------------------------------- | ----------------------------------------- | ------------------------------ |
| In-browser | WebAssembly inside a Lightning web component    | Anything a user clicks (default)          | Never                          |
| Native     | Salesforce's built-in PDF renderer              | Flow, Agentforce, batch and API; fallback | Never                          |
| Hosted     | A stateless render service you host (`hosted/`) | Flow, batch and API at browser fidelity   | Merged HTML only, never stored |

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

- **Template Studio:** visual and code editors, a field picker that writes the tags for you, Word import with merge-field mapping, and a live preview against a real record, drawn by the same engine that makes the PDF. Draft, publish and versions.
- **Generate Document:** a record page component and quick action (Account, Contact, Opportunity and Case out of the box; works on any object). PDF or Word output, a first-page preview, step-by-step timings, the saved File, and an email composer.
- **Document packs:** several templates generated as one PDF.
- **Output:** PDF and Word (.docx); QR codes and Code 128 barcodes; running headers and footers with page numbers; Chinese, Japanese and Korean text.
- **Automation:** Flow and Agentforce actions (Generate Document, with optional email; Email Generated Document; Find Document Templates; Find Records by Name), [Flow recipes](docs/recipes.md) for record-triggered generation, e-signature hand-off and approval before sending, a batch class, and a REST endpoint (`POST /services/apexrest/opendocs/v1/generate`). An optional [Agentforce agent kit](docs/agentforce.md) is proven with live agent tests.
- **Setup wizard and metrics:** permissions, branding overrides, renderer settings and samples from the home page; every generation is logged with renderer, timings and outcome.
- **Five sample templates**, installed with one click: quote, proposal, account statement, letter, case summary.
- **[Hosted renderer](docs/hosted.md):** a small Node service on the same engine for full-fidelity automation (2,358 forty-four-page documents a minute on 4 workers).
- **[Open Documents Companion](docs/extension.md):** an optional browser extension that makes images for templates (screenshots, signatures, banners, QR codes, or AI images with your own provider key) and saves them to Salesforce Files.

## Repository layout

| Path             | What it is                                                             |
| ---------------- | ---------------------------------------------------------------------- |
| `force-app/`     | The Salesforce package: Apex, Lightning web components, objects, pages |
| `extension/`     | The Open Documents Companion browser extension                         |
| `hosted/`        | The hosted render service                                              |
| `agentforce/`    | Optional Agentforce agent kit                                          |
| `samples/`       | Sample templates, `samples.json`, example flows (`docs/recipes.md`)    |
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
