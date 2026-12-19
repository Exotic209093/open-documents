# Open Documents

Open-source document generation for Salesforce. Design a template once, then generate PDFs from any record: from a button, a Flow, an Agentforce agent, a batch job or the REST API.

**Status:** feature-complete for a first release and installable as an unlocked package (0.2.0). Not yet on AppExchange; the managed package needs the `opendocs` namespace. Guides: [admin](docs/admin-guide.md), [user](docs/user-guide.md), [hosted renderer](docs/hosted.md), [Agentforce](docs/agentforce.md), [migrating from Conga Composer](docs/migrating-from-conga.md), [migrating from S-Docs](docs/migrating-from-sdocs.md). Design: [architecture](docs/architecture.md). Performance: [benchmarks](docs/benchmarks.md).

## See it

![The Generate Document card on a demo opportunity: the Opportunity Quote template is selected, a first-page preview of the quote is shown, the merge, render and save steps took 96 ms, 31 ms and 758 ms for a total of 1.1 seconds, and the saved PDF has Preview, Download and Email buttons. The generated documents list on the right shows three quotes with their renderer and time.](docs/images/generate-document.png)

_Generate Document on an `[OD Demo]` opportunity: pick a template, see the first page, then generate. Every step is timed, and the PDF is saved to the record._

<table>
  <tr>
    <td width="64%" valign="top">
      <a href="docs/images/template-studio.png"><img src="docs/images/template-studio.png" width="100%" alt="Template Studio with the Opportunity Quote open in the visual editor. The field list is on the left, the template's merge tags are in the middle, and a live preview of the quote for a demo opportunity is on the right, with query, merge and render times."></a>
      <br><sub><b>Template Studio:</b> field picker, visual and code editors, and a live preview drawn by the same engine that makes the PDF.</sub>
    </td>
    <td width="36%" valign="top">
      <a href="docs/images/quote-pdf-page-1.png"><img src="docs/images/quote-pdf-page-1.png" width="100%" alt="First page of the generated quote PDF: a Quote heading with the date, validity and status, prepared-for and from addresses, a table of five demo products with quantities, unit prices and amounts, a total of £57,552.50, and numbered terms."></a>
      <br><sub><b>The PDF:</b> page 1 of the sample Opportunity Quote, as saved.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/home-setup-and-metrics.png"><img src="docs/images/home-setup-and-metrics.png" width="100%" alt="The Open Documents home page: the Set up Open Documents card open at the branding step, with the render engine load time and setup progress in its header, then usage for the last 30 days (11 documents, median 553 ms, p95 1.5 seconds) split by renderer and status, and the five slowest generations."></a>
      <br><sub><b>Home:</b> the setup card and generation metrics.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/word-import-mapping.png"><img src="docs/images/word-import-mapping.png" width="100%" alt="The Import Word dialog for order-confirmation.docx: 8 merge fields found, written as Word MERGEFIELDs, chevrons, PDF Butler [[!Amount!]] and Salesforce {!Opportunity.Name} styles, each mapped to a Salesforce field. One field with no match is kept as typed."></a>
      <br><sub><b>Word import:</b> MERGEFIELDs, «chevrons», <code>[[!Field!]]</code> and <code>{!Field}</code> become tags, with a mapping you can change.</sub>
    </td>
  </tr>
</table>

Screenshots are from a scratch org with the demo data (`scripts/seed/seed-demo-data.apex`) and the sample templates.

## Why it's different

