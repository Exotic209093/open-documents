# Migrating from S-Docs

`od import --from sdocs` converts the HTML source of an S-Docs template into an Open Documents template folder (`template.html`, `template.css`, `template.json`). It runs on your machine, never changes the file you give it, and lists everything it could not convert.

It converts HTML-based templates (the ones S-Docs renders as PDF or HTML). S-Docs DOCX, PPTX and XLSX templates and PDF-upload templates are not covered.

## Convert a template

You need Node 24 and the [`od` command](../cli/README.md). To check field names against your org, you also need the Salesforce CLI logged in to it.

1. In S-Docs, open the template in the template editor, switch to the source view, and save the source as a file such as `quote.html`.
2. Convert it, naming the template's object:

   ```sh
   od import quote.html --from sdocs --object Opportunity --target-org my-org
   ```

   This writes the folder `quote.open-documents` (or the one you name with `--out`; a folder that has files is never written over) and prints a report:

   ```text
   Converted quote.html to quote.open-documents
     4 converted, 1 to check, 1 need a mapping, 0 not converted

   To check (converted, but not exactly the same):
     <lineitems> opportunitylineitems -> {{#each OpportunityLineItems}}<tr>...
       Check the table: the header row and the cell styles S-Docs added are not written.

   Need a mapping (left as they were):
     {{!Opportunity.Reference}}
       No field of Opportunity matches Reference. Add it to the map file ...
   ```

3. Fix what the report lists: add mappings and convert again, or edit `template.html`.
4. Check and save it: `od lint quote.open-documents -o my-org`, then `od push quote.open-documents -o my-org`. Preview it with a record and publish it (`od publish`, or Template Studio).

`--json` prints the same report as JSON (`file`, `summary`, `report`). `template.json` gets the file's name as the template name, the object, and the starter page settings (A4, portrait, 20 mm margins); edit it before you push.

### What `--target-org` does

S-Docs field names are API names in any case (`{{!opportunity.closedate}}`). With `--target-org` the converter reads the object's field list from your org, writes each name the way the org spells it (`{{CloseDate}}`), and reports a name that matches no field. It makes read-only calls: one for the object, one for each related list, and one for each lookup a field goes through. Nothing is saved in Salesforce.

Without `--target-org` names are kept as written and none is checked; the report says so.

### The map file

Use a map file for a name the converter could not match, such as a field of a named query:

```json
{
  "fields": {
    "myQuery1.quantity": "Total_Quantity__c",
    "opportunitylineitems.product_name": "Product2.Name"
  },
  "datasets": { "shipments": "Shipments__r" }
}
```

```sh
od import quote.html --from sdocs --object Opportunity --map map.json --target-org my-org
```

`fields` maps an S-Docs name (with its object, or `<listname>.<column>` for a column) to a merge path, used as written. `datasets` maps a `<listname>` to a child relationship of the object. Names match without regard to case.

## What is converted

| S-Docs                                                                        | Open Documents                                                           |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `{{!Opportunity.Name}}`                                                       | `{{Name}}`                                                               |
| `{{!Opportunity.Account.Name}}`                                               | `{{Account.Name}}`                                                       |
| `{{{!Opportunity.Description}}}` (rich text)                                  | `{{{Description}}}`                                                      |
| `{{!Opportunity.Amount format-number="#,###.##"}}`                            | `{{number Amount 2}}`                                                    |
| `{{!Opportunity.CloseDate format-date="MM/dd/yyyy"}}`                         | `{{date CloseDate "MM/dd/yyyy"}}`                                        |
| `ToUpperCase="true"`, `ToLowerCase="true"`                                    | `{{upper Name}}`, `{{lower Name}}`                                       |
| `replaceAll="Ltd,Limited,Inc,Incorporated"`                                   | `{{replace (replace Name "Ltd" "Limited") "Inc" "Incorporated"}}`        |
| `<!--RENDER='{{!Opportunity.StageName}}' == 'Closed Won'-->…<!--ENDRENDER-->` | `{{#if (eq StageName "Closed Won")}}…{{/if}}`                            |
| `==`, `!=`, `>`, `>=`, `<`, `<=` in a condition                               | `eq`, `ne`, `gt`, `gte`, `lt`, `lte`                                     |
| `\|\|`, `&&` and parentheses in a condition                                   | `(or …)`, `(and …)`                                                      |
| `== null`, `== ''`, `!= null`                                                 | `(not Field)`, `Field`                                                   |
| `<lineitems>` with `<listname>` and `<column>`s, inside a table               | `{{#each OpportunityLineItems}}<tr><td>{{Quantity}}</td>…</tr>{{/each}}` |
| `<column>rownum</column>`                                                     | `{{@number}}`                                                            |
| `<column prefix="$" postfix=" each" format-number="…" format-date="…">`       | `${{number UnitPrice 2}} each`                                           |
| `<column type="rtf">`                                                         | `{{{Product2.Description}}}`                                             |
| `<lineitems>` with `<class>none</class>`, `<prefix>` and `<postfix>`          | The prefix, `{{#each …}}` with the columns as text, the postfix          |
| `<style>` elements                                                            | Moved to `template.css`                                                  |
| `<html>`, `<head>`, `<body>` wrapper                                          | Removed: a template is the body only                                     |

