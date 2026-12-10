# Architecture

Status: draft, December 2026. Decisions marked **Decided** are settled. Everything else is open to change.

## Goals

- Generate PDFs from Salesforce records with layout quality close to a modern browser.
- Render inside Salesforce wherever possible, so customer data stays in the org.
- Use a hosted renderer only for work Salesforce can't do itself, and let anyone self-host it.
- Distribute as a free managed package on AppExchange. The source stays here under Apache-2.0.

## Template format

**Decided:** HTML is the template format.

- Templates are HTML and CSS with Handlebars-style merge tags.
- The Template Studio has a visual mode and a code mode, both with live preview.
- Word (.docx) is an import format only. The browser converts an uploaded file to HTML once, when the template is saved. The original file is kept on the template version, so it can be re-imported when the converter improves.

Why not Word as the base: rendering DOCX needs a full Word layout engine. Salesforce has none, and one can't run in the browser at a reasonable size. Every document would then go through a hosted service. Merge tags in DOCX are also unreliable, because Word splits typed text across several XML runs.

## Merge

**Decided:** merge happens once, in Apex, for every renderer.

1. The **data resolver** runs the template's query tree (root record, parents, child lists) in user mode, so sharing and field-level security apply.
2. The **merge engine** fills the template's tags from that data and produces HTML.
3. A **renderer** turns the HTML into a PDF.

Supported tags (initial set):

| Tag | Meaning |
|---|---|
| `{{Field}}`, `{{Parent.Field}}` | Field value, HTML-escaped |
| `{{#each ChildRelationship}}…{{/each}}` | Repeat for each child record |
| `{{#if Field}}…{{else}}…{{/if}}` | Conditional section |
| `{{format Field "pattern"}}` | Date and number formatting |
| `{{currency Field}}` | Currency in the record's or the org's currency |

## Renderers

| | Native | In-browser | Hosted |
|---|---|---|---|
| Engine | Salesforce PDF rendering (Visualforce `renderAs="pdf"`, `Blob.toPdf`) | WebAssembly module in a static resource | Stateless HTTP service in a container |
| Triggers | All | Button and quick action only | All |
| CSS support | CSS 2.1: no flexbox, grid or modern fonts | Modern CSS | Modern CSS |
| Data leaves the org | Never | Never | Merged HTML, over HTTPS, never stored |
| Role | Fallback | Default for user clicks | Optional, for automation |

### Selection order

1. A user is present (button, quick action): **in-browser**.
2. No user (Flow, batch, API) and a hosted renderer is connected: **hosted**.
3. Otherwise: **native**. If the template uses CSS the native renderer can't draw, the admin sees a warning.

## Package objects

| Object | Purpose |
|---|---|
| `Template__c` | One document design: root object, preferred renderer, page size, margins, file name pattern, active version |
| `Template_Version__c` | Immutable snapshot: HTML, CSS, query tree (JSON), source .docx if imported |
| `Generation__c` | Audit and async job state: template version, record, renderer used, status, duration, error, output file |
| `Settings__mdt` | Org-wide settings: hosted renderer on or off, Named Credential, fallback rules |

Output is saved as a Salesforce File (`ContentVersion`) linked to the record.

Two permission sets: **Template Admin** and **Document User**.

## Hosted renderer

- Stateless: nothing is written to disk and request bodies are never logged.
- Called through a Named Credential with an External Credential (API key or JWT).
- Rate-limited per org.
- Shipped as one container image. Run it yourself, or point the package at a hosted instance.

## Phases

| Phase | Scope |
|---|---|
| 0 | Spikes: WebAssembly in an LWC under Lightning Web Security; zipped static resource size limits; which Apex contexts can call native PDF rendering |
| 1 | Template objects, data resolver, merge engine with tests, in-browser rendering with native fallback, Template Studio, output to Files |
| 2 | Flow action, batch generation, REST resource, hosted renderer and setup wizard, email delivery, Word import |
| 3 | AppExchange: namespace, managed 2GP, Code Analyzer clean, security review |
| 4 | DOCX output, images from Files, barcodes and QR codes, document packs |

## Open questions

- Which render engine backs the in-browser and hosted renderers.
- Namespace prefix (needed before the first managed package version).
- Whether a public hosted renderer is offered, and on what terms.