- **Renders inside Salesforce.** A WebAssembly layout engine runs in the user's browser, inside Lightning. On the default paths, record data never goes to a third-party document service; the [hosted renderer](docs/hosted.md) is opt-in.
- **Fast.** In a sandbox, a 1-page quote goes from click to saved PDF in under 1 second. A 1,000-line, 74-page quote takes 1.6 seconds, of which rendering is 130 ms. See [Performance](#performance).
- **Takes on your org's brand.** The app uses only standard Lightning components, so it follows your org's theme. Templates use `{{$Brand.PrimaryColor}}`, `{{$Org.Name}}` and the rest, so documents pick up your theme colour, logo and company details without editing.
- **Brings your Word templates.** Import a .docx and its merge fields become tags, whether they were written as Word MERGEFIELDs, «chevrons», PDF Butler `[[!Field!]]` or Salesforce `{!Field}`.
- **Free and open.** The package source is Apache-2.0.

## Performance

Measured on 13 December 2026 in a Developer sandbox (unless noted), with the `Opportunity Quote` sample and the demo data. Method, scripts and raw results: [docs/benchmarks.md](docs/benchmarks.md).

![Bar chart of click to saved PDF in seconds. Open Documents: 0.98 s for a 1-page quote and 1.41 s for a 12-page quote, measured. Conga Composer: 10 to 20 s for a proposal, from a reviewer report.](docs/images/click-to-pdf-chart.svg)

_Open Documents: median of 5 runs, in-browser renderer. Conga Composer: a community-reported figure, not a vendor figure ([competitors.md](docs/competitors.md), source S12)._

**Click to saved PDF, in the browser** (headless Chromium, median of 3 runs after 1 warm-up):

| Quote       | Pages | Click to saved PDF | Merge (Apex) | Render (browser) | Save (File) |
| ----------- | ----- | ------------------ | ------------ | ---------------- | ----------- |
| 1 line      | 1     | 1.02 s             | 73 ms        | 6 ms             | 639 ms      |
| 25 lines    | 3     | 0.89 s             | 72 ms        | 11 ms            | 776 ms      |
| 200 lines   | 16    | 0.90 s             | 169 ms       | 32 ms            | 766 ms      |
| 1,000 lines | 74    | 1.55 s             | 682 ms       | 133 ms           | 1,176 ms    |

5,000 lines (scratch org): 359 pages and a 2.45 MB PDF in 3.6 s, of which rendering is 664 ms.

**Native renderer, server-side end to end** (merge, render, save the File, log the generation; median of 3):

| Quote       | Wall time | CPU      |
| ----------- | --------- | -------- |
| 1 line      | 0.80 s    | 230 ms   |
| 25 lines    | 0.68 s    | 316 ms   |
| 200 lines   | 0.85 s    | 510 ms   |
| 1,000 lines | 2.34 s    | 1,865 ms |

**Bulk:**

| Run                                                | Open Documents                                                                                      | For comparison                                                                                   |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Native batch, 1,000 Contact letters                | **200 a minute**: 1,000 in 300 s, 0 errors, one `ODBatchGenerate` job                               | Salesforce Document Generation: about 42 a minute (5 a minute in sandboxes), its published limit |
| Hosted render service, 44-page (1,000-line) quotes | **2,358 a minute** at 4 concurrent requests. Render service only, on a local machine with 4 workers | n/p                                                                                              |
| Consolidated output, 200 Contact letters (native)  | **One 200-page PDF in 0.9 s**, or a ZIP of 200 PDFs; whole run about 90 s, 0 errors                 | Conga Batch: 200 records consolidated                                                            |

**Large documents** (in the browser, through the upload bridge): a 61.6 MB PDF saves and opens; a 40 MB PDF takes 22.2 s median click to saved PDF (p95 26.1 s) and peaks at 1.1 GB of tab memory.

**Engine:** 4.97 MB on first use (engine 4.52 MB, fonts 0.46 MB; on-disk size, 15 December 2026), then cached by the browser. That is just under the 5 MB target. It starts in 300–750 ms cold and 180–260 ms warm.

[Open performance work](https://github.com/Exotic209093/open-documents/issues?q=is%3Aopen+label%3Aperformance)

## How it compares

Open Documents' measured results against the best competitor figure we could find, from the vendor or, where marked, a reviewer. Most vendors publish no performance figures at all.

| Metric                   | Open Documents (measured)                                                                                                | Best published competitor figure                                                                         | Where we stand                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Click-to-PDF latency     | 0.98 s for 1 page (p95 1.40 s); 1.41 s for 12 pages (p95 1.50 s)                                                         | Conga Composer: 10 to 20 s for a proposal (**reviewer report**, not a vendor figure)                     | Ahead                                                         |
| Bulk throughput          | 200 a minute (native batch)                                                                                              | Salesforce Document Generation: about 42 a minute, 5 in sandboxes (vendor limit)                         | Ahead                                                         |
| Max line items           | 5,000 tested (359 pages)                                                                                                 | Conga Composer 8: 5,000 rows per report (vendor, read from a search excerpt)                             | Level                                                         |
| Max document size        | 61.6 MB saved and opened in the browser; 40 MB in 22 s median, with 1.1 GB peak tab memory                               | Conga Composer 8: 40 MB aggregate output (vendor, read from a search excerpt)                            | Ahead                                                         |
| Consolidated bulk output | 200 of 200 records in one combined PDF (0.9 s) or ZIP; 500 tested                                                        | Conga Batch: 200 records consolidated; PDF Butler: 1,000 per merged PDF or ZIP (vendor, search excerpts) | Level with Conga; behind PDF Butler's 1,000                   |
| Engine download          | 4.97 MB on first use, cached after that                                                                                  | Only Salesforce's Omnistudio client-side generation also renders in the browser; its size is n/p         | n/a                                                           |
| Data that leaves the org | 0 bytes, measured with a network capture (in-browser) and 0 callouts (native). Hosted renderer, opt-in: merged HTML only | S-Docs and Salesforce: none. PDF Butler: merged data, in memory. Conga, SmartCOMM: vendor cloud          | Ahead of the cloud services; level with S-Docs and Salesforce |

| Feature            | Open Documents                                                | Conga Composer                               | PDF Butler                      | S-Docs                                  | Salesforce Document Generation                                    | SmartCOMM                                                                 |
| ------------------ | ------------------------------------------------------------- | -------------------------------------------- | ------------------------------- | --------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Renders in the org | ✓ browser or Salesforce; hosted opt-in                        | ✗ Conga's cloud (our reading)                | ✗ PDF Butler service, in memory | ✓ in the org                            | ✓ Salesforce's servers                                            | ✗ Smart Communications' cloud                                             |
| Output formats     | PDF, Word                                                     | PDF, Word, Excel, PowerPoint, email          | PDF, Word, Excel                | PDF, Word, Excel, PowerPoint, email     | PDF, Word, PowerPoint                                             | PDF, HTML email, SMS (more in the core engine)                            |
| Template format    | HTML and CSS; Word import                                     | Word, Excel, PowerPoint, PDF                 | Word                            | HTML editor, or Word, PowerPoint, Excel | Word, PowerPoint                                                  | Browser designer                                                          |
| Flow               | ✓                                                             | ✓ (Conga Trigger, an add-on)                 | ✓                               | n/p                                     | ✓                                                                 | partial (Process Flows, 2019 brief)                                       |
| Agentforce         | ✓ actions and an agent kit                                    | n/p                                          | partial (an AI agent is listed) | n/p                                     | n/p                                                               | n/p                                                                       |
| Batch              | ✓                                                             | ✓ (Conga Batch, an add-on)                   | ✓ BULK Butler                   | ✓ S-Docs Jobs                           | ✓                                                                 | ✓                                                                         |
| API                | ✓ REST                                                        | ✓ REST                                       | n/p                             | n/p                                     | ✓ Apex                                                            | ✓                                                                         |
| E-signature        | partial: Flow recipe hands the file to DocuSign or Adobe Sign | ✓ Conga Sign, separate                       | ✓ SIGN Butler, separate         | ✓ separate edition                      | n/p                                                               | ✓ DocuSign and Adobe Sign                                                 |
| Price              | Free, Apache-2.0                                              | Not published; $6–35 a user a month reported | $14 a user a month (reported)   | From $25 a user a month                 | $0 with Revenue Cloud, Contracts or Industries; metered otherwise | Not published; $25–50 a user a month listed, platform from $35,000 a year |

n/p: not published, or not found in the sources read. It does not mean the feature is missing.

Competitor figures were read from public sources on 12–14 December 2026 and may have changed. Sources and method: [docs/competitors.md](docs/competitors.md) and [docs/benchmarks.md](docs/benchmarks.md).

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

The full tag language is in [docs/contracts.md](docs/contracts.md). Agents that write templates can start with the one-page [agent guide](docs/agent-guide.md): tags, helpers, rules and the authoring workflow. An MCP client such as Claude Code can connect to the [MCP server](docs/mcp.md) to look up fields and to check, preview, save and generate templates.

## What's in the package

- **Template Studio:** visual and code editors, a field picker that writes the tags for you, Word import with merge-field mapping, and a live preview against a real record, drawn by the same engine that makes the PDF. Draft, publish and versions.
- **Generate Document:** a record page component and quick action (Account, Contact, Opportunity and Case out of the box; works on any object). PDF or Word output, a first-page preview, step-by-step timings, the saved File, and an email composer.
- **Document packs:** several templates generated as one PDF.
- **Output:** PDF and Word (.docx); QR codes and Code 128 barcodes; running headers and footers with page numbers; Chinese, Japanese and Korean text.
- **Automation:** Flow and Agentforce actions (Generate Document, with optional email; Email Generated Document; Find Document Templates; Find Records by Name; Describe Fields for Template and Validate Document Template for drafting templates), [Flow recipes](docs/recipes.md) for record-triggered generation, e-signature hand-off, approval before sending and scheduled monthly statements, a batch class, and a REST endpoint (`POST /services/apexrest/opendocs/v1/generate`). An optional [Agentforce agent kit](docs/agentforce.md) is proven with live agent tests.
- **Setup wizard, settings and metrics:** permissions and samples from the setup card, and branding, renderer, email and retention settings on the Settings tab of the home page; every generation is logged with renderer, timings and outcome.
- **Eleven sample templates and one reusable content block**, installed with one click: quote, proposal (as HTML and as a Word template), order confirmation, invoice, account statement, letter, landscape certificate, mutual NDA, project brief, case summary.
- **[Hosted renderer](docs/hosted.md):** a small Node service on the same engine for full-fidelity automation (2,358 forty-four-page documents a minute on 4 workers).
- **[Open Documents Companion](docs/extension.md):** an optional browser extension that makes images for templates (screenshots, signatures, banners, QR codes, or AI images with your own provider key) and saves them to Salesforce Files.

## Where things are

In the **Open Documents** app:

- **Admins.** **Home** has setup, recent activity and a link to the dashboard. **Template Studio** is where you build, preview and publish templates. **Document Generations** is the log of every document, with Failed and Running or queued list views. **Document Packs** holds documents made from several templates.
- **Users.** The **Generate Document** card on Account, Contact, Opportunity and Case pages, or the **Generate Document** quick action on page layouts. Flows use the **Generate Document** screen component. The **Generate Documents** list button generates for many records at once.

Every page above can be opened from a link. [Navigation and deep links](docs/contracts.md#navigation-and-deep-links) lists the URLs, for example `/lightning/n/OD_Template_Studio?c__new=1&c__object=Opportunity` for a new Opportunity template.

## Repository layout

| Path             | What it is                                                             |
| ---------------- | ---------------------------------------------------------------------- |
| `force-app/`     | The Salesforce package: Apex, Lightning web components, objects, pages |
| `extension/`     | The Open Documents Companion browser extension                         |
| `cli/`           | The `od` command-line tool for agents and developers                   |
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

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md). AI tools: [llms.txt](llms.txt) lists the docs worth reading first.

## Licence

[Apache-2.0](LICENSE), except `vendor/docify/` and the compiled engine files it lists.
