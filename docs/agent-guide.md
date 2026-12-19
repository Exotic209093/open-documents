# Agent guide

The short version of [contracts.md](contracts.md) for agents that write templates and generate documents. A template is HTML plus CSS with Handlebars tags, on one root object (`Opportunity`). Authors never write SOQL: the tags decide the query.

## Tags

- `{{Name}}`, `{{Account.Owner.Name}}`: field, formatted for its type and locale, HTML-escaped. Paths are relative to the current context (the record, or the row inside `#each`). At most five lookups.
- `{{{Description}}}`: unescaped, sanitised. Rich text fields only.
- `{{#each OpportunityLineItems}}…{{else}}…{{/each}}`: one row per child record; `{{else}}` when there are none. `{{../Name}}` is the parent context.
- `{{@index}}` (0-based), `{{@number}}` (1-based), `{{@first}}`, `{{@last}}`: loop variables.
- `{{#if Path}}…{{else}}…{{/if}}`, `{{#unless Path}}…{{/unless}}`: truthy is not null, blank, false, 0 or an empty list.
- `{{!-- comment --}}`: removed.

## Helpers

Every helper works as a subexpression in parentheses: `{{currency (mul (sum OpportunityLineItems "TotalPrice") 0.2)}}`.

- Compare (numbers as numbers, dates as dates, text case-sensitive): `{{#if (and (eq StageName "Closed Won") (gt Amount 1000))}}`, `{{#if (or (ne Type "New") (gte Probability 50))}}`, `{{#if (lt CloseDate $Today)}}`, `{{#if (lte Discount 10)}}`, `{{#if (not IsClosed)}}`.
- Format: `{{date CloseDate "d MMMM yyyy"}}` (no pattern: locale short date), `{{number Quantity 2}}`, `{{currency Amount}}`, `{{percent Discount}}`, `{{round x 2}}` (default 0 places).
- Arithmetic: `{{add a b}}`, `{{sub a b}}`, `{{mul a b}}`, `{{div a b}}` (by zero: blank and a warning).
- Aggregate: `{{sum OpportunityLineItems "TotalPrice"}}`, `{{count OpportunityLineItems}}`.
- Child lists (return a list, nestable): `(where OpportunityLineItems "Family" "Hardware")`, `(where OpportunityLineItems "Quantity" "gt" 5)`, `(sortBy OpportunityLineItems "TotalPrice" "desc")`, `(limit OpportunityLineItems 5)`, `(groupBy OpportunityLineItems "Product2.Family")` (each group has `Key`, `Count`, `Rows`).
- Text: `{{default Phone "n/a"}}`, `{{upper Name}}`, `{{lower Name}}`, `{{truncate Description 80}}`, `{{replace Name "Ltd" "Limited"}}`, `{{trim Name}}`, `{{capitalize (lower Name)}}`, `{{lines Description}}` (line breaks as `<br>`), `{{concat "INV-" OrderNumber}}`.
- Dates: `{{date (addDays CloseDate 30) "d MMM yyyy"}}`, `{{addMonths CloseDate 12}}`, `{{daysBetween CreatedDate $Today}}`.
- Picklists and checkboxes: `{{value StageName}}` (API value), `{{yesno IsPrivate "Yes" "No"}}`.
- Images and codes: `{{image Logo_Url__c "Logo"}}` (URL or ContentVersion Id, optional alt text), `{{qr Id}}`, `{{barcode ProductCode}}` (Code 128, ASCII).
- Charts: `{{chart OpportunityLineItems "bar" "Product2.Name" "TotalPrice"}}` (`"bar"`, `"line"` or `"pie"`; label and value fields quoted; brand colour). Drawn by the in-browser renderer; native and hosted show a table.

## Globals

`{{$Org.Name}}` (also `Street`, `City`, `PostalCode`, `Country`, `Phone`), `{{$User.Name}}` (`Email`, `Title`), `{{$Brand.PrimaryColor}}` (`TextColor`, `LogoUrl`, `CompanyName`), `{{$Record.Id}}`, `{{$Record.Url}}`, `{{$Today}}`, `{{$Now}}`, `{{$Locale}}` (`de_DE`), `{{$Language}}` (`de`): `{{#if (eq $Language "de")}}Angebot{{else}}Quote{{/if}}`.

## Pages

- One `<div class="od-header">…</div>` and one `<div class="od-footer">…</div>`, anywhere in the body, repeat on every page. Inside them, `<span class="od-page"></span>` and `<span class="od-pages"></span>` print the page number and count.
- Page break: `<div style="page-break-after: always"></div>`.

## Rules that trip agents up

