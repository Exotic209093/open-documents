# Open Documents with Agentforce

Open Documents ships two invocable Apex actions that an Agentforce agent (or a Flow) can call, and an optional agent, **Document Assistant**, that uses them. The kit is in [`agentforce/`](../agentforce/). It is separate from the main package: you deploy it only if you want the ready-made agent.

## What the actions do

| Action (label)              | Apex class                 | What it does                                                                                                                                                                                            |
| --------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Find Document Templates** | `ODFindTemplatesAction`    | Lists the active templates (with a published version) for a record's object, with names, Ids and descriptions. The agent uses it to pick a template or to answer "which templates can I use".           |
| **Generate Document**       | `ODGenerateDocumentAction` | Generates a PDF for a record from a template, saves it to the record's Files, logs a `Document_Generation__c` row, and returns the file Id and a download link. It can also email the file (see below). |

Both run as the user the agent acts for, with CRUD and field-level security enforced (`WITH USER_MODE`). The user needs the `Open_Documents_User` permission set (or `Open_Documents_Admin`), which grants access to both classes.

### Find Document Templates

| Input (API name) | Type   | Required                    | Notes                                                         |
| ---------------- | ------ | --------------------------- | ------------------------------------------------------------- |
| `recordId`       | Id     | Use this or `objectApiName` | A record Id. Templates for that record's object are returned. |
| `objectApiName`  | String | Use this or `recordId`      | For example `Opportunity`.                                    |
| `searchText`     | String | No                          | Matches the template name or description.                     |

| Output (API name) | Type         | Notes                                          |
| ----------------- | ------------ | ---------------------------------------------- |
| `templateNames`   | List<String> | Alphabetical.                                  |
| `templateIds`     | List<Id>     | Same order as `templateNames`.                 |
| `count`           | Integer      | Number of matches.                             |
| `summary`         | String       | One line per template: name, then description. |

### Generate Document

| Input (API name) | Type         | Required                   | Notes                                                                                   |
| ---------------- | ------------ | -------------------------- | --------------------------------------------------------------------------------------- |
| `recordId`       | Id           | Yes                        | Must be a record of the template's object.                                              |
| `templateName`   | String       | Use this or `templateId`   | Exact template name, for example `Opportunity Quote`.                                   |
| `templateId`     | Id           | Use this or `templateName` | `Document_Template__c` Id.                                                              |
| `fileName`       | String       | No                         | Defaults to the template's file name pattern. `.pdf` is added if missing.               |
| `attachToRecord` | Boolean      | No                         | Default true: save to the record's Files.                                               |
| `emailTo`        | List<String> | No                         | Email the file as an attachment to these addresses.                                     |
| `emailSubject`   | String       | No                         | Defaults to the template's Email Subject, then the file name. Used only with `emailTo`. |
| `emailBody`      | String       | No                         | Defaults to the template's Email Body. Used only with `emailTo`.                        |

| Output (API name)   | Type    | Notes                                                         |
| ------------------- | ------- | ------------------------------------------------------------- |
| `success`           | Boolean | True when the document was generated or queued.               |
| `contentDocumentId` | Id      | The generated file. Blank if generation failed or was queued. |
| `contentVersionId`  | Id      | The file version.                                             |
| `downloadUrl`       | String  | Download link for a signed-in user.                           |
| `generationId`      | Id      | The `Document_Generation__c` log row (status, timings).       |
| `message`           | String  | The file name, warnings, email result, or why it failed.      |
| `emailed`           | Boolean | True when the file was also emailed.                          |

Every input and output carries an Agentforce-ready description, so the planner can fill them without extra prompting.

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
2. Add an action. Under **Apex**, search for `Find Document Templates` and add it. Repeat for `Generate Document`.
3. Add topic instructions along these lines: _Use the record Id of the record the user is viewing, or an Id the user gives you. To list templates call Find Document Templates. To generate a document call Generate Document with the template name and the record Id. Report the file name and download link from the action result._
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
        message: string
        downloadUrl: string
    target: "apex://ODGenerateDocumentAction"
```

The full agent is in [`agentforce/force-app/main/default/aiAuthoringBundles/Document_Assistant/Document_Assistant.agent`](../agentforce/force-app/main/default/aiAuthoringBundles/Document_Assistant/Document_Assistant.agent).

## Example utterances

- "Which document templates can I use for this opportunity?"
- "Which templates are there for the opportunity with Id 006…?"
- "Generate an Opportunity Quote for this opportunity."
- "Create a proposal PDF for this opportunity and save it to the record."
- "Is there a template for a contact letter?"
- "Make an account statement for this account."

Record Ids: the agent needs a record Id. In a Lightning page with a record open, the record the user is viewing is the context; otherwise ask for or paste the Id. The kit has no record search by name, so "…for Acme" without an Id makes the agent ask for the Id rather than guess.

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

The test ran with the opportunity's record Id in the utterance because a test session has no record page. Looking a record up by name is not part of the kit; see Limits.

## Limits

- **Native renderer only.** Agent sessions have no browser, so the in-browser (Docify WebAssembly) renderer is not available. Agent runs use the hosted renderer when the org has connected one, and otherwise the native Apex renderer (`Blob.toPdf`). The proven run above used the native renderer.
- **CSS 2.1.** The native renderer draws CSS 2.1: no flexbox, grid, modern fonts or CJK text. A template written for the in-browser renderer can look different. Check the Generate Document `message` output for renderer warnings.
- **Full fidelity: connect the hosted renderer.** The hosted renderer runs the same Docify engine as the browser, so agent output matches what users get from the Generate button. See [hosted.md](hosted.md).
- **PDF from agents.** Word (DOCX) output needs the in-browser or hosted renderer; with the native renderer the agent gets a PDF and a message saying so.
- **Record Id needed.** The agent works from a record Id (the record page the user is on, or an Id the user gives). It does not search records by name.
- **Not tested.** The run used an admin user. Running as a user with only `Open_Documents_User`, and with an open record page as context (rather than an Id typed in the utterance), has not been tested.
