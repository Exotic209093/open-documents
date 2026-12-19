# Migrating from Conga Composer

`od import --from conga` converts a Conga Composer Word template (`.docx`) into an Open Documents [Word template](user-guide.md). The file stays a Word file: only the merge fields change, so fonts, tables, headers and footers are untouched. It runs on your machine, never changes the file you give it, and lists everything it could not convert.

It converts Word templates only. Conga's Excel, PowerPoint, PDF and email templates are not covered.

## Convert a template

You need Node 24 and the [`od` command](../cli/README.md). To check field names against your org, you also need the Salesforce CLI logged in to it.

```sh
od import quote.docx --from conga --object Opportunity --target-org my-org
```

This writes `quote.open-documents.docx` in the current folder (or the file you name with `--out`; an existing file is never overwritten) and prints a report:

```text
Converted quote.docx to quote.open-documents.docx
  8 converted, 0 to check, 1 need a mapping, 1 not converted

Need a mapping (left as they were):
  {{OPPORTUNITY_REFERENCE}}
    No field of Opportunity matches OPPORTUNITY_REFERENCE. Add it to the map file ...

Not converted:
  {{TableHide:OPPLINEITEMS}} -> {{!-- Conga TableHide:OPPLINEITEMS --}}
    To hide the table when OPPLINEITEMS has no rows, put {{#if <relationship>}} ...
```

Then:

1. Fix what the report lists: add mappings and convert again, or edit the tags in Word.
2. In Template Studio, create a **Word** template on the same object and upload the converted file.
3. Validate it, preview it with a record, and publish.

`--json` prints the same report as JSON (`file`, `summary`, `report`).

### What `--target-org` does

Conga names a field after its label or report column, in capitals with underscores (`OPPORTUNITY_CLOSE_DATE`). The converter has to find the real field (`CloseDate`). With `--target-org` it reads the object's field list from your org and matches each name by API name or label, ignoring case, spaces and underscores, with the object's name removed from the front. It makes read-only calls: one for the root object, one for each child relationship a table uses, and one for a lookup when a name starts with it (`OPPORTUNITY_ACCOUNT_NAME` becomes `{{Account.Name}}`). Nothing is saved in Salesforce.

Without `--target-org` nothing is guessed. Only the names in your map file are converted, and every other field is listed as needing a mapping.

### The map file

A Conga query alias such as `OPPLINEITEMS` says nothing about which records it holds, so you say which child relationship it is. Do the same for any field the converter could not match:

```json
{
  "datasets": { "OPPLINEITEMS": "OpportunityLineItems" },
  "fields": {
    "OPPORTUNITY_REFERENCE": "Reference__c",
    "OPPLINEITEMS_PRODUCT": "Product2.Name"
  }
}
```

```sh
od import quote.docx --from conga --object Opportunity --map map.json --target-org my-org
```

Names in the map match without regard to case or underscores. A dataset whose alias is the relationship's own name, the child object's name or its plural label needs no entry. A field in the map is used as written, so it can be any merge path (`Account.Owner.Name`).

## What is converted

| Conga Composer                                                             | Open Documents                                    |
| -------------------------------------------------------------------------- | ------------------------------------------------- |
| `{{OPPORTUNITY_NAME}}` (text-based merge field)                            | `{{Name}}`                                        |
| `«OPPORTUNITY_NAME»` (a Word merge field, simple or complex)               | `{{Name}}`                                        |
| `{{OPPORTUNITY_ACCOUNT_NAME}}`                                             | `{{Account.Name}}`                                |
| `{{TODAY}}`                                                                | `{{$Today}}`                                      |
| `{{OPPORTUNITY_CLOSEDATE \@ "MMMM d, yyyy"}}`                              | `{{date CloseDate "MMMM d, yyyy"}}`               |
| `{{OPPORTUNITY_AMOUNT \# Currency}}`                                       | `{{currency Amount}}`                             |
| `{{OPPORTUNITY_AMOUNT \# "#,##0.00"}}`                                     | `{{number Amount 2}}`                             |
| `{{OPPORTUNITY_PROBABILITY \# "0%"}}`                                      | `{{percent Probability}}`                         |
| `\* Upper`, `\* Lower`, `\* FirstCap`                                      | `{{upper …}}`, `{{lower …}}`, `{{capitalize …}}`  |
| `{{TableStart:OPPLINEITEMS}}` … `{{TableEnd:OPPLINEITEMS}}` in a table row | `{{#each OpportunityLineItems}}` … `{{/each}}`    |
| A field of the main record inside a table row                              | `{{../StageName}}`                                |
| A field Word split across formatting runs                                  | One tag, in the formatting of its first character |