- Field names in `sum`, `where`, `sortBy` and `groupBy` are quoted: `(sum Lines "Amount")`. The list is not: `{{count Lines}}`, not `{{count "Lines"}}`. Date patterns are quoted; decimal places are not.
- A picklist prints its label, but `eq`, `#if`, `where`, `sortBy` and `groupBy` use the API value: `(eq StageName "Closed Won")`.
- Loops nest at most two levels (`#each` inside `#each`; a `groupBy` `Rows` loop does not count).
- The template HTML and the CSS are each at most 131,072 characters. Use Files images (`{{image "068…"}}`), not data URIs.
- The native renderer (server-side default without the hosted renderer) is CSS 2.1: no flexbox, grid, `var()`, `calc()`, `rem`, `rgba()`, gradients, `border-radius`, shadows, `transform` or `:nth-child()`; `{{qr}}` and `{{barcode}}` are left out, `{{chart}}` becomes a table. Lay out with tables.
- A missing field renders blank with a warning; an unknown helper or unclosed block is an error.

## Workflow

Steps 2 to 4 and 6 are Apex: run them with `sf apex run --target-org <alias>` and print the result with `System.debug(JSON.serialize(…))`. They run as you, with your access.

1. **Find templates**: `POST /services/data/v68.0/actions/custom/apex/ODFindTemplatesAction` with `{"inputs":[{"objectApiName":"Opportunity"}]}` returns `templateNames`, `templateIds`, `summary`. Reuse one before writing a new one; a generate with a guessed name still logs a `Failed` generation. Over REST, `GET /services/apexrest/opendocs/v1/templates?object=Opportunity` lists them, and `GET /services/apexrest/opendocs/v1/templates/{id or name}` returns a template's settings and its draft (or latest) `html`, `css`, `versionId` and `stamp`.
2. **Describe fields**: `GET /services/apexrest/opendocs/v1/describe/Opportunity` (or `/describe/Opportunity.OpportunityLineItems` for a loop) returns `{ o, f, r, c }`: fields as `"Amount:currency"`, lookups `{ "Account": "Account" }` (merge `{{Account.Name}}`), child relationships `{ "OpportunityLineItems": "OpportunityLineItem" }`. Add `?q=amount` to filter, `children=false`, `labels=true`. About 2.4 KB for Opportunity; `sf sobject describe` is about 40 times larger. From Apex, `ODTemplateController.describeFields('Opportunity')` returns the same with labels and paths.
3. **Write**: `Id t = ODTemplateController.createTemplate('Quote', 'Opportunity', 'A4', 'Portrait');` then `Id v = ODTemplateController.saveDraft(t, html, css);`. Page sizes `A4`, `Letter`, `Legal`, `A3`; `Portrait` or `Landscape`. Over REST (Open Documents Admin), `PUT /services/apexrest/opendocs/v1/templates/{id or name}` with `{html, css, rootObject, settings, expectedStamp}` creates the template if the name is new, saves settings and draft, and returns `templateId`, `versionId`, `stamp` and `lint`. Send the last `stamp` as `expectedStamp`; a 409 `DRAFT_CONFLICT` means the draft changed, so read it again.
4. **Validate**: `ODTemplateController.validate(html, css, t)` returns `valid`, `errors` and `warnings` with `line`, `column` and a message that names the fix. Field warnings need the template Id.
5. **Preview**: `POST /services/apexrest/opendocs/v1/preview` with `{"html":…,"css":…,"recordId":"006…"}` (or `{"templateId":"a00…","recordId":"006…"}` for the published version) returns `{out, w, queryMs, mergeMs}`: `out` is the merged document as readable text (table rows as tab-separated cells, cut to 4,000 characters; send `maxChars` for more, or `"as":"html"` for the merged HTML) and `w` the warnings, such as a field you can't read. Nothing is saved.
6. **Publish**: `ODTemplateController.publishVersion(v)` (REST: `POST …/templates/{id or name}/publish` with `expectedStamp`) returns the field `warnings`; it refuses a template with errors.
7. **Generate**: `POST /services/apexrest/opendocs/v1/generate` with `{"templateName":"Quote","recordId":"006…"}` (also `fileName`, `attachToRecord`, `renderer`, `locale`, `language`, `emailTo`), or the `Generate Document` invocable (`ODGenerateDocumentAction`). 200 `Succeeded`, 202 `Queued` (poll `GET /services/apexrest/opendocs/v1/generations/{generationId}`), 404 or 422 failed, 400 bad request.

### Error codes

`errorCode` on a failed result, and what to do:

- Fix the request: `INVALID_REQUEST`, `INVALID_LOCALE`, `TEMPLATE_NOT_FOUND`, `WRONG_OBJECT`, `RECORD_NOT_FOUND`.
- Fix the setup: `TEMPLATE_INACTIVE`, `NO_PUBLISHED_VERSION`, `HOSTED_NOT_CONFIGURED`; ask an admin for `TEMPLATE_NO_ACCESS`.
- Fix the template: `MERGE_FAILED`.
- Try again later: `RENDER_FAILED`, `SAVE_FAILED`, `QUEUE_FAILED`.

### Get the file

`downloadUrl` only works in a signed-in browser. Read the bytes with `GET /services/data/v68.0/sobjects/ContentVersion/{contentVersionId}/VersionData` and your bearer token; the result's `contentVersionId` is the file.
