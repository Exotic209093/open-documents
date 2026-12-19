# User guide

For people who generate documents, and for template authors who design them. Admins: see the [admin guide](admin-guide.md).

Some features below are marked **(next release)**. They are in the project's contracts and arrive with the version after `0.1.0`: Word output, barcodes, email, document packs and Word import. Everything else is in the current package.

## Generate a document

1. Open a record (an Account, Opportunity, Contact or Case, or any object your admin set up).
2. Open the **Generate Document** panel on the page, or press the **Generate Document** button in the actions menu.
3. Pick a **Template**. Only active templates for this kind of record are listed. A short description appears under the picker, and a preview of the first page appears below it. When there is only one template it is chosen for you, and its preview appears when you point at it or press **Show preview** (the render engine is not downloaded until you are about to use it).
4. Press **Generate**. One status line tells you where it is: **Ready**, **Generating…**, **Saving to Files…**, then **Saved to Files** (or **Failed**, with the reason below it). The file is ready to **Open** or **Download** a fraction of a second after the click, while it is still saving to Salesforce Files; a typical one-page document is saved about one second after the click. Open **Details** to see how long each step (merge, engine start, render, preparing the file, save) took.
5. When it finishes, the file is saved in the record's **Files**. Preview it, download it, email it, or press **Generate again**. If saving fails, you can still download the copy you have.

Warnings appear above the preview in plain words: a field you cannot read printed blank, an image could not load, or the template uses CSS the engine did not understand. A warning does not stop the document. Tell the template's author if it needs fixing.

The file's properties (what a PDF viewer shows under Document Properties, and what Word shows under File > Info) are filled in for you. The title is the file name, the author is you, the subject is the template's name, and the language is the document's language. PDFs from the basic renderer have no properties.

The **Generation History** panel (if your admin added it) lists the documents already generated for this record, with who made them, how long each took, and a link to the file.

### Generate documents for many records

1. Open a list view of Accounts, Contacts, Opportunities or Cases (or any object your admin set up) and select the records, up to 2,000.
2. Press **Generate Documents** at the top of the list. If you do not see it, ask your admin to add it.
3. Pick a **Template**. Only active templates for that kind of record are listed.
4. Press **Generate**. One document per record is generated in the background and saved to each record's **Files**.

The page shows how many documents have **succeeded**, **failed** and are still **queued**, and updates every few seconds. You can leave it; the work carries on. Each failure links to its record and to its Document Generation, with the reason. Press **Back to list** to return to the list view, or **Generate with another template** to run the same records again.

**Running the same records again.** Tick **Skip records whose document is unchanged** before you press **Generate**. A record is then left alone when its document would be the same as the last file generated for it from this template, so only the documents that changed are made. The page counts the rest as **skipped** when the run ends. If a record's last file was deleted, its document is generated again. A template that prints today's date or the time gives a different document every day, so its records are never skipped.

Documents made this way are drawn on the server, by the hosted renderer if your admin turned it on, otherwise by Salesforce's own PDF engine. A template that uses modern CSS can look different from the button on a record page.

### Email a document **(next release)**

After generating, press **Email**. The form suggests recipients from the record's own email fields and its Contact. The subject and body are filled in from the template, with the record's values already merged in. Edit anything, add addresses, and send. The file goes as an attachment. The send is logged on the generation (who it went to and when).

If Salesforce blocks the email, the message tells you why. Usually the org's email deliverability is set to "System email only": ask your admin.

### Document packs **(next release)**

A pack is several templates generated together, for example a cover letter, a quote and the terms. Choose a pack in the picker (packs are listed with templates). Open Documents renders each part in order and joins them into one PDF (in the browser), or saves one file per part when a Flow, the REST API or an Agentforce agent generates it: give the **Generate Document** action a **Pack Name** instead of a template. Server-side packs use the hosted renderer when your admin has set it up, like single templates.

## Template Studio

Template authors work in **Template Studio** (the Open Documents app, **Template Studio** tab). You need the **Open Documents Admin** permission set.

**The layout.** The Studio opens on a gallery of every template, each shown as its first page, with a search box and **New template**. Choose a template to open it. On the left is a rail with two tabs: **Fields** (the field list) and **Blocks** (snippets for every tag). Its hide button folds it to a strip of icons, which give the document more room and reopen either tab; the Studio remembers your choice in this browser. In the middle is the document: **Visual** at the top switches to the page as it will look, **Code** to the template's **HTML** and **CSS** tabs, and **Test** to [test mode](#test-mode). On the right is a side panel with three tabs: **Preview** (a live preview), **Details** (the template's settings) and **History** (its versions), so the document stays in view while you change settings or look back. **Preview** at the top shows or hides the panel (also Ctrl+\\, or Cmd+\\ on a Mac); while it is hidden the preview does not run, and it refreshes when you show it again. Drag the line between the document and the panel to widen or narrow it, or focus that line and use the Left and Right arrow keys (Home and End for the narrowest and widest). The panel's layout menu offers Narrow, Standard and Wide widths, and **Focus panel**, which shows the panel alone, for example to read the preview; **Back to split view** returns. The Studio remembers whether the panel is shown and its width in this browser. Along the bottom, the status bar shows **Problems**, whether your draft is saved, and the page count, cursor position, page setup and version; click the page setup to open **Details** or the version to open **History**. **Command palette** at the top (or Ctrl+K, Cmd+K on a Mac, also in the gallery) lists every action: type to narrow it, use the Up and Down arrows and press Enter. **Undo** in any editor (Ctrl+Z, or Cmd+Z on a Mac) takes back your last change, whether typing (each pause starts a new step), a field or block insert, a restored version or a Word import, and works across Visual, HTML and CSS; Ctrl+Shift+Z or Ctrl+Y redoes it. The history starts again when you open or reload a template. **Templates**, at the top left, takes you back to the gallery with your search as you left it; the browser's Back button does the same.

