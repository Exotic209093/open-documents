# Open Documents design reference

Open [index.html](prototype/index.html) from a local checkout in a current desktop browser. No install, server, Salesforce session or network is needed. Use Chrome or Edge with local storage enabled so the pages can share drafts, history and theme. Storage for local files varies by browser. Use fictional data only.

The prototype demonstrates an LWC rebuild. The record frame, permissions and save conflicts are simulated. Generation, email, ZIP and combined PDF actions show their outcomes locally. File links preview sample content. Studio can download watermarked test files. No files are uploaded or messages sent.

## Screen index

| Screen                                                            | Try it                                                                                                                                                  |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Home](prototype/index.html)                                      | Resume a draft, review failures, start a template or update the setup checklist.                                                                        |
| [Gallery](prototype/gallery.html)                                 | Search, sort, filter or open a card menu. Try [installing samples](prototype/gallery.html?empty=1).                                                     |
| [Data Models](prototype/datamodels.html)                          | Filter by object or publication state, see which templates use a model and open the row menu.                                                           |
| [New model](prototype/datamodels.html?new=1)                      | Choose a root and start blank, from the current tags of a template or from a sample.                                                                    |
| [Model builder](prototype/datamodel.html)                         | Expand Account or Tasks, edit HardwareLines, curate fields and inspect a query group.                                                                   |
| [Account hierarchy](prototype/datamodel.html?c__modelId=accounts) | Expand the 49 hidden hops under Parent or set recursion depth on Subsidiaries.                                                                          |
| [Model preview and budget](prototype/datamodel.html?node=8)       | Try a heavy record, inspect the data and fix the unbounded Contacts list.                                                                               |
| [Versions and publish](prototype/datamodel.html?c__modelId=quote) | Compare the draft with v3, check pinned templates and publish with a note.                                                                              |
| [Studio · Data](prototype/studio.html?id=0)                       | Use Quote data v3, drill through Account to Contacts and switch model versions.                                                                         |
| [New template](prototype/gallery.html?new=1)                      | Start blank, copy a sample or choose Word. Leave the file empty for an example. Review mappings and warnings before converting to HTML or keeping Word. |
| [Studio](prototype/studio.html)                                   | Inspect a repeat, fix a problem, choose a preview record, simulate a save conflict, compare releases and publish with a note.                           |
| [Studio · Test](prototype/studio.html?test)                       | Add Design lab, Campus refit and Archive move. Run tests, inspect a result, fill a coverage gap and review the set in Publish.                          |
| [Word Studio](prototype/studio.html?id=2)                         | Jump between tags and problems. Replace the source to change tags.                                                                                      |
| [Opportunity](prototype/record.html)                              | Choose PDF or Word, enlarge the preview, generate or email. The Card state selector demonstrates both roles, empty, progress, success and failure.      |
| [Bulk generate](prototype/bulk.html)                              | Choose ZIP or combined PDF, follow progress, then open individual files or the run log.                                                                 |
| [Generation history](prototype/history.html)                      | Filter by delivery or status. Open a file or inspect retry eligibility under Why it failed.                                                             |

## Data models

[Quote data, light](screenshots/model-light.png) · [Record preview, dark](screenshots/model-dark.png) · [Studio Data panel](screenshots/model-studio.png)

The app tab opens a gallery of full-width cards. Each row aligns the object, publication state, node count, depth, query estimate and template usage. Select the usage count to open a published dependant in Studio. The builder accepts `c__modelId` and an optional numeric `node`. Drafts, releases and notes are local to this browser. Use fictional inputs only.

