# Open Documents with Agentforce

Open Documents ships five invocable Apex actions that an Agentforce agent (or a Flow) can call, and an optional agent, **Document Assistant**, that uses all five. The first three find records and templates and generate; the other two, **Describe Fields for Template** and **Validate Document Template**, help an agent draft or fix a template. The kit is in [`agentforce/`](../agentforce/). It is separate from the main package: you deploy it only if you want the ready-made agent.

## What the actions do

| Action (label)                   | Apex class                 | What it does                                                                                                                                                                                                                                                         |
| -------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Find Records by Name**         | `ODFindRecordsAction`      | Finds records of an object whose name contains some text, and returns their Ids and names. The agent uses it when the user names a record ("the Acme opportunity") but gives no Id.                                                                                  |
| **Find Document Templates**      | `ODFindTemplatesAction`    | Lists the active templates (with a published version) for a record's object, with names, Ids, types (HTML or Word), default formats and descriptions. The agent uses it to pick a template or to answer "which templates can I use".                                 |
| **Generate Document**            | `ODGenerateDocumentAction` | Generates a document (PDF or Word; a Word template always gives a Word file) for a record from a template, saves it to the record's Files, logs a `Document_Generation__c` row, and returns the file Id and a download link. It can also email the file (see below). |
| **Describe Fields for Template** | `ODDescribeFieldsAction`   | Lists the fields, lookups and child relationships of an object or relationship path in a compact text form, so an agent can write merge tags with the right API names.                                                                                               |
| **Validate Document Template**   | `ODValidateTemplateAction` | Checks a template body without saving it: tag errors, misspelt fields and styles the native renderer cannot draw, each with line and column.                                                                                                                         |

All five run as the user the agent acts for, with CRUD and field-level security enforced (user mode). The user needs the `Open_Documents_User` permission set (or `Open_Documents_Admin`), which grants access to all five classes.

### Find Records by Name

| Input (API name) | Type    | Required | Notes                                                                                                                 |
| ---------------- | ------- | -------- | --------------------------------------------------------------------------------------------------------------------- |
| `objectApiName`  | String  | Yes      | Object to search, for example `Opportunity`, `Account`, `Contact` or `Case`.                                          |
| `searchText`     | String  | Yes      | Text to find in the record name. Case-insensitive, matches anywhere in the name. On Case it also matches the subject. |
| `limitSize`      | Integer | No       | 1 to 20. Default 5.                                                                                                   |

| Output (API name) | Type        | Notes                                                                                                     |
| ----------------- | ----------- | --------------------------------------------------------------------------------------------------------- |
| `matches`         | List<Match> | Sorted by name. Each match has `recordId`, `name` and `objectApiName`. Empty when nothing matches.        |
| `recordIds`       | List<Id>    | The same Ids, in the same order, for Flow.                                                                |
| `message`         | String      | How many records matched, or why the search could not run (unknown object, no access, blank search text). |

The search uses SOQL in user mode: the user only finds records they can see. It is bulk-safe, so a Flow that calls it for many records shares queries.

### Find Document Templates

| Input (API name) | Type   | Required                    | Notes                                                         |
| ---------------- | ------ | --------------------------- | ------------------------------------------------------------- |
| `recordId`       | Id     | Use this or `objectApiName` | A record Id. Templates for that record's object are returned. |
| `objectApiName`  | String | Use this or `recordId`      | For example `Opportunity`.                                    |
| `searchText`     | String | No                          | Matches the template name or description.                     |

| Output (API name) | Type         | Notes                                                      |
| ----------------- | ------------ | ---------------------------------------------------------- |
| `templateNames`   | List<String> | Alphabetical.                                              |
| `templateIds`     | List<Id>     | Same order as `templateNames`.                             |
| `templateTypes`   | List<String> | `HTML` or `Word`, same order.                              |
| `outputFormats`   | List<String> | `PDF` or `DOCX` (default format), same order.              |
| `count`           | Integer      | Number of matches.                                         |
| `summary`         | String       | One line per template: `name [type, format]: description`. |

### Generate Document

