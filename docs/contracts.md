# Build contracts

Status: working spec for the Phase 1–2 build, December 2026. Shared names and interfaces between the Apex, Lightning web component and tooling work. Change a contract here first, in the same pull request as the code.

## Naming

- Apex classes, Visualforce pages and triggers start with `OD` (`ODMergeEngine`). Unpackaged orgs often already have classes named `Document*`.
- Lightning web components start with `od` (`odGenerateDocument`).
- Static resources start with `od` (`odDocify`, `odSamples`).
- Custom objects start with `Document_` (see [architecture.md](architecture.md)).
- No hard-coded colours, fonts or logos in the UI. Use Lightning base components, SLDS classes and SLDS styling hooks so the UI follows the org's theme.

## Template language

Templates are HTML plus CSS. Tags use Handlebars syntax. Paths are relative to the current context (the root record, or the current row inside `#each`).

| Tag                                                                                                              | Output                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{Name}}`, `{{Account.Owner.Name}}`                                                                             | Field value, formatted for the field type and the running user's locale, HTML-escaped                                                              |
| `{{{Description}}}`                                                                                              | Unescaped value. Only for rich text fields; the merge engine sanitises it (no script, no `on*`)                                                    |
| `{{#each OpportunityLineItems}}…{{else}}…{{/each}}`                                                              | Repeat per child record. `{{else}}` renders when there are none                                                                                    |
| `{{@index}}`, `{{@number}}`, `{{@first}}`, `{{@last}}`                                                           | Loop position (0-based, 1-based, booleans)                                                                                                         |
| `{{../Name}}`                                                                                                    | Parent context inside a loop                                                                                                                       |
| `{{#if Path}}…{{else}}…{{/if}}`, `{{#unless Path}}…{{/unless}}`                                                  | Truthy test: not null, not blank, not false, not 0, not an empty list                                                                              |
| `{{#if (eq StageName "Closed Won")}}`                                                                            | Comparison helpers: `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `and`, `or`, `not`                                                                       |
| `{{date CloseDate "d MMMM yyyy"}}`                                                                               | Date or datetime with a Java `SimpleDateFormat`-style pattern. No pattern = user locale short date                                                 |
| `{{number Quantity 2}}`                                                                                          | Number with fixed decimals, user locale grouping                                                                                                   |
| `{{currency Amount}}`                                                                                            | Currency in the record's `CurrencyIsoCode` (multi-currency orgs) or the org currency                                                               |
| `{{percent Discount}}`                                                                                           | Percent                                                                                                                                            |
| `{{sum OpportunityLineItems "TotalPrice"}}`, `{{count OpportunityLineItems}}`                                    | Aggregates over a child list (raw numbers; wrap with `currency`/`number` via subexpression `{{currency (sum OpportunityLineItems "TotalPrice")}}`) |
| `{{default Phone "n/a"}}`                                                                                        | Fallback for blank values                                                                                                                          |
| `{{upper Name}}`, `{{lower Name}}`                                                                               | Case                                                                                                                                               |
| `{{image Logo_Url__c}}`                                                                                          | `<img>` for a URL field or a ContentVersion Id (rendered as a data URI by the renderer)                                                            |
| `{{qr Id}}`                                                                                                      | QR code of the value (in-browser renderer: native Docify QR; native renderer: omitted with warning)                                                |
| `{{$Org.Name}}`, `{{$Org.Street}}`, `{{$Org.City}}`, `{{$Org.PostalCode}}`, `{{$Org.Country}}`, `{{$Org.Phone}}` | Organization record                                                                                                                                |
| `{{$User.Name}}`, `{{$User.Email}}`, `{{$User.Title}}`                                                           | Running user                                                                                                                                       |
| `{{$Brand.PrimaryColor}}`, `{{$Brand.TextColor}}`, `{{$Brand.LogoUrl}}`, `{{$Brand.CompanyName}}`                | Org branding, see below                                                                                                                            |
| `{{$Today}}`, `{{$Now}}`                                                                                         | Current date and datetime (use with `date`)                                                                                                        |
| `<span class="od-page"></span>`, `<span class="od-pages"></span>`                                                | Page number and page count inside a running header or footer                                                                                       |
| `{{!-- comment --}}`                                                                                             | Removed                                                                                                                                            |

Rules:

- A missing or inaccessible field renders as blank and adds a warning to the merge result. It never throws.
- Unknown helpers and unbalanced blocks are template errors, reported with line and column at save time (`ODTemplateCompiler.validate`).
- The engine compiles a template once into a node list and caches it per version (`Platform.Cache` org partition if available, else static map).
- HTML-escape `& < > " '` on every `{{ }}` output.

## Data resolution

The query plan is derived from the template's tags automatically. Authors never write SOQL.

1. `ODTemplateCompiler` parses the template and collects every field path used at each context level (root, each child relationship, nested child relationships).
2. `ODQueryPlanner` turns those paths into SOQL: root fields plus parent paths in one query; one subquery per first-level child relationship; second-level children (`#each` inside `#each`) as one extra query keyed by parent Ids. Invalid paths become warnings, not errors.
3. `ODDataResolver` runs the queries `WITH USER_MODE`. If user mode throws for field access, it retries with `Security.stripInaccessible(AccessType.READABLE, …)` and warns for each removed field.
4. Results become `Map<String, Object>` trees (field API names and relationship names as keys, child relationships as `List<Object>`).

Limits: child lists are capped at 2,000 rows per relationship (warning if truncated). The plan is cached on `Document_Template_Version__c.Query_Tree__c` (JSON) at publish.

## Branding

`ODBranding.get()` returns, in this order of precedence:

1. `Document_Settings__mdt.Default` overrides, if set (`Brand_Primary_Color__c`, `Brand_Logo_Url__c`, `Brand_Company_Name__c` — add these fields).
2. The org's active Lightning theme (`BrandingSet` + `BrandingSetProperty`: brand colour, page header colour, logo).
3. `Organization.Name` and SLDS defaults (`#0176d3`, text `#181818`).

The UI never calls `ODBranding`; it inherits the theme through SLDS. Templates use `{{$Brand.*}}`.

## Apex API

All `@AuraEnabled` methods are `with sharing`, check object and field access, and throw `AuraHandledException` with a readable message.

### `ODMergeService`

```apex
public with sharing class ODMergeService {
  public static MergeResult mergeVersion(Id templateVersionId, Id recordId);
  public static MergeResult mergeDraft(
    String bodyHtml,
    String css,
    String rootObject,
    Id recordId
  );

  public class MergeResult {
    @AuraEnabled
    public String html; // full HTML document: <!doctype html><html><head><style>…</style></head><body>…</body></html>
    @AuraEnabled
    public String fileName; // from File_Name_Pattern__c merged, with .pdf
    @AuraEnabled
    public String pageSize; // A4 | Letter | Legal | A3
    @AuraEnabled
    public String orientation; // Portrait | Landscape
    @AuraEnabled
    public Decimal marginMm;
    @AuraEnabled
    public List<String> warnings;
    @AuraEnabled
    public Integer queryMs;
    @AuraEnabled
    public Integer mergeMs;
    @AuraEnabled
    public Integer cpuMs; // Limits.getCpuTime() delta
    @AuraEnabled
    public Integer heapBytes;
  }
}
```

### `ODGenerateController` (Lightning)

```apex
@AuraEnabled(cacheable=true) public static List<TemplateOption> getTemplates(Id recordId);
// templates where Active__c and Root_Object__c = record's sObject type and an Active_Version__c exists
// TemplateOption: id, name, description, preferredRenderer, pageSize, orientation

@AuraEnabled public static PrepareResult prepare(Id templateId, Id recordId);
// inserts Document_Generation__c (Status Running, Renderer In_Browser), merges, returns merge + generationId

@AuraEnabled public static CompleteResult complete(Id generationId, String fileName, String base64Pdf, Integer renderMs, Integer pageCount);
// PDFs up to 3 MB (Lightning request limit is about 4 MB of base64). Inserts the ContentVersion with
// FirstPublishLocationId = record, marks the generation Succeeded with durations, returns contentDocumentId, contentVersionId.

@AuraEnabled public static CompleteResult completeUploaded(Id generationId, Id contentVersionId, Integer renderMs, Integer pageCount);
// For larger PDFs, which odDocify uploads itself (see odDocify.uploadPdf). Links and marks Succeeded.

@AuraEnabled public static void fail(Id generationId, String error);

@AuraEnabled public static CompleteResult generateNative(Id templateId, Id recordId);
// server-side render with the native renderer, saves the file, returns the same CompleteResult

@AuraEnabled(cacheable=true) public static List<GenerationRow> getHistory(Id recordId, Integer limitSize);
```

### `ODGenerationService` (server-side, all automation)

```apex
public with sharing class ODGenerationService {
  public static Result generate(Request req);
  public static List<Result> generateAll(List<Request> reqs); // bulk-safe, used by Flow / Agentforce / batch
  public class Request {
    public Id templateId;
    public String templateName;
    public Id recordId;
    public String fileName;
    public Boolean attachToRecord = true;
  }
  public class Result {
    public Boolean success;
    public Id generationId;
    public Id contentVersionId;
    public Id contentDocumentId;
    public String downloadUrl;
    public String message;
    public Integer durationMs;
  }
}
```

Server-side generation uses the hosted renderer when `Document_Settings__mdt.Hosted_Renderer_Enabled__c` and its Named Credential are set, otherwise the native renderer (`ODNativeRenderer`, `Blob.toPdf` / Visualforce `renderAs="pdf"`).

### Automation entry points

- `ODGenerateDocumentAction` — `@InvocableMethod(label='Generate Document' category='Open Documents')`, with descriptions on every variable written for Agentforce (an agent action can call it directly). Inputs: `templateName` or `templateId`, `recordId`, optional `fileName`. Outputs: `success`, `contentDocumentId`, `downloadUrl`, `generationId`, `message`.
- `ODFindTemplatesAction` — `@InvocableMethod(label='Find Document Templates')` for Agentforce: returns active templates for an object.
- `ODBatchGenerate` — `Database.Batchable<Id>` + `Database.AllowsCallouts`, scope 1–20, one template, many records.
- `ODGenerateRest` — `@RestResource(urlMapping='/opendocs/v1/generate/*')` POST `{templateName|templateId, recordId}` → `Result`.

### `ODTemplateController` (Template Studio)

```apex
@AuraEnabled public static List<TemplateRow> listTemplates();
@AuraEnabled public static TemplateDetail getTemplate(Id templateId);           // template + latest draft + published versions
@AuraEnabled public static Id saveDraft(Id templateId, String bodyHtml, String css); // creates or updates the Draft version
@AuraEnabled public static Id publish(Id versionId);                            // validates, sets Published, archives previous, sets Active_Version__c, caches query plan
@AuraEnabled public static Id createTemplate(String name, String rootObject, String pageSize, String orientation);
@AuraEnabled public static ValidationResult validate(String bodyHtml);          // errors with line/col, warnings
@AuraEnabled(cacheable=true) public static List<FieldNode> describeFields(String objectApiName); // fields, parent relationships (lazy), child relationships
@AuraEnabled(cacheable=true) public static List<RecordOption> searchRecords(String objectApiName, String term); // for the preview record picker
@AuraEnabled public static ODMergeService.MergeResult previewDraft(String bodyHtml, String css, String rootObject, Id recordId);
```

## Lightning web components

| Component             | Target                             | Purpose                                                                                      |
| --------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------- |
| `odDocify`            | Service module (no template)       | Loads the Docify WebAssembly engine and renders HTML to PDF / SVG pages. See below.          |
| `odGenerateDocument`  | Record page, quick action (screen) | Pick template, preview first page, generate, save to Files, download; live step timings      |
| `odTemplateStudio`    | App page / tab                     | Template list, code + visual editor, field picker, settings, live preview, publish, versions |
| `odGenerationHistory` | Record page                        | Generated documents for the record with renderer and duration                                |
| `odHome`              | App page (Open Documents home)     | Getting started, health checks, usage metrics, install sample templates                      |

### `odDocify` interface

```js
import { loadEngine, renderPdf, renderSvgPages, engineInfo } from "c/odDocify";
await loadEngine(); // idempotent; resolves when the wasm module is ready
const { bytes, pageCount, ms } = await renderPdf(html, {
  pageSize: "A4",
  orientation: "Portrait",
  marginMm: 20
});
const { pages, ms } = await renderSvgPages(html, opts, { maxPages: 1 }); // pages: string[] (SVG markup)
engineInfo(); // { loaded, version, loadMs }
const contentVersionId = await uploadPdf(bytes, fileName, recordId); // for PDFs over 3 MB
```

`odDocify` is owned by the renderer work. Other components import it and mock it in Jest (`jest.mock("c/odDocify", …)`).

## Permissions

Every new Apex class used by the UI or automation is added to both permission sets. Every new field gets FLS in both permission sets (read for User, edit for Admin unless the field is system-managed).