1. **Build the graph.** Lookups grow left of the root and lists grow right. A relationship pointing back toward the root stacks below its parent. The dashed branch finds unrelated records by criteria. Use the plus on either edge of a card, or the inspector’s relationship buttons. The disclosure shows child counts or the length of a collapsed lookup chain. Hover a query number to highlight nodes fetched together. Drag the dotted canvas to pan, use Ctrl+wheel or the zoom buttons, Fit the whole graph or Focus on the selected path. The outline shares selection and expansion with the graph.
2. **Choose what to expose.** Find a field or relationship across the sample schema, then add its path or copy a tag. Search starts at three steps and extends to five. The rail also searches existing aliases. Use Node for alias, filters, sort, per-parent limit and required access. Fields pins the values authors see. Strict model hides the additional field groups. Try Account → Contacts → Cases, Tasks → What for `typeOf`, Buyers for `link.Role`, Ancestors for `@depth` and `$Data.Terms` for a match against a field on the root. Use the rollup rail to count or total rows.
3. **Preview a record.** Search by name, 15- or 18-character Id or Lightning URL. Try Juniper Labs, Campus refit (`006000000000005AAA`) or First floor with a missing account. Tree shows counts and representative values. Show in graph selects the source. Data in the inspector shows up to 25 rows. JSON samples up to three rows per list and one nested row. Queries illustrates which nodes share a step. Suggested compares five fixtures. Save as stats keeps counts.
4. **Check the budget.** The footer shows queries, rows, heap and CPU. Open it to review the suggested execution mode, see a batch size, inspect individual steps or add a limit of 50 to Account → Contacts. The query allowance is about 85 now or 185 in the background. The heavy example changes the verdict. Estimates and sample timings illustrate the proposed planner.
5. **Publish and bind.** History shows snapshots, template pins, a node comparison and Restore as draft. Publish shows the changes since the live version and an example of two missing fields in Order Confirmation. Publishing a model leaves existing template pins unchanged. Choose a published version for the same root in Template settings or use Switch model version in Data. Republish the template to pin its new choice. In a fresh library, Opportunity Quote starts on Quote data v3. Existing browser drafts can opt in through settings. Open model opens the editable graph in a new tab.

This is a design reference. The schema, compatibility checks, validation, query steps, budgets and returned values are simulations. Import from tags recognizes simple dotted paths and loops. The inspector edits a local definition. Filters and expressions do not run against Salesforce. Studio shows the pinned field tree, inserts tags, loops and tables and uses its existing sample renderer. It does not execute the model. No org, model metadata or graph library is required.

## Test a draft

Test sits beside Visual and Code (Tags for Word). Switching modes keeps the draft and the paper in place. The left rail holds the test set and results. The right rail shows which paths the set exercised and the health of the selected document. This leaves room to inspect the highlighted page while changing a test input, even at 1024 px.

[Light view with a cell warning](screenshots/test-light.png) · [Dark view with an override and limit warnings](screenshots/test-dark.png)

1. **Choose records.** Test opens one search box for the template’s object. Search by name, paste a 15- or 18-character Id or a Lightning record URL, or browse recent and awkward examples. Try `006000000000007AAA` or `https://example.lightning.force.com/lightning/r/Opportunity/006000000000009/view`. Suggestions use the fields and repeats in this draft. First floor has empty fields, Annex renewal hides the owner and Showroom launch has no products.
2. **Build a personal set.** Start with one sample record. Remove any chip or add records in the order you want. Preview has its own record picker. Test stores only the selected fixture IDs per template in session storage. Remember in this browser moves them to local storage. Turning it off removes the remembered copy.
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
| Data Models tab, gallery and creation         | `odDataModels`, `odDataModelGallery`, `odDataModelNew`                       |
| Builder, relationship graph and outline       | `odDataModelBuilder`, `odDataModelGraph`, `odDataModelOutline`               |
| Schema search, inspector and filters          | `odDataModelSearch`, `odDataModelInspector`, `odDataModelFilter`             |
| Record preview, steps and budget              | `odDataModelPreview`, `odDataBudget`                                         |
| Version comparison, usage and publish         | `odDataModelVersions`, `odDataModelDiff`, `odDataModelPublish`               |
| Studio model binding and alias tree           | `odStudioSettings`, `odStudioData`, `odStudioFieldPicker`                    |
| Creation, Word upload and mapping             | `odStudioNewTemplate`, `odStudioWordImport`, `odStudioWordImportReview`      |
| Studio shell, focus mode and header           | `odTemplateStudio`, `odStudioHeader`                                         |
| Rail, field tree, outline and blocks          | `odStudioFields`, `odStudioFieldPicker`, `odStudioOutline`, `odStudioBlocks` |
| Canvas, toolbar, chips and block frames       | `odStudioVisualEditor` owns the selection and editable DOM                   |
| Code, suggestions and Word checklist          | `odStudioCodeEditor`, `odStudioTagMenu`, `odStudioWordTags`                  |
| Inspector and template settings               | `odStudioInspector`, `odStudioSettings`                                      |
| Preview, thumbnails and record controls       | `odStudioPreview`                                                            |
| Test lookup and personal set                  | `odStudioTestRecords`                                                        |
| Runs, results, highlights and limits          | `odStudioTestRun`, `odStudioPreview`, `odStudioTestHealth`                   |
| Branch counts, matching records and overrides | `odStudioCoverage`                                                           |
| Test downloads and self-send                  | `odStudioTestOutputs`, `odEmailComposer`                                     |
| Save status, conflicts, problems and commands | `odStudioStatus`, `odStudioProblems`, `odStudioCommands`                     |
| Timeline, comparison and publish note         | `odStudioVersions`, `odStudioDiff`, `odStudioPublish`                        |
| Record card, email and bulk results           | `odGenerateDocument`, `odEmailComposer`, `odBulkGenerate`                    |
| Log and retry                                 | `odGenerationHistory`, `odRetryGeneration`                                   |