| Input (API name) | Type         | Required                          | Notes                                                                                                 |
| ---------------- | ------------ | --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `recordId`       | Id           | Yes                               | Must be a record of the template's object.                                                            |
| `templateName`   | String       | Use this or `templateId`          | Exact template name, for example `Opportunity Quote`.                                                 |
| `templateId`     | Id           | Use this or `templateName`        | `Document_Template__c` Id.                                                                            |
| `packName`       | String       | For a pack, instead of a template | A document pack's name. Each of its templates is generated as its own file. See Document packs below. |
| `packId`         | Id           | For a pack, instead of a template | `Document_Pack__c` Id.                                                                                |
| `fileName`       | String       | No                                | Defaults to the template's file name pattern. `.pdf` or `.docx` is added to match.                    |
| `format`         | String       | No                                | `PDF` or `DOCX`. Default: the template's format. See Word templates below.                            |
| `attachToRecord` | Boolean      | No                                | Default true: save to the record's Files.                                                             |
| `emailTo`        | List<String> | No                                | Email the file as an attachment to these addresses.                                                   |
| `emailCc`        | List<String> | No                                | CC addresses, at most 25. Used only with `emailTo`.                                                   |
| `emailBcc`       | List<String> | No                                | BCC addresses, at most 25. Used only with `emailTo`.                                                  |
| `emailSubject`   | String       | No                                | Defaults to the template's Email Subject, then the file name. Used only with `emailTo`.               |
| `emailBody`      | String       | No                                | Defaults to the template's Email Body. Used only with `emailTo`.                                      |
| `locale`         | String       | No                                | Formats dates, numbers and currency, for example `de_DE`. Default: the user's locale.                 |
| `language`       | String       | No                                | Sets `{{$Language}}`, for example `de`. Default: the locale's language.                               |

| Output (API name)    | Type         | Notes                                                                                                                                                                                                                                                 |
| -------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `success`            | Boolean      | True when the document was generated or queued.                                                                                                                                                                                                       |
| `status`             | String       | `Succeeded`, `Queued` (generated in the background; no file yet) or `Failed`.                                                                                                                                                                         |
| `errorCode`          | String       | Blank unless `Failed`. A fixed code the planner can branch on, for example `TEMPLATE_NOT_FOUND`, `RECORD_NOT_FOUND`, `WRONG_OBJECT`, `TEMPLATE_NO_ACCESS`, `PDF_NEEDS_RENDERER` or `RENDER_FAILED`. The full list is in [contracts.md](contracts.md). |
| `warnings`           | List<String> | Problems that did not stop the document: a child list cut off, a field the user can't read, a Word request that produced a PDF, an email that failed.                                                                                                 |
| `contentDocumentIds` | List<Id>     | For a pack: every part's file, in order. For a template: its one file.                                                                                                                                                                                |
| `contentDocumentId`  | Id           | The generated file (a pack's first part). Blank if generation failed or was queued.                                                                                                                                                                   |
| `contentVersionId`   | Id           | The file version.                                                                                                                                                                                                                                     |
| `downloadUrl`        | String       | Download link for a signed-in user.                                                                                                                                                                                                                   |
| `generationId`       | Id           | The `Document_Generation__c` log row (status, timings).                                                                                                                                                                                               |
| `message`            | String       | The file name, warnings, email result, or why it failed.                                                                                                                                                                                              |
| `emailed`            | Boolean      | True when the file was also emailed.                                                                                                                                                                                                                  |

#### Word templates

A Word template (`templateTypes` says `Word`) is filled in Apex and makes a Word file (`DOCX`) in every context, with no renderer. A PDF from a Word template needs the hosted renderer, which converts the filled Word file; without it Generate Document fails with `errorCode` `PDF_NEEDS_RENDERER`, and never returns a Word file in its place. When a user asks for a document from a Word template, pass `format` `DOCX`, or leave it blank when the template's default format is `DOCX`.

#### Document packs

A pack is several templates generated together for one record, for example a cover letter, a quote and the terms. Pass `packName` (or `packId`) instead of `templateName` and `templateId`: every template of the pack is generated as its own file and saved to the record, in the pack's order. `contentDocumentIds` lists the files, and `contentDocumentId` is the first one. If any part fails, `status` is `Failed` with that part's `errorCode`, and the files already saved stay. A pack can't be emailed in the same step, and `fileName` is not used (each part uses its template's file name pattern). Both a pack and a template is `INVALID_REQUEST`.

