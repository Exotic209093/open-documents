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

**Decided** (reopened 15 December 2026, replacing "HTML is the template format"): a template is either an **HTML template** or a **Word template** (`Document_Template__c.Template_Type__c`). The type is set when the template is created and does not change.

- **HTML templates** are HTML and CSS with Handlebars-style merge tags, edited in Template Studio (visual mode and code mode, both with live preview). They work with every renderer, including the native one, and are the format for precise layouts, automation without the hosted renderer, and templates written by agents. Importing a Word file into an HTML template stays as it is: the browser converts the file to HTML once, when the template is saved, and the original file is kept on the template version so it can be re-imported when the converter improves.
- **Word templates** are a `.docx` file that the author edits in Word, with the same merge tags typed as text. The file is stored on the template version and is the source of truth; it is never converted to HTML for editing.
- Both types use one tag language, one query planner, one data resolver and one merge engine. A tag means the same in both. Names and placement rules are in [contracts.md](contracts.md#word-templates).

**Decided:** a Word template is merged in Apex, with no renderer. `ODDocxMerge` opens the file with `Compression.ZipReader`, joins tags that Word split across XML runs, moves block tags that stand alone in a paragraph or span a table row, compiles the document, header and footer parts with `ODTemplateCompiler`, fills them with `ODMergeEngine`, and writes the file with `Compression.ZipWriter`. Every other part of the file is copied unchanged. A Word template therefore produces a Word file in every context: button, Flow, batch, REST and Agentforce. A spike measured about 400 ms CPU for a 2-page template and about 1,000 ms for a 31-page one.

**Decided:** there is no native PDF from a Word template. A PDF is made by converting the filled Word file with Docify (DOCX import, then layout): in the browser when a user is present, in the hosted renderer otherwise. `Blob.toPdf` takes HTML only, so with no user and no hosted renderer the request fails with `PDF_NEEDS_RENDERER`; it does not silently return a Word file.

What to expect:

- **Word output looks exactly like the template.** It is the author's own file with the values filled in. Fonts, styles, sections, numbering and everything else Word supports are untouched, because Open Documents never lays the document out. Pages move only when the data is longer or shorter.
- **PDF output is laid out by Docify, not by Word, and can differ from Word.** Content, order, pictures, headers, footers and page numbers match; line breaks, page breaks, fonts and some table styling can differ. Authors who need a PDF that matches to the pixel should use an HTML template, or open the Word file and save it as PDF in Word.

Limits:

- The Word file is at most 3 MB (as `saveSourceDocx` today), and not a macro-enabled or externally linked package.
- The merged `word/document.xml` is at most about 2.5 million characters in a synchronous transaction; heap, not CPU, is the limit.
- Tags work in the body, headers, footers and table cells. They are not supported in text boxes, footnotes, endnotes, comments, content controls or tracked changes; validation (`ODDocxLint`) says so.

Why Word was import-only before: rendering DOCX needs a Word layout engine, and Word splits typed tags across several XML runs. The first applies only to PDF, which the Docify conversion above handles. The second is solved by joining runs before compiling (measured: 154 split tags in a 31-page file joined in about 100 ms CPU).

## Merge

**Decided:** merge happens once, in Apex, for every renderer.

1. The **data resolver** runs the template's query tree (root record, parents, child lists) in user mode, so sharing and field-level security apply.
2. The **merge engine** fills the template's tags from that data and produces HTML (for a Word template, the Word file's XML).
3. A **renderer** turns the HTML into a PDF. A Word template needs a renderer only for PDF (see [Template format](#template-format)).

Supported tags (initial set):

| Tag                                     | Meaning                                        |
| --------------------------------------- | ---------------------------------------------- |
| `{{Field}}`, `{{Parent.Field}}`         | Field value, HTML-escaped                      |
| `{{#each ChildRelationship}}…{{/each}}` | Repeat for each child record                   |
| `{{#if Field}}…{{else}}…{{/if}}`        | Conditional section                            |
| `{{format Field "pattern"}}`            | Date and number formatting                     |
| `{{currency Field}}`                    | Currency in the record's or the org's currency |

- Platform Cache is optional. A default install has no org partition (Developer and scratch orgs have none, and an unlocked package's partition gets no capacity until an admin allocates some), so compiled templates live in a static map for the transaction and the first failed cache call turns Platform Cache off for the rest of it. Compiling the sample quote costs 16 to 20 ms of CPU, once per transaction.
- `{{$User}}` and `{{$Org}}` cost one query each per transaction (per running user), however many merges use them.

## Renderers

|                     | Native                                                                | In-browser                              | Hosted                                                    |
| ------------------- | --------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------- |
| Engine              | Salesforce PDF rendering (Visualforce `renderAs="pdf"`, `Blob.toPdf`) | WebAssembly module in a static resource | Stateless HTTP service in a container                     |
| Triggers            | All                                                                   | Button, quick action and screen flow    | All                                                       |
| CSS support         | CSS 2.1: no flexbox, grid or modern fonts                             | Modern CSS                              | Modern CSS                                                |
| Data leaves the org | Never                                                                 | Never                                   | Merged HTML or filled Word file, over HTTPS, never stored |
| Role                | Fallback                                                              | Default for user clicks                 | Optional, for automation                                  |
| Word templates      | Not used: Word output needs no renderer, and there is no native PDF   | PDF by converting the filled Word file  | PDF by converting the filled Word file                    |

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

For a Word template, Word output skips this order (Apex fills the file in every context). PDF follows steps 1 and 2; instead of step 3 the request fails with `PDF_NEEDS_RENDERER`.

### Rendering off the main thread

The Studio preview draws on the page's main thread, so typing stalls while it draws (#278). A spike (15 December 2026) tested three ways to move the draw off that thread.

- **A Worker started by the LWC: blocked.** Lightning Web Security refuses `new Worker(...)` for a static resource script, module or classic ("Cannot create Worker with /resource/…"), and for a `blob:` script ("Unsupported MIME type").
- **A hidden Visualforce frame that runs the engine: works, but stays on the same thread.** The frame's domain (`…vf.force.com`) is the same site as the Lightning domain (`…lightning.force.com`), so Chromium keeps it in the page's process, even with `--site-per-process`. The draw is faster outside Lightning Web Security, but it still blocks typing.
- **A hidden Visualforce frame that starts a Worker: works, and runs off the main thread.** Visualforce pages don't run under Lightning Web Security, so the frame can start a module Worker from a static resource on its own domain. The frame only passes messages between the LWC and the Worker, and the Worker loads and runs the engine.

The test used a throwaway LWC and Visualforce page in a scratch org (Chromium 160 headless; prototype not committed). It typed a key every 50 ms while drawing the preview as `odStudioPreview` does: the first 2 pages, then the rest up to 30. Blocked time is the total of long tasks (over 50 ms) on the main thread. Key delay is the longest wait between a key press and its handler. Medians of 5 runs:

| Quote                            | Approach                   | Draw     | Main thread blocked | Longest task | Key delay |
| -------------------------------- | -------------------------- | -------- | ------------------- | ------------ | --------- |
| 1,000 lines (74 pages, 30 drawn) | Main thread (today)        | 2,101 ms | 2,102 ms            | 2,102 ms     | 2,101 ms  |
|                                  | Worker from the LWC        | blocked  |                     |              |           |
|                                  | Visualforce frame          | 1,678 ms | 1,603 ms            | 1,155 ms     | 1,126 ms  |
|                                  | Visualforce frame + Worker | 1,547 ms | 321 ms              | 164 ms       | 157 ms    |
| 150 lines (12 pages)             | Main thread (today)        | 1,202 ms | 1,203 ms            | 1,203 ms     | 1,199 ms  |
|                                  | Visualforce frame          | 778 ms   | 697 ms              | 550 ms       | 531 ms    |
|                                  | Visualforce frame + Worker | 410 ms   | 0 ms                | 0 ms         | 27 ms     |

With the Worker, the time left on the main thread is `extractChrome`: parsing the merged HTML with `DOMParser`, about 155 ms on the 1,000-line quote. The prototype parsed it once per call, so twice per preview. Parsing once per preview would halve it.

**Recommendation: go**, for the Studio preview, with a hidden Visualforce frame that starts a Worker. Conditions:

- The frame accepts messages only from the org's Lightning domain, like `ODUploadBridge`. Use a new page, or new message types on that page; a page that only renders doesn't need the session Id the bridge has.
- The Worker needs the engine's JavaScript glue as a module in a static resource, next to the `.wasm` file. Today the glue is only in the `odDocify` LWC bundle.
- Images still load on the main thread (Apex or the upload bridge), and their bytes go to the Worker with the request.
- Keep the main-thread engine as the fallback when the frame doesn't answer in time, for example in Experience Cloud sites or the mobile app, where the frame may not load.
- The Worker loads a second copy of the engine when the page also renders the PDF on the main thread. Engine load time and memory in the Worker were not measured; check both before shipping.
- Only Chromium was tested. Safari and Firefox support module Workers, but test both before shipping.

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

| Object                         | Purpose                                                                                                                                                                    | Sharing              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `Document_Template__c`         | One document design: template type (HTML or Word), root object, preferred renderer, page size, orientation, margin, file name pattern, active flag, active version         | Public read/write    |
| `Document_Template_Version__c` | Snapshot of a template (child of `Document_Template__c`): version number, status, HTML, CSS, query tree (JSON), source Word file (the template itself for a Word template) | Controlled by parent |
| `Document_Generation__c`       | Audit and job state: template version, record, renderer used, status, duration, error, output file                                                                         | Private              |
| `Document_Settings__mdt`       | Org-wide settings, record `Default`: hosted renderer on or off, Named Credential, warn on native fallback, brand overrides, max child rows                                 | —                    |

Output is saved as a Salesforce File (`ContentVersion`) linked to the record.

Two permission sets: **Open Documents Admin** (manage templates, see every generation) and **Open Documents User** (read templates, generate, see own generations). Both grant the **Open Documents** Lightning app.

## Hosted renderer

- Stateless: nothing is written to disk and request bodies are never logged.
- Called through a Named Credential with an External Credential (API key or JWT).
- Rate-limited per org.
- Shipped as one container image. Run it yourself, or point the package at a hosted instance.

## Phases

| Phase | Scope                                                                                                                                                                                                                                                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | **Done.** WebAssembly runs in an LWC under Lightning Web Security; the 4.5 MB zipped engine (December 2026) fits the 5 MB static resource limit; native rendering contexts are listed above                                                                                                                                           |
| 1     | **Done.** Template objects, data resolver, merge engine with tests, in-browser rendering with native fallback, Template Studio, output to Files                                                                                                                                                                                       |
| 2     | **Done.** Flow and Agentforce actions, batch generation, REST resource, hosted renderer service, setup wizard, email delivery, Word import                                                                                                                                                                                            |
| 3     | **Open.** AppExchange. Done: Code Analyzer gate against an accepted baseline (`npm run scan`), security review evidence pack ([security-review.md](security-review.md)). Open: namespace and managed 2GP (#9), global Flow, Agentforce and Apex API (#64), pack refresh for 0.2.0 (#94), then the security review submission          |
| 4     | **Mostly done.** Done: DOCX output, images from Files, QR codes and barcodes in the browser and hosted renderers, document packs. Open: QR codes and barcodes in the native renderer (#80); Word templates (Word file merged in Apex, PDF through Docify; see [Template format](#template-format)), from `ODDocxMerge` (#153) onwards |

## Open questions

- Whether a public hosted renderer is offered, and on what terms.