A table row that starts with `TableStart` and ends with `TableEnd` repeats once per record, as it did in Conga, because Open Documents repeats a row whose first and last cells hold `{{#each}}` and `{{/each}}`. Fields in the body, headers, footers and table cells are converted.

Converted, but check the result (the report lists these under "To check"):

- **A currency symbol in a number picture** (`\# "$#,##0.00"`) becomes `{{currency Amount}}`, which prints the record's currency in the user's locale, not the symbol you typed.
- **Other text in a number picture** (`\# "0.0 kg"`) is not printed by `{{number}}`. Type it after the tag.
- **`\* Caps`** capitalised every word; `{{capitalize}}` capitalises the first letter only.
- **`{{HTML:FIELD}}`** becomes `{{Field}}`. A Word template prints rich text as plain text.
- **Date pictures** are kept, with `am/pm` written as `a` and the day names `dddd` and `ddd` as `EEEE` and `EEE`. Check any other pattern letters against a preview.
- **A table region inside another** becomes a nested loop. Check that the inner relationship belongs to the outer row's object.

## What is not converted

Each of these is reported and left where you can find it. A special field becomes a comment tag such as `{{!-- Conga TableHide:OPPLINEITEMS --}}`, which prints nothing; a field is left as you typed it.

| Conga Composer                                              | What to do instead                                                                                                                        |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| A field name that matches no field                          | Add it to the map file, or type the tag in Word                                                                                           |
| A dataset alias that is not a child relationship's name     | Add it to `datasets` in the map file                                                                                                      |
| `{{TableHide:Alias}}`                                       | Put `{{#if OpportunityLineItems}}` in a paragraph before the table and `{{/if}}` in one after it                                          |
| `{{TableGroup:…}}`, `TableGroupStart`, `TableGroupEnd`      | `{{#each (groupBy OpportunityLineItems "Product2.Family")}}` with `{{Key}}` and `{{#each Rows}}`                                          |
| `{{IMAGE:Field}}`                                           | Insert a placeholder picture and set its alt text to `{{image Field}}`                                                                    |
| Word `IF` fields                                            | `{{#if (eq StageName "Closed Won")}}…{{else}}…{{/if}}` typed as text. An `IF` field stays in the file, but its merge fields will not fill |
| Word formula fields such as `=SUM(ABOVE)`                   | `{{sum OpportunityLineItems "TotalPrice"}}`                                                                                               |
| Other `NAME:value` special fields (barcodes, checkboxes)    | Rewrite by hand; see the [user guide](user-guide.md)                                                                                      |
| Datasets from a report, or a query that is not a child list | Open Documents reads records only through the root record's relationships. A [data model](architecture.md#data-models) may cover it       |
| Data from outside Salesforce                                | Not supported; bring the data into Salesforce first                                                                                       |
| Fields in footnotes, endnotes and comments                  | Not read: only the body, headers and footers are converted. Move the field into the body                                                  |
| Button URL parameters (queries, output file name, email)    | Set the file name pattern and email settings on the template; use Flow for automation                                                     |

A tag that Word split across two paragraphs is not joined.

## Sources

The mapping comes from Conga's public documentation only. No Conga template or customer file was used; the test fixture is made up and built inside the test (`cli/test/conga.test.mjs`).

Conga's documentation portal does not serve its pages to a non-browser client, so these pages were read as search-result excerpts on 19 December 2026, not in full. Treat the mapping as a starting point and check a converted template against a preview.

- [About Microsoft Word Merge Templates](https://documentation.conga.com/en/composer-for-salesforce/current/composer-for-administrators/creating-composer-templates/word-templates/word-template-basics/about-microsoft-word-merge-templates): text-based (`{{ }}`) and traditional (`« »`) merge fields.
- [Formatting Word Merge Fields with Picture Switches](https://documentation.conga.com/en/composer-for-salesforce/current/composer-for-administrators/creating-composer-templates/word-templates/word-template-basics/formatting-word-merge-fields-with-picture-switches): `\@` for dates, `\#` for numbers and currency.
- [Repeating Data in Word](https://documentation.conga.com/composer/latest/repeating-data-in-word-143198670.html): `TableStart` and `TableEnd` in a table row, and dataset names.
- [Special Merge Fields in Word Templates](https://documentation.conga.com/composer/latest/special-merge-fields-in-word-templates-143198683.html) and [TableHide in Word](https://documentation.conga.com/en/composer-for-salesforce/current/composer-for-administrators/creating-composer-templates/word-templates/special-merge-fields-in-word/tablehide-in-word): `TableHide`, `TableGroup`, `IMAGE`, `HTML`.
- [Basic Settings and Configuring Composer](https://documentation.conga.com/en/composer-for-salesforce/current/composer-for-administrators/getting-started-with-composer/configuring-composer/basic-settings-and-configuring-composer): the text-based merge field setting.
