# Open Documents design reference

Open [index.html](prototype/index.html) from a local checkout in a current desktop browser. No install, server, Salesforce session or network is needed. Use Chrome or Edge with local storage enabled so the pages can share drafts, history and theme. Storage for local files varies by browser. Use fictional data only.

The prototype demonstrates an LWC rebuild. The record frame, permissions and presence are simulated. Generation, email, ZIP and combined PDF actions show their outcomes locally. File links preview sample content. Studio can download watermarked test files. No files are uploaded or messages sent.

## Screen index

| Screen                                       | Try it                                                                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Home](prototype/index.html)                 | Resume a draft, review failures, start a template or update the setup checklist.                                                                        |
| [Gallery](prototype/gallery.html)            | Search, sort, filter or open a card menu. Try [installing samples](prototype/gallery.html?empty=1).                                                     |
| [New template](prototype/gallery.html?new=1) | Start blank, copy a sample or choose Word. Leave the file empty for an example. Review mappings and warnings before converting to HTML or keeping Word. |
| [Studio](prototype/studio.html)              | Inspect a repeat, fix a problem, try read-only mode, switch personal and shared preview records, compare releases and publish with a note.              |
| [Studio · Test](prototype/studio.html?test)  | Add Design lab, Campus refit and Archive move. Run tests, inspect a result, fill a coverage gap and review the set in Publish.                          |
| [Word Studio](prototype/studio.html?id=2)    | Jump between tags and problems. Replace the source to change tags.                                                                                      |
| [Opportunity](prototype/record.html)         | Choose PDF or Word, enlarge the preview, generate or email. The Card state selector demonstrates both roles, empty, progress, success and failure.      |
| [Bulk generate](prototype/bulk.html)         | Choose ZIP or combined PDF, follow progress, then open individual files or the run log.                                                                 |
| [Generation history](prototype/history.html) | Filter by delivery or status. Open a file or inspect retry eligibility under Why it failed.                                                             |

## Test a draft

Test sits beside Visual and Code (Tags for Word). Switching modes keeps the draft and the paper in place. The left rail holds the test set and results. The right rail shows which paths the set exercised and the health of the selected document. This leaves room to inspect the highlighted page while changing a test input, even at 1024 px.

[Light view with a cell warning](screenshots/test-light.png) · [Dark view with an override and limit warnings](screenshots/test-dark.png)

1. **Choose records.** Test opens one search box for the template’s object. Search by name, paste a 15- or 18-character Id or a Lightning record URL, or browse recent and awkward examples. Try `006000000000007AAA` or `https://example.lightning.force.com/lightning/r/Opportunity/006000000000009/view`. Suggestions use the fields and repeats in this draft. First floor has empty fields, Annex renewal hides the owner and Showroom launch has no products.
2. **Build a personal set.** The team’s shared preview record starts first. Remove any chip, including that one, without changing the team default. Changing the shared record in Preview puts the new default first. Only fixture identifiers and the default selection are kept per template in session storage. Remember in this browser moves them to local storage. Turning it off removes the remembered copy. No new Salesforce field is needed.
3. **Inspect results.** Entering Test checks the draft. Adding a record checks it immediately. Run tests repeats the set, and the refresh button repeats one record. Choose a thumbnail or name to inspect that record. The paper marks affected sections, including empty fields, restricted values and long product names. Archive move shows a failed merge and a diagnostic copy. Add a final page break in Visual to try the blank-page warning. Draft changes invalidate the results and overrides.
4. **Exercise branches.** Expand the true, false, populated or empty counts to see record names. Failed merges don’t count. Find a record adds and tests a matching fixture when available. Force either condition outcome or choose zero or 1–100 rows per repeat. The banner lists active overrides. Reset restores the data. Only the selected test preview, its health and its test files reflect overrides. Coverage, the set summary, Preview, publishing and real generation always use record values.
5. **Check limits and output.** Campus refit illustrates warnings at 80% of synchronous heap, CPU, query row and 3 MB direct upload limits. Times, usage, page layout and file sizes are illustrative. The offline renderer supports Studio’s simple section tags and splits sample tables every eight rows. PDF and Word download text proofs of the displayed pages with DRAFT / TEST on each page. These files use simplified formatting, with a limited Latin character set in PDF. Email me creates the same attachment for a simulated self-send. Nothing is saved to a record, Files or generation history.
6. **Publish.** Review runs the current set again without overrides. Individual failures are advisory. The existing checks for template syntax and a nonblank publish note still apply. Review tests returns to the set.

## Tokens

Use [tokens.css](prototype/tokens.css) as the offline palette. In `odStudioStyles` consume the following SLDS 2 global hooks with local fallbacks. Keep the authored page white in both themes. Pair blue values, purple repeats and green conditions with icons and text. Keep controls at least 24 CSS pixels across when scaling the page.