To let the agent generate packs, add a second action that targets the same Apex class, for example:

```agentscript
generate_pack:
    description: "Generates every document of an Open Documents pack for a record, one file per part, and saves them to the record's Files."
    inputs:
        recordId: string
            description: "The 15 or 18 character Salesforce Id of the record."
            is_required: True
        packName: string
            description: "Exact name of the document pack, for example Proposal pack."
            is_required: True
    outputs:
        success: boolean
        status: string
        errorCode: string
        message: string
        contentDocumentIds: list[string]
    target: "apex://ODGenerateDocumentAction"
```

Utterance: "Generate the Proposal pack for this opportunity."

From Flow, use the same **Generate Document** action with **Pack Name** set; loop over **Content Document Ids** to work with each file. From REST: `POST /services/apexrest/opendocs/v1/generate` with `{"packName": "Proposal pack", "recordId": "006…"}`.

### Describe Fields for Template

| Input (API name) | Type   | Required | Notes                                                                                                                    |
| ---------------- | ------ | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `objectPath`     | String | Yes      | An object, for example `Opportunity`, or a relationship path: `Opportunity.Account`, `Opportunity.OpportunityLineItems`. |
| `searchText`     | String | No       | Keeps field and relationship names that contain the text (case-insensitive).                                             |

| Output (API name) | Type    | Notes                                                                                                                                                                                                                                  |
| ----------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `success`         | Boolean | False when the object does not exist, the user can't read it, or a path segment is not a relationship.                                                                                                                                 |
| `fieldList`       | String  | `Object: …`, `Merge prefix: …` (for a path through lookups), then a `Fields:` line (`Amount:currency, …`), a `Lookups:` line (`Account -> Account`) and a `Child relationships:` line (`OpportunityLineItems -> OpportunityLineItem`). |
| `message`         | String  | How many fields, lookups and child relationships were found, or why the path could not be described.                                                                                                                                   |

Only fields and child objects the user can read are listed. A lookup appears once, by relationship name (`Account`, merged as `{{Account.Name}}`), not also as its Id field.

### Validate Document Template

| Input (API name) | Type   | Required | Notes                                                                                                               |
| ---------------- | ------ | -------- | ------------------------------------------------------------------------------------------------------------------- |
| `html`           | String | Yes      | The template body.                                                                                                  |
| `css`            | String | No       | The template CSS, checked for styles the native renderer cannot draw.                                               |
| `rootObject`     | String | No       | For example `Opportunity`. Enables warnings for misspelt fields and relationships.                                  |
| `templateId`     | Id     | No       | Its root object is used when `rootObject` is blank; its preferred renderer sets how renderer warnings are reported. |

| Output (API name) | Type         | Notes                                                                                              |
| ----------------- | ------------ | -------------------------------------------------------------------------------------------------- |
| `valid`           | Boolean      | True when there are no errors. Warnings do not make a template invalid.                            |
| `errors`          | List<String> | One per error: `line 2, column 1: …`.                                                              |
| `warnings`        | List<String> | One per warning: `line 1, column 6 [field]: …`; no position for warnings about the whole template. |
| `message`         | String       | `Error: …` lines, then `Warning: …` lines, or `No errors or warnings.`                             |

Both actions are bulk-safe: Validate Document Template reads every requested template in one query, and Describe Fields for Template runs no queries.

Every input and output carries an Agentforce-ready description, so the planner can fill them without extra prompting.