### Create a template

1. In the gallery, press **New template** and keep **HTML template** chosen (for a Word file you keep editing in Word, choose [Word template](#getting-a-word-template)). Give it a **Name**, choose the **Object** it is built from (the "root object": Opportunity, Account, a custom object), a **Page size** (A4, Letter, Legal) and an **Orientation**.
2. Edit the content (below). The preview refreshes as you type; the pages stay on screen with a thin bar above them while it updates. Press **Refresh preview** or Ctrl+Enter to force it. If the template has an error, the preview keeps the last pages that worked, says **Showing the last good preview** with the error, and **Go to line** takes you to it.
3. Pick a **Preview record** above the preview so you see real data: type to search by name, or open the list with the Down arrow. Studio remembers your choice for each object and uses it for that object's other templates.
4. Press **Publish** (or Ctrl+Shift+Enter, Cmd+Shift+Enter on a Mac). The publish review shows how many lines of HTML and CSS change against the live version and any problems; write a short note on what changed (History shows it), then press **Publish version N**. If the template is inactive, **Make available for generation** activates it as it publishes. Publishing checks the template, makes it the active version and archives the previous one. Until you publish, users keep generating with the last published version. Edits are saved as a **Draft**.

If the template has a mistake (an unknown helper, a missing `{{/each}}`), the publish review lists it and offers only **Review problems**, which opens **Problems** with the line and column.

### Visual mode

Visual mode is a word-processor view. Use the toolbar for headings (H1 to H3), paragraph, bold, italic, underline, bulleted and numbered lists, alignment, **Insert table**, **Insert image by URL**, **Page break**, **Header** and **Footer**. Click a field in the **Fields** list to drop its tag at the cursor. Tags show as text such as `{{Name}}` and print as values.

You can also type `{{` to pick a field without leaving the text. A list of the object's fields opens at the cursor; keep typing to narrow it (`{{clo` finds Close Date), use the Up and Down arrows to move, and press Enter or Tab to insert the tag, formatted for the field type as the field picker does. Press Escape to close the list and keep what you typed. Pasted text never opens the list.

Visual mode is best for letters and simple layouts. Switch to Code for anything detailed. Visual mode keeps your tags and CSS, but it may tidy the HTML.

### Code mode

The **Code** tab is the template's HTML with merge tags. The **CSS** tab is its stylesheet. Write ordinary HTML and CSS. The Studio checks the template half a second after you stop typing.

### Problems

**Problems**, at the left of the status bar, counts the template's errors, warnings and notes; a preview that fails to merge adds its error too. Click it to open the list above the status bar, errors first. **Go to line** takes you to the place in the HTML or CSS. Press Escape to close the list.

The **Code** tab's HTML and CSS editors number the lines and colour the markup. Merge tags stand out from the HTML around them, with `{{#if}}`, `{{#each}}`, `{{else}}` and their closing tags in a colour of their own. Problems with a place are underlined in the text, with a mark beside the line number; point at the underline to read the problem. The editor only inserts what you type: it does not add closing tags.

**Find and replace.** Press Ctrl+F (Cmd+F on a Mac) in the HTML or CSS editor, or choose **Find and replace** in the command palette. Selected text becomes the search. The bar shows how many matches there are ("3 of 12") and highlights them; press Enter for the next match and Shift+Enter for the previous one, and tick **Match case** to match capitals exactly. Type the new text in **Replace with**, then press Enter or **Replace** to change the current match, or **Replace all** to change every match, for example to rename a field throughout a template after a Word import. Ctrl+Z undoes a **Replace all** in one step. Press Esc to close the bar.

To insert a field while you type in the **Code** tab, type `{{`. A list of the object's fields opens at the cursor. Keep typing to narrow it (by label or API name), use the Up and Down arrows to pick one, then press Enter or Tab to insert its tag, formatted for the field type as in the field picker: `{{am` then Enter gives `{{currency Amount}}` on an Opportunity template. Esc closes the list and keeps what you typed. Ctrl+Z undoes the insert. Tab indents when the list is closed; press Esc, then Tab, to leave the editor.

### The field picker

The **Fields** tab, left of the editor, shows the fields of the template's object.

- Click a field to insert its merge tag at the cursor, formatted for the field type (a currency field inserts `{{currency Amount}}`, a percent field `{{percent Probability}}`, a date field `{{date CloseDate}}`, a checkbox `{{yesno IsPrivate "Yes" "No"}}`). A date with no pattern prints in your locale's short format. Add a pattern to change it: `{{date CloseDate "d MMMM yyyy"}}`.
- Click the arrow on a lookup (Account, Owner) to open the parent record and pick its fields, which inserts paths such as `{{Account.Owner.Name}}`.
- Click a child list (Opportunity Products, Contacts, Cases) to insert a ready-made table with a loop, using the first useful columns. Edit the columns afterwards.
- The **Blocks** tab inserts snippets for conditions, formatting, date arithmetic, text changes, sums, QR codes, images and headers. Open a group, then click a snippet to insert it at the cursor.

### Details

The **Details** tab in the side panel (also **Template settings** in the template name's menu) holds these settings:

| Setting                                         | What it does                                                                              |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Name**, **Description**                       | Shown in the picker.                                                                      |
| **Preferred renderer**                          | Auto (recommended), In-browser, Hosted or Native. See the admin guide.                    |
| **Page size**, **Orientation**, **Margin (mm)** | Page set-up. The margin applies on every side.                                            |
| **File name pattern**                           | The saved file's name. It takes tags: `Quote - {{Name}}`. The extension is added for you. |
| **Active**                                      | Only active templates with a published version appear in the picker.                      |
| **Output format** **(next release)**            | PDF (default) or Word (DOCX).                                                             |
| **Email subject / body** **(next release)**     | Defaults for the Email form. Both accept tags.                                            |

### History

**History**, in the side panel (also **Version history** at the top), lists the draft and every published version. Each publish creates a new numbered version and records who published it (**Published By**) and the publish note, shown under the version's date. Old versions stay for the record: a published or archived version can't be edited, from Template Studio or anywhere else, so edit the draft and publish again. Import a Word file into the draft, not into a published version. Each row has:

- **View**: the version's HTML and CSS, read-only, over the editor. **Back to editing** returns to the document.
- **Compare**: a line-by-line comparison **With the current draft** (what is in the editor now) or **With the live version**. Lines marked − are only in the version you chose; lines marked + are only in the one you compare it with. Long unchanged stretches are folded.
- **Restore as draft**: copies the version's HTML and CSS into the draft. Nothing published changes: the old version keeps its number, and publishing the draft creates a new one. For example, restoring version 1 while version 3 is live makes draft version 4, and publishing it makes version 4 live. If you have a draft or unsaved changes, the Studio asks first, because they are replaced.

### Test mode

**Test**, next to **Visual** and **Code** at the top, checks the draft against real records before you publish it.

- **Choose test records.** Type a record's name in the search on the left and pick it, or paste a record Id or the record's address from the browser bar. To add several at once, paste their Ids or addresses separated by spaces, commas or lines and press Enter. A test set holds up to 20 records. The set is kept while the tab is open; tick **Remember in this browser** to keep it after you close the tab. Test records are never saved on the template, so other authors choose their own.
- **Run.** A record you add is tested at once; **Run tests** (or Ctrl+Enter, Cmd+Enter on a Mac) tests them all again after you change the draft, and the circular arrow next to a result tests that record again. Each record is merged and rendered exactly as **Generate** would, and shows **OK**, **Warnings** (for example a field with no value, or a limit nearly reached) or **Failed** with the reason. The summary says when you have changed the draft since the last run.
- **Open a result.** Choose a result to see its pages in the middle. **PDF** and **Word** download that record's document, marked DRAFT / TEST. Nothing is saved to the record or to Files.
- **Branch coverage**, on the right, lists every `{{#if}}`, `{{else if}}`, `{{#unless}}` and `{{#each}}` in the draft with the records that showed it and the ones that didn't (for a list, the records with rows and those with none), and warns about a path no record takes, such as "The empty list hasn't been tested". Add a record that takes that path, for example an opportunity with no products. Click a block's name to see it in the HTML.
- **Health and limits** shows, for the chosen record, the merge and render time, pages, file size, and how much of Salesforce's limits for one click the merge used: SOQL queries, query rows, memory (heap) and CPU time. A bar turns orange near the limit, a sign that the template may need fewer fields or lists, or that large records will be generated in the background.

When you publish, the review shows the last test run. Failed tests are a warning: you can still publish.

### Two people editing one template

The Studio saves your draft about 1.5 seconds after you stop typing. If someone else (or you, in another browser tab) saved the same draft since you opened it, the Studio does not overwrite their work. It stops saving and says so in the status bar, for example "Sam saved a newer draft 2 minutes ago. Autosave paused.", with three choices:

- **Review changes** shows your draft and theirs side by side, line by line, without changing either. **Back to editing** returns to your draft.
- **Keep mine** saves your version over theirs.
- **Load theirs** replaces what is in your editor with theirs. Copy anything you want to keep first.

**Publish** stays unavailable until you choose Keep mine or Load theirs. Publishing checks the same thing, so you never publish a draft you have not seen.

## Tags: every one, with an example

A template is HTML plus **tags** in double curly braces. Tags are replaced with values from the record. A path is a field API name (`Name`, `StageName`, `Amount__c`) or a path through a lookup (`Account.Name`, `Account.Owner.Name`). Inside a loop, a path starts from the current row.

If a field is missing, blank, or you cannot read it, the tag prints nothing and the document gets a warning. A tag never stops the document.

Examples below use an Opportunity.

### Fields

| Tag                      | Result                                                                                                                           |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `{{Name}}`               | The Opportunity name, formatted for its type and your locale. Special characters are escaped, so `<b>` in a name prints as text. |
| `{{Account.Name}}`       | A field from the parent Account.                                                                                                 |
| `{{Account.Owner.Name}}` | Two levels up: the Account's owner.                                                                                              |
| `{{{Description}}}`      | Three braces print rich text with its formatting. Use only for **rich text fields**. Scripts and `on…` attributes are removed.   |
| `{{StageName}}`          | A picklist prints its **label** in your language. See [Picklists and checkboxes](#picklists-and-checkboxes).                     |

### Loops

```html
<table>
  {{#each OpportunityLineItems}}
  <tr>
    <td>{{@number}}</td>
    <td>{{Product2.Name}}</td>
    <td>{{number Quantity 0}}</td>
    <td>{{currency TotalPrice}}</td>
  </tr>
  {{else}}
  <tr>
    <td colspan="4">No products yet.</td>
  </tr>
  {{/each}}
</table>
```

- `{{#each Name}}…{{/each}}` repeats for each child record. Use the child relationship name (the field picker shows it).
- `{{else}}` is shown when there are no child records.
- Inside a loop: `{{@index}}` (starting at 0), `{{@number}}` (starting at 1), `{{@first}}` and `{{@last}}` (true or false, for use in conditions).
- `{{../Name}}` is the parent's value: inside a loop over line items, `{{../Name}}` is the Opportunity name. Two levels up is `{{../../Name}}`.
- A loop can sit inside another loop, up to ten levels deep, for example Contacts, then each Contact's Cases, then each Case's comments.
- A loop can go through lookups first: on an Opportunity, `{{#each Account.Contacts}}` lists the Account's contacts. Inside it, `{{../Name}}` is still the Opportunity.
- Each list shows at most 5,000 rows. The document gets a warning if rows were cut off.

### Conditions

```html
{{#if Description}}
<p>{{Description}}</p>
{{else}}
<p>No description.</p>
{{/if}} {{#unless IsClosed}}Still open{{/unless}} {{#if (eq StageName "Closed
Won")}}Congratulations!{{/if}} {{#if Amount}}Total: {{currency Amount}}{{else if
Probability}}Probability: {{percent Probability}}{{/if}}
```

`{{#if Path}}` is true when the value is not blank, not false, not 0 and not an empty list. `{{#unless Path}}` is the opposite. `{{else}}` and `{{else if …}}` are optional.

Comparison helpers go inside brackets: `eq` (equal), `ne` (not equal), `gt`, `gte`, `lt`, `lte`. Combine with `and`, `or` and `not`:

```html
{{#if (and (gt Amount 10000) (ne StageName "Closed Lost"))}}Priority deal{{/if}}
{{#if (or IsWon IsClosed)}}Finished{{/if}} {{#if (not IsClosed)}}Open{{/if}}
```

Text comparison is case-sensitive: `(eq "a" "A")` is false. Numbers compare as numbers, even when one side is text: `(eq "10" 10.0)` is true. Dates compare as dates. A date and a date-time field compare by day, so `(eq CreatedDate $Today)` is true for a record created today. A picklist compares its API value, not its label.

### Formatting

| Tag                                       | Example result                                                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `{{date CloseDate "d MMMM yyyy"}}`        | `9 March 2026`. With no pattern, the date uses your locale.                                                                                |
| `{{date CreatedDate "yyyy-MM-dd HH:mm"}}` | `2026-03-09 14:05`. Patterns follow Java `SimpleDateFormat`: `yyyy`, `MM`, `MMM`, `MMMM`, `dd`, `d`, `HH`, `mm`.                           |
| `{{number Quantity 2}}`                   | `1,234.50`. The second value is the number of decimals.                                                                                    |
| `{{currency Amount}}`                     | The amount in the record's currency (multi-currency orgs) or your org's.                                                                   |
| `{{currency Amount "USD"}}`               | In a currency you choose, by ISO code.                                                                                                     |
| `{{percent Discount}}`                    | `12.5%` for a value of 12.5. `{{percent Discount 2}}` gives `12.50%`.                                                                      |
| `{{default Phone "n/a"}}`                 | The value, or `n/a` when blank.                                                                                                            |
| `{{upper Name}}`, `{{lower Name}}`        | Upper or lower case.                                                                                                                       |
| `{{capitalize Name}}`                     | `Mary Ann Smith` for `mary ann smith`: the first letter of each word in capitals. For text in capitals, use `{{capitalize (lower Name)}}`. |
| `{{trim Name}}`                           | Removes spaces at the start and end.                                                                                                       |
| `{{truncate Description 80}}`             | The first 80 characters, then `…` if anything was cut. Choose the ending: `{{truncate Description 80 "..."}}`, or `""` for none.           |
| `{{replace Name "Ltd" "Limited"}}`        | Replaces every `Ltd` with `Limited`. The text is matched exactly, capitals included.                                                       |
| `{{lines Description}}`                   | Keeps the line breaks of a multi-line field (an address or a description).                                                                 |

### Totals and arithmetic

```html
Items: {{count OpportunityLineItems}} Subtotal: {{currency (sum
OpportunityLineItems "TotalPrice")}} Tax (20%): {{currency (mul (sum
OpportunityLineItems "TotalPrice") 0.2)}} Per item: {{round (div Amount (count
OpportunityLineItems)) 2}}
```

- `{{count List}}` and `{{sum List "Field"}}` work on a child list. They give plain numbers, so wrap them in `currency` or `number` with brackets, as above.
- `{{add a b}}`, `{{sub a b}}`, `{{mul a b}}`, `{{div a b}}` and `{{round x 2}}` work on numbers and can be nested. Dividing by zero prints nothing and adds a warning. `round` with no second value rounds to whole numbers.
- A missing number counts as nothing: the result is blank rather than an error.

### Dates

```html
Due: {{date (addDays CloseDate 30) "d MMMM yyyy"}} Renewal: {{date (addMonths
Contract_Start__c 12) "d MMMM yyyy"}} Open for {{daysBetween CreatedDate
$Today}} days. {{#if (lt (addDays CloseDate 30) $Today)}}Overdue{{/if}}
```

- `{{addDays Date 30}}` and `{{addMonths Date 12}}` add days or months. Use a negative number to go back: `{{addDays CloseDate -7}}`. A date-time keeps its time.
- Adding months keeps the day, or uses the last day of a shorter month: 31 January plus one month is 28 February (29 February in a leap year).
- `{{daysBetween A B}}` is the number of days from A to B. It is negative when B is earlier.
- Wrap them in `date` to choose the format, as above. They also work inside conditions.
- A blank date prints nothing.

### Text

The text helpers in the [Formatting](#formatting) table can be combined and used inside conditions and `default`: `{{default (trim Phone) "n/a"}}`, `{{#if (trim Phone)}}…{{/if}}`, `{{upper (truncate Name 20)}}`.

### Picklists and checkboxes

| Tag                                      | Result                                                                                                                                    |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `{{Status__c}}`                          | The picklist value's label, for example `In Progress` for the API value `In_Progress`. A multi-select picklist prints `Red, Green, Blue`. |
| `{{value Status__c}}`                    | The API value as stored: `In_Progress`, or `Red;Green;Blue` for a multi-select picklist.                                                  |
| `{{yesno IsPrivate}}`                    | `Yes` when the checkbox is ticked, `No` when it is not.                                                                                   |
| `{{yesno IsPrivate "Private" "Public"}}` | Your own words for ticked and not ticked.                                                                                                 |

- Labels are in the language of the person generating the document. A Flow or REST request's **Language** does not change them.
- Comparisons use the API value, so `{{#if (eq Status__c "In_Progress")}}` keeps working if an admin renames or translates the label.
- `upper`, `lower`, `truncate`, `replace`, `trim`, `capitalize`, `lines`, `concat` and `default` use the label. `{{Key}}` in a `groupBy` loop prints the API value.
- A checkbox on its own, `{{IsPrivate}}`, prints `true` or `false`.

### Filtering, sorting and grouping lists

```html
{{#each (where OpportunityLineItems "Product2.Family" "Hardware")}}…{{/each}}
Open pipeline: {{currency (sum (where Opportunities "IsClosed" false)
"Amount")}} {{#each (where OpportunityLineItems "Quantity" "gt" 10)}}…{{/each}}
{{#each (sortBy OpportunityLineItems "TotalPrice" "desc")}}…{{/each}} {{#each
(limit (sortBy OpportunityLineItems "TotalPrice" "desc") 5)}}…{{/each}} {{#each
(groupBy OpportunityLineItems "Product2.Family")}}
<h3>{{default Key "Other"}} ({{Count}} lines)</h3>
{{#each Rows}}{{Product2.Name}}<br />{{/each}} Subtotal: {{currency (sum Rows
"TotalPrice")}} {{/each}}
```

- `where` keeps only the rows that match: `(where List "Field" value)` for equal values, or `(where List "Field" "ne" value)` with `ne` (not equal), `gt`, `gte`, `lt` or `lte`. `(where List "Field")` keeps the rows where the field is filled in and not false. With `gt`, `gte`, `lt` and `lte`, rows where the field is blank are left out.
- `sortBy` sorts by a field, smallest first; add `"desc"` for largest first. Blank values go last.
- `limit` keeps the first rows: `(limit List 5)`.
- `groupBy` gives one entry per value of a field. Inside the loop, `{{Key}}` is the value, `{{Count}}` the number of rows and `{{Rows}}` the rows themselves, for `{{#each Rows}}` and `{{sum Rows "Field"}}`. Groups appear in the order their first row appears, so sort first to order them: `(groupBy (sortBy OpportunityLineItems "Product2.Family") "Product2.Family")`.
- Put the field name in quotes. It can go through a lookup (`"Product2.Family"`) and is loaded automatically.
- They work anywhere a list does: in `#each`, `sum` and `count`, inside each other and inside a loop (`(where ../OpportunityLineItems "Product2Id" Product2Id)`).

### Joining text

`{{concat "https://example.com/pay?ref=" Name}}` joins values and text into one. Blank parts are left out. It is most useful inside another tag, for example a QR code or an image that combines a web address with a field: `{{qr (concat "https://example.com/pay?ref=" Name)}}`, `{{image (concat "https://cdn.example.com/" ProductCode ".png")}}`. Numbers are joined without thousands separators (`1234.5`); wrap a part in `number`, `currency` or `date` for another format.

### Information about the organisation, the user and the record

| Tag                                                                                                              | Result                                                                                         |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `{{$Org.Name}}`, `{{$Org.Street}}`, `{{$Org.City}}`, `{{$Org.PostalCode}}`, `{{$Org.Country}}`, `{{$Org.Phone}}` | Your organisation's details (Setup, Company Information).                                      |
| `{{$User.Name}}`, `{{$User.Email}}`, `{{$User.Title}}`                                                           | The person generating the document.                                                            |
| `{{$Brand.PrimaryColor}}`, `{{$Brand.TextColor}}`, `{{$Brand.LogoUrl}}`, `{{$Brand.CompanyName}}`                | Your branding (see the admin guide). Use in styles: `style="color: {{$Brand.PrimaryColor}}"`.  |
| `{{$Record.Id}}`, `{{$Record.Url}}`                                                                              | The record's Id and its full link in Salesforce.                                               |
| `{{$Today}}`, `{{$Now}}`                                                                                         | Today's date, and the current date and time. Use with `date`: `{{date $Today "d MMMM yyyy"}}`. |
| `{{$Locale}}`, `{{$Language}}`                                                                                   | The document's locale (`de_DE`) and language (`de`). See below.                                |

### Language and locale

A Flow, an agent or the REST API can ask for a document in another locale and language than yours (the Generate Document action's **Locale** and **Language** inputs, or `locale` and `language` in the REST body). The locale changes how dates, numbers, currency and percentages print: with `de_DE`, `{{date CloseDate "d MMMM yyyy"}}` gives `9 März 2026`, `{{number Quantity 2}}` gives `1.234,50` and `{{currency Amount "EUR"}}` gives `1.234,50 €`. Without one, everything prints in your locale, as before.

To change the template's own text by language, test `$Language` (always lower case):

```
<h1>
  {{#if (eq $Language "de")}}Angebot
  {{else if (eq $Language "fr")}}Devis
  {{else}}Quote{{/if}}
</h1>
```

`$Language` is the requested language, or the locale's language (`de` for `de_DE`), or yours when neither is given. Keep every language in one template, so it is previewed, versioned and published together.

### Comments

`{{!-- This note is removed from the document --}}`

### Content blocks **(next release)**

`{{> Standard_Terms}}` puts the published content of the content block named `Standard Terms` (or `Standard_Terms`) here. Write standard terms, a header or a footer once as a block, and every template that includes it uses the block's latest published version, so publishing a change to the block changes them all. The block's tags use the record of the template that includes it: inside `{{#each Contacts}}` they read the contact.

A block is a template with Template Type `Block` and no root object. For now, create it and its versions as records; Template Studio support is coming. A block that doesn't exist, two blocks with the same name, or a block that includes itself are errors when you check or publish the template.

### Images

See the Images section below: `{{image …}}`.

### QR codes and barcodes

| Tag                                   | Result                                                                                                            |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `{{qr Id}}`                           | A QR code of the value (here the record Id).                                                                      |
| `{{barcode Name}}` **(next release)** | A Code 128 barcode of the value. Plain characters (ASCII) only. Other characters print nothing and add a warning. |

Both are drawn by the in-browser and hosted renderers. The native renderer leaves them out and warns. Control the size with CSS: `img.od-qr { width: 30mm; height: 30mm; }` and `img.od-barcode { height: 12mm; }`.

### Charts **(next release)**

`{{chart OpportunityLineItems "bar" "Product2.Name" "TotalPrice"}}` draws a chart of a related list: the list, the type (`"bar"`, `"line"` or `"pie"`), then the field for the labels and the field for the values, all but the list in quotes. Bars, the line and the first slice use your brand colour.

- Choose and order the rows first: `{{chart (limit (sortBy OpportunityLineItems "TotalPrice" "desc") 8) "bar" "Product2.Name" "TotalPrice"}}`. A bar or line chart shows at most 50 rows and a pie 12 slices; a pie leaves out values of 0 or less.
- Count per value with `groupBy`: `{{chart (groupBy OpportunityLineItems "Product2.Family") "pie" "Key" "Count"}}`.
- An empty list prints nothing, so wrap a heading in `{{#if OpportunityLineItems}}…{{/if}}`.
- The in-browser renderer and the hosted renderer (service 1.2.0 or later) draw the chart. The native renderer, and older hosted services, show a table of the labels and values instead, and warn.

![A bar chart of revenue by product, a line chart of monthly bookings and a pie chart of order lines per product family, each in the brand colour, as the in-browser renderer draws them.](images/charts-in-browser.png)

## Headers, footers and page breaks

Put one header and one footer anywhere in the template. They repeat on every page:

```html
<div class="od-header">{{$Brand.CompanyName}} | Quote {{Name}}</div>
<div class="od-footer">
  Page <span class="od-page"></span> of <span class="od-pages"></span>
</div>
```

`<span class="od-page"></span>` is the page number and `<span class="od-pages"></span>` the page count. They only work inside a header or footer.

For a page break, add `<div style="page-break-after: always"></div>` where you want one. To stop a table row or a block splitting across pages, use `page-break-inside: avoid` in the CSS.

## Images

| Source                    | How                                                                                                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A Salesforce File**     | Upload the file to Salesforce (Files). Copy its Version Id (starts `068`) and use `{{image "068…"}}`. A Document Id (starts `069`) also works and uses the latest version.                     |
| **A field on the record** | `{{image Logo_Url__c}}`, for a URL field or a field holding a File Id.                                                                                                                         |
| **A static resource**     | `{{image "/resource/myLogo"}}` for a file uploaded under Setup, Static Resources.                                                                                                              |
| **Your brand logo**       | `{{#if $Brand.LogoUrl}}{{image $Brand.LogoUrl}}{{/if}}`.                                                                                                                                       |
| **The browser extension** | The optional Open Documents Companion makes images (a signature, banner or QR) and saves them as Files, then gives you the `{{image "068…"}}` line to paste. See [extension.md](extension.md). |

Add a description for screen readers as a second value: `{{image Logo_Url__c "Company logo"}}`. Size images with CSS: `img { max-width: 60mm; }`.

In the in-browser renderer, images must come from Salesforce Files, static resources or inline data. Pictures hosted on other sites are not loaded: upload them to Files first. Unsafe values (such as `javascript:`) print nothing.

## Word templates

A Word template is a `.docx` file written in Microsoft Word, with the tags typed as ordinary text. Open Documents fills the tags in Salesforce and saves a Word file. The file is the template itself. It is never turned into HTML, so the styles, numbered lists, tables, headers and footers you set up in Word stay as they are.

### Word or HTML

| Choose a Word template when                                         | Choose an HTML template when                            |
| ------------------------------------------------------------------- | ------------------------------------------------------- |
| The document already lives in Word: a letter, contract or form      | You need PDF files                                      |
| The people who receive it want a file they can edit in Word         | You want charts, QR codes or barcodes                   |
| Your authors know Word better than HTML, and Word's layout is right | You want to edit with a live preview in Template Studio |

### Getting a Word template

The **Opportunity Proposal (Word)** sample is installed with the other sample templates (install them from the Home page). Generate it on an opportunity with products to see a Word template at work, then open the file in Word.

To make your own, open Template Studio and press **New template**. Choose **Word template**, pick the **Object** the tags read from and your `.docx` file (up to 3 MB), and press **Create**. Name is filled from the file name until you type one. The file becomes the draft of the new template. A file that can't be used, such as one with macros or one that is not a Word document, is refused with the reason, and no template is created. In the gallery a Word template shows **Word** under its name.

### A Word template in Template Studio

A Word template opens on its file instead of the editors. The top card shows the file with three buttons:

- **Replace file** uploads a new `.docx` (up to 3 MB) as the draft's file and checks it again. If the template has no draft yet, one is made. A file that can't be used is refused with the reason and the old file stays.
- **Download file** opens the file, so you can edit it in Word and replace it.
- **Publish** makes the draft live. It is off while the file has an error, with the reason in its tooltip; the **Publish** button at the top works the same way.

**Tags in this document** lists what the check found, errors first: each tag with an icon, the part it is in (Body, Header, Footer) and the text just before it, so you can find it in Word. Then come the fields and lists the tags read, each marked OK. Warnings, such as a field the object doesn't have, don't stop you publishing; that tag prints blank. The same findings appear under **Problems** in the status bar.

**Copy tags**, beside the checklist, lists the object's fields. Click a field, or its copy button, to put its tag on the clipboard, then paste it in Word. The menu next to it has formatted versions for dates (`{{date CloseDate "d MMMM yyyy"}}`), amounts, numbers, percentages and checkboxes, and **Copy condition**, which copies `{{#if Field}}`, an empty line and `{{/if}}` to paste around paragraphs. For a list, such as an opportunity's products, **Copy table row** copies one row of tags, one cell per column: select a row of cells in a Word table and paste, and it repeats for each record. **Copy list** copies three lines for a list made of paragraphs. **Details** and **History** work as for an HTML template. There is no preview of a Word template in Template Studio yet; generate one on a record to see the filled file.

### Typing tags

- Type tags as in any template: `{{Name}}`, `{{Account.Name}}`, `{{date CloseDate "d MMMM yyyy"}}`. The tags in [Tags: every one, with an example](#tags-every-one-with-an-example) work, apart from those under [Not supported](#not-supported-in-word-templates).
- Format the tag the way you want the value: the value takes the formatting of the tag's first character, so a bold `{{Name}}` prints a bold name.
- Word's curly quotes and non-breaking spaces inside a tag are read as plain ones, and so is a tag that Word split while you edited it.
- Tags work in the body, headers, footers and tables.

### Repeating a table row

Make a table with a heading row, then one row for the list. Type `{{#each OpportunityLineItems}}` at the start of the row's first cell and `{{/each}}` at the end of its last cell:

| Product                                           | Quantity                | Total                              |
| ------------------------------------------------- | ----------------------- | ---------------------------------- |
| `{{#each OpportunityLineItems}}{{Product2.Name}}` | `{{number Quantity 0}}` | `{{currency TotalPrice}}{{/each}}` |

The row repeats once for each line item and keeps the table's style. Rows above and below it, such as a total row, appear once. `{{#if}}` and `{{#unless}}` placed the same way show or hide a row.

### Showing or hiding paragraphs

Put `{{#if Description}}` on a line of its own, then the paragraphs to show, then `{{/if}}` on a line of its own. The lines holding only these tags are removed from the result, so they leave no empty line. `{{else}}` on its own line works the same way. A block tag inside a sentence works on that text only: `We will call you{{#if Phone}} on {{Phone}}{{/if}}.`

### Pictures

A picture you place in Word, such as a logo, stays as it is. To fill a picture from Salesforce Files, insert any picture as a placeholder and set its alt text to `{{image Logo__c}}`, where the field holds the File's version Id (`068…`). The picture is replaced in the same box and stretched to it. Add a second argument for the filled picture's alt text, for screen readers: `{{image Logo__c "Company logo"}}`. This works in the body only. In headers, footers and repeated rows the placeholder stays, and so does a picture whose File is missing or can't be read, each with a warning.

### Not supported in Word templates

- Tags in text boxes, footnotes, endnotes, comments, content controls and tracked deletions are not filled. They stay in the file as typed, and checking the template reports them.
- `{{{ }}}` (use two braces), `qr`, `barcode`, `chart`, `lines`, and `image` typed as text instead of in a picture's alt text. They make HTML, which Word can't take, so a template that uses them can't be published.
- Watermarks: a Word file has none, and the generation says so in a warning.

### What to expect from Word and PDF output

- A Word template makes Word (`.docx`) files: from the **Generate Document** button, the list view button, Flow, the REST API and Agentforce. The file name pattern works as usual, with `.docx` added.
- On the **Generate Document** panel there is no preview for a Word template. **Generate Word file** fills the file on the server and saves it to the record's **Files**.
- Page numbers are Word's own fields (Insert > Page Number, or the PAGE and NUMPAGES fields). They stay as fields, and Word shows the right numbers when it opens the file.
- A PDF from a Word template is not available yet. A request for one from Flow, the REST API or Agentforce fails with `PDF_NEEDS_RENDERER`. Ask for Word output instead. The Flow action **Generate Documents in Bulk** can't join the Word files into one combined PDF; ask it for a ZIP instead.

## Word import **(next release)**

You can start from a Word document. In Template Studio, click **New**, choose **A Word file** under **Start from**, pick your `.docx`, choose the object and click **Create**. The import review opens, and **Replace draft** fills the new template from the document. To replace the draft of a template you already have, use **Import Word** instead. The browser converts it to HTML and CSS. Open Documents finds merge fields in the Word file (Word MERGEFIELDs, and text like `«Name»` or `{{Name}}`) and rewrites them as tags such as `{{Name}}`. Any it cannot match to a field it lists, so you can map each one by hand.

Check the result in the preview. Complicated Word features (text boxes, floating shapes, columns) may need adjusting in Code mode. The original Word file is kept on the template version.

Pictures in the Word file (a logo, a signature) are saved once each as Salesforce Files on the template, and the template points at them, so the HTML stays small and easy to edit. Anyone who can read the template can see them. A picture over 3 MB, or in a format other than PNG, JPEG, GIF, BMP or WebP, stays inside the HTML, and the import message says so. The native renderer cannot draw a picture kept inside the HTML, so upload it to Files instead. If the converted document would still be too long for a template (131,072 characters), the import dialog warns you before you confirm.

An imported Word file becomes an **HTML template**: the HTML is what you edit, and the Word file is only kept for the record. To keep the Word file as the template and fill it directly, use a [Word template](#word-templates) instead. An HTML template can also make a Word file: set **Output format** to Word **(next release)**.

## Tips for documents that look the same in both renderers

The in-browser and hosted renderers (the same engine) draw modern CSS. The native renderer, used when Flow or batch generate without a hosted renderer, draws CSS 2.1 only. If a template might be generated both ways, write for the smaller set:

- Use **tables** for columns and layout, not flexbox or grid. Use `width` percentages on cells.
- Avoid `border-radius`, shadows, gradients and web fonts. Use `Arial`, `Helvetica`, `Georgia` or `Times New Roman` and let the renderer map them.
- Set colours with `{{$Brand.PrimaryColor}}` in `style` attributes, so branding follows the org.
- Use real units: `mm` and `pt`, not `vh` or `vw`.
- For multi-line text from a field (an address or a description), use `{{lines Description}}`, or add `white-space: pre-line` to its class, so line breaks show.
- Add `body { overflow-wrap: break-word; }` so long words and URLs do not run off the page.
- Use `page-break-inside: avoid` on table rows, totals and signature blocks.
- Put QR codes and barcodes only in templates that are generated in the browser or by a hosted renderer. The native renderer leaves them out.
- Keep the page count in mind: very long tables (thousands of rows) are fine, but each list is capped at 5,000 rows.
- Chinese, Japanese and Korean text prints in the browser and with a hosted renderer. The native renderer drops those characters.

**How to check both:** set **Preferred renderer** to **Native** in Details and generate from a record. Compare it with the preview, which uses the in-browser renderer. Fix any difference, then set the renderer back to Auto.

## A small complete example

Template for **Account** (a one-page statement):

```html
<div class="od-footer">
  {{$Org.Name}} | Page <span class="od-page"></span> of
  <span class="od-pages"></span>
</div>

<h1 style="color: {{$Brand.PrimaryColor}}">Account statement</h1>
<p>{{Name}}<br />{{default BillingCity "No city on file"}}</p>
<p>As at {{date $Today "d MMMM yyyy"}}. Prepared by {{$User.Name}}.</p>

<table>
  <tr>
    <th>Opportunity</th>
    <th>Stage</th>
    <th>Close date</th>
    <th>Amount</th>
  </tr>
  {{#each Opportunities}} {{#unless IsClosed}}
  <tr>
    <td>{{Name}}</td>
    <td>{{StageName}}</td>
    <td>{{date CloseDate "d MMM yyyy"}}</td>
    <td>{{currency Amount}}</td>
  </tr>
  {{/unless}} {{else}}
  <tr>
    <td colspan="4">No opportunities on record.</td>
  </tr>
  {{/each}}
</table>
<p>Total value on record: {{currency (sum Opportunities "Amount")}}</p>
```

The eleven sample templates (install them from the Home page) are complete, tested designs for Opportunity (a quote, a proposal, an order confirmation, an invoice with tax, a project brief, and the proposal again as a [Word template](#word-templates)), Account (a statement and a [mutual NDA with e-signature fields](recipes.md#try-the-mutual-nda)), Contact (a letter and a landscape certificate of completion) and Case. Copy one and change it.

**Project Brief** includes `{{> Project_Terms}}`. The shared **Project Terms** block adds review terms, the opportunity's next step when it has one, and its owner's contact details. Use the same tag in another Opportunity template to share those terms: the block carries its own inline styles, so it looks the same wherever it is included. Publishing a new version of the block changes every document that includes it the next time you generate them.
