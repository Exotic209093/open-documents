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

- Docify's source is not public. This repository contains only compiled builds (the WebAssembly module for the in-browser and hosted renderers). The hosted renderer is published as a container image built from them; see [hosted.md](hosted.md).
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

### Code editor: CodeMirror 6

The Studio code view (`odStudioCodeEditor`) is a hand-built textarea. A spike (19 December 2026, #426) tested whether CodeMirror 6 can replace it under Lightning Web Security, instead of building a gutter (#211) and colouring (#266) in-house. Template source must still come back byte for byte (#213).

The test used a throwaway LWC in a scratch org with Lightning Web Security on (`lockerServiceNext`). It loaded CodeMirror as one esbuild bundle from a static resource with `loadScript` (prototype and bundle not committed). Two copies of the component ran on the page: one in synthetic shadow, as Lightning Experience runs LWC, and one with `static shadowSupportMode = "native"`, which gave a real shadow root in that org. Chromium only.

Cost per key is the main-thread time for one key: the transaction, CodeMirror's measure pass and a forced layout, typed in the middle of the template, one key every 50 ms. Key-to-paint is this plus the wait for the next frame. Frame timings could not be used: the browser tab was off screen, so frames were throttled. Today's editor was measured the same way, by inserting text into its textarea and firing its `input` and `keyup` handlers. Long tasks are tasks over 50 ms while typing. Medians of 5 runs, each on a fresh editor:

| Template                                       | Editor                       | Per key, median | Per key, longest | Long tasks |
| ---------------------------------------------- | ---------------------------- | --------------- | ---------------- | ---------- |
| 2,000 lines (84 KB), 60 keys                   | Today (textarea)             | 10.7 ms         | 31.5 ms          | 0 ms       |
|                                                | CodeMirror, synthetic shadow | 8.2 ms          | 11.2 ms          | 0 ms       |
|                                                | CodeMirror, native shadow    | 8.9 ms          | 27.4 ms          | 0 ms       |
| 12 sample templates (55 to 207 lines), 40 keys | CodeMirror, synthetic shadow | 9.7 to 22.4 ms  | 12.5 to 46.1 ms  | 0 ms       |

The per-key time includes layout of the whole Lightning page, so small and large templates cost about the same. In each mode, 1 run of 5 had a single key that took 180 to 195 ms. One native run also had background parsing in 100 ms idle tasks (1.1 s in all); a key pressed during one of those waits for it to finish.

Loading the 2,000-line template (synthetic shadow, medians of 5 page loads): download 29 ms (uncached fetch, gzip), `loadScript` 28 ms (from the browser cache), editor created in 41 ms, first frame 206 ms after the mount started.

Other results:

- **Round trip: identical.** All 12 sample templates and the 2,000-line template came back byte for byte from `state.doc.toString()`. By default CodeMirror turns CRLF into LF. With `EditorState.lineSeparator.of("\n")`, a file that mixes CRLF and LF also came back identical, because `\r` stays in the text as a character. Today's textarea also turns CRLF into LF once the author types (the `value` API does this).
- **Highlighting: works.** `lang-html` parsed `{{#each}}` and `{{/each}}` between table rows with no error nodes. A `MatchDecorator` marked `{{…}}` in text and in `class` and `data-` attributes, with block tags styled separately. Inside a `style` attribute the nested CSS parser uses the fallback style for the tag, which is hard to read in dark mode.
- **Editing: works**, with real key presses: selection by click, double-click and keyboard, copy and paste, undo and redo (Ctrl+Z, Ctrl+Y), and find and replace (Ctrl+F opens CodeMirror's panel; 142 replacements undone in one step). IME input was simulated with composition events, because the test tools can't drive a real IME: `日本` was inserted at the caret and nothing else changed.
- **`{{` completion: works.** A completion source that matches `{{` listed the fields, narrowed the list as the author typed and inserted `{{Account.Name}}` on Enter.
- **Lint markers: work.** `setDiagnostics` with an error, a warning and an info drew 3 gutter markers and underlines.
- **Keyboard: works, with one gap.** Tab indents. Esc then Tab within 2 seconds moves focus out of the editor, in both shadow modes, and Ctrl+M switches Tab focus mode on and off. But if Esc already has a job (collapse a selection, close the completion list or the search panel), that first Esc doesn't arm Tab. In today's editor, Esc always arms the next Tab, with no time limit.
- **Theme: works.** Colours come from CSS custom properties that fall back to SLDS styling hooks. Light and dark both applied, and custom properties also reach inside a native shadow root.
- **Lightning Web Security: nothing blocked.** `MutationObserver`, `ResizeObserver`, `document.getSelection`, `document.createRange` and style injection all worked. CodeMirror (through style-mod) put its styles in one `<style>` element in `<head>`. Chromium has `EditContext`, but CodeMirror only uses it on Android. There were no console errors.

Synthetic shadow caused two problems:

1. **`root: this.template` fails.** LWC refuses `getSelection` on a synthetic shadow root ("Disallowed method getSelection on ShadowRoot"). With `root: document` the editor mounts, but `view.hasFocus` stays false, because synthetic shadow reports the host element as `document.activeElement`. CodeMirror then ignores selection changes the browser makes. A small root object fixed both: it acts as `document` but reads `activeElement` from `this.template`. With it, focus, double-click selection and the search panel worked. Each new root object adds another `<style>` element, so share one per page.
2. **Fast typing can move the caret.** With keys about 10 ms apart, if an edit changes the highlighting next to the caret (typing `{{`, or a tag with an attribute), the following keys landed at the start of the line. This happened in every such burst in synthetic shadow (6 of 6) and never in native shadow (2 of 2). It didn't happen when the text didn't change the highlighting, or when keys were sent several hundred ms apart. Turning off the `{{` marks stopped it for `{{`. Turning off completion, or showing tooltips in `document.body`, didn't. The likely cause is how synthetic shadow patches nodes inside `lwc:dom="manual"`. Normal typing speed (60 to 150 ms a key) was not tested, because the tools send keys either in a burst or several hundred ms apart.

**Recommendation: go, if the editor runs in native shadow.** In synthetic shadow, no-go until the fast-typing fault is fixed. Conditions:

- The component that holds CodeMirror sets `static shadowSupportMode = "native"` and passes `root: this.template`. Before building on this, confirm that native shadow works for a packaged component in a subscriber org and on the Studio page. If it doesn't, fix the fast-typing fault first, use the root object above, and test with a real browser at normal typing speed.
- In native shadow, SLDS classes and base-component styles don't reach inside the editor. Style the editor only through CSS custom properties, as tested, and keep SLDS markup outside it.
- Set `EditorState.lineSeparator.of("\n")` so CRLF is kept. Consider turning off automatic closing tags and brackets, so the editor only inserts what the author types (`lang-html` added a `</b>` nobody typed).
- Bind Esc at the highest precedence so it always arms Tab focus mode, and keep today's hint ("Press Esc, then Tab, to leave").
- Give the editor an accessible name with `aria-label` in `EditorView.contentAttributes`. The content area showed as an unnamed `textbox`.
- Give merge-tag marks precedence over syntax colours, and style every highlight tag in the theme (no `defaultHighlightStyle` fallback). Use a pattern that doesn't match across `{{`: the tested one marked `{{d for {{Contact.FirstName}}` while a tag was half typed.
- Ship it as its own static resource, `odCodeMirror`. Add it to `npm run stats`, the static resource size check and the licence table in `docs/security-review.md`.
- Only Chromium was tested. Test Safari, where selection inside a shadow root differs, and Firefox.

**Shipped (C1, 19 December 2026).** `odStudioCodeMirror` holds the editor in native shadow, inside `odStudioCodeEditor`, which falls back to the textarea when the `odCodeMirror` resource can't load. It follows the conditions above (see [contracts](contracts.md#template-studio-code-editor-codemirror)). The resource is built by `scripts/build-codemirror.mjs` from the versions pinned in `vendor/codemirror/` (552,914 bytes; `@codemirror/language` 6.13.1 also pulls in `@codemirror/streamparser` 6.0.0, MIT). Still open from the conditions: a packaged component in a subscriber org, Safari and Firefox.

The bundle: one minified IIFE (esbuild 0.28.2, target ES2020), 573,927 bytes, or 195,551 bytes with gzip -9. The org served it gzip-encoded with `Cache-Control: public, max-age=3888000, immutable`. `lang-html` also loads the JavaScript parser for `<script>` bodies, about 82 KB of the minified size. Every package is MIT:

| Package                       | Version | Package                      | Version |
| ----------------------------- | ------- | ---------------------------- | ------- |
| `@codemirror/view`            | 6.44.3  | `@lezer/common`              | 1.5.7   |
| `@codemirror/state`           | 6.7.6   | `@lezer/lr`                  | 1.4.14  |
| `@codemirror/commands`        | 6.11.2  | `@lezer/highlight`           | 1.2.5   |
| `@codemirror/language`        | 6.13.1  | `@lezer/html`                | 1.3.14  |
| `@codemirror/lang-html`       | 6.4.12  | `@lezer/css`                 | 1.3.9   |
| `@codemirror/lang-css`        | 6.3.1   | `@lezer/javascript`          | 1.5.8   |
| `@codemirror/lang-javascript` | 6.2.5   | `style-mod`                  | 4.1.5   |
| `@codemirror/autocomplete`    | 6.20.4  | `crelt`                      | 1.0.7   |
| `@codemirror/lint`            | 6.9.8   | `w3c-keyname`                | 2.2.8   |
| `@codemirror/search`          | 6.7.3   | `@marijn/find-cluster-break` | 1.0.4   |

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
- No flexbox, grid or web fonts. The native renderer's default fonts have no glyphs for CJK and some other scripts; those characters are dropped. (The in-browser and hosted renderers add Noto Sans CJK fallback fonts.) QR codes and barcodes are drawn as tables of cells (`ODBarcodes`) at a fixed size: a QR code of a 109-character record URL (version 7) takes about 130 to 150 ms of CPU in `prepareHtml`, a barcode about 2 ms.
- Images from Salesforce Files (PNG, JPEG, GIF, BMP) are left as `/sfc/servlet.shepherd/…/download/<id>` URLs: `Blob.toPdf` loads them itself, as the running user, in synchronous Apex and in a Queueable alike. It ignores `data:` URI images (measured December 2026: a 200 KB PNG drew from a Files URL and not from a data URI). External image URLs need a Remote Site Setting.

## Package objects

**Decided:** object names start with `Document_`, so they can't collide with unpackaged objects in an org (`Template__c` is a common name).

| Object                           | Purpose                                                                                                                                                                    | Sharing              |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `Document_Template__c`           | One document design: template type (HTML or Word), root object, preferred renderer, page size, orientation, margin, file name pattern, active flag, active version         | Public read/write    |
| `Document_Template_Version__c`   | Snapshot of a template (child of `Document_Template__c`): version number, status, HTML, CSS, query tree (JSON), source Word file (the template itself for a Word template) | Controlled by parent |
| `Document_Data_Model__c`         | A data model: name, root object, description, active (published) version ([Data Models](#data-models))                                                                     | Public read/write    |
| `Document_Data_Model_Version__c` | Snapshot of a model (child of `Document_Data_Model__c`): version number, status, definition (JSON), publish details                                                        | Controlled by parent |
| `Document_Generation__c`         | Audit and job state: template version, record, renderer used, status, duration, error, output file                                                                         | Private              |
| `Document_Settings__mdt`         | Org-wide settings, record `Default`: hosted renderer on or off, Named Credential, warn on native fallback, brand overrides, max child rows                                 | —                    |

Output is saved as a Salesforce File (`ContentVersion`) linked to the record.

Two permission sets: **Open Documents Admin** (manage templates and data models, see every generation) and **Open Documents User** (read templates and data models, generate, see own generations). Both grant the **Open Documents** Lightning app.

## Data Models

Status: design accepted 19 December 2026. PR 1, the level-by-level engine ([Query steps](contracts.md#query-steps)), PR 3, loops nested to 10 levels, PR 4, lists on looked-up records, PR 5, lookup paths to 50 hops, PR 6, the data budget ([Data budget](contracts.md#data-budget)), PR 7, polymorphic lookups, PR 10, data model storage and validation ([Data models](contracts.md#data-models)), PR 11, the model runtime (named lists, filters, sort and limit) with the model version pinned at publish, PR 15 (except schema search and suggested records), the model controller and REST resource with data preview and estimates, and PR 16, the Data Models tab with its gallery and New model, are built, and the resolver's costs are measured ([Data resolution costs](#data-resolution-costs)); the rest is in progress. Contract text, marked upcoming until it is built, is in [contracts.md](contracts.md#upcoming-deeper-data-and-data-models).

**Problem.** A template's data comes only from the field paths in its tags. Before this work the planner followed at most 5 lookups in a path and 2 levels of loops. It can't put a list on a looked-up record (`Account.Contacts` from an Opportunity), it gives only Name fields through polymorphic lookups, and it can't fetch records that aren't related to the root. Each template also works out its data again from scratch, so nothing is shared between templates.

**Approach, in three layers:**

1. **A level-by-level query engine.** The resolver runs a list of query steps, one level of the data tree at a time. Each step is one SOQL query for every record in the run, keyed by the Ids loaded at the level above. It is never one query per record. Up to 5 lookups ride in the query that owns them. Deeper chains re-query from the fifth lookup's Ids, at 1 query per 5 hops. This lifts the depth limits for existing tags without any schema change.
2. **A budget planner and runtime guard.** Before running, the plan is estimated against the live governor limits (queries, rows, heap, CPU). The estimate picks synchronous, background or batch work with a computed scope. Before each step, a guard checks what is left, so a wrong estimate queues the generation instead of hitting a limit exception. The number of queries depends on the plan, not on the number of records.
3. **Data Models.** These are reusable, versioned, named descriptions of a root object's data, stored as JSON. A model describes the relationships to follow in both directions, aliases, filters, sort and limit per relationship, records found by criteria (`$Data`), rollups, computed values, hierarchies and junctions. Templates bind to a model optionally, and every existing tag keeps working with or without one. The template still decides what is queried: a large model costs nothing for a small template.

**Decided** (19 December 2026):

- **Templates pin the data model version at publish.** The template version keeps the model version it was bound to. The plan compiled from the body, the file name pattern and that model version is stored in `Query_Tree__c`. Generation reads only the stored plan, so publishing a new model version never changes a published template. Template Studio offers **Update** when a newer model version exists.
- **No Apex data provider.** Data still comes only from the org, through the query plan, in user mode with CRUD and FLS (see [Non-goals](#non-goals)). Customer Apex can't feed a node, because the package couldn't enforce user mode inside it.

Accepted defaults (19 December 2026; open to change before the PR that builds each one):

- The names are `$Data` (records found by criteria), `typeOf` (the object a lookup points to), `@depth` (level in a recursive list) and `link` (the junction row in a junction list).
- The caps are 100 nodes per model, 50 lookups in a path, 10 levels of nested loops and a recursion depth of 100.
- When a document's data is too large for a click, Generate may switch to background generation.
- Strict models (only declared fields resolve) come later, not in the first model release.
- Data Models is an app tab (`OD_Data_Models`), with a Data panel in Template Studio for bound templates.
- The model JSON may store row-count statistics from test runs (counts only, never values) for the budget planner.
- The relationship graph uses a custom SVG tidy-tree layout, with no third-party library.

**Approved schema** (19 December 2026), added in PR 10, not by the engine work. No other field, object or metadata type is approved.

| Object or field                                       | Fields                                                                                                     |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `Document_Data_Model__c`                              | Name, `Root_Object__c`, `Description__c`, `Active_Version__c`                                              |
| `Document_Data_Model_Version__c` (child of the model) | `Data_Model__c`, `Version_Number__c`, `Status__c`, `Definition__c`, `Published_Date__c`, `Published_By__c` |
| `Document_Template_Version__c.Data_Model_Version__c`  | Lookup to the model version: set on the draft, frozen at publish                                           |

There is no `Locked__c` on models.

**Depth ceiling, realistically.** The limits that matter are governor limits, so "50 deep" holds in some directions and not in others:

| Dimension                                | Practical ceiling                                                       | Why                                                                                       |
| ---------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Lookups in one path, recursive ancestors | 50 in a tag path, 100 for a recursive node. 1 query per 5 hops          | A 50-hop chain costs 10 queries, for 1 record or for 200                                  |
| Objects (nodes) in one model             | 100                                                                     | Plan JSON must fit `Query_Tree__c` (131,072 characters). Typically 15–40 queries          |
| Levels of nested lists                   | 10 (lint cap). Rows run out long before that                            | Rows multiply by the fan-out at every level                                               |
| Resolved data in one document            | About 7,500 rows of 6 fields in a click, about 15,000 in the background | Heap, not SOQL, is the binding limit: data and merged HTML together, measured below       |
| Queries in one transaction               | About 85 synchronous, 185 asynchronous                                  | The 100 and 200 limits, minus queries reserved for saving, email, images, `$User`, `$Org` |

So depth along lookups and hierarchies, and breadth across objects, can go well past 50. Nested child lists can't, because the 50,000-row and heap limits cap a single document at several thousand resolved rows. A two-level list costs about 1 query; deeper lists cost about 1 query per two levels.

**Phased plan.** Each item is a small pull request with its own tests and contract text.

| Phase                       | Pull requests                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A: engine depth (no schema) | 1 level-by-level engine with identical output (Plan v2, same limits, equal or fewer queries); 2 design prototype screens; 3 loops nested to 10 levels; 4 lists on looked-up records; 5 lookup paths beyond 5 hops and the grammar's limits; 6 budget planner, runtime guard, chunked bulk merge, automatic batch scope; 7 polymorphic lookups (`TYPEOF`, `typeOf`); 8 field picker at any depth; 9 user guide                   |
| B: Data Models              | 10 schema and definition parser; 11 model runtime (aliases, named lists, filters, sort, limit, binding and pinning); 12 `$Data`; 13 rollups and computed values; 14 recursive hierarchies, junctions, helper push-down; 15 controller and REST; 16–20 Data Models tab, builder, graph, preview and budget, schema search; 21 Studio integration; 22 export, import and CLI; 23 testing view; 24 (optional) republish dependants |

### Data resolution costs

A spike (19 December 2026, #463) measured what the resolver costs, to calibrate the budget planner (PR 6), and checked the SOQL behaviours later PRs depend on. It ran in a Developer Edition scratch org (API 68.0) as anonymous Apex, one transaction per measurement, medians of 3 runs, with `scripts/bench/calibrate-data.apex` and `run-calibrate.mjs`. The org's synchronous limits were 10,000 ms of CPU and 10,000,000 bytes of heap. Contacts had short values (10 to 50 characters); long text costs more heap. Heap is what the resolved data still holds after the step.

**Per resolved row** (`ODDataResolver.resolve`, data converted to maps):

| Shape                                                   |  Rows | Fields per row (with Id) | Heap per row | CPU per row |
| ------------------------------------------------------- | ----: | -----------------------: | -----------: | ----------: |
| One Account, Contacts list                              | 2,000 |                        2 |         60 B |     0.10 ms |
| Same                                                    | 2,000 |                        7 |        144 B |     0.15 ms |
| Same                                                    | 2,000 |                       11 |        195 B |     0.22 ms |
| 200 Accounts, 10 Contacts each                          | 2,200 |                        7 |        138 B |     0.17 ms |
| Contacts list with a Cases list inside (one keyed step) | 4,000 |                  2 and 4 |         69 B |     0.13 ms |

So heap is about 25 B + 18 B per field per row, and CPU about 0.07 ms + 0.013 ms per field per row. The design's first estimate (50 B + 80 B per field) was 3 to 4 times too high.

**Per query step:** a chain of `Parent` lookups, 1 record, 1 row per step. 5 hops (1 step): 16 ms. 50 hops (10 steps): 136 ms. So each step costs about 13 ms of CPU and 160 B of heap on top of its rows. Planning a template from describes costs 100 to 135 ms the first time in a transaction (7 to 15 ms for a lookup chain).

**Merging:** `ODMergeService.mergeDraft` with one table row per Contact (2,000 rows):

| Fields | Merge CPU (after resolving) | Merged HTML | Heap at the end |
| -----: | --------------------------: | ----------: | --------------: |
|      1 |                about 110 ms |       59 KB |         0.24 MB |
|      6 |                about 700 ms |      306 KB |         0.93 MB |
|     12 |              about 1,160 ms |      619 KB |         1.80 MB |

Merging costs about 0.05 ms per rendered cell, and a merged 6-field row holds about 470 B of heap with its data. With the render loop's gate at 60% of the heap, that is about 7,500 such rows in a 6 MB synchronous transaction and about 15,000 in a 12 MB asynchronous one, before the renderer's own use. CPU (about 0.5 ms per row to resolve and merge) allows about 14,000 rows in 70% of 10 s, so heap binds first.

**Keyed query or parent re-query:** the Cases of N Contacts (1 Case each), user mode, plain SOQL:

| Parents | Keyed (`FROM Case WHERE ContactId IN :ids`) | Re-query (`SELECT Id, (SELECT … FROM Cases) FROM Contact WHERE Id IN :ids`) |
| ------: | ------------------------------------------- | --------------------------------------------------------------------------- |
|     200 | 9 ms, 200 rows, 28 KB                       | 29 ms, 400 rows, 35 KB                                                      |
|   2,000 | 32 ms, 2,000 rows, 275 KB                   | 169 ms, 4,000 rows, 351 KB                                                  |

The keyed form costs a third to a fifth of the CPU and half the rows, because the parents are not fetched again. A re-query is worth it only for a per-parent `LIMIT` or `ORDER BY`.

**Long text areas in subqueries:** a subquery that selects a long text area field (`Contact.Description`) is charged more rows than it returns: 2,000 Contacts cost 3,002 query rows instead of 2,001, and twice the CPU (105 ms against 46 ms with a short field instead). The same field in a keyed query costs 2,000 rows. The budget must count about 1.5 rows per subquery row when a long text area is selected.

**SOQL behaviours** (all in user mode):

- **Repeated child relationship (S2):** not allowed. Two subqueries on `Contacts` in one query fail with `Cannot follow the same aggregate relationship twice: Contacts`, with or without different filters. Two filtered lists of the same relationship need two steps.
- **Nested subqueries (S3):** allowed in Apex, up to 4 child levels below the root (Account > ChildAccounts > ChildAccounts > ChildAccounts > Contacts). A fifth fails with `SOQL statements cannot query aggregate relationships more than 4 level(s) away from the root entity object`. `LIMIT` applies per parent row at every level, and nested rows count as query rows. One query could therefore fetch 5 levels where the engine now folds 2; the per-parent row cap would then apply at each level.
- **`TYPEOF` (S4):** works in user mode at the top level and inside a subquery (`(SELECT Id, TYPEOF What WHEN Account THEN Name, Industry ELSE Name END FROM Tasks)`), two `TYPEOF` clauses in one query work, and a `WHEN` branch can follow lookups (`Owner.Name`). `row.getSObject('What').getSObjectType()` gives the concrete type. PR 7 needs no per-type re-root fallback. Found while building PR 7: a lookup loaded plainly (`What.Name`) comes back typed `Name`, not as its object; a query can't select `What.Name` beside `TYPEOF What` ("may not reference the same relationship field"), so Name fields go into the `ELSE` branch; with no `ELSE`, a row of another object has no `What` at all (or a null one); a `WHEN` field the object lacks fails the query; and `TYPEOF` takes only a lookup of the queried object (`TYPEOF Account.Owner` fails), so a polymorphic lookup after other lookups is re-rooted.
- **`UserFieldAccess` (S5):** a query needs both an object and a user filter written through relationships: `WHERE FieldDefinition.EntityDefinition.QualifiedApiName = 'Contact' AND User.Id = :userId` (42 rows for Contact, about 20 ms of CPU, 1 query). Filtering by `EntityDefinitionId` and `UserId`, or leaving out the user, fails with `a filter on a reified column is required [DurableId]`, and the failed query still counts toward the query limit. Another user's access can be read the same way. Each field is one query row. `UserEntityAccess` works with the same filters.
- Anonymous Apex can't use `AccessLevel.SYSTEM_MODE` (`SecurityException`), so the `stripInaccessible` fallback can only be exercised from classes and tests.

## Hosted renderer

- Stateless: nothing is written to disk and request bodies are never logged.
- Called through a Named Credential with an External Credential (API key or JWT).
- Rate-limited per org.
- Shipped as one container image. Run it yourself, or point the package at a hosted instance.

## Phases

| Phase | Scope                                                                                                                                                                                                                                                                                                                        |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | **Done.** WebAssembly runs in an LWC under Lightning Web Security; the 4.5 MB zipped engine (December 2026) fits the 5 MB static resource limit; native rendering contexts are listed above                                                                                                                                  |
| 1     | **Done.** Template objects, data resolver, merge engine with tests, in-browser rendering with native fallback, Template Studio, output to Files                                                                                                                                                                              |
| 2     | **Done.** Flow and Agentforce actions, batch generation, REST resource, hosted renderer service, setup wizard, email delivery, Word import                                                                                                                                                                                   |
| 3     | **Open.** AppExchange. Done: Code Analyzer gate against an accepted baseline (`npm run scan`), security review evidence pack ([security-review.md](security-review.md)). Open: namespace and managed 2GP (#9), global Flow, Agentforce and Apex API (#64), pack refresh for 0.2.0 (#94), then the security review submission |
| 4     | **Mostly done.** Done: DOCX output, images from Files, QR codes and barcodes in every renderer (native since #80), document packs. Open: Word templates (Word file merged in Apex, PDF through Docify; see [Template format](#template-format)), from `ODDocxMerge` (#153) onwards                                           |

## Open questions

- Whether a public hosted renderer is offered, and on what terms.
