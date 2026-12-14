# Architecture

Status: draft, December 2026. Decisions marked **Decided** are settled. Everything else is open to change.

## Goals

- Generate PDFs from Salesforce records with layout quality close to a modern browser.
- Render inside Salesforce wherever possible, so customer data stays in the org.
- Use a hosted renderer only for work Salesforce can't do itself, and let anyone self-host it.
- Distribute as a free managed package on AppExchange. The package source stays here under Apache-2.0. The render engine is a prebuilt binary with its own licence (see [Render engine](#render-engine)).

## Non-goals

- **Excel and PowerPoint output.** **Decided** (14 December 2026): out of scope for now. Output formats come from the Docify engine, which only the maintainer updates; PDF and DOCX are supported. Revisit if users ask for it.
- **Data from outside the org.** **Decided** (14 December 2026): templates read only the org's own records, through the query plan, in user mode with CRUD and FLS. Merging external sources into one document (as Conga Composer does) is not planned; bring the data into Salesforce first.
- **Built-in e-signature.** **Decided** (14 December 2026): hand the generated file to DocuSign or Adobe Sign from Flow instead (see the [e-signature recipe](recipes.md#send-the-generated-file-for-e-signature)).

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

| Tag                                     | Meaning                                        |
| --------------------------------------- | ---------------------------------------------- |
| `{{Field}}`, `{{Parent.Field}}`         | Field value, HTML-escaped                      |
| `{{#each ChildRelationship}}…{{/each}}` | Repeat for each child record                   |
| `{{#if Field}}…{{else}}…{{/if}}`        | Conditional section                            |
| `{{format Field "pattern"}}`            | Date and number formatting                     |
| `{{currency Field}}`                    | Currency in the record's or the org's currency |

## Renderers

|                     | Native                                                                | In-browser                              | Hosted                                |
| ------------------- | --------------------------------------------------------------------- | --------------------------------------- | ------------------------------------- |
| Engine              | Salesforce PDF rendering (Visualforce `renderAs="pdf"`, `Blob.toPdf`) | WebAssembly module in a static resource | Stateless HTTP service in a container |
| Triggers            | All                                                                   | Button, quick action and screen flow    | All                                   |
| CSS support         | CSS 2.1: no flexbox, grid or modern fonts                             | Modern CSS                              | Modern CSS                            |
| Data leaves the org | Never                                                                 | Never                                   | Merged HTML, over HTTPS, never stored |
| Role                | Fallback                                                              | Default for user clicks                 | Optional, for automation              |

### Render engine

**Decided:** the in-browser and hosted renderers both use Docify, a Rust HTML and CSS layout engine by the same author.

- Docify's source is not public. This repository contains only compiled builds: the WebAssembly module for the in-browser renderer and, later, the hosted renderer's container image.
- The binaries live under `vendor/docify/` with their own licence file. They are free to use and redistribute with Open Documents. They are not covered by Apache-2.0.
- Everything else in this repository, including the code that loads and calls the engine, is Apache-2.0.
- Because both renderers use the same engine, a template looks the same whether it was generated from a button or from a Flow.

### Selection order

1. A user is present (button, quick action, screen flow): **in-browser**.
2. No user (Flow, batch, API) and a hosted renderer is connected: **hosted**.
3. Otherwise: **native**. If the template uses CSS the native renderer can't draw, the admin sees a warning.

### Native renderer contexts

Answers [issue #3](https://github.com/Exotic209093/open-documents/issues/3): which Apex contexts can call the native renderer. `ODNativeRenderer` uses `Blob.toPdf(html)`. It needs no Visualforce page.

Measured in a Developer Edition scratch org (API 68.0, December 2026). Each run rendered a real template and saved the PDF as a File:

| Context                                                 | Works | Notes                                                     |
| ------------------------------------------------------- | ----- | --------------------------------------------------------- |
| Synchronous Apex (button, `@AuraEnabled`, anonymous)    | Yes   |                                                           |
| After DML in the same transaction                       | Yes   | Unlike callouts, `Blob.toPdf` doesn't need a commit first |
| Apex trigger (`before update`)                          | Yes   |                                                           |
| Record-triggered Flow, after save, run immediately      | Yes   | Through the Generate Document action                      |
| Record-triggered Flow, asynchronous path                | Yes   |                                                           |
| Autolaunched Flow (called through the REST actions API) | Yes   |                                                           |
| Queueable (`ODGenerationJob`)                           | Yes   |                                                           |
| Batch Apex (`ODBatchGenerate`)                          | Yes   |                                                           |
| `@future`                                               | Yes   |                                                           |
| Apex REST (`/opendocs/v1/generate`)                     | Yes   |                                                           |
| Apex tests                                              | Yes   | Returns a real PDF                                        |

Costs and limits:

- The first `Blob.toPdf` call in a transaction costs about 500 ms CPU (engine warm-up). Later calls cost about 10 ms CPU for a one-page document. A 12-page, 150-line quote rendered in about 400 ms CPU; a 1,000-line quote in 400-600 ms CPU.
- CPU time counts against the transaction. `ODGenerationService` renders while CPU stays under 70% of the limit and heap under 60%, then saves the rest as Queued generations for `ODGenerationJob`.
- The engine supports running headers and footers (`position: running()`, `@page` margin boxes) and `counter(page)` / `counter(pages)`. Running elements must come before the content, so `ODNativeRenderer` moves `.od-header` and `.od-footer` to the start of the body.
- No flexbox, grid or web fonts. The default fonts have no glyphs for CJK and some other scripts; those characters are dropped. QR codes are left out with a warning.
- Images from Salesforce Files (PNG, JPEG, GIF, BMP) are left as `/sfc/servlet.shepherd/…/download/<id>` URLs: `Blob.toPdf` loads them itself, as the running user, in synchronous Apex and in a Queueable alike. It ignores `data:` URI images (measured December 2026: a 200 KB PNG drew from a Files URL and not from a data URI). External image URLs need a Remote Site Setting.

## Package objects

**Decided:** object names start with `Document_`, so they can't collide with unpackaged objects in an org (`Template__c` is a common name).

| Object                         | Purpose                                                                                                                                    | Sharing              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| `Document_Template__c`         | One document design: root object, preferred renderer, page size, orientation, margin, file name pattern, active flag, active version       | Public read/write    |
| `Document_Template_Version__c` | Snapshot of a template (child of `Document_Template__c`): version number, status, HTML, CSS, query tree (JSON), source Word file           | Controlled by parent |
| `Document_Generation__c`       | Audit and job state: template version, record, renderer used, status, duration, error, output file                                         | Private              |
| `Document_Settings__mdt`       | Org-wide settings, record `Default`: hosted renderer on or off, Named Credential, warn on native fallback, brand overrides, max child rows | —                    |

Output is saved as a Salesforce File (`ContentVersion`) linked to the record.

Two permission sets: **Open Documents Admin** (manage templates, see every generation) and **Open Documents User** (read templates, generate, see own generations). Both grant the **Open Documents** Lightning app.

## Hosted renderer

- Stateless: nothing is written to disk and request bodies are never logged.
- Called through a Named Credential with an External Credential (API key or JWT).
- Rate-limited per org.
- Shipped as one container image. Run it yourself, or point the package at a hosted instance.

## Phases

| Phase | Scope                                                                                                                                                                       |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | **Done.** WebAssembly runs in an LWC under Lightning Web Security; the 4.3 MB zipped engine fits the 5 MB static resource limit; native rendering contexts are listed above |
| 1     | **Done.** Template objects, data resolver, merge engine with tests, in-browser rendering with native fallback, Template Studio, output to Files                             |
| 2     | **Mostly done.** Flow and Agentforce actions, batch generation, REST resource. Still to do: hosted renderer service and setup wizard, email delivery, Word import           |
| 3     | AppExchange: namespace, managed 2GP, Code Analyzer clean, security review                                                                                                   |
| 4     | DOCX output, images from Files, barcodes and QR codes, document packs                                                                                                       |

## Open questions

- Whether a public hosted renderer is offered, and on what terms.