| Prototype properties, in order                    | LWC hooks, in order                                                           |
| ------------------------------------------------- | ----------------------------------------------------------------------------- |
| `--slds-g-spacing-1` through `--slds-g-spacing-5` | Same global spacing hooks                                                     |
| `--sp`                                            | `--slds-g-spacing-4` by default, `--od-panel-padding` at breakpoints          |
| `--slds-g-color-brand-base-50`, `--blue`          | `--slds-g-color-accent-1` for both                                            |
| `--active`, `--focus`                             | `--slds-g-color-accent-1`, `--od-focus`                                       |
| `--ink`, `--sub`, `--muted`                       | `--slds-g-color-on-surface-2`, `--slds-g-color-on-surface-1`, `--od-muted`    |
| `--panel`, `--soft`                               | `--slds-g-color-surface-1`, `--slds-g-color-surface-container-1`              |
| `--workspace`, `--dot`                            | `--slds-g-color-surface-container-2`, `--od-dot`                              |
| `--rule`, `--border`                              | `--slds-g-color-border-1`, `--slds-g-color-border-2`                          |
| `--hover`, `--tint`                               | `--od-hover`, `--slds-g-color-accent-container-1`                             |
| `--violet`, `--green`, `--warn`, `--danger`       | `--od-repeat`, `--od-condition`, `--od-warning-text`, `--od-error-text`       |
| `--line`, `--dim`, `--tag`, `--wash`              | `--od-frame-line`, `--od-frame-border`, `--od-frame-label`, `--od-frame-fill` |
| `--sans`, `--mono`                                | `--od-sans`, `--od-mono`                                                      |
| `--radius`, `--shadow`                            | `--slds-g-radius-border-2`, `--slds-g-shadow-2`                               |
| `--left`, `--right`                               | `--od-rail-width`, `--od-inspector-width`                                     |
| `--w`, `--h`, `--pad`, `--hit`                    | `--od-page-width`, `--od-page-height`, `--od-margin`, `--od-target-size`      |

## LWC inventory

Lightning owns app navigation and the record frame. Keep the rebuild in LWC for record pages and managed packaging. Proposed component boundaries follow.

| Surface                                       | LWC                                                                          |
| --------------------------------------------- | ---------------------------------------------------------------------------- |
| Overview and setup                            | `odHome`, `odSetupWizard`                                                    |
| Gallery, thumbnails and card menu             | `odStudioGallery`, `odStudioTemplateCard`                                    |
| Creation, Word upload and mapping             | `odStudioNewTemplate`, `odStudioWordImport`, `odStudioWordImportReview`      |
| Studio shell, focus mode, header and presence | `odTemplateStudio`, `odStudioHeader`, `odStudioPresence`                     |
| Rail, field tree, outline and blocks          | `odStudioFields`, `odStudioFieldPicker`, `odStudioOutline`, `odStudioBlocks` |
| Canvas, toolbar, chips and block frames       | `odStudioVisualEditor` owns the selection and editable DOM                   |
| Code, suggestions and Word checklist          | `odStudioCodeEditor`, `odStudioTagMenu`, `odStudioWordTags`                  |
| Inspector and template settings               | `odStudioInspector`, `odStudioSettings`                                      |
| Preview, thumbnails and record controls       | `odStudioPreview`                                                            |
| Test lookup, shared default and personal set  | `odStudioTestRecords`                                                        |
| Runs, results, highlights and limits          | `odStudioTestRun`, `odStudioPreview`, `odStudioTestHealth`                   |
| Branch counts, matching records and overrides | `odStudioCoverage`                                                           |
| Test downloads and self-send                  | `odStudioTestOutputs`, `odEmailComposer`                                     |
| Status bar, problems and command palette      | `odStudioStatus`, `odStudioProblems`, `odStudioCommands`                     |
| Timeline, comparison and publish note         | `odStudioVersions`, `odStudioDiff`, `odStudioPublish`                        |
| Record card, email and bulk results           | `odGenerateDocument`, `odEmailComposer`, `odBulkGenerate`                    |
| Log and retry                                 | `odGenerationHistory`, `odRetryGeneration`                                   |

Store the publish note on the version and the shared preview record on the template. Use a Platform Event for presence. These are design decisions for the rebuild. This reference ships no metadata.

## Keyboard and focus

- Tab follows visual order from header to content. Shift+Tab reverses it. Enter or Space activates buttons and chips. Provide button equivalents for drag actions.
- F6 cycles through header, rail, canvas, inspector and status, skipping hidden regions. Shift+F6 reverses direction. Other screens alternate header and main.
- In Studio, Ctrl or Cmd with K opens commands, Enter toggles preview, Shift+Enter opens publish review, S saves, Z undoes and Shift+Z redoes. Outside text inputs, `/` searches fields and `?` lists shortcuts.
- Arrow keys move through suggestions and menus. Enter chooses. Escape dismisses the innermost suggestion, menu or dialog before Problems and focus mode. Dialogs contain focus and return it to the opener on dismissal.
- In Test, `/` focuses the record box. Up and Down move through matches with focus in the input. Enter adds the match, Escape closes the list and Tab continues to the test set. F6 reaches the results rail, preview and coverage inspector. Use Enter or Space to expand coverage counts.
- At 1024 px, contract secondary tools and scale paper. At 1440 px, retain both side panels. Keep focus rings visible and honor reduced motion.

See [Studio notes](prototype/NOTES.md) for editing and rendering constraints.
