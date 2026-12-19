# Security review readiness

Status: December 2026, for the AppExchange security review of the managed package. This page is the evidence pack: how data flows, how access is enforced, what third-party code ships, what Salesforce Code Analyzer reports, and a checklist against the review requirements.

Package version checked: `0.1.0-1` (unlocked build of the committed code, 96% Apex coverage). The managed `opendocs` version has the same metadata. Code Analyzer was run on the committed tree, with Salesforce Code Analyzer 5.15 (`sf code-analyzer`).

## 1. Architecture and data flow

Open Documents turns a Salesforce record into a document in three steps. **Merge** always runs in Apex, as the running user. **Render** runs in one of three places. **Save** writes a Salesforce File.

```
record --> Apex merge (user mode) --> merged HTML --> renderer --> PDF/DOCX bytes --> Salesforce File
                                                      |
                              in-browser (default for clicks) | native (Apex) | hosted (opt-in)
```

### Which renderer sees what

| Renderer       | Where it runs                                                     | Sees                                                  | Data leaves the org?                      | When it is used                                               |
| -------------- | ----------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------- |
| **In-browser** | The user's browser, inside the `odDocify` Lightning web component | Merged HTML, images from Files and static resources   | No                                        | A person clicks Generate (button, quick action)               |
| **Native**     | Salesforce's own PDF engine (`Blob.toPdf`), in Apex               | Merged HTML, images from Files (loaded by the engine) | No                                        | Flow, batch, API, Agentforce when no hosted renderer is on    |
| **Hosted**     | A container the customer runs (or the project hosts), over HTTPS  | Merged HTML only                                      | Yes, to the endpoint the admin configures | Flow, batch, API, Agentforce, only when the admin turns it on |

- Merge is the same code for all three. It runs `with sharing` and queries in user mode (section 2), so no renderer ever sees a field the running user cannot read.
- The hosted renderer is **opt-in and off by default** (`Document_Settings__mdt.Hosted_Renderer_Enabled__c` is `false`). It is reached through a **Named Credential** that the admin creates. The package ships no endpoint, no key and no Remote Site Setting. The service receives the merged HTML (and any inline images already embedded in it) in the request body, renders it in memory and returns the file. It stores nothing and does not log request bodies. See [hosted.md](hosted.md).
- Salesforce data never goes to any other external service. The package makes no other callouts.

### The in-browser renderer and Lightning Web Security

`odDocify` loads a WebAssembly build of the Docify engine from the `odDocify` static resource and renders in the user's browser. It runs inside **Lightning Web Security** (LWS), the namespace-isolated JavaScript sandbox that Lightning Experience uses. Notes for the reviewer:

- The wasm module is fetched from the static resource with a same-origin `fetch` and compiled with `WebAssembly.instantiate` on the bytes. WebAssembly compilation is not `eval`: it does not run JavaScript from a string, and the package contains no `eval`, `new Function` or string-based timers.
- The engine runs in the page's JavaScript realm, so it has the same access as any other LWC code. It does not fetch anything except the static resources and same-origin images.
- Images the template references are fetched with `credentials: "same-origin"` from static resources, then drawn into the PDF. Images from Salesforce Files (`/sfc/servlet.shepherd/version/download/<id>`) are read in user mode through `ODFileImageController.getImage`, which returns only PNG, JPEG, GIF, BMP or WebP Files up to 3 MB that the user can already read. A ContentVersion over 3 MB is read through the upload bridge (below), also as the user. External image URLs are not fetched by the browser renderer.
- The generated bindings file `lwc/odDocify/docifyGlue.js` is third-party generated code (see section 5).

### The upload bridge (`ODUploadBridge` Visualforce page)

Lightning components cannot send more than about 4 MB to Apex, and the base64 encoding of a PDF is a third larger than the file. So a PDF over about 3 MB cannot go through an `@AuraEnabled` method. For those, the in-browser renderer hands the bytes to a hidden iframe that loads the `ODUploadBridge` Visualforce page. The page inserts the file through the REST API (`POST /services/data/v68.0/sobjects/ContentVersion`, multipart, up to 2 GB).

The page uses `{!JSENCODE($Api.Session_ID)}` as the Bearer token for that call. Why this is safe, and why Code Analyzer's `AvoidUnauthorizedApiSessionIdInVisualforce` warning is accepted:

- The token is only used for same-origin REST calls on the org's own Visualforce domain (`/services/data/...` relative URL). It is never sent anywhere else, never logged, and never stored.
- The page accepts `postMessage` events **only** from the org's own Lightning origin, derived from its own host name. Any other origin is ignored. It also replies only to the origin that sent the request, so no other frame can read the result.
- The record Id is validated against `^[a-zA-Z0-9]{15,18}$`, the file name is truncated and sanitised before it goes into the multipart header, and the multipart body is built from validated parts.
- The page has `cache="false"`, `showHeader="false"` and no input fields. It renders no record data and loads no external script (no `<script src>`, no CSS includes).
- The session ID is the session of the **user who opened the page**. The call is made with that user's access, so the File is created with their CRUD, FLS and sharing. The page cannot do anything the user could not do in the same browser.
- Only users who are on the page's access list (profile or permission set) can load it.

This is the same pattern Salesforce documents for large file uploads from Lightning. It is only needed above 3 MB. Documents below that size use `ODGenerateController.complete` and never touch the bridge.

The bridge also reads Salesforce Files pictures over the 3 MB that `ODFileImageController.getImage` returns (message `od-fetch`). A Lightning page cannot read `/sfc/servlet.shepherd/version/download/<id>` itself, because the servlet redirects to the org's file domain, so the renderer asks the bridge, which calls `GET /services/data/v68.0/sobjects/ContentVersion/<id>/VersionData` with the same session. Only Ids that match `^068[a-zA-Z0-9]{12}([a-zA-Z0-9]{3})?$` (ContentVersion) are requested, at most 100 per message; anything else is answered with an error and not requested. The REST API applies the user's own sharing, so the page returns only Files the user can already open, and it sends the bytes only to the Lightning origin that asked.

### The browser extension

The Open Documents Companion browser extension (`extension/`) is a **separate, optional product**. It is not part of the Salesforce package and it is not in the security review scope. It is for template authors, makes images, and uploads them as Files with the user's own session. See [extension.md](extension.md) for its permissions and privacy table. Nothing in the package depends on it.

## 2. CRUD and field-level security

All Apex that the UI or automation calls is declared `with sharing` and enforces object and field access for the running user.