Store the publish note on the version. This reference ships no metadata.

## Save conflicts

In [Studio](prototype/studio.html), press Ctrl or Cmd with K and choose **Simulate save conflict**. The [status bar](screenshots/studio-light.png) identifies who saved a newer draft and when. Editing stays available while autosave and publishing pause.

- **Review changes** opens version comparison with your current draft on the left and Sam’s newer draft on the right. Closing comparison leaves the conflict unresolved.
- **Keep mine** saves your current edits over the newer draft. **Load theirs** replaces your edits with Sam’s draft. Both resume autosave and leave published versions unchanged.

The prototype simulates Sam’s change locally. In the rebuild, check the draft revision on save and check again when resolving a conflict.

## Keyboard and focus

- Tab follows visual order from header to content. Shift+Tab reverses it. Enter or Space activates buttons and chips. Provide button equivalents for drag actions.
- F6 cycles through header, rail, canvas, inspector and status, skipping hidden regions. Shift+F6 reverses direction. Other screens alternate header and main.
- In the model builder, F6 includes the open preview after the inspector. Each ARIA tree has one Tab stop and uses `aria-activedescendant`. Up and Down follow visible nodes in outline order. Right expands or enters the first child. Left collapses or goes to the parent. Home and End go to the first and last visible nodes. Type to find a visible alias. Space toggles a branch and Enter focuses its inspector. The left and right bracket keys add a lookup and a list respectively. Shift+arrows pan the graph.
- Ctrl or Cmd with K opens schema search and Enter with Ctrl or Cmd toggles the data drawer. In record search use Up and Down to choose a match, Enter to preview it and Escape to dismiss. Escape also exits graph Focus or closes the drawer.
- In Studio, Ctrl or Cmd with K opens commands, Enter toggles preview, Shift+Enter opens publish review, S saves, Z undoes and Shift+Z redoes. Outside text inputs, `/` searches fields and `?` lists shortcuts.
- Arrow keys move through suggestions and menus. Enter chooses. Escape dismisses the innermost suggestion, menu or dialog before Problems and focus mode. Dialogs contain focus and return it to the opener on dismissal.
- In Test, `/` focuses the record box. Up and Down move through matches with focus in the input. Enter adds the match, Escape closes the list and Tab continues to the test set. F6 reaches the results rail, preview and coverage inspector. Use Enter or Space to expand coverage counts.
- At 1024 px, contract secondary tools and scale paper. At 1440 px, retain both side panels. Keep focus rings visible and honor reduced motion.

See [Studio notes](prototype/NOTES.md) for editing and rendering constraints.
