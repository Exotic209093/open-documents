# Security review readiness

Status: December 2026, for the AppExchange security review of the managed package. This page is the evidence pack: how data flows, how access is enforced, what third-party code ships, what Salesforce Code Analyzer reports, and a checklist against the review requirements.

Code checked: `main` at `8d3ee19` (19 December 2026), version number `0.2.0.NEXT`. That is the `0.2.0-2` build (unlocked, 13 December 2026) plus the changes listed under Unreleased in the [release notes](release-notes.md): Data Models, content blocks, charts, and the template, data model and transfer REST resources. The next build is `0.2.0-3`. Apex tests on this commit in a scratch org: 781 of 781 pass, 95% org-wide coverage. The managed `opendocs` version has the same metadata. Code Analyzer was run on the same commit, with Salesforce Code Analyzer 5.16.0 (`sf code-analyzer`). Commits after it (the CodeMirror editor resource in section 4, for one) are not in these counts.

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
- Salesforce data never goes to any other external service. The package makes two kinds of callout, both to that Named Credential: `POST /v1/render` (`ODHostedRenderer`, the merged HTML) and `GET /v1/health` (`ODHostedRenderer` and the setup wizard's **Test connection**, `ODSetupController.testHostedConnection`), which sends no data. Neither runs unless an admin has named a credential.
- **Charts** (`{{chart}}`, `ODChart`) are drawn in Apex as inline SVG from the rows the merge already read. No chart library ships and nothing is fetched.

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

### REST resources

The package has nine Apex REST resources under `/services/apexrest/opendocs/v1`. Each is `global with sharing` (a `@RestResource` class must be global), needs an authenticated API session, and calls the same user-mode code as the UI. None accepts SOQL, and none returns data the caller could not read in the app. Errors are `{ errorCode, message }`.

| Resource (class)                                                       | What it does                                                                             | Who can use it                                                                                                      |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `POST /generate` (`ODGenerateRest`)                                    | Generates a document for a record; returns the generation and the File's Ids             | Open Documents User                                                                                                 |
| `GET /generations/{id}` (`ODGenerationStatusRest`)                     | Status of one generation                                                                 | The row's owner, or a user it is shared with; otherwise 404                                                         |
| `GET /templates`, `PUT`, `POST …/publish` (`ODTemplatesRest`)          | Lists and reads templates; saves a draft; publishes                                      | Reading: User. Saving and publishing: Admin (403 `NO_ACCESS` otherwise). A template the caller may not use is a 404 |
| `GET /models`, `PUT`, `POST …/publish` (`ODDataModelsRest`)            | Lists and reads data models; saves a draft; publishes                                    | Reading: User. Saving and publishing: Admin (403 `NO_ACCESS`)                                                       |
| `POST /transfer/export`, `/transfer/import` (`ODTemplateTransferRest`) | Writes templates to a template file; creates draft templates from one. At most 50 a call | Export: read access to templates. Import: create access (Admin). Imported templates are drafts, never published     |
| `POST /preview` (`ODPreviewRest`)                                      | Merges a template or unsaved HTML for a record and returns the result. Saves nothing     | User; the merge is the same user-mode merge, so unreadable fields are blank                                         |
| `POST /lint` (`ODTemplateLintRest`)                                    | Checks template HTML without saving it                                                   | User                                                                                                                |
| `GET /describe/{path}` (`ODDescribeRest`)                              | Field and relationship names of an object, only those the caller can read                | User                                                                                                                |
| `GET /grammar` (`ODGrammarRest`)                                       | The tag grammar. No data access                                                          | Any API user                                                                                                        |

The template file that export writes holds template HTML, CSS and settings, never record data. Import validates the file's format and version, runs every template through the compiler, and warns about references to Files by Id, which do not exist in another org.

### The command-line tool and the MCP server

The `od` command-line tool (`cli/`) and its MCP server (`od mcp`, [mcp.md](mcp.md)) are **not part of the Salesforce package**. They run on the user's own machine and call the REST resources above with the user's own Salesforce CLI session, so they can do nothing the user could not do with `curl`. For the reviewer:

- The access token comes from the Salesforce CLI (`sf org display`), is kept in memory only, is sent only to the org's instance URL over HTTPS, and is redacted from every message. A test asserts that no part of it reaches stdout, stderr or an error.
- The MCP server speaks over stdio to the client that started it. It opens no network port.
- The MCP server is read-only by default: it serves the grammar, describe, list, read, lint and preview tools. The tools that save a draft, publish and generate are served only when the user starts it with `--allow-write`, and Salesforce still applies the user's permission set to each call.
- The tool has no runtime dependencies (Node 24 standard library only), so there is no third-party package to audit.

### The hosted render service

The hosted renderer (`hosted/`, [hosted.md](hosted.md)) is a separate, optional container that the customer runs. It is not in the package. It runs the same Docify engine, authenticates each request with a bearer key the operator sets, keeps nothing on disk, and does not log request bodies. The org reaches it only through the Named Credential described above.

### The browser extension

The Open Documents Companion browser extension (`extension/`) is a **separate, optional product**. It is not part of the Salesforce package and it is not in the security review scope. It is for template authors, makes images, and uploads them as Files with the user's own session. See [extension.md](extension.md) for its permissions and privacy table. Nothing in the package depends on it.

## 2. CRUD and field-level security

All Apex that the UI or automation calls is declared `with sharing` and enforces object and field access for the running user.

- **Queries use `WITH USER_MODE`** (static SOQL) or `Database.queryWithBinds(..., AccessLevel.USER_MODE)` (dynamic SOQL, built only from field and object names that the template compiler validated against the schema, with bind variables for values).
- **DML uses `Database.insert/update(..., AccessLevel.USER_MODE)`** everywhere (templates, versions, generations, Files, sample installer, setup). A missing permission raises an error the UI shows as a readable message. One field is written in system mode: `ODTemplateController.recordPublisher` sets `Document_Template_Version__c.Published_By__c` to the running user, after that user's own user-mode publish, because the field is read-only in both permission sets so nobody can name someone else as the publisher.
- **Data resolver fallback.** `ODDataResolver` first queries in user mode. If that throws because a field or relationship in the template is not readable, it describes the object (`isAccessible`), re-runs the same query, and passes the rows through `Security.stripInaccessible(AccessType.READABLE, ...)`. Removed fields render blank, and a warning names each one. The fallback never widens access: `stripInaccessible` removes exactly what user mode would have blocked, so one unreadable field does not fail a whole document. This is the only place record data is queried with `AccessLevel.SYSTEM_MODE`, and it is always followed by `stripInaccessible`. Every other use of system mode is listed under [System mode](#system-mode) below.
- **Dynamic field names come from the template.** `ODQueryPlanner` only emits fields that exist on the object (checked with `Schema` describe) and drops anything else with a warning. A template cannot inject SOQL.
- **Merge output is escaped.** Every `{{ }}` output is HTML-escaped. Triple braces (`{{{ }}}`) and every email body pass through the merge engine's sanitiser, which repeats until its output stops changing (no `<script>` or similar elements, no `on*`, `srcdoc` or `formaction` attributes, no `javascript:`, `vbscript:` or HTML `data:` URLs, no script in styles, and no unclosed tag or attribute quote left at the end).
- **Merged values in attributes are checked.** The compiler records which attribute each tag sits in. A value merged into a link or image attribute (`href`, `src`, `action` and similar) that is not a safe URL becomes `#`; one merged into a `style` that could run script is left out; one merged into an `on*` or `srcdoc` attribute or a `<script>` element is always left out. Each adds a warning to the merge result. The rules are in [contracts.md](contracts.md#template-language).
- **Permission sets.** `Open_Documents_Admin` and `Open_Documents_User` list every Apex class and every field the UI uses. The package grants nothing through profiles.
- **Apex REST.** The nine resources in [section 1](#rest-resources) are `global with sharing`, need an authenticated user, and run the same user-mode code as the UI. Saving and publishing templates and data models need the create and edit access that only **Open Documents Admin** grants.
- **Users without a permission set** get a readable refusal (`You don't have access to Open Documents. Ask your Salesforce admin to assign you the Open Documents User permission set.`) from the Generate card, packs, REST, the Flow and Agentforce action and batches, through `ODTemplateAccess.checkCanGenerate()`, instead of a raw query or DML error.
- **Tests.** Most Apex tests run as a generated user holding **Open Documents Admin**, which has View All and Modify All, so they cannot show a missing grant or a sharing leak on their own. The evidence for this section is `ODPermissionMatrixTest`, which runs the entry points as real users:
  - as **Open Documents User**: the in-browser path (`prepare`, `complete`, `completeUploaded`, `fail`), `generateNative`, email (`getEmailDefaults`, `emailDocument`), packs (`getPacks`, `preparePack`), `ODGenerateDocumentAction`, `ODGenerateRest` and `ODBatchGenerate` all succeed, and the User can read every Open Documents field;
  - with two **Open Documents Users**: `getHistory` and `getMetrics` return only each user's own Private generations, and `complete`, `completeUploaded`, `fail`, `getEmailDefaults` and `emailDocument` on the other user's generation fail with `Generation not found, or you don't have access to it.`;
  - as a Standard User with no Open Documents permission set: `getTemplates`, `prepare`, `preparePack`, `generateNative` and `ODGenerateDocumentAction` return the readable refusal above and log nothing;
  - as **Open Documents User**: `ODTemplateController.saveDraft` and `publish` fail and the template is unchanged;
  - as **Open Documents User**: `ODDataModelController` reads models, and its create, save, rename and delete fail; `ODDataModelsRest` answers GET and refuses PUT and POST publish with 403 `NO_ACCESS` (`ODDataModelControllerTest`, `ODDataModelsRestTest`); the data preview returns only the user's own visible rows, and SOQL text only to users who can edit models (`ODDataModelPreviewTest`);
  - the permission sets themselves (through `SetupEntityAccess`, because `System.runAs` does not enforce Apex class access): every entry point class is granted to **Open Documents User**, and `ODTemplateController`, `ODDataModelController`, `ODSetupController` and `ODSampleInstaller` only to **Open Documents Admin**.
- **Shield Platform Encryption.** Name searches on encrypted fields (Find Records by Name, the Studio record picker) use SOSL with `AccessLevel.USER_MODE` through `ODRecordSearch`; the search text is escaped before it goes into the FIND clause. Merge, generation and email were checked in an org with encrypted Account Name, Contact name and Email, Opportunity Description and Case Subject (see the [admin guide](admin-guide.md#shield-platform-encryption)).

### System mode

`grep SYSTEM_MODE force-app/main/default/classes` finds these uses outside tests. Each one is narrow, and none returns record data to a user who could not read it.

| Where                                                                | What runs in system mode                                                                 | Why it is safe                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ODDataResolver` (query fallback)                                    | The template's query, after the user-mode query failed on an unreadable field            | The object must be readable (`isAccessible`), and the rows go straight through `Security.stripInaccessible(AccessType.READABLE, …)`. The user gets exactly what user mode allows, with the unreadable fields blank.                                                                                                                                                      |
| `ODSetupController` (`recordResult`, `statusRow`, `pruneStatusRows`) | Upsert, read and delete of `Document_Setup_Status__c`, a protected list custom setting   | The setting holds only the outcome of the package's own metadata deployments: the deployment Id, `Succeeded` or `Failed`, and the first error message. It is written from the deployment callback, which has no user to check, and read by the wizard for a deployment Id the caller holds. It is protected, so subscriber code cannot read or write it. No record data. |
| `ODGenerationService.saveSystemFields`                               | Update of `Request_Json__c` and `Job_Id__c` on `Document_Generation__c`                  | Both fields are read-only in **Open Documents User**, so a user cannot change a queued request that a job later runs. The method first checks `isUpdateable()` on the object, the class is `with sharing`, and it only touches rows the same transaction has just written or read in user mode.                                                                          |
| `ODTemplateController.recordPublisher`                               | Update of `Published_By__c` on `Document_Template_Version__c`                            | Sets the publisher to the running user, after that user's own user-mode publish. The rows are selected in user mode. The field is read-only in both permission sets so nobody can name someone else.                                                                                                                                                                     |
| `ODGenerationJob.pendingJobIds`                                      | `SELECT Id FROM AsyncApexJob` for job Ids already stored on the caller's generation rows | Returns only whether those jobs are still running. Which jobs a user can see depends on setup permissions, and treating an unseen job as finished would generate its documents twice.                                                                                                                                                                                    |
| `ODMaintenanceJob.scheduled`                                         | `SELECT … FROM CronTrigger` for the package's own scheduled job, by name                 | Returns the schedule's state and next run time to the setup wizard. No record data.                                                                                                                                                                                                                                                                                      |

### Outbound email (`ODEmailService`)

A generated document can be emailed from the Email form, a Flow or Agentforce action, REST or a batch. The package sends through Salesforce (`Messaging.sendEmail`); it has no SMTP or other mail callout.

- **What is sent.** One `Messaging.SingleEmailMessage` per document, with the generated File attached by `setEntityAttachments`. The File is read in user mode, so a user cannot attach a File they cannot open. Another user's generation is refused with `Generation not found, or you don't have access to it.` (`ODPermissionMatrixTest`).
- **Subject and body** are merged by the same engine as the document, and the body passes through the sanitiser (section 2).
- **Recipients.** Each address is checked against a pattern. A message takes at most 100 To, 25 Cc and 25 Bcc addresses. Admins can limit recipients to a list of domains (`Document_Settings__mdt.Email_Allowed_Domains__c`); an address outside it is refused before anything is sent.
- **Sender.** The running user, or a verified Org-Wide Email Address named on the template or in the settings. Salesforce decides whether the user may send from it; when it refuses, the email goes from the user and the result says so.
- **Limits.** Before sending, the service checks the transaction's email invocations and reserves capacity with `Messaging.reserveSingleEmailCapacity`, so it cannot exceed the org's daily limit. A blocked email returns a readable message; it never fails the generation. Org deliverability settings apply.
- **Automation switch.** `Email_From_Automation__c` lets an admin stop Flow, REST, batch and Agentforce from sending, leaving only a person using the Email form.
- **Log.** A sent email is recorded on the generation (`Emailed_To__c`, `Emailed_At__c`, kept by the `Email_Log_Kept` validation rule) and, when the admin turns it on, as an activity on the record, both in user mode.

### Metadata deployments from the setup wizard

`ODSetupController` calls `Metadata.Operations.enqueueDeployment` in two methods, so an admin can finish setup without leaving the app:

| Method               | What it deploys                                                                                                    | Who can call it                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `saveSettings`       | The package's own `Document_Settings.Default` custom metadata record                                               | A user with **Customize Application** or **Modify Metadata** |
| `addActionToLayouts` | The Generate Document action, added to page layouts of Account, Contact, Opportunity and Case that the admin picks | A user with **Customize Application** or **Modify Metadata** |

- The permission check is `callerHas`: a user-mode count of the caller's own `PermissionSetAssignment` rows whose permission set (or profile) has one of the named system permissions. A failed query counts as no permission. Without it the method throws before building anything.
- The class is granted only to **Open Documents Admin** (`ODPermissionMatrixTest` asserts this through `SetupEntityAccess`), so an Open Documents User cannot reach the methods at all.
- The deployment contains only what the method builds. Setting values are typed and validated (a Named Credential name must match an API-name pattern; numbers are bounded). A layout name must be a layout of one of the four objects, and the deployment only adds the package's own quick action to the layout's action list.
- `assignPermissionSet` (no deployment) inserts `PermissionSetAssignment` rows in user mode, only for the two Open Documents permission sets, and only when the caller has **Assign Permission Sets** or **Manage Users**.
- The callback records the outcome in the protected `Document_Setup_Status__c` setting (see System mode).

## 3. Sharing model

| Object                           | Organisation-wide default           | Why                                                                                                                                                                                                              |
| -------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Document_Template__c`           | Public Read/Write                   | Templates are shared design assets. Who can edit them is controlled by the permission sets (Admin edits; User reads). Content blocks (`{{> Name}}`) are templates of type Block, with the same access.           |
| `Document_Template_Version__c`   | Controlled by Parent                | Master-detail child of the template.                                                                                                                                                                             |
| `Document_Pack__c`               | Public Read/Write                   | Same as templates.                                                                                                                                                                                               |
| `Document_Pack_Item__c`          | Controlled by Parent                | Master-detail child of the pack.                                                                                                                                                                                 |
| `Document_Generation__c`         | Private                             | Audit rows can name customer records. A user sees their own rows; the Admin permission set grants View All and Modify All on every Open Documents object, for support and the usage dashboard.                   |
| `Document_Data_Model__c`         | Public Read/Write                   | Same as templates: a data model is a design asset (object, relationships and filters, no record data). Admin edits; User reads.                                                                                  |
| `Document_Data_Model_Version__c` | Controlled by Parent                | Master-detail child of the data model.                                                                                                                                                                           |
| `Document_Generation_Event__e`   | n/a (platform event)                | Published after commit when a generation finishes: the generation, record and File Ids, status, renderer and error. Subscribers need read access to the event. An admin can switch it off (`Publish_Events__c`). |
| `Document_Settings__mdt`         | n/a (custom metadata)               | Org-wide settings. Edited by admins in Setup.                                                                                                                                                                    |
| `Document_Setup_Status__c`       | n/a (protected list custom setting) | Results of settings deployments from the setup wizard. Written only by the package; subscribers cannot see it.                                                                                                   |

A data model changes which records a template reads, not who can read them: its queries run through the same `ODDataResolver`, in user mode, as any other template query, and its filters are bind variables.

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

The first command is the Recommended set. The second adds the **AppExchange** and **Security** rule tags and the Graph Engine (`sfge`), which the AppExchange review also uses. The third runs the `retire-js` and `eslint` engines on the LWC code and static resources. The results are not committed; rerun the commands to regenerate them.

### Summary: Recommended selector

2,904 violations in 199 files, at `8d3ee19`. The package has grown from 40 Apex classes in the 0.1.0 pack to 148 (84 of them tests), and most of the growth is documentation and complexity rules.

| Severity     | Count | Engines                   |
| ------------ | ----: | ------------------------- |
| 1 (Critical) |     0 |                           |
| 2 (High)     |     1 | `regex` 1                 |
| 3 (Moderate) | 1,032 | `pmd` 903, `eslint` 129   |
| 4 (Low)      | 1,837 | `pmd` 1,423, `eslint` 414 |
| 5 (Info)     |    34 | `cpd` 34                  |

By engine: `pmd` 2,326, `eslint` 543, `cpd` 34, `regex` 1; `retire-js` 0, `flow` 0 (the package contains no Flow metadata).

The one High finding is `AvoidGetHeapSizeInLoop` (regex) in `ODDataModelController.cls` line 245, a Performance rule, not a security finding (below).

### Summary: Recommended + AppExchange + Security (with Graph Engine)

2,935 violations in 202 files: 20 High, 1,044 Moderate, 1,837 Low, 34 Info. 19 of the High findings are from the Graph Engine and all are false positives (below). The additional Moderate items are the 12 AppExchange-tagged findings (below). `npm run scan` reports 1 new gating finding (`AvoidGetHeapSizeInLoop`, a Performance rule, below); every Security and AppExchange finding is accepted in the baseline with a reason.

### Security-tagged and High findings

| Finding                                                                                                                                                                                                                                                                                                               | Rule (engine)                                                               | Verdict                   | Justification                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 19 × "FLS validation is missing" for insert/update on `Document_Generation__c`, `Document_Template__c`, `Document_Template_Version__c`, `ContentVersion`, `ContentDocumentLink` and `PermissionSetAssignment` (`ODTemplateController` 12, `ODGenerateController` 4, `ODDataModelController` 2, `ODSetupController` 1) | `ApexFlsViolation` (sfge), severity 2 (High)                                | **False positive**        | Every one of these statements is `Database.insert(x, AccessLevel.USER_MODE)` or `Database.update(x, AccessLevel.USER_MODE)`; each of the 19 was read at the reported line. User mode enforces CRUD and FLS. The Graph Engine (in developer preview) does not recognise `AccessLevel.USER_MODE` as a check. The review accepts user-mode DML as enforcement. No change needed.                 |
| `ODDataModelController` line 245: `Limits.getHeapSize()` in a loop                                                                                                                                                                                                                                                    | `AvoidGetHeapSizeInLoop` (regex), severity 2 (High), Performance            | **Open, not security**    | A deliberate guard: the loop reads data model versions and stops when half the heap is used. The rule is about the cost of the call, not about access. It is the one finding `npm run scan` still reports as new; fix it (check every N rows) or accept it in the baseline. Owner: Apex agent.                                                                                                |
| `ODUploadBridge.page` line 15: `$Api.Session_ID` use                                                                                                                                                                                                                                                                  | `AvoidUnauthorizedApiSessionIdInVisualforce` (pmd, AppExchange), severity 3 | **Documented, accepted**  | Same-origin REST upload on the org's Visualforce domain, accepts messages only from its own Lightning origin, needed for files over 3 MB. See section 1. Explain it in the review submission notes.                                                                                                                                                                                           |
| `Document_Settings__mdt.Named_Credential__c`                                                                                                                                                                                                                                                                          | `ProtectSensitiveData` (pmd, AppExchange), severity 3                       | **False positive**        | The field holds the **API name** of a Named Credential (for example `OD_Renderer`), not a token or secret. Keys live in an External Credential that the admin creates and that Salesforce encrypts. The field cannot reveal a credential.                                                                                                                                                     |
| `Document_Generation__c.Content_Hash__c`                                                                                                                                                                                                                                                                              | `ProtectSensitiveData` (pmd, AppExchange), severity 3                       | **False positive**        | The rule matches the word Hash in the field name. The field holds the SHA-256 of a generation's merged HTML, output format, renderer and watermark, a fingerprint for comparing documents. It is not a credential, token or password hash, and nothing authenticates with it.                                                                                                                 |
| Jest test files under `__tests__` (`odGenerateDocument`, `odGenerateDocumentFlow`, `odTemplateStudio`), `bubbles` and `composed` both true                                                                                                                                                                            | `AvoidLwcBubblesComposedTrue` (pmd, AppExchange), severity 3                | **False positive**        | The events are the tests' stand-ins for platform events that bubble and are composed (`CloseActionScreenEvent`, `FlowAttributeChangeEvent`, a key press). `.forceignore` excludes `__tests__` from the package, so none of it is deployed. Each file has its own baseline entry.                                                                                                              |
| `docifyGlue.js`                                                                                                                                                                                                                                                                                                       | `DetectCopyPasteForJavascript` (cpd), severity 5                            | **Third-party generated** | wasm-bindgen output for the Docify engine. The file is not hand-written and is regenerated by `scripts/build-docify.mjs`. It produced no `eslint` or `pmd` findings in the Recommended set (the generated header disables lint). Rules that scan generated bindings (`no-eval`-style and `Function` constructor checks) found nothing: the glue uses `WebAssembly.instantiate` and no `eval`. |

No `ApexCRUDViolation`, `ApexSOQLInjection`, `ApexXSSFromURLParam`, `ApexOpenRedirect`, `ApexInsecureEndpoint`, `ApexSuggestUsingNamedCred` or hard-coded credential rule fired.

### Graph Engine coverage note

`sfge` evaluated 89 entry points. 9 path evaluations timed out after 30,000 ms (in `ODTemplateController`, `ODGenerateController`, `ODSetupController`, `ODDataModelController`, `ODDataModelsRest`, `ODGenerateRest`, `ODGenerateDocumentAction` and `ODFindRecordsAction`) and 16 paths stopped on an internal error of the engine (an unimplemented `Id` method, and a parameter-ranking error on `ODQueryPlanner.ObjectInfo`). Those paths were skipped by the tool, not cleared by it. All of them query with `WITH USER_MODE` or `AccessLevel.USER_MODE`, or are among the system-mode uses in section 2 (checked by reading the code). If the AppExchange scanner reports the same skip, point to this section.

### retire-js

No known-vulnerable JavaScript libraries in `lwc/` or `staticresources/`. The wasm module and the fonts are not JavaScript libraries and are outside retire-js's scope.

### ESLint on the LWC code

The Recommended `eslint` set reported 543 findings in LWC code, none Security-tagged:

| Rule                                            | Count | Verdict and reason                                                                                                                                                                                           |
| ----------------------------------------------- | ----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@salesforce-ux/slds/no-hardcoded-values-slds2` |   414 | Low. CSS values (spacing, sizes) that should use SLDS styling hooks. A design-system hygiene item, not security. Most are in `odStudioTest.css` (126) and `odStudioHeader.css` (38).                         |
| `@lwc/lwc-platform/no-inline-disable`           |    77 | Moderate. `// eslint-disable-next-line` comments, mostly `@lwc/lwc/no-async-operation` before timers that guard network timeouts. Each has a comment saying why. 31 are in shipped files; the rest in tests. |
| `@lwc/lwc/no-unexpected-wire-adapter-usages`    |    50 | Test files only.                                                                                                                                                                                             |
| `prefer-const`                                  |     2 | Style.                                                                                                                                                                                                       |

The third command selects every ESLint rule, not just the Recommended ones. It reports 11,515 findings, almost all style rules (`no-magic-numbers` 2,638, `sort-keys` 1,969, `one-var` 1,752, `no-underscore-dangle` 777) and 19 `no-promise-executor-return` findings. None are security rules. The project's own ESLint config (`@salesforce/eslint-config-lwc`) passes in `npm run verify`.

### Other Recommended-set findings (not security)

`ApexDoc` 1,344 (Low, missing doc comments on methods), `CyclomaticComplexity` 271, `CognitiveComplexity` 209, `ExcessiveParameterList` 137, `FieldDeclarationsShouldBeAtStart` 97, `NcssCount` 95, `ApexUnitTestClassShouldHaveRunAs` 63, `OperationWithLimitsInLoop` 22, `AvoidBooleanMethodParameters` 22, `AvoidDeeplyNestedIfStmts` 16, `ApexUnitTestClassShouldHaveAsserts` 11, `TooManyFields` 11, `AvoidDebugStatements` 11, `ExcessivePublicCount` 6, `AvoidNonRestrictiveQueries` 5, `AvoidHardcodingId` 3, `UnusedLocalVariable` 2, `EmptyStatementBlock` 1. These are design, style and performance rules. They do not block AppExchange review.

## 6. Checklist against AppExchange security review requirements

| Requirement                                            | Status       | Evidence                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enforce CRUD and FLS on every data access              | Met          | User-mode SOQL and DML throughout. `stripInaccessible` fallback in `ODDataResolver`. Section 2. The 19 Graph Engine findings are false positives.                                                                                                                                              |
| Sharing declared on every class                        | Met          | All classes are `with sharing`, including the `ODGenerationJob.Cleanup` finalizer. `ODRenderer` is an interface.                                                                                                                                                                               |
| No SOQL or XSS injection                               | Met          | Bind variables for values; field and object names validated against the schema. HTML output escaped; sanitiser on triple braces and email bodies; URL and style checks on values merged into attributes. No `ApexSOQLInjection` or XSS rule fired.                                             |
| No hard-coded credentials, secrets or keys             | Met          | No `AvoidHardcodedCredentials*` rule fired. The hosted renderer key lives in an External Credential the admin creates. `Named_Credential__c` stores a name only.                                                                                                                               |
| TLS only                                               | Met          | No `http://` endpoints, no Remote Site Settings in the package. The hosted renderer is reached through a Named Credential; the docs require an HTTPS URL.                                                                                                                                      |
| No `eval`, `new Function` or string timers             | Met          | Searched `lwc/` (non-test) and the Visualforce page. WebAssembly compilation is not `eval`.                                                                                                                                                                                                    |
| Content Security Policy respected                      | Met          | No inline event handlers, no external scripts, no CSS includes in the Visualforce page. No CSP relaxations needed.                                                                                                                                                                             |
| Trusted URLs / Trusted Sites                           | None needed  | The package loads nothing from outside the org. The hosted renderer uses a Named Credential, which is not a CSP setting.                                                                                                                                                                       |
| No Remote Site Settings that disable protocol security | Met          | None shipped.                                                                                                                                                                                                                                                                                  |
| LWC / Aura: no `bubbles + composed` events             | Met          | Only in Jest test files that are not deployed.                                                                                                                                                                                                                                                 |
| Lightning Web Security compatible                      | Met          | The renderer runs under LWS in scratch orgs (benchmarked in Phase 0 and Phase 1). No `Locker`-only code.                                                                                                                                                                                       |
| Visualforce: session ID use justified                  | Documented   | `ODUploadBridge`, section 1.                                                                                                                                                                                                                                                                   |
| Visualforce clickjack and framing                      | Met, tested  | The bridge page renders no data and has no input. It is framed only by the org's own Lightning pages. It worked with Salesforce's default clickjack settings in scratch orgs. An org that sets stricter framing rules blocks the upload with a clear error; the admin guide covers the fix.    |
| No data exfiltration; external callouts disclosed      | Met          | Only the opt-in hosted renderer is called (merged HTML to `/v1/render`, and a health check that sends no data), through a Named Credential. Outbound email goes through Salesforce. Disclosed in the listing and in `docs/hosted.md`.                                                          |
| Third-party code listed with licences                  | Met          | Section 4. Docify binary licence, OFL and DejaVu fonts, pdf-lib (MIT), CodeMirror (MIT).                                                                                                                                                                                                       |
| No `without sharing`, no `global` where not needed     | Met          | Nine `global` classes, all `@RestResource` (which requires it), listed in section 1. No `without sharing`.                                                                                                                                                                                     |
| Code coverage at least 75%                             | Met          | 95% org-wide (781 tests).                                                                                                                                                                                                                                                                      |
| Tests do not depend on org data or `SeeAllData`        | Met          | Tests create their own data.                                                                                                                                                                                                                                                                   |
| Permission sets, no profile edits                      | Met          | Two permission sets. Both grant the `ODUploadBridge` and list-button Visualforce pages. `npm run check:permissions` fails the build when a field or class is missing from them.                                                                                                                |
| No sensitive data in debug logs                        | Met          | Three `System.debug` calls in Apex that ships: a failed dashboard lookup (`ODGenerateController`) and a platform event that could not be published (`ODGenerationEvents`, twice). Each logs the platform's error message only, never record data or credentials. The rest are in test classes. |
| System mode justified                                  | Documented   | Six narrow uses, each explained in section 2 (System mode).                                                                                                                                                                                                                                    |
| Metadata API use justified                             | Documented   | `saveSettings` and `addActionToLayouts`, admin only, behind Customize Application. Section 2.                                                                                                                                                                                                  |
| Outbound email disclosed and limited                   | Met          | Through Salesforce only, with capacity reserved, an allowed-domain list and an automation switch. Section 2.                                                                                                                                                                                   |
| Browser extension, CLI, MCP server, hosted service     | Out of scope | Separate, optional products, not in the package. [extension.md](extension.md), [mcp.md](mcp.md), [hosted.md](hosted.md); section 1.                                                                                                                                                            |

### Resolved since the 0.1.0 pack

1. **Permission sets grant the `ODUploadBridge` page.** Both `Open_Documents_Admin` and `Open_Documents_User` have the `<apexPages>` entry. Fixed in `4a8ea48`.
2. **`ODGenerationJob.Cleanup`** is declared `with sharing`. Fixed in `4a8ea48`.
3. **Namespace.** The bridge and `odDocify` work out the Visualforce host and the page URL for any namespace (`--c.` or `--opendocs.`, `/apex/opendocs__ODUploadBridge`). Fixed in `cc67394`. The over-3 MB path still needs a test in an org with the managed version installed (`scripts/package/README.md`).
4. **`odDocify` origin check.** The component accepts messages only from the org's own Visualforce origin (`isOwnVisualforceOrigin`), not from any `.force.com` host. Fixed in `cc67394`.

### Open items

1. **Visual hygiene** (not security): SLDS hard-coded value findings in the component CSS (section 5). Owner: LWC agent.
2. **Managed build.** Everything here was checked on the unlocked build. Repeat the Apex tests, the over-3 MB upload and the REST paths with the `opendocs` namespace before submission (`scripts/package/README.md`).