- **Queries use `WITH USER_MODE`** (static SOQL) or `Database.queryWithBinds(..., AccessLevel.USER_MODE)` (dynamic SOQL, built only from field and object names that the template compiler validated against the schema, with bind variables for values).
- **DML uses `Database.insert/update(..., AccessLevel.USER_MODE)`** everywhere (templates, versions, generations, Files, sample installer, setup). A missing permission raises an error the UI shows as a readable message. One field is written in system mode: `ODTemplateController.recordPublisher` sets `Document_Template_Version__c.Published_By__c` to the running user, after that user's own user-mode publish, because the field is read-only in both permission sets so nobody can name someone else as the publisher.
- **Data resolver fallback.** `ODDataResolver` first queries in user mode. If that throws because a field or relationship in the template is not readable, it describes the object (`isAccessible`), re-runs the same query, and passes the rows through `Security.stripInaccessible(AccessType.READABLE, ...)`. Removed fields render blank, and a warning names each one. The fallback never widens access: `stripInaccessible` removes exactly what user mode would have blocked, so one unreadable field does not fail a whole document. This is the one place a query runs with `AccessLevel.SYSTEM_MODE`, and it is always followed by `stripInaccessible`.
- **Dynamic field names come from the template.** `ODQueryPlanner` only emits fields that exist on the object (checked with `Schema` describe) and drops anything else with a warning. A template cannot inject SOQL.
- **Merge output is escaped.** Every `{{ }}` output is HTML-escaped. Triple braces (`{{{ }}}`) and every email body pass through the merge engine's sanitiser, which repeats until its output stops changing (no `<script>` or similar elements, no `on*`, `srcdoc` or `formaction` attributes, no `javascript:`, `vbscript:` or HTML `data:` URLs, no script in styles, and no unclosed tag or attribute quote left at the end).
- **Merged values in attributes are checked.** The compiler records which attribute each tag sits in. A value merged into a link or image attribute (`href`, `src`, `action` and similar) that is not a safe URL becomes `#`; one merged into a `style` that could run script is left out; one merged into an `on*` or `srcdoc` attribute or a `<script>` element is always left out. Each adds a warning to the merge result. The rules are in [contracts.md](contracts.md#template-language).
- **Permission sets.** `Open_Documents_Admin` and `Open_Documents_User` list every Apex class and every field the UI uses. The package grants nothing through profiles.
- **Apex REST.** `ODGenerateRest` is `global with sharing`, needs an authenticated user, and runs the same user-mode merge. It exposes no data other than the generated file's download link.
- **Users without a permission set** get a readable refusal (`You don't have access to Open Documents. Ask your Salesforce admin to assign you the Open Documents User permission set.`) from the Generate card, packs, REST, the Flow and Agentforce action and batches, through `ODTemplateAccess.checkCanGenerate()`, instead of a raw query or DML error.
- **Tests.** Most Apex tests run as a generated user holding **Open Documents Admin**, which has View All and Modify All, so they cannot show a missing grant or a sharing leak on their own. The evidence for this section is `ODPermissionMatrixTest`, which runs the entry points as real users:
  - as **Open Documents User**: the in-browser path (`prepare`, `complete`, `completeUploaded`, `fail`), `generateNative`, email (`getEmailDefaults`, `emailDocument`), packs (`getPacks`, `preparePack`), `ODGenerateDocumentAction`, `ODGenerateRest` and `ODBatchGenerate` all succeed, and the User can read every Open Documents field;
  - with two **Open Documents Users**: `getHistory` and `getMetrics` return only each user's own Private generations, and `complete`, `completeUploaded`, `fail`, `getEmailDefaults` and `emailDocument` on the other user's generation fail with `Generation not found, or you don't have access to it.`;
  - as a Standard User with no Open Documents permission set: `getTemplates`, `prepare`, `preparePack`, `generateNative` and `ODGenerateDocumentAction` return the readable refusal above and log nothing;
  - as **Open Documents User**: `ODTemplateController.saveDraft` and `publish` fail and the template is unchanged;
  - as **Open Documents User**: `ODDataModelController` reads models, and its create, save, rename and delete fail; `ODDataModelsRest` answers GET and refuses PUT and POST publish with 403 `NO_ACCESS` (`ODDataModelControllerTest`, `ODDataModelsRestTest`); the data preview returns only the user's own visible rows, and SOQL text only to users who can edit models (`ODDataModelPreviewTest`);
  - the permission sets themselves (through `SetupEntityAccess`, because `System.runAs` does not enforce Apex class access): every entry point class is granted to **Open Documents User**, and `ODTemplateController`, `ODDataModelController`, `ODSetupController` and `ODSampleInstaller` only to **Open Documents Admin**.
- **Shield Platform Encryption.** Name searches on encrypted fields (Find Records by Name, the Studio record picker) use SOSL with `AccessLevel.USER_MODE` through `ODRecordSearch`; the search text is escaped before it goes into the FIND clause. Merge, generation and email were checked in an org with encrypted Account Name, Contact name and Email, Opportunity Description and Case Subject (see the [admin guide](admin-guide.md#shield-platform-encryption)).

## 3. Sharing model

| Object                         | Organisation-wide default           | Why                                                                                                                                                                                            |
| ------------------------------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Document_Template__c`         | Public Read/Write                   | Templates are shared design assets. Who can edit them is controlled by the permission sets (Admin edits; User reads).                                                                          |
| `Document_Template_Version__c` | Controlled by Parent                | Master-detail child of the template.                                                                                                                                                           |
| `Document_Pack__c`             | Public Read/Write                   | Same as templates.                                                                                                                                                                             |
| `Document_Pack_Item__c`        | Controlled by Parent                | Master-detail child of the pack.                                                                                                                                                               |
| `Document_Generation__c`       | Private                             | Audit rows can name customer records. A user sees their own rows; the Admin permission set grants View All and Modify All on every Open Documents object, for support and the usage dashboard. |
| `Document_Settings__mdt`       | n/a (custom metadata)               | Org-wide settings. Edited by admins in Setup.                                                                                                                                                  |
| `Document_Setup_Status__c`     | n/a (protected list custom setting) | Results of settings deployments from the setup wizard. Written only by the package; subscribers cannot see it.                                                                                 |

Generated documents are Salesforce Files linked to the record with `FirstPublishLocationId`, so Salesforce's file sharing (inherited from the record) applies. A user who cannot see the record cannot see the File.

**Integrity of the generation log and template versions.** Users need edit access to their own `Document_Generation__c` rows so the package can finish them in user mode. The validation rule `Finished_Generation_Read_Only` stops anyone changing a row once it is Succeeded, Failed or Cancelled (status, record, template version, renderer, output file and format, pack, error, timings and content hash); `Email_Log_Kept` lets a later email be logged but stops `Emailed_To__c` and `Emailed_At__c` being cleared. Field history tracks `Status__c`, `Output_File_Id__c` and `Emailed_To__c`. On `Document_Template_Version__c`, `Published_Version_Read_Only` keeps a Published or Archived version's HTML, CSS, query plan, number, template, publish date and source Word file unchanged and stops it going back to Draft, and `Published_By__c` records who published it (read-only in both permission sets). See [contracts: Record integrity](contracts.md#record-integrity).

Remaining limit: a user with create access on `Document_Generation__c` can still insert a row directly, for example through the API. Rows the package writes are identified by `CreatedBy` and by the linked File (`Output_File_Id__c`), which the package saves in the same transaction; a hand-made row has no File produced by a generation.

## 4. Static resources and licences

| Resource        | What                                                                               | Licence                                                                                                                                                                      |
| --------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `odDocify`      | Zip with `docify_wasm_bg.wasm`, the compiled Docify layout engine, and its licence | Docify Binary Licence (`vendor/docify/LICENSE`). Free to use and redistribute unmodified as part of Open Documents. Source is not public. Not Apache-2.0.                    |
| `odDocifyFonts` | Outfit (regular, bold) and DejaVu Sans                                             | SIL Open Font License 1.1 (Outfit) and the DejaVu font licence (DejaVu Sans). Licence texts are inside the resource. The engine's built-in Liberation fonts are SIL OFL 1.1. |
| `odPdfLib`      | `pdf-lib`, used only to join several PDFs into one pack                            | MIT. Vendored unmodified, no network access.                                                                                                                                 |
| `odCodeMirror`  | CodeMirror 6 and Lezer, the Template Studio code editor (one minified script)      | MIT (`vendor/codemirror/LICENSE`, also at the top of the script). Unmodified packages pinned in `vendor/codemirror/package-lock.json`; no network access.                    |
| `odSamples`     | Sample template HTML and CSS (built from `samples/templates/`)                     | Apache-2.0, like the rest of the repository.                                                                                                                                 |

- `lwc/odDocify/docifyGlue.js` is the generated JavaScript binding for the wasm module. It is covered by the Docify Binary Licence, not by Apache-2.0.
- All other code in the package is Apache-2.0. `vendor/docify/README.md` lists the compiled files and how the maintainer rebuilds them.
- `vendor/codemirror/README.md` lists the CodeMirror package versions and how to rebuild `odCodeMirror` (`node scripts/build-codemirror.mjs`).
- `retire-js` found no known vulnerable JavaScript libraries in the LWC folder or the static resources (section 5).

## 5. Code Analyzer results

Commands (run from an export of the committed tree):

```sh
sf code-analyzer run --workspace force-app --target force-app --rule-selector Recommended --output-file C:\tmp\od-ca-full.html --output-file C:\tmp\od-ca-full.json
sf code-analyzer run --workspace force-app --target force-app --rule-selector Recommended --rule-selector AppExchange --rule-selector Security --output-file C:\tmp\od-ca-wide.json
sf code-analyzer run --workspace force-app --target force-app/main/default/lwc --target force-app/main/default/staticresources --rule-selector retire-js --rule-selector eslint
```

`npm run scan` runs the second command and compares its findings with the accepted findings in [code-analyzer-baseline.json](code-analyzer-baseline.json), which links each entry to its justification below. It fails on a new Security, AppExchange, High or Critical finding (see [CONTRIBUTING.md](../CONTRIBUTING.md#code-analyzer)).

The first command is the Recommended set. The second adds the **AppExchange** and **Security** rule tags and the Graph Engine (`sfge`), which the AppExchange review also uses. The third runs the `retire-js` and `eslint` engines on the LWC code and static resources. The HTML report is at `C:\tmp\od-ca-full.html` on the maintainer's machine; rerun the command to regenerate it.

### Summary: Recommended selector

371 violations in 52 files.

| Severity     | Count | Engines                                              |
| ------------ | ----: | ---------------------------------------------------- |
| 1 (Critical) |     1 | `flow` (engine start-up error, not a finding, below) |
| 2 (High)     |     0 |                                                      |
| 3 (Moderate) |   145 | `pmd` 113, `eslint` 32                               |
| 4 (Low)      |   223 | `pmd` 180, `eslint` 43                               |
| 5 (Info)     |     2 | `cpd` 2                                              |

By engine: `pmd` 293, `eslint` 75, `cpd` 2, `flow` 1, `retire-js` 0, `regex` 0.

The one Critical is `UninstantiableEngineError` from the `flow` engine: it could not find Python 3.10 or later on that run. It is not a code finding. The package contains no Flow metadata, so the engine has nothing to scan. A later run with Python configured started the engine and reported nothing.

### Summary: Recommended + AppExchange + Security (with Graph Engine)

382 violations in 54 files: 9 High, 148 Moderate, 223 Low, 2 Info. The 9 High are all from the Graph Engine and all are false positives (below). The additional Moderate items are the three AppExchange-tagged findings (below).

### Security-tagged and High findings

| Finding                                                                                                                                                                                                                                                                                                                                                               | Rule (engine)                                                               | Verdict                   | Justification                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 9 × "FLS validation is missing" for insert/update on `Document_Generation__c`, `Document_Template__c`, `Document_Template_Version__c`, `ContentDocumentLink` (`ODGenerateController` lines 152, 232, 266; `ODTemplateController` lines 287, 295, 328, 341, 421, 422; a later scan also reports the user-mode `PermissionSetAssignment` insert in `ODSetupController`) | `ApexFlsViolation` (sfge), severity 2 (High)                                | **False positive**        | Every one of these statements is `Database.insert(x, AccessLevel.USER_MODE)` or `Database.update(x, AccessLevel.USER_MODE)`. User mode enforces CRUD and FLS. The Graph Engine (in developer preview) does not recognise `AccessLevel.USER_MODE` as a check. The review accepts user-mode DML as enforcement. No change needed.                                                               |
| `ODGenerationJob.Cleanup` has no sharing declaration                                                                                                                                                                                                                                                                                                                  | `ApexSharingViolations` (pmd), severity 3                                   | **Fix owed (minor)**      | The `Finalizer` inner class runs DML and SOQL (user mode) but does not declare a sharing model. Add `with sharing` (or `inherited sharing`) to `public class Cleanup implements Finalizer`. Owner: Apex agent.                                                                                                                                                                                |
| `ODUploadBridge.page` line 15: `$Api.Session_ID` use                                                                                                                                                                                                                                                                                                                  | `AvoidUnauthorizedApiSessionIdInVisualforce` (pmd, AppExchange), severity 3 | **Documented, accepted**  | Same-origin REST upload on the org's Visualforce domain, accepts messages only from its own Lightning origin, needed for files over 3 MB. See section 1. Explain it in the review submission notes.                                                                                                                                                                                           |
| `Document_Settings__mdt.Named_Credential__c`                                                                                                                                                                                                                                                                                                                          | `ProtectSensitiveData` (pmd, AppExchange), severity 3                       | **False positive**        | The field holds the **API name** of a Named Credential (for example `OD_Renderer`), not a token or secret. Keys live in an External Credential that the admin creates and that Salesforce encrypts. The field cannot reveal a credential.                                                                                                                                                     |
| `Document_Generation__c.Content_Hash__c`                                                                                                                                                                                                                                                                                                                              | `ProtectSensitiveData` (pmd, AppExchange), severity 3                       | **False positive**        | The rule matches the word Hash in the field name. The field holds the SHA-256 of a generation's merged HTML, output format, renderer and watermark, a fingerprint for comparing documents. It is not a credential, token or password hash, and nothing authenticates with it.                                                                                                                 |
| Jest test files under `__tests__` (`odGenerateDocument`, `odGenerateDocumentFlow`, `odTemplateStudio`), `bubbles` and `composed` both true                                                                                                                                                                                                                            | `AvoidLwcBubblesComposedTrue` (pmd, AppExchange), severity 3                | **False positive**        | The events are the tests' stand-ins for platform events that bubble and are composed (`CloseActionScreenEvent`, `FlowAttributeChangeEvent`, a key press). `.forceignore` excludes `__tests__` from the package, so none of it is deployed. Each file has its own baseline entry.                                                                                                              |
| `docifyGlue.js`                                                                                                                                                                                                                                                                                                                                                       | `DetectCopyPasteForJavascript` (cpd), severity 5                            | **Third-party generated** | wasm-bindgen output for the Docify engine. The file is not hand-written and is regenerated by `scripts/build-docify.mjs`. It produced no `eslint` or `pmd` findings in the Recommended set (the generated header disables lint). Rules that scan generated bindings (`no-eval`-style and `Function` constructor checks) found nothing: the glue uses `WebAssembly.instantiate` and no `eval`. |

No `ApexCRUDViolation`, `ApexSOQLInjection`, `ApexXSSFromURLParam`, `ApexOpenRedirect`, `ApexInsecureEndpoint`, `ApexSuggestUsingNamedCred` or hard-coded credential rule fired.

### Graph Engine coverage note

`sfge` reported internal errors on 5 entry points (path evaluation timed out after 30,000 ms on `ODTemplateController` line 433, and a parameter-ranking error on `ODQueryPlanner.ObjectInfo`). Those paths were skipped by the tool, not cleared by it. All of them query with `WITH USER_MODE` or `AccessLevel.USER_MODE` (checked by reading the code). If the AppExchange scanner reports the same skip, point to this section.

### retire-js

No known-vulnerable JavaScript libraries in `lwc/` or `staticresources/`. The wasm module and the fonts are not JavaScript libraries and are outside retire-js's scope.

### ESLint on the LWC code

The Recommended `eslint` set reported 75 findings in LWC code, none Security-tagged:

| Rule                                            | Count | Verdict and reason                                                                                                                                                                                                        |
| ----------------------------------------------- | ----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@salesforce-ux/slds/no-hardcoded-values-slds2` |    43 | Low. CSS values (spacing, sizes) that should use SLDS styling hooks. A design-system hygiene item, not security. Tracked for the LWC agent; most are in `odStudioVisualEditor.css` (17) and `odGenerateDocument.css` (8). |
| `@lwc/lwc-platform/no-inline-disable`           |    27 | Moderate. `// eslint-disable-next-line @lwc/lwc/no-async-operation` before timers that guard network timeouts. Each has a comment saying why. 14 are in shipped files; the rest in tests.                                 |
| `@lwc/lwc/no-unexpected-wire-adapter-usages`    |     3 | Test files only (`odTemplateStudio.test.js`).                                                                                                                                                                             |
| `prefer-const`                                  |     2 | `odDocify.js` lines 397 and 398 (`timer`, `onMessage`). Style. Easy fix: declare after use or use `let` with an assignment.                                                                                               |

A stricter ESLint selector (every rule, not just Recommended) reports 1,872 style findings (`no-magic-numbers`, `sort-keys`, `one-var`, `no-underscore-dangle`) and 9 `no-promise-executor-return` findings in Jest tests. None are security rules, and none apply to deployed code that handles data. The project's own ESLint config (`@salesforce/eslint-config-lwc`) passes in `npm run verify`.

### Other Recommended-set findings (not security)

`ApexDoc` 171 (Low, missing doc comments on methods), `CyclomaticComplexity` 47, `CognitiveComplexity` 32, `ExcessiveParameterList` 16, `NcssCount` 11, `ApexUnitTestClassShouldHaveRunAs` 8 (test classes that run as the default user on purpose, to prove admin behaviour), `AvoidDeeplyNestedIfStmts` 3, `FieldDeclarationsShouldBeAtStart` 2, `TooManyFields` 1, `AvoidDebugStatements` 1 (a test class). These are design and style rules. They do not block AppExchange review.

## 6. Checklist against AppExchange security review requirements

| Requirement                                            | Status         | Evidence                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enforce CRUD and FLS on every data access              | Met            | User-mode SOQL and DML throughout. `stripInaccessible` fallback in `ODDataResolver`. Section 2. Nine Graph Engine findings are false positives.                                                                                                                                             |
| Sharing declared on every class                        | Met, one minor | All top-level classes are `with sharing`. `ODGenerationJob.Cleanup` inner class needs a declaration (section 5).                                                                                                                                                                            |
| No SOQL or XSS injection                               | Met            | Bind variables for values; field and object names validated against the schema. HTML output escaped; sanitiser on triple braces and email bodies; URL and style checks on values merged into attributes. No `ApexSOQLInjection` or XSS rule fired.                                          |
| No hard-coded credentials, secrets or keys             | Met            | No `AvoidHardcodedCredentials*` rule fired. The hosted renderer key lives in an External Credential the admin creates. `Named_Credential__c` stores a name only.                                                                                                                            |
| TLS only                                               | Met            | No `http://` endpoints, no Remote Site Settings in the package. The hosted renderer is reached through a Named Credential; the docs require an HTTPS URL.                                                                                                                                   |
| No `eval`, `new Function` or string timers             | Met            | Searched `lwc/` (non-test) and the Visualforce page. WebAssembly compilation is not `eval`.                                                                                                                                                                                                 |
| Content Security Policy respected                      | Met            | No inline event handlers, no external scripts, no CSS includes in the Visualforce page. No CSP relaxations needed.                                                                                                                                                                          |
| Trusted URLs / Trusted Sites                           | None needed    | The package loads nothing from outside the org. The hosted renderer uses a Named Credential, which is not a CSP setting.                                                                                                                                                                    |
| No Remote Site Settings that disable protocol security | Met            | None shipped.                                                                                                                                                                                                                                                                               |
| LWC / Aura: no `bubbles + composed` events             | Met            | Only in a test file that is not deployed.                                                                                                                                                                                                                                                   |
| Lightning Web Security compatible                      | Met            | The renderer runs under LWS in scratch orgs (benchmarked in Phase 0 and Phase 1). No `Locker`-only code.                                                                                                                                                                                    |
| Visualforce: session ID use justified                  | Documented     | `ODUploadBridge`, section 1.                                                                                                                                                                                                                                                                |
| Visualforce clickjack and framing                      | Met, tested    | The bridge page renders no data and has no input. It is framed only by the org's own Lightning pages. It worked with Salesforce's default clickjack settings in scratch orgs. An org that sets stricter framing rules blocks the upload with a clear error; the admin guide covers the fix. |
| No data exfiltration; external callouts disclosed      | Met            | Only the opt-in hosted renderer makes a callout (merged HTML only, through a Named Credential). Disclosed in the listing and in `docs/hosted.md`.                                                                                                                                           |
| Third-party code listed with licences                  | Met            | Section 4. Docify binary licence, OFL and DejaVu fonts, pdf-lib (MIT), CodeMirror (MIT).                                                                                                                                                                                                    |
| No `without sharing`, no `global` where not needed     | Met            | One `global` class: `ODGenerateRest` (required for `@RestResource`). No `without sharing`.                                                                                                                                                                                                  |
| Code coverage at least 75%                             | Met            | 96% in the version build.                                                                                                                                                                                                                                                                   |
| Tests do not depend on org data or `SeeAllData`        | Met            | Tests create their own data.                                                                                                                                                                                                                                                                |
| Permission sets, no profile edits                      | Met            | Two permission sets. **One gap:** neither lists the `ODUploadBridge` Visualforce page (see below).                                                                                                                                                                                          |
| No sensitive data in debug logs                        | Met            | One `System.debug` in a test class. No `System.debug` of record data or credentials in Apex that ships.                                                                                                                                                                                     |
| Browser extension                                      | Out of scope   | Separate product, not in the package. [extension.md](extension.md).                                                                                                                                                                                                                         |

### Open items for the lead and owning agents

1. **Permission sets do not grant the `ODUploadBridge` page.** Neither `Open_Documents_Admin` nor `Open_Documents_User` has an `<apexPages>` entry. A non-admin user without profile access to the page cannot upload a PDF over 3 MB. Add `<apexPages><apexPage>ODUploadBridge</apexPage><enabled>true</enabled></apexPages>` to both. Owner: Apex agent (permission sets).
2. **`ODGenerationJob.Cleanup`** needs `with sharing` (or `inherited sharing`). Owner: Apex agent.
3. **Namespace.** The bridge derives the Lightning origin by looking for `--c.` in its host name. In a managed package the Visualforce host contains `--opendocs.`, and the page URL is `/apex/opendocs__ODUploadBridge`. Update `ODUploadBridge.page` and `odDocify.uploadPdf` before the managed build. Owner: lead (see `scripts/package/README.md`).
4. **`odDocify.uploadPdf` origin check** accepts any host ending in `.force.com`. The bridge itself is strict, but tighten the component side to the org's own Visualforce host (`window.location.hostname` with `.lightning.force.com` replaced by `--<namespace>.vf.force.com`). Owner: lead.
5. **Visual hygiene** (not security): 43 SLDS hard-coded value findings in the component CSS. Owner: LWC agent.
