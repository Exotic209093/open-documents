# Build contracts

Status: working spec for the Phase 1–2 build, December 2026. Shared names and interfaces between the Apex, Lightning web component and tooling work. Change a contract here first, in the same pull request as the code.

## Naming

- Apex classes, Visualforce pages and triggers start with `OD` (`ODMergeEngine`). Unpackaged orgs often already have classes named `Document*`.
- Lightning web components start with `od` (`odGenerateDocument`).
- Static resources start with `od` (`odDocify`, `odSamples`).
- Custom objects start with `Document_` (see [architecture.md](architecture.md)).
- No hard-coded colours, fonts or logos in the UI. Use Lightning base components, SLDS classes and SLDS styling hooks so the UI follows the org's theme.

## Template language

HTML templates are HTML plus CSS; Word templates are a `.docx` file with the same tags typed as text (see [Word templates](#word-templates)). Tags use Handlebars syntax. Paths are relative to the current context (the root record, or the current row inside `#each`).

| Tag                                                                                                              | Output                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `{{Name}}`, `{{Account.Owner.Name}}`                                                                             | Field value, formatted for the field type and the locale (see [Locale and language](#locale-and-language)), HTML-escaped. A picklist prints its label ([Picklists and checkboxes](#picklists-and-checkboxes))                                                                              |
| `{{What.Amount}}`                                                                                                | A field through a polymorphic lookup (What, Who, Owner) loads for every object the lookup can point to that has it; blank, with no warning, on a row whose lookup points to another object. See [Data resolution](#data-resolution)                                                        |
| `{{typeOf What}}`, `{{#if (eq (typeOf What) "Opportunity")}}`                                                    | API name of the object a lookup points to (`Opportunity`), or of the current row with no argument (`{{typeOf}}`). Blank when the lookup is empty                                                                                                                                           |
| `{{{Description}}}`                                                                                              | Unescaped value. Only for rich text fields; the merge engine sanitises it (no script, no `on*`, no unsafe URLs; see the rules below)                                                                                                                                                       |
| `{{#each OpportunityLineItems}}…{{else}}…{{/each}}`                                                              | Repeat per child record. `{{else}}` renders when there are none                                                                                                                                                                                                                            |
| `{{@index}}`, `{{@number}}`, `{{@first}}`, `{{@last}}`                                                           | Loop position (0-based, 1-based, booleans)                                                                                                                                                                                                                                                 |
| `{{../Name}}`                                                                                                    | Parent context inside a loop                                                                                                                                                                                                                                                               |
| `{{#if Path}}…{{else}}…{{/if}}`, `{{#unless Path}}…{{/unless}}`                                                  | Truthy test: not null, not blank, not false, not 0, not an empty list                                                                                                                                                                                                                      |
| `{{#if (eq StageName "Closed Won")}}`                                                                            | Comparison helpers: `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `and`, `or`, `not`. A picklist compares its API value; a Date and a Datetime compare as dates ([Date arithmetic](#date-arithmetic))                                                                                              |
| `{{date CloseDate "d MMMM yyyy"}}`                                                                               | Date or datetime with a Java `SimpleDateFormat`-style pattern. No pattern = the locale's short date. Month and day names follow the locale                                                                                                                                                 |
| `{{number Quantity 2}}`                                                                                          | Number with fixed decimals, the locale's grouping and decimal separator                                                                                                                                                                                                                    |
| `{{currency Amount}}`                                                                                            | Currency in the record's `CurrencyIsoCode` (multi-currency orgs) or the org currency, laid out for the locale                                                                                                                                                                              |
| `{{percent Discount}}`                                                                                           | Percent, laid out for the locale                                                                                                                                                                                                                                                           |
| `{{sum OpportunityLineItems "TotalPrice"}}`, `{{count OpportunityLineItems}}`                                    | Aggregates over a child list (raw numbers; wrap with `currency`/`number` via subexpression `{{currency (sum OpportunityLineItems "TotalPrice")}}`)                                                                                                                                         |
| `{{#each (where OpportunityLineItems "Family" "Hardware")}}`                                                     | Child list filtered by a field: `(where List "Field" value)`, `(where List "Field" "gt" value)` (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`) or `(where List "Field")` (truthy). See [Child list helpers](#child-list-helpers)                                                                   |
| `{{#each (sortBy OpportunityLineItems "TotalPrice" "desc")}}`                                                    | Child list sorted by a field, `"asc"` (default) or `"desc"`                                                                                                                                                                                                                                |
| `{{#each (limit OpportunityLineItems 5)}}`                                                                       | The first N rows of a child list                                                                                                                                                                                                                                                           |
| `{{#each (groupBy OpportunityLineItems "Product2.Family")}}`                                                     | One entry per distinct value, with `{{Key}}`, `{{Count}}` and `{{Rows}}`; subtotal per group with `{{sum Rows "TotalPrice"}}`                                                                                                                                                              |
| `{{qr (concat "https://example.com/pay?ref=" Name)}}`                                                            | Joins any number of values and literals into one string; null and blank parts are empty                                                                                                                                                                                                    |
| `{{add a b}}`, `{{sub a b}}`, `{{mul a b}}`, `{{div a b}}`, `{{round x 2}}`                                      | Arithmetic on numbers, usable as subexpressions: `{{currency (mul (sum OpportunityLineItems "TotalPrice") 0.2)}}`. `div` by zero renders blank with a warning; `round` defaults to 0 places                                                                                                |
| `{{default Phone "n/a"}}`                                                                                        | Fallback for blank values                                                                                                                                                                                                                                                                  |
| `{{upper Name}}`, `{{lower Name}}`                                                                               | Case                                                                                                                                                                                                                                                                                       |
| `{{truncate Description 80}}`, `{{replace Name "Ltd" "Limited"}}`, `{{trim Name}}`, `{{capitalize Name}}`        | Shorten, replace literal text, trim white space, capital first letters. See [Text helpers](#text-helpers)                                                                                                                                                                                  |
| `{{lines Description}}`                                                                                          | The value HTML-escaped, with each line break as `<br>`                                                                                                                                                                                                                                     |
| `{{addDays CloseDate 30}}`, `{{addMonths CloseDate 12}}`, `{{daysBetween CreatedDate $Today}}`                   | Date arithmetic, usable as subexpressions: `{{date (addDays CloseDate 30) "d MMMM yyyy"}}`. See [Date arithmetic](#date-arithmetic)                                                                                                                                                        |
| `{{value StageName}}`, `{{yesno IsPrivate "Yes" "No"}}`                                                          | A picklist's stored API value; words for a checkbox. See [Picklists and checkboxes](#picklists-and-checkboxes)                                                                                                                                                                             |
| `{{image Logo_Url__c}}`                                                                                          | `<img>` for a URL field or a ContentVersion Id. Also takes a quoted literal: `{{image "068…"}}` (ContentVersion Id, 15 or 18 characters) or an https or relative URL. Ids become `<img src="/sfc/servlet.shepherd/version/download/<id>" alt="">`; the renderers load the File as the user |
| `{{qr Id}}`                                                                                                      | QR code of the value. The merge engine emits `<img class="od-qr" src="od-qr:<n>" data-od-qr="<escaped value>" alt="QR code">`; the in-browser renderer draws it natively, the native renderer omits it with a warning                                                                      |
| `{{chart OpportunityLineItems "bar" "Product2.Name" "TotalPrice"}}`                                              | Bar, line or pie chart of a child list, built as inline SVG in the brand colour. See [Charts](#charts)                                                                                                                                                                                     |
| `{{$Org.Name}}`, `{{$Org.Street}}`, `{{$Org.City}}`, `{{$Org.PostalCode}}`, `{{$Org.Country}}`, `{{$Org.Phone}}` | Organization record                                                                                                                                                                                                                                                                        |
| `{{$User.Name}}`, `{{$User.Email}}`, `{{$User.Title}}`                                                           | Running user                                                                                                                                                                                                                                                                               |
| `{{$Brand.PrimaryColor}}`, `{{$Brand.TextColor}}`, `{{$Brand.LogoUrl}}`, `{{$Brand.CompanyName}}`                | Org branding, see below                                                                                                                                                                                                                                                                    |
| `{{$Record.Id}}`, `{{$Record.Url}}`                                                                              | Root record Id, and its full Lightning URL (`URL.getOrgDomainUrl()` + `/lightning/r/<Object>/<Id>/view`)                                                                                                                                                                                   |
| `{{$Today}}`, `{{$Now}}`                                                                                         | Current date and datetime (use with `date`, `addDays`, `daysBetween`)                                                                                                                                                                                                                      |
| `{{$Locale}}`, `{{$Language}}`                                                                                   | The request's locale (`de_DE`) and language (`de`). Choose static text with `{{#if (eq $Language "de")}}…{{else}}…{{/if}}`; see [Locale and language](#locale-and-language)                                                                                                                |
| `<span class="od-page"></span>`, `<span class="od-pages"></span>`                                                | Page number and page count inside a running header or footer                                                                                                                                                                                                                               |
| `{{> Standard_Terms}}`                                                                                           | The published markup of a content block, merged in the current context. See [Content blocks](#content-blocks)                                                                                                                                                                              |
| `{{!-- comment --}}`                                                                                             | Removed                                                                                                                                                                                                                                                                                    |

Running headers and footers: a template may contain one `<div class="od-header">…</div>` and one `<div class="od-footer">…</div>` anywhere in the body. Renderers lift them out and repeat them on every page. Inside them, `<span class="od-page"></span>` and `<span class="od-pages"></span>` become the page number and page count. The in-browser renderer maps them to Docify page chrome. `ODMergeService` adds CSS for the native renderer (`position: running(odHeader)` / `running(odFooter)` with `@page { @top-center { content: element(odHeader) } @bottom-center { content: element(odFooter) } }` and `counter(page)` / `counter(pages)`). Use `<div style="page-break-after: always"></div>` for a manual page break.

Rules:

- A missing or inaccessible field renders as blank and adds a warning to the merge result. It never throws.
- Unknown helpers and unbalanced blocks are template errors, reported with line and column at save time (`ODTemplateCompiler.validate`).
- Helper arguments of the wrong kind (see [Helper arguments](#helper-arguments)) are template errors in `ODTemplateController.validate` and `publish`, with line and column. The merge path does not check them, so a version published before the check keeps generating.
- Fields and relationships that don't exist on the template's root object are warnings with line and column (`ODTemplateController.validate` and `publishVersion`; see [Field warnings](#field-warnings)). They never block publishing.
- CSS and helpers the native renderer cannot draw (flexbox, grid, CSS variables, `{{qr}}` and others) are warnings, not errors, also with line and column (`ODTemplateController.validate`; see [Native renderer warnings](#native-renderer-warnings)).
- The engine compiles a template once into a node list and caches it per version (`Platform.Cache` org partition if available, else static map; after the first failed `Cache.Org` call the transaction uses the static map only). The file name pattern is a template setting that can change without a new version, so its cache key is `fn` plus a SHA-256 hash of the version's key and the pattern text, cut to 40 hex characters so the Platform Cache key stays within 50 characters.
- HTML-escape `& < > " '` on every `{{ }}` output.
- `{{{ }}}` output and every email body go through `ODMergeEngine.sanitizeHtml`. It repeats its removal passes until the output stops changing (at most 8 passes; markup still changing after that is escaped as text). It removes `script`, `style`, `iframe`, `object`, `embed`, `svg`, `math` and similar elements, including raw-text ones such as `textarea`, `title`, `xmp` and `plaintext` (an unclosed one at the end too), comments, doctypes and processing instructions, every `on*`, `srcdoc` and `formaction` attribute (whether whitespace, `/` or a closing quote comes before the name), and replaces unsafe values of `href`, `src`, `action`, `background`, `xlink:href`, `poster`, `data`, `cite`, `longdesc`, `usemap`, `srcset` and `style` with `#`. Finally it escapes every `<` that doesn't start a complete tag, so the output always ends as text: an unclosed tag or attribute quote can't take in the template's markup after it. Bold, italics, lists, tables, links and images are kept.
- An unsafe URL contains `javascript:`, `vbscript:`, `livescript:`, `data:text/html`, `data:application/xhtml` or `expression(` after decoding character references and removing whitespace and control characters. An unsafe style contains `expression(`, `javascript:`, `vbscript:`, `data:text/html`, `-moz-binding` or `behavior:` after also decoding CSS escapes and removing comments. `https:`, `http:`, `mailto:`, `tel:`, relative URLs, Salesforce File URLs and `data:image/` are safe.
- A tag inside an HTML tag is checked for where it sits. The compiler follows the template's HTML and records the attribute (if any) on each `{{ }}` and `{{{ }}}` node (`Node.attr`); the engine checks the value together with everything rendered before it in the same attribute value (template text and earlier values, including earlier `{{#each}}` rows), in full:
  - URL attributes (as above, plus `codebase`, `dynsrc`, `lowsrc`, `ping`): an unsafe URL becomes `#` and adds a warning.
  - `style` attributes and `<style>` elements: an unsafe style renders blank and adds a warning.
  - `on*` and `srcdoc` attributes, `formaction`, and `<script>` elements: a non-empty value renders blank and adds a warning.
  - A merged element name (`<h{{Level}}>`) that starts, or could start, `script`, `style`, `iframe`, `object`, `embed`, `svg`, `math`, `textarea`, `title` or a similar element renders blank with a warning; so does an attribute name (`<td {{Attr}}>`) that starts, or could start, `on`, `srcdoc` or `formaction`.
  - A merged element name may only hold letters, digits, `_`, `.`, `:` and `-`; anything else renders blank with a warning.
  - In an unquoted attribute value, an element name or an attribute name, whitespace, `=`, `` ` `` and `/` are escaped as well. `{{{ }}}` inside a tag or an HTML comment is escaped like `{{ }}` instead of sanitised as markup.
  - Plain-text merges (subjects, file names) are not HTML and are not checked. Values from `image`, `qr`, `barcode` and `chart` are built by the engine and are not re-checked.
- `ODTemplateCompiler.compile(source, false)` and `compileCached(key, source, false)` compile without following the HTML: no node carries an attribute, and every `{{ }}` and `{{{ }}}` is escaped (`& < > " '`). `{{{ }}}` compiles as an escaped tag (`NODE_VAR` with `tripleStash` true, so `ODMergeEngine.Options.xmlText` still warns that it was printed as text) and is never sanitised as markup, because without tracking it may sit in an attribute. Their cache entries are separate from the HTML ones (Platform Cache prefix `odtxt4` instead of `odtpl4`). Only Word parts compile this way (`ODDocxMerge`): Word keeps typed text in elements and quoted attributes, where escaped values are safe. `compile(source)` and `compileCached(key, source)` track the HTML.

### Child list helpers

`where`, `sortBy`, `limit` and `groupBy` take a child list and return a new list. The data itself is never changed.

- The list is a child relationship name (`OpportunityLineItems`, `../Contacts`), `Rows` inside a `groupBy` loop, or another list helper. Use them as subexpressions: in `{{#each (…)}}`, as the list of `sum` and `count`, or inside each other: `{{#each (limit (sortBy OpportunityLineItems "TotalPrice" "desc") 5)}}`, `{{sum (where Opportunities "IsClosed" false) "Amount"}}`. A value that is not a list gives an empty list, so `{{else}}` renders.
- Field names are quoted text, relative to each row, and may follow lookups (`"Product2.Family"`). The compiler collects them for that child list's query, like the field of `sum`. An unquoted field name is a template error.
- `where`: `(where List "Field" value)` keeps the rows whose field equals the value, compared like `eq` (numbers as numbers, dates as dates, text case-sensitive, null equals blank). `(where List "Field" "op" value)` takes the operator `eq`, `ne`, `gt`, `gte`, `lt` or `lte`; with `gt`, `gte`, `lt` and `lte` a row whose field is blank never matches. `(where List "Field")` keeps the rows whose field is truthy (as `#if`). The value is evaluated once in the surrounding context, so it may be a field: `(where ../OpportunityLineItems "Family" Family)`. An unknown operator is a template error.
- `sortBy`: `(sortBy List "Field")` sorts ascending, `(sortBy List "Field" "desc")` descending. Numbers sort as numbers, dates as dates, text without regard to case. Blank values sort last in both directions. Rows with equal values keep their order. A direction other than `"asc"` or `"desc"` is a template error.
- `limit`: `(limit List N)` keeps the first N rows. N may be an expression; blank or below 1 gives an empty list.
- `groupBy`: `(groupBy List "Field")` returns one entry per distinct value of the field, in the order each value first appears (sort the list first to order the groups). Each entry has `Key` (the value; one group with a blank `Key` holds the rows without one), `Count` (number of rows) and `Rows` (the group's rows). Inside `{{#each (groupBy …)}}` the paths are `Key`, `Count`, `Rows` and `../…`; `{{#each Rows}}` loops over the group's rows with the same fields as the original list and is not an extra nesting level for the query plan.

`concat` takes one or more values and joins them into one string with nothing in between: `{{qr (concat "https://example.com/pay?ref=" Name)}}`, `{{image (concat "https://cdn.example.com/" ProductCode ".png")}}`. Null and blank parts are empty. Text is used as it is, numbers without grouping (`1234.5`), dates and times in the running user's format; wrap a part in `date`, `number` or `currency` for another format. The result is plain text and is HTML-escaped on output like any value.

### Charts

`{{chart List "type" "LabelField" "ValueField"}}` draws a chart of a child list: one bar, point or slice per row. **Decided** (December 2026): positional arguments, like the other list helpers, not `type="bar"` hash arguments, which the tag language does not have.

- The list is a child relationship, `Rows` or a list helper, as for `sum`: `{{chart (sortBy OpportunityLineItems "TotalPrice" "desc") "bar" "Product2.Name" "TotalPrice"}}`. For a count per value, chart a `groupBy`: `{{chart (groupBy OpportunityLineItems "Product2.Family") "pie" "Key" "Count"}}`.
- The type is `"bar"`, `"line"` or `"pie"` in quotes (any case). The label and value fields are field names in quotes, relative to each row, collected for the child list's query like the field of `sum`. Anything else is a template error.
- Labels print like `{{Field}}` (a picklist as its label, numbers and dates in the locale's format) and are cut to fit with `…`. Values are numbers; blank counts as 0. Axis ticks, the pie legend's percentages and the fallback table use the locale's number format.
- Bars, the line and the first slice use `$Brand.PrimaryColor`; a value that is not `#rgb`, `#rrggbb`, `rgb(r, g, b)` or a colour name falls back to `#0176d3`. Further slices use a fixed palette. Bar and line axes always include 0, so negative values are drawn below it; a pie leaves out rows whose value is 0 or less.
- Size 480 × 240 px. Bar and line charts draw the first 50 rows, a pie the first 12 rows with a positive value; more rows add a warning (choose them with `sortBy` and `limit`). A slice of all or nearly all of a pie is drawn as a full circle, and a slice too thin to see is left out of the drawing but kept in the legend and table. An empty list, or a pie with no positive value, renders nothing.
- Output (`ODChart.build`): `<div class="od-chart od-chart-<type>">` holding `<svg class="od-chart-svg" xmlns="http://www.w3.org/2000/svg" width="480" height="240" … role="img" aria-label="Bar chart: <label> <value>; …">` (the type and every drawn row, escaped; shapes and text only: no script, links, images or styles; every label escaped) and a fallback `<table class="od-chart-table" style="display:none">` with one row per drawn row: label and formatted value.
- In-browser renderer (`odDocify`): Docify does not draw SVG, so before layout each `svg.od-chart-svg` is drawn onto a canvas at twice its size and replaced by `<img class="od-chart-img" src="data:image/png;base64,…" alt="<the SVG's aria-label>" style="width:480px;height:240px">`. If drawing fails, the SVG is removed, the table shown and a warning added.
- Native and hosted renderers: `ODChart.asTables(html)` removes each chart's SVG and shows its table, and the renderer adds a warning (`ODNativeRenderer.prepareHtml`, `ODHostedRenderer.render`). Template Studio reports `{{chart}}` as a [native renderer warning](#native-renderer-warnings), always with severity `warning`, because server-side generation (native or hosted) never draws charts. Drawing charts in the hosted renderer is tracked in #386.
- Email bodies are sanitised (`sanitizeHtml` removes `svg`), so a chart in an email body renders nothing. Word templates do not support `chart`.

### Date arithmetic

- `(addDays Date N)` and `(addMonths Date N)` add N days or months. The date is a Date, a Datetime or ISO text (`2026-03-09`, `2026-03-09T14:05:00Z`). N is a whole number (decimals are dropped) and may be negative. A Date gives a Date and a Datetime gives a Datetime with the same time of day (Apex `addDays` and `addMonths`). `addMonths` keeps the day of the month, or uses the last day of a shorter month: 31 January plus 1 month is 28 February, or 29 February in a leap year.
- `(daysBetween A B)` is the number of whole days from A to B (negative when B is earlier). A Datetime counts as its date in the running user's time zone.
- A blank date or a blank N gives blank (null), so `{{date (addDays Missing 30)}}` prints nothing. A value that is not a date also gives blank and adds a warning.
- The result is a value like any other: wrap it in `date` for a pattern, compare it, or print it (a Date prints in the locale's short format; `daysBetween` prints as a number). For example `{{#if (lt (addDays CloseDate 30) $Today)}}Overdue{{/if}}`.
- Comparisons (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `where`) compare two Dates by day and two Datetimes by instant. A Date and a Datetime compare as dates: the Datetime's date in the running user's time zone, ignoring the time of day. So `(eq CreatedDate $Today)` is true for a record created today.

### Text helpers

- `(truncate Text N)` keeps the first N characters and, when it cut something, removes trailing white space and adds `…`. `(truncate Text N "...")` adds the given text instead (`""` for none); it is not counted in N. A character outside the Basic Multilingual Plane (an emoji, a surrogate pair) counts as one and is never split. A blank N, or text no longer than N, gives the text unchanged; N below 0 counts as 0.
- `(replace Text "from" "to")` replaces every occurrence of `from`, matched literally and case-sensitively (not a regular expression). A blank `from` leaves the text unchanged; a null `to` removes the matches.
- `(trim Text)` removes leading and trailing white space.
- `(capitalize Text)` upper-cases the first letter of each word (after white space) and leaves the other letters as they are. For text in capitals, use `(capitalize (lower Name))`.
- `(lines Text)` HTML-escapes the text, then turns each line break (`\r\n`, `\n` or `\r`) into `<br>`. The result is safe HTML and is not escaped again. It replaces the `white-space: pre-line` CSS workaround for multi-line fields.
- The input is converted to text as `upper` and `lower` convert it: numbers and dates in the locale's format, a picklist as its label. Null or missing input gives an empty string. Every result except that of `lines` is plain text and is HTML-escaped on output. All of them work as subexpressions, in `#if` and in `default`: `{{default (trim Phone) "n/a"}}`.
- Joining strings is `concat`.

### Picklists and checkboxes

- `{{Field}}` and `{{{Field}}}` on a picklist print the label of the stored value; on a multi-select picklist, the labels of its values joined with `, ` in stored order. Labels come from the field's describe (`PicklistEntry.getLabel()`, inactive values included) in the running user's language, cached per field for the transaction. A value with no entry prints as stored.
- The text helpers (`upper`, `lower`, `truncate`, `replace`, `trim`, `capitalize`, `lines`), `concat` and `default` also use the label.
- Everything else uses the API value: comparisons (`{{#if (eq StageName "Closed Won")}}`), `#if`, `where`, `sortBy`, `groupBy` and its `{{Key}}`. Templates that test values keep working when labels are renamed or translated.
- `(value Field)` is the stored value with no label lookup (`In_Progress`, or `A;B;C` for a multi-select picklist). For other fields it is the same as the field.
- `(yesno Field)` prints `Yes` when the value is truthy (as `#if`: a checked checkbox) and `No` otherwise. `(yesno Field "Shipped" "Not shipped")` uses the given words; with one word, the other stays `No`. A checkbox printed with `{{Field}}` still prints `true` or `false`.
- `ODQueryPlanner.fieldKind(objectName, fieldName)` returns `currency`, `percent`, `picklist`, `multipicklist`, `boolean` or `other`. `ODQueryPlanner.picklistLabels(objectName, fieldName)` returns the API value to label map, empty for any other field.
- Labels follow the running user's language, not a request's `language` (see [Locale and language](#locale-and-language)): Apex can only describe in the running user's language. To print text in the requested language, test the API value: `{{#if (eq $Language "de")}}{{#if (eq Status "Closed")}}Geschlossen{{/if}}{{else}}{{Status}}{{/if}}`.

The helpers, blocks, loop variables, globals, `where` operators and data limits are also available as data: `ODTemplateCompiler.grammar()`, served by `GET /opendocs/v1/grammar` (see [Automation entry points](#automation-entry-points)).

### Helper arguments

`ODTemplateCompiler` checks the kind of these helper arguments. A wrong kind is a template error at the argument's line and column, and the message shows the fix. The checks are kept in `Template.lint`, separate from `Template.errors`: `ODTemplateController.validate` and `publish` report both lists, while `compile`, `compileCached` and the merge engine use `errors` only, so a version published before these checks keeps generating.

| Helper                       | Argument             | Must be                                                                 | Example message                                                            |
| ---------------------------- | -------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `sum`, `count`               | first (the list)     | a field path (child relationship, `../Contacts`, `Rows`) or list helper | Leave the quotes off the child list: `{{count Lines}}`                     |
| `sum`                        | second (the field)   | a field name in quotes                                                  | Put the field name in quotes: `{{sum OpportunityLineItems "TotalPrice"}}`  |
| `number`, `round`, `percent` | second (the places)  | a number, a field path or a subexpression                               | Write the number of decimal places without quotes: `{{number Quantity 2}}` |
| `date`                       | second (the pattern) | a pattern in quotes, or a subexpression                                 | Put the date pattern in quotes: `{{date CloseDate "yyyy"}}`                |

Text in quotes, `true`, `false` and `null` are never a field path or a number. In a subexpression the suggested fix is written with parentheses: `(sum OpportunityLineItems "TotalPrice")`.

### Content blocks

A content block is a named, versioned piece of HTML template markup (HTML plus tags) that other HTML templates include with `{{> Name}}`, so a standard header, terms or footer is written once. The Project Brief sample includes `{{> Project_Terms}}`. Still to do: Template Studio lists blocks and inserts the tag (#377) and the generation log records the block versions used (#378).

**Sample installation.** In `odSamples`, a block has `templateType: "Block"`, a name, description and body HTML. It needs no root object, page settings or stylesheet; the sample block styles itself inline, because a block's `Css__c` is not used. The sample builder checks includes against the bundled blocks. `ODSampleInstaller.installSamples` publishes missing blocks before installing documents, regardless of resource order. It preserves existing records and skips a document if its includes cannot be resolved. Only documents appear in the sample picker and count towards the setup check. Starting a draft from an including sample installs its missing sample block first, leaving the document itself in Draft.

- **Storage.** A block is a `Document_Template__c` with `Template_Type__c = 'Block'` (`ODContentBlocks.TEMPLATE_TYPE_BLOCK`) and a blank `Root_Object__c` (validation rule `Block_Has_No_Root_Object`), so it can't generate a document on its own. Its versions are ordinary `Document_Template_Version__c` rows: drafts, publish, archive and restore work as for templates. The block's content is the `Body_Html__c` of its `Active_Version__c` (the published version); its `Css__c` is not used. `Active__c` does not matter for a block.
- **Name.** `{{> Standard_Terms}}` names the block whose `Name`, trimmed and with each white-space character written as `_`, equals `Standard_Terms`, ignoring case: it matches a block named `Standard Terms` or `standard_terms`. The name after `>` is letters, digits and `_`, starting with a letter; anything else is a template error (`Write a block name after {{>, for example {{> Standard_Terms}}`).
- **Include.** At merge time `ODMergeService` replaces each `{{> Name}}` in the template body with the block's published markup, then compiles, plans and merges the result, so the block's tags see the including template's record context at the point of the tag (the root record, or the current row inside `#each`). The query plan collects the fields used inside blocks like any others. Blocks may include blocks, at most 5 deep. A block must be valid on its own: an `{{#if}}` opened in a block is closed in the same block.
- **Publishing a block** takes effect for every template that includes it, from the next generation; the including templates are not published again. Publishing a block stores no `Query_Tree__c`. A template that includes a block never uses its stored plan (`Query_Tree__c`): the plan is made at merge time, so it follows the block's current version. Compiled results are cached under a key of the template version and every included block version. A running header or footer (`od-header`, `od-footer`, `od-page`) may be in a block: the native renderer's page CSS is chosen from the body with its blocks in place. Locking a template does not lock the blocks it includes; lock the block too.
- **Errors.** In `ODTemplateController.validate`, `lint` and `publishVersion`, these are template errors at the line and column of the `{{> }}` tag in the source being checked: no published block has the name (`No published block is named "X".`), two blocks have the name, the included block has template errors, blocks are nested more than 5 deep, and a cycle: a block that includes itself, directly or through other blocks (`Block "A" includes itself: A > B > A.`). When the source is a block, its own name starts the chain, so a draft of block `A` that includes `A` is an error before it is published. When there are no such errors, `lint` (and `validate`) also returns the field warnings and native renderer warnings of the body with its blocks in place, and `publishVersion` its field warnings, when the template's own source doesn't have them: these start `In a content block: ` and have no line or column.
- **At merge time** none of these stops a generation (a block can be renamed or unpublished after the template was published): the include renders nothing and the merge result gets the error as a warning.
- `duplicateTemplate` of a block gives a block.
- `ODContentBlocks` (public, `with sharing`; reads blocks in user mode, one query per nesting level, cached for the transaction):

```apex
public static final String TEMPLATE_TYPE_BLOCK = 'Block';
public static final Integer MAX_DEPTH = 5;
public static Boolean isBlock(String templateType);
// Expands the {{> }} tags of `source` (compiled as `tpl`). `selfName` is the block being checked, or null.
public static Expansion expand(String source, ODTemplateCompiler.Template tpl, String selfName);
public class Expansion {
  public String body;                                    // the source with every include replaced
  public List<ODTemplateCompiler.TemplateError> errors;  // positions in `source`
  public Map<String, Id> versions;                       // block Name => published version Id used
  public String key;                                     // version Ids and stamps of the blocks used, for cache keys
}
```

- `ODTemplateCompiler.Template.includes` lists the `{{> }}` tags (`Include`: `name`, `offset`, `endOffset` in the source). The compiler itself renders an include as nothing; only `ODContentBlocks` fills it in.

## Data resolution

The query plan is derived from the template's tags automatically. Authors never write SOQL.

1. `ODTemplateCompiler` parses the template and collects every field path used at each context level (root, each child relationship, nested child relationships), including the quoted field names of `sum`, `where`, `sortBy` and `groupBy`.
2. `ODQueryPlanner` turns those paths into a plan (see [Query steps](#query-steps)): root fields plus parent paths in one query; one subquery per first-level child relationship; deeper children (`#each` inside `#each`, up to `ODQueryPlanner.MAX_LOOP_DEPTH` = 10 levels) as keyed queries on parent Ids, two levels per query. Invalid paths become warnings, not errors. `Plan.pathWarnings` records each warning's context key (lowercase, `''` for the root, `contacts.cases` for a nested loop), path (lowercase, relative to that context) and whether it is about the loop itself (`isLoop`: not a child relationship, or nested more than ten levels), so `ODTemplateLint` can point at the tags (see [Field warnings](#field-warnings)).
3. `ODDataResolver` runs the plan's steps level by level, `WITH USER_MODE`. If user mode throws for field access, it retries with `Security.stripInaccessible(AccessType.READABLE, …)` and warns for each removed field.
4. Results become `Map<String, Object>` trees (field API names and relationship names as keys, child relationships as `List<Object>`).

**Polymorphic lookups.** A path that goes on past a polymorphic lookup (What, Who, Owner) to something other than a Name field (`{{What.Amount}}`, `{{What.Account.Name}}`) loads for every object the lookup can point to (describe `referenceTo`) on which the rest of the path resolves, through no other polymorphic lookup. The query that loads the lookup's record gets `TYPEOF What WHEN Opportunity THEN Id, Amount, … ELSE Id, Name END`; the Name fields used through the lookup (`What.Name`, `Owner.Email`, as the Name record gives them) move from the plain fields into the `ELSE` branch and into each `WHEN` branch whose object has them, because SOQL can't load a lookup both ways. For an object with no Name field (Case), its name field (`CaseNumber`) is loaded and copied to `name`. The lookup's map then has the record's own `@type` (`Opportunity`), so its fields format by their type. A row whose lookup points to an object with no branch has only the Name fields, and the rest is blank, with no warning. Paths of only Name fields (`{{What.Name}}`, `{{Owner.Email}}`) are loaded plainly as before, and a path no object has still uses the lookup's Name, with its warning. TYPEOF only works on a lookup of the queried object, so a polymorphic lookup after other lookups (`{{Parent.Owner.Department}}` on a Case) is re-rooted at the record before it (`Parent`): one query per transaction, whose values are merged into the maps already loaded. Inside a branch, the lookup counts as one of the 5 hops (4 in a subquery); longer paths re-root once per object type, keyed `what:opportunity.account.parent.parent.parent`, and each re-root queries only when rows of that type need it. When the plan runs, a `WHEN` branch is left out for an object the running user can't read or that no longer exists, and any name that isn't a plain API name is skipped, so a stored plan can't add an object to the query. `Plan.polys` (and `ChildPlan.polys`, `RerootPlan.polys`) hold `PolyPlan { relationshipName, key, elseFields, types }`, each type a `TypePlan { objectName, fields, nameField, reroots }`; null when there are none. A draft plan sent back by a caller with any `polys` is never reused.

**Lists on looked-up records.** A loop's context may start with lookups: `{{#each Account.Contacts}}` from an Opportunity, or `{{#each Contact.Cases}}` inside a loop over contact roles. Each segment is a child relationship (one loop level) or a lookup on the record before it, and the context ends with a child relationship; up to 50 lookups may come before each list. The list sits in the looked-up record's map (`account.contacts`). A record shared by many rows (the same Account under 30 Opportunities) is fetched once, and its list is attached to every map of it. Inside the loop, `../` is the context where the `{{#each}}` is written (the Opportunity), not the looked-up record. A context that ends on a lookup, goes through a polymorphic lookup or through more than 50 lookups before a list is a loop warning, and no part of it is planned.

**Long lookup paths.** A field path, and the lookups before a list, may follow up to 50 lookups (`ODQueryPlanner.MAX_PARENT_HOPS`). SOQL follows 5 in one field (`SOQL_HOPS`), and 4 inside a subquery, where the child relationship counts as a level. A longer path loads the Id of the record at hop 5 (hop 4 in a subquery) and continues in a **re-root**: `SELECT <the rest, up to 5 more hops> FROM <that object> WHERE Id IN :ids`, keyed by those records' Ids across every record in the run. Every further 5 lookups cost one more query per transaction, never per record, and paths through the same lookups share one re-root. The re-rooted values are added to the hop-5 record's map, so `{{Parent.Parent.Parent.Parent.Parent.Parent.Name}}` reads like any other path. Self lookups whose data loops (A's parent is B, B's parent is A) are safe: a path is finite and each re-root adds fresh maps. A path with more than 50 lookups is a field warning ("goes through more than 50 lookups").

Limits: child lists are capped per relationship at `Document_Settings__mdt.Max_Child_Rows__c` (default 5,000; warning if truncated). Loops nest at most ten levels deep (`MAX_LOOP_DEPTH`); an eleventh level is a loop warning and its loop is empty, and a child list used as a value at level ten (`{{#if Cases}}`) is "nested too deeply". The plan is cached on `Document_Template_Version__c.Query_Tree__c` (JSON) at publish, from the body and the file name pattern of that moment.

The file name pattern lives on `Document_Template__c` and can be edited after publish. `ODMergeService.mergeShared` uses the stored plan only while it covers every field the current pattern uses (or already reported it as invalid); otherwise it plans the body and pattern again for that merge. Plain root fields are checked by name without describes, so a template whose pattern has not changed stays on the stored plan. A stored plan is used only when every name in it is a plain API name, as the planner writes them (the check a caller's draft plan gets); any other plan is planned again. A stored plan that fails to query (schema changed since publish) is also planned again.

### Query steps

- **Plan v2.** `ODQueryPlanner.Plan` has `v` (`ODQueryGraph.PLAN_FORMAT`, `2`) and `steps`. The node tree stays as it is: `objectName` and `fields` for the root, and `reroots` (`RerootPlan`: `path`, `key`, `objectName`, `fields`, `reroots`; the root's and every `ChildPlan`'s long lookup paths, each `path` 5 relationship names, or 4 for the first re-root of a node fetched as a subquery), `children` (`ChildPlan`: `relationshipName`, `key`, `via`, `reroots`, `objectName`, `parentField`, `fields`, `children`, and from a data model `alias`, `filter`, `sortBy`, `rowLimit`; see [Data models](#data-models)) for each child list. A plan stored in `Query_Tree__c` before Plan v2 (no `v`, no `steps`) reads as the same tree and runs the same queries.
- **Steps.** `ODQueryGraph.compile(plan)` turns the tree into an ordered list of steps. Each step is one SOQL statement that runs once for every record in the run: `Step { id, level, kind, node, keyNode, subqueries }`.
  - `kind` is `root` (level 0), `keyed` or `reroot`.
  - `node` is the step's node path: `''` for the root, otherwise lowercase relationship keys joined with `.` (`contacts.cases`).
  - `keyNode` (keyed and re-root steps) is the node whose loaded maps give the bind keys. A re-root step's `node` is that node too, and its `via` is the lowercase lookup path (5, 10, … hops) to the records it queries again by Id. A node's re-root steps follow the step that loads it and come before its children's steps; a re-root gets a step only while the lookups to its records are fewer than `MAX_PARENT_HOPS` (`ODQueryGraph.rerootInRange`), and at most `ODQueryGraph.MAX_REROOT_DEPTH` (10) are chained. A path of 50 lookups needs 9 on the root or a keyed node (5, 10, … 45) and 10 on a node fetched as a subquery (4, 9, … 49), so a stored plan can't start a query past 50 lookups.
  - `via` (keyed steps for a list on a looked-up record) is the lowercase lookup path from each `keyNode` map to the record that owns the list (`account`); the Ids of those records are the bind keys. The node's `ChildPlan.via` holds the lookup path as relationship names (`Account`, `Account.Parent`), and its `key` is that path, a dot and the lowercase relationship name (`account.contacts`), so a node path is always the lowercase context key. The planner loads `<via>.Id` on the parent node. Such a list is never a subquery, so it always has a keyed step.
  - `subqueries` lists the child nodes fetched as subqueries of the step, in plan order: the first level for the root step, the level below `node` for a keyed step. At most 20 (`ODQueryGraph.MAX_SUBQUERIES`, the SOQL limit); further child lists of the same node get keyed steps of their own. SOQL follows a child relationship once per query, so a second list on the same relationship (two data model aliases) gets a keyed step too.
  - **Folding.** A node fetched as a subquery gets one keyed step per child list. A node fetched by a keyed step has its child lists fetched as subqueries of that step. So a chain of n levels costs 1 + ⌊n ÷ 2⌋ steps: root (levels 0–1), keyed level 2 with level 3, level 4 with level 5, and so on. Steps run breadth first, then in tree order, so a step's key node is always loaded by an earlier step.
  - `ODQueryGraph.MAX_LEVELS` (10, the planner's `MAX_LOOP_DEPTH`) is the deepest level compiled. A stored tree deeper than that is not queried below it.
  - Steps name nodes only; they hold no SOQL text and no field names. The resolver always compiles the steps again from the tree, so stored steps are for inspection only and can't change what is queried. A plan without `v` gives the same steps.
- **Execution.** `ODDataResolver.resolve(plan, ids)` runs the steps level by level. The root step runs the root query: fields, parent paths and one subquery per first-level child list, `LIMIT` of the row cap + 1 per parent row. Each keyed step runs `SELECT …, (<subqueries>) FROM <child> WHERE <parentField> IN :keys LIMIT :lim`. Its keys are the Ids of every row loaded for `keyNode`, across all records in the run. `:lim` is the rows left in the transaction, at most row cap × keys + 1. Rows are attached to their parent maps in query order, and the row cap is applied per parent. Subqueries (on the root step and keyed steps) are limited to the row cap + 1 per row, and truncation warns at every level. A step with no keys runs no query; its parents get empty lists. Every node from level 2 down queries its `parentField`, which attaches its rows; a user who can't read that field gets the field warning and empty lists at that level. A first-level list fetched by a keyed step (past 20 subqueries) has no `parentField` among its fields, so `ODQueryPlanner.keyedSoql` adds it to the query.
- **Queries.** 1 for the root, plus 1 per keyed step that has parent rows: one per child list at levels 2, 4, 6, 8 and 10, one per list on a looked-up record (its own child lists fold into it), one per child list past 20 subqueries, and one per re-root (each 5 lookups past the first 5 of a node's paths) that has records to load. The count never grows with the number of records. Plan v2 changed no output: the data trees, warnings (text and order), limits and query counts are the same as the resolver it replaced, which `ODQueryStepsParityTest` keeps as its reference.

### Data budget

`ODBudget` estimates what a plan will cost and stops a resolution before it hits a governor limit. Its coefficients come from [Data resolution costs](architecture.md#data-resolution-costs) (#463), with a margin for long values.

- **Estimate.** `ODBudget.estimate(ODQueryPlanner.Plan plan, Integer recordCount, Boolean isAsync)` returns `ODBudget.Estimate` (`@AuraEnabled` fields):
  - `queries`: the plan's steps (`ODQueryGraph.compile`), whatever the record count;
  - `rowsLikely` and `rowsWorst` (per record): the root row, plus for each list its parent's rows × 20 (`DEFAULT_ROWS_PER_LIST`, likely) or × the row cap (`Max_Child_Rows__c`, worst), plus one row per re-root of each loaded row;
  - `heapBytes` and `cpuMs` for `recordCount` records, from the likely rows: `HEAP_PER_ROW` (50 B) + `HEAP_PER_FIELD` (30 B) × the node's fields per row, `CPU_PER_ROW_MS` (0.1 ms) + `CPU_PER_FIELD_MS` (0.065 ms, resolving and merging) × fields per row, and `CPU_PER_STEP_MS` (15 ms) per step;
  - `recordsPerTransaction`: how many records fit the data's share of the limits in that context (0 when one record doesn't);
  - `verdict`: `TOO_LARGE` when one record doesn't fit the asynchronous budgets, `ASYNC` when it fits only those, `BATCH` when `recordCount` is more than `recordsPerTransaction`, else `SYNC`;
  - `heaviestNode` (the node path with the most likely rows, `''` for the root) and `notes` (readable lines: the 20-row assumption and the lists it applies to).

  The data's share of each limit: queries, the limit minus 15 (`RESERVED_QUERIES`); rows, 80%; heap, 40%; CPU, 70%. The current context uses its live limits; the other uses 100 queries, 6,000,000 bytes and 10,000 ms (synchronous) or 200, 12,000,000 and 60,000 (asynchronous), with 50,000 rows in both. The estimate only sizes work and informs; it never refuses a generation. The guard does.

- **Guard.** `ODDataResolver.resolve` checks an `ODBudget.Guard` made at its start:
  - before each query: queries used + 1 at most the limit − 15, query rows used at most 80% of the limit, and heap at most the lower of the heap at the start + 40% of the limit and 60% of the limit. The root and re-root queries, which have no `LIMIT`, also need room for one row per Id they are given, so they stop before they run instead of ending in a `LimitException`;
  - a keyed step's `:lim` is also at most the rows that fit the rows and heap left (`HEAP_PER_ROW` + `HEAP_PER_FIELD` × the node's fields per row). When that bound is lower than the row cap × keys + 1 and the query fills it, the step stops instead of truncating;
  - while attaching subquery rows (every 100 rows) and after each step: rows and heap again.

  A check that fails throws `ODBudget.OverBudgetException` with `reason` (`ODBudget.REASON_QUERIES`, `REASON_ROWS` or `REASON_HEAP`), `node` (the node path) and the message `This record's data is too large for one transaction: <the record query | the <Relationship> list> needs more <queries | query rows | memory> than this transaction has left.` Callers that merge one record (preview, `mergeDraft`, `mergeVersion`, `ODDocxMerge`) let it through as an error. `@TestVisible` overrides (`ODBudget.queryLimit`, `rowLimit`, `heapLimit`, `cpuLimit`) replace the live limits in tests.

- **Generation.** `ODGenerationService` resolves each version group (HTML and Word) in one chunk first, as before, so a run that fits costs the same queries as before. When the guard stops a chunk:
  - rows or heap, more than one record: the chunk is halved and tried again;
  - rows or heap, one record tried with the transaction's whole data budget (no data resolved before it in this call): in a synchronous transaction the request is `Queued` (message `ODGenerationService.QUEUED_LARGE_MESSAGE`, `Queued: this record's data is too large for one transaction here, so the document will be generated in the background.`); in an asynchronous one it fails with `DATA_TOO_LARGE`. The next records go on, one at a time;
  - rows or heap, one record after the budget was used, or queries: the rest of the group is `Queued`. Query rows already used don't come back, so smaller chunks can't help. With no queries in a fresh asynchronous transaction, the rest fails with `DATA_TOO_LARGE` (the plan alone needs more queries than the transaction allows).

  A request queued for its data has `Request.startSmall`, kept in `Request_Json__c`. Its group then starts with one record and doubles the chunk after each that fits, so every background transaction generates, or fails as too large, at least one record and the queue always shrinks. A pack (one record) behaves as one record. Each chunk runs the plan's queries once. An HTML chunk's data is released after it is merged; a Word group keeps its data until its files are filled.

- **Batch scope.** `ODBatchGenerate.scopeFor(Id templateId)` is the estimate of the template's published plan for 20 records in an asynchronous transaction, `recordsPerTransaction` clamped to 1 to `DEFAULT_SCOPE` (10); `DEFAULT_SCOPE` when it can't be estimated. `run(templateId, recordIds, null)` and `run(templateId, recordIds, null, options)` use it (except for a combined PDF only, see [Consolidated bulk output](#consolidated-bulk-output)). An explicit scope is honoured as before.
- **Generate card.** When `prepare` is stopped by the guard, it returns `{ generationId: null, background: true, message }` and inserts no generation. The card shows the message in place of the preview (no engine is loaded for it), and Generate reads **Generate in background** and calls `ODGenerateController.generateInBackground(templateId, recordId, watermark)` (`watermark` is the card's Draft watermark text, blank for none, kept by a queued document), which runs `ODGenerationService` with the default renderer: the document is `Queued` (or saved at once when it fits after all).

### Data models

A data model is a named, versioned description of the data templates on one root object can use. It is stored, parsed and validated (PR 10), and a template version bound to one is planned with it (PR 11). A template without a model plans and generates exactly as before.

**Storage.** `Document_Data_Model__c` (Data Model; Name, `Root_Object__c` Text 255, `Description__c` long text 32,768, `Active_Version__c` lookup to the published version new bindings use, set null on delete) and its master-detail child `Document_Data_Model_Version__c` (Data Model Version, `DMV-000001`; `Data_Model__c`, `Version_Number__c` Number(6,0), `Status__c` Draft (default) | Published | Archived, `Definition__c` long text 131,072, `Published_Date__c`, `Published_By__c` lookup to User). `Document_Template_Version__c.Data_Model_Version__c` (lookup, **restrict delete**) is the binding: a model version a template version uses can't be deleted. There is no `Locked__c` on models. Models are Public Read/Write; versions are controlled by their model. Open Documents Admin has create, edit, delete, View All and Modify All on both objects and edits every field; Open Documents User reads both objects and every field, including the binding. Each validation rule `Published_Version_Read_Only` keeps a published or archived version as it was: on a template version the binding joins the fields that can't change, and a model version's `Definition__c`, `Version_Number__c` and `Published_Date__c` can't change once it leaves Draft, nor can it go back to Draft, and `Published_By__c` can be set only once, to the running user. The `Document_Data_Model__c` tab is in both permission sets (Available for User); the Data Models app tab comes with its UI.

**Definition** (`Definition__c`, JSON, format 1). `ODDataModel.parse(String json)` returns `ODDataModel.Definition` (`format`, `root`, `strict`, `notes`, `nodes`, `stats`, and `raw`, the whole JSON object) with each node an `ODDataModel.Node` (`id`, `kind`, `path`, `alias`, `required`, `filter`, `sortBy` for `sort`, `rowLimit` for `limit`, `fields`, `objectName` for `object`, `single`, `direction`, `maxDepth`, `types`, `rowAs`, `distinct`, `fn`, `ofNode` for `of`, `field`, `limited`, `expr`, `nodes`, `raw`). Unknown keys stay in `raw`. It throws `ODDataModel.ModelException` with `code` `INVALID_MODEL_JSON` (not a JSON object, or `nodes` not a list of objects) or `UNSUPPORTED_MODEL_FORMAT` (`format` newer than `ODDataModel.FORMAT`, 1).

```json
{
  "format": 1,
  "root": "Opportunity",
  "nodes": [
    {
      "id": "n1",
      "kind": "children",
      "path": "OpportunityLineItems",
      "alias": "HardwareLines",
      "filter": {
        "all": [{ "field": "Product2.Family", "op": "eq", "value": "Hardware" }]
      },
      "sort": [{ "field": "SortOrder", "dir": "asc" }],
      "limit": 200
    },
    {
      "id": "n2",
      "kind": "parent",
      "path": "Account",
      "nodes": [
        {
          "id": "n3",
          "kind": "recursive",
          "path": "Parent",
          "direction": "up",
          "alias": "Ancestors",
          "maxDepth": 20
        }
      ]
    },
    {
      "id": "n4",
      "kind": "query",
      "alias": "Terms",
      "object": "Standard_Terms__c",
      "single": true,
      "filter": {
        "all": [
          { "field": "Region__c", "op": "eq", "ref": "Account.Region__c" }
        ]
      },
      "limit": 1
    }
  ],
  "stats": {
    "n1": {
      "p50": 6,
      "p95": 40,
      "max": 212,
      "measured": "2026-12-19",
      "records": 25
    }
  }
}
```

- Node kinds: `parent`, `poly`, `children`, `junction`, `recursive`, `query`, `rollup` and `computed`.
- `id` is unique and stable across versions. `path` is relative to the enclosing node. An `alias` must not equal a field or relationship on the node it attaches to. A node with no alias **overrides** the relationship its `path` names.
- Filters are structured (`all` / `any`, conditions `{ field, op, value | ref }`) and always run with bind variables.
- `limit` is per parent row, at most `Max_Child_Rows__c`.
- `stats` holds row counts only, never record values.
- Caps: 100 nodes, 10 levels of `children`, 50 lookups in a path, `recursive.maxDepth` 1–100.
- Strict models (`"strict": true`, only declared nodes and fields resolve) come in a later release.

**Validation.** `ODDataModel.validate(String json)` (or `validate(Definition)`) returns `List<ODDataModel.Issue>`, each `{ nodeId, path, severity, code, message }` (`@AuraEnabled`): `nodeId` is null for the definition itself, `path` is where in the definition (`nodes[0].filter.all[1].op`), `severity` is `error` or `warning`. `ODDataModel.hasErrors(issues)` is true when one is an error; errors will block publishing a model, warnings won't. Names are checked against describes as the running user sees them, and validation never queries records.

| Code                                                                      | Severity | When                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INVALID_MODEL_JSON`, `UNSUPPORTED_MODEL_FORMAT`                          | error    | The definition can't be read (see above); the only issue                                                                                                                                                                                                                                                               |
| `INVALID_FORMAT`                                                          | error    | No `format`                                                                                                                                                                                                                                                                                                            |
| `UNKNOWN_OBJECT`                                                          | error    | The root, a query node's `object`, or the object a lookup leads to doesn't exist, isn't queryable or the user can't read it                                                                                                                                                                                            |
| `TOO_MANY_NODES`                                                          | error    | More than 100 nodes in all (`ODDataModel.MAX_NODES`)                                                                                                                                                                                                                                                                   |
| `MISSING_ID`, `DUPLICATE_ID`                                              | error    | A node without an `id`, or an `id` used twice anywhere in the model                                                                                                                                                                                                                                                    |
| `UNKNOWN_KIND`                                                            | error    | `kind` is not one of the eight                                                                                                                                                                                                                                                                                         |
| `MISSING_ALIAS`                                                           | error    | A `rollup`, `computed` or `query` node with no `alias`                                                                                                                                                                                                                                                                 |
| `INVALID_ALIAS`, `DUPLICATE_ALIAS`, `ALIAS_COLLIDES`                      | error    | An alias that isn't a name (a letter, then letters, digits and `_`); used twice on one object (query aliases, the `$Data` names, anywhere); or equal to a field or relationship on the object it attaches to                                                                                                           |
| `MISSING_PATH`, `UNKNOWN_RELATIONSHIP`, `TOO_MANY_LOOKUPS`                | error    | No `path`; a segment that isn't a lookup (or, last in a list path, a child relationship) there; more than 50 lookups                                                                                                                                                                                                   |
| `POLYMORPHIC_PATH`, `NOT_POLYMORPHIC`                                     | error    | A `parent` path, a list path, or a field, filter or sort path through a polymorphic lookup; a `poly` path whose last lookup isn't polymorphic                                                                                                                                                                          |
| `UNKNOWN_TYPE`                                                            | error    | A `poly` type the lookup can't point to                                                                                                                                                                                                                                                                                |
| `NODES_NOT_ALLOWED`                                                       | error    | Nodes inside a `poly`, `rollup` or `computed` node                                                                                                                                                                                                                                                                     |
| `TOO_DEEP`                                                                | error    | Lists (`children`, `junction`, a `recursive` node going down, a `query` node that isn't `single`) nested more than 10 levels                                                                                                                                                                                           |
| `INVALID_LIMIT`                                                           | error    | `limit` not a whole number from 1 to `Max_Child_Rows__c`                                                                                                                                                                                                                                                               |
| `MISSING_ROW_AS`                                                          | error    | A `junction` node with no `rowAs` (a lookup on the junction object, checked like a path)                                                                                                                                                                                                                               |
| `INVALID_DIRECTION`, `INVALID_DEPTH`, `NOT_SELF_RELATIONSHIP`             | error    | A `recursive` node whose `direction` isn't `up` or `down`, whose `maxDepth` isn't 1–100 (default 10), or whose `path` isn't a lookup (up) or child relationship (down) from the object to itself                                                                                                                       |
| `QUERY_NOT_TOP_LEVEL`                                                     | error    | A `query` node inside another node                                                                                                                                                                                                                                                                                     |
| `INVALID_FUNCTION`, `UNKNOWN_NODE`, `MISSING_FIELD`, `INVALID_FIELD_TYPE` | error    | A rollup `fn` that isn't `count`, `sum`, `avg`, `min` or `max`; `of` not a `children` node at or below the node holding the rollup; no `field` (except `count`); `sum` and `avg` on a non-number field, `min` and `max` on a field that isn't a number or date                                                         |
| `INVALID_EXPRESSION`                                                      | error    | A `computed` `expr` that is blank, uses `$Data`, contains `{{` or `}}`, or doesn't compile as one tag                                                                                                                                                                                                                  |
| `INVALID_FILTER`, `INVALID_CONDITION`                                     | error    | A filter that isn't exactly `{ "all": [...] }` or `{ "any": [...] }`; an entry that is neither a condition nor a nested filter; a condition with both or neither of `value` and `ref` (none for `isNull` and `notNull`); a `ref` outside a `query` node                                                                |
| `UNKNOWN_OPERATOR`, `OPERATOR_TYPE`                                       | error    | `op` not one of `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`, `like`, `isNull`, `notNull`; or one that doesn't suit the field: `like` needs text, `gt`/`gte`/`lt`/`lte` a number, date, time or plain text field, `in`/`notIn` not a checkbox or multi-select, nothing but `isNull`/`notNull` on a multi-select |
| `INVALID_VALUE`                                                           | error    | `in`/`notIn` without a list; a value that is a list or object; a `$` value other than `$Today`, `$Now`, `$User.Id`                                                                                                                                                                                                     |
| `UNKNOWN_FIELD`, `FIELD_NOT_FILTERABLE`, `FIELD_NOT_SORTABLE`             | error    | A field, filter, sort or `ref` path (from the root record) that doesn't resolve; a filter on a field SOQL can't filter (long text); a sort on one it can't sort                                                                                                                                                        |
| `INVALID_SORT`, `INVALID_FIELDS`                                          | error    | `sort` not a list of at most 3 `{ field, dir }` with `dir` `asc` or `desc`; `fields` not a list of paths                                                                                                                                                                                                               |
| `INVALID_STATS`                                                           | error    | `stats` other than row counts: each entry `{ p50, p95, max, records }` (whole numbers, 0 or more) and `measured` (`yyyy-mm-dd`), so it can never hold record values                                                                                                                                                    |
| `NO_LIMIT`                                                                | warning  | A list or query node with no `limit`                                                                                                                                                                                                                                                                                   |
| `POLY_NO_TYPES`                                                           | warning  | A `poly` node with no `types`: every object that has the fields a template uses is loaded                                                                                                                                                                                                                              |
| `MAX_DEPTH`                                                               | warning  | `maxDepth` 100                                                                                                                                                                                                                                                                                                         |
| `ENCRYPTED_FILTER`                                                        | warning  | A filter on an encrypted field (applied after the query, so the limit applies first)                                                                                                                                                                                                                                   |
| `FIELD_NOT_READABLE`                                                      | warning  | A field path whose field the author can't read                                                                                                                                                                                                                                                                         |
| `UNKNOWN_STATS_NODE`                                                      | warning  | `stats` for a node id not in the model                                                                                                                                                                                                                                                                                 |

**Runtime** (PR 11). `ODQueryPlanner.plan(rootObject, paths, model)` plans a template with an `ODDataModel.Definition` (`plan(rootObject, paths)` is `plan(rootObject, paths, null)`). Generation uses the model a template version is pinned to (below); the Studio preview and lint plan without a model until the Studio integration (PR 21).

- **Names.** A loop segment or a bare name (`{{#each HardwareLines}}`, `{{count HardwareLines}}`) matches a `children` node in scope by `alias`, and loads the node's relationship under that name (the rows are under the lowercase alias, which the plan's `ChildPlan.key` ends with). A `children` node without an alias matches its own relationship (`{{#each OpportunityLineItems}}`) and changes that list. The root's top-level nodes are in scope on the root record; a `parent` node's nodes are in scope on the record its `path` leads to (`{{#each Account.KeyContacts}}`), and a `children` node's nodes on its rows. In this release a list node's `path` is one child relationship: lookups before a list go in `parent` nodes, and a list node whose path has lookups is not used. Names the model doesn't define plan as before. A model for another root object is not used, with the warning `The data model is for <Object> records, not <Root>, so it is not used.`
- **Filter, sort and limit** are built into the list's SOQL when its step runs (`WHERE`, `ORDER BY` and, in a subquery, `LIMIT`), from the plan's `ChildPlan.filter` and `sortBy` (the node's JSON as text) and `rowLimit`. Field paths (at most 4 lookups to single objects) and field names come from describe: a filter field must be readable and filterable, a sort field readable and sortable. Every value is a bind variable, typed for the field: dates as `yyyy-mm-dd`, date-times as ISO 8601, numbers, true and false; `$Today` (the start of today for a date-time), `$Now` and `$User.Id` are run-time values. A list fetched by a keyed step applies its filter and sort to the whole query and keeps its first `rowLimit` rows per parent; a limit stops a list without a warning. Rows per parent count towards the [Data budget](#data-budget) as the node's limit, when it is below 20.
- **Failures.** A filter that can't be built (an unknown or unfilterable field, an unknown operator, a value that doesn't suit the field, an empty group, more than 100 conditions or 10 levels of groups, or a `ref`) leaves the list empty: its SOQL condition is `Id = null`, with the warning `The filter on <list> can't run (<reason>), so the list is empty.` A sort that can't be built is left out: `The sort on <list> can't run (<reason>), so it is left unsorted.` The planner gives the same warnings, so lint and preview show them.
- **Stored plans.** A stored plan's list may have an `alias` (a plain name, with `key` ending in it) and model settings; they are checked again when the query is built, so a stored plan can't widen what is queried. A caller's plan (draft preview) with any of them is planned again.
- **Binding and pinning.** `Document_Template_Version__c.Data_Model_Version__c` binds a draft to a data model version (set on the draft; a published version's binding can't change). Publishing a bound draft (`ODTemplateController.publishReviewed`, HTML and Word) pins that version: it must be readable, `Published`, for the template's root object and free of validation errors (`ODDataModel.forPublish`, `ODException` otherwise, and the draft stays a draft), and `Query_Tree__c` stores the plan compiled from the body (or Word file), the file name pattern and that version. Field warnings at publish use the same plan, so the model's names raise none. Publishing a new model version never changes a published template.
- **Generation** reads only the stored plan. When it must plan again (the stored plan no longer queries, doesn't cover the file name pattern, or is missing), it plans from the pinned version (`ODDataModel.pinned`, user mode: one more query, only then). Templates merged in one query set (packs, combined output) share the pinned version only when all are pinned to the same one; otherwise they plan without a model. A Word template plans from its file at every run, so a bound one reads its pinned definition each time.
- **`ODTemplateController.getTemplate`** returns `dataModel` (`ODDataModel.Binding`: `modelId`, `name`, `versionId`, `versionNumber`, `latestVersionNumber`, the model's highest published version) for the draft, or the latest version when there is no draft; null when unbound or unreadable.
- **`ref`** is for `query` nodes only (records found by criteria, PR 12). In a list's filter it is the validation error `INVALID_CONDITION`, since the list's query runs for every parent row at once.

### Upcoming: deeper data and data models

Draft contracts for the [Data Models](architecture.md#data-models) work. **Nothing left in this section is built yet** (loops to 10 levels, PR 3, lists on looked-up records, PR 4, lookup paths to 50 hops, PR 5, the data budget, PR 6, polymorphic lookups, PR 7, moved into Data resolution and Template language; data model storage and validation, PR 10, and the model runtime, PR 11, into Data models). Each part names the pull request in the architecture's phased plan that builds it, and its text moves into the sections above when that pull request lands. Until then, [Data resolution](#data-resolution) above describes what runs.

#### Deeper paths (PR 8)

- The Studio field picker reads `grammar().limits.maxParentHops` instead of its own depth (PR 8).

#### Budget, with data models (PR 11, PR 21)

- Rows per parent come from the model's `stats`, else the node's `limit` (built, PR 11), else 20 (`ODBudget.DEFAULT_ROWS_PER_LIST`, as now).
- Studio preview shows the first 25 rows of each list, with a banner, when a document is too large for a click.

#### Data models (PR 11 onwards)

- **Storage** is built (see [Data models](#data-models)). A model has at most one Draft version (enforced by the controller, PR 15).
- **Binding** from the Studio and the controller (`bindTemplate`, PR 15), and Update to a newer model version in Template Studio (PR 21).
- **Tags.** These names are added where their node attaches:
  - named lists, rollups and computed values: `{{#each HardwareLines}}`, `{{Account.OpenCaseCount}}`;
  - records found by criteria: `{{$Data.Terms.Body__c}}`, `{{#each $Data.Promotions}}`;
  - a recursive row's level: `{{@depth}}` (1 for the direct parent or child);
  - a junction row: `{{link.Role}}`.

  A name the model doesn't define resolves as a field or relationship, as before. A template without a model plans its data from its tags alone.

- **Security.** Every node runs in user mode. A node whose object the user can't read is empty, with the warning `You don't have access to <Object> records, so <alias or path> is empty.` If the node is marked `"required": true`, generation fails instead with `DATA_NO_ACCESS`. A required `single` query node that finds no record fails with `DATA_REQUIRED_MISSING`. Rollups count only the rows the user can see.
- **Lint (PR 11, PR 15).** Field warnings gain the `feature` `model`, for a model name that no longer exists in the pinned version. Publishing a model lists every template bound to it, each with its field warnings against the new version, and refuses a definition with errors ([Validation](#data-models)). Publishing a model never blocks on warnings.
- **Controller and REST (PR 15).** `ODDataModelController` (list, get, create, save draft with `DRAFT_CONFLICT`, publish, validate, preview data, estimate, schema search, suggest records, bind a template). REST `/opendocs/v1/models/*` mirrors the templates resource, with the error codes `MODEL_NOT_FOUND`, `MODEL_ERRORS` and `UNSUPPORTED_MODEL_FORMAT`.

## Branding

`ODBranding.get()` returns, in this order of precedence:

1. `Document_Settings__mdt.Default` overrides, if set (`Brand_Primary_Color__c`, `Brand_Logo_Url__c`, `Brand_Company_Name__c`), each value on its own.
2. The org's custom Lightning theme (`BrandingSet` + `BrandingSetProperty`: brand colour, logo). SOQL can't tell which theme is active, so this uses the most recently changed custom theme that has a branding set.
3. `Organization.Name` and SLDS defaults (`#0176d3`, text `#181818`).

The UI never calls `ODBranding`; it inherits the theme through SLDS. Templates use `{{$Brand.*}}`.

## Apex API

All `@AuraEnabled` methods are `with sharing`, check object and field access, and throw `AuraHandledException` with a readable message. Apex can raise that type only for Lightning and Visualforce: creating one in an Apex REST request ends it with an uncatchable `LimitException` (500 `APEX_ERROR`). The REST resources call the same controller methods, so in a REST request (`RestContext.request` is set) `ODGenerateController.auraError(Exception)` returns an `ODException` with the same message instead, which the resource catches and answers with its own status and `errorCode`.

### `ODMergeService`

```apex
public with sharing class ODMergeService {
  public static MergeResult mergeVersion(Id templateVersionId, Id recordId);
  public static Source loadVersion(Id templateVersionId); // bulk helpers used by ODGenerationService
  public static Map<Id, MergeResult> mergeMany(Source src, List<Id> recordIds); // one query set for many records
  public static MergeResult mergeDraft(
    String bodyHtml,
    String css,
    String rootObject,
    Id recordId
  );
  // As above, reusing `plan` (MergeResult.plan from an earlier call, or null) when it is for the same
  // root object, reported no field warnings and loads every field path of the draft (body and file
  // name); otherwise the draft is planned again. A reused plan still runs in user mode.
  public static MergeResult mergeDraft(
    String bodyHtml,
    String css,
    String rootObject,
    Id recordId,
    String plan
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
    public Boolean timeBased; // not @AuraEnabled: the body or file name pattern uses $Now or $Today
    @AuraEnabled
    public String plan; // drafts only (mergeDraft): the query plan used, as JSON, to pass back on the next preview
    @AuraEnabled
    public String pageHead; // start of html up to and including the template CSS element's opening <style>; see below
    @AuraEnabled
    public String watermark; // set by ODGenerationService from Request.watermark; see "Watermark"
  }
}
```

On results of `mergeVersion`, `mergeDraft`, `mergeMany` and `mergeShared`, `html` is `pageHead` + the template CSS (blank CSS: nothing; every `</style`, in any case, written `<\/style`) + `</style></head><body>` + the merged body + `</body></html>`. `pageHead` holds the native-only `<style data-od-native="true">` (page setup from the template's page settings, and running header/footer CSS when the body uses `od-header`, `od-footer` or `od-page`), so it depends on the body and the page settings but never on the CSS. Results built another way (the combined result of consolidated output) have no `pageHead`. Template Studio relies on this to redraw a CSS edit without calling Apex (see `previewDraft`).

### `ODGenerateController` (Lightning)

```apex
@AuraEnabled(cacheable=true) public static List<TemplateOption> getTemplates(Id recordId);
// templates where Active__c and Root_Object__c = record's sObject type and an Active_Version__c exists,
// leaving out templates the user may not use (Required_Permission__c, see Template access control)
// TemplateOption: id, name, description, preferredRenderer, pageSize, orientation, outputFormat, templateType

@AuraEnabled(cacheable=true) public static AuthoringInfo getAuthoringInfo(Id recordId);
// AuthoringInfo: canCreateTemplates (the user can create Document_Template__c and Document_Template_Version__c),
// objectApiName and objectLabel of the record's sObject type. Schema only, no records. odGenerateDocument calls it
// only when getTemplates returns none: authors get "Create a template for <object label>", which opens the Studio
// with c__new=1&c__object=<object>; others read "Ask your Open Documents admin to publish a template for <object label>."

@AuraEnabled public static Map<String, Object> prepare(Id templateId, Id recordId);
// inserts Document_Generation__c (Status Prepared, Renderer In_Browser), merges, returns { generationId, merge }.
// complete, completeUploaded and fail move a Prepared (or Running) row to Succeeded, Failed or Cancelled. A Prepared
// row whose page closed before Generate (tab closed, full navigation) stays Prepared: getMetrics, getHistory and
// bulk progress leave Prepared rows out, and ODMaintenanceJob marks old ones Cancelled.
// Returned as a Map because `merge` is a reserved word in Apex and can't be a field name; the JSON shape is PrepareResult.

@AuraEnabled public static void start(Id generationId);
// Generate clicked: moves a Prepared row to Running (locks it first; any other status is left as it is). The UI calls
// it without waiting, alongside the render, so click-to-file timing is unchanged and a generation lost after the
// click (upload failed and fail() lost too) stays Running and is later marked Failed `Abandoned:` by ODMaintenanceJob.

@AuraEnabled public static CompleteResult complete(Id generationId, String fileName, String base64Pdf, Integer renderMs, Integer pageCount);
// PDFs up to 3 MB (Lightning request limit is about 4 MB of base64). Inserts the ContentVersion with
// FirstPublishLocationId = record, marks the generation Succeeded with durations, returns contentDocumentId, contentVersionId.

@AuraEnabled public static CompleteResult completeUploaded(Id generationId, Id contentVersionId, Integer renderMs, Integer pageCount);
// For larger PDFs, which odDocify uploads itself (see odDocify.uploadPdf). Links and marks Succeeded.

@AuraEnabled public static void fail(Id generationId, String error);

@AuraEnabled public static CompleteResult generateNative(Id templateId, Id recordId, String watermark);
// server-side render with the native renderer, saves the file, returns the same CompleteResult.
// watermark: the card's Draft watermark text (blank: none), passed on as Request.watermark (see Watermark)

@AuraEnabled public static CompleteResult generateInBackground(Id templateId, Id recordId, String watermark);
// A record too large for a click (prepare returned background): ODGenerationService with the default renderer.
// Returns CompleteResult with status Queued and message (no file yet), or Succeeded with the file when it fits.

@AuraEnabled public static CompleteResult generateWord(Id templateId, Id recordId);
// Word templates: ODGenerationService with Request.format DOCX (filled in Apex, no renderer), saves the Word
// file, returns the same CompleteResult with fileName set (the File's PathOnClient, read in user mode).
// Throws ODTemplateController.NOT_WORD_TEMPLATE for an HTML template, and the service's message on failure.

@AuraEnabled(cacheable=true) public static List<GenerationRow> getHistory(Id recordId, Integer limitSize);
// Newest first; leaves out Prepared rows (merged, no file saved yet).

@AuraEnabled public static Metrics getMetrics();
// For the odHome dashboard. Generations the running user can see (sharing applies), created in the last
// 30 days, at most 2,000 rows, leaving out Cancelled and Prepared rows. Durations (avg/p50/p95/slowest) use
// Succeeded rows with Duration_ms__c. Also the 10 latest generations at any date (`recent`) and the window's
// Failed count (`failedCount`).
// dashboardId: the OD_Generations dashboard when the user can see its folder, else null (USER_MODE).
// Not cacheable: the home page should show fresh numbers.
```

```apex
// ODSampleInstaller
@AuraEnabled public static InstallResult installSamples();
// Publishes missing sample blocks first, then missing document templates (matched by name). A Word sample
// (templateType Word, docxBase64 the .docx) becomes a Word template (Template_Type__c Word, Output_Format__c
// DOCX) with a Draft version 1; its file is stored with saveSourceDocx and the version published with
// publishVersion. When either fails, that sample is rolled back and listed in skipped with the message.
@AuraEnabled(cacheable=true) public static List<SampleInfo> listSamples();
// Named HTML document samples in resource order, excluding content blocks and Word samples (so
// createFromSample never sees a Word sample: `Sample "<name>" was not found.`).
// odSamples (built by scripts/seed/build-samples.mjs from samples/templates/) is a JSON array of
// { name, templateType ('HTML', 'Word' or 'Block'), rootObject, description, pageSize, orientation, marginMm,
//   fileNamePattern, bodyHtml, css }; a Word sample has docxBase64 (the .docx) and empty bodyHtml and css; a
// block has name, templateType, description and bodyHtml only.
@AuraEnabled public static Id createFromSample(String sampleName, String name);
// Creates one template named `name` (blank: the sample's name; duplicates allowed, as with createTemplate)
// from the sample called `sampleName` (any case), with settings from the sample and a Draft version 1 holding
// its HTML and CSS, in user mode. Publishes missing sample block dependencies only.
// Errors: `Sample "<name>" was not found.`, an unresolved include,
// `Object <object> is not available in this org.`, and the user-mode DML error without create access.
```

### `ODGenerationService` (server-side, all automation)

```apex
public with sharing class ODGenerationService {
  public static Result generate(Request req);
  public static List<Result> generateAll(List<Request> reqs); // bulk-safe, used by Flow / Agentforce / batch; packs too (see "Packs from Flow, REST and Agentforce")
  public static List<Result> retry(List<Id> generationIds); // see "Retry and generation log maintenance"
  public static String contentHash(String html, String format, String renderer); // see "Content hash" below
  public static String contentHash(
    String html,
    String format,
    String renderer,
    String watermark
  );
  public class Request {
    public Id templateId;
    public String templateName;
    public Id recordId;
    public String fileName;
    public Boolean attachToRecord = true;
    public String renderer; // optional: Native | Hosted; default hosted when configured, else native
    public Id generationId; // internal: the Queued generation that ODGenerationJob completes
    public Integer attempts; // internal: hosted attempts the service already turned away (429, 503, 504)
    public Boolean startSmall; // internal: queued because its data didn't fit; see Data budget
    public String locale; // optional: de_DE, de-DE or de. Blank = the running user's locale
    public String language; // optional: de or de_DE, for {{$Language}}. Blank = the locale's language
    public String watermark; // optional: text drawn diagonally on every page, e.g. DRAFT. See "Watermark"
    public String format; // optional: PDF | DOCX (any case). Blank = the template's Output_Format__c
    public Boolean skipUnchanged; // optional, default false: generate nothing when the document is unchanged. See "Skip unchanged"
    public Id packId; // optional: a Document_Pack__c instead of a template (templateId and templateName blank). With a template: internal, the pack this part belongs to
    public String packName; // optional: the pack's name instead of packId; an active pack for the record's object wins
  }
  public class Result { // all fields @AuraEnabled
    public Boolean success; // true for Succeeded, Queued and Skipped
    public String status; // Succeeded | Queued | Skipped (Request.skipUnchanged) | Failed
    public String errorCode; // set when status is Failed; see the table below
    public List<String> warnings; // never null: merge and renderer warnings, and a failed email
    public Id generationId;
    public Id contentVersionId;
    public Id contentDocumentId;
    public String downloadUrl;
    public String message; // human-readable, unchanged: callers may still show it
    public Integer durationMs;
    public List<Id> contentDocumentIds; // packs only: every part's file, in pack order
    public List<Result> parts; // packs only: one result per part, in pack order
  }
}
```

`status`, `errorCode` and `warnings` are for programs (Flow decisions, REST clients, Agentforce planners); `message` stays the readable summary. Error codes (constants `ODGenerationService.ERR_*`) and where they are set:

| `errorCode`             | Step               | Meaning                                                                                                                                           | Caller should    |
| ----------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `INVALID_REQUEST`       | `resolveTemplates` | No template name or Id, or no record Id; from `retry`, a generation that can't be retried                                                         | fix the request  |
| `INVALID_LOCALE`        | `resolveTemplates` | `locale` unsupported or malformed, or `language` malformed                                                                                        | fix the request  |
| `TEMPLATE_NOT_FOUND`    | `resolveTemplates` | No template with that name or Id that the user can see                                                                                            | fix the request  |
| `TEMPLATE_NO_ACCESS`    | `resolveTemplates` | The template needs a custom permission the user lacks (`Required_Permission__c`), or the user has no Open Documents permission set                | grant access     |
| `TEMPLATE_INACTIVE`     | `resolveTemplates` | The template is not active                                                                                                                        | fix the setup    |
| `NO_PUBLISHED_VERSION`  | `resolveTemplates` | The template has no published version                                                                                                             | fix the setup    |
| `WRONG_OBJECT`          | `resolveTemplates` | The record is not of the template's root object                                                                                                   | fix the request  |
| `HOSTED_NOT_CONFIGURED` | `resolveTemplates` | The hosted renderer was asked for but is not set up                                                                                               | fix the setup    |
| `MERGE_FAILED`          | `mergeAll`         | The template could not be merged: it has errors, or its version or object could not be read                                                       | fix the template |
| `RECORD_NOT_FOUND`      | `mergeAll`         | The record does not exist or the user can't read it                                                                                               | fix the request  |
| `DATA_TOO_LARGE`        | `mergeAll`         | In an asynchronous transaction, one record's data needs more rows, memory or queries than the transaction allows; see [Data budget](#data-budget) | fix the template |
| `RENDER_FAILED`         | `renderAll`        | The renderer failed (for the hosted renderer, often temporary)                                                                                    | try again later  |
| `SAVE_FAILED`           | `saveAll`          | The file could not be saved                                                                                                                       | try again later  |
| `QUEUE_FAILED`          | `queueRemainder`   | Work beyond the transaction budget could not be queued (no background job could be started)                                                       | try again later  |
| `PDF_NEEDS_RENDERER`    | `resolveTemplates` | A PDF was asked for from a Word template; see [Word templates](#word-templates)                                                                   | ask for DOCX     |

**Content hash.** Each `Succeeded` generation from `ODGenerationService` stores `Document_Generation__c.Content_Hash__c` (Text 64): `contentHash(html, format, renderer, watermark)`, the lower-case hex SHA-256 of `<format>\n<renderer>\n<merged HTML>`, with the output format and renderer actually used (a DOCX that the native renderer turned into a PDF hashes as `PDF`). When the request has a watermark (see [Watermark](#watermark)), the line `Watermark: <trimmed text>\n` goes before the merged HTML; a blank watermark hashes as none, so `contentHash(html, format, renderer)` is the same as passing `null`. Equal hashes mean the same merged HTML, format, renderer and watermark. The hash does not cover what the HTML only refers to: an image from Files is referenced by Id, so a new version of that file keeps the hash, and the Docify or hosted engine version is not included. A part whose body or file name pattern uses `{{$Now}}` or `{{$Today}}` (`MergeResult.timeBased`) stores none, and so do Word template generations (no merged HTML), Queued, Failed and in-browser (`ODGenerateController`) generations. `Request.skipUnchanged` reads the hash.

**Skip unchanged.** With `Request.skipUnchanged` true, `generateAll` compares each merged document, before it is rendered, with the record's newest `Succeeded` generation of the same template that has a file (`Output_File_Id__c` set; any version of the template; pack parts and consolidated rows are left out), read in user mode. When that generation's `Content_Hash__c` equals `contentHash` of the new merge, with the format, renderer and watermark the request would use, and its file still exists (`ContentDocument`, read in user mode: a file in the recycle bin or one the user can't see counts as gone), the request is not generated: no render, no File, no `Document_Generation__c` row, no email and no event. Its `Result` has `success` true, `status` `Skipped` (`ODGenerationService.STATUS_SKIPPED`), the `generationId`, `contentDocumentId`, `contentVersionId` (the file's latest version) and `downloadUrl` of that earlier generation, and `message` `Skipped: <file name> is unchanged since it was last generated.` `Skipped` is a result only. No `Document_Generation__c` row gets it (`Status__c` has no such value), and the earlier row is not touched: a finished generation is read-only (`Finished_Generation_Read_Only`).

- **Cost.** One query for the generations of the whole call and one for the files of the matches; none when no request asks. A skipped record costs its merge.
- **A deleted file** means the record is generated again, and the new generation is what the next run compares with.
- **Always generated:** a template whose body or file name pattern uses `{{$Now}}` or `{{$Today}}` (no hash is stored; the sample Contact Letter prints today's date, so it is never skipped), a Word template, a pack and its parts, a request with `emailTo`, a request a background job is finishing (`generationId`, which includes a record queued because its data did not fit the transaction), and a record whose newest generation with a file has no hash (one made on the Generate card) or is not among the 2,000 newest such generations of the call's records.
- **What counts as changed.** Anything in the hash: the merged HTML, the format, the renderer and the watermark. A DOCX request that the native renderer turns into a PDF is stored as `PDF` and compared as `DOCX`, so it is generated every time. What the HTML only refers to is not compared (an image file's new version keeps the hash), and neither are `fileName` and `attachToRecord`.

Queued results have `status` `Queued`, `success` true and no file Ids; the finished document is announced by a `Document_Generation_Event__e` (see [Generation events](#generation-events)) and can be read with `GET /opendocs/v1/generations/{id}`.

Bulk behaviour: one template version load and one query set per version (split into chunks only when the data doesn't fit; see [Data budget](#data-budget)), renders in order while CPU (70% of the limit), heap (60%), SOQL (the next render's queries, at most 3 for Files images through `ODFileImages.queriesFor`, plus 10 kept for saving, emailing and the caller) and callout budgets last, then saves all files and `Document_Generation__c` rows in two DML statements. Requests beyond the budget are saved as `Queued` generations (`success` true, message `Queued…`, no file yet) and finished by `ODGenerationJob` (Queueable, with a Finalizer that marks rows Failed if the job dies). Failures are logged as `Failed` generations too.

Hosted requests are also saved as `Queued` instead of `Failed` in these cases, and `renderAll` makes no further hosted callouts in that transaction (native items still render):

- **Uncommitted work.** The transaction already has pending DML (`Limits.getDmlStatements() > 0`, as in an after-save record-triggered Flow, a trigger, or a screen Flow that created records first), runs in a trigger, or the callout throws Salesforce's uncommitted-work or callout-from-trigger `CalloutException`. Message: `Queued: the hosted renderer can't be called after a record change in the same transaction, so the document will be generated in the background.` The job runs without delay and the attempt does not count.
- **Callout time used.** Salesforce allows 120 seconds of callouts per transaction in total, and in asynchronous Apex it may hold a `429` callout until `Retry-After` itself (seen in a scratch org: 52 to 60 seconds inside one callout). After 60 seconds of hosted callouts (`ODGenerationService.hostedCalloutBudgetMs`), and when a callout throws `Exceeded maximum time allotted for callout`, the remaining hosted items are queued with `Queued: this transaction has used most of its callout time, so the document will be generated in the background.` No delay, and the attempt does not count. The first hosted item of a transaction always gets its callout. When that first callout itself throws `Exceeded maximum time allotted for callout`, the service did not answer in time: it counts as a busy answer with status `timed out` (one attempt, 1-minute delay, see below), so the attempt cap and the delay still apply.
- **Service busy.** The service answers `429`, `503` or `504` (`ODHostedRenderer.RetryableException`, with `statusCode` and `retryAfterSeconds` from `Retry-After` in seconds). `Document_Generation__c.Attempts__c` (Number(3,0)) counts these answers. `ODGenerationJob` is enqueued with `AsyncOptions.MinimumQueueableDelayInMinutes` set to `Retry-After` rounded up to whole minutes (1 minute when the header is missing, at most 10). Message: `Queued: the hosted renderer is busy (<status>), so the document will be generated in the background in about <n> minute(s).` On the 5th busy answer (`ODGenerationService.MAX_HOSTED_ATTEMPTS`) the row is `Failed` with `The hosted renderer was busy (<status>) on 5 attempts…`. Other statuses (`400`, `500`, …) and an unreachable service still fail at once.

Each `generateAll` call enqueues at most one `ODGenerationJob`; when several queued items carry a delay, the job takes the longest. Two calls in one asynchronous transaction (for example two Generate Document actions in one Flow run inside a Queueable) would try to enqueue two jobs, and Salesforce allows one there: the second call's queued items are then marked `Failed` with `Too many documents for one transaction…`.

Renderers implement `ODRenderer { Blob render(ODMergeService.MergeResult merged); String name(); }`. `ODHostedRenderer` sends `POST callout:<Named_Credential__c>/v1/render` with JSON `{ html, pageSize, orientation, marginMm, fileName, format }` and expects `200 application/pdf` (optional `X-Page-Count` header), or an error status with `{ "error": "…" }`. Before the callout it inlines Salesforce Files images (`/sfc/servlet.shepherd/version|document/download/<id>`) as data URIs through `ODFileImages`, because the service has no Salesforce session. The total image budget keeps the JSON body under the service's default `OD_MAX_BODY_BYTES` (10 MiB) and the Apex callout size limit (6 MB synchronous, 12 MB asynchronous), and inside the remaining Apex heap. `429`, `503` and `504` raise `ODHostedRenderer.RetryableException` (a subclass of `ODException`), and so do the uncommitted-work, callout-from-trigger and callout-time `CalloutException`s (`pendingWork` or `calloutTimeUsed` set); every other non-200 status and any other `CalloutException` raise `ODException`.

`ODFileImages.inline(String html, List<String> warnings, Integer maxBytes)` (used by `ODHostedRenderer`; the native renderer keeps Files URLs, which `Blob.toPdf` loads itself) reads the referenced `ContentVersion` rows in user mode (a ContentDocument Id uses its latest version) and replaces each reference with `data:<mime>;base64,…`. It inlines PNG, JPEG, GIF and BMP files, at most `ODFileImages.MAX_FILES` (20) per document and at most `maxBytes` in total (also capped by the remaining heap). Every Files image that is left out adds a warning that names the file and the reason: not found or not accessible, not a supported image type, too large, or over the count limit. It reads version links and document links in two queries, because one query with an OR across them returns only Files the user owns.

Server-side generation uses the hosted renderer when `Document_Settings__mdt.Hosted_Renderer_Enabled__c` and its Named Credential are set, otherwise the native renderer (`ODNativeRenderer`, `Blob.toPdf` / Visualforce `renderAs="pdf"`).

### Automation entry points

- `ODGenerateDocumentAction` — `@InvocableMethod(label='Generate Document' category='Open Documents')`, with descriptions on every variable written for Agentforce (an agent action can call it directly). Inputs: `templateName` or `templateId` (or `packName` or `packId` for a pack, see [Packs from Flow, REST and Agentforce](#packs-from-flow-rest-and-agentforce); both a pack and a template is `INVALID_REQUEST`, `Give a template or a pack, not both.`), `recordId`, optional `fileName`, `locale`, `language`, `watermark` and `format` (`PDF` or `DOCX`, passed to `Request.format`; blank uses the template's output format). For a Word template `DOCX` needs no renderer; `PDF` needs the hosted renderer and otherwise fails with `errorCode` `PDF_NEEDS_RENDERER` (see [Word templates](#word-templates)). Outputs: `success`, `status`, `errorCode`, `warnings` (`List<String>`), `contentDocumentId`, `contentDocumentIds` (`List<Id>`: a pack's files in order; for a template its one file, or empty), `contentVersionId`, `downloadUrl`, `generationId`, `message`, `emailed` (the first four as in `ODGenerationService.Result`). These are enough to hand the file to an e-signature package from Flow (see [recipes.md](recipes.md)).
- `ODEmailDocumentAction` — `@InvocableMethod(label='Email Generated Document' category='Open Documents')` for Flow: emails the file of an existing generation, so a flow can generate first and email later (for example after an approval). Inputs: `generationId` (required, from Generate Document's output or a Get Records on `Document_Generation__c`), `emailTo` (required), optional `emailCc`, `emailBcc`, `emailSubject`, `emailBody`. A blank subject or body uses the template's Email Subject and Email Body merged with the generation's record (one query set per template version), then the same fallbacks as `ODEmailService`; pack generations use the fallbacks. Outputs: `success`, `message`, `recipients`. Reads the generation and its latest file in user mode; a generation with no file yet (Prepared, Queued, Running or Failed) returns `success` false with a readable message. All requests go out in one `ODEmailService.sendAll` call, which logs `Emailed_To__c` and `Emailed_At__c` on the generation.
- `ODFindTemplatesAction` — `@InvocableMethod(label='Find Document Templates')` for Agentforce: returns active templates for an object that the running user may use. Outputs: `templateNames` (alphabetical), `templateIds`, `templateTypes` (`HTML` or `Word`) and `outputFormats` (`PDF` or `DOCX`, the template's default format), all in the same order, `count`, and `summary` (one line per template: `<name> [<type>, <format>]: <description>`), so an agent can pick a template that produces what it needs.
- `ODFindRecordsAction` — `@InvocableMethod(label='Find Records by Name' category='Open Documents')` for Agentforce and Flow. Inputs: `objectApiName`, `searchText`, optional `limitSize` (default 5, max 20). Outputs: `matches` (`[ { recordId, name, objectApiName } ]`, sorted by name), `recordIds`, `message`. Searches the object's name field (plus `Subject` when the name is an auto-number, as on Case) with `LIKE` in user mode; wildcards in the search text match literally. Requests for one object share queries (20 search texts per query). When Shield Platform Encryption covers the name field or `Subject` (`DescribeFieldResult.isEncrypted()`), it searches with SOSL in user mode through `ODRecordSearch` (`IN NAME FIELDS`, or `IN ALL FIELDS` on Case), keeps the rows whose name or subject contains the text, and sorts by name in Apex; there SOSL matches whole words and word beginnings, so a text in the middle of a word is not found. SOSL allows 20 queries per transaction, shared by every encrypted object in one call: each object gets a share of the queries left in proportion to its distinct texts (at least one while any are left), and puts more than 20 texts in each query when its share needs it. When no SOSL query is left for an object, its requests get a "Too many searches" message and no matches.
- `ODDescribeFieldsAction` — `@InvocableMethod(label='Describe Fields for Template' category='Open Documents')` for Agentforce and Flow. Inputs: `objectPath` (required; an object or a path as `describeFields` accepts, for example `Opportunity.Account`), optional `searchText`. Outputs: `success`, `fieldList`, `message`. `fieldList` is the [`ODDescribeRest`](#automation-entry-points) compact describe (`ODDescribeRest.compact`, with child relationships, no labels) as text: `Object: <o>`, `Merge prefix: <p>` (only when not empty), then `Fields: Name:string, …`, `Lookups: Account -> Account, …` and `Child relationships: OpportunityLineItems -> OpportunityLineItem, …`, each list sorted. Only fields and child objects the running user can read. An unknown object, one the user can't read, or a segment that is not a relationship gives `success` false and the reason in `message`. No queries.
- `ODValidateTemplateAction` — `@InvocableMethod(label='Validate Document Template' category='Open Documents')` for Agentforce and Flow: checks a template body without saving it through `ODTemplateController.lint`, like `ODTemplateLintRest`. Inputs: `html` (required), optional `css`, `rootObject` and `templateId` (field warnings use `rootObject`, or else the template's `Root_Object__c`; the template's `Preferred_Renderer__c` sets the native warnings' severity). Outputs: `valid` (`ValidationResult.valid`), `errors` (`List<String>`, `"line L, column C: message"`), `warnings` (`List<String>`, `"line L, column C [feature]: message"`, the position left out for warnings about the whole template) and `message` (`Error: …` lines, then `Warning: …` lines, or `No errors or warnings.`). A missing `html`, or a `templateId` that is not found or not visible, gives `valid` false and one error without a position. Reads all requested templates in one user-mode query.
- `ODBatchGenerate` — `Database.Batchable<Id>` + `Database.AllowsCallouts`, scope 1–100 (`ODBatchGenerate.MAX_SCOPE`; default `DEFAULT_SCOPE`, 10), one template, many records. `clampScope(scope)` applies the range. A chunk whose documents would pass 70% of the CPU limit or 60% of the heap in `ODGenerationService.renderAll` saves the rest as `Queued` rows and chains one `ODGenerationJob` for them, so a large scope of long documents slows down instead of failing. Can also build consolidated output (a ZIP and/or one combined PDF); see [Consolidated bulk output](#consolidated-bulk-output).
- `ODBatchGenerateAction` — `@InvocableMethod(label='Generate Documents in Bulk' category='Open Documents')` for Flow: starts a bulk run with `ODBulkRun.start` (one `ODBatchGenerate` job, or parallel `ODGenerationJob` slices; see [Bulk parallel jobs](#bulk-parallel-jobs)). See [Consolidated bulk output](#consolidated-bulk-output).
- `ODGenerateRest` — `@RestResource(urlMapping='/opendocs/v1/generate/*')` POST `{templateName|templateId|packName|packId, recordId, fileName?, attachToRecord?, renderer?, emailTo?, emailSubject?, emailBody?, locale?, language?, watermark?, format?}` → `Result` (nulls left out). `format` is `PDF` or `DOCX` (any case; blank: the template's output format); any other value is a 400 that names the field. A PDF from a Word template is a 422 with `errorCode` `PDF_NEEDS_RENDERER`. The template name may also be the last URL segment. A pack (`packName` or `packId`) with a template is a 400 (`Provide a template or a pack, not both.`); a pack's response is the pack `Result`, with `contentDocumentIds` and `parts`. Types are checked one field at a time and a wrong type is a 400 that names the field (`"templateName" must be a string.`): Ids are strings holding a Salesforce Id, `attachToRecord` a boolean, `renderer` `Native` or `Hosted`, `emailTo` an array of strings or one string of addresses separated by commas or semicolons, the rest strings. An unsupported `locale` or a malformed `language` is a 400. Status codes: 200 `Succeeded`, 202 `Queued`, 404 for `TEMPLATE_NOT_FOUND` and `RECORD_NOT_FOUND`, 422 for every other failure. 400 bodies are a `Result` with `errorCode` `INVALID_REQUEST` or `INVALID_LOCALE`. It stays one document per call; REST clients start bulk runs through the REST Actions API (`POST /services/data/vXX.X/actions/custom/apex/ODBatchGenerateAction`).
- `ODGenerationStatusRest` — `@RestResource(urlMapping='/opendocs/v1/generations/*')` GET `/opendocs/v1/generations/{generationId}` → 200 `{ generationId, status, renderer, durationMs, contentDocumentId, contentVersionId, downloadUrl, error, emailedTo, emailedAt }` (every key present, null when empty). `status` is the `Document_Generation__c.Status__c` value (`Prepared`, `Queued`, `Running`, `Succeeded`, `Failed`, `Cancelled`); `contentVersionId` is the file's latest version. Reads in user mode, so a row the caller can't see is a 404, like a missing one. Errors are `{ errorCode, message }`: 400 `INVALID_REQUEST` when the segment is not a `Document_Generation__c` Id, 404 `GENERATION_NOT_FOUND`.
- `ODTemplateLintRest` — `@RestResource(urlMapping='/opendocs/v1/lint')` POST `{html, css?, rootObject?, templateId?}` checks a template body without saving it, through the same code as `ODTemplateController.validate` (`ODTemplateController.lint(bodyHtml, css, template, rootObject)`): template and [helper argument](#helper-arguments) errors, [field warnings](#field-warnings), then [native renderer warnings](#native-renderer-warnings). Field warnings use `rootObject`, or else the template's `Root_Object__c`; with neither there are none. `templateId` also sets the native warnings' severity from `Preferred_Renderer__c`. Response 200, terse by default: `{ ok, e: [[line, col, "message"]], w: [[line, col, "feature", "message"]] }` (`ok` is `ValidationResult.valid`; `line` and `col` are 1-based, null for warnings about the whole template). `?verbose=1` returns the `ValidationResult` shape instead. `ODNativeCompat.Warning`'s internal source offset is `transient` and never serialised. Errors are `{ errorCode, message }`: 400 `INVALID_REQUEST` (no `html`, or a field of the wrong type, named in the message), 404 `TEMPLATE_NOT_FOUND` when `templateId` is not found or not visible. In both permission sets.
- `ODDescribeRest` — `@RestResource(urlMapping='/opendocs/v1/describe/*')` GET `/opendocs/v1/describe/{path}`, a compact field list for writing templates (Opportunity is about 2.4 KB; the sObject describe is about 99 KB). `path` is what `describeFields` accepts: `Opportunity`, `Opportunity.Account`, `Opportunity.OpportunityLineItems`; it walks the path with `ODTemplateController.describeTarget`. 200 `{ o, p?, f, r, c? }`: `o` the object the path ends on; `p` the merge-path prefix its lookups add (`Account.`), left out when empty; `f` the readable fields that are not lookups as `"ApiName:type"` (`"Amount:currency"`, type is the lower-case `Schema.DisplayType`), sorted; `r` lookups as relationship name to target object (`{ "Account": "Account" }`, polymorphic lookups map to `Name`), listed here only and not as their Id field in `f`; `c` readable, queryable child relationships as relationship name to child object (`{ "OpportunityLineItems": "OpportunityLineItem" }`). Query options: `q` keeps names containing the text (case-insensitive, in `f`, `r` and `c`); `children=false` leaves `c` out; `labels=true` adds the label as a third part in `f` (`"Amount:currency:Amount"`, split on the first two colons) and the plural label after a colon in `c`. Errors are `{ errorCode, message }`: 400 `INVALID_REQUEST` for a blank path or a `children`/`labels` value other than `true`/`false`, 404 `OBJECT_NOT_FOUND` when the object does not exist or the caller can't read it, or a segment is not a relationship.
- `ODPreviewRest` — `@RestResource(urlMapping='/opendocs/v1/preview/*')` POST `{templateId | html, css?, rootObject?, recordId, as?, maxChars?}` → 200 `{ out, w, queryMs, mergeMs }`. A dry-run merge that saves nothing (no File, no `Document_Generation__c`, no DML). `templateId` merges the template's published version, checked like generation (user mode, `Required_Permission__c`, `Active__c`); `html` (with `css` and `rootObject`, which defaults to the record's object) merges an unsaved draft like `ODMergeService.mergeDraft`. Send one of the two. `as` is `text` (default) or `html`. `text` is the body without markup: each block on its own line, list items as `- `, each table row on one line with its cells separated by tabs, entities decoded; only the first 100,000 characters of the merged body are converted (a longer body adds a warning to `w`), which keeps each regular expression within Apex's limit. `maxChars` (a whole number above 0; a larger value than 2,147,483,647 counts as that) cuts `out`; `text` defaults to 4,000 and `html` (the full merged document) is whole unless `maxChars` is given. A cut adds a warning to `w`. `w` holds the merge warnings, so a field the caller can't read merges blank with a warning naming it. Errors are `{ errorCode, message }`: 400 `INVALID_REQUEST` (the message names the field; `html` over 131,072 characters), 404 `TEMPLATE_NOT_FOUND` or `RECORD_NOT_FOUND`, 422 `TEMPLATE_NO_ACCESS`, `TEMPLATE_INACTIVE`, `NO_PUBLISHED_VERSION`, `WRONG_OBJECT` or `MERGE_FAILED` (for example template errors). In both permission sets.
- `ODRest` — public `with sharing` helpers shared by the Apex REST resources, so new resources parse and answer the same way: `parseBody(RestRequest)` (an empty body is an empty map), `textField`, `idField`, `booleanField` and `datetimeField(Map<String, Object> body, String key)` (null when missing; `datetimeField` takes an ISO 8601 string such as a `stamp`; a wrong type throws `ODRest.FieldException` whose message names the field, for example `"recordId" must be a Salesforce Id, as a string.`), `lastSegment(RestRequest)` (URL-decoded), `toId(String)` (null when not an Id), `respond(RestResponse, Integer status, Object body, Boolean suppressNulls)` and `respondError(RestResponse, Integer status, String code, String message)` (`{ errorCode, message }`). No data access.
- `ODTemplatesRest` — `@RestResource(urlMapping='/opendocs/v1/templates/*')`, through `ODTemplateController` in user mode: `listTemplates` and `getTemplate` for GET, `createTemplate`, `saveSettings` and `saveDraft` for PUT, `publishVersion` for POST. GET `/opendocs/v1/templates?object=Opportunity` (`object` optional, any case) → 200 `[{ id, name, object, active, version, locked }]` ordered by name, `version` being the active version's number (null when none). GET `/opendocs/v1/templates/{templateId or name}` (name URL-encoded, any case; among same-named templates an active one, then the most recently changed) → 200 `{ id, name, object, description, active, activeVersionId, locked, requiredPermission, canEdit, pageSize, orientation, marginMm, fileNamePattern, preferredRenderer, outputFormat, emailSubject, emailBody, emailFromAddress, versionId, versionNumber, status, stamp, html, css }`, every key present: the Draft version, or the latest version when there is no draft (`status` says which). `stamp` is that version's `SystemModstamp`, the `expectedStamp` for a later draft save. Templates whose `Required_Permission__c` the caller lacks are left out of the list and are a 404, like missing ones. Errors are `{ errorCode, message }`: 403 `NO_ACCESS` when the caller can't read templates and versions, 404 `TEMPLATE_NOT_FOUND`, 500 `READ_FAILED`.
  PUT `/opendocs/v1/templates/{templateId or name}` with `{ html, css?, rootObject?, settings?, expectedStamp? }` saves a template as Template Studio does. It finds the template as GET does; a name no template has creates one with `createTemplate(name, rootObject, null, null)` (`rootObject` is required then; on an existing template it must be left out or match `Root_Object__c`; an Id never creates one). Then `saveSettings` with `settings` (the GET's keys, such as `pageSize`, `marginMm` or `requiredPermission`, or the field names `saveSettings` takes) and `saveDraft(templateId, html, css, expectedStamp)` (`expectedStamp` is ignored for a new template). Leaving `css` out keeps the latest version's CSS. Response 201 (created) or 200 `{ templateId, versionId, stamp, lint }`: the Draft version, its new `stamp` for the next save, and `lint`, the terse form of POST `/opendocs/v1/lint` (`ODTemplateLintRest.terse(ValidationResult)`, public) for the saved body. A draft with template errors is still saved; publishing refuses it. Each request is one transaction: on any error nothing is saved. Errors: 400 `INVALID_REQUEST` (no `html`, a field of the wrong type, a missing or changed `rootObject`, or a setting `saveSettings` refuses, with its message), 403 `NO_ACCESS` when the caller can't create and edit templates and versions (`ODTemplatesRest.NO_SAVE_ACCESS_MESSAGE`; only Open Documents Admin grants that, so Open Documents User callers get 403), 403 `TEMPLATE_LOCKED` for a locked template without the Manage Locked Templates permission (`ODTemplateAccess.lockedMessage`), 404 `TEMPLATE_NOT_FOUND`, and 409 `DRAFT_CONFLICT` with the `saveDraft` message (`DRAFT_CONFLICT: <name> changed this draft at <time>.`) when `expectedStamp` is stale.
  POST `/opendocs/v1/templates/{templateId or name}/publish` with `{ expectedStamp? }` (an empty body is fine) publishes the template's Draft version with `publishVersion(versionId, expectedStamp)`, as Template Studio does: it validates, archives the previous published version, sets `Active_Version__c` and caches the query plan in `Query_Tree__c`. It finds the template as GET does. `expectedStamp` is the draft's `stamp` from GET or PUT. Response 200 `{ versionId, version, w }`: the published version, its number, and its [field warnings](#field-warnings) (which never block) in the lint endpoint's terse form `[[line, col, "feature", "message"]]`. Each request is one transaction. Errors: 400 `INVALID_REQUEST` (no template in the URL, an `expectedStamp` that is not an ISO 8601 string), 403 `NO_ACCESS` and 403 `TEMPLATE_LOCKED` as for PUT (Open Documents Admin only), 404 `TEMPLATE_NOT_FOUND`, 409 `DRAFT_CONFLICT` when `expectedStamp` is stale, 422 `NO_DRAFT` when the template has no Draft version, and 422 `TEMPLATE_ERRORS` with `e: [[line, col, "message"]]` (the template and helper argument errors, as in the lint endpoint) when the draft has errors (`message` is `ODTemplateController.PUBLISH_ERRORS`).
- `ODGrammarRest` — `@RestResource(urlMapping='/opendocs/v1/grammar')` GET `/opendocs/v1/grammar` → 200 `ODTemplateCompiler.grammar()` as compact JSON (under 4 KB, checked by a test), so clients check tags against the compiler instead of keeping their own list: `{ helpers: { name: [min, max, example?] }, blocks: ["#each", "#if", "#unless"], loopVars: ["@index", "@number", "@first", "@last"], globals: ["$Org", ...], whereOps: ["eq", ...], limits: { maxParentHops: 50, maxLoopDepth: 10, maxModelNodes: 100 } }`. `limits` are the planner's: lookups in a path (`ODQueryPlanner.MAX_PARENT_HOPS`), levels of nested loops (`MAX_LOOP_DEPTH`) and nodes in a data model (`MAX_MODEL_NODES`, for Data Models). `helpers` has every helper the compiler accepts, named as documented (`sortBy`, `addDays`; the compiler matches any case); `max` is -1 when there is no limit, and the list helpers (`where`, `sortBy`, `limit`, `groupBy`) carry the usage example their error messages show. No data access.

### `ODRecordSearch` (searches on encrypted fields)

Shield Platform Encryption fields can't be used in SOQL `LIKE` filters or `ORDER BY`. `ODRecordSearch` (public, `with sharing`) searches them with SOSL in user mode:

```apex
public static Boolean isEncrypted(Schema.DescribeFieldResult field); // isEncrypted(); tests can force true
public static List<SObject> search(String objectName, List<String> fields, List<String> texts, String scope, Integer lim);
// FIND '(word1* AND word2*) OR (…)' IN <scope> FIELDS RETURNING objectName(fields LIMIT lim); scope SCOPE_NAME or SCOPE_ALL;
// lim at most 2,000; reserved characters are escaped; a text SOSL rejects (one character) gives no rows
public static void sortBy(List<SObject> rows, String field, Boolean descending); // text ignoring case, dates and numbers by value, blanks last
```

Callers decide per field: SOQL when the field is not encrypted, `ODRecordSearch` when it is. User fields can't be encrypted, so `ODSetupController.searchUsers` keeps SOQL.

### Command palette

Ctrl/Cmd+K anywhere in Template Studio (the gallery too) or the header's **Command palette** button opens `odStudioCommands` (`LightningModal`, size small, label `Command palette`). The dialog chooses; the shell runs.

- `@api commands`: `[{ id, group, label, icon, shortcut, hint, disabled }]`, in display order. `filterCommands(commands, query)` keeps those whose label or group contains the query (case-insensitive).
- A search input (`role="combobox"`, placeholder `Search commands…`, focused on open) over a `listbox` with a heading per group. Each option shows its icon, label and shortcut; a disabled option has `aria-disabled="true"` and shows its `hint`. `aria-controls` and `aria-activedescendant` are set from code, because LWC rewrites ids written in a template.
- Up and Down move between enabled options and wrap; Enter or a click on an enabled option closes with its `id`. Escape closes with nothing and the modal returns focus. With no match: `No matching commands.`
- `studioCommands(state)` (exported by `odStudioCommands`; `state` is `{ open, readOnly, canUndo, canRedo, panelOpen, previewShown, hasDraft, hasLive, testing }`) lists the commands, and the shell's `runCommand(id)` runs one. In order: Editor: Visual editor, Edit HTML, Edit CSS, Test mode, Undo, Redo, Save now. Preview: Refresh preview (Run tests in test mode), Show or Hide side panel, Download test PDF (`odStudioPreview.downloadPdf()`; disabled while the preview is hidden). Template: Publish, Compare draft with live version, Review problems, Template settings, Version history, Import Word. Templates: Back to templates, New template. In the gallery only New template. Undo, Redo, Save now, Publish and Import Word are disabled when the template is read-only; Undo and Redo when there is nothing to undo or redo; Publish without a draft; Compare without a live version or a draft.
- A second Ctrl/Cmd+K while the palette is open does nothing.

### Publish review

Every publish in Template Studio (the header's **Publish** or Ctrl/Cmd+Shift+Enter) saves the draft, validates it and opens `odStudioPublish` (`LightningModal`, size small). The shell passes what it shows; the dialog publishes nothing itself.

- `@api` properties: `template-name`, `version-number` (the draft's), `live-version-number` (null for a first version), `changes` (`[{ label, added, removed }]` from `odStudioDiff.summarize`, HTML then CSS, against the live version; empty for a first version), `errors` and `warnings` (problem text, `odStudioProblems.warningText`), `show-activate` (the template is inactive) and `nothing-to-publish` (the draft matches the live version).
- Title `Publish version N?`, then the template name, then `This replaces version M for new documents. Previous versions stay in history.` or `This becomes the first live version.`, the change lines (`HTML · 3 lines added, 1 removed`), the problems (`Resolve errors before publishing.` under errors, `Unknown fields will render blank.` under warnings only, `Validation passed.` with none), the switch `Make available for generation` (on by default, only when `show-activate` and no errors) and `Publish note (required)`, a text input of at most `MAX_NOTE` (240) characters that must not be blank.
- Buttons: Cancel; **Review problems** when there are problems (closes with `{ action: "review" }`, and the shell opens Problems); **Publish version N** when there are no errors (closes with `{ action: "publish", note, activate }` once the note is valid). With `nothing-to-publish` the dialog says `The draft matches the live version, so there is nothing to publish.` and offers only Close. Closing any other way returns `undefined`.
- The shell then calls `publishReviewed(versionId, expectedStamp, note, makeActive)`. Success: the toast `Published` / `Version N of <name> is live.` (with field warnings, `Published with warnings` and their count). A `DRAFT_CONFLICT` shows the conflict in the status bar, as for any publish.
- History (`odStudioVersions`) shows each version's note under its date.

### `ODTemplateController` (Template Studio)

```apex
@AuraEnabled public static List<TemplateRow> listTemplates();
@AuraEnabled public static TemplateDetail getTemplate(Id templateId);           // template + latest draft + published versions
@AuraEnabled public static DraftSaveResult saveDraft(Id templateId, String bodyHtml, String css, Datetime expectedStamp); // creates or updates the Draft version; see Concurrent edits
public static Id saveDraft(Id templateId, String bodyHtml, String css);         // Apex convenience: no stamp check, returns the version Id
@AuraEnabled public static Id publish(Id versionId, Datetime expectedStamp);    // validates, sets Published, Published_Date__c and Published_By__c, archives previous, sets Active_Version__c, caches query plan
public static Id publish(Id versionId);                                         // Apex convenience: no stamp check
@AuraEnabled public static PublishResult publishVersion(Id versionId, Datetime expectedStamp); // publish, and also returns the field warnings (POST /opendocs/v1/templates/{id}/publish uses this one)
@AuraEnabled public static PublishResult publishReviewed(Id versionId, Datetime expectedStamp, String note, Boolean makeActive); // publishVersion, also storing the publish note and, when makeActive is true, setting Active__c (Template Studio's publish review uses this one)
public static PublishResult publishVersion(Id versionId);                       // Apex convenience: no stamp check
@AuraEnabled public static VersionDetail getVersion(Id versionId);              // one version's HTML and CSS, in user mode (View, Compare, Restore)
@AuraEnabled public static Id createTemplate(String name, String rootObject, String pageSize, String orientation);
@AuraEnabled public static Id duplicateTemplate(Id templateId, String name); // copy of the settings and one Draft version; see Duplicate a template
@AuraEnabled public static ValidationResult validate(String bodyHtml, String css, Id templateId); // errors and warnings with line/col; css and templateId optional
// With a templateId, field paths are also checked against the template's Root_Object__c (Field warnings).
// Apex callers without a saved template use ODTemplateLint.fieldWarnings(bodyHtml, rootObject).
public static ValidationResult lint(String bodyHtml, String css, Document_Template__c template, String rootObject); // validate's body; a non-blank rootObject replaces the template's root object (POST /opendocs/v1/lint)
@AuraEnabled(cacheable=true) public static List<FieldNode> describeFields(String objectApiName); // fields, parent relationships (lazy), child relationships (path Account.Contacts under a lookup)
public static DescribeTarget describeTarget(String objectApiName); // the walk describeFields and ODDescribeRest share: { info, prefix }; throws ODException
// objectApiName may be a path: 'Opportunity.Account.Owner' (lookups add a prefix to `path`: Account.Owner.Email) or
// 'Opportunity.OpportunityLineItems' (a child relationship starts a loop context: paths restart, e.g. Quantity).
// Polymorphic lookups (Case.Owner) have referenceTo 'Name'.
@AuraEnabled(cacheable=true) public static List<RecordOption> searchRecords(String objectApiName, String term); // for the preview record picker; a blank term lists the user's most recently viewed records first (the `RecentlyViewed` list, for objects with LastViewedDate; no sort of the whole object), then the most recently changed; an encrypted name field is searched with SOSL (ODRecordSearch), most recently changed first
// A term that is a record Id of objectApiName returns that record (the picker uses it to restore the remembered record).
@AuraEnabled public static ODMergeService.MergeResult previewDraft(String bodyHtml, String css, String rootObject, Id recordId, String plan);
// plan: MergeResult.plan from the previous preview of this draft, or null. Reused while the root object and field paths are unchanged and the plan reported no field warnings (ODMergeService.mergeDraft).
// Merges with the default page settings (A4, portrait, 20 mm); the preview passes the template's page settings to the engine.
// odStudioPreview calls it again only when the body, record or root object changed since the last merge (or on Refresh):
// after a CSS or page setting edit it rebuilds html from the last result's pageHead and merged body (mergedDocument.js).
@AuraEnabled public static ODStudioTestRun.Result testDraft(String bodyHtml, String css, String rootObject, Id recordId, String plan);
// Test mode: previewDraft for one test record, plus the limits it used and the branches it took. See Template Studio test mode.
@AuraEnabled public static void saveSettings(Id templateId, Map<String, Object> settings);  // Name, Description__c, Page_Size__c, Orientation__c, Margin_mm__c, File_Name_Pattern__c, Preferred_Renderer__c, Active__c, Locked__c, Required_Permission__c
@AuraEnabled public static Id saveThumbnail(Id templateId, String base64Png);   // stores the first-page image for the gallery; see Template thumbnails
@AuraEnabled(cacheable=true) public static List<ObjectOption> listObjects();      // queryable, non-setup objects the user can read: { apiName, label }, sorted by label
@AuraEnabled public static Id saveSourceDocx(Id versionId, String fileName, String base64Docx); // the Word file of a Draft version (3 MB at most); see Word templates
@AuraEnabled public static List<ODDocxLint.Finding> validateWord(Id versionId);  // Word templates only; see Word templates
```

For a Word template (`Template_Type__c` `Word`; see [Word templates](#word-templates)) these behave differently. Locked templates and Draft-only rules apply as for HTML templates.

- `saveDraft` creates or updates the Draft version as usual but ignores `bodyHtml` and `css`: a new draft has neither, and an existing draft keeps what it had.
- `saveSourceDocx` stores the file as for an HTML template, after `ODDocxPackage.open` and `check()`: a file that is not a Word document is refused with the `open` message, and a file with an `error` problem with `The Word file can't be used as a template. <problem messages>`. Nothing is saved then.
- `validateWord(versionId)` returns `ODDocxLint.validateFile(<the version's Word file>, Root_Object__c)` (empty when the file is valid). Errors: version not found or not visible, `ODTemplateController.NOT_WORD_TEMPLATE` (`This is not a Word template.`), and `ODTemplateController.NO_WORD_FILE` (`This version has no Word file. Upload the Word template first.`) when `Source_Docx_Id__c` is blank or its File can't be read.
- `publish` and `publishVersion` refuse with `NO_WORD_FILE` when there is no file, and with `PUBLISH_ERRORS` followed by up to five `ODDocxLint.describe` lines when `validateFile` has an `error` finding. Otherwise they publish as for HTML and store `Query_Tree__c` from the file's field paths (`ODDocxMerge.fieldPaths`) and the file name pattern. `PublishResult.warnings` are the warning and info findings as `ODNativeCompat.Warning` with `feature` the finding's code, `message` `ODDocxLint.describe(finding)`, `source` `docx` (`ODTemplateController.WORD_SOURCE`) and `severity` the finding's (`warning`, or `info` for `MERGEFIELD_CONVERTED`), without line or column.

Visual mode (`odStudioVisualEditor`, `visualHtml.js` `toVisualFragment`) sanitises template HTML (the source text, then the parsed tree) before it enters the page: it drops `script`, `iframe`, `frame`, `frameset`, `object`, `embed`, `applet`, `base`, `link`, `meta`, `form` and `noscript` elements, every `on*` and `srcdoc` attribute, and attributes whose value is a `javascript:`, `vbscript:` or non-image `data:` URL, keeps `<style>` blocks and merge-tag chips, and shows a warning when anything was dropped (an edit in Visual mode then saves the template without it); Code mode shows the stored HTML unchanged.

Visual mode keeps the template's own line breaks and indentation. Blocks it adds (toolbar and field picker inserts, paragraphs made with Enter) start on their own line, indented two spaces per level, with `{{#each}}` tags between table rows on lines of their own (`breakBlockLines`). Enter in text directly inside a styled wrapper div (`<div class="doc" style="...">`) adds a `<p>` inside that div instead of splitting it into a copy, and Enter at the end of a single-line styled div inside such a wrapper (`<div class="note muted">`) adds a `<p>` after it (`paragraphInWrapper`); Shift+Enter still adds a line break. Line breaks already in the template are kept as they are. These edits change the DOM directly; the Studio's own undo (`odStudioHistory`) takes them back, as with toolbar inserts.

Shapes (all `@AuraEnabled` fields):

- `TemplateRow`: `id, name, rootObject, description, active, activeVersionNumber, lastModified, locked, canEdit, requiredPermission, hasDraft, draftVersionNumber, lastEdited, lastEditedByName, lastEditedById, outputFormat, pageSize, orientation, thumbnailVersionId`
  - `lastModified` is the template record's `LastModifiedDate`. `lastEdited` is the later of that and the latest version's `LastModifiedDate` (a draft save moves it), and `lastEditedByName` and `lastEditedById` are who made that edit.
  - `hasDraft` is true when the latest version (highest `Version_Number__c`) is a Draft, as in `saveDraft`; `draftVersionNumber` is its number, otherwise null.
  - `outputFormat` is `PDF` or `DOCX`; `pageSize` and `orientation` are the stored values.
  - `thumbnailVersionId` is the ContentVersion Id of the first-page image (see Template thumbnails), or null.
  - One query in user mode (the latest version comes from a subquery). Fields the user can't read are left out of it: the matching properties are null, and without read access to the version `Status__c` and `Version_Number__c`, `hasDraft` is false and `lastEdited` is the template's own.
- `TemplateDetail`: `template` (all `Document_Template__c` fields above, as a map or inner class, plus `locked`, `requiredPermission`, `canEdit` and `canManageLocked`; see Template access control, `thumbnailVersionId`; see Template thumbnails, and `templateType`, `HTML` or `Word`; see [Word templates](#word-templates)), `draft` (`id, versionNumber, bodyHtml, css, stamp, lastModifiedByName`; when there is no Draft version, the latest version's `bodyHtml`, `css`, `stamp` and `lastModifiedByName` with `id` null, so the editor always opens on the current content; null only for a template with no versions), `versions` (list of `id, versionNumber, status, publishedDate`)
- `DraftSaveResult`: `id, versionNumber, stamp` (the saved Draft version and its new `SystemModstamp`, to send as the next `expectedStamp`)
- `VersionDetail`: `id, versionNumber, status, bodyHtml, css, publishedDate, lastModifiedByName`
- `FieldNode`: `apiName, label, type` (`string`, `currency`, `date`, `reference`, `child`, …), `path` (full merge path), `referenceTo` (object for lookups), `relationshipName` (lookups and children), `isChild`
- `ValidationResult`: `valid`, `errors` (`message, line, column`: template errors, then [helper argument](#helper-arguments) errors), `warnings` (list of `ODNativeCompat.Warning`: `message, line, column, source, feature, severity, count`; [field warnings](#field-warnings) first, then [native renderer warnings](#native-renderer-warnings))
- `PublishResult`: `versionId`, `warnings` (list of `ODNativeCompat.Warning`, the [field warnings](#field-warnings) of the published body and file name pattern)
- `RecordOption`: `id, name`
- `TemplateOption`: `id, name, description, preferredRenderer, pageSize, orientation, outputFormat` (`PDF` or `DOCX`; the Generate card's default format), `templateType` (`HTML` or `Word`; see [Word templates](#word-templates))
- `PrepareResult`: `generationId`, `merge` (`MergeResult`); or, for a record too large for a click, `generationId` null, `background` true and `message` (see [Data budget](#data-budget))
- `CompleteResult`: `generationId, contentVersionId, contentDocumentId, durationMs`, `fileName` (set by `generateWord` only; null from the other methods), `status` and `message` (set by `generateInBackground` only: `Queued` or `Succeeded`, and the service's message)
- `GenerationRow`: `id, name, templateName, renderer, status, durationMs, createdDate, createdByName, contentDocumentId, fileTitle, error`, plus `recordId, recordName` (filled in `Metrics.recent` only). `getHistory` fills `fileTitle` with the file's name (`ContentDocument.Title` plus `.` and `FileExtension`, unless the title already ends with it) from one user-mode query; it is null when there is no file or the user can't see it. `odGenerationHistory` uses it as the file link text, falling back to "Open file", and marks rows with `emailedTo` as "Emailed" with the `emailedAt` date (the addresses are not shown).
- `Metrics`: `orgName` (`UserInfo.getOrganizationName()`, for the odHome heading), `days` (30), `total`, `counts` (list of `CountRow`), `averageMs`, `p50Ms`, `p95Ms`, `sampled` (percentiles from the latest 10,000 rows only), `slowest` (top 5 `GenerationRow` by `durationMs`), `failedCount` (Failed generations in the window), `recent` (the 10 latest `GenerationRow` the user can see, at any date, Cancelled and Prepared left out, newest first; `recordId` is blank when `Record_Id__c` isn't an Id, and `recordName` comes from the record's name field, one user-mode query per object, blank when the user can't read the object, the field or the record), `dashboardId` (the [generations dashboard](#reports-and-dashboard), null when the user cannot see it)
- `CountRow`: `renderer`, `status` (picklist API values), `count`; one row per renderer and status pair
- `InstallResult`: `created` and `createdNames` count and list all new records, `createdBlocks` counts the blocks among them, and `skipped` lists names and reasons.
- `SampleInfo`: `name`, `rootObject`, `description`, `pageSize` (default `A4`), `orientation` (default `Portrait`), `available` (false when the root object does not exist in the org)

### Reports and dashboard

The package ships reports and a dashboard over the generation log. Folders are not shared on install; admins share them.

- Report type `Open_Documents_Generations` (Document Generations with Template): `Document_Generation__c` with its template version and template (lookups). FLS on the object's fields applies as usual.
- Reports, folder `Open_Documents`, all for the last 30 days: `OD_Generations_by_Template` (by template, then status; cancelled left out), `OD_Generations_by_Renderer` (by renderer, then status; cancelled left out), `OD_Failed_Generations` (Failed only, by template, with `Error__c`), `OD_Generation_Duration_p95` (Succeeded with a duration, in duration bands, with a cumulative share; p95 is the first band where the share reaches 95%).
- Reports have no percentile summary, so the p95 report shows a band, not a number; `getMetrics` computes the exact p95. Report averages count blank durations as 0, so only the p95 report (which leaves blanks out) shows average and maximum.
- Dashboard `OD_Generations` (Open Documents Generations), folder `Open_Documents`, runs as the user who deployed or installed it (`SpecifiedUser`), so anyone it is shared with sees the counts that user can see. The failure messages stay in the report, which runs as the viewer.

### Duplicate a template

`duplicateTemplate(templateId, name)` returns the new template's Id.

- The copy has the source's settings: `Root_Object__c`, `Description__c`, `Page_Size__c`, `Orientation__c`, `Margin_mm__c`, `File_Name_Pattern__c`, `Preferred_Renderer__c`, `Output_Format__c`, `Email_Subject__c`, `Email_Body__c`, `Email_From_Address__c` and `Required_Permission__c`, and `Template_Type__c` when the source is a content block. `Active__c` and `Locked__c` are false and `Active_Version__c` is empty, so the copy is inactive and unpublished, and a locked source gives an unlocked copy.
- `name` is trimmed and cut to 80 characters; blank gives `Copy of <source name>`.
- It creates one Draft version (number 1) with the HTML and CSS of the source's Draft, otherwise of its live version (`Active_Version__c`), otherwise of its latest version. A source with no versions gives a copy with none. Other versions, the stored Word file and published fields are not copied.
- User mode throughout: the user needs read access to the source and its versions and create access to templates and versions (Open Documents Admin). A source that is missing or not shared with the user throws `Template not found, or you don't have access to it.`; without object access, user mode refuses the query. On any error nothing is created.

### Export and import templates

Templates are records, so deploys and change sets don't move them. A template file moves them between orgs (sandbox to production, or the unlocked package to the managed one). `ODTemplateTransfer` reads and writes it; the sample templates in `odSamples` use the same entry shape and parser.

The file is one JSON object:

```json
{
  "format": "open-documents-templates",
  "formatVersion": 1,
  "exportedAt": "2026-12-19T10:00:00.000Z",
  "templates": [
    {
      "name": "Opportunity Quote",
      "templateType": "HTML",
      "rootObject": "Opportunity",
      "description": null,
      "pageSize": "A4",
      "orientation": "Portrait",
      "marginMm": 20,
      "fileNamePattern": "Quote - {{Name}}",
      "preferredRenderer": "Auto",
      "outputFormat": "PDF",
      "emailSubject": null,
      "emailBody": null,
      "bodyHtml": "<h1>{{Name}}</h1>",
      "css": "h1 { color: #0176d3; }"
    }
  ]
}
```

- Each entry holds the `Document_Template__c` settings above (`templateType` is `HTML` or `Block`) and one version's `bodyHtml` and `css`. Record Ids, `Active__c`, `Locked__c`, `Required_Permission__c` and `Email_From_Address__c` are left out: they belong to the org.
- `ODTemplateTransfer.parse(json)` also reads a bare JSON array of entries, the `odSamples` form. Samples may add `docxBase64` (a Word sample's file); exports never have it.
- `formatVersion` is 1. A file without `format` and `formatVersion`, with another `format`, or with a newer version is refused (`This file was made by a newer version of Open Documents (format version 2). Update Open Documents, then import it again.`).

`ODTemplateController.exportTemplates(List<Id> templateIds)` returns the file as a JSON string.

- Each template's body and CSS come from its live version (`Active_Version__c`), otherwise its Draft, otherwise its latest version. A template with no versions exports an empty body.
- Templates come out in the order asked, each once. Reads run in user mode and honour `Required_Permission__c`. A template that is missing or that the user can't use throws `Template not found, or you don't have access to it: <Id>`. A Word template throws `Word templates can't be exported yet: <name>`, because the Word file lives in Files.
- At most 50 templates per export (`ODTemplateTransfer.MAX_TEMPLATES`).

`ODTemplateController.importTemplates(String json)` returns an `ImportResult`.

- Every importable entry becomes a new template, active and unlocked, with one Draft version (number 1) holding its `bodyHtml` and `css`. Nothing is published and existing templates are never changed. Content blocks are created before documents.
- A name that a template the user can see already has gets the first free suffix ` (2)`, ` (3)` and so on, cut so the whole name fits in 80 characters; two entries with the same name are suffixed the same way. Content blocks are the exception: templates include blocks by name, so a block whose name another content block already has is skipped and the existing block is kept.
- An entry is skipped, with its reasons, when it has no name, no `bodyHtml`, a root object that doesn't exist in this org or that the user can't read, a `templateType` other than `HTML` or `Block`, a setting value that isn't one of its picklist's values (or a margin outside 0 to 999.9), or template errors (the compiler's first three, as `Line <n>, column <n>: <message>`). A failed insert skips the entry with the database's message; nothing of it is kept.
- Warnings, which don't stop the import: a reference to a File by Id (`068…`) in the body or CSS (the File doesn't exist in this org, so upload it again and update the reference), and an include of a content block that has no published version in this org (publish the block before the template).
- User mode throughout. A user without create access to templates and versions throws `Importing templates needs create access to templates and their versions, which the Open Documents Admin permission set grants.`; invalid JSON throws `The file is not a valid Open Documents template file.`; an empty `templates` list throws `The file has no templates.`; more than 50 entries throws.
- `ImportResult`: `created` (list of `ImportedTemplate`: `name` as created, `originalName` from the file, `templateId`, `versionId`, `warnings`), `skipped` (list of `SkippedTemplate`: `name`, `reasons`).

REST, both `POST`, errors `{ errorCode, message }`:

- `/services/apexrest/opendocs/v1/transfer/export` with `{ "templates": ["<Id or name>", …] }` → 200 with the file. A name picks the template as `GET /templates/{name}` does. 400 `INVALID_REQUEST` for a missing or empty list, a Word template or more than 50; 404 `TEMPLATE_NOT_FOUND`; 403 `NO_ACCESS` without read access to templates.
- `/services/apexrest/opendocs/v1/transfer/import` with the file as the body → 200 with the `ImportResult` (also when every entry was skipped). 400 `INVALID_FILE` for invalid JSON, a wrong or newer format, no templates or more than 50; 403 `NO_ACCESS` without create access.

The CLI wraps them as `od export` and `od import` (see [Command-line tool](#command-line-tool)). `od pull` and `od push` stay the way to edit one template as files; export and import move whole templates, in bulk, between orgs.

### Concurrent edits

Two authors (or two browser tabs) editing one template must not silently overwrite each other.

- `stamp` is the `SystemModstamp` of the latest version of the template: the Draft when there is one, otherwise the version whose content the editor opened. `getTemplate` returns it with `lastModifiedByName` (the `LastModifiedBy` user's name) on `draft`.
- `saveDraft(templateId, bodyHtml, css, expectedStamp)`: when `expectedStamp` is not null and the latest version's `SystemModstamp` differs (someone saved the draft, started a new one, or published it), nothing is saved and it throws an `AuraHandledException` (in a REST request an `ODException`, see [Apex API](#apex-api)) whose message starts with `DRAFT_CONFLICT: ` (`ODTemplateController.DRAFT_CONFLICT`), followed by `<name> changed this draft at <time>.`. A null `expectedStamp` saves unconditionally, as before.
- `publish(versionId, expectedStamp)`, `publishVersion(versionId, expectedStamp)` and `publishReviewed`: when `expectedStamp` is not null and the version's `SystemModstamp` differs, it refuses with the same `DRAFT_CONFLICT: ` error. Null publishes unconditionally.
- `SystemModstamp` has one-second precision, so two saves within the same second are not told apart.
- Template Studio sends the stamp with every save and publish and keeps the one each save returns. On a conflict it stops autosaving, reloads the template in the background and shows in the status bar, in place of the save state: "<name> saved a newer draft <relative time>. Autosave paused." (or "published a newer version", when there is no longer a draft; the server's "<name> changed this draft at <time>." while loading or when the reload fails), with **Review changes** (your draft against theirs, HTML and CSS line diffs over the canvas; changes nothing), **Keep mine** (saves the editor's content with their stamp, overwriting theirs) and **Load theirs** (replaces the editor with theirs). Publish stays disabled until one is chosen. After the Studio stores the original Word file on the draft (`saveSourceDocx` changes the version), it reloads the stamp.

### Versions: view, compare, restore

- `getVersion(versionId)` returns one version's `VersionDetail` in user mode. A version that is missing or that the user cannot read throws `Version not found, or you don't have access to it.`
- The Template Studio History panel (`odStudioVersions`; `odTemplateStudio` loads and caches versions, `odStudioVersionPanel` views, compares and restores them) lists every version with **View** (read-only HTML and CSS), **Compare** (with the current draft, meaning the editor's content, or with the live version) and **Restore as draft** (not on the draft itself).
- View and Compare open in `odStudioDiff`. Compare shows a line diff of the HTML and of the CSS from `odUtils.diffLines(oldText, newText)`: a list of `{ type: "same" | "add" | "del", text, oldLine, newLine }` (1-based line numbers; `oldLine` null for `add`, `newLine` null for `del`). It is a longest-common-subsequence diff after trimming the common start and end, with no third-party library; when the changed middle is too large (over 4,000,000 line pairs) it reports the middle as deleted then added.
- `odStudioDiff` exports `summarize(oldText, newText)`, returning `{ added, removed }` line counts, and `diffDisplayRows(rows, context)`, which collapses unchanged runs to one gap row and keeps `DIFF_CONTEXT` (3) lines next to each change.
- Restore as draft copies the version's HTML and CSS into the draft through `saveDraft` (with the stamp), so history stays linear: publishing it creates a new version number. When there is a draft or unsaved changes, the Studio asks for confirmation first.

### Native renderer warnings

`ODTemplateController.validate` reports constructs the native renderer (`Blob.toPdf`, CSS 2.1) cannot draw. They are warnings, never errors: saving and publishing still work, and the in-browser and hosted renderers draw them. `ODNativeCompat.check(bodyHtml, css, severity)` does the scan.

`ODNativeCompat.Warning` fields (all `@AuraEnabled`):

- `message`: what the native renderer does and what to use instead.
- `line`, `column`: 1-based position of the first occurrence, in the template HTML or the CSS. Null for warnings about the whole template (length).
- `source`: `html` (the template body, including `style` attributes and `<style>` blocks) or `css` (the template's CSS field).
- `feature`: stable key, one of the table below, or `size` (body over 131,072 characters).
- `severity`: `warning`, or `info` when the template is unlikely to reach the native renderer (below).
- `count`: occurrences in that source. Each feature is reported once per source, at its first occurrence.

Only CSS is scanned: `style="…"` attributes and `<style>` blocks in the body, and the CSS field. Text, HTML comments, merge-tag comments and CSS comments are skipped. Each feature below was checked against `Blob.toPdf` in a Developer Edition scratch org (December 2026); the native renderer ignored the declaration or selector.

| `feature`       | Detected                                                                            | Native result                                    |
| --------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flexbox`       | `display: flex`, `inline-flex` (also `-webkit-` / `-ms-` prefixed)                  | Items stack as blocks                            |
| `grid`          | `display: grid`, `inline-grid`                                                      | Items stack as blocks                            |
| `css-variables` | `var(--…)`, custom property declarations `--name: …`                                | Declaration dropped                              |
| `css-math`      | `calc()`, `min()`, `max()`, `clamp()`                                               | Declaration dropped                              |
| `units`         | `rem`, `vh`, `vw`, `vmin`, `vmax`                                                   | Declaration dropped                              |
| `alpha-colour`  | `rgba()`, `hsl()`, `hsla()`, 8-digit hex colours                                    | Declaration dropped (`rgb()` and `#rrggbb` work) |
| `gradient`      | `linear-gradient()`, `radial-gradient()`, `conic-gradient()` and `repeating-` forms | No background                                    |
| `transform`     | `transform` (also prefixed)                                                         | Not rotated, scaled or moved                     |
| `shadow`        | `box-shadow`, `text-shadow`                                                         | No shadow                                        |
| `opacity`       | `opacity`                                                                           | Fully opaque                                     |
| `filter`        | `filter`                                                                            | No filter                                        |
| `border-radius` | `border-radius` and the four corner properties                                      | Square corners                                   |
| `multi-column`  | `columns`, `column-count`, `column-width`                                           | One column                                       |
| `css3-selector` | `:nth-child()`, `:nth-of-type()`, `:first-of-type`, `:last-child`, `:not()`         | Rule never matches (`:first-child` and `+` work) |
| `qr`, `barcode` | `{{qr …}}`, `{{barcode …}}` (located at the helper name)                            | Left out, with a warning at generation           |
| `chart`         | `{{chart …}}` (located at the helper name); always severity `warning`               | Shown as a table, with a warning at generation   |

Severity and `Preferred_Renderer__c`: **Decided** (December 2026): warnings are downgraded, never suppressed, because no setting rules native out completely (the Generate button falls back to native when the in-browser engine fails, and a request can ask for `Native`). `severity` is `warning` when server-side generation would use native by default, that is when `Preferred_Renderer__c` is `Native` or the hosted renderer is not configured (`ODSettings.hostedRendererConfigured()`). Otherwise (`Auto`, `In_Browser` or `Hosted` with a hosted renderer configured) it is `info`. Exception: `chart` is always `warning`, because the hosted renderer shows charts as tables too. Without a `templateId`, the template is treated as `Auto`.

Template Studio shows the warnings under the editor tabs; HTML warnings also appear under the Code editor and CSS warnings under the CSS editor, and each located warning jumps to its line and column. `info` warnings use the info icon and say the template normally renders elsewhere.

### Field warnings

`ODTemplateLint.fieldWarnings(String bodyHtml, String rootObject)` runs `ODQueryPlanner.plan` on the field paths of the body and maps each `Plan.pathWarnings` entry back to the tags that use it, through the source offsets that `ODTemplateCompiler` records on every `Node` (the tag's `{{`) and `Expr` (the first character of the path, literal or helper call). `Template.collectFieldUses()` lists each use: context key, path and offset, or a loop use for a child list (`#each`, the list of `sum`, `count` and the list helpers).

- One warning per tag that uses the path, at the path itself: `{{Acount.Name}}` at the `A`, a quoted field name of `sum` or `where` at its opening quote, a loop at the start of its path (`{{#each Account.Contactz}}` at the `A`). `../` paths are matched in the context they resolve to.
- `feature` is `field` (a field or lookup that doesn't exist, more than 50 lookups, a part of an address that doesn't exist) or `relationship` (not a child relationship, a context that ends on a lookup, a polymorphic lookup or more than 50 lookups before a list, loops nested more than ten levels). A loop under a loop that already has a `relationship` warning for the same problem (the same message, or the outer loop is already too deep) is not reported again; a list on a looked-up record (`Account.Contactz`) keeps its own warning even when `{{#each Account}}` has one.
- `source` is `html`, `severity` is always `warning` (blank output affects every renderer), `count` is 1.
- A warning the planner raises for no tag of the body (for example from the file name pattern at publish) has no line or column. A root object that doesn't exist gives one such warning.
- They are warnings: saving and publishing still work. `publishVersion` returns them in `PublishResult.warnings`. Template Studio validates before publishing and lists them in the publish review (`odStudioPublish`); Cancel leaves the template unpublished.

## Lightning web components

| Component                  | Target                                    | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `odDocify`                 | Service module (no template)              | Loads the Docify WebAssembly engine and renders HTML to PDF / SVG pages. See below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `odGenerateDocument`       | Record page, quick action (screen)        | Pick template, preview first page, generate, save to Files, download; one status line, step timings under Details. The record page card (`variant="card"`) lists the latest documents under Generate (`odRecentDocuments`). The shipped `OD_*_Record_Page` flexipages put the card at the top of the sidebar and do not add `odGenerationHistory`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `odRecentDocuments`        | Inside `odGenerateDocument` (card)        | The 3 latest generations for `record-id` (`getHistory`): status icon, file title linked to the file preview (template name and status when there is no file), relative time, Emailed icon; **View all** opens `odGenerationHistory` as a page. `@api refresh()`; also refreshes on any `RefreshEvent`. Hidden while the email composer is open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `odGenerateDocumentFlow`   | Screen flow (`lightning__FlowScreen`)     | Wraps `odGenerateDocument` for screen flows: preset template and format, auto-generate, file Ids as flow outputs. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `odBulkGenerate`           | URL (list view button)                    | Generate one template for the records selected in a list view; batch progress and failures                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `odTemplateStudio`         | App page / tab                            | Gallery without `c__templateId`; with it, a full-height workspace (`--od-workspace-height`, the viewport below its top edge): `odStudioHeader`, then `odStudioRail` (Fields and Blocks; closed to an icon strip, remembered in this browser), the canvas (Visual, or Code with HTML and CSS tabs) and `odStudioRightPanel` (Preview, Details, History; hidden from the header's Preview toggle, the panel's hide button or Ctrl/Cmd+\\, resized with `odStudioSplitter` or the panel's layout menu, or focused alone; open and width are remembered in `localStorage` under `od.studio.panel`), each scrolling on its own, then `odStudioStatusBar`; Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y pressed in the Visual, HTML or CSS editor undo and redo with `odStudioHistory` instead of the browser (elsewhere they are left alone); History's View and Compare open over the canvas; publish |
| `odStudioVersions`         | Inside `odTemplateStudio`                 | History panel list. Takes `versions`, `draft-id`, `draft-version-number`, `active-version-id`, `read-only`, `busy`; fires `view`, `compare` (`{ versionId, target }`) and `restore` (`{ versionId }`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `odStudioDiff`             | Inside `odTemplateStudio`                 | Version View and Compare, shown over the canvas under a **Back to editing** bar. Takes `title`, `loading`, `error`, and either `sources` (`[{ label, oldText, newText }]`, shown as line diffs) or `view` (`{ bodyHtml, css }`, shown read-only); fires `close`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `odStudioGallery`          | Inside the Template Studio                | Every template as its first page in a grid (`odStudioTemplateCard`), with search and New template. Loads `listTemplates`; `@api refresh()`, `@api focus()`; fires `open` (`{ id }`). See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `odStudioTemplateCard`     | Inside the Template Studio gallery        | One template as its first page: a sheet at the page size and orientation (thumbnail or placeholder), then name, object, state and last edit. Takes `row`; fires `open` (`{ id }`). See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `odStudioWordImport`       | Inside `odTemplateStudio`                 | Import Word button and file input. Takes `root-object`, `disabled`, `buttonless` (no button or help text; another control calls `@api choose()` to open the file picker, which does nothing while disabled); `@api importFile(file)` lets other entry points pass a File. Opens `odStudioWordImportReview` and fires `import` with the detail it closes with (see [Word import](#word-import))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `odStudioHeader`           | Inside `odTemplateStudio`                 | Studio header, one row: **Templates** (back), the name (`h2`) with a template menu (Template settings, Version history, Import Word…), the object, one state chip, the Visual / Code switch, Test (placeholder, `aria-disabled`), Refresh preview, Version history, Preview (toggle) and Publish. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `odStudioWordImportReview` | `LightningModal`                          | Word import review: converts the File, lists conversion notes, maps merge fields. Closes with the `import` detail, or undefined when cancelled                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `odGenerationHistory`      | Record page, URL                          | Generated documents for the record: file name link, Emailed marker, renderer and duration. As a page: `/lightning/cmp/c__odGenerationHistory?c__recordId=<id>` (View all on the Generate card)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `odHome`                   | App page (Open Documents home)            | Setup card (`odSetupWizard`, the only setup checklist), the Activity card (tiles Documents, Failed (a link to the `Failed` generation log list view) and Median time from `Metrics`; the 10 `Metrics.recent` rows with status icon, template, record link, user, when and file link; Average, p95, By renderer, By status and Slowest 5 behind a Performance details disclosure, closed by default; with no recent rows, an empty state that points to the Generate Document action), links to Template Studio and the generations dashboard (when `Metrics.dashboardId` is set). New template (`c__new=1`) with create access; Continue editing with edit access: the 5 newest templates whose `lastEditedById` is the user, so a template leaves the list once someone else edits it                                                                                                       |
| `odStudioFields`           | Service module (no template)              | Template Studio field data: loading, search and merge tag scaffolds. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `odStudioDraft`            | Service module (no template)              | Template Studio draft session for `odTemplateStudio`: autosave after 1.5 s, the draft Id and stamp, `DRAFT_CONFLICT` handling, the version cache and publish with the stamp check; Apex methods are injected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `odStudioProblems`         | Service module (no template)              | Template Studio warnings: `normalizeWarnings`, warning text, the field-warning publish prompt, `problemList` (validate errors and warnings plus the preview's merge error, each once, errors first), `problemSummary`, and the debounced `validate` call (500 ms)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `odStudioHistory`          | Service module (no template)              | Template Studio undo and redo: `StudioHistory` keeps snapshots of `{bodyHtml, css}`; typing in one field within `COALESCE_MS` (500 ms) of the last record joins one step, while inserts, restores and Word imports are steps of their own; the past and future together stay under `MAX_HISTORY_CHARS` (8 MB of characters), dropping the oldest first; reset when a template opens, reloads or closes. `firstDifference` and `lineColumnAt` place the caret after an undo                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `odStudioCommands`         | `LightningModal` from `odTemplateStudio`  | Template Studio command palette (Ctrl/Cmd+K or the header's Command palette button): one search box over the Studio's commands; see [Command palette](#command-palette)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `odStudioPublish`          | `LightningModal` from `odTemplateStudio`  | Template Studio publish review, opened by every publish (Publish, Ctrl/Cmd+Shift+Enter): what changes against the live version, problems, the Active switch and the publish note; see [Publish review](#publish-review)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `odStudioLayout`           | Service module (no template)              | Template Studio layout: `workspaceHeight` (viewport height less the workspace's document top and a 12 px gap, at least 480 px) and `fitWorkspace(element)`, which sets `--od-workspace-height`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `odStudioSplitter`         | Inside `odTemplateStudio`                 | Vertical separator before the right panel (#200): `role="separator"` with `aria-valuenow` (the panel width in px), `aria-valuemin`, `aria-valuemax` and `aria-valuetext`. Pointer drag (left widens), Left/Right (16 px), Home (narrowest), End (widest). Takes `value`, `min`, `max`, `step`, `label`; fires `resize` (`{ width, done }`, clamped; `done` false while dragging). Widths come from `odStudioLayout` (`defaultPanelWidth`, `panelBounds`: 240 px to the smaller of 60 rem and half the viewport, `PANEL_PRESETS`)                                                                                                                                                                                                                                                                                                                                                             |
| `odStudioStatusBar`        | Inside `odTemplateStudio`                 | Studio status bar: Problems (opens the problems list), the save state or the save conflict with Review changes / Keep mine / Load theirs, a `data` slot, page count, caret, page setup and version. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `odStudioTabs`             | Inside Studio components                  | Underlined tab strip (ARIA tabs, one Tab stop, Left/Right/Home/End, selection follows focus). Takes `tabs` (`[{ value, label, title }]`), `value`, `label`; fires `select` (`{ value }`); `@api focus()` focuses the selected tab. The owner shows the panel                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `odStudioRail`             | Inside `odTemplateStudio`                 | Left rail (#201): open, a head with Fields and Blocks tabs (`odStudioTabs`; Outline reserved, shown with `outline`) and a hide button, then the owner's content in the default slot (`role="tabpanel"`); closed, a 3 rem strip of icon buttons (`aria-pressed`) that open a tab. Takes `open`, `tab`, `outline`; fires `select` (`{ tab }`) and `hide`. Escape in the panel returns focus to its tab; focus moves to the strip on hide and to the tabs on open. Exports `railTabs`, `railTabOf`, `loadRailState` and `saveRailState` (`{ open, tab }` in `localStorage` under `od.studio.rail`, default open on Fields)                                                                                                                                                                                                                                                                      |
| `odStudioBlocks`           | Inside `odStudioRail`                     | The rail's Blocks tab: the snippet groups for every tag (`helpers.js`, moved from `odStudioFieldPicker`), each a disclosure with a body-size heading, the first open. Fires `insert` (`{ text, isHtml }`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `odStudioRightPanel`       | Inside `odTemplateStudio`                 | Right panel head: Preview, Details and History tabs (`odStudioTabs`), a layout menu (Focus panel / Back to split view, Narrow, Standard and Wide panel: preset widths as a single-pointer alternative to dragging) and a hide button, then the owner's content in the default slot (`role="tabpanel"`). Takes `panel` and `focused`; fires `select` (`{ panel }`), `layout` (`{ value }`: `focus`, `split`, `narrow`, `standard`, `wide`) and `hide`. Exports `PANELS` and `panelOf(value)`                                                                                                                                                                                                                                                                                                                                                                                                  |
| `odStudioVersionPanel`     | Service module (no template)              | History's View, Compare and Restore as draft for `odTemplateStudio`: `VersionPanel` (`open(versionId, mode, target)`, `showComparison(title, mine, theirs)` (two loaded contents, for the save conflict's Review changes), `close()`, `reset()`, `restore(versionId)`, `busy`; state `{ panel, restoring }`) with the Studio as host, and `panelTitle`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `odStudioTagMenu`          | Inside a Studio editor                    | Menu that opens at the caret (fields, blocks). Presentational; the editor keeps focus and drives it. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `odStudioCodeEditor`       | Inside `odTemplateStudio`, `odStudioDiff` | Monospace HTML or CSS editor. Takes `value`, `label`, `language`, `read-only`, `root-object`; fires `edit` and `caret` (`{ line, column }`, when the caret moves); `@api jumpTo(line, column)`. Problems are listed in the status bar, not in the editor. Typing `{{` in HTML opens the field menu. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

### Template Studio field data

`odStudioFields` holds the field data that the field picker and any other Template Studio part offering fields share, so they load and rank fields the same way without rendering the picker:

- `loadFields(objectPath)`: `describeFields` for an object or path (see `ODTemplateController`), loaded once per page and shared by every caller; a blank path gives `[]`, and a failed load is not kept, so the next call tries again. `clearFieldCache()` forgets every loaded list.
- `searchFields(fields, term)`: the fields whose `label`, `apiName` or `path` contains the term, ignoring case. A field where one of them starts with the term comes before one that only contains it, system fields come last, and the order is otherwise kept. A blank term keeps every field.
- `isSystemField(field)`: true for `Id`, `IsDeleted`, the created, last modified, viewed and referenced fields, `SystemModstamp` and `LastActivityDate` (takes a field or an API name).
- `tagFor(path, type)`: the tag to insert for a field type (`currency`, `date`, `percent`, `{{{…}}}` for rich text, `yesno` for a checkbox, otherwise `{{path}}`). `pickColumns(fields, objectApiName)` and `childTableHtml(relationshipName, columns)` build the `{{#each}}` table for a child relationship. `pickColumns` returns up to four columns: for `OpportunityLineItem`, `QuoteLineItem` and `OrderItem` it starts with Product (`Product2.Name`), Quantity, Unit Price and Total (`TotalPrice`), each only when the user can read its field; the rest are ranked Name, quantity, price and amount fields, other numbers, text, then dates, leaving out system fields and audit or sync timestamps (`Last…Date`, `Last…Time`, `Last…Id`, `…Modstamp`). Currency columns use `currency`, dates `date`, as `tagFor` does. `MAX_DEPTH` (4) is how many lookups deep the picker goes.

### Template Studio caret menu

`odStudioTagMenu` is the list an editor opens where the author is typing. It never takes focus: the editor keeps focus, handles the keys and drives the menu (combobox pattern).

- Properties: `items` (`{ id, label, hint, icon, group }`; ids must be unique, also after whitespace becomes `_`; `icon` is an SLDS icon name, groups show under a heading in the order they first appear, items without a group have no heading), `active-id` (the highlighted item; missing or unknown means the first; when filtering removes the active item the first becomes active), `label` (the listbox's accessible name, default `Suggestions`), `top` and `left` (viewport pixels of the caret's bottom-left corner), `anchor-height` (the caret's line height; a change to `top`, `left` or `anchor-height` alone moves the menu and re-evaluates the flip without a re-render), `loading` (shows "Loading…" instead of the options) and `empty-message` (default `No matches`).
- Placement: the menu is `position: fixed`, opens 4 px below the caret and opens above the caret line instead when it does not fit below and there is more room above (`data-placement` is `below` or `above`); it is moved left to stay inside the viewport. It appears and moves without animation. Fixed positioning is relative to the nearest transformed or filtered ancestor, so the editor must not render the menu inside one (such as a scaled page sheet).
- Driving the highlight: an editor uses either `active-id` or `moveActive`, not both. Both set the same highlight, and LWC does not pass an unchanged `active-id` again, so a bound value does not undo a `moveActive`.
- `@api` methods: `moveActive(delta)` moves the highlight in display order, wrapping at both ends, and returns the new `activeItem()`; `activeItem()` returns a copy of the active item with `optionId`, or null when nothing can be chosen. `listboxId` is the listbox's rendered id for the editor's `aria-controls`.
- Ids: the listbox has `role="listbox"`; each option has `role="option"`, `aria-selected` and an id built from `option-` and the item id (whitespace becomes `_`), stable across renders. LWC may add a suffix when it renders ids, so editors take ids from `listboxId`, `activeItem().optionId` or the event below, never build them.
- Events: `activechange` (`{ id, optionId }`) after a render that changes the active option, for `aria-activedescendant` (this reference into the menu's shadow root works under synthetic shadow only; check with a screen reader in an org when an editor adopts the menu); `choose` (`{ id, item }`) when an option is clicked. Pressing an option does not move focus out of the editor.
- The visual editor (`odStudioVisualEditor`) opens it with the fields of its `root-object` (`loadFields`, no child relationships, at most 50 after `searchFields`) when typing a `{` makes `{{` before the caret (an `insertText` input; pasting, a single `{` and a read-only editor never open it). The text after `{{` filters the list; the menu closes when the caret leaves it, it contains a brace, the editor loses focus or its content is reloaded. Up and Down move the highlight; Enter or Tab replaces the typed `{{…` with `tagFor(path, type)` through `insertSnippet`, so it becomes a chip; Escape closes the menu and keeps the text. Enter while the list is loading does nothing. The editor sets `aria-controls` and `aria-activedescendant` on its surface with `setAttribute` (a bound value would be scoped to the editor's own ids) and removes them when the menu closes.

### Template Studio visual editor chips

`odStudioVisualEditor` shows each merge tag in text as a non-editable chip, `<span class="od-tag" contenteditable="false" data-od-tag="{{…}}">`. `data-od-tag` holds the raw tag and is the only part `fromVisual` writes back, so the HTML is byte-identical whatever the chip shows.

- Simple value tags (`{{Path}}`, `{{{Path}}}`, and `currency`, `date`, `percent` or `number` of one path with literal arguments) show the field's label, with the helper in brackets: `{{date CloseDate "d MMMM yyyy"}}` shows "Close Date (date)". A lookup path adds its relationship path: "Account: Billing City". Inside `{{#each Rel}}` a path is read on the child relationship. Before the labels load, for `$`, `@` and `../` paths, inside a loop over a list helper, and for unknown paths, the chip shows the path. Class `od-tag_field`.
- Comment tags (`{{! … }}`, `{{!-- … --}}`) show "Note" (class `od-tag_note`). Other tags show their text (class `od-tag_tag`). Every chip has the raw tag in `title`.
- Labels come from `odStudioFields.loadFields` for the object path the tag ends on (`Opportunity`, `Opportunity.Account`, `Opportunity.OpportunityLineItems`), loaded when a chip first needs it.
- Properties: `root-object` (the template's root object) and `field-warnings` (located [field warnings](#field-warnings), `{ message, line, column }`, for the current value). A chip whose tag a warning points into gets class `od-tag_warning` (dotted underline) and the message before the tag in `title`.

### Template Studio code editor field menu

`odStudioCodeEditor` with `language="html"`, a `root-object` and not `read-only` opens `odStudioTagMenu` when the author types `{{` (not `{{{`). The menu lists `loadFields(rootObject)` without child relationships, filtered with `searchFields` by the text typed after `{{` (letters, digits, `_`, `.`), at most 50 at a time. It opens under the `{{`, measured with a hidden mirror of the textarea. Only typing opens it; moving the caret out of the tag, clicking elsewhere or leaving the editor closes it.

- Keys while open: Up and Down move the highlight (wrapping); Enter or Tab replace `{{`, the typed text and the rest of the tag after the caret (word characters, `.` and a closing `}}`) with `tagFor(path, type)`; Esc closes and keeps the text (a second Esc then arms the Esc-then-Tab escape). Enter or Tab with nothing to choose closes the menu and does what it does without it. Clicking an option inserts it.
- The textarea keeps focus. While the menu is open it has `aria-expanded="true"`, `aria-controls` (the listbox) and `aria-activedescendant` (the active option), set from code because LWC scopes id references written in a template; `aria-autocomplete="list"` whenever the menu can open.
- The insert goes through `document.execCommand("insertText")` where the browser supports that, and sets the value directly otherwise. Either way the editor fires `edit` once, and inside the Studio Ctrl+Z undoes it with the Studio's history (`odStudioHistory`).
- A failed field load shows "Fields couldn't load. Type {{ again to try again." and the next `{{` loads again.

### Template Studio style roles

`c/odStudioStyles` is a CSS-only module. A Studio stylesheet imports it with `@import "c/odStudioStyles";` and uses these custom properties instead of colour values; children inherit them. Each maps an SLDS 2 global styling hook to an SLDS 1 fallback, so the Studio follows the org's theme and dark mode. No hex colour belongs in an `odStudio*` or `odTemplateStudio` stylesheet.

| Role                | SLDS 2 hook                          | SLDS 1 fallback            | Used for                                           |
| ------------------- | ------------------------------------ | -------------------------- | -------------------------------------------------- |
| `--od-desk`         | `--slds-g-color-surface-container-2` | `--lwc-colorBackground`    | Recessed surface behind pages and code (diff view) |
| `--od-paper`        | `--slds-g-color-surface-1`           | `--lwc-colorBackgroundAlt` | Page sheets, panels                                |
| `--od-ink`          | `--slds-g-color-on-surface-2`        | `--lwc-colorTextDefault`   | Text                                               |
| `--od-ink-weak`     | `--slds-g-color-on-surface-1`        | `--lwc-colorTextWeak`      | Secondary text, line numbers                       |
| `--od-line`         | `--slds-g-color-border-1`            | `--lwc-colorBorder`        | Hairlines between regions                          |
| `--od-action`       | `--slds-g-color-accent-1`            | `--lwc-brandAccessible`    | Focus ring, selected state, the primary action     |
| `--od-tag`          | `--slds-g-color-accent-container-1`  | `--lwc-brandAccessible`    | Merge-field chip background                        |
| `--od-on-tag`       | `--slds-g-color-on-accent-1`         | `--lwc-colorTextInverse`   | Merge-field chip text                              |
| `--od-add`          | `--slds-g-color-success-container-1` | none (sign only)           | Added diff rows, mixed 50% with `--od-paper`       |
| `--od-del`          | `--slds-g-color-error-container-1`   | none (sign only)           | Deleted diff rows, mixed 50% with `--od-paper`     |
| `--od-shadow-page`  | `--slds-g-shadow-2`                  | `--lwc-shadowDrag`         | Page sheets only                                   |
| `--od-soft`         | `--slds-g-color-surface-container-1` | `--lwc-colorBackground`    | Recessed controls: mode switch, state chip         |
| `--od-border`       | `--slds-g-color-border-2`            | `--lwc-colorBorder`        | Control borders                                    |
| `--od-hover`        | ``--od-action` 9% on `--od-paper``   | (mixed)                    | Hover wash on buttons                              |
| `--od-focus`        | `--od-action`                        | (same)                     | Focus rings                                        |
| `--od-condition`    | `--slds-g-color-success-1`           | `--od-ink`                 | Live state, conditional content                    |
| `--od-warning-text` | `--slds-g-color-warning-1`           | `--od-ink`                 | Warning text, draft changes                        |
| `--od-error-text`   | `--slds-g-color-error-1`             | `--lwc-colorTextError`     | Error text                                         |
| `--od-radius`       | `--slds-g-radius-border-2`           | `0.25rem`                  | Control corners                                    |
| `--od-target-size`  | `1.5rem`                             | (none)                     | Smallest pointer target (WCAG 2.5.8)               |

The module also turns off transitions under `prefers-reduced-motion: reduce`. That rule is scoped to the component whose stylesheet imports the module and does not reach child components, so every Studio component imports `c/odStudioStyles` itself. Compare view line numbers use `--od-ink`, because in SLDS 1 `--od-ink-weak` is below 4.5:1 on `--od-desk` and on the added and deleted row tints.

### Template Studio header

`odStudioHeader` is presentational: it takes state and fires events, and `odTemplateStudio` acts on them.

- Takes `template-name`, `object-name`, `live-version` (number of the active version, or null), `has-draft`, `active`, `locked`, `read-only`, `ready` (false while loading), `save-state` (the `data-save-state` values; it sets the chip and Publish), `mode` (`visual`, `code` or `test`), `preview-open` (the side panel is open on Preview), `publishing`, `import-disabled`.
- Fires `back`, `mode` (`{ mode }`), `preview` (`{ open }`), `refresh`, `history`, `settings`, `importword`, `publish` and `commands` (the **Command palette** button, `.od-commands`, title `Command palette (Ctrl+K)`). None bubble. `@api focusBack()` focuses **Templates**; `@api focusPreview()` focuses **Preview** (after the side panel is hidden).
- The state chip is one of: Not published; Live vN; Draft changes · vN live (a draft or unsaved edits exist); Inactive · vN or Inactive · draft changes. A locked template adds `Locked ·` and a lock icon. Its `title` and assistive text give the full sentence, such as "Users get version 2. Your draft has changes that are not published."
- Publish is disabled while loading, read-only, publishing, in a conflict or with nothing to publish, and its `title` says which.

### Template Studio status bar

`odStudioStatusBar` (#202) is presentational, one 12 px row under the workspace, as in the prototype's `#status`.

- Takes `problems` (`odStudioProblems.problemList` items), `save-state`, `saved-at`, `save-error`, `has-draft`, `base-version` (the version shown while no draft exists), `conflict` (the `DraftSession` conflict state, or null), `version-number`, `page-count` (pages in the latest preview), `page-setup` (text such as "A4 portrait, 18 mm margins") and `caret` (`{ line, column }` in the code view, or null in Visual).
- From the left: **Problems** (`.od-problems`: "No problems" or "N problems", the counts by severity in `title` and a `role="status"` summary, `aria-expanded`), the save state or the save conflict, a `data` slot (data and query counts, empty for now), then the page count, `Ln x, Col y`, the page setup (opens Details) and **Version N** (opens History).
- **Problems** opens `.od-problem-list` above the bar: one row per problem (`.od-problem`, `data-severity`), errors first, with **Go to line N** (`.od-problem-go`) for those with a place, and a note when native-renderer notes are listed. Escape closes it and returns focus to the button. `@api openProblems()` opens and focuses it (from the publish review's **Review problems**).
- The save state (`saveStatus`, exported) reads Unsaved changes, Saving…, Saved just now / Saved 2 minutes ago (recomputed every 30 s; exact time in `title`), Not saved (with **Retry**; the reason is in `title`), Showing vN (no draft yet), Draft or No unpublished changes. A polite live region announces only the state ("Saving", "Saved", "Not saved: reason"), not the ticking time.
- In a conflict the save state gives way to `conflictNotice` (`odStudioDraft`) as a `role="alert"`, with **Review changes**, **Keep mine** and **Load theirs**, disabled while the newer version loads.
- Fires `goto` (`{ source, line, column }`), `retry`, `reviewconflict`, `keepmine`, `loadtheirs`, `pagesetup` and `history`. None bubble.

### Template Studio test mode

**Test** in the header's view switch (`c__mode=test`) replaces the rail, editor and side panel with `odStudioTest`, which keeps its own three regions: test records, the chosen result, and branch coverage with health. It stays mounted (hidden) once opened, so its results last while the author edits; the preview is not rendered while Test shows. Ctrl/Cmd+Enter runs the tests again. Anything that opens the side panel (**Preview**, Ctrl/Cmd+\\, the palette's panel, settings or history commands) goes back to the last editor with the panel shown.

- **Test records** are chosen in the component, never saved on the template (no field holds them). The search takes a name (`searchRecords`), a record Id, or a record URL (`/lightning/r/<Object>/<Id>/…`, a classic `/<Id>` URL, or an `id`, `recordId` or `c__recordId` parameter; `recordIdFrom`). Several Ids or URLs pasted together (separated by spaces, commas, semicolons or lines; `recordIdsFrom`) are looked up one by one and added at once; Ids that are not readable records of the root object are left out. At most `MAX_TEST_RECORDS` (20). The set is kept per user and template under `od.studioTests.<userId>.<templateId>` (JSON `{ records: [{ id, name }] }`) in `sessionStorage`, or in `localStorage` with **Remember in this browser**; without storage it lasts for the page and says so.
- **Run**: each record is merged with `testDraft` (one call per record, one after another, reusing the plan from the previous record), then rendered with `renderPdf` (page count, size and render time) and `renderPngPages` (page 1 for the thumbnail). A record that was added runs at once; **Run tests** runs all; each result has **Run again**. A record's state is `failed` (the call or merge failed, or it could not be rendered), `warn` (merge or render warnings, a limit nearly reached, or the budget says a click would go to the background or the record is too large) or `ok` (`stateOf`). The summary reads `1 OK · 2 with warnings · 1 failed` with the total time, pages and size, and says when the draft changed since the run.
- **Result**: choosing a result draws up to 30 pages (`renderPngPages`) on the desk, labelled `DRAFT / TEST`, with the record's warnings or failure above them. **PDF** and **Word** download the record's output (`renderPdf`, `renderDocx`) with the watermark `DRAFT / TEST`. Nothing is saved to the record or to Files.
- **Branch coverage** lists each `{{#if}}`, `{{else if}}`, `{{#unless}}` and `{{#each}}` of the draft with the records that showed it and the records that didn't (for a list: `1+ rows`, with row counts, and `No rows`), the records that never reached it, `N of M paths` (two per block) and a sentence for an untested path (`coverageOf`). Its heading jumps to the block's line in the HTML (`jump`). Only records whose branches were measured count.
- **Health and limits** for the chosen record: merge and render time, pages, size, and bars for SOQL queries, query rows, heap and CPU time against the synchronous limits, plus the PDF against the 3 MB direct upload size (larger PDFs go through the upload page). A bar warns at 80% of the share `ODBudget` gives the data (queries: the limit less `RESERVED_QUERIES`; rows: `ROWS_SHARE`; heap: `HEAP_SHARE`; CPU: `CPU_SHARE`). The `ODBudget.estimate` verdict and notes for one record are shown under the bars.
- Fires `testrun` (`summarize` totals `{ total, ok, warn, failed, ms, pages, bytes }` plus the `bodyHtml` and `css` it tested) after each run, and `jump` (`{ line, column }`). `@api runAll()`.
- **Publish review**: the shell passes `testRun` (`testRunNote(lastRun, content)`: `{ text, failed, warn, stale }`, or null before any run) to `odStudioPublish`, which shows it above the publish note, for example `1 of 3 test records failed in the last test run. You can still publish this version.` or `All 2 test records passed in the last test run, before your latest changes.` A failed run warns; it never blocks publishing.

`ODStudioTestRun.run` (behind `testDraft`) returns `Result { output, error, health, branches, hits, coverageNote }`:

- `output` is the `ODMergeService.mergeDraft` result (as `previewDraft`); a failed merge is returned in `error` with `output` null, not thrown.
- `health`: `queries`, `rows`, `heapBytes`, `cpuMs` used by the merge, the transaction's `queryLimit`, `rowLimit`, `heapLimit`, `cpuLimit`, `queryMs`, `mergeMs`, `near` (`queries`, `rows`, `heap`, `cpu` at `NEAR` (0.8) of the data's share) and `verdict`, `recordsPerTransaction` and `notes` from `ODBudget.estimate(plan, 1, false)`.
- `branches`: `{ id, kind (if, elseif, unless, each), label (the tag's text), line, column }` in source order. `hits`: per branch `{ id, shown, other }`: how often the body was shown (for a list, its rows) and the else path taken (for a list, empty). An `{{else if}}` makes up its block's else path. Null with `coverageNote` when not measured.
- Branches are measured by merging a copy of the draft with a private-use marker after each opening tag and `{{else}}`, and an added `{{else}}` with a marker where a block has none (`instrument`). The copy is merged after the real merge, reusing its plan, only while the transaction has room for a second merge of the same size; its output is only counted. Both merges run in user mode through `mergeDraft`, so a field the user can't read takes the else path.

### Template Studio template card

`odStudioTemplateCard` is presentational: it loads nothing and takes one `row`, a `TemplateRow` (see `ODTemplateController`) that may also carry `objectLabel` (shown instead of `rootObject`) and `thumbnail` (an image URL or data URI of page 1).

- The sheet has the page's proportions: A4, Letter, Legal or A3 (A4 when blank or unknown), turned for `Landscape`. Every sheet stands on the bottom edge of an A4 portrait stage, so cards in a row share one baseline. The sheet shows the template name and three rules, hidden from assistive technology. A `thumbnail` lies over them with empty `alt` (the name beneath is the accessible name) and fades in once it has loaded, so the sheet keeps its size; a thumbnail that fails to load leaves the placeholder.
- The sheet and the name are one link, named by the template. A click or Enter fires `open` with `{ id }`.
- Beside the details, a `lightning-button-menu` named `Actions for <name>` (the card's second tab stop) has Open, Duplicate, Activate or Deactivate (from `active`; blank counts as active) and Open record. Open fires `open`; the others fire `action` with `{ id, action }`, `action` being `duplicate`, `activate`, `deactivate` or `record`. When `canEdit` is false (locked, and the user lacks Manage Locked Templates) Activate or Deactivate is disabled, with the reason in its `title`.
- State is a list of words, each with an icon: the publish state (`Live v2`, `Live v2, draft changes` or `Not published`), then `Inactive` and `Locked` when they apply.
- `Edited 2 hours ago by Ana` from `lastEdited` and `lastEditedByName` (`odUtils.formatRelativeTime`), with the full date and time in `title` (`odUtils.formatDateTime`); left out when `lastEdited` is blank.

### Template Studio gallery

`odStudioGallery` is the Studio's entry view. It calls `listTemplates` (and `ODSampleInstaller.installSamples` from the empty state) and does not load `odDocify`.

- A heading, a search box and **New template** (opens `odStudioNewTemplate`), then a list of `odStudioTemplateCard`s in a grid of columns at least 11rem wide (two columns on a phone). Sheets stand on a common baseline.
- Search is client-side and matches the name, `objectLabel`, `rootObject` or description, ignoring case. A polite live region reads the count (`3 templates`, `1 of 3 templates match`). No matches shows a line with **Clear search**, which empties the box and focuses it.
- **Object** (All objects, then only the objects that have templates, by label), **Status** (All, Live, Draft changes, Not published, Inactive) and **Sort by** (Last edited, the default, newest first with undated templates last; Name) combine with the search, and the count reads `n of N templates match` while any of them narrows the list. Live means an active version; Draft changes means an active version and `hasDraft`; Not published means no active version; Inactive means `active` is `false`. **Clear filters** (shown while a filter is set, and on the no-matches line) resets Object and Status and leaves the search and sort.
- Object, Status and Sort by are remembered per user in `localStorage` (`od.studioGallery.<userId>`, JSON `{ object, status, sort }`), read and written inside `try`/`catch`. Unknown values, or an object that no longer has templates, fall back to the defaults; without storage the gallery works the same and forgets.
- While loading it shows page-shaped stencils (no spinner). A failed load shows the reason and **Retry**; no templates shows "No templates yet" with **Install sample templates** (primary) and **New template**.
- **Install sample templates** calls `installSamples`, the same as Home. While it runs the button is disabled and reads "Installing samples"; then the toast from `odUtils.samplesInstalledToast(result)` (the text Home's setup shows) and the list reloads. A failure shows "Samples could not be installed" and the reason inline (`role="alert"`), with no toast.
- Opening a card, or creating a template in the dialog (the list then reloads), fires `open` with `{ id }` (plus `file` for a template started from a Word file). `@api refresh()` reloads the list; `@api focus()` focuses the search.
- Thumbnails: for a row with a `thumbnailVersionId`, the gallery loads the image with `ODFileImageController.getImage` once the card comes into view (`IntersectionObserver`), at most three requests at a time, and passes it to the card as a `data:` URI `thumbnail`. A card that leaves the view before its turn is not requested. Results, including failures, are kept for the page, so reopening the gallery or reloading the list requests nothing again. Without `IntersectionObserver` the cards keep their placeholders.
- Card menu actions: **Duplicate** opens `odStudioNewTemplate` with `source` (`{ id, name, rootObject, objectLabel }`): Name starts as `Copy of <name>` (80 characters at most), the object is shown read-only, there is no Start from or page setup, and **Duplicate** calls `duplicateTemplate(templateId, name)` and closes with the copy's Id; the gallery then toasts, reloads and fires `open` with it. **Activate** and **Deactivate** call `saveSettings` with `Active__c`, update the card and toast the outcome (an error toast gives the reason and leaves the card as it was). **Open record** navigates to the Document Template record page.

### Template Studio URL state

The open template lives in the page reference, so Back, Forward, reload and copied links work.

- `c__templateId` (state on the `OD_Template_Studio` tab, `standard__navItemPage`): the template that is open. `odUtils.templateStudioPageRef(templateId)` builds the reference; without an Id it opens the gallery.
- Opening a template in the gallery (`open`) navigates to the tab with `c__templateId`; the page reference, not the click, loads it. A page reference naming the template already open is ignored.
- The editor toolbar's **Templates** button (`.od-back`) navigates to the tab without `c__templateId` (a new history entry, so Forward reopens the template). A page reference without `c__templateId` closes the open template and shows the gallery. The gallery stays mounted (hidden) while a template is open, so its search is kept; after a draft save (including a Word import or a restored version), a publish, a settings save, loading another author's draft or creating a template it reloads (`refresh()`) the next time it is shown. Opening a template from the gallery moves focus to **Templates**; closing one moves it to the gallery search. While a template loads or after it failed to load, the preview column shows a short note (`.od-preview-note`). Ctrl+S and Ctrl+Enter act only while a template is open. A template that could not be loaded shows the reason and **Retry** (`.od-retry-load`). Opening another template or closing one first saves pending edits. If they cannot be saved (error or conflict), the template stays open and the Studio navigates back to its `c__templateId` (replacing the history entry).
- `c__panel` (`details` or `history`; absent means `preview`) and `c__mode` (`html`, `css` or `test`; absent means `visual`) keep the right panel tab and the editor view while a template is open (#142). Switching either replaces the history entry with the new state, so reload and copied links reopen the same view; unknown values fall back to the defaults. Opening another template keeps neither.
- Only page references for the page the Studio sits on (same `type` and `attributes.apiName` as the first one it received) open or close a template.
- The **Open in Template Studio** quick action (`Document_Template__c.OD_Open_In_Studio`, the headless Lightning web component `odOpenInStudio`) opens a template record in the Studio with `templateStudioPageRef(recordId)`. The Document Template layout offers only this action and Delete, so template settings are edited in the Studio.
- `c__new=1` (without `c__templateId`) opens the New template dialog, for links from Home, the Generate card or agents: `/lightning/n/OD_Template_Studio?c__new=1&c__object=Opportunity`. Optional `c__object=<API name>` preselects the dialog's object when the user can choose it (matched without regard to case); otherwise the dialog opens with no object chosen. The Studio first navigates to the plain tab, replacing the history entry, so reload and Back do not reopen the dialog; a repeat while the dialog is open is ignored. A created template then opens through `c__templateId`. `c__templateId` wins when both are present.
- Callers build these references with `odUtils.templateStudioPageRef(templateId, { newTemplate, objectApiName })` rather than writing the state keys or tab URL themselves, so the keys stay in one place. `c__` state keys work the same in a namespaced package; the URL form above is for links outside Lightning components.

### Navigation and deep links

Where things live in the Open Documents app, and the URLs that open a given state. Admins, Flow builders and agents can link to these instead of describing clicks. In a namespaced package, prefix tab, component, object and list view API names with the namespace (`<ns>__OD_Template_Studio`, `<ns>__Document_Generation__c`); `c__` state keys stay as they are.

**App tabs** (`Open_Documents` app, in this order):

| Tab                  | API name                 | URL                                        | What it is                                                                                                   |
| -------------------- | ------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Home                 | `OD_Home`                | `/lightning/n/OD_Home`                     | `odHome`: setup card, Activity, Continue editing, New template                                               |
| Template Studio      | `OD_Template_Studio`     | `/lightning/n/OD_Template_Studio`          | `odTemplateStudio`: the gallery, or a template (see [Template Studio URL state](#template-studio-url-state)) |
| Document Generations | `Document_Generation__c` | `/lightning/o/Document_Generation__c/list` | The generation log                                                                                           |
| Document Packs       | `Document_Pack__c`       | `/lightning/o/Document_Pack__c/list`       | Document packs                                                                                               |

`Document_Template__c` and `Document_Data_Model__c` have tabs too, but not in the app's navigation bar; templates are edited in the Studio.

**Home** takes no URL state yet. Overview and Settings tabs (`c__tab`, `c__section`) are planned in #247; until then, link to `/lightning/n/OD_Home`.

**Template Studio** (state on the `OD_Template_Studio` tab; build it with `odUtils.templateStudioPageRef`):

| URL                                                              | Opens                                                                        |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `/lightning/n/OD_Template_Studio`                                | The gallery                                                                  |
| `/lightning/n/OD_Template_Studio?c__templateId=<id>`             | That template, in the visual editor with the preview panel                   |
| `…?c__templateId=<id>&c__mode=html` (or `css`)                   | The template with the HTML (or CSS) editor                                   |
| `…?c__templateId=<id>&c__mode=test`                              | The template in test mode (test records, branch coverage, health)            |
| `…?c__templateId=<id>&c__panel=details` (or `history`)           | The template with the Details (or History) panel                             |
| `/lightning/n/OD_Template_Studio?c__new=1`                       | The New template dialog                                                      |
| `/lightning/n/OD_Template_Studio?c__new=1&c__object=Opportunity` | The New template dialog with Opportunity chosen, when the user may choose it |

**Bulk generation** (`odBulkGenerate`, opened by the **Generate Documents** list button through `ODListViewGenerate<Object>`):

| URL                                                                                | Opens                                                                                                 |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `/lightning/cmp/c__odBulkGenerate?c__objectApiName=Account&c__recordIds=<id>,<id>` | The bulk page for those records (comma- or space-separated Ids; invalid and repeated Ids are dropped) |
| `…&c__filterName=<list view API name>`                                             | The same, with **Back** returning to that list view of the object                                     |

**Generation history for one record** (`odGenerationHistory`; **View all** on the Generate card):

`/lightning/cmp/c__odGenerationHistory?c__recordId=<id>`

**List views** (`/lightning/o/<object>/list?filterName=<API name>`):

| Object                   | List views (API name: label)                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `Document_Generation__c` | `All`: All, `Created_Today`: Created today, `Failed`: Failed, `Running_or_Queued`: Running or queued |
| `Document_Template__c`   | `All`: All, `Active`: Active                                                                         |
| `Document_Pack__c`       | `All`: All                                                                                           |

Home's Failed tile (#249) opens `Document_Generation__c` `Failed`; the bulk page's **View log** opens `Created_Today`.

**Records:** `/lightning/r/<id>/view` opens any record. Inside the app, Account, Contact, Opportunity and Case use the `OD_*_Record_Page` pages with the Generate card. A generated file opens with the standard file preview (`standard__namedPage` `filePreview`, `selectedRecordId` = the ContentDocument Id) or at `/lightning/r/ContentDocument/<id>/view`.

### Screen flow component

`odGenerateDocumentFlow` (label **Generate Document** in Flow Builder) renders `odGenerateDocument` with `variant="flow"`, so a screen flow keeps the in-browser engine, the native fallback and the [timing markup](#timing-markup-benchmark-contract) unchanged.

| Property            | Flow role | Type    | Meaning                                                                                                                                         |
| ------------------- | --------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `recordId`          | input     | String  | Required. The record to merge                                                                                                                   |
| `templateId`        | input     | String  | Optional. A `Document_Template__c` or pack Id. Preselects it and hides the picker. Wins over `templateName`                                     |
| `templateName`      | input     | String  | Optional. Template or pack name, matched without regard to case among those `getTemplates` / `getPacks` return for the record (templates first) |
| `format`            | input     | String  | Optional. `PDF` or `DOCX`. Replaces the template's output format and hides the format choice. Packs are always PDF                              |
| `autoGenerate`      | input     | Boolean | Optional. Generates as soon as the template is ready, once per screen, without the user pressing Generate                                       |
| `contentDocumentId` | output    | String  | The saved File                                                                                                                                  |
| `contentVersionId`  | output    | String  | The saved file version                                                                                                                          |
| `generationId`      | output    | String  | The `Document_Generation__c` row. On failure, the failed row when one exists                                                                    |
| `success`           | output    | Boolean | `true` once a file is saved; `false` after a failure (templates not loaded, preset template not available, merge, render or save failed)        |
| `errorMessage`      | output    | String  | Readable reason when `success` is false; blank on success                                                                                       |

Outputs change through `FlowAttributeChangeEvent` (from `lightning/flowSupport`), fired for every output whenever a run ends. A failure clears `contentDocumentId` and `contentVersionId`. "Generate again" and "Try again" overwrite the outputs with the new outcome. `validate()` blocks Next and Finish while a document is being merged or generated, so the flow can't leave mid-save. A blank `recordId` shows an error and sets `success` false.

Public API that `odGenerateDocument` adds for this (unused on record pages and quick actions):

- `@api variant`: `card` (record page), blank (quick action) or `flow` (no heading, no Close button, no card chrome).
- `@api templateId`, `@api templateName`: preselect as above. When the preset matches nothing, the picker is hidden and `.od-preset-error` says so.
- `@api defaultFormat`: `PDF` or `DOCX`, as `format` above.
- `@api autoGenerate`: as above.
- `@api get busy()`: `true` while merging or generating.
- Events (not bubbling): `generated` with `detail` `{ generationId, contentDocumentId, contentVersionId, renderer, format }`, and `failed` with `detail` `{ message, generationId }`.

### Timing markup (benchmark contract)

`odGenerateDocument` shows users one status line (`.od-status`, `role="status"`: Preparing, Ready, Generating, Saving to Files, Saved to Files or Failed) and keeps the step timeline and engine summary in a `<details>` disclosure, closed by default. The timeline is in the DOM either way. It renders each step of its timeline as an element with `data-step` (`merge`, `engine`, `render`, `offer`, `save`, `total`, in that order) and `data-ms` (integer milliseconds, set when the step finishes), plus `data-status` (`pending`, `running`, `done`, `error`). `engine`, `render` and `offer` run back to back from the click to the file in hand: `engine` from the click event's `timeStamp` (so a click that waited behind other work, such as a preview render, counts) until the engine is ready, or has failed; `render` is the engine's own render time (the native renderer's call when it falls back; when the file was rendered ahead of the click (see "Rendering ahead of the click" under the `odDocify` interface) the root has `data-rendered-ahead="true"` and `render` is the time of that earlier render, which is then not part of the click to the file in hand); `offer` from handing over the rendered bytes (local copy, base64) until the file is on screen, which is when `data-od-state` turns `"saving"` (`0` for the native renderer, which saves on the server). On success the component root gets `data-od-state="done"` (`"error"` on failure) and `data-renderer` (`In_Browser` or `Native`) and `data-pages`. Between the render and the end of the save, `data-od-state` is `"saving"`: the rendered file is already offered to the user (open and download from the browser) while the Salesforce File is saved. The root also carries `data-engine` (`idle` until a signal of intent, then `loading`, `ready` or `failed`) and, once ready, `data-engine-ms` (the engine's `engineInfo().loadMs`). The root also carries `data-format` (`PDF` or `DOCX`) and, once the e-mail composer opens, `data-email` (`open`, then `sent`). The composer (`c-od-email-composer`, whose `@api focus()` moves focus to its To field) takes the place of the preview, status line and Details, which are hidden with `slds-hide` so their attributes stay in the DOM; the file row stays above it. Cancel and Send close it and return focus to the Email button; Send also shows an "Email sent" toast and a marker on the file row (`.od-email-sent`, "Emailed to <addresses>"). Once a file is saved the root also carries `data-bytes` (size of the saved file in bytes; absent for the native renderer, which saves on the server), `data-save-path` (`complete` for base64 through Apex, `upload` for the upload bridge plus `completeUploaded`, `native` for `generateNative` and `generateWord`) and `data-content-version` (the saved ContentVersion Id). A Word template (`TemplateOption.templateType` `Word`) is filled and saved on the server: choosing it calls nothing (no `prepare`, so no Prepared generation and no preview; the preview area says Word templates have no preview here), the format is `DOCX` with no format choice (also when `defaultFormat` is `PDF`, until the browser converts Word templates to PDF), and Generate calls `generateWord`. Its timeline shows `merge` (the `generateWord` call), `save` (`0`, saved by the server) and `total`; `engine`, `render` and `offer` have `data-status` `skipped` internally and are left out of the timeline. `data-renderer` is `Native` and `data-save-path` `native`. The engine is not loaded for a Word template on the record page card: choosing it, and intent on Generate or the preview, do not start it (the quick action still starts the engine when it opens, before the templates are known). A record too large for a click (`prepare` returned `background`, see [Data budget](#data-budget)) has no preview (the preview area shows the message) and no engine render; `merge` is done and `engine`, `render` and `offer` are `skipped`. Generate reads **Generate in background** and calls `generateInBackground`. When the answer is `Queued`, the root gets `data-od-state="queued"`, the status line reads Queued and the message shows in `.od-queued` (`role="status"`) instead of a file row; when the server saved the file at once, the card ends as for `generateNative` (`data-save-path` `native`). For a pack, each part is a row with `data-part` (1-based), `data-ms` and `data-status` under the timeline; the `render` step's `data-ms` is the sum of the part renders plus the join. `scripts/bench/bench-browser.mjs` reads these attributes.

`odStudioPreview` (the Template Studio preview) renders its panel as `.od-preview-panel` with `data-status`: `idle` (no record or no output), `merging` (the `previewDraft` Apex call is in flight; set when the debounced preview starts; an edit waits 150 ms (`PREVIEW_FAST_DEBOUNCE_MS`) when the last complete preview, the call plus drawing the first pages, took under 400 ms, otherwise and before the first preview 600 ms (`PREVIEW_DEBOUNCE_MS`); at most one call is in flight, and an edit made meanwhile is sent when it returns, dropping its stale result), `rendering` (the merge returned and the engine is drawing the first pages; after a CSS or page setting edit the preview is redrawn from the last merge and goes straight from `ready` to `rendering`, without `merging`), `ready` (the first pages are shown) or `error`. A preview that a newer one replaces does not change `data-status`. When a preview sets `ready`, the component fires a `rendered` event (does not bubble) with `detail` `{ picked, pageCount }`: `picked` is true for the first preview after the author picked its record in the picker, false otherwise (a record picked automatically or remembered, or a later preview without a new pick); and `@api firstPage()` returns page 1 as a PNG data URL; it returns null before the first preview, after an error, and from an edit until that edit's preview is `ready`. The panel also carries `data-pages-drawn`, the number of pages shown. The preview draws the first 2 pages, sets `ready`, then draws the rest (up to 30) in a second call when the browser is idle (`requestIdleCallback`, at most 1 s) or when the author scrolls `.od-pages`; `data-pages-drawn` rises when they arrive and `data-status` stays `ready`. A newer edit cancels the second call, and pages it finishes after a newer preview started are dropped. Once a preview finishes, `.od-timings` lists the shown times as items with `data-timing` (`query` and `merge`: the times `previewDraft` returns; `render`: the engine's time for the first pages; `roundtrip`: the `previewDraft` call as the browser saw it; a redraw without Apex shows only `render`), each with the formatted time (`85 ms`, `1.2 s`) in a `<strong>`; an item whose time is missing is left out. Each drawn page is an `img.od-page` under `.od-pages`. While a preview runs, the pages already drawn stay (each `img.od-page` is updated in place) and `.od-preview-progress` shows at the top of the pages; before the first pages, `.od-preview-stencil` shows a blank sheet at the page proportions instead. After an error the last good pages stay and `.od-preview-stale` (an `slds-scoped-notification`) says "Showing the last good preview" with the message in `.od-preview-error`, until a preview succeeds. When the message names a place (`Line 3, column 7`, as `ODTemplateCompiler.TemplateError` writes it), `.od-preview-jump` (Go to line) fires a `jump` event (not bubbling) with `detail` `{ line, column }` in the template HTML, which `odTemplateStudio` handles like a located warning. Whenever the error changes, the preview fires `problem` (not bubbling) with `detail` `{ error: { message, line, column } }`, or `{ error: null }` once a preview works again, and the Studio lists it in Problems. `.od-preview-status` is a polite live region with the preview's state. `odTemplateStudio` carries the autosave state on `.od-studio` as `data-save-state` (`idle`, `dirty`, `saving`, `saved`, `error`, `conflict`). `scripts/bench/bench-studio.mjs` reads these attributes.

### `odDocify` interface

```js
import { loadEngine, renderPdf, renderSvgPages, engineInfo } from "c/odDocify";
await loadEngine(); // idempotent; resolves when the wasm module is ready
const { bytes, pageCount, ms } = await renderPdf(html, {
  pageSize: "A4",
  orientation: "Portrait",
  marginMm: 20,
  watermark: "DRAFT" // optional, any render or preview function; blank or missing: none
});
// Preview: use PNG. It is drawn with the engine's own fonts, so it matches the PDF exactly.
const { pages, pageCount, ms, diagnostics, warnings } = await renderPngPages(
  html,
  opts,
  { maxPages: 1 }
);
// pages: string[] of "data:image/png;base64,…" URLs; show them in <img> elements.
// { maxPages: 30, startPage: 2 } draws pages 3 to 30 only (startPage is zero-based; maxPages counts from page 1).
const svg = await renderSvgPages(html, opts, { maxPages: 1 }); // SVG markup; text uses the browser's fonts, so it is not exact
engineInfo(); // { loaded, version, loadMs, fetchMs, compileMs, error }
engineStarted(); // true once any component on the page has called loadEngine()
const contentVersionId = await uploadPdf(bytes, fileName, recordId); // for PDFs over 3 MB
const b64 = toBase64(bytes); // for ODGenerateController.complete
```

**When the engine loads.** Never on page load. `odGenerateDocument` calls `loadEngine()` on a signal of intent: pointer over or focus on Generate, the template picker or the preview area, choosing a template, **Show preview**, or the click on Generate itself. Opening the quick action counts as intent, and so does an engine another component on the page already started (`engineStarted()`). A template chosen automatically (the only one for the record) is merged straight away, but its preview waits for intent. When the record has several templates or packs, the card preselects the one last generated successfully on the same object (`localStorage` key `od.generate.lastTemplate.<objectApiName>`, per browser; ignored when it is no longer in the list, when a `templateId` or `templateName` preset is given, or when storage is unavailable). A remembered template is merged only on intent on Generate or the preview area, or **Show preview** (the quick action merges it at once); pointer over or focus on the template picker only starts the engine, since the user may be about to choose another template. A click on Generate merges it and then generates. The status line stays empty until it is merged. A page that shows no intent downloads 0 engine bytes. The compiled module is kept for the page session; `fetchMs` is the engine download, `compileMs` its compile and instantiation, and the fonts download alongside both.

**Rendering ahead of the click.** Once the preview's first page is drawn (so only after a signal of intent, with the engine ready), `odGenerateDocument` renders the output (`renderPdf`, or `renderDocx` when the format is Word) when the browser is next idle (`requestIdleCallback` with a 200 ms timeout, `RENDER_AHEAD_IDLE_TIMEOUT_MS`; the engine works on the main thread, so the preview is painted first) and keeps the bytes in memory for that merge, format and Draft watermark. A click on Generate offers the kept file at once and starts the save; a render that is still running is awaited, never started a second time. Nothing is saved or logged before the click: `start`, `complete` and `fail` are not called for it. The kept file is dropped when the template, the format, the Draft watermark or the record changes, and once it is used; a render ahead that fails is silent, and the click renders again and reports the error. Packs, Word templates and documents generated in the background are not rendered ahead. When the kept file was used, the root has `data-rendered-ahead="true"` and the Render step reads `… · ready before the click`, with the time that render took. When `recordId` changes on a mounted card, the previous record's merge is cancelled (`Cancelled: The record changed.`) and the templates load again for the new record.

`renderPdf` and the preview functions all return `diagnostics` (CSS the engine did not understand) and `warnings` (for example images that could not be loaded). Show both to template authors.

Measured in a scratch org (headless Chromium, December 2026): engine load 300–600 ms once per page; a 1-page PDF 8 ms, 6 pages 27 ms, 28 pages (1,000 table rows) 90 ms; one PNG preview page 60 ms; upload bridge 1.5 s cold.

Known limits of the in-browser engine: page sizes A4, Letter and Legal only (A3 falls back to A4 with a warning); images must be same-origin (Salesforce Files, static resources) or data URIs. The engine embeds every picture as decoded pixels (RGB, Flate), not as the original JPEG, so a picture adds about width × height × 3 bytes to the PDF before compression (a 0.5 MB photo of 1,324 × 1,324 pixels can add 5 MB).

Salesforce Files: `/sfc/servlet.shepherd/version/download/<ContentVersion Id>` redirects to the org's file domain, which a Lightning page cannot read. `odDocify` loads Files images through Apex (below) and reads a ContentVersion that is over the Apex limit of 3 MB through the upload bridge instead:

```js
const files = await fetchFiles(["068…"]); // Map<contentVersionId, { bytes?: Uint8Array, error?: string }>
```

Bridge messages (`ODUploadBridge`, only between the org's own Lightning and Visualforce origins): `{ type: "od-fetch", id, contentVersionIds }` → `{ type: "od-fetch-result", id, files: [{ contentVersionId, bytes?: ArrayBuffer, error?: string }] }`, besides `od-upload` → `od-upload-result` for PDFs. A ContentVersion never changes, so bytes are cached per Id for the life of the page (up to 64 MB), and the preview and the PDF read each File once.

Salesforce Files images (`/sfc/servlet.shepherd/version/download/<068 Id>` or `/document/download/<069 Id>`) are not fetched: on the Lightning domain that URL redirects to the org's file domain, and CORS blocks the response. `odDocify` loads them with `@AuraEnabled ODFileImageController.getImage(Id fileId)` → `{ mimeType, base64 }` instead, one call at a time, caching versions (068) for the page. `getImage` runs in user mode, takes a ContentVersion Id (that version) or a ContentDocument Id (its latest version), and refuses Files that are not PNG, JPEG, GIF, BMP or WebP or are over 3 MB. Both permission sets grant the class. A version (068) refused as over 3 MB is read through the upload bridge (`fetchFiles`); any other refused image is reported in `warnings`.

`odDocify` is owned by the renderer work. Other components import it and mock it in Jest (`jest.mock("c/odDocify", …)`).

## Phase 2–4 additions (December 2026)

### Barcodes

`{{barcode Path}}` renders a Code 128 barcode of the value. The merge engine emits `<img class="od-barcode" src="od-bc:<n>" data-od-barcode="<escaped value>" alt="Barcode">` (ASCII only; non-ASCII adds a warning and renders nothing). The in-browser renderer draws it with Docify's Code 128 asset; the native renderer omits it with a warning, like `{{qr}}`.

### Output formats

- `Document_Template__c.Output_Format__c`: picklist `PDF` (default), `DOCX`. `Document_Generation__c.Output_Format__c`: same values, set from the request.
- DOCX is produced by the in-browser and hosted renderers only. The native renderer always produces PDF; a DOCX request on the native path falls back to PDF with a warning.
- `ODGenerateController.complete(...)` and `completeUploaded(...)` accept either format; the file extension of `fileName` (`.pdf` or `.docx`) decides the File's type. `MergeResult.fileName` ends with the template's format extension.
- `odDocify.renderDocx(html, opts)` → `{ bytes, ms, diagnostics, warnings }` (same options as `renderPdf`).
- `MergeResult` gains `outputFormat` (`PDF` or `DOCX`) and `templateName` (the part's template, for packs). `TemplateOption.outputFormat`, `GenerationRow.outputFormat` and `ODTemplateController.TemplateDetail.template.outputFormat` carry the same values; `ODTemplateController.saveSettings` accepts `Output_Format__c`, `Email_Subject__c` and `Email_Body__c` (subject and body are validated like templates).
- `ODHostedRenderer` sends `format` (`pdf` or `docx`, from `MergeResult.outputFormat`) and reads `X-Page-Count` case-insensitively.

### Email delivery

- Fields on `Document_Template__c`: `Email_Subject__c` (Text 255) and `Email_Body__c` (Long Text 32768). Both accept merge tags, merged against the same record.
- `ODEmailService.send(Id contentVersionId, List<String> toAddresses, List<String> ccAddresses, String subject, String htmlBody, Id whatId)`. It sends one `Messaging.SingleEmailMessage` with the File attached by `setEntityAttachments`, and logs it on the generation (`Emailed_To__c` Text 255, `Emailed_At__c` DateTime). It respects org email deliverability and the single-email limits, and returns a readable error when they block it.
- `@AuraEnabled ODGenerateController.getEmailDefaults(Id generationId)` → `{ to: [ { label, address } ], subject, body }`. Suggested recipients are the record's own email fields, plus its Contact or the primary Contact Role where one exists.
- `@AuraEnabled ODGenerateController.emailDocument(Id generationId, List<String> toAddresses, List<String> ccAddresses, String subject, String body)` → `void`.
- `ODGenerationService.Request` gains `emailTo` (`List<String>`), `emailSubject` and `emailBody` (when blank, the template's merged values are used). `ODGenerateDocumentAction` gains matching optional inputs, so Flow and Agentforce can generate and email in one step.
- `ODEmailService.send` returns `Result { success, message, recipients }` and never throws for delivery problems; it finds the generation to log on by the File's ContentDocument (`Output_File_Id__c`). `ODEmailService.sendAll(List<Message>)` sends many in one `sendEmail` invocation (`Message`: `contentVersionId, toAddresses, ccAddresses, subject, htmlBody, whatId, generationId`). Limits: 100 To and 25 CC addresses; addresses may be comma- or semicolon-separated; the body is sanitised like `{{{ }}}` and plain text keeps its line breaks. `whatId` is ignored for Contacts, Leads and Users.
- `ODGenerationService.Result` and `ODGenerateDocumentAction`'s output gain `emailed` (Boolean); the email outcome is appended to `message`. A failed email doesn't fail the generation.
- `getEmailDefaults` recipients: `{ label, address }` (`ODGenerateController.Recipient`). Blank template subject and body fall back to the file title and a one-line message. `GenerationRow` gains `emailedTo` and `emailedAt`.

#### From address, CC, BCC and activity

- `Document_Template__c.Email_From_Address__c` (Email): the address of a verified Org-Wide Email Address that the template's emails come from. `Document_Settings__mdt.Email_From_Address__c` (Email) is the org-wide default for templates that leave it blank, and for packs. Both blank: emails come from the running user, as before.
- `ODEmailService` looks the address up in `OrgWideEmailAddress` (by `Address`, case-insensitive, in user mode, one query per `sendAll`) and calls `setOrgWideEmailAddressId`. When the address is not found, not verified (`IsVerified` false), the user can't read it, or Salesforce refuses it for the user's profile (the send fails on the sender; those emails are sent again once, without it), the email goes out from the running user and `Result.message` says so: `… The org-wide address "<address>" <reason>, so the email was sent from your own address.`
- `ODEmailService.Message` gains `fromAddress` (optional; blank uses the template of `generationId`, then the setting), `bccAddresses` and `fromAutomation` (Boolean, default false). Limits: 100 To, 25 CC and 25 BCC addresses. `Result.recipients` and `Emailed_To__c` list To and CC only; `Result.bccCount` gives the number of BCC addresses, and the message reads `Emailed to <To and CC> and <n> BCC recipient(s)`. BCC addresses are never logged.
- `ODGenerationService.Request` and `ODGenerateDocumentAction.Input` gain `emailCc` and `emailBcc` (`List<String>`); `ODEmailDocumentAction.Input` gains `emailBcc`. Each variable has a description for Agentforce.
- `Document_Settings__mdt.Email_Log_Activity__c` (Checkbox, default false). When on, `setSaveAsActivity(true)` where Salesforce allows it: a Contact or Lead record becomes the target object (`setTargetObjectId`, `setTreatTargetObjectAsRecipient(false)`, so it is not added as a recipient), and any other record whose object has activities (it is a `Task.WhatId` target) is the `whatId`. Users (Salesforce refuses activities for User targets), objects without activities, and emails without a record are not logged.
- `getEmailDefaults` returns `from` and `fromProblem` too (`ODEmailService.fromLineFor(Id generationId)` → `FromLine { address, problem }`). The configured address (template, then setting) is checked against `OrgWideEmailAddress` as `sendAll` checks it: `from` is the verified org-wide address the email will come from, or null for the running user; `fromProblem` is set when an address is configured but can't be used (`"<address>" is not verified yet`), and the composer then shows `From: you (<problem>)`. Salesforce can still refuse a verified address for the user's profile at send time.
- `@AuraEnabled ODTemplateController.sendTestEmail(Id templateId, String fromAddress)` → `String` (the outcome message). Sends a short test email, with no attachment, to the running user from `fromAddress` (blank: the template's saved address, then the setting), with the same org-wide lookup and fallback. Template Studio settings have an Email from field (`Email_From_Address__c` in `saveSettings`, `TemplateInfo.emailFromAddress`) and a Send test email button.

#### Safeguards

Two `Document_Settings__mdt` fields, enforced in `ODEmailService.sendAll`, which every send path goes through:

- `Email_Allowed_Domains__c` (Long Text): comma-separated domains that To, CC and BCC addresses may use. Blank means any domain. Matching is case-insensitive. `example.com` matches only that domain; `.example.com` matches `example.com` and every subdomain (`eu.example.com`). A message with any address outside the list is not sent; `Result.message` names the refused addresses: `Not sent: email can only go to these domains: <list>. Refused: <addresses>.`
- `Email_From_Automation__c` (Checkbox, default true): whether Flow, REST, batch and Agentforce may send email. `ODGenerationService` (so `ODGenerateDocumentAction`, `ODBatchGenerate`, `ODGenerationJob`) and `ODEmailDocumentAction` set `Message.fromAutomation`; when the setting is off those messages are not sent and `Result.message` says that email from automation is switched off. `ODGenerateController.emailDocument` (the Generate card) is not affected.
- A refused message is like any other email failure: the generation still succeeds, `emailed` is false and the reason is appended to `message`.

### Document packs

- `Document_Pack__c` (Name, `Root_Object__c`, `Description__c`, `Active__c`, `File_Name_Pattern__c`) with child `Document_Pack_Item__c`: master-detail `Pack__c`, lookup `Template__c`, and `Order__c` (Number).
- `@AuraEnabled(cacheable=true) ODGenerateController.getPacks(Id recordId)` → packs for the record's object: `[ { id, name, description, templateNames } ]`. The Generate card lists them after the templates as `Pack: <name>`; packs are always PDF.
- `@AuraEnabled ODGenerateController.preparePack(Id packId, Id recordId)` → `{ generationId, fileName, parts: [ MergeResult ] }`, in item order.
- In the browser, `odDocify.mergePdfs(listOfBytes, host, { titles })` → `Uint8Array` joins the rendered parts into one PDF (pdf-lib, vendored in the static resource `odPdfLib`). With `titles` (one per part; blank: `Part <n>`), the PDF gets a flat outline: one bookmark per part, opening its first page (`/Fit`), and `/PageMode /UseOutlines` so viewers show the bookmarks. One part is returned unchanged. The Generate card passes each part's label (the part's file name without the extension). The UI then calls `complete`.
- Server side, `ODGenerationService.generatePack(Id packId, Id recordId)` → `List<Result>` renders each part and saves one File per part. Parts choose their renderer as any request does: the template's preferred renderer, else hosted when it is configured, else native. It throws `ODException` (`loadPack`) when the pack can't be used.

#### Packs from Flow, REST and Agentforce

- A `Request` with `packId` or `packName` and no template is a pack request. `generateAll` (and so `generate`, `ODGenerateDocumentAction` and `ODGenerateRest`) finds every pack in at most one user-mode query, expands each into one part request per template (in item order, with the pack request's `recordId`, `renderer`, `attachToRecord`, `locale`, `language`, `watermark` and `format`; `fileName` is not used, each part takes its template's file name pattern), runs the parts with the other requests in one pass, and returns one `Result` per request.
- By name, the match ignores case; an active pack for the record's object wins over others with that name.
- A pack request fails before anything is generated, with no log row: no `recordId` (`INVALID_REQUEST`), no pack the user can see (`TEMPLATE_NOT_FOUND`, `Pack not found, or you don't have access to it.` or `No pack named "<name>" that you can use.`), an inactive pack (`TEMPLATE_INACTIVE`), a pack for another object (`WRONG_OBJECT`, `Pack "<name>" is for Account records, not Contact.`), a pack with no templates (`NO_PUBLISHED_VERSION`), or `emailTo` set (`INVALID_REQUEST`: a pack makes one file per part; email them with Email Document).
- The pack `Result`: `parts` (one `Result` per part) and `contentDocumentIds` (the saved parts' files, in order). `generationId`, `contentDocumentId`, `contentVersionId` and `downloadUrl` are the first part's. `Failed` when any part failed, with that part's `errorCode`, and the message `Pack "<name>": <n> of <m> files saved. <part message>` (the saved files stay); else `Queued` when any part was queued; else `Succeeded`, `Pack "<name>": <m> files. <part messages>`. `warnings` gathers every part's.
- `Document_Generation__c.Pack__c` (lookup) links pack generations; `GenerationRow.templateName` is the pack name for them. `preparePack` inserts one Prepared generation (`Template_Version__c` = the first part's version). All parts merge from one query plan and one query set; parts whose template is DOCX are merged as PDF with a warning. The default file name is `<pack name> - <record name>.pdf` when `File_Name_Pattern__c` is blank.

### Consolidated bulk output

`ODBatchGenerate` can also build one consolidated file per run, as well as one File per record:

```apex
ODBatchGenerate.Options o = new ODBatchGenerate.Options();
o.zip = true;          // a ZIP of every file generated in the run
o.combinedPdf = true;  // one PDF of all records, in record order
o.linkToId = campaignId; // optional: record to link the consolidated files to; default the running user
o.fileName = 'March statements'; // optional: base name; default "<template name> <yyyy-MM-dd HH.mm>"
o.perRecordFiles = false; // optional, default true: false saves only the combined PDF (needs combinedPdf, no zip)
o.skipUnchanged = true; // optional, default false: leave out records whose document is unchanged
Id jobId = ODBatchGenerate.run(templateId, recordIds, 20, o);
// or: Database.executeBatch(new ODBatchGenerate(templateName, recordIds).withOptions(o), 20);
```

- **Cap:** `ODBatchGenerate.MAX_CONSOLIDATED_RECORDS` (500) records per run when `zip` is set, with or without a combined PDF. A combined PDF without a ZIP takes up to `ODBatchGenerate.MAX_COMBINED_RECORDS` (2,000, `ODGenerateController.MAX_BATCH_RECORDS`): its heap and CPU budgets below decide how many records fit, and the rest are left out and reported. `run` and `withOptions` throw `ODException` above the cap, before any work starts (`A ZIP can hold at most 500 records, and this run has 501. Split the records into smaller runs, or leave the ZIP off: a combined PDF alone can hold 2,000.`, or `A combined PDF can hold at most 2,000 records, …`). Runs without consolidated output have no cap.
- `ODConsolidatedOutput` builds both files in the batch's `finish` step, within its limits (asynchronous Apex: 60 s CPU; heap 25 MB as measured in December 2026, 12 MB in older documentation). Records that don't fit are left out of that file and reported, never the whole file: the ZIP takes files in record order while their total size stays under 40% of the heap that is still free and CPU time under 70% of the limit; the combined PDF takes records while their merged HTML (with inlined images) stays under 35% and CPU time under 50%. Joining the records into one page holds the HTML twice, so the build peaks at about twice the merged HTML: 71% of the heap limit at the 35% budget (measured in [benchmarks.md](benchmarks.md#combined-pdf-by-record-count-19-december-2026)).
- **ZIP:** `Compression.ZipWriter`, one entry per generated file (PDF or DOCX) under its file name; repeated names get ` (2)`, ` (3)`. Files of records that `ODGenerationService` queued to `ODGenerationJob` are included if the job has finished them by `finish`. When any record is missing, the ZIP also has `failures.csv` (`Record Id,Reason`).
- **Combined PDF:** the records that succeeded are merged again with the template's active version (one query set per 50 records) and joined into one HTML document, each record starting on a new page (`page-break-before: always`, `-fs-page-sequence: start` so `od-page`/`od-pages` count per record in the native renderer). It is rendered with the native renderer, or the hosted renderer under the same rule as `ODGenerationService` (one callout, before any DML in `finish`). For the native renderer, Salesforce Files images (`{{image "068…"}}`, image fields holding a file Id, `$Brand.LogoUrl`) are looked up once per 50 records and inlined once for the whole document, so the query count does not grow with the records; each use of an image still adds its base64 copy to the HTML, which counts against the 35%. Always PDF, also for DOCX templates.
- Each consolidated file is a Salesforce File (`FirstPublishLocationId` = `linkToId`, or the running user's own files when it is blank) and one `Document_Generation__c` row: `Output_Format__c` `ZIP` or `PDF`, `Record_Count__c` (records in the file), `Record_Id__c` = `linkToId` or the running user, `Template_Version__c`, `Renderer__c`, `Render_ms__c`, `Duration_ms__c`, `Output_File_Id__c`. Status `Succeeded` when the file is saved; then `Error__c` lists the records left out (`Left out 2 of 200 records: <Id>: <reason>; …`), or is blank. Status `Failed` when no file could be built (no record succeeded, or the save failed). A failed consolidated file does not affect the other one or the per-record files.
- New field `Document_Generation__c.Record_Count__c` (Number 9,0). `Document_Generation__c.Output_Format__c` gains the value `ZIP`.
- `ODBatchGenerate` exposes `consolidatedGenerationIds` (`List<Id>`, set in `finish`) for callers that run it directly.
- **Combined PDF only** (`perRecordFiles = false`, for print runs): no File is rendered or saved per record. `execute` only records the Ids (`ODConsolidatedOutput.Tracker.addPending`), and `finish` merges every record into the combined PDF under the same heap and CPU budgets and the same `Left out …` report. Before merging, the template passes the checks `ODGenerationService` applies (by name, a template the user may use wins): the user may use it (`Required_Permission__c`), it is active and it has a published version; otherwise the combined PDF and every record row are `Failed` with that error. `withOptions` throws `ODException` (`Turning off the file per record needs a combined PDF and no ZIP: …`) when `perRecordFiles` is false without `combinedPdf` or with `zip`. `ODBatchGenerate.scopeFor(Integer scope, Options o)` returns `MAX_COMBINED_RECORDS` for such a run (one chunk: `execute` has no per-record work) and `clampScope(scope)` otherwise; `run` and `ODBatchGenerateAction` use it. After the combined PDF's row, `finish` inserts one `Document_Generation__c` row per record (one DML statement, user mode): `Record_Id__c` = the record, `Template_Version__c`, `Renderer__c`, `Output_Format__c` `PDF`, no `Output_File_Id__c`, `Record_Count__c` blank, and `Consolidated_Generation__c` = the combined PDF's row. Status `Succeeded` when the record is in the saved combined PDF, else `Failed` with the reason in `Error__c` (`Template "X" is for Account records, not Contact.`, as `ODGenerationService` words it; `Record not found, or you don't have access to it.`, the size or time limit, or the combined PDF's own error when it was not saved). These rows publish no `Document_Generation_Event__e`. `succeeded` and `failed` on the job count them.
- New field `Document_Generation__c.Consolidated_Generation__c` (Lookup to `Document_Generation__c`, Set Null on delete, relationship `Record_Generations`): set only on the per-record rows of a combined-PDF-only run.

- **Skip unchanged** (`skipUnchanged = true`): every request of the run carries `Request.skipUnchanged` (see **Skip unchanged** under [`ODGenerationService`](#odgenerationservice-server-side-all-automation)), so a record whose document equals its newest generated file of the template is left out: no render, File or row. It needs no ZIP or combined PDF, and works in one batch job and in parallel slices alike. `ODBatchGenerate.skipped` counts the skipped records of a batch job (they are in `succeeded` too). With a ZIP, a skipped record's existing file goes into the ZIP; a combined PDF merges every record either way. With `perRecordFiles` false nothing is generated per record, so the option has no effect.

`ODBatchGenerateAction` (Flow, REST Actions API) inputs: `templateName` or `templateId`, `recordIds` (required), optional `zip`, `combinedPdf` (refused for a Word template, whose documents are Word files: `success` false with `Template "<name>" is a Word template, so its documents are Word files and can't be joined into one combined PDF. Create a ZIP instead, or use an HTML template.`; a Word template's run makes one Word file per record, and its ZIP holds them), `perRecordFiles` (default true; false needs `combinedPdf` true and `zip` false, and ignores `batchSize`), `skipUnchanged` (**Skip Unchanged Records**, default false; the message then ends `Records whose document is unchanged are skipped.`), `linkToId`, `fileName`, `batchSize` (1–100, default 10). Outputs: `success`, `jobId` (AsyncApexJob Id), `message`. Each input starts one run through `ODBulkRun.start(templateId, templateName, recordIds, batchSize, options)`: one batch job, or, when `Bulk_Parallel_Jobs__c` is above 1 and no ZIP or combined PDF is requested, parallel `ODGenerationJob` slices (`jobId` is then the first slice's job, and `batchSize` is not used). A request over the cap returns `success` false with the reason. Pass all records in one input (a collection): calling it once per record, as a record-triggered flow does, starts one job per record and can fill the Apex flex queue (100 jobs), after which further inputs return `success` false. The consolidated files arrive when the job finishes; find them by `Document_Generation__c.Record_Id__c` = `linkToId` and `Record_Count__c` not null.

### Word import

- `odDocify.importDocx(bytes)` → `{ html, css, warnings: [string], tags: [ { text, field } ], images: [ { sha8, mime, base64, src, sizeBytes } ] }`. Docify's importer converts the document to HTML and reports the merge fields it detected (Word `MERGEFIELD`s and `«Field»`/`{{Field}}` text). Template Studio rewrites detected fields as `{{Field}}` and lets the author map any it can't match.
- Tags split by formatting: when Word formatting changes inside a tag (`{{Quan<strong>tity}}</strong>`), `importDocx` joins it. The whole tag text moves into the element where the tag starts, so the first character's formatting wins, and inline elements left empty by the move are dropped. Only tags interrupted by inline elements (`a`, `b`, `em`, `i`, `s`, `span`, `strong`, `sub`, `sup`, `u`) are joined; whole tags, tags that cross block markup and triple-stash tags are left as they are. A joined plain field tag (`{{Quantity}}`, not a helper such as `{{currency Amount}}`) that the importer did not list is added to `tags` with `syntax: "idoc"`.
- Field mapping: the import dialog matches each detected field to a field of the root object by path, API name or label (ignoring case, spaces and underscores). A field reached through a lookup (`Account_Name`, `Account.Owner.Name`) is matched only when the lookup's object has that field: the dialog loads it with `describeFields('<Root>.<relationship path>')`, up to 4 lookups deep. Otherwise, or when that object's fields can't be listed, the field shows as No match and counts as not matching.
- Embedded pictures: `images` lists each distinct picture once, keyed by the importer's `sha8` (a hash of its bytes). In `html` every occurrence is an `<img>` whose `src` is that image's `src`, a `data:<mime>;base64,…` URI, with the importer's size and alt attributes. The `odStudioWordImport` `import` event passes `images` on. `odStudioWordImport` opens the review dialog (`odStudioWordImportReview`, a `LightningModal`) for a chosen file or one passed to `importFile(file)`; the dialog closes with the `import` detail or undefined, and the event is fired only for a detail.
- New template from a Word file: the `odStudioNewTemplate` dialog (a `LightningModal`) has a "Start from" choice, Blank or A Word file. With A Word file it takes one `.docx` (the same 10 MB cap and messages as the import review), fills Name from the file name until the author types one, and hides page size and orientation (the import review applies the file's). Create calls `createTemplate` and closes with `{ id, file }` instead of the Id; `odStudioGallery` passes `file` on in its `open` detail, and Template Studio opens the template and calls `odStudioWordImport.importFile(file)` once it has loaded. Cancelling the review leaves the new, blank template open.
- `@AuraEnabled ODTemplateController.saveTemplateImage(Id templateId, String fileName, String base64)` → `Id` (ContentVersion). It saves one image as a File linked to the template (`FirstPublishLocationId`), in user mode, so every user who can read the template can read the File. The user needs edit access to the template, and a locked template needs the Manage Locked Templates permission. The type comes from the bytes, not the name: PNG, JPEG, GIF, BMP or WebP; anything else, empty images and images over 3 MB are refused. The File is named `fileName` with the detected extension.
- After the author confirms an import, Template Studio uploads each distinct image once with `saveTemplateImage` and rewrites every `src` that used it to `/sfc/servlet.shepherd/version/download/<068 Id>`, which every renderer can draw, then saves the draft. An image that can't be uploaded (refused type, over 3 MB, or an error) stays a data URI and the import toast says so. Before Confirm, the import dialog estimates the template HTML after this rewrite and warns when it would still be over the 131,072-character limit.
- `@AuraEnabled ODTemplateController.saveSourceDocx(Id versionId, String fileName, String base64Docx)` → `Id` (ContentVersion). It stores the original Word file and sets `Document_Template_Version__c.Source_Docx_Id__c` to its ContentDocument Id. Only a Draft version takes a Word file (Template Studio saves the draft first); any other version is refused with `The Word file can only be saved on a draft version.`, so a published version keeps the source it was published with. When the version already has a source file the user can see, the upload becomes a new version of that file instead of a second file. Files over 3 MB are refused. For a Word template the file is the template and is checked first (see [`ODTemplateController`](#odtemplatecontroller-template-studio)).

### Template thumbnails

- `Document_Template__c.Thumbnail_Version_Id__c` (Text 18): the ContentVersion Id of an image of the template's first page, as saved before December 2026. Read in **Open Documents User**, edit in **Open Documents Admin**. `saveThumbnail` no longer writes it. `listTemplates` and `getTemplate` fall back to it only when the user can see no thumbnail File on the template (below); `getTemplate` also only while the File it points to still exists, so the Studio takes a new thumbnail when that File was deleted.
- `@AuraEnabled ODTemplateController.saveThumbnail(Id templateId, String base64Png)` → `Id` (ContentVersion). In user mode, with the checks of `saveTemplateImage`: the user needs edit access to the template, a locked template needs the Manage Locked Templates permission, and the type comes from the bytes (PNG, JPEG, GIF, BMP or WebP). Empty images and images over 500 KB are refused. The first save creates a File named `Thumbnail` linked to the template (`FirstPublishLocationId`); later saves add a version to that File (or to the File `Thumbnail_Version_Id__c` points to) while the user can see it, so a template keeps one thumbnail File. It does not update the template record, so a thumbnail never changes the template's last-edited date and user (`TemplateRow.lastEdited`, `lastEditedByName`) or its place in the gallery's Last edited sort. `listTemplates` and `getTemplate` return as `thumbnailVersionId` the latest version of the thumbnail File: a File linked to the template, titled `Thumbnail`, with one of the image extensions `saveThumbnail` writes (png, jpg, gif, bmp, webp), the most recently changed one if there are several. `listTemplates` reads it in its one query (a `ContentDocumentLinks` subquery), so listing stays one query round.
- Users who can read the template load the image with `ODFileImageController.getImage(thumbnailVersionId)`; `odStudioGallery` does so for the cards in view (see [Template Studio gallery](#template-studio-gallery)).
- `getTemplate` returns it as `TemplateDetail.template.thumbnailVersionId`.
- Template Studio captures the thumbnail in the browser from page 1 of its preview, so no extra render runs: `odStudioPreview.firstPage()` returns that page as a PNG data URL, and the helper `pageThumbnail(src)` in `odTemplateStudio/thumbnail.js` draws it 480 px wide (never wider than the page image) on a canvas and returns base64 PNG, or null where a canvas is unavailable. The Studio calls `saveThumbnail` after every successful publish, after the author picks a preview record (from the `rendered` event with `picked` true, so the thumbnail shows the record they chose), and once per session for an editable template whose `thumbnailVersionId` is null, as soon as a preview has rendered. When no current preview page exists (none yet, or an edit is still waiting for its preview), it saves from the next preview's `rendered` event. It never saves for a read-only (locked) template. Failures are ignored; the gallery shows its placeholder. The five sample templates give 34 to 59 KB thumbnails (A4, measured December 2026), so the thumbnail stays PNG.

### Word templates

Planned (decision of 15 December 2026, see [architecture.md](architecture.md#template-format)). These names are reserved for the issues that build Word templates; each issue updates its entry here when it ships. `ODDocxPackage`, `ODDocxNormalizer`, `ODDocxImages`, `ODDocxMerge`, `ODDocxLint`, `Template_Type__c` and saving, validating and publishing a Word template version (`ODTemplateController`) exist so far; the rest is planned.

- `Document_Template__c.Template_Type__c` (shipped): restricted picklist `HTML` (default), `Word` or `Block` (a content block, see [Content blocks](#content-blocks)), set when the template is created and never changed (`ODTemplateController.saveSettings` refuses it). Existing templates are `HTML`: a blank value reads as `HTML` (`ODMergeService.normaliseTemplateType`; constants `TEMPLATE_TYPE_HTML`, `TEMPLATE_TYPE_WORD`). `ODGenerateController.TemplateOption.templateType` and `ODTemplateController.TemplateDetail.template.templateType` carry it. Open Documents Admin can edit it; Open Documents User can read it. Nothing yet behaves differently for a Word template. A Word template's source of truth is the `.docx` file on its version (`Document_Template_Version__c.Source_Docx_Id__c`); its `Query_Tree__c` is filled from the file's tags at publish, as for HTML.
- Apex classes:

| Class              | Job                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ODDocxPackage`    | Opens a `.docx` with `Compression.ZipReader`, lists and reads its text parts, and writes it back with `Compression.ZipWriter`, copying unchanged parts, and checks it for macros, external relationships and oversized parts (shipped, see below)                                                                                                                                               |
| `ODDocxNormalizer` | Turns Word merge fields (MERGEFIELD) into tags, joins tags that Word split across runs, moves block tags that stand alone in a paragraph out of it, and moves a row's opening and closing block tags outside `<w:tr>` so the row repeats, and keeps and reports tags in text boxes, deleted text, notes and comments. Scans with `indexOf`; regular expressions only on one paragraph at a time |
| `ODDocxImages`     | Replaces a picture whose alt text is `{{image <expression>}}` with the File the expression gives, in the same box and position (shipped, see below)                                                                                                                                                                                                                                             |
| `ODDocxMerge`      | Normalises the document, header and footer parts, compiles them with `ODTemplateCompiler`, plans and resolves the data as for HTML templates, fills them with `ODMergeEngine` and returns the filled `.docx` (shipped, see below)                                                                                                                                                               |
| `ODDocxLint`       | Validation in Word terms: each problem is reported with the tag, the text before it and the part (`tag`, `near`, `part`), not an XML line and column (shipped, see below)                                                                                                                                                                                                                       |

- `ODDocxPackage` (public, `with sharing`) opens a `.docx` and writes it back:

```apex
public static ODDocxPackage open(Blob docx);
// Throws ODException ERR_NOT_ZIP ("The file is not a Word document (.docx): it could not be opened as a zip package.")
// for bytes that are not a zip (also empty or null), and ERR_NO_DOCUMENT ("The file is not a Word document (.docx):
// it has no word/document.xml part.") for a zip without word/document.xml.
public List<String> partNames(); // word/document.xml, then word/header*.xml and word/footer*.xml by name
public Boolean hasPart(String name);
public String readText(String name);           // UTF-8; null when there is no such part
public void putText(String name, String xml);  // replaces or adds a part
public void putBinary(String name, Blob data); // replaces or adds a part, e.g. word/media/od1.png
public Blob toBlob();
// Put parts are compressed again; every other entry is copied unchanged with ZipWriter.addEntry(ZipEntry),
// in the original order, so parts such as styles.xml never become Apex strings. Added parts come last.

public List<ODDocxPackage.Problem> check(); // empty when the file passes
// Problem { severity ('error' | 'warning'), code, part (null for the whole file), message }, all @AuraEnabled.
// Reads the file as it was opened; sizes come from the zip directory (ZipEntry.getUncompressedSize()).
public static final Integer MAX_ENTRIES = 2000;
public static final Integer MAX_PART_BYTES = 4 * 1024 * 1024;   // per mergeable part (partNames())
public static final Integer MAX_TOTAL_BYTES = 20 * 1024 * 1024; // all parts, uncompressed
public static final Integer MAX_METADATA_BYTES = 256 * 1024;     // [Content_Types].xml and each .rels part, which check() reads
```

| `code`            | Severity | When                                                                                                                                                                                                                                        | `part`                                                                |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `MACROS`          | error    | A VBA project part (`vbaProject.bin` in any folder, any letter case), or a `macroEnabled` or `vbaProject` content type in `[Content_Types].xml` (`.docm`, `.dotm`)                                                                          | the VBA part or `[Content_Types].xml`                                 |
| `TOO_MANY_PARTS`  | error    | More than `MAX_ENTRIES` zip entries                                                                                                                                                                                                         | null                                                                  |
| `PART_TOO_LARGE`  | error    | A mergeable part over `MAX_PART_BYTES` uncompressed, or `[Content_Types].xml` or a `.rels` part over `MAX_METADATA_BYTES` (the check must read these, so it refuses one it will not read)                                                   | the part                                                              |
| `TOO_LARGE`       | error    | Over `MAX_TOTAL_BYTES` uncompressed in all                                                                                                                                                                                                  | null                                                                  |
| `UNREADABLE_PART` | error    | A `.rels` part that is not well-formed XML or declares a DOCTYPE                                                                                                                                                                            | the part                                                              |
| `EXTERNAL_LINK`   | warning  | A relationship with `TargetMode="External"` that is not a hyperlink (attached template, linked picture; `unknown` when it has no `Type`); one per part. `.rels` parts are parsed as XML, so prefixes, line breaks and spacing do not matter | the part the `.rels` belongs to (`_rels/.rels` for the package's own) |

Upload (`saveSourceDocx`) and publish of a Word template refuse a file with any `error` (see [`ODTemplateController`](#odtemplatecontroller-template-studio)).

- Error code `PDF_NEEDS_RENDERER` (`ODGenerationService.ERR_PDF_NEEDS_RENDERER`), step `resolveTemplates`: a PDF was requested from a Word template with no user present and no hosted renderer, so no Docify conversion is available. The caller should ask for Word output or set up the hosted renderer. The request fails; it never returns a Word file instead. Word output from a Word template needs no renderer and works in every context. Until the hosted renderer converts Word templates (#219), `ODGenerationService` returns it for every PDF request on a Word template, whether or not the hosted renderer is set up. Message: `Template "<name>" is a Word template: here it makes Word (DOCX) files. A PDF from a Word template needs the Generate card in the browser or the hosted renderer. Ask for DOCX output instead.`
- Word output in `ODGenerationService` (shipped): a request whose template is a Word template and whose format (`Request.format`, else the template's `Output_Format__c`) is `DOCX` is filled with `ODDocxMerge` and saved as a File, with no renderer: `Document_Generation__c.Renderer__c` `Native`, `Output_Format__c` `DOCX`, no `Content_Hash__c`. The file name is `Request.fileName` or the merged `File_Name_Pattern__c` (blank: `{{Name}}`), with `.docx`. `Request.renderer` is ignored, and a watermark is not drawn (warning `Watermarks are drawn on PDF pages only, so the Word file has none.`). The email subject and body merge as for HTML templates. Requests for one template version share one compile (`ODDocxMerge.prepare`: the file, the file name pattern and the email texts) and one query set (`ODDocxMerge.resolve`); the version and its file are read in two user-mode queries. A version without a readable file fails with `MERGE_FAILED` (`Template "<name>" has no Word file that you can read.`). Before each record after the first, the rest of the call is queued (as for HTML) when CPU would pass 70% of the limit (current use plus twice the last record's CPU), heap would pass 60% (current use plus twice the last filled file's size), or the queries left would not cover the last record's queries plus those kept for saving. Word items in a pack are filled one by one in the same way.
- PDF from a Word template is the filled `.docx` converted by Docify: `odDocify` in the browser, the hosted renderer otherwise. The native renderer is never used for a Word template.

`ODDocxNormalizer` (shipped: joining split tags, moving block tags, reporting tags in places that are not filled):

```apex
public static String normalise(String partXml); // hoistBlocks(joinTags(partXml)): the compiler's input
public static ODDocxNormalizer.Result normalise(String partName, String partXml);
// Result { String xml; List<Finding> findings; List<String> mergeFields }: xml is normalise(partXml);
// findings name the tags in the part's text boxes and deleted text, which are not filled. partName is
// copied to each finding's part. mergeFields: the tag each Word merge field became ({{Name}}), in order.
public static List<ODDocxNormalizer.Finding> noteFindings(ODDocxPackage pkg);
// Tags in word/footnotes.xml, word/endnotes.xml and word/comments.xml (also tags split across runs).
// These parts are read only for this check; they are never merged, so their tags stay as typed.
// Finding { place, part, tags }, all @AuraEnabled. One Finding per place per part; tags are the distinct
// tags there in document order (Word quotes made plain). place is PLACE_TEXT_BOX ('textBox'),
// PLACE_DELETED_TEXT ('deletedText'), PLACE_FOOTNOTE ('footnote'), PLACE_ENDNOTE ('endnote') or
// PLACE_COMMENT ('comment'). ODDocxLint turns findings into UNSUPPORTED_PLACE (#156).
public static String joinTags(String partXml);
// For each paragraph that contains "{": collects its <w:t> texts, finds {{…}} and {{{…}}} in the joined
// text, and moves a tag that crosses run boundaries whole into the first of its runs. Inside a tag only,
// curly quotes and non-breaking spaces become plain ones and &amp; &lt; &gt; &quot; are decoded. Runs
// whose text changed are written as <w:t xml:space="preserve">; other runs and paragraphs without tags
// are copied byte for byte. The line break after the XML declaration is removed. In a paragraph that
// holds a text box (<w:txbxContent>, usually twice: mc:AlternateContent and its VML fallback), every "{"
// inside the text box becomes &#123;, so the compiler sees no tag and the filled file shows the tag as
// typed; only the paragraph's own runs are joined. A paragraph that holds paragraphs outside a text box
// is copied unchanged. Deleted text (<w:delText>) is not part of the joined text and its "{" become
// &#123; too; inserted text (<w:ins>) is joined as normal text. Paragraphs are found with indexOf; regular
// expressions run on one paragraph at a time, so parts of any size avoid "Regex too complicated".
// The result is compiler input: a decoded "&" or "<" inside a tag is valid XML again only once merged.
// An empty paragraph written <w:p …/> is skipped.
// Word merge fields (#271): before joining, each MERGEFIELD field in a paragraph without a text box
// becomes one run <w:r>[rPr]<w:t xml:space="preserve">{{Name}}</w:t></w:r>, where rPr is the <w:rPr> of
// the field's first result run with text (else of its first result run, else none). Both forms are read:
// <w:fldSimple w:instr="…"> (the element is replaced) and <w:fldChar w:fldCharType="begin"/> … "separate"
// … "end" runs with <w:instrText> (the field's runs are replaced; other elements between them, such as
// bookmarks and proofing marks, stay). The name is the first word after MERGEFIELD, or the quoted text;
// switches (\* MERGEFORMAT, \b, \f, …) are dropped. Left as they are: other fields (PAGE, NUMPAGES, DATE,
// TOC, …), merge fields whose name is not a field path (such as "First Name"), merge fields inside other
// fields, fields that span paragraphs, and every field of a paragraph with a run holding two <w:fldChar>.
public static String hoistBlocks(String partXml);
// Run after joinTags. Block tags are {{#if …}}, {{#unless …}}, {{#each …}}, {{else}}, {{else if …}},
// {{/if}}, {{/unless}} and {{/each}}.
// - A paragraph whose whole <w:t> text (trimmed) is one block tag is replaced by the bare tag. It stays when
//   it is the only paragraph of a table cell, or holds <w:sectPr>, <w:pageBreakBefore>, a <w:br …> with
//   attributes (page or column break), <w:drawing>, <w:pict>, <w:object>, a field (<w:fldChar>,
//   <w:fldSimple>), <w:sym>, a footnote, endnote or comment reference, or a <w:bookmarkStart>/<w:bookmarkEnd>
//   or <w:commentRangeStart>/<w:commentRangeEnd> without its partner in the paragraph. When it is the last
//   of several paragraphs in a cell, an empty paragraph with its <w:pPr> (less <w:numPr>) follows the tag,
//   so the cell ends with a paragraph whatever the block does. First and last in a cell skip white space
//   and self-closing bookmark, comment range, permission and proofing markers.
// - A table row whose first tag opens a block and whose last tag closes that same block (counting nested
//   blocks), with no text before the first or after the last and no {{else}} or {{else if …}} of that
//   block between them, has both tags moved outside <w:tr>…</w:tr>. "{{" inside markup (a picture's alt
//   text) is not a tag here. Only innermost rows: a row that holds a nested table is copied unchanged and
//   its inner rows are checked.
// Everything else is copied unchanged. Paragraphs and rows are found with indexOf.
```

`ODDocxImages` (public, `with sharing`; shipped: pictures in the body):

```apex
public static ODDocxImages prepare(ODDocxPackage pkg, List<String> partNames, List<String> sources);
// sources are the normalised parts in partNames() order; they are rewritten in place. A placeholder is a
// <w:drawing> whose alt text (the descr attribute of wp:docPr, and of pic:cNvPr, which Word writes too) is
// one {{image <expression>}} tag and nothing else; Word's curly quotes are read as plain ones. The first
// argument is the expression: a path, a quoted literal or a parenthesised sub-expression. The optional
// second argument (same forms) is the alt text: it is written into both descr attributes as {{argument}}
// and rendered with the document; without one the alt text is cleared; further arguments are ignored. In
// word/document.xml outside {{#each}}, the picture's <a:blip> points at a new relationship Id (rIdOd<N>,
// one per placeholder, skipping Ids already in word/_rels/document.xml.rels and Ids given to earlier
// placeholders). word/_rels/document.xml.rels is read only when the body contains {{image. In
// headers, footers and inside {{#each}} (where each copy would need its own relationship), and for a picture
// with no embedded blip, the alt text is kept as typed ("{" written &#123;, so it is not compiled) and a
// warning is added. Drawings are found with indexOf.
public Integer size();                    // number of placeholders
public String source(String separator);   // separator + '{{' + expression + '}}' per placeholder
public String apply(ODDocxPackage pkg, String body, List<String> values); // returns the body to write
// values are the rendered expressions, in placeholder order. A value is a ContentVersion (068) or
// ContentDocument (069) Id, 15 or 18 characters, or a Files URL (/sfc/servlet.shepherd/version|document/
// download/<id>, any host or query). The images are loaded in one ODFileImages.inline call (user mode; PNG,
// JPEG, GIF and BMP; at most ODFileImages.MAX_FILES and ODDocxImages.MAX_BYTES (3,000,000) bytes, less when
// the heap can't hold them). Each image becomes word/media/od<N>.<png|jpeg|gif|bmp> (one part per distinct
// image), a Relationship of type .../relationships/image in word/_rels/document.xml.rels, and a <Default>
// in [Content_Types].xml when the extension has none; the picture's SVG version (the a:ext
// {96DAC541-7B7A-43D3-8B79-37D633B846F1} in its <a:blip>), which Word would show instead, is removed. A
// placeholder the merge left out (false {{#if}}) loads nothing. A blank value, a value that is not a
// File, or a File ODFileImages leaves out points the picture back at the template's relationship (the
// template's picture stays, with its SVG version) and adds a warning.
public final List<String> warnings;
// "The picture with alt text {{image X}} is in a header or footer, where pictures can't be replaced yet, so
// the template's picture was kept." / "... is inside a repeated block ({{#each}}), where ..." / "... has no
// image for this record, so ..." / "... gets "<value>", which is not an image from Files, so ..."; and the
// ODFileImages warnings with "so it was left out." replaced by "so the template's picture was kept.".
```

`ODDocxMerge` (public, `with sharing`; shipped: one record, Word output):

```apex
public static ODDocxMerge.Result fill(Blob docx, String rootObject, Id recordId);
// Result { Blob docx; List<String> warnings; Integer cpuMs; Integer heapBytes }
// 1. ODDocxPackage.open, then ODDocxNormalizer.normalise on each part of partNames(), then
//    ODDocxImages.prepare on the normalised parts.
// 2. The parts are joined with U+0001 (not allowed in XML, so never in a part), followed by
//    ODDocxImages.source (one U+0001 and {{expression}} per picture placeholder), and compiled once with
//    ODTemplateCompiler.compile(source, false) (no HTML tracking). Errors throw ODException with the first
//    error's message (no line or column).
// 3. ODQueryPlanner.plan and ODDataResolver.resolve (user mode, fields the user can't read stripped), as for
//    an HTML template; $ variables from ODMergeEngine.defaultGlobals, $Record from ODMergeService.recordGlobal.
// 4. ODMergeEngine.render once with Options.xmlText = true (see below), then split back into parts
//    with indexOf. A line feed inside a <w:t> (with any carriage return just before it) becomes
//    </w:t><w:br/><w:t xml:space="preserve"> in the same run; line feeds elsewhere are kept.
// 5. ODDocxImages.apply adds the pictures' images to the package, then every part of partNames() is
//    written with ODDocxPackage.putText; other parts are copied unchanged.
// warnings: plan warnings, then data warnings ("You don't have access to Account.Description, so it was
// left blank."), then merge warnings, worded exactly as for an HTML template, then ODDocxImages warnings.
// Throws ODException: ODDocxPackage.ERR_NOT_ZIP / ERR_NO_DOCUMENT; ERR_NO_RECORD ("Record not found, or you
// don't have access to it.") for a null, deleted or unreadable record; "This template is for <root> records,
// not <type>." for a record of another object; ERR_PARTS when a block opened in one part (body, header,
// footer) is closed in another and the parts no longer split.

public static ODDocxMerge.Prepared prepare(Blob docx, String rootObject, String fileNamePattern,
  Map<String, String> plainTexts, Map<String, String> htmlTexts);
// Steps 1 and 2 once, and the plan (Prepared.plan) of the file's tags, the file name pattern (null: no file
// name; blank: {{Name}}; with errors: a warning and {{Name}}) and the texts: plainTexts merge without escaping
// (an email subject), htmlTexts escaped as HTML (an email body); a text with errors is returned as it is.
public static ODDataResolver.Result resolve(ODDocxMerge.Prepared p, Set<Id> recordIds); // one query set
public static ODDocxMerge.Result render(ODDocxMerge.Prepared p, ODDataResolver.Result data, Id recordId, ODLocale locale);
// Steps 4 and 5 for one record of data (null locale: the running user's). Result.fileName is the merged
// pattern with .docx; Result.texts the merged texts by key. Throws ERR_NO_RECORD when the record is not in
// data. fill(docx, rootObject, recordId) is prepare (no file name or texts), resolve and render.

public static Map<String, Set<String>> fieldPaths(Blob docx);
// The field paths of the file's tags (step 1 and 2 above), keyed by loop context as
// ODTemplateCompiler.Template.collectFieldPaths returns them; publish plans them into Query_Tree__c.
public static Map<Id, Blob> loadFiles(Set<String> contentDocumentIds);
// The latest version of each File the user can read (user mode, one query), by ContentDocument Id. Blank
// values, values that are not ContentDocument Ids, and missing or unreadable Files are left out.
public static Id toDocumentId(String value); // the value as a ContentDocument Id, or null
```

`ODMergeEngine.Options.xmlText` (Boolean, default false; `ODDocxMerge` sets it): the output goes into Word XML text, not HTML. With it:

- Every value loses the control characters XML 1.0 forbids (U+0000 to U+0008, U+000B, U+000C, U+000E to U+001F; tab, line feed and carriage return stay) and is escaped `& < > " '` as text. Template text is not changed.
- `{{{ }}}` prints its value escaped as text, like `{{ }}`, and adds one warning per tag path: `{{{<path>}}} was printed as text, because a Word template can't hold HTML.`
- `image`, `qr` and `barcode` print nothing and add one warning per helper: `The <helper> helper prints HTML, which a Word template can't hold, so it was left out.`
- `lines` returns its text with each line break as a line feed (no `<br>`); `ODDocxMerge` turns it into `<w:br/>`.
- With it false (the default) nothing changes.

`ODDocxLint` (public, `with sharing`; shipped: checks a Word template without filling it):

```apex
public static List<ODDocxLint.Finding> validate(Blob docx, String rootObject);
// Finding { severity, code, tag, near, part, message }, all @AuraEnabled. Empty list = the template is valid.
// severity: 'error' (the merge fails or the filled file breaks) or 'warning' (ODDocxPackage.SEVERITY_*),
//   or 'info' (ODDocxLint.SEVERITY_INFO) for a note that needs no change (MERGEFIELD_CONVERTED).
// tag: the tag as it stands in the file, at most 60 characters (longer ones end with "…"); null when none.
// near: up to 60 characters of document text just before the tag (<w:t> text and block tags moved out of
//   their paragraphs; a space for each paragraph end, tab and line break; white space collapsed; XML escapes
//   decoded); null when there is none or for UNSUPPORTED_PLACE.
// part: 'Body', 'Header' or 'Footer' (any header or footer part); 'Footnotes', 'Endnotes' or 'Comments' for
//   UNSUPPORTED_PLACE in those parts; null for a field warning no tag explains.
// message: short, worded for the author; it does not repeat the tag.
// 1. ODDocxPackage.open, then ODDocxNormalizer.normalise on each part of partNames(), as ODDocxMerge does.
// 2. Each part is compiled on its own with ODTemplateCompiler.compile, so a block opened in one part and
//    closed in another is reported in both (BLOCK_NOT_CLOSED and BLOCK_NOT_OPENED).
// 3. The field paths of all parts are planned once with ODQueryPlanner.plan (describes only, no records);
//    each planner warning is reported at every tag that uses the path. Skipped when rootObject is blank.
// Order: per part (body, then headers and footers by name) by position, then the part's text box and
// deleted-text tags; then tags in notes and comments (ODDocxNormalizer.noteFindings); then field warnings
// no tag explains. Throws ODException: ODDocxPackage.ERR_NOT_ZIP / ERR_NO_DOCUMENT, and the planner's
// error when rootObject does not exist. The JSON of 10 findings is under 2,000 characters.

public static List<ODDocxLint.Finding> validateFile(Blob docx, String rootObject);
// The whole check, for upload, validateWord and publish: first ODDocxPackage.check() problems as findings
// (code MACROS, TOO_MANY_PARTS, PART_TOO_LARGE, TOO_LARGE, UNREADABLE_PART or EXTERNAL_LINK; part is the
// zip part name or null; tag and near null). When one of them is an error the tags are not read and only
// those are returned; otherwise validate(docx, rootObject) follows.
public static Boolean hasErrors(List<ODDocxLint.Finding> findings); // a finding with severity 'error'
public static String describe(ODDocxLint.Finding f);  // "<tag>: <message> (<part>)", leaving out what is null
```

| `code`                 | Severity | When                                                                                                                                                                                                                            |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNKNOWN_FIELD`        | warning  | The planner can't load a field or child list the tag uses (missing, not readable, not a lookup, too deep); the message is the planner warning without its leading tag and "It will be blank." The merge leaves it blank         |
| `BLOCK_NOT_CLOSED`     | error    | `{{#if}}`, `{{#unless}}` or `{{#each}}` without its end tag in the same part (message "Not closed. Add {{/if}}."), or an end tag that closes an outer block while an inner one is open ("Expected {{/each}} but found {{/if}}") |
| `BLOCK_NOT_OPENED`     | error    | `{{/if}}`, `{{/unless}}` or `{{/each}}` with no opening tag before it in the same part                                                                                                                                          |
| `BLOCK_SPANS_CELLS`    | error    | A block whose opening tag, `{{else}}` and end tag are not in the same table cell, or that opens in a table row and closes outside it, after rows were moved (see `hoistBlocks`). Reported once, at the opening tag              |
| `UNSUPPORTED_PLACE`    | warning  | A tag in a text box, tracked deletion, footnote, endnote or comment (`ODDocxNormalizer` findings); one per tag. It stays in the filled file as typed                                                                            |
| `RAW_TAG`              | error    | A `{{{ }}}` tag, which writes its value unescaped into the XML                                                                                                                                                                  |
| `HTML_HELPER`          | error    | A tag that calls `image` (except in markup such as a picture's alt text), `qr`, `barcode` or `lines`, which produce HTML                                                                                                        |
| `SYNTAX`               | error    | Any other compiler error; the message is the compiler's                                                                                                                                                                         |
| `MERGEFIELD_CONVERTED` | info     | A Word merge field (`MERGEFIELD Name`) that is filled as `{{Name}}` (`ODDocxNormalizer.Result.mergeFields`); one per field, at the tag. Needs no change                                                                         |

Tag placement rules (the language is the one in [Template language](#template-language); these say where tags go in a Word file):

- Word merge fields (Insert > Quick Parts > Field > MergeField, shown as «Name») work as tags: `MERGEFIELD Name` is filled as `{{Name}}` with the field result's formatting, and its switches are dropped. The name must be a field path (`Name`, `Owner.Name`); other merge fields, and merge fields inside other fields such as IF, stay as Word fields. `ODDocxLint` reports each converted field as `MERGEFIELD_CONVERTED` (info).
- A tag may mix formatting (for example half bold); the filled value takes the formatting of the tag's first character. Word's curly quotes and non-breaking spaces inside a tag are read as plain ones.
- Block tags on their own line: a paragraph whose only text is `{{#if …}}`, `{{else}}`, `{{/if}}`, `{{#unless …}}`, `{{/unless}}`, `{{#each …}}` or `{{/each}}` is removed and leaves no empty line, so the paragraphs between show, hide or repeat whole. A block tag inside a paragraph with other text works on that text only.
- Row repeat: put `{{#each Children}}` at the start of the first cell of a table row and `{{/each}}` at the end of the last cell (or both around the content of a one-cell row); the whole row repeats once per child record, keeping the table's style. `{{#if}}` and `{{#unless}}` placed the same way show or hide the row. A block with `{{else}}` works inside the row's cells, not on the whole row. In a nested table this works on the inner table's rows. A block tag that is a cell's only paragraph stays in place, because a cell must keep a paragraph.
- Pictures: set a picture's alt text to `{{image Field}}` (or `{{image "068…"}}`) to replace it with that image from Files (PNG, JPEG, GIF or BMP), in the same box and position; the image is stretched to the picture's box. A second argument is the filled picture's alt text, for screen readers: `{{image Logo__c "Company logo"}}`; without one the alt text is left empty. Body only: pictures in headers, footers and `{{#each}}` blocks keep the template's picture, with a warning, as does a picture whose File is missing or unreadable.
- Tags work in the body, headers, footers and table cells. Tags in text boxes, footnotes, endnotes, comments, content controls and tracked deletions are not supported, and `ODDocxLint` reports them. Tags in text boxes and deleted text stay in the filled file as typed instead of failing the merge; inserted text (tracked insertions) is filled like normal text. `{{{raw}}}` prints escaped text, and `image` (as a tag in text), `qr`, `barcode` and `chart` print nothing; each adds a warning (see `ODMergeEngine.Options.xmlText`). `ODDocxLint` reports `{{{raw}}}` as `RAW_TAG`, and `image` outside a picture's alt text, `qr`, `barcode`, `chart` and `lines` as `HTML_HELPER`.
- Limits: the file is at most 3 MB; the merged `word/document.xml` at most about 2.5 million characters in a synchronous transaction.

### Bulk parallel jobs

- `Document_Settings__mdt.Bulk_Parallel_Jobs__c` (Number 2,0; 1 to 40; the shipped `Default` record has 1): the most background jobs one bulk run may use at the same time. Those jobs share the org's asynchronous Apex capacity (jobs running at once, and the Apex flex queue) and its daily asynchronous Apex allowance with every other job in the org, so raise it only when the org has room.
- `ODSettings.bulkParallelJobs()` → `Integer`: the value clamped to 1..`ODSettings.MAX_BULK_PARALLEL_JOBS` (40); blank or below 1 returns 1.
- The setup wizard does not edit it; `ODSetupController.saveSettings` keeps the stored value. Only `ODBulkRun.start` reads it. Every bulk entry point starts its run through `ODBulkRun.start`: the Generate Documents list button (`ODGenerateController.startBatch`) and the Flow action (`ODBatchGenerateAction`). With the setting at 1 (the default) each still starts one `ODBatchGenerate` job, as before.
- `ODBulkRun.start(Id templateId, List<Id> recordIds)`, `ODBulkRun.start(Id templateId, List<Id> recordIds, ODBatchGenerate.Options o)` and `ODBulkRun.start(Id templateId, String templateName, List<Id> recordIds, Integer scope, ODBatchGenerate.Options o)` → `Id` (the first job started: an `AsyncApexJob` Id either way). The long form takes the template by Id or, when the Id is null, by name, and `scope`, the records per transaction when the run is one batch job (`ODBatchGenerate.scopeFor(scope, o)`; null is the default 10). Parallel slices don't use `scope`. Options that `ODBatchGenerate.withOptions` refuses throw `ODException` before any job starts. With `bulkParallelJobs()` above 1 and no consolidated output requested (`o` null or `o.consolidates()` false), it splits the record Ids, in order, into `min(bulkParallelJobs(), records / ODBulkRun.MIN_SLICE_RECORDS)` slices (`MIN_SLICE_RECORDS` is 25), further capped by the Queueable jobs this transaction may still enqueue (`Limits.getLimitQueueableJobs() - Limits.getQueueableJobs()`). Slice sizes differ by at most one record. A slice holds at most `ODBulkRun.MAX_SLICE_RECORDS` (200) records: when the slices would be larger (for example more than 2,000 records with the setting at 10), it starts one batch job instead. It enqueues one `ODGenerationJob` per slice, so each slice keeps that job's behaviour: `generateAll`, and the rest of the slice chained to a further job as Queued rows, which that job's finalizer marks Failed if it dies. A slice's first job saves no row before it finishes, so if it dies its records have no `Document_Generation__c` row; the 200-record cap keeps slices well inside the limits. Slices run independently: one failing does not stop the others. When this leaves one slice or fewer, or slices over the cap, it starts one `ODBatchGenerate` job with the scope `ODBatchGenerate.scopeFor(scope, o)`: a null `scope` is the default 10 here, not the estimate `ODBatchGenerate.run` uses for a null scope ([Data budget](#data-budget)).

### List view generation

Users select records in a list view and generate one document per record in the background (`ODBulkRun`: one `ODBatchGenerate` job, or parallel `ODGenerationJob` slices when `Bulk_Parallel_Jobs__c` is above 1).

- List button **Generate Documents** (`OD_Generate_Documents`: `massActionButton`, requires row selection, opens a Visualforce page) on Account, Contact, Opportunity and Case. Each object has its own page, because a standard set controller is tied to one object: `ODListViewGenerateAccount`, `ODListViewGenerateContact`, `ODListViewGenerateOpportunity`, `ODListViewGenerateCase` (`recordSetVar`, extension `ODListViewController`, body in the Visualforce component `ODListViewRedirect`). Admins add the button to the object's list view button layout (Search Layouts, List View).
- `ODListViewController(ApexPages.StandardSetController)` reads the selected Ids and exposes `objectApiName`, `recordCount`, `targetUrl` and `message`. The page sends the user to `targetUrl` with `sforce.one.navigateToURL` (replacing the history entry): `/lightning/cmp/c__odBulkGenerate?c__objectApiName=<object>&c__recordIds=<Id,Id,…>&c__filterName=<list view Id>` (`<ns>__odBulkGenerate` in a namespaced package). With no selection, or more than `MAX_BATCH_RECORDS`, `targetUrl` is blank and `message` says why.
- `odBulkGenerate` (target `lightning__UrlAddressable`; also takes `@api objectApiName` and `@api recordIds`) lists the templates, starts the batch and polls its progress every 3 seconds until it finishes. Under the template picker, **One file for the whole run** has two checkboxes, **Also make one ZIP** and **Also make one combined PDF** ([Consolidated bulk output](#consolidated-bulk-output)), both off by default. Above `MAX_CONSOLIDATED_RECORDS` (500) selected records the ZIP is disabled, with the reason below it; the combined PDF stays available for every run the page can start (`MAX_BATCH_RECORDS`). For a Word template (`templateType` `Word`) the combined PDF is disabled, because it is built from the template's HTML. A disabled option is never sent.

```apex
public static final Integer MAX_BATCH_RECORDS = 2000; // ODGenerateController

@AuraEnabled(cacheable=true) public static List<TemplateOption> getTemplatesForObject(String objectApiName);
// the same templates getTemplates returns for a record of that object

public static Id startBatch(Id templateId, List<Id> recordIds); // Apex callers: no ZIP, no combined PDF
public static Id startBatch(Id templateId, List<Id> recordIds, Boolean zip, Boolean combinedPdf); // Apex callers: nothing skipped
@AuraEnabled public static Id startBatch(Id templateId, List<Id> recordIds, Boolean zip, Boolean combinedPdf, Boolean skipUnchanged);
// Starts the run with ODBulkRun.start(templateId, recordIds) and returns its first AsyncApexJob Id: the
// ODBatchGenerate job (default scope 10), or the first ODGenerationJob slice when Bulk_Parallel_Jobs__c is
// above 1 and the selection is large enough to split. Blank and repeated Ids are dropped.
// Refuses: an empty selection ("Select at least one record."), more than MAX_BATCH_RECORDS, a template that
// prepare would refuse (not found in user mode, Required_Permission__c, inactive, unpublished), Ids that are
// not of the template's root object, and users without read access to that object or create access to
// Document_Generation__c. Record sharing is checked per record during the run, in user mode, as for every
// server-side generation: a record the user can't read becomes a Failed generation.
// zip and combinedPdf (null counts as false) set ODBatchGenerate.Options.zip and combinedPdf, with no linkToId
// and no fileName: the files are saved to the running user's own files, named "<template name> <date and
// time>", and each record still gets its own file. Either one keeps the run in one batch job; a ZIP refuses
// more than ODBatchGenerate.MAX_CONSOLIDATED_RECORDS records with withOptions' message. combinedPdf for a
// Word template is refused with ODBatchGenerateAction's message (its documents are Word files).
// skipUnchanged (null counts as false) sets ODBatchGenerate.Options.skipUnchanged; it does not change how
// the run is split into jobs.

public static BatchProgress getBatchProgress(Id jobId, Id templateId, List<Id> recordIds); // a run without a ZIP or combined PDF
public static BatchProgress getBatchProgress(Id jobId, Id templateId, List<Id> recordIds, Boolean zip, Boolean combinedPdf); // a run that skips nothing
@AuraEnabled public static BatchProgress getBatchProgress(Id jobId, Id templateId, List<Id> recordIds, Boolean zip, Boolean combinedPdf, Boolean skipUnchanged);
// zip, combinedPdf and skipUnchanged: what the run was started with (null counts as false).
// jobId is the Id startBatch returned: the run's first job.
// BatchProgress: jobStatus, jobError, total, succeeded, failed, skipped, queued, finished,
//   failures: [ { generationId, generationName, recordId, recordName, error } ] (at most 100),
//   outputs: [ { generationId, generationName, recordId, recordName, contentDocumentId } ] (at most 200),
//   consolidated: [ { generationId, generationName, format, contentDocumentId, downloadUrl, recordCount, message } ]
```

- Progress counts the latest `Document_Generation__c` per selected record among the rows the job's submitter created, for any version of the template, since the job was created (all read in user mode), leaving out Prepared rows (a Generate card opened on the record). Succeeded and Failed rows count as such; Queued and Running rows (including those `ODGenerationJob` finishes later) and records with no row yet count as queued.
- A run is identified by its first job Id. A batch run is that one job. A parallel run ([Bulk parallel jobs](#bulk-parallel-jobs)) has one `ODGenerationJob` per slice, all enqueued by `ODBulkRun.start` in one transaction, and their Ids are stored nowhere (no new object or field). So the run's jobs are the running user's Queueable jobs of the first job's class whose `CreatedDate` is from the first job's to 10 seconds after it (`ODGenerateController.RUN_WINDOW_SECONDS`; read in user mode, oldest first). A job chained later for the rest of a slice is not looked for: its documents are Queued rows, which keep the run pending. If the same user starts another parallel run within those 10 seconds, its jobs count with this run, which can only keep `finished` false a little longer.
- `jobStatus` is the run's status across those jobs: while any job has not finished, the `Status` of the first one that hasn't (so the run is pending while any slice is); otherwise `Failed` if any job failed, else `Aborted` if any was aborted, else `Completed`. `jobError` is the first non-blank `ExtendedStatus` among them, oldest job first.
- `finished` is true when every job of the run is Completed, Failed or Aborted and no row is Queued or Running (and, for a run with a ZIP or combined PDF, once those files are saved; see `consolidated` below). Records that still have no row then count as failed, with `jobError` (or "No document was generated.") as the error. Only the running user's own jobs are read; another user's job Id returns `jobStatus` null and progress from the rows alone.
- `skipped` is 0 until `finished`. A skipped record gets no generation, so the run leaves nothing to read for it and it counts as `queued` while the run is going. When the run asked for `skipUnchanged` and every one of its jobs has completed without an error (`jobStatus` `Completed`, `jobError` blank), a record with no generation from the run counts as `skipped` if it has what the run compares with (a `Succeeded` generation of the template with a file and a content hash, read in user mode, 200 records per query), and as failed otherwise. When a job reported an error the run can't tell which records it checked, so every record without a generation is a failure with that error; run it again to check them. Skipped records are not in `succeeded` or `outputs`. A run that was not started with `skipUnchanged` has no skipped records, so the flag must be the one `startBatch` got.
- `outputs` is empty until `finished`; then it lists the succeeded records in selection order, each with its generation and the generated File (`contentDocumentId` from `Output_File_Id__c`). `recordName` (in failures and outputs) is the record's name field where the user can read it, otherwise null.
- `consolidated` is empty until `finished`; then it has the run's ZIP and combined PDF, when it asked for them: the first consolidated `Document_Generation__c` row (`Record_Count__c` not null) of each `Output_Format__c` (`PDF`, `ZIP`) that the running user created for the template since the run's job was created, with `Record_Id__c` the running user (read in user mode, oldest first). `ODBatchGenerate.finish` builds and saves them in a transaction of its own after the batch job is already `Completed` (seen in a scratch org: rows 2 seconds after the job's `CompletedDate` for 5 records), so a run started with `zip` or `combinedPdf` must pass the same values to `getBatchProgress`: `finished` then stays false, with `jobStatus` `Completed` and nothing `queued`, until each requested format has its row. If a row is still missing 600 seconds after the job's `CompletedDate`, or the job failed, was aborted or has an `ExtendedStatus`, the run is finished and that format is listed with only `format` and `message` (`The file was not saved: the background job ended before it was built.`, with the job's error when there is one). While it waits, `odBulkGenerate` shows `The documents are done. Building the ZIP and combined PDF; you can leave this page.` `contentDocumentId` and `downloadUrl` (`ODGenerationService.downloadUrl`) are null when the file could not be built; `message` is then the reason, and otherwise the records left out of the file (`Left out 2 of 200 records: …`) or null. `recordCount` is the records in the file.
- With one of them, `odBulkGenerate`'s progress line says so (`Generating 5 documents, then a ZIP and a combined PDF of them. You can leave this page; each file is saved to its record, and the ZIP and combined PDF to your own files.`), and when finished **One file for the whole run** lists each file (`Combined PDF (5 records)`, `ZIP of all files (5 records)`) with a download link (**Download combined PDF**, **Download ZIP**) and its `message`, if any.
- `odBulkGenerate` has a checkbox **Skip records whose document is unchanged** (`.od-skip`, off by default) under the two file options, with a line saying when a record is skipped and that a deleted file is generated again. A run started with it shows a fourth count, **Skipped** (`.od-count-skipped`), the progress line `Checking 3 records and generating the documents that changed. You can leave this page; each file is saved to its record. Unchanged records are counted when the run ends.` and, when records were skipped, `Finished: 1 generated, 2 unchanged and skipped.` (with `, 1 failed` when some failed).
- `odBulkGenerate` shows the counts and a plain progress line (`Generating 3 documents. You can leave this page; each file is saved to its record.`), never the job status. When finished it offers **Back to list** (the list view it came from), **View in generation log** (the `Document_Generation__c` list view `Created_Today`) and **Generate with another template**, and a collapsible list of the generated files, each with a link to its record and one to its File.

### Template access control

Two fields on `Document_Template__c` and one custom permission. `ODTemplateAccess` holds the checks; every entry point calls it, so the rules hold in Apex and not only in the UI.

- `Locked__c` (Checkbox, default false). A locked template, its settings and its versions can be changed only by users with the custom permission `Open_Documents_Manage_Locked_Templates` (label Manage Locked Templates; granted by **Open Documents Admin**). Only those users can lock or unlock a template. `ODTemplateController.saveDraft`, `publish`, `saveSettings`, `saveSourceDocx`, `saveTemplateImage` and `saveThumbnail` refuse otherwise with `Template "<name>" is locked. Only users with the Manage Locked Templates permission can change it.` Two validation rules apply the same rule to every other path (record pages, the API, other Apex): `Document_Template__c.Locked_Template` and `Document_Template_Version__c.Locked_Template`. Locking does not stop deletion; control that with object delete access.
- `Required_Permission__c` (Text 255). Blank: everyone with access to the template may use it. Otherwise the API names of one or more custom permissions, separated by commas (namespace prefix included for a permission from another package, `ns__Name`). Only users with at least one of them (`FeatureManagement.checkPermission`) see the template and can generate from it:
  - `ODGenerateController.getTemplates` and `ODFindTemplatesAction` leave it out; `getPacks` leaves out packs that contain it.
  - `ODGenerateController.prepare`, `generateNative` and `preparePack` throw `You don't have permission to use template "<name>".`
  - `ODGenerationService.generateAll` and `generatePack` (so REST, the Flow and Agentforce action, `ODBatchGenerate` and `ODGenerationJob`) return `success` false with the same message and log a Failed generation.
  - Template Studio (`ODTemplateController`) is not filtered: authors manage restricted templates. `saveSettings` normalises the value to `Name1, Name2`, refuses names that are not valid API names, and, when the user can read `CustomPermission`, names that don't exist.
  - The restriction is not record sharing. A user with read access to `Document_Template__c` can still open the record itself; make the object Private and share it if a template's content is confidential.
- `ODTemplateAccess` (public, `with sharing`): `MANAGE_LOCKED`, `canManageLocked()`, `canEdit(Document_Template__c)`, `checkEditable(Document_Template__c)`, `canUse(Document_Template__c)`, `canUse(String requiredPermission)`, `checkCanUse(Document_Template__c)`, `noAccessMessage(String templateName)`, `permissionNames(String)`. Permission checks are cached per user and name for the transaction.
- `ODTemplateController.TemplateDetail.template` gains `locked`, `requiredPermission`, `canEdit` (false when locked and the user lacks the custom permission) and `canManageLocked`; `TemplateRow` gains `locked`, `canEdit` (as on `TemplateDetail`) and `requiredPermission`. Template Studio shows a Locked badge, opens a locked template read-only for users who can't edit it, and has Locked and Required permission settings.

### Setup

`ODSetupController` backs the setup wizard on the Open Documents home page:

- `@AuraEnabled getStatus()` → `{ adminCount, userCount, templateCount, hasSamples, hasGenerated, settings: { hostedEnabled, namedCredential, warnOnNativeFallback, brandPrimaryColor, brandLogoUrl, brandCompanyName, maxChildRows, publishEvents, emailFromAddress, emailLogActivity, emailAllowedDomains, emailFromAutomation }, branding: <ODBranding.get() resolved values>, emailDeliverability: Boolean }`.
- `@AuraEnabled searchUsers(String term)` → `[ { id, name, email, hasAdmin, hasUser } ]`.
- `getStatus().settings` also has `maxChildRows` and `publishEvents` (see [Generation events](#generation-events)), and the email settings `emailFromAddress`, `emailLogActivity`, `emailAllowedDomains` (normalised `a.com, .b.com`) and `emailFromAutomation`, which `saveSettings` accepts under the same keys (an invalid address or domain is refused). The wizard's Email step edits them and shows deliverability; `branding` is `ODBranding.Brand.toMap()` (`primarycolor`, `textcolor`, `logourl`, `companyname`, `source` = `settings`, `theme` or `default`). `adminCount` and `userCount` are null when the user can't read permission set assignments.
- `@AuraEnabled assignPermissionSet(List<Id> userIds, String which)` → `Integer` (new assignments; users who already have it are skipped): `which` is `Admin` or `User`. Admin users only (the caller needs the Manage Users or Assign Permission Sets permission).
- `@AuraEnabled saveSettings(Map<String, Object> values)` → deployment Id. It writes the `Document_Settings.Default` custom metadata record through `Metadata.Operations.enqueueDeployment`. Keys are the camelCase names used in `getStatus().settings` (`hostedEnabled`, `namedCredential`, `warnOnNativeFallback`, `brandPrimaryColor`, `brandLogoUrl`, `brandCompanyName`, `maxChildRows`, `publishEvents`, `emailFromAddress`, `emailLogActivity`, `emailAllowedDomains`, `emailFromAutomation`); a blank value clears the override. The wizard polls `getDeploymentStatus` every second for up to 90 seconds.
- `@AuraEnabled getDeploymentStatus(Id deploymentId)` → `Pending`, `Succeeded` or `Failed: <message>`. The `Metadata.DeployCallback` (`ODSetupController.DeployCallback`) records each result in the protected list custom setting `Document_Setup_Status__c` (Name = deployment Id; `Status__c`, `Message__c`; the 50 most recent are kept). `saveSettings` also needs Customize Application or Modify Metadata.
- `@AuraEnabled testHostedConnection()` → `{ ok, status, ms, message }`. It calls `GET callout:<NamedCredential>/v1/health`.
- `@AuraEnabled getActionPlacement()` → `[ { objectName, layoutFullName, layoutName, hasAction } ]`: the page layouts of Account, Contact, Opportunity and Case that exist in the org and whether each has the `OD_Generate_Document` quick action in its Lightning actions (`platformActionList`). Apex can't list layouts, so it checks the standard names `<Object> Layout` and `<Object> (Marketing|Sales|Support) Layout` through `Metadata.Operations.retrieve` (10 names per call); `layoutFullName` is the Metadata API name (`Account-Account %28Sales%29 Layout`), `layoutName` the readable one.
- `@AuraEnabled addActionToLayouts(List<String> layoutFullNames)` → deployment Id, or null when every layout already has the action. It adds the action to the given layouts (any layout of the four objects, by Metadata API name) in one `Metadata.Operations.enqueueDeployment`, polled with `getDeploymentStatus`. A layout with its own Lightning action list gets the action last; a layout that still inherits its actions gets an explicit list: the action first, then the standard buttons (`Edit`, `Delete`, `Clone`, `ChangeOwnerOne`, `ChangeRecordType`, `Share`, `RecordShareHierarchy`, `PrintableView`, less its `excludeButtons`), its `customButtons` and its publisher actions (its own `quickActionList`, or the `Global-Global Layout` publisher actions when it has none; the call is refused if that layout can't be read), so the record page keeps what it showed. Known gaps of that conversion: object-specific standard buttons (such as Account Hierarchy, Submit for Approval, Close Case, `AssignRecordLabel`) are not added, because one name that isn't valid in an org fails the whole deployment, and a profile assigned a global publisher layout other than `Global Layout` sees that layout's actions replaced by `Global Layout`'s. Both methods need Customize Application or Modify Metadata, like `saveSettings`. Installed from a managed package, the deployment also needs the subscriber's "Deploy metadata from non-certified package versions via Apex" setting until the package passes security review, because layouts are not package metadata.
- `hasGenerated` is true when the user can see at least one `Succeeded` Document Generation record.
- The wizard is the only setup checklist on Home. It counts only its required steps (Permissions, Templates, Generate action, Generation log, First document from `hasGenerated`) and reads "N steps to do", or "Setup complete" when they are done. The Generate action step loads `getActionPlacement` alongside `getStatus`: it lists each layout as Added or Not added, with a checkbox (on by default) for each layout that lacks the action, and **Add to selected layouts** calls `addActionToLayouts` and polls `getDeploymentStatus` as a settings save does ("The action was not added: <reason>" on failure), then reloads. The step is Done when every listed layout has the action. When the layouts can't be read (no Customize Application, or the call fails) or none of the standard names exist, the step is checked by hand and the progress adds ", 1 to check by hand". The manual instructions (page layout editor, Dynamic Actions, other objects) sit under an **Other ways** disclosure, open only when the layouts can't be listed, and a "Bulk generate from list views" part names the `OD_Generate_Documents` list button with a link to each object in Object Manager (Search Layouts for Salesforce Classic, List View). Once the required steps are done the card folds to its progress line with a Review button. It loads the render engine (`odDocify.loadEngine`) and shows the result as a status line in its header; when the engine fails, Render engine becomes a required step with the reason. When the steps are not shown (`getStatus` failed, or the card is folded) an engine failure shows in the card body (`.od-engine-error`) instead. `@api canGenerate` (`odHome` passes true when `getMetrics` succeeded, false when it failed, undefined while loading) only changes the text when `getStatus` fails: true says setup is for admins and that the user can generate (no permission set hint when the error is about `ODSetupController`); false adds "you need the Open Documents User or Open Documents Admin permission set". Users with only Open Documents User have no access to `ODSetupController`. Its refresh button fires `refresh`, which `odHome` uses to reload the Activity card. Branding, Rendering and Email are optional settings shown as Default or Customised (Branding is Customised when any of `brandPrimaryColor`, `brandLogoUrl` or `brandCompanyName` is saved; Rendering warns when the hosted renderer is on without a Named Credential).

### Hosted renderer service

`hosted/` contains a stateless HTTP service that runs the same Docify WebAssembly build in Node.

| Endpoint           | Request                                                                                                               | Response                                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/render`  | JSON `{ html, pageSize, orientation, marginMm, fileName, format, watermark? }`; `format` is `pdf` (default) or `docx` | the document bytes, with `X-Page-Count` and `X-Render-Ms` headers, and `X-Watermark: applied` when it drew `watermark` |
| `GET /v1/health`   |                                                                                                                       | `{ ok, version, engine, image, revision }`                                                                             |
| `POST /v1/convert` | JSON `{ docxBase64, fileName }`: a Word package (`.docx`, `.dotx`, `.docm`, `.dotm`) as Base64                        | the PDF, with `X-Page-Count` and `X-Render-Ms` headers                                                                 |

- Authentication is an `Authorization: Bearer <key>` header, from the Named Credential's External Credential. Keys come from the `OD_API_KEYS` environment variable.
- Rate limit per key. Request bodies are never logged or written to disk. Errors return a JSON `{ error }`.
- Health: `version` is `hosted/package.json`, `engine` is `docify <commit>` from `vendor/docify/VERSION`, `image` is the container image tag `<version>-<Docify commit>`, and `revision` is the source commit the image was built from (`null` unless the build passed `OD_REVISION`).
- Fonts match `odDocify`: Outfit, DejaVu Sans as fallback, and the Noto Sans CJK and KR fallback fonts from `odDocifyFontsCjk` when the HTML matches the same CJK test as `needsCjkFonts`. Each worker loads them once at start (4.3 MiB of WASM memory).
- The image is `ghcr.io/exotic209093/open-documents-hosted:<version>-<Docify commit>`, built and pushed by `hosted/scripts/publish-image.mjs` (see `docs/hosted.md`).
- `/v1/convert` imports the file literally (text is never read as merge tags), maps Word headers, footers and `PAGE` / `NUMPAGES` fields to `.od-header`, `.od-footer`, `.od-page` and `.od-pages`, takes page size, orientation and the smallest margin from the file, and lays it out like `/v1/render`. Pictures come from the package; nothing is downloaded. It shares authentication, rate limit, body limit and worker pool with `/v1/render`. `400` when `docxBase64` is not a Base64 Word package; `501` when the engine build has no Word importer.

### Command-line tool

`cli/` is the `od` command (`node cli/bin/od.mjs`, or `npm link` in `cli/`). Node 24, no runtime dependencies.

| Command                                                                                                                                                                                 | Output                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `od --help`, `od help`                                                                                                                                                                  | usage, exit 0                                                                                                                                                                                                                           |
| `od whoami --target-org <alias>`                                                                                                                                                        | `Org ID:` and `Username:` lines; with `--json`, `{ "orgId", "username" }`                                                                                                                                                               |
| `od init <dir> --object <name>`                                                                                                                                                         | writes a starter template folder to `<dir>`; no org needed                                                                                                                                                                              |
| `od generate <template> --record <id> --target-org <alias> [--out <file>] [--locale <locale>] [--language <code>] [--timeout <seconds>]`; `--template-id <id>` in place of `<template>` | `Status:`, `Error code:`, `Generation:`, `File version:`, `Saved:` and `Warning:` lines (each only when set); with `--json`, `{ status, errorCode, message, warnings, generationId, contentVersionId, contentDocumentId, file, bytes }` |
| `od describe <path> -o <alias>`                                                                                                                                                         | the compact field list of an object or path (`GET /opendocs/v1/describe`)                                                                                                                                                               |
| `od lint <dir> -o <alias>`                                                                                                                                                              | checks a template folder (`POST /opendocs/v1/lint`); exit 1 on errors                                                                                                                                                                   |
| `od grammar -o <alias>`                                                                                                                                                                 | the tag grammar (`GET /opendocs/v1/grammar`)                                                                                                                                                                                            |
| `od export <name>... -o <alias> [--out <file>]`                                                                                                                                         | writes a [template file](#export-and-import-templates) (`POST /opendocs/v1/transfer/export`) to a new file, default `templates.json`                                                                                                    |
| `od import <file> -o <alias>`                                                                                                                                                           | creates draft templates from a template file (`POST /opendocs/v1/transfer/import`); exit 1 when none was created                                                                                                                        |

- Exit codes: 0 success, 1 error (message on stderr as `Error: ...`), 2 usage error.
- `--target-org` (`-o`) is required for every org command; there is no default org. It accepts an sf CLI alias or username (letters, digits and `. _ @ + -`, starting with a letter or digit).
- Auth: once per process the CLI runs `sf org display --target-org <alias> --json` for the instance URL, and `sf org auth show-access-token --target-org <alias> --json --no-prompt` when `org display` hides the token (sf 2.x). The token is kept in memory only, sent only to the instance URL over https, and redacted from every message before any truncation; a test asserts no part of it reaches stdout, stderr or an error.
- `whoami` reads `/services/oauth2/userinfo` and prints only the org ID and username.
- Org commands call the Apex REST resources under `/services/apexrest/opendocs/v1` (see [Automation entry points](#automation-entry-points)); with `--json` they print the response JSON as is, except `lint` and `generate` (below).
- `describe <path>` takes an object or a path of API names (`Opportunity`, `Opportunity.Account`; anything else is exit 2) and `--q <text>` (the endpoint's `q`). It prints the object (with `(merge fields start with <p>)` when the path adds a prefix), then `Fields:` (`name  type  label?`), `Lookups:` and `Children:` (`name  -> object`), leaving out empty sections.
- `lint <dir>` reads the [template folder](#template-folder-format) and posts `{ html, css, rootObject }` to `/opendocs/v1/lint?verbose=1`. It prints one line per problem, compiler style: `<dir>/template.html:<line>:<col>: <severity>: <message> [<feature>]` (`template.css` for warnings whose `source` is `css`; `<file>: ...` with no position; severity `error`, `warning` or `info`), errors first, then a summary line `<dir>: N errors, M warnings` (`(not valid)` added when it fails) or `<dir>: no problems`. Exit 1 when the endpoint reports errors or `valid: false`, 0 for warnings only. `--json` prints `{ ok, problems: [{ file, line, col, severity, message, feature? }] }`.
- `grammar` prints blocks, loop variables, globals, `where` operators, then each helper with its argument count (`2`, `1-2`, `1+`) and example.
- `init` needs `--object` (exit 2 without it) and refuses a `<dir>` that already has files (exit 1), so it never overwrites work. The starter body uses only `Id`, `$Org.Name` and `$Today`, so it merges for any object.
- Each command accepts only its own options (plus `--target-org`, `--json` and `--help`); any other option is a usage error.
- `generate` sends `POST /services/apexrest/opendocs/v1/generate` with `recordId`, `locale` and `language`, and `templateName` set to `<template>`, or `templateId` set to `--template-id` (a 15- or 18-character Id; giving both is a usage error). `<template>` is always a name, because a name such as `InvoiceTemplate` can look like an Id. `--timeout` takes digits only. A 400, 404 or 422 answer that is a `Result` is a failed generation, not an HTTP error. On `Queued` it reads `GET /services/apexrest/opendocs/v1/generations/{generationId}` every 2 seconds until the status is `Succeeded`, `Failed` or `Cancelled`, or `--timeout` (default 120 seconds) runs out (exit 1, with the last status and the Ids still printed). On `Succeeded` with `--out` it saves `GET /services/data/v<apiVersion>/sobjects/ContentVersion/{contentVersionId}/VersionData` to that file, because `downloadUrl` works only in a signed-in browser. If the file cannot be written, exit 1 with the Ids still printed. An answer without a `status` is an error. Exit 0 only for `Succeeded`; otherwise exit 1 with the `errorCode` on stdout and `Error: <message>` on stderr (after polling, the generation's `error`, which has no `errorCode`). The output format is the template's; the endpoint takes no format, so there is no `--format`.

- `pull <name> [--dir <dir>]` reads the draft or latest HTML version into an empty folder (default the template name) and writes the version stamp to `.od-stamp`.
- `push <dir> [--force]` lints first. Errors stop the save. PUT sends the folder settings and the last stamp, then updates `.od-stamp`. A missing stamp only allows creation. `--force` omits the stamp check. A conflict reports the server's editor and time and leaves the folder alone.
- `publish <dir>` sends the stored stamp, prints the published version and field warnings and refreshes the stamp only if the same version is still current. With `--json`, pull prints the directory and stamp, push and publish print the REST response (a failed lint prints the lint report).
- `export <name>...` takes one or more template names or Ids and writes the response, indented, to `--out` (default `templates.json`). It refuses a file that already exists (exit 1), so it never overwrites one. With `--json` it prints `{ file, templates }` (the count).
- `import <file>` reads the file, refusing one that is missing or not JSON before calling the org, and posts it as is. It prints `Created: <name>` (with `(renamed from <original>)` after a name clash) and its `  Warning:` lines, `Skipped: <name>: <reasons>`, then a count line. Exit 1 when nothing was created. With `--json` it prints the `ImportResult`.

- `preview <dir or name> --record <id> [--html [--out <file>]]` merges the local folder if it exists, otherwise looks up the named template and previews the published version by Id. Text goes to stdout. HTML goes to a new file (default `preview.html`). Warnings go to stderr. `--json` prints the preview result, replacing `out` with `file` for HTML.

#### MCP server

`od mcp --target-org <alias>` (`cli/src/mcp.mjs`) is a Model Context Protocol server on stdio with no SDK: one JSON-RPC 2.0 message per line in, one per line out. Stdout carries protocol messages only.

- `initialize` answers `{ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "open-documents", version }, instructions }`. `protocolVersion` is the client's when it is `2025-11-25`, `2025-06-18`, `2025-03-26` or `2024-11-05`, otherwise the newest. `ping` answers `{}`. Any other method before `initialize` is error `-32002`. Notifications (no `id`) get no reply and never run a tool.
- `tools/list` returns each tool's `name`, `description`, `inputSchema` and `annotations`, under 6 KB in total (a test checks it). The read-only tools, each with `annotations.readOnlyHint` true:

  | Tool              | Arguments                                                                                  | Calls                       |
  | ----------------- | ------------------------------------------------------------------------------------------ | --------------------------- |
  | `od_grammar`      | none                                                                                       | `GET /grammar`              |
  | `od_describe`     | `path`, `q?`                                                                               | `GET /describe/{path}?q=`   |
  | `od_templates`    | `object?`                                                                                  | `GET /templates?object=`    |
  | `od_template_get` | `template` (name or Id)                                                                    | `GET /templates/{template}` |
  | `od_lint`         | `html`, `css?`, `rootObject?`, `templateId?`                                               | `POST /lint` (terse)        |
  | `od_preview`      | `recordId`, one of `html` (with `css?`, `rootObject?`) or `templateId`, `as?`, `maxChars?` | `POST /preview`             |

- With `--allow-write` the server also lists three tools that change data, each with `annotations.readOnlyHint` false (`destructiveHint` true for `od_template_save`, which replaces the draft). Without the flag they are not listed, and calling one is error `-32602` (`<tool> changes data and this server is read-only. Start od mcp with --allow-write to use it.`) before any call to sf or the org.

  | Tool               | Arguments                                                                                               | Calls                                |
  | ------------------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------ |
  | `od_template_save` | `template` (name or Id), `html`, `css?`, `rootObject?`, `settings?`, `expectedStamp?`                   | `PUT /templates/{template}`          |
  | `od_publish`       | `template`, `expectedStamp`                                                                             | `POST /templates/{template}/publish` |
  | `od_generate`      | `recordId`, one of `template` (name) or `templateId`, `out?`, `locale?`, `language?`, `timeoutSeconds?` | `POST /generate`, as `od generate`   |

  `od_template_save` without `expectedStamp` sends the create-only stamp `1970-01-01T00:00:00.000Z`, as `od push` does for a folder with no `.od-stamp`: a new name creates the template, and an existing one answers 409, reported as `<template> already exists and was not changed. Read it with od_template_get and send its stamp as expectedStamp.` There is no force option. `od_publish` requires `expectedStamp`. A blank `expectedStamp` is a tool error for both tools and is never sent, because the REST resources read a blank stamp as none and skip the conflict check. `od_generate` runs `od generate --json` and returns its result (`status`, `errorCode`, `message`, `warnings`, `generationId`, `contentVersionId`, `contentDocumentId`, `file`, `bytes`); a generation that failed, was cancelled or is still queued after `timeoutSeconds` (default 50, 0 to return at once) is the same JSON with `isError: true`. `out` is resolved against the folder the server runs in and must be a new file inside it, in an existing folder; this is checked before anything is generated, and the file is opened so that it cannot replace one that appears meanwhile.

- `tools/call` with `{ name, arguments }` returns `{ content: [{ type: "text", text }] }`, where `text` is the REST response as JSON. A bad argument (unknown, missing or of the wrong type; the message names it) or a failed call (the CLI's error message, such as `Salesforce returned 404 for … (TEMPLATE_NOT_FOUND: …)`) is the same shape with `isError: true`, so the model can read the reason and correct itself. JSON-RPC errors are for the protocol only: `-32700` parse error, `-32600` invalid request, `-32601` unknown method, `-32602` unknown tool or params that are not an object.
- Auth is the CLI's: one sf session, opened on the first tool call and kept in memory. When Salesforce answers 401 the server asks sf for a new session and repeats that request once, so a session that expires while `od_generate` waits never starts a second generation. If the new session has another instance URL (the alias now points at a different org), the request fails with `<alias> now points at another org. Start od mcp again.` and the new token is not sent. Every message is redacted before it is written.

#### Template folder format

A template as files, for git and for agents. `cli/src/format.mjs` reads and writes it (`readTemplateFolder`, `writeTemplateFolder`, `validateSettings`).

| File            | Holds                                                                    |
| --------------- | ------------------------------------------------------------------------ |
| `template.html` | the body (`Body_Html__c` on the version), in the tag language; required  |
| `template.css`  | the CSS (`Css__c` on the version); optional (missing reads as empty)     |
| `template.json` | the settings below, as one JSON object; written with 2-space indentation |

| Key                 | `Document_Template__c` field | Rule                                                    |
| ------------------- | ---------------------------- | ------------------------------------------------------- |
| `name`              | `Name`                       | required, non-empty string, at most 80 characters       |
| `rootObject`        | `Root_Object__c`             | required, object API name (`Opportunity`, `Invoice__c`) |
| `description`       | `Description__c`             | string, at most 32768 characters                        |
| `pageSize`          | `Page_Size__c`               | `A4`, `Letter`, `Legal` or `A3`                         |
| `orientation`       | `Orientation__c`             | `Portrait` or `Landscape`                               |
| `marginMm`          | `Margin_mm__c`               | number from 0 to 999.9, at most one decimal place       |
| `fileNamePattern`   | `File_Name_Pattern__c`       | string, at most 255 characters                          |
| `outputFormat`      | `Output_Format__c`           | `PDF` or `DOCX`                                         |
| `preferredRenderer` | `Preferred_Renderer__c`      | `Auto`, `In_Browser`, `Hosted` or `Native`              |
| `emailSubject`      | `Email_Subject__c`           | string, at most 255 characters                          |

- Keys other than `name` and `rootObject` may be left out or `null` (the field default applies). An unknown key is an error.
- Validation reports every problem at once, one `{ field, message }` per field (`(root)` when the file is not a JSON object or not valid JSON). The CLI prints them as `template.json is not valid:` followed by one `  <field>: <message>` line each.
- Writing validates first and writes nothing when the settings are invalid. `template.json` is written with the keys in the table order and unset keys left out, so reading and writing a folder again gives identical files. HTML and CSS are written byte for byte.

### Locale and language

Server-side generation takes an optional `locale` and `language` per request: `ODGenerationService.Request`, the body of `ODGenerateRest`, and the `ODGenerateDocumentAction` inputs (Flow and Agentforce).

- `locale` sets how the merge engine formats dates, datetimes, numbers, currency and percentages: field values (`{{CloseDate}}`, `{{Amount}}`) and the `date`, `number`, `currency` and `percent` helpers. It accepts `de_DE`, `de-DE` or `de` (case-insensitive); `$Locale` is the normalised form (`de_DE`, or `de` for a language-only code). Blank means the running user's locale, formatted by Apex exactly as before.
- `ODLocale` holds the formats, because Apex can only format in the running user's locale. Each supported language has defaults (decimal and group separators, short date and time patterns, currency symbol position, month and day names), with overrides for common regions (`en_GB`, `en_AU`, `en_CA`, `de_AT`, `de_CH`, `fr_CA`, `es_MX`, `pt_PT`, …). An unknown region uses its language's defaults. Supported languages: `da`, `de`, `en`, `es`, `fi`, `fr`, `it`, `ja`, `nl`, `no` (also `nb`, `nn`), `pl`, `pt`, `sv`, `zh`. For `en_US` and `de_DE` the output matches what Apex produces for a user with that locale.
- Name tokens in a date pattern (`MMM`, `MMMM`, `E`, `EEEE`, `a`) use the locale's names; numeric tokens and time zone stay as Apex formats them, in the running user's time zone. Without a pattern, a date uses the locale's short date and a datetime its short date and time.
- `language` sets `{{$Language}}`, the lowercase language code (`de` for `de`, `de_DE` or `de-DE`). Blank means the locale's language, or the running user's language when `locale` is blank too. It does not change formats, or picklist labels, which stay in the running user's language (see [Picklists and checkboxes](#picklists-and-checkboxes)).
- Templates choose static text by language with the comparison helpers, for example `{{#if (eq $Language "de")}}Angebot{{else}}Quote{{/if}}`. One template holds every language, so it previews, versions and publishes as one unit and needs no Translation Workbench setup. (Chosen over a Custom Label helper, which would need a label and translations per phrase in Setup.)
- An unsupported or malformed `locale`, or a malformed `language`, fails that request with a readable message (`ODGenerateRest` returns 400). Other requests in the same call are unaffected; requests with different locales merge in separate groups.
- Without a request (the Generate card, Template Studio preview), `$Locale` and `$Language` are the running user's locale and language.

### Watermark

Server-side generation takes an optional `watermark` per request: `ODGenerationService.Request`, the body of `ODGenerateRest` and the `ODGenerateDocumentAction` input (Flow and Agentforce). It marks a document that is not final, for example `DRAFT` before an approval.

- The text is trimmed; blank means no watermark. Over `ODGenerationService.MAX_WATERMARK_CHARS` (50) characters fails that request with `INVALID_REQUEST` (`ODGenerateRest` returns 400).
- `ODGenerationService` copies it to `MergeResult.watermark` before rendering, and keeps it in the stored request, so queued and retried generations draw it too.
- Every page carries it on a 45° diagonal through the centre of the page area: in the native renderer bold, light grey (`#d9d9d9`) and behind the content; in the hosted renderer black at 15% opacity over the content, in the document font.
- Native renderer: `ODNativeRenderer.watermarkHtml(text, pageSize, orientation, marginMm)` adds a `position: fixed` `<div class="od-watermark">` after `<body>`, which `Blob.toPdf` repeats on every page. It can't rotate text, so each letter is upright and the letters step along the diagonal.
- Hosted renderer: `ODHostedRenderer` sends `watermark` and the service draws it with the engine's watermark option (rotated text, also in DOCX output as a header text box). When the service does not answer `X-Watermark: applied` (an older service version), the document is saved with the warning `The hosted renderer did not draw the watermark. Update the hosted service.`
- In-browser renderer: `opts.watermark` on `odDocify.renderPdf`, `renderDocx`, `renderPngPages` and `renderSvgPages` (trimmed; blank means none). `odDocify` sets a `WasmWatermarkOptions` on `WasmRenderOptions` with the engine defaults (diagonal, black at 15% opacity, over the content) and the document font (`Outfit` when the font files loaded), as the hosted service does.
- The Generate card (`odGenerateDocument`) has a **Draft watermark** checkbox (off by default) for HTML templates and packs, not Word templates. When ticked, the preview is redrawn and the PDF or Word file, every pack part and the basic-renderer fallback (`generateNative(templateId, recordId, "DRAFT")`) carry `DRAFT`. The card's root has `data-watermark` (`DRAFT` or `none`). The option is hidden once the file is generated and keeps its value when another template is chosen.
- A template-level default is not part of this yet.

### Record integrity

Published template versions and finished generations are the record of what was sent. Validation rules keep them unchanged on every path (record pages, list views, the API, other Apex):

- `Document_Template_Version__c.Published_By__c` (Lookup(User), relationship `Published_Template_Versions`): who published the version. Read-only in both permission sets. `ODTemplateController.publish` and `ODSampleInstaller` set it to the running user after their user-mode DML, with a system-mode update of this one field.
- `Document_Template_Version__c.Publish_Note__c` (Long Text Area, 4000): what changed in the version, written by whoever published it. Editable in Open Documents Admin, read-only in Open Documents User. `ODTemplateController.publishReviewed` stores it, trimmed, in the same user-mode update that publishes the version; a blank note leaves it empty and one over `MAX_PUBLISH_NOTE` (4000) characters is refused with `PUBLISH_NOTE_TOO_LONG`. `getTemplate` returns it as `VersionRow.publishNote` when the user can read the field.
- `Document_Template_Version__c.Published_Version_Read_Only`: once `PRIORVALUE(Status__c)` is not `Draft`, `Body_Html__c`, `Css__c`, `Query_Tree__c`, `Version_Number__c`, `Template__c`, `Published_Date__c`, `Source_Docx_Id__c` and `Publish_Note__c` can't change, and no version goes back to `Draft`. `Published_By__c` can be set once, only to the running user, and never changed. Message: `This version is published or archived and can't be changed. Save a new draft instead.` Archiving (Published to Archived) and inserting a Published version (`ODSampleInstaller`) are allowed.
- `Document_Generation__c.Finished_Generation_Read_Only`: once `PRIORVALUE(Status__c)` is `Succeeded`, `Failed` or `Cancelled`, `Status__c`, `Record_Id__c`, `Template_Version__c`, `Renderer__c`, `Output_File_Id__c`, `Output_Format__c`, `Pack__c`, `Error__c`, `Page_Count__c`, `Merge_ms__c`, `Render_ms__c`, `Duration_ms__c` and `Content_Hash__c` can't change. Message: `This generation has finished and its log can't be changed.` Package code only moves Prepared, Queued or Running rows to a final status; anything that retries a generation inserts a new row. `ODGenerateController.completeUploaded` (and `complete`) called again for a generation that already Succeeded with the same file returns the stored result without writing, so a retried upload is harmless; `fail` on a finished generation throws the rule's message.
- `Document_Generation__c.Email_Log_Kept`: `Emailed_To__c` and `Emailed_At__c` stay writable, so a later email can be logged on a finished row, but can't be cleared once set. Message: `The email log on a generation can't be cleared.`
- Field history is on for `Document_Generation__c.Status__c`, `Output_File_Id__c` and `Emailed_To__c`.
- A user with create access can still insert a generation row directly. Rows the package writes are recognised by `CreatedBy` and the linked File (`Output_File_Id__c`); see [security review section 3](security-review.md#3-sharing-model).

### List views and search layouts

The object tabs ship with list views and list columns ([#183](https://github.com/Exotic209093/open-documents/issues/183)). List view API names are stable, so components and docs can link to them (`/lightning/o/<object>/list?filterName=<name>`):

| Object                   | List views (API name)                                                                                            | Columns                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `Document_Generation__c` | `All`, `Failed` (`Status__c` = Failed), `Running_or_Queued` (Running or Queued), `Created_Today` (created TODAY) | Name, Status, Template Name, Template Version, Record Link, Record Id, Output Format, Renderer, Duration (ms), Created By, Created Date |
| `Document_Template__c`   | `All`, `Active` (`Active__c` true)                                                                               | Name, Root Object, Output Format, Active, Locked, Active Version, Last Modified Date                                                    |
| `Document_Pack__c`       | `All`                                                                                                            | Name, Root Object, Active, Description                                                                                                  |

All are visible to all users (`filterScope` Everything; record sharing still applies, so users see only the generations they may see). Each object's search layout sets the Recently Viewed list (search results) and tab columns to the same fields without Description, Duration and Created By. Lookup dialogs show a shorter set: Status, Template Name, Template Version, Record Id and Created Date for generations; Root Object, Output Format and Active for templates; Root Object and Active for packs.

Two formula fields make a generation readable without copying Ids ([#242](https://github.com/Exotic209093/open-documents/issues/242)). Both are read-only in both permission sets and sit on the generation page layout:

- `Document_Generation__c.Template_Name__c` (Formula Text, label Template Name) = `Template_Version__r.Template__r.Name`. Blank when the generation has no template version. As a cross-object formula it shows the template name to anyone who can read the generation row, whether or not they can read the template.
- `Document_Generation__c.Record_Link__c` (Formula Text, label Record Link) = `HYPERLINK("/" & Record_Id__c, "Open record", "_self")`, only when `Record_Id__c` is Id-shaped: 15 or 18 characters, each `[0-9A-Za-z]` (checked with `LEN`, `MID` and `CONTAINS`, because `REGEX` is not allowed in formula fields). Otherwise blank, so free text such as `/example.org` never becomes a link. It opens the record the document was generated for (the `linkToId` or the running user for consolidated bulk files).

The generation record page reads as an outcome, not a form ([#243](https://github.com/Exotic209093/open-documents/issues/243)):

- Page layout `Document_Generation__c-Document Generation Layout`: every field is `Readonly`, so no log field has an inline edit pencil (the [record integrity](#record-integrity) rules still protect finished rows). Sections: **Outcome** (Status, Template Name, Record Link, Output File, Output Format, Error), **Delivery** (Emailed To, Emailed At), **Performance** (Renderer, Duration, Merge, Render, Page Count, Record Count) and **System** (Generation Number, Template Version, Pack, Record Id, Job Id, Attempts, Created By, Last Modified By). `Request_Json__c` is not on the layout. Record actions: Retry (`OD_Retry`), Delete, Change Owner and Share; Edit and Clone are left off.
- Compact layout `OD_Generation_Compact` (the object's assignment), so the record header shows Generation Number, Status, Template Name, Record Link and Created By. Compact layouts can't hold `CreatedDate`; Created By shows the creator with the date.
- The System Administrator profile has Edit Read Only Fields, which overrides `Readonly`, so admins with that profile still see edit pencils.

### Retry and generation log maintenance

Failed or stuck generations can be restarted, and the generation log can be kept small ([#68](https://github.com/Exotic209093/open-documents/issues/68), [#96](https://github.com/Exotic209093/open-documents/issues/96)).

Stored requests:

- `Document_Generation__c.Request_Json__c` (Long Text 131072) holds the serialised `ODGenerationService.Request` of a **Queued** generation, and of a **Failed** one whose error is retryable: the renderer failed, the file could not be saved, background generation could not start, or the background job stopped. The template is stored as `templateId`; `generationId` is left out. Errors in the request itself (template missing, not usable, inactive or unpublished, wrong or missing record, bad locale, hosted renderer not set up) and merge errors (record not found or not visible, template errors) are not retryable and store nothing, because the same request would fail again or would need different access. A request longer than the field is not stored. A **Succeeded** generation has none: the field is cleared, since it can hold email addresses.
- `Document_Generation__c.Job_Id__c` (Text 18): the `AsyncApexJob` Id of the `ODGenerationJob` that will finish a Queued row. Cleared when the row completes.
- Both fields are system-managed. `ODGenerationService` writes them in system mode, only on rows it has just written or read in user mode; the class is `with sharing`, so only rows the user may edit. **Open Documents User** can read them but not edit them, so a user can't change a request that an admin, the sweeper or the maintenance job later runs with their own access. **Open Documents Admin** can edit them.
- `ODGenerationJob.pendingJobIds(Set<Id> jobIds)` → the jobs that are still `Holding`, `Queued`, `Preparing` or `Processing`. It reads `AsyncApexJob` in system mode: only the status of jobs whose Ids the caller already holds. Job visibility depends on the user's setup permissions, and treating a job the user can't see as finished would generate the document twice.

Retry:

- `ODGenerationService.retry(List<Id> generationIds)` → `List<Result>`, one per Id, in order. It reads the rows in user mode. An Id the user can't see returns `success` false with `Generation not found, or you don't have access to it.` and is skipped. Only Failed rows, and Queued rows whose job is no longer pending, can be retried; a row without a stored request returns `success` false with a message saying it can't be retried. The others are rebuilt from `Request_Json__c` and run through one `generateAll` call, with the original file name, `attachToRecord`, renderer, email, pack, locale and language. A Queued row is given its `generationId`, so the same row ends Succeeded, Failed or Queued again. A Failed row is finished and can't change (`Finished_Generation_Read_Only`, see [Record integrity](#record-integrity)), so its retry inserts a new row, whose Id is the result's `generationId`; the Failed row keeps its status and error, and its `Request_Json__c` is cleared so it is retried only once (a later retry says it was already retried). A retry runs with the access of the user who runs it.
- `ODGenerationService.requeue(List<Id> generationIds)` → `Integer`: enqueues one `ODGenerationJob` for the Queued rows among them that have a stored request and no pending job, records its `Job_Id__c`, and returns how many rows it queued.
- `ODRetryGenerationAction`: `@InvocableMethod(label='Retry Document Generation' category='Open Documents')`. Input `generationId` (required). Outputs `success`, `generationId`, `contentDocumentId`, `contentVersionId`, `downloadUrl`, `emailed`, `message`. It also has `@AuraEnabled retryOne(Id generationId)` → `ODGenerationService.Result` for the **Retry** quick action (`Document_Generation__c.OD_Retry`, the headless Lightning web component `odRetryGeneration`) on the Document Generation layout. The action reads `Name`, `Status__c` and `Request_Json__c` with `getRecord` before it calls the server: a row that is not Failed or Queued, or has no stored request, gets a **Can't retry** warning toast with the reason and `retryOne` is not called. When the record can't be read, or hasn't loaded after 5 seconds, it leaves the check to `retryOne`. A Queued row whose job is still pending is refused by `retryOne`, since only the server can see the job. The action stays headless because Salesforce can't change an existing action component's type, and a layout can't hide an action per record.
- `ODGenerationSweeper` (Schedulable, `with sharing`): each run requeues the Queued rows created more than `minutes` ago (constructor argument, default 10) and less than `Abandoned_After_Minutes__c` ago, that have a stored request and no pending job; at most 200 rows per run. The upper bound stops it restarting a job that keeps dying; the maintenance job then marks those rows abandoned.

Log maintenance:

- `Document_Settings__mdt.Generation_Retention_Days__c` (Number): days to keep generations; blank keeps everything. `Document_Settings__mdt.Abandoned_After_Minutes__c` (Number, default 60; blank means 60). `ODSettings.retentionDays()` returns null when blank or below 1; `ODSettings.abandonedAfterMinutes()` returns the value or 60.
- `ODMaintenanceJob` (`Schedulable` and `Database.Batchable<SObject>`, `with sharing`, user mode). Each run:
  - marks **Running** rows created more than `Abandoned_After_Minutes__c` ago (an in-browser generation whose tab closed or lost its connection after Generate was clicked), and **Queued** rows as old whose job is not pending, as Failed with an `Error__c` that starts `Abandoned: `. A Queued row keeps its stored request, so it can still be retried;
  - marks **Prepared** rows as old (the Generate card merged the record, but the page closed before the file was saved) as Cancelled with an `Error__c` that starts `Cancelled: `;
  - deletes rows created more than `Generation_Retention_Days__c` days ago, whatever their status (they go to the Recycle Bin);
  - never deletes Files.
- `ODMaintenanceJob.schedule()` → the `CronTrigger` Id. It schedules the job daily at 02:00 as the running user, named `Open Documents log maintenance`, or returns the existing schedule. `ODMaintenanceJob.scheduled()` → that `CronTrigger`, or null.
- `ODRetryGenerationAction`, `ODGenerationSweeper` and `ODMaintenanceJob` are admin tools: only **Open Documents Admin** grants them.
- Setup: `getStatus().settings` gains `retentionDays` and `abandonedAfterMinutes`, and `saveSettings` accepts the same keys (retention 1 to 3,650 days or blank; abandoned 5 to 10,080 minutes, blank for 60). `getStatus()` gains `maintenance` (`ODSetupController.MaintenanceInfo { scheduled, nextRun, state }`). `@AuraEnabled scheduleMaintenance()` → `MaintenanceInfo`, scheduling the job as the current admin. The wizard's sixth step, **Generation log**, shows both fields, whether the job is scheduled, and a button to schedule it; the step is done when the job is scheduled.

### Generation events

`Document_Generation_Event__e` (platform event, Publish Behavior **Publish After Commit**) announces each finished generation, so a platform-event-triggered Flow, an Apex trigger or a Pub/Sub API subscriber can react without polling `Document_Generation__c`.

| Field                    | Type     | Value                                                         |
| ------------------------ | -------- | ------------------------------------------------------------- |
| `Generation_Id__c`       | Text 18  | The `Document_Generation__c` Id                               |
| `Record_Id__c`           | Text 18  | The record the document is for                                |
| `Template_Id__c`         | Text 18  | The `Document_Template__c` Id (a pack's first part for packs) |
| `Status__c`              | Text 20  | `Succeeded` or `Failed`                                       |
| `Content_Document_Id__c` | Text 18  | The generated file, when `Succeeded`                          |
| `Renderer__c`            | Text 40  | `Native`, `Hosted` or `In_Browser`                            |
| `Error__c`               | Text 255 | `Document_Generation__c.Error__c`, cut to 255 characters      |

- One event per generation that ends `Succeeded` or `Failed`. Prepared, Queued, Running and Cancelled rows publish nothing; a queued row publishes when `ODGenerationJob` finishes it.
- Published by `ODGenerationEvents.publish(List<Document_Generation_Event__e>)`, one `EventBus.publish` per call, from: `ODGenerationService.generateAll` after its save and queue steps (so every server-side path: Flow, Agentforce, REST, batch, packs, `generateNative` and the `ODGenerationJob` background path), `ODGenerateController.complete`, `completeUploaded` and `fail`, and the `ODGenerationJob.Cleanup` finalizer. `ODGenerationEvents.forRow(Document_Generation__c row, Id templateId)` builds an event from a saved row.
- Publish After Commit: a rolled-back transaction publishes nothing. A failed publish never fails the generation.
- `Document_Settings__mdt.Publish_Events__c` (Checkbox, default true) turns publishing off for orgs worried about event allocations. `ODSettings.publishEvents()` reads it.
- Both permission sets grant Read (subscribe) and Create on the event. `EventBus.publish` checks the running user's Create permission even in Apex (without it the publish fails with `CANNOT_INSERT_UPDATE_ACTIVATE_ENTITY`), and generation runs as the user. A user with Create could also publish an event through the API, just as they can create a `Document_Generation__c` row, so subscribers that act on an event (send for signature, sync elsewhere) should treat it as a notification: read the generation row by `Generation_Id__c` and check its `Status__c` and `Output_File_Id__c` before acting.

## Permissions

Every new Apex class used by the UI or automation is added to both permission sets. Every new field gets FLS in both permission sets (read for User, edit for Admin unless the field is system-managed).

`npm run check:permissions` (`scripts/check-permissions.mjs`, part of `npm run verify`) enforces this from the source metadata, without an org:

- Every non-test Apex class is in `Open_Documents_Admin`, and in `Open_Documents_User` unless it is admin-only.
- Every custom field that can take FLS is readable in both sets. Required fields, master-detail fields, and fields of custom metadata types, custom settings and platform events cannot take FLS and are skipped.
- Every custom object (not custom metadata or settings) is readable in both sets, and every custom metadata type is granted in both.
- Every Visualforce page is in both sets unless it is admin-only. Every custom tab is Visible in Admin, and Visible or Available in User unless it is admin-only (then User must not show it).
- Neither set names a class, field, object, page, tab, metadata type, custom permission or app that does not exist, a test class, or a field that cannot take FLS. No entry appears twice.

The admin-only allowlists are constants at the top of the script. A class, page or tab on one of them must not be granted to User:

| Allowlist            | Entries                                                                            | Why                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `ADMIN_ONLY_CLASSES` | `ODNativeCompat`, `ODSampleInstaller`, `ODSetupController`, `ODTemplateController` | Template Studio (and its native renderer warnings), the setup wizard and sample install |
| `ADMIN_ONLY_PAGES`   | none                                                                               | The upload bridge serves every user                                                     |
| `ADMIN_ONLY_TABS`    | `OD_Template_Studio`                                                               | Template Studio                                                                         |

Add a component to an allowlist only when users never reach it, and say why in the comment beside it.

### Users without a permission set

A user who holds neither permission set gets a readable refusal, not a raw query or DML error:

- `ODTemplateAccess.canGenerate()` is true when the user can read `Document_Template__c` and `Document_Template_Version__c` and create `Document_Generation__c` (what **Open Documents User** grants). `checkCanGenerate()` throws `ODException` with `ODTemplateAccess.NO_APP_ACCESS_MESSAGE`: `You don't have access to Open Documents. Ask your Salesforce admin to assign you the Open Documents User permission set.`
- `ODGenerateController.getTemplates`, `prepare`, `preparePack`, `complete`, `completeUploaded`, `fail`, `getEmailDefaults` and `emailDocument`, and `ODGenerationService.loadPack`, call `checkCanGenerate()` first.
- `ODGenerationService.generateAll` (so `generateNative`, REST, the Flow and Agentforce action, `ODBatchGenerate` and `ODGenerationJob`) returns `success` false with that message for every request and logs nothing, since the user can't create a generation row.

### Permission tests

`ODPermissionMatrixTest` runs every entry point as real users rather than as `ODTestFactory.adminUser()` (which has View All and Modify All):

- As **Open Documents User** (`ODTestFactory.basicUser()`): the in-browser path (`prepare`, `complete`, `completeUploaded`, `fail`), email (`getEmailDefaults`, `emailDocument`), `preparePack`, `ODGenerateDocumentAction`, `ODGenerateRest` and `ODBatchGenerate` succeed.
- Two users with **Open Documents User**: `getHistory` and `getMetrics` return only each user's own generations (`Document_Generation__c` is Private), and `complete`, `fail` and `getEmailDefaults` on the other user's generation fail with `Generation not found, or you don't have access to it.`
- A Standard User with no Open Documents permission set (`ODTestFactory.noAccessUser()`): `getTemplates`, `prepare`, `preparePack` and `ODGenerateDocumentAction` return the readable message above.
- A User cannot change templates: `ODTemplateController.saveDraft` and `publish` fail and leave the template unchanged.
- The class grants themselves are checked through `SetupEntityAccess`, because `System.runAs` does not enforce Apex class access: every entry point class is in **Open Documents User**, and the Template Studio and setup classes (`ODTemplateController`, `ODSetupController`, `ODSampleInstaller`) are not.