An agent that reads text written by outsiders could be talked into emailing a document to the wrong address. Limit recipients to your own domains, or turn off email from automation, on Home, **Settings**, **Email** (see [Safeguards](admin-guide.md#safeguards-allowed-domains-and-email-from-automation)).

## Deploy the Document Assistant agent

Prerequisites: Open Documents installed, an org with Agentforce enabled, and the Salesforce CLI. The kit is Agent Script source. Deploying it stores the bundle in the org; publishing it creates the agent. `agentforce/` is its own small Salesforce DX project, so run the `sf agent` commands from inside it.

```sh
sf project deploy start --source-dir agentforce --target-org <org>
cd agentforce
sf agent validate authoring-bundle --api-name Document_Assistant --target-org <org>
sf agent publish authoring-bundle --api-name Document_Assistant --target-org <org> --skip-retrieve
sf agent activate --api-name Document_Assistant --target-org <org>
```

`--skip-retrieve` keeps the published agent's generated metadata (which carries org-specific suffixes) out of your checkout. Without it the CLI retrieves that metadata into `agentforce/force-app/main/default/`; the folder's `.gitignore` excludes it.

Then assign `Open_Documents_User` to everyone who will use the agent. Agentforce employee agents may need further access in your org (see Salesforce's setup steps for employee agents); that is not specific to Open Documents.

The kit holds no org Ids, usernames or org names. The agent is an employee agent: it acts as the signed-in user, so it can only generate documents for records that user can read.

## Add the actions to an existing agent

You do not need the kit. In **Agentforce Studio / Agent Builder**:

1. Open your agent and choose the topic that should generate documents (or add a new topic, for example "Documents").
2. Add an action. Under **Apex**, search for `Find Document Templates` and add it. Repeat for `Generate Document` and `Find Records by Name`.
3. Add topic instructions along these lines: _Use the record Id of the record the user is viewing, or an Id the user gives you. If the user names a record instead, call Find Records by Name; if several records match, ask which one they mean. To list templates call Find Document Templates. To generate a document call Generate Document with the template name and the record Id. Report the file name and download link from the action result._
4. Preview with an utterance below, then activate the new version.

In Agent Script, the same actions are declared like this:

```agentscript
generate_document:
    description: "Generates a PDF from an Open Documents template for a record and saves it to the record's Files."
    inputs:
        recordId: string
            description: "The 15 or 18 character Salesforce Id of the record to generate the document for."
            is_required: True
        templateName: string
            description: "Exact name of the template to use."
            is_required: True
    outputs:
        success: boolean
        status: string
        errorCode: string
        message: string
        downloadUrl: string
    target: "apex://ODGenerateDocumentAction"
```

The full agent is in [`agentforce/force-app/main/default/aiAuthoringBundles/Document_Assistant/Document_Assistant.agent`](../agentforce/force-app/main/default/aiAuthoringBundles/Document_Assistant/Document_Assistant.agent).

## Template help

The kit's **Template Help** topic (`template_help`) answers template authoring questions with **Describe Fields for Template** and **Validate Document Template**. It finds the field, lookup or child relationship that holds a value and gives its merge tag, and it checks template HTML that an admin pastes, reporting each error and warning with its line and column. It has no action that saves, publishes or generates: asked to save, it points to Template Studio.

- "Which field on an Opportunity holds the close date, and what merge tag do I use?"
- "What is the merge tag for the account name on an opportunity template?"
- "Check this template for Opportunity: `<p>{{Nmae}}</p>`"

Note for Agent Script authors: avoid `->` inside description and instruction strings. With `Relationship -> Object` in an output description the bundle validated and published, but every turn in that topic ended with "I encountered an unexpected error" before any action ran.

## Example utterances

- "Which document templates can I use for this opportunity?"
- "Which templates are there for the opportunity with Id 006…?"
- "Generate an Opportunity Quote for this opportunity."
- "Generate an Opportunity Quote for [OD Demo] Quote 25 lines." (a name, no Id)
- "Create a proposal PDF for this opportunity and save it to the record."
- "Is there a template for a contact letter?"
- "Make an account statement for this account."

Records: the agent works from a record Id. In a Lightning page with a record open, the record the user is viewing is the context. If the user gives a name instead of an Id, the agent calls **Find Records by Name**. One match: it carries on with that record. Several matches: it lists them and asks which one. No match: it says so and asks for another name or the Id. It never guesses an Id.

## Proven test run

Run on a scratch org (Developer edition with `Einstein1AIPlatform`, [`config/agentforce-scratch-def.json`](../config/agentforce-scratch-def.json)) with Open Documents deployed from the committed source, the demo data from `scripts/seed/seed-demo-data.apex`, and the sample templates installed. The agent was published and activated with the commands above, then tested with the CLI (the spec is `agentforce/specs/Document_Assistant-testSpec.yaml` with `OPPORTUNITY_ID` replaced):

```sh
sf agent test create --spec <spec>.yaml --api-name Document_Assistant_Test --target-org <org>
sf agent test run --api-name Document_Assistant_Test --wait 10 --result-format json --verbose --target-org <org>
```

Both test cases passed all assertions (topic, action sequence, response rating, completeness, coherence, conciseness). The run was repeated in a second, clean scratch org, using only the kit as committed (`sf project deploy start --source-dir agentforce`, then publish and activate): same result, `GEN-000000` `Succeeded` in 982 ms (merge 203 ms, render 66 ms), one 8,802-byte PDF on the opportunity, test latency 2.2 s and 4.9 s. The table below is the first org.

| #   | Utterance                                                                                               | Topic       | Actions invoked                       | Result       | Test latency |
| --- | ------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------- | ------------ | ------------ |
| 1   | "Which document templates can I use for the opportunity [OD Demo] Quote 25 lines?" (plus its record Id) | `documents` | `find_templates`                      | PASS (all 6) | 2.4 s        |
| 2   | "Generate an Opportunity Quote for [OD Demo] Quote 25 lines." (plus its record Id)                      | `documents` | `find_templates`, `generate_document` | PASS (all 6) | 4.6 s        |

Agent reply, case 1: it listed _Opportunity Proposal_ and _Opportunity Quote_ with their descriptions, then asked which to generate.

Agent reply, case 2: _The file "Quote - [OD Demo] Quote 25 lines.pdf" has been generated and saved in the record's Files. You can download it here: …_ (the test harness redacts the link).

Check in the org with SOQL after the run:

| Check                                        | Result                                                                             |
| -------------------------------------------- | ---------------------------------------------------------------------------------- |
| `Document_Generation__c` for the opportunity | 1 row `GEN-000000`: `Status__c` = `Succeeded`, `Renderer__c` = `Native`, no error  |
| Generation timings                           | total 874 ms (merge 199 ms, render 52 ms; the rest is saving the file and logging) |
| `ContentDocumentLink` on the opportunity     | 1 file, `Quote - [OD Demo] Quote 25 lines`, type PDF, 8,802 bytes                  |
| `ContentVersion`                             | 1 version, `.pdf`, 8,802 bytes, created at the same second as the generation row   |

The first two cases ran with the opportunity's record Id in the utterance because a test session has no record page.

### Name-only run (Find Records by Name)

A third scratch org (same setup, kit deployed from this version, published and activated) ran the spec with a third case, a name and no Id:

| #   | Utterance                                                    | Topic       | Actions invoked                                       | Result       | Test latency |
| --- | ------------------------------------------------------------ | ----------- | ----------------------------------------------------- | ------------ | ------------ |
| 1   | "Which document templates can I use…" (record Id)            | `documents` | `find_templates`                                      | PASS (all 6) | 2.2 s        |
| 2   | "Generate an Opportunity Quote for the opportunity…" (Id)    | `documents` | `find_templates`, `generate_document`                 | PASS (all 6) | 5.4 s        |
| 3   | "Generate an Opportunity Quote for [OD Demo] Quote 25 lines" | `documents` | `find_records`, `find_templates`, `generate_document` | PASS (all 6) | 5.4 s        |

Case 3 reply: _The file Quote - [OD Demo] Quote 25 lines.pdf has been generated and saved in the Opportunity's Files. You can download it here: …_ The agent found the record from the name, with no Id in the utterance. The spec's `expectedActions` for case 3 are `find_records` and `generate_document`; the agent also called `find_templates`, which the spec allows.

SOQL after the run: two `Document_Generation__c` rows for that opportunity (cases 2 and 3), both `Succeeded`, `Renderer__c` = `Native`, no error: `GEN-000000` 984 ms (merge 201 ms, render 30 ms) and `GEN-000001` 1,372 ms (merge 203 ms, render 27 ms). Two linked files on the opportunity, each a `ContentVersion` of 8,802 bytes (`.pdf`).

Two further name-only checks (ad hoc, not in the shipped spec) behaved as the instructions say. "…for the opportunity named [OD Demo] Quote" called `find_records` and the agent listed the matching opportunities and asked which one. "…for Zzqx Nonexistent Deal" called `find_records` and the agent said no Opportunity matched and asked for another name or the Id. Both generated nothing. The test harness's `completeness` metric marked both as failures, because the agent asks a question rather than finishing the task; the topic and action assertions passed.

Note for Agent Script authors: declare the `matches` output as `list[object]` with `complex_data_type_name: "@apexClassType/c__ODFindRecordsAction$Match"`. The earlier attempt, `object` with `lightning__recordInfoType`, validated but made publish fail with a 500 from the authoring service.

### Template help run

A fourth scratch org (same setup, kit deployed from this version, validated, published and activated) ran the spec with a fourth case for the Template Help topic. `sf agent validate authoring-bundle` passed. All four cases passed every assertion:

| #   | Utterance                                                                          | Topic           | Actions invoked                                       | Result       | Test latency |
| --- | ---------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------- | ------------ | ------------ |
| 1   | "Which document templates can I use…" (record Id)                                  | `documents`     | `find_templates`                                      | PASS (all 6) | 2.8 s        |
| 2   | "Generate an Opportunity Quote for the opportunity…" (Id)                          | `documents`     | `find_templates`, `generate_document`                 | PASS (all 6) | 6.7 s        |
| 3   | "Generate an Opportunity Quote for [OD Demo] Quote 25 lines"                       | `documents`     | `find_records`, `find_templates`, `generate_document` | PASS (all 6) | 6.5 s        |
| 4   | "Which field on an Opportunity holds the close date, and what merge tag do I use…" | `template_help` | `describe_fields`                                     | PASS (all 6) | 3.4 s        |

Case 4 reply: _The field on Opportunity that holds the close date is CloseDate. In a template, use the merge tag {{CloseDate}} to display this value._ Validate Document Template is covered by its Apex tests; the spec has no live case for it.

## Limits

- **Native renderer only.** Agent sessions have no browser, so the in-browser (Docify WebAssembly) renderer is not available. Agent runs use the hosted renderer when the org has connected one, and otherwise the native Apex renderer (`Blob.toPdf`). The proven run above used the native renderer.
- **CSS 2.1.** The native renderer draws CSS 2.1: no flexbox, grid, modern fonts or CJK text. A template written for the in-browser renderer can look different. Check the Generate Document `warnings` output (also included in `message`) for renderer warnings.
- **Full fidelity: connect the hosted renderer.** The hosted renderer runs the same Docify engine as the browser, so agent output matches what users get from the Generate button. See [hosted.md](hosted.md).
- **PDF from agents.** Word (DOCX) output needs the in-browser or hosted renderer; with the native renderer the agent gets a PDF and a message saying so.
- **Name search is a name match.** Find Records by Name matches the object's name field (and, on Case, the subject) with "contains". It does not search other fields, and it returns at most 5 matches unless the agent asks for more (maximum 20). With a very common name the list the agent shows can be shorter than the real set of matches; the user should then give more of the name. In the multi-match check above, six opportunities matched "[OD Demo] Quote" and the agent listed five, without saying the list was cut.
- **One object per search.** The agent infers the object from the request ("the Acme opportunity" means Opportunity). A request that does not name the object can lead it to ask.
- **Not tested.** The run used an admin user. Running as a user with only `Open_Documents_User`, and with an open record page as context (rather than an Id typed in the utterance), has not been tested.
