# Admin guide

For Salesforce admins who install and look after Open Documents. Template authors and end users: see the [user guide](user-guide.md).

## What you are installing

Open Documents merges a Salesforce record into an HTML template and turns the result into a PDF (or a Word file). Salesforce data stays in your org unless you turn on the optional hosted renderer.

**Package type.** Until the AppExchange listing is live, Open Documents is distributed as an **unlocked package with no namespace**. The managed version for AppExchange will use the `opendocs` namespace. When you move to it, component names gain the prefix (`opendocs__Document_Template__c`, `opendocs:odGenerateDocument`, permission sets `opendocs__Open_Documents_Admin`), and your data and templates carry over only if you export and re-import them (see [Moving templates between orgs](#moving-templates-between-orgs)), because a managed package is a separate install from the unlocked one. Plan on installing the managed version in a sandbox first.

## Install

You need a Salesforce admin user. The package works in Lightning Experience (Enterprise, Unlimited, Developer editions and sandboxes). It uses Lightning Web Security, which is on by default in new orgs. Check that **Use Lightning Web Security for Web Components and Aura Components** is on in Setup, Session Settings.

**From a link.** Open one of these in a browser where you are logged in as an admin, and replace `04t…` with the package version Id from the release notes:

- Production and Developer Edition: `https://login.salesforce.com/packaging/installPackage.apexp?p0=04t…`
- Sandbox: `https://test.salesforce.com/packaging/installPackage.apexp?p0=04t…`

Choose **Install for Admins Only**. That is the safe default: only admins get the components, and you grant everyone else access through the permission sets below.

**From the command line.**

```sh
sf package install --package 04t… --wait 30 --target-org <your-org> --no-prompt
```

Installation takes about a minute. The package is about 5.5 MB of metadata (most of it the render engine). It adds these things:

- Three custom objects (`Document_Template__c`, `Document_Template_Version__c`, `Document_Generation__c`), plus packs (`Document_Pack__c`, `Document_Pack_Item__c`) where your version includes them, and a custom metadata type (`Document_Settings__mdt`).
- Apex classes starting with `OD`, Lightning web components starting with `od`, static resources starting with `od`, Visualforce pages starting with `OD` (`ODUploadBridge` and the `ODListViewGenerate<Object>` pages behind the list button) and one Visualforce component (`ODListViewRedirect`).
- A Lightning app, **Open Documents**, with four tabs: **Home**, **Template Studio**, **Document Generations** (the generation log) and **Document Packs**. Templates are created and edited in Template Studio. The **Document Templates** tab is still installed but not in the app's navigation bar; users can add it, or tabs such as Accounts and Opportunities, with the pencil icon at the end of the navigation bar.
- Record pages, a **Generate Document** quick action and a **Generate Documents** list button for Account, Contact, Opportunity and Case.
- Two permission sets.

## Permission sets

| Permission set           | Who                              | What it allows                                                                                                                                                            |
| ------------------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Open Documents Admin** | Template authors and admins      | Create and edit templates and packs, publish versions, change settings, see every generation (the **View All** and **Modify All** rights on every Open Documents object). |
| **Open Documents User**  | Everyone who generates documents | Read templates, generate documents, see their own generations. They cannot edit templates.                                                                                |

Neither permission set gives access to the records a document is built from. A user can only generate a document for records they can already see, and fields they cannot read in Salesforce print as blank (with a warning). Give users the object and field access they already need for those records.

To assign: Setup, **Permission Sets**, pick the set, **Manage Assignments**, **Add Assignment**. Or from the command line:

```sh
sf org assign permset --name Open_Documents_Admin --target-org <your-org>
```

**Open Documents Admin** also grants the **Manage Locked Templates** custom permission (`Open_Documents_Manage_Locked_Templates`). See the next section.

## Locked and restricted templates

Two settings on each template, in Template Studio's **Details** tab (or on the Document Template record), control who can change it and who can use it.

**Locked.** Lock a template to protect its layout and branding. Only users with the **Manage Locked Templates** custom permission can then edit its drafts, publish versions, change its settings, import a Word file into it, or unlock it. Only they can lock a template in the first place. Everyone else sees a **Locked** badge, and Template Studio opens the template read-only. The rule is enforced in Apex and by validation rules on `Document_Template__c` and `Document_Template_Version__c`, so it also applies to record pages, data loads and the API. Locking does not stop users from generating documents from the template, and it does not stop deletion: control that with the object's Delete permission.

To let template authors edit templates but not locked ones, give them a permission set with the same object and field access as Open Documents Admin but without the custom permission. To let someone else manage locked templates, add **Manage Locked Templates** to a permission set they have (Setup, **Permission Sets**, the set, **Custom Permissions**).

**Required permission.** Limit a template to certain users. Enter the API names of one or more custom permissions, separated by commas (for example `Generate_HR_Documents, HR_Managers`). Only users who have at least one of them:

- see the template in the **Generate Document** picker and in the Find Document Templates action (Agentforce);
- see packs that contain the template;
- can generate from it with the button, a pack, Flow, Agentforce, batch or the REST API. Everyone else gets "You don't have permission to use template …", and server-side requests are logged as Failed generations.

Leave it blank to let everyone with access to Open Documents use the template. To set it up: Setup, **Custom Permissions**, **New** (for example `Generate_HR_Documents`), then add it to the permission sets of the users who need the template. Template Studio checks that the names exist when you save. Use the namespace prefix for a custom permission from another package (`ns__Name`).

Template Studio is not filtered: authors still see and edit restricted templates. The restriction is about using a template, not record sharing: users with read access to Document Templates can still open the template record. If a template's content is confidential, make the object Private in sharing settings and share it as needed.

## Moving templates between orgs

Templates are records, not metadata, so deploys and change sets don't move them. To copy templates from a sandbox to production, or from the unlocked package to the managed one, export them to a template file and import that file in the other org.

With the [`od` command-line tool](../cli/README.md), logged in to both orgs with the Salesforce CLI:

```sh
od export "Opportunity Quote" "Standard Terms" -o sandbox --out templates.json
od import templates.json -o production
```

Or call the REST API directly: see [Export and import](#rest-api) under REST API below.

- **What's in the file.** Each template's settings (object, page size, orientation, margin, file name pattern, preferred renderer, output format, email subject and body) and the HTML and CSS of its live version, or of its draft when it has never been published. Record Ids, the active and locked flags, required permissions and the email from address are left out, because they belong to the org. A file holds up to 50 templates.
- **What import does.** Each template becomes a new, active template with one draft version. Nothing is published, and existing templates are never changed. A name that's already taken gets a ` (2)` suffix. Content blocks are imported first. A block whose name another block already has is skipped, so templates keep using the existing block.
- **What gets skipped.** A template is skipped, with the reason, when its object doesn't exist in the target org, a setting has a value the org doesn't allow, or its body has template errors.
- **Warnings.** Import warns about images or links that point at a File by Id (`068…`), because those Files don't exist in the other org: upload them again and update the reference. It also warns when a template includes a content block that isn't published in the target org. Publish blocks before the templates that use them.
- **Not yet supported.** Word templates can't be exported, because their Word file lives in Files.
- **Who can do it.** Export needs read access to the templates, and honours **Required Permissions**. Import needs the **Open Documents Admin** permission set.

After importing, open each template in Template Studio, check it against a record and publish it.

## Setup wizard

Open the **Open Documents** app and look at the **Home** page. It has two tabs: **Overview**, with the setup card and activity, and **Settings**, with the settings you come back to. The **Set up Open Documents** card at the top of Overview is the only setup checklist, so you do not need to edit metadata by hand. Below it, **Usage** shows numbers for the last 30 days (documents, average, median, p95 time).

The card's header shows whether the render engine loaded in this browser and how many **Required steps** are left, for example **2 steps to do, 1 to check by hand** (the Generate action can't be detected, so it is never counted as done). Once they are done it folds to one line, **Setup complete, 1 to check by hand**, with a **Review** button that opens the steps again. The required steps are:

- **Permissions.** Search users and assign **Open Documents Admin** or **Open Documents User**. You need the Manage Users or Assign Permission Sets permission to do this.
- **Templates.** Install the sample templates, or create your own in Template Studio.
- **Generate action.** Links to each object's page layouts. Salesforce code can't check layouts, so this step shows **Check by hand** and is not counted (see [Add the Generate Document action to your layouts](#add-the-generate-document-action-to-your-layouts)).
- **Generation log.** A **Schedule daily** button for the maintenance job, and a link to the retention settings (see [Data retention and privacy](#data-retention-and-privacy)).
- **First document.** Done once a document has been generated and saved in the org.
- **Render engine.** Appears only when the in-browser engine fails to load, with the reason. Until it loads, documents use the basic server renderer.

Under the steps, the **Settings** links (Branding, Rendering, Email) each show **Default** or **Customised** and open that section of the Settings tab.

### Settings

The **Settings** tab on Home is always two clicks away, whether or not setup is complete: open the tab, then pick a section. Settings are optional, and the defaults are fine for most orgs. To link straight to a section, add `?c__tab=settings&c__section=email` (or `branding`, `rendering`, `log`) to the Home tab's address.

- **Branding.** Overrides for company name, logo URL and primary colour (see Branding below). Without them, templates use your org's Lightning theme.
- **Rendering.** Turn on the hosted renderer, enter the Named Credential API name, and press **Test connection** (see below). The same step has **Publish an event when a document finishes** (on by default; see Generation events).
- **Email.** It tells you whether your org can send email, and sets the default From address, the allowed recipient domains, whether automation may send email, and activity logging (see Email deliverability).
- **Generation log.** How many days to keep Document Generation records, when to mark unfinished generations failed, and the same **Schedule daily** button as the setup step.

Settings are saved to the `Document_Settings.Default` custom metadata record through a metadata deployment, so they take a few seconds to apply. The page shows when the save succeeded or failed.

### Reports and dashboard

The **Open Documents** report and dashboard folders hold four reports on the generation log (generations by template, by renderer, failures with their error messages, and duration bands with the p95) and the **Open Documents Generations** dashboard. They use the **Document Generations with Template** report type, which you can also use for your own reports.

![The Open Documents Generations dashboard: document and failure counts for the last 30 days, generations by template and status, a renderer donut, duration bands with the cumulative share line for p95, and failures by template.](images/generations-dashboard.png)

The folders are not shared when you install the package. Share them (Reports or Dashboards tab, folder menu, **Share**) with the users who should see them. A **Dashboard** button appears on the Home page for users who can see the dashboard. The dashboard runs as the user who installed the package, so everyone it is shared with sees that user's numbers; change **View dashboard as** to limit what they see. Each report runs as the person viewing it.

Reports have no percentile, so the **Generation Duration (p95)** report groups durations into bands with a cumulative share: p95 is in the first band where **Cumulative %** reaches 95%. The **Usage** card on Home shows the exact figure.

**Install sample templates.** Press the button in the setup card's **Templates** step to create eleven ready-made templates (Opportunity Quote, Opportunity Proposal, Opportunity Proposal (Word), Order Confirmation, Opportunity Invoice, Account Statement, Contact Letter, Certificate of Completion, Mutual NDA, Project Brief, Case Summary) and publish them. The installer publishes the **Project Terms** content block first so Project Brief can include it. Opportunity Proposal (Word) is a [Word template](user-guide.md#word-templates): its Word file is stored on its template version and it makes Word files. Running it again creates only the ones that are missing. Delete or edit them freely.

## Add the Generate Document action to your layouts

Users generate documents from a record. There are two ways to put the control on a record, and you can use both.

### The quick action (a button)

The package includes a **Generate Document** action for Account, Contact, Opportunity and Case. Add it to a page layout:

1. Setup, **Object Manager**, pick the object, **Page Layouts**, edit the layout.
2. In **Salesforce Mobile and Lightning Experience Actions**, drag **Generate Document** into the list.
3. Save.

For any other object (including custom objects), create the action yourself:

1. Object Manager, the object, **Buttons, Links, and Actions**, **New Action**.
2. **Action Type**: **Lightning Web Component**. **Lightning Web Component**: `c:odGenerateDocument` (`opendocs:odGenerateDocument` in the managed package).
3. **Label**: Generate Document. Save, then add it to the layout as above.

Templates are tied to one root object. A template made for Opportunity only appears on Opportunity records.

### The list view button (many records at once)

The package also includes a **Generate Documents** list button for Account, Contact, Opportunity and Case. Users select records in a list view, pick a template and generate one document per record in the background (see the [user guide](user-guide.md#generate-documents-for-many-records)). Add it to the object's list views:

1. Setup, **Object Manager**, pick the object, **Search Layouts for Salesforce Classic**.
2. Edit the **List View** layout. Under **Custom Buttons**, move **Generate Documents** to **Selected Buttons**. Save.

The button appears on every list view of that object (Lightning uses this layout too). Users need the **Open Documents User** permission set, which grants the four Visualforce pages behind the button (`ODListViewGenerate<Object>`). A run takes at most 2,000 records and uses one batch Apex job. The job takes up to 50 records per transaction, fewer when the template loads a lot of data for each record. Server-side generation uses the hosted renderer when it is on, otherwise the native renderer, so check that the template looks right in the native renderer first.

For another object, copy one of the pages, for example `ODListViewGenerateAccount`, change `standardController` to your object, and create a list button on that object: **Display Type** List Button, **Display Checkboxes** on, **Content Source** Visualforce Page, your page.

### The record page component (a panel)

The **Generate Document** component can also sit on the page. It shows the template picker, a preview of the first page, the generation timings and a link to the file.

1. Open a record, then the gear, **Edit Page**.
2. Drag **Generate Document** to the top of the sidebar (the right-hand column). It is built for a column about 400 px wide, keeps the record details at the top of the main column, and lists the three latest documents for the record under **Generate**, with **View all** for the rest. **Generation History**, the full list of documents generated for the record, is still available in App Builder if you want it on the page as well.
3. Save and **Activate**.

The app ships record pages for Account, Contact, Opportunity and Case (`OD_*_Record_Page`) with one Open Documents card: **Generate Document** at the top of the sidebar, above the related lists, and the record details first in the main column. They apply inside the Open Documents app only, including to records opened from search or a lookup; the app's navigation bar does not need those objects' tabs.

### The screen flow component

Use **Generate Document** as a component on a flow screen for guided processes, such as "collect the details, then produce the contract". Unlike the **Generate Document** action, which renders on the server (native or hosted), the component renders in the user's browser with the same engine as the button: modern CSS, QR codes and barcodes, and Word output without a hosted renderer. If the engine cannot load, it falls back to the native renderer, as the button does.

| Input                  | What to set                                                                                                    |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| Record ID              | Required. The record to merge, usually `{!recordId}`. The file is saved to its Files                           |
| Template Name          | Optional. The template or pack to use, for example `Opportunity Quote`. Hides the picker                       |
| Template ID            | Optional. The same by Id; used instead of Template Name when both are set                                      |
| Format                 | Optional. `PDF` or `DOCX`. Replaces the template's format and hides the format choice                          |
| Generate Automatically | Optional. `{!$GlobalConstant.True}` generates as soon as the screen opens. Otherwise the user presses Generate |

Leave Template Name and Template ID blank to let the user pick from the templates for the record's object. Outputs, for later elements (tick **Manually assign variables** or use the component's automatic output):

| Output                           | Value                                                                     |
| -------------------------------- | ------------------------------------------------------------------------- |
| File ID (ContentDocument)        | The saved File, for example to pass to an e-signature action              |
| File Version ID (ContentVersion) | The file version                                                          |
| Generation ID                    | The Document Generation log row; use it with **Email Generated Document** |
| Success                          | True once the file is saved                                               |
| Error Message                    | Why it failed, when Success is false                                      |

The user can't press Next while the document is being generated. If generation fails, Next still works and Success is false, so add a Decision on Success after the screen. With Generate Automatically on, going back to the screen generates another file, so turn off **Previous** on the screens that follow.

Example: a screen flow on Opportunity that generates the sample quote and shows the File Id. [`samples/flows/flows/OD_Generate_Quote_Screen.flow-meta.xml`](../samples/flows/flows/OD_Generate_Quote_Screen.flow-meta.xml) is this flow; deploy it as described in the [Flow recipes](recipes.md).

1. Setup, **Flows**, **New Flow**, **Screen Flow**.
2. **New Resource**: Variable `recordId`, Text, **Available for input**.
3. Add a **Screen** (Generate Quote). Drag **Generate Document** onto it. Set **Record ID** to `{!recordId}`, **Template Name** to `Opportunity Quote` and **Generate Automatically** to `{!$GlobalConstant.True}`.
4. Add a second **Screen** (Quote Generated) with a **Display Text**: `File Id: {!Generate_Quote.contentDocumentId}` (use your component's API name), plus Success and Error Message if you like. Turn off **Previous** on this screen.
5. Save and **Activate**. Add the flow to the Opportunity record page (**Flow** component, pass the record Id into `recordId`) or create a quick action of type **Flow**.

Opening it on an opportunity renders the quote in the browser, saves it to the opportunity's Files, and the second screen shows the File Id (`069…`).

## Branding

Documents pick up your company colours and logo in two layers. Templates reach them with `{{$Brand.PrimaryColor}}`, `{{$Brand.TextColor}}`, `{{$Brand.LogoUrl}}` and `{{$Brand.CompanyName}}`.

1. **Document Settings overrides.** If you fill in `Brand_Primary_Color__c`, `Brand_Logo_Url__c` or `Brand_Company_Name__c` on the `Default` record, that value wins. Each value is separate: you can override only the colour.
2. **Your Lightning theme.** Otherwise Open Documents reads the brand colour and logo from your custom theme (Setup, **Themes and Branding**). Salesforce does not tell the package which theme is active, so it uses the most recently changed custom theme that has a branding set. If you keep several themes, override the values in Document Settings instead.
3. **Fallback.** With no theme, the company name is your organisation name, the colour is `#0176d3` and the text colour `#181818`.

The Open Documents screens themselves have no branding of their own. They follow your Lightning theme.

To edit the overrides by hand: Setup, **Custom Metadata Types**, **Document Settings**, **Manage Records**, **Default**. The logo must be a URL the renderer can load: use a File (ContentVersion Id, as `{{image "068…"}}`) or a static resource path for the in-browser renderer.

## Renderers: what runs where, and when

| Renderer       | Runs in                              | Used when                                                                       | Strengths and limits                                                                                                                                           |
| -------------- | ------------------------------------ | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **In-browser** | The user's browser (WebAssembly)     | A person clicks Generate on a record                                            | Modern CSS (flexbox, grid, web-style fonts), fast (a typical page in 10 to 100 ms), data never leaves the browser, PDF and Word output, QR codes and barcodes. |
| **Native**     | Salesforce's own PDF engine, in Apex | Flow, batch, API or Agentforce when no hosted renderer is on, and as a fallback | CSS 2.1 only (no flexbox, grid or web fonts), PDF only. QR codes and barcodes are left out with a warning. Costs Apex CPU time.                                |
| **Hosted**     | A container you run                  | Flow, batch, API or Agentforce, when you turn it on                             | Same engine as the browser; Files images are sent inlined (see Limits). Needs a Named Credential. PDF and Word output.                                         |

The order Open Documents picks from:

1. A user is present (button, quick action): **in-browser**.
2. No user (Flow, batch, API) and the hosted renderer is on: **hosted**.
3. Otherwise: **native**. If the template uses CSS the native renderer cannot draw, the user sees a warning.

A template can name a **Preferred renderer** (Auto, In-browser, Hosted or Native) in Template Studio settings. Auto follows the order above.

**Word templates** need no renderer for Word output: Apex fills the Word file in every context (button, Flow, batch, API, Agentforce), and the generation shows the renderer as Native. A PDF from a Word template is not available yet, from a button or anywhere else. A request for one from Flow, the REST API, batch or Agentforce fails with error code `PDF_NEEDS_RENDERER` and this message, and no file is made:

> Template "&lt;name&gt;" is a Word template: here it makes Word (DOCX) files. A PDF from a Word template needs the Generate card in the browser or the hosted renderer. Ask for DOCX output instead.

Ask for Word output instead: set the template's **Output format** to Word, or pass `DOCX` as the **Format** input of **Generate Document** or the `format` field of the REST API. Converting the filled Word file to PDF in the browser and in the hosted renderer is planned.

A template looks the same from a button and from a Flow only when both use the same engine. If a template uses flexbox or grid and you generate it from a Flow without a hosted renderer, the native renderer will not lay it out the same way. Write for both (see the [user guide](user-guide.md#tips-for-documents-that-render-well-in-both-renderers)) or turn on hosted.

## Hosted renderer setup

The hosted renderer is optional and off by default. It receives the merged HTML (and any images already inlined in it) over HTTPS, renders it in memory and returns the file. It stores nothing.

Follow [hosted.md](hosted.md): run the container, create the External Credential and Named Credential, then in Document Settings turn on **Hosted Renderer** and enter the Named Credential API name. Press **Test connection** on Home, **Settings**, **Rendering** to call the service's health endpoint.

## Email deliverability

Documents can be emailed straight from the Generate Document panel, and from Flow with the Generate Document action, or later with the Email Generated Document action (for example after an approval; see the [Flow recipes](recipes.md)). Salesforce has to be allowed to send email:

1. Setup, **Deliverability**.
2. **Access level**: **All email**. New scratch orgs and sandboxes default to **System email only**, which blocks these messages. Sandboxes are often set to **No access** after a refresh.
3. Save.

Open Documents sends one email per request with the file attached, and logs the recipients and time on the generation record (`Emailed_To__c`, `Emailed_At__c`). It follows Salesforce's daily limit on single emails, and tells the user in plain words if the limit or the deliverability setting stops the send.

### From address

Without a From address, an email comes from the user who sends it. For automation that is whoever started the Flow, batch or agent session, which is rarely what customers should see. To send quotes and statements from a shared address such as billing@ or sales@:

1. Setup, **Organization-Wide Addresses**. Add the address, choose which profiles may use it (or allow all profiles), and click the link in the verification email Salesforce sends to it.
2. Enter the address as the default **From address** on Home, **Settings**, **Email**, or per template in Template Studio, **Details**, **Email from**. A template's address wins over the default.
3. In Template Studio, press **Send test email**. It sends a short message to you from the address in the form, so you can check it before saving.

If the address is not an Org-Wide Email Address, is not verified yet, or the sender's profile may not use it, the email still goes out, from the sender, and the result message says why (for example `The org-wide address "billing@example.com" is not verified yet, so the email was sent from your own address.`). The email panel shows the From address before a user sends, or `From: you (...)` with the reason when the configured address can't be used.

### CC, BCC and activity history

The Generate Document and Email Generated Document actions take `emailCc` and `emailBcc` lists (at most 25 addresses each, and 100 To addresses). BCC addresses are not logged: `Emailed_To__c` and the actions' `recipients` output list only To and CC, and the message gives the number of BCC recipients.

Turn on **Log each email as an activity on the record** on Home, **Settings**, **Email** to put every document email on the record's activity timeline. Salesforce allows it for Contacts and Leads (the email is logged on the person, who is not added as a recipient) and for records of objects that have activities enabled, such as Accounts, Opportunities and Cases. Emails about Users, or objects without activities, are sent but not logged.

### Safeguards: allowed domains and email from automation

Any Open Documents user can email a generated document, and Flow, REST, batch jobs and Agentforce can email it to the addresses they are given. Two settings on Home, **Settings**, **Email** limit that:

- **Allowed recipient domains.** A comma-separated list such as `example.com, .example.org`. Every To, CC and BCC address must be in one of the domains; otherwise the email is not sent and the message names the refused addresses. `example.com` allows only that domain; a leading dot (`.example.org`) allows the domain and all its subdomains (`eu.example.org`). Matching ignores case. Leave the list blank to allow any domain.
- **Let Flow, REST, batch jobs and Agentforce email documents.** On by default. Turn it off and automation can still generate documents, but not email them: the action returns `emailed` false and says why. Users can still email from the Generate Document panel, within the allowed domains.

Both apply to every way of sending (the panel, the Flow and Agentforce actions, and batch), because all of them go through one Apex service. A refused email never fails the generation: the file is saved and the message explains what happened. If an Agentforce agent reads text that customers or other outsiders can write (emails, cases, chat), set an allowed domain list or turn off email from automation, so that instructions hidden in that text can't make the agent send record data to an outside address.

## REST API

External systems can generate documents, check on them, preview a merge, read templates and list the fields a template can use with Apex REST endpoints. They run as the calling user, with that user's sharing and field access, so the integration user needs the **Open Documents User** permission set (and **API Enabled**). Use any OAuth flow that gives you an access token for that user.

**Namespace.** The paths below are for the unlocked package, which has no namespace. Apex REST puts a managed package's namespace in front of the mapping, so in the managed `opendocs` version they become `/services/apexrest/opendocs/opendocs/v1/generate` (and the same for the others) until the mapping is changed (see the namespace checklist in `scripts/package/README.md`).

### Generate: `POST /services/apexrest/opendocs/v1/generate`

```sh
curl -X POST "$INSTANCE/services/apexrest/opendocs/v1/generate" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"templateName":"Quote","recordId":"006...","renderer":"Native","emailTo":"pat@example.com, sam@example.com","emailSubject":"Your quote"}'
```

```json
{
  "success": true,
  "status": "Succeeded",
  "warnings": [],
  "message": "Generated Acme Quote.pdf. Emailed to pat@example.com, sam@example.com.",
  "generationId": "a00...",
  "contentDocumentId": "069...",
  "contentVersionId": "068...",
  "downloadUrl": "https://<my-domain>.my.salesforce.com/sfc/servlet.shepherd/document/download/069...",
  "durationMs": 468,
  "emailed": true
}
```

| Field                          | Type            | Notes                                                                                       |
| ------------------------------ | --------------- | ------------------------------------------------------------------------------------------- |
| `templateName` or `templateId` | string          | Or put the template name at the end of the URL: `/opendocs/v1/generate/Quote`.              |
| `recordId`                     | string          | Required. A record of the template's object.                                                |
| `fileName`                     | string          | Default: the template's file name pattern.                                                  |
| `attachToRecord`               | boolean         | Default `true`. `false` saves the file only to the user's files.                            |
| `renderer`                     | string          | `Native` or `Hosted`. Default: hosted when it is set up, else native.                       |
| `emailTo`                      | array or string | Addresses to email the file to: `["a@example.com"]` or `"a@example.com; b@example.com"`.    |
| `emailSubject`, `emailBody`    | string          | Default: the template's Email Subject and Email Body, merged with the record.               |
| `locale`, `language`           | string          | See [Language and locale](user-guide.md#language-and-locale). For example `de_DE` and `de`. |

| HTTP | When                                                                                                                                                                                                                                                           |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200  | `status` `Succeeded`: the file is saved.                                                                                                                                                                                                                       |
| 202  | `status` `Queued`: the request did not fit in this transaction and will be generated in the background. Read it later with the status endpoint.                                                                                                                |
| 400  | Bad input. The message names the field, for example `"templateName" must be a string.` (`errorCode` `INVALID_REQUEST` or `INVALID_LOCALE`).                                                                                                                    |
| 404  | `errorCode` `TEMPLATE_NOT_FOUND` or `RECORD_NOT_FOUND` (missing, or the user can't see it).                                                                                                                                                                    |
| 422  | Any other failure. `errorCode` says which; `RENDER_FAILED`, `SAVE_FAILED` and `QUEUE_FAILED` are worth retrying later, and `DATA_TOO_LARGE` means one record's data is too large even for a background transaction (load fewer rows). See `docs/contracts.md`. |

### Status: `GET /services/apexrest/opendocs/v1/generations/{generationId}`

```sh
curl "$INSTANCE/services/apexrest/opendocs/v1/generations/a00..." -H "Authorization: Bearer $TOKEN"
```

```json
{
  "generationId": "a00...",
  "status": "Succeeded",
  "renderer": "Native",
  "durationMs": 468,
  "contentDocumentId": "069...",
  "contentVersionId": "068...",
  "downloadUrl": "https://<my-domain>.my.salesforce.com/sfc/servlet.shepherd/document/download/069...",
  "error": null,
  "emailedTo": "pat@example.com, sam@example.com",
  "emailedAt": "2026-12-14T11:21:47.000Z"
}
```

`status` is `Prepared`, `Queued`, `Running`, `Succeeded`, `Failed` or `Cancelled`. `Prepared` means the Generate card merged the record but **Generate** has not been pressed; it is `Running` from the press until the file is saved. The file fields are filled once it is `Succeeded`, and `error` explains a `Failed` one. A generation the user can't see (another user's, since generations are private) is a 404, the same as one that does not exist. Poll sparingly, or subscribe to the generation event below instead.

### Templates: `GET /services/apexrest/opendocs/v1/templates`

```sh
curl "$INSTANCE/services/apexrest/opendocs/v1/templates?object=Opportunity" -H "Authorization: Bearer $TOKEN"
curl "$INSTANCE/services/apexrest/opendocs/v1/templates/Quote" -H "Authorization: Bearer $TOKEN"
```

The list returns `[{ "id", "name", "object", "active", "version", "locked" }]` for the templates the user may use (`object` is optional). One template, by Id or name, returns its settings and the HTML and CSS of its draft, or of its latest version when there is no draft, with `versionId`, `versionNumber`, `status` and `stamp`. A template the user can't see, including one whose **Required Permissions** the user lacks, is a 404 `TEMPLATE_NOT_FOUND`. See `docs/contracts.md` for every field.

Users with the **Open Documents Admin** permission set can also save a template with `PUT`. A name no template has creates one (`rootObject` is required then); otherwise it saves the settings and the draft, as Template Studio does:

```sh
curl -X PUT "$INSTANCE/services/apexrest/opendocs/v1/templates/Quote" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"html":"<h1>{{Name}}</h1>","settings":{"pageSize":"Letter"},"expectedStamp":"2026-12-15T10:21:47.000Z"}'
```

It returns `{ "templateId", "versionId", "stamp", "lint" }`, with the template's errors and warnings in `lint`. Send the `stamp` from the last read or save as `expectedStamp`: when someone changed the draft since, nothing is saved and the response is a 409 `DRAFT_CONFLICT`. Locked templates need the **Manage Locked Templates** permission (403 `TEMPLATE_LOCKED`).

Admins can then publish the draft, with the same checks as Template Studio's **Publish**:

```sh
curl -X POST "$INSTANCE/services/apexrest/opendocs/v1/templates/Quote/publish" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"expectedStamp":"2026-12-15T10:22:03.000Z"}'
```

It returns `{ "versionId", "version", "w" }`, with warnings about fields in `w`. A template with errors is not published: the response is a 422 `TEMPLATE_ERRORS` that lists them in `e`. A 422 `NO_DRAFT` means there is no draft to publish, and a 409 `DRAFT_CONFLICT` that the draft changed since the `stamp` you sent.

### Export and import: `POST /services/apexrest/opendocs/v1/transfer/…`

```sh
curl -X POST "$INSTANCE/services/apexrest/opendocs/v1/transfer/export" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"templates":["Opportunity Quote","Standard Terms"]}' > templates.json
curl -X POST "$TARGET/services/apexrest/opendocs/v1/transfer/import" -H "Authorization: Bearer $TARGET_TOKEN" \
  -H "Content-Type: application/json" --data-binary @templates.json
```

Export takes template names or Ids and returns the template file. A template the user can't see is a 404 `TEMPLATE_NOT_FOUND`, and a Word template, or more than 50, is a 400 `INVALID_REQUEST`. Import returns `{ "created": [{ "name", "originalName", "templateId", "versionId", "warnings" }], "skipped": [{ "name", "reasons" }] }`. A file that isn't a template file, or was made by a newer version of Open Documents, is a 400 `INVALID_FILE`. Import without the **Open Documents Admin** permission set is a 403 `NO_ACCESS`. See [Moving templates between orgs](#moving-templates-between-orgs).

### Describe: `GET /services/apexrest/opendocs/v1/describe/{path}`

The fields a template can use, in a compact form for scripts and AI agents that write templates. `path` is an object (`Opportunity`) or an object followed by relationships (`Opportunity.Account`, `Opportunity.OpportunityLineItems`).

```sh
curl "$INSTANCE/services/apexrest/opendocs/v1/describe/Opportunity?q=amount" -H "Authorization: Bearer $TOKEN"
```

```json
{
  "o": "Opportunity",
  "f": ["Amount:currency"],
  "r": { "LastAmountChangedHistory": "OpportunityHistory" },
  "c": {}
}
```

`f` lists the fields as `name:type`, `r` the lookups (relationship name to object, so `{{Account.Name}}`), and `c` the child relationships a template can loop over (`{{#each OpportunityLineItems}}`). Fields and objects the user can't read are left out. Add `q` to filter by name, `children=false` to leave out child relationships, and `labels=true` to add labels. An unknown object or relationship is a 404 with `errorCode` `OBJECT_NOT_FOUND`.

### Preview: `POST /services/apexrest/opendocs/v1/preview`

A dry run: merges a template with a record and returns the result as text (or HTML) without saving a file or a generation. Useful for checking a template, for example from a script or an AI agent.

```sh
curl -X POST "$INSTANCE/services/apexrest/opendocs/v1/preview" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"templateId":"a01...","recordId":"006..."}'
```

```json
{
  "out": "Quote\nAcme renewal\nDate\t14 December 2026\n...",
  "w": [],
  "queryMs": 12,
  "mergeMs": 9
}
```

| Field                       | Type   | Notes                                                                                                |
| --------------------------- | ------ | ---------------------------------------------------------------------------------------------------- |
| `templateId`                | string | Merges the template's published version. Or send `html` instead.                                     |
| `html`, `css`, `rootObject` | string | An unsaved template. `rootObject` defaults to the record's object.                                   |
| `recordId`                  | string | Required.                                                                                            |
| `as`                        | string | `text` (default: no markup, table rows as tab-separated cells) or `html` (the full merged document). |
| `maxChars`                  | number | Cuts `out`, with a warning in `w`. Text defaults to 4,000 characters.                                |

`w` lists warnings, such as a field the user can't read (it merges blank), or that only the first 100,000 characters of a very long document were converted to text. Errors are `{ "errorCode", "message" }`: 400 bad input, 404 `TEMPLATE_NOT_FOUND` or `RECORD_NOT_FOUND`, 422 for the rest (for example `TEMPLATE_INACTIVE`, or `MERGE_FAILED` when the template has errors).

## Generation events

Open Documents publishes a **Document Generation Event** (`Document_Generation_Event__e`) after each generation succeeds or fails, from every path: the Generate button, Flow and Agentforce actions, REST, batch runs, and the background job that finishes queued generations. Use it to react when a document is ready instead of polling, for example to send it for e-signature or to tell the record owner.

| Field                    | Value                                |
| ------------------------ | ------------------------------------ |
| `Generation_Id__c`       | The Document Generation record       |
| `Record_Id__c`           | The record the document is for       |
| `Template_Id__c`         | The template                         |
| `Status__c`              | `Succeeded` or `Failed`              |
| `Content_Document_Id__c` | The file, when it succeeded          |
| `Renderer__c`            | `Native`, `Hosted` or `In_Browser`   |
| `Error__c`               | Why it failed (first 255 characters) |

The event is published after the generation is committed. Queued generations publish when the background job finishes them; cancelled ones publish nothing.

**Example: tell the owner when a queued quote is ready.**

1. Setup, **Flows**, **New Flow**, **Platform Event—Triggered Flow**. Choose **Document Generation Event**.
2. Add a **Decision**: `{!$Record.Status__c}` equals `Succeeded`.
3. On that path, **Get Records** for Document Generation where Id equals `{!$Record.Generation_Id__c}`, and check its Status is still `Succeeded`. (Users who can generate documents can also publish this event, so treat it as a signal and read the record before acting on it.)
4. Add the action you need: **Send Email**, **Post to Chatter** on `{!$Record.Record_Id__c}`, or a DocuSign or Adobe Sign action with `{!$Record.Content_Document_Id__c}`.
5. Save and activate.

Platform-event-triggered flows run as the Automated Process user. To stop publishing (for example to save platform event allocations), clear **Publish an event when a document finishes** on Home, **Settings**, **Rendering**, or `Publish_Events__c` on the Default Document Settings record.

## Limits

| Limit                   | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rows per child list     | 5,000 by default (`Max_Child_Rows__c`). Extra rows are cut off and the user gets a warning. Raise or lower it in Document Settings.                                                                                                                                                                                                                                                                                                                                                                                             |
| Loop depth              | Ten levels: loops inside loops. Two levels cost about one query; queries don't grow with the number of records.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Lookups in a path       | 50 (`{{Account.Parent.Owner.Name}}` is three). Every five lookups after the first five cost one more query, never more with the number of records.                                                                                                                                                                                                                                                                                                                                                                              |
| In-browser page sizes   | A4, Letter, Legal. A3 falls back to A4 with a warning.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| File size, in-browser   | Up to about 3 MB goes straight to Apex. Larger PDFs go through the upload bridge (a Visualforce page), which supports files up to Salesforce's file limit.                                                                                                                                                                                                                                                                                                                                                                      |
| Images, native renderer | PNG, JPEG, GIF, BMP from Salesforce Files the user can read. Inline `data:` images are not drawn. External URLs need a Remote Site Setting.                                                                                                                                                                                                                                                                                                                                                                                     |
| Images, in-browser      | Salesforce Files, static resources or data URIs. External URLs are not loaded.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Images, hosted renderer | Salesforce Files are inlined in Apex before the callout: PNG, JPEG, GIF, BMP, up to 20 images, within the request size below and the Apex callout limit (6 MB synchronous, 12 MB in the background). Each image left out adds a warning.                                                                                                                                                                                                                                                                                        |
| Fonts                   | Bundled: Outfit, Liberation Serif and Mono, DejaVu Sans (accents, Greek, Cyrillic, Arabic and more), and Noto Sans CJK and KR for Chinese, Japanese and Korean. The in-browser and hosted renderers print CJK text with the Noto fonts. The native renderer has **no CJK glyphs**, so it drops those characters from the finished PDF.                                                                                                                                                                                          |
| Bulk generation         | Server-side generation renders while Apex CPU is under 70% and heap under 60% of the limit. The rest are saved as **Queued** generations and finished by a background job, which marks them **Failed** if the job dies. Hosted requests after a record change, or while the service is busy, are Queued too.                                                                                                                                                                                                                    |
| Data in one document    | About 7,500 rows of six fields with the Generate card, about 15,000 in the background. Record data that doesn't fit a transaction is never a limit error: a bulk run merges fewer records at a time, a record too large for a click is generated in the background (the Generate card offers **Generate in background**), and one too large even there fails with `DATA_TOO_LARGE`. Bulk runs with no scope pick it from the template's data, at most 10.                                                                       |
| Bulk parallel jobs      | 10 by default (`Bulk_Parallel_Jobs__c`, 1 to 40). The most background jobs one bulk run may use at once. They share the org's asynchronous Apex capacity and daily asynchronous Apex allowance with everything else in the org, so lower it in a busy org; 1 runs one batch job. Set it by hand in Document Settings. A run of more than 200 records for each job (2,000 at 10), or one that makes a zip or a combined PDF, uses one batch job. After an upgrade, check the value: whether an upgrade changes it is not tested. |
| Native renderer cost    | The first native render in a transaction costs about 500 ms of CPU. After that about 10 ms for a one-page document.                                                                                                                                                                                                                                                                                                                                                                                                             |
| Word template file      | Up to 3 MB. The file is also refused when it has more than 2,000 parts, a text part (body, header or footer) over 4 MB, or more than 20 MB unpacked, and when it contains macros.                                                                                                                                                                                                                                                                                                                                               |
| Word output             | The Word file is filled in Apex memory: the heap limit is 6 MB in a request and 12 MB in the background, and the template, the data and the filled file all count. Pictures filled from Files count in full. Bulk runs fill Word files while heap stays under 60% and CPU under 70%, and save the rest as **Queued**, as for PDFs.                                                                                                                                                                                              |
| Hosted request size     | 10 MiB of JSON by default (`OD_MAX_BODY_BYTES`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

## Shield Platform Encryption

Open Documents works with fields encrypted by Shield Platform Encryption. Salesforce decrypts them for users who can read the field, so merge, generate and email see the same values as the record page.

Encrypted fields can't be used in SOQL `LIKE` filters or sorted in a query, so the two record searches change method when the name field is encrypted:

- **Find Records by Name** (Flow and Agentforce) and the **Template Studio preview record picker** search encrypted name fields (and Case Subject) with SOSL, then sort in Apex. SOSL matches whole words and the beginning of words: "Harb" finds "Shieldcheck Harbour Ltd", but "bour" does not. Search texts of one character find nothing. New and changed records reach the search index after a short delay.
- Unencrypted name fields keep the usual search, which matches text anywhere in the name.
- A transaction can run 20 SOSL searches. One Find Records by Name call (for example a Flow on a data load) shares them between the encrypted objects it searches, putting many search texts in each. If none are left for an object, its requests return a "Too many searches" message.

What to avoid:

- Template helpers that filter or sort child lists (`where`, `sortBy`, `groupBy`) work on encrypted fields, because they run in Apex after the query. Your own Flows, reports and list views that filter or sort on encrypted fields have Salesforce's usual restrictions.
- In the org we checked, encrypting Account Name also encrypted the Contact name fields, so Contact searches changed method too.
- Deterministic encryption allows exact-match filters, but still not `LIKE` or sorting, so the searches above use SOSL for it as well.

Checked on 14 December 2026 in a scratch org with probabilistic encryption on Account Name (and so Contact names), Contact Email, Opportunity Description and Case Subject: Find Records by Name on Account, Contact and Case; the Studio record picker on Account and Contact; and a full generation with the Generate card's prepare step, server-side generation with the native renderer, and generate-and-email, on a template that merges all four fields. All Apex tests pass in that org. The scripts are in `scripts/shield/`. The in-browser and hosted renderers were not checked separately: they receive the same merged HTML. Classic Encryption (encrypted text fields) was not checked.

## Troubleshooting

### "The document engine could not load"

On the Home page, the header of the **Set up Open Documents** card shows how long the render engine took to load. If it fails to load, the card adds a required **Render engine** step that shows the error with the reason. Users with only Open Documents User, who see no setup steps, see the error in the card too.

- **Hard refresh** the page. A half-loaded static resource can be cached.
- Check that **Lightning Web Security** is on (Setup, Session Settings).
- A browser extension or a corporate proxy that blocks WebAssembly or rewrites responses can break it. Try a private window with extensions off.
- Check that the `odDocify` and `odDocifyFonts` static resources exist and that the user can read them. Static resources are visible to all users in the org by default. If you restricted them, allow them.
- A Content Security Policy that forbids WebAssembly compilation would also block it. Open Documents does not need any CSP Trusted Site, and Salesforce's own policy allows it. If you added a stricter policy yourself, remove or relax it.
- Documents can still be generated server-side. Set the template's **Preferred renderer** to Native until the browser issue is fixed.

### Files over 3 MB fail, or "Upload timed out" / "Upload failed"

Large PDFs are uploaded by the `ODUploadBridge` Visualforce page, which the generate component loads in a hidden frame. Check:

- The user can open the page: give them access in a profile or permission set (Setup, Visualforce Pages, **Security**). Both Open Documents permission sets grant it, so a user with either one already has it.
- **Clickjack and framing settings.** The bridge is framed by your Lightning page. If your org sets **Clickjack protection** (Setup, Session Settings) so that Visualforce pages cannot be framed by other domains, the browser blocks the frame and the upload times out. Add your Lightning domain (`<mydomain>.lightning.force.com`) to **Trusted Domains for Inline Frames** in Session Settings, and make sure **CSP Trusted Sites** does not block frames from your Visualforce domain (`<mydomain>--c.vf.force.com`). This fix has not been tested in an org with strict framing rules, so confirm the setting names in your release and keep any change as narrow as you can.
- The user has the **API Enabled** permission and can create Files. The bridge uses the REST API with the user's own session.
- Documents under 3 MB do not use the bridge. A quick test is to generate a small document: if that works and a big one fails, the bridge is the issue.

### Native fallback warnings

Yellow warnings above the preview, or in the generation record, tell you the output may differ:

- **"…rendered with the native renderer"**: the hosted renderer is off, or not reachable, or the template asked for Native. Check **Preferred renderer** and the hosted settings.
- **"CSS the engine did not understand"** (in-browser) or an unsupported-CSS note (native): the template uses a CSS feature that renderer cannot draw. Edit the template, or use a renderer that can.
- **"QR codes and barcodes are not drawn by the native renderer"**: use the in-browser or hosted renderer for templates with `{{qr}}` or `{{barcode}}`.
- **"A Word (DOCX) request fell back to PDF"**: only the in-browser and hosted renderers make Word files.
- **"You don't have access to <Object>.<Field>, so it was left blank"**: the user lacks field-level security. Either give access or remove the field from the template.
- Turn the native fallback warning off with `Warn_On_Native_Fallback__c` in Document Settings if you generate server-side on purpose.

### Generation stays Queued, or shows Failed

Queued rows are finished by the `ODGenerationJob` background job. Check Setup, **Apex Jobs**. If a job failed, the rows are marked Failed with the error on the **Document Generation** record (`Error__c`), and a Failed generation event is published. Flow, REST and Agentforce callers get `status` `Queued` for these; read the outcome later from the record, the status endpoint or the event.

**Retry.** Open the Document Generation record and press **Retry** (Open Documents Admin only). It runs the stored request again: same template, record, file name, renderer, pack, locale and email recipients. A Failed generation is a finished record and stays as it was; the retry is logged on a new Document Generation record, and the Failed one can't be retried a second time. A stuck Queued generation is finished on the same record. In Flow, use the **Retry Document Generation** action with the generation's Id. Retry works for:

- Failed generations whose renderer failed, whose file could not be saved, or whose background job could not start or stopped;
- Queued generations that no background job is running for any more (for example after someone aborted the job in Apex Jobs).

Other failures can't be retried, because the same request would fail again: the template is missing, inactive, unpublished or restricted, the record is wrong or not visible, or a merge tag is broken. Fix the cause, then generate the document again. A retry runs with **your** access, not the access of the user who started the generation, so the document can include fields that user could not see. Retry only generations you are happy to produce yourself.

**Restart stuck Queued rows automatically.** Schedule the sweeper, which requeues Queued generations that have waited more than 10 minutes with no background job, up to **Abandoned after (minutes)** after they started. Run this once in the Developer Console (**Debug**, **Open Execute Anonymous Window**) as an Open Documents admin; it schedules four runs an hour:

```apex
for (Integer m = 0; m < 60; m += 15) {
  System.schedule(
    'Open Documents sweeper :' + String.valueOf(m).leftPad(2, '0'),
    '0 ' + m + ' * * * ?',
    new ODGenerationSweeper()
  );
}
```

Use `new ODGenerationSweeper(30)` to wait 30 minutes instead of 10. To stop it, delete the jobs in Setup, **Scheduled Jobs**. The sweeper runs as you, so it only restarts generations you can see. Generations that still have not finished after **Abandoned after (minutes)** are marked Failed by the maintenance job, and can then be retried by hand.

With the hosted renderer on, a generation is also Queued, not Failed, when:

- **The same transaction changed a record first.** Salesforce doesn't allow callouts after uncommitted changes, which is always the case in an after-save record-triggered Flow, an Apex trigger, or a screen Flow that ran Create Records before Generate Document. The result says "Queued: the hosted renderer can't be called after a record change in the same transaction". The background job renders it straight away. The native renderer has no such limit.
- **The transaction has used most of its callout time.** Salesforce allows 120 seconds of callouts per transaction, and may wait out a busy answer itself. After 60 seconds of hosted callouts, the rest are rendered by the background job. If a single render uses all 120 seconds, it counts as a busy answer ("busy (timed out)") below.
- **The hosted renderer is busy.** It answered `429` (over `OD_RATE_PER_MINUTE`), `503` (queue full) or `504` (render timeout). The background job tries again after the service's `Retry-After` (rounded up to whole minutes, at most 10). **Attempts** on the generation counts the busy answers; after 5 the generation is marked Failed. Raise `OD_RATE_PER_MINUTE` or `OD_MAX_QUEUE`, or add workers, if this happens often.

Other errors from the hosted renderer (for example `400` or `500`, or the service can't be reached) fail at once.

### A template does not appear in the picker

The template must be **Active**, have a published version, and its **Root Object** must match the record's object. If it has a **Required permission**, the user needs one of the custom permissions it names. Open it in Template Studio and check.

## Data retention and privacy

What Open Documents stores:

| Object                                                      | What it holds                                                                                                                                                                                                                                                                                                      | Removed by                                     |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| Document Template, Template Version, Document Pack and item | Template designs: HTML, CSS, query tree, file name pattern, email subject and body, and the original Word file's Id for imported templates.                                                                                                                                                                        | You                                            |
| Document Generation                                         | One record per document: template version, record Id, renderer, status, timings, page count, error, output File Id, a content hash, the addresses it was emailed to and when. Queued and retryable Failed records also keep the request (`Request_Json__c`), which can include email recipients, subject and body. | The maintenance job (retention period), or you |
| Files (`ContentVersion`)                                    | The generated PDFs and Word files, linked to the record unless a flow turned that off.                                                                                                                                                                                                                             | You                                            |
| Document Settings (custom metadata)                         | Org-wide settings. No personal data.                                                                                                                                                                                                                                                                               | You                                            |

Document Generation records are private: users see their own, and Open Documents Admin sees all of them. The stored request is cleared as soon as a generation succeeds.

**Retention.** Set **Keep generations for (days)** on Home, **Settings**, **Generation log** (`Generation_Retention_Days__c` in Document Settings), then press **Schedule daily**. The maintenance job (`ODMaintenanceJob`) then runs every day at 02:00 as you, and:

- deletes Document Generation records created more than that many days ago, whatever their status. They go to the Recycle Bin, which Salesforce empties after 15 days;
- marks generations still **Running** after **Abandoned after (minutes)** (default 60) as Failed, with an error that starts `Abandoned:`. These are in-browser generations whose tab was closed or lost its connection after **Generate** was pressed. Queued generations with no background job are marked the same way, and keep their request so you can still retry them. Generations still **Prepared** that long (the Generate card opened, but the page closed before a file was saved) are marked Cancelled; they never count in the Home usage figures or Generation History.

Leave the retention blank to keep every record; the job then only marks abandoned generations. It runs in user mode, so it can only change and delete records you can, and it needs Open Documents Admin. To stop it, delete **Open Documents log maintenance** in Setup, **Scheduled Jobs**.

**Purge now.** To apply the retention period straight away, run this in the Developer Console's Execute Anonymous window as an Open Documents admin:

```apex
Database.executeBatch(new ODMaintenanceJob());
```

The **Document Generations** tab ships with the list views **All**, **Failed**, **Running or queued** and **Created today**, showing status, template version, record Id, format, renderer, duration and who created each one. **Document Templates** has **All** and **Active**, and **Document Packs** has **All**.

To delete a specific person's data, find their generations with a report or list view on Document Generation (filter on **Emailed To** or **Record Id**), and delete them.

**Files are never deleted** by Open Documents, by the maintenance job or when you delete a Document Generation record. Generated Files follow the sharing of the record they are linked to, like any other File. Remove them with your usual file retention process, for example a report on Files or a flow on `ContentDocument`.

## Uninstall

1. Remove the **Generate Document** quick action and the Open Documents components from any layouts and Lightning record pages you edited. Salesforce will not let you uninstall while something uses them.
2. Unassign the permission sets (Setup, Permission Sets).
3. Setup, **Installed Packages**, **Uninstall** next to Open Documents.
4. Choose whether to **save a copy of the data**. Template and generation records are deleted with the package objects. Files that were generated are ordinary Salesforce Files: they stay on the records.

Uninstalling an unlocked package removes its components and its custom objects (they go to the recycle bin for 15 days). It does not touch your Named Credential or External Credential: delete those yourself if you created them for the hosted renderer.