Tags that are already Open Documents tags are left alone, so you can convert a file again after editing it.

Converted, but check the result (the report lists these under "To check"):

- **Related lists.** S-Docs builds the rows of the table for you. The converter writes one `<tr>` with a plain `<td>` per column where the list was (inside your table, or in a new `<table>` with the list's class when it stood on its own). The header row and the classes S-Docs put on cells are not written; add them in `template.html`.
- **European number patterns** (`#.###,##`). `{{number}}` prints in the locale of the person generating, not a fixed format.
- **`TZ:` in a date pattern** is dropped; dates print in the user's time zone.
- **`checkbox="true"`** becomes `{{yesno Field "☑" "☐"}}`, characters in place of the S-Docs picture.
- **A quoted number in a condition** (`== '500'`) is compared as text. If the field is a number, remove the quotes in the tag.
- **A picklist in a condition** is compared by its API value in Open Documents, which may differ from the label.
- **An attribute with no conversion** is dropped and named in the report: `translate`, `Display`, `strip-html`, `msnl`, `breakeverynchars`, `justifyNewlines`, `RTL`, `encrypt`, `MICR`, `CR`, `toCells`, `blobToString`, and on columns `header`, `colspan`, `mergenext`, `newrow`, `substitute`, `showcolumn`, `nullprefix`, `nullpostfix`, `startIndex`.

## What is not converted

Each of these is reported. A block becomes a comment tag such as `{{!-- S-Docs lineitemsSOQL: SELECT … --}}`, which prints nothing; a field is left as you typed it.

| S-Docs                                                        | What to do instead                                                                                                                                                                                        |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A field that matches no field of the object                   | Add it to the map file, or fix the tag                                                                                                                                                                    |
| A `<listname>` that is not a child relationship of the object | Add it to `datasets` in the map file                                                                                                                                                                      |
| `<lineitemsSOQL>` (a query)                                   | A template holds no queries. Loop over a child relationship: `{{#each (where Contacts "Level__c" "Primary")}}`, with `sortBy` and `limit`. A [data model](architecture.md#data-models) may cover the rest |
| Named query fields, `{{!myQuery1.field}}`                     | Use the field of the record or a relationship, and map it                                                                                                                                                 |
| `STARTSWITH`, `ENDSWITH` and other operators in a condition   | Rewrite the condition; there is no helper for these                                                                                                                                                       |
| A column's `render="…"`                                       | `{{#if Field}}…{{else}}…{{/if}}` in the cell                                                                                                                                                              |
| `<switch>` blocks                                             | Nested `{{#if}}…{{else}}…{{/if}}`                                                                                                                                                                         |
| Component templates and runtime prompts                       | Content blocks cover shared content; there is no prompt at generation time                                                                                                                                |
| Images and barcodes                                           | `{{image Field}}`, `{{qr Field}}`, `{{barcode Field}}`                                                                                                                                                    |
| Headers, footers and page numbers                             | `<div class="od-header">`, `<div class="od-footer">`, `<span class="od-page"></span>` (see the [user guide](user-guide.md))                                                                               |
| Template settings on the S-Docs record (file name, email)     | Set them in `template.json` or Template Studio                                                                                                                                                            |

The converter reads the source as text. It does not check that the HTML or CSS is allowed in a template: `od lint` does, and the native renderer supports CSS 2.1 only.

## Sources

The mapping comes from the public S-Docs knowledge base only, read on 19 December 2026. No S-Docs template or customer file was used; the templates in the test are made up (`cli/test/sdocs.test.mjs`). Treat the mapping as a starting point and check a converted template against a preview.

- [Advanced Template Features](https://kb.sdocs.com/knowledge-base/sdocs/formatting-data/advanced-template-features/): merge field attributes, related lists, column attributes, render conditions.
- [Convert Between Different Template Formats](https://kb.sdocs.com/knowledge-base/sdocs/managing-templates/convert-between-different-template-formats/): the comment wrappers of related lists, queries and render statements.
- [The Named Query Feature](https://kb.sdocs.com/knowledge-base/sdocs/related-lists-and-soql-queries/the-named-query-feature/): named query fields.
- [Use Switch Statements](https://kb.sdocs.com/knowledge-base/sdocs/applying-logic/use-switch-statements/): `<switch>` blocks.
