# Flow recipes

Six ways to use Open Documents from Flow without writing code:

1. [Generate a document when a record changes](#generate-a-document-when-a-record-changes)
2. [Send the generated file for e-signature](#send-the-generated-file-for-e-signature) (DocuSign or Adobe Acrobat Sign)
3. [Review and approve a document before it is sent](#review-and-approve-a-document-before-it-is-sent)
4. [Generate and email documents on a schedule](#generate-and-email-documents-on-a-schedule) (monthly statements)
5. [Generate a Word contract from a Flow](#generate-a-word-contract-from-a-flow)
6. [Generate a document pack from a Flow](#generate-a-document-pack-from-a-flow)

Recipes 1, 3, 4 and 6 come with example metadata in [`samples/flows/`](../samples/flows/). It is not part of the package: deploy it only if you want it.

| File in `samples/flows/`                                                 | What it is                                                                         |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `flows/OD_Generate_On_Closed_Won.flow-meta.xml`                          | Recipe 1: generates the quote when an opportunity becomes Closed Won               |
| `flows/OD_Generate_Quote_Screen.flow-meta.xml`                           | Screen flow: generates the quote in the browser and shows the File Id              |
| `flows/OD_Quote_Approval_Submit.flow-meta.xml`                           | Recipe 3: generates the draft quote and submits the opportunity for approval       |
| `flows/OD_Quote_Approval_Send.flow-meta.xml`                             | Recipe 3: emails the quote to the primary contact once it is approved              |
| `approvalProcesses/Opportunity.OD_Quote_Review.approvalProcess-meta.xml` | Recipe 3: one-step approval by the opportunity owner's manager                     |
| `objects/Opportunity/fields/OD_Quote_Approval__c.field-meta.xml`         | Recipe 3: picklist the approval process sets (`In Review`, `Approved`, `Rejected`) |
| `workflows/Opportunity.workflow-meta.xml`                                | Recipe 3: the three field updates the approval process uses                        |
| `permissionsets/OD_Quote_Review.permissionset-meta.xml`                  | Recipe 3: read access to `OD_Quote_Approval__c`                                    |
| `flows/OD_Monthly_Account_Statements.flow-meta.xml`                      | Recipe 4: emails every customer account its statement on the first of the month    |
| `flows/OD_Generate_Pack.flow-meta.xml`                                   | Recipe 6: generates a document pack for a record, one file per part                |

Prerequisites: Open Documents installed, the sample templates installed (Open Documents home page, **Install sample templates**), and the Salesforce CLI. From the repository root:

```sh
sf project deploy start --source-dir samples/flows --target-org <org>
```

The flows deploy as **Draft**, so nothing runs until you open each one in Flow Builder, check the template name and click **Activate**. Recipes 1 and 3 use the **Opportunity Quote** sample template and recipe 4 the **Account Statement** one; change the `TemplateName` constant to use your own.

## Generate a document when a record changes

Example: when an opportunity's stage becomes **Closed Won**, generate the quote and save it to the opportunity's Files. This is what Conga Trigger does; in Open Documents it is a record-triggered flow that calls the **Generate Document** action.

### Build it

1. Setup, **Flows**, **New Flow**, **Record-Triggered Flow**.
2. **Object**: Opportunity. **Trigger the flow when**: A record is created or updated.
3. **Condition requirements**: All conditions are met. `StageName` Equals `Closed Won`.
4. **When to run the flow for updated records**: Only when a record is updated to meet the condition requirements. Without this, every later edit of a won opportunity makes another file.
5. **Optimize the flow for**: Actions and Related Records.
6. Under **Configure Start**, select **Include a Run Asynchronously path to access an external system after the original transaction for the triggering record is successfully committed**.
7. On the **Run Asynchronously** path, add an **Action**: category **Open Documents**, **Generate Document**. Set:
   - **Template Name**: `Opportunity Quote` (or **Template Id**).
   - **Record Id**: `{!$Record.Id}`.
   - To email it too, set **Email To** to a text collection variable holding the addresses, and optionally **Email Subject** and **Email Body**. Blank subject and body use the template's own (Template Studio, Settings).
8. Save and activate.

The sample flow `OD_Generate_On_Closed_Won` is exactly these steps, without the email.

### Why the asynchronous path

- The asynchronous path runs after the opportunity is saved, in its own transaction, so a slow render never holds up the user's save, and a failed render never rolls it back.
- The hosted renderer is an HTTP callout. Salesforce does not allow a callout after uncommitted DML in the same transaction; the asynchronous path starts clean.
- It runs as the user who changed the record (checked in a scratch org: the `Document_Generation__c` row is created by that user), so sharing and field-level security apply as usual. That user needs the **Open Documents User** permission set.
- Many records changed together (a data load, a mass update) go to the action in bulk. Open Documents renders while CPU and heap allow and saves the rest as **Queued** generations that a background job finishes.

### Use the result

The action returns `success`, `contentDocumentId`, `contentVersionId`, `downloadUrl`, `generationId`, `message` and `emailed`. A Queued generation returns `success` true with blank file Ids; check `contentDocumentId` before using the file in the same flow. Every run, including failures, is logged as a `Document_Generation__c` row (the **Generation History** panel on the record shows them).

### Checked

14 December 2026, Developer Edition scratch org, API 68.0, sample deployed and activated, no hosted renderer. Updating an opportunity from Prospecting to Closed Won ran the asynchronous path: one `Document_Generation__c` row, Succeeded, Native renderer, 498 ms, and the file `Quote - Recipe Won.pdf` in the opportunity's Files.

## Send the generated file for e-signature

Open Documents has no e-signature of its own (see [architecture.md](architecture.md#non-goals)). Generate the document with Open Documents, then hand the file to the e-signature package you already use.

**Untested:** we have not installed DocuSign eSignature for Salesforce or Adobe Acrobat Sign for Salesforce. The action names and inputs below come from the vendors' public documentation (December 2026). Check them against the version you have installed.

### What Open Documents gives you

| Generate Document output | Use it for                                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contentVersionId`       | The file version. DocuSign's Apex Toolkit takes ContentVersion Ids (`dfsle.DocumentService.getDocuments`).                                                 |
| `contentDocumentId`      | The file. Use it to find or link the file (`ContentDocumentLink`). With **Attach To Record** true (the default) the file is already on the record's Files. |
| `downloadUrl`            | A link for signed-in Salesforce users. Not for signers outside Salesforce: don't email it.                                                                 |
| `generationId`           | The `Document_Generation__c` log row; its `Output_File_Id__c` is the ContentDocument Id.                                                                   |

These outputs are enough for both packages; no new output was needed. Both packages can also pick the newest file from the record by themselves, so the no-code routes below need only the record Id.

### Keep the send in its own transaction

E-signature packages call their own service over HTTP. Salesforce refuses a callout after DML in the same transaction ("You have uncommitted work pending"), and Generate Document inserts the file and its log row. So don't put the signature step straight after Generate Document. Start it from the generation instead:

1. Build the generation flow as in [recipe 1](#generate-a-document-when-a-record-changes) (asynchronous path, Attach To Record left true).
2. Create a second **Record-Triggered Flow** on **Document Generation** (`Document_Generation__c`): created or updated, condition `Status__c` Equals `Succeeded`, **Only when a record is updated to meet the condition requirements**, with a **Run Asynchronously** path. This also covers generations that were Queued and finished later.
3. On that path, add a **Decision** so only the right template is sent, for example `{!$Record.Template_Version__r.Template__r.Name}` Equals `Opportunity Quote`. Generations made from the Generate Document button create rows too.
4. Add the vendor's action (below). The record Id is `{!$Record.Record_Id__c}`. If you need the ContentVersion Id, add a **Get Records** on Content Version where `ContentDocumentId` Equals `{!$Record.Output_File_Id__c}` and `IsLatest` Equals true.

### Try the Mutual NDA

Install the sample templates and generate **Mutual NDA** from an **Account**. Use Account as the master object in the steps below and filter on the file prefix `Mutual NDA - `. Check both legal names and have counsel review the terms before sending. Recipient 1 represents the account on the left. Recipient 2 represents the company in your branding settings on the right.

- In DocuSign, set the anchor strings for **Sign Here**, **Full Name** and **Date Signed** to `\s1\`, `\n1\` and `\d1\` for recipient 1 and `\s2\`, `\n2\` and `\d2\` for recipient 2. Preview the envelope and adjust the offsets so each tab sits just above its line.
- Acrobat Sign reads the **signature**, **fullname** and **date** text tags for `signer1` and `signer2`. The template spells the braces as `&#123;` and `&#125;` so the PDF contains literal tags such as `{{Sig1_es_:signer1:signature}}` without invoking a merge helper.

The markers are white text on white paper. Keep the fields on a white background and leave each tag on one line. Check all six fields in the signing service before sending. Open Documents does not assign the recipients or send the document for signature.

### DocuSign eSignature for Salesforce

No code, with an envelope template (Docusign Apps Launcher 6.1 or later):

1. In Docusign Apps Launcher, create a **Docusign Envelope Template** for Opportunity. On the documents step select **Attach documents from Salesforce record** and **Document Selection**: **Latest Document**, or **File Name Contains** with the start of your file name pattern (for example `Quote - `). Add the recipients (for example the primary contact role) and tabs.
2. In the flow, add the action **Send with Docusign**:
   - **Envelope Template ID**: the Salesforce record Id of that envelope template record (not the Docusign template GUID).
   - **Source Id**: `{!$Record.Record_Id__c}`, the opportunity.

With Apex, using the Docusign Apex Toolkit and the exact file Open Documents made. This is a sketch, not shipped or compiled here; the running user needs the **Docusign Sender** permission set, and the callout runs in a `@future` method as in Docusign's own Flow example:

```apex
public with sharing class SendQuoteForSignature {
  public class Input {
    @InvocableVariable(required=true)
    public Id recordId; // the opportunity
    @InvocableVariable(required=true)
    public Id contentVersionId; // from Generate Document, or Get Records on ContentVersion
    @InvocableVariable(required=true)
    public Id contactId; // the signer
  }

  @InvocableMethod(label='Send Quote for Signature')
  public static void send(List<Input> inputs) {
    for (Input i : inputs) {
      sendLater(i.recordId, i.contentVersionId, i.contactId);
    }
  }

  @future(callout=true)
  private static void sendLater(
    Id recordId,
    Id contentVersionId,
    Id contactId
  ) {
    Contact c = [
      SELECT Name, Email
      FROM Contact
      WHERE Id = :contactId
      WITH USER_MODE
    ];
    dfsle.Envelope env = dfsle.EnvelopeService.getEmptyEnvelope(
        new dfsle.Entity(recordId)
      )
      .withDocuments(
        dfsle.DocumentService.getDocuments(
          ContentVersion.getSObjectType(),
          new Set<Id>{ contentVersionId }
        )
      )
      .withRecipients(
        new List<dfsle.Recipient>{
          dfsle.Recipient.fromSource(
            c.Name,
            c.Email,
            null,
            'Signer 1',
            new dfsle.Entity(c.Id)
          )
        }
      );
    dfsle.EnvelopeService.sendEnvelope(env, true);
  }
}
```

`@future` methods are limited to 50 calls per transaction; for larger volumes use a Queueable that sends several envelopes per job.

### Adobe Acrobat Sign for Salesforce

No code, with an agreement template:

1. In Adobe Acrobat Sign, create an **Agreement Template** with **Salesforce Object** (master object) Opportunity, at least one recipient (for example from the primary contact role or a runtime variable), and **Auto Send** selected.
2. Add an attachment: **Document from Master Object**, **Source Type** File, **Document Selection** Latest Document.
3. In the flow, add the Apex action **Load Agreement Template** (`AgreementTemplateLoadInvocableAction`):
   - **Agreement Template ID**: the Salesforce record Id of the agreement template.
   - **Master Record ID**: `{!$Record.Record_Id__c}`, the opportunity.
   - **Async Processing**: true is the safer choice from a flow.

With Auto Send the agreement is created and sent in one step. Without it, the action creates a Draft agreement and returns its Id; send it with the **Send Agreement** action (`AgreementSendInvocableAction`, input: the agreement Id), or by setting the agreement's **Background Action** field to `Send` with **Update Records**. Adobe's community reports that linking a file to an agreement yourself (`ContentDocumentLink`) and then sending can fail with "Invalid or no file info is provided"; the template route above avoids that.

## Review and approve a document before it is sent

Example: when an opportunity reaches **Proposal/Price Quote**, generate the quote but don't send it. The owner's manager reviews the file and approves or rejects it. Only an approved quote is emailed to the customer. Everything is standard Flow and Approval Process, plus one Open Documents action made for this: **Email Generated Document**.

### Email Generated Document

Emails the file of an existing generation, so a flow can generate now and email later.

| Input (API name) | Type         | Required | Notes                                                                                                                      |
| ---------------- | ------------ | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| `generationId`   | Id           | Yes      | The `Document_Generation__c` row: Generate Document's `generationId` output, or a **Get Records**. It must have succeeded. |
| `emailTo`        | List<String> | Yes      | Up to 100 addresses. Commas and semicolons inside one entry also separate addresses.                                       |
| `emailCc`        | List<String> | No       | Up to 25 addresses.                                                                                                        |
| `emailSubject`   | String       | No       | Blank uses the template's Email Subject, merged with the generation's record, then the file name.                          |
| `emailBody`      | String       | No       | HTML or plain text. Blank uses the template's Email Body, merged with the record, then a one-line message.                 |

| Output (API name) | Type         | Notes                                                                                                          |
| ----------------- | ------------ | -------------------------------------------------------------------------------------------------------------- |
| `success`         | Boolean      | True when the email was sent.                                                                                  |
| `message`         | String       | Who it went to, or why not: still Queued, Failed, not found, deliverability off, or the daily email limit hit. |
| `recipients`      | List<String> | To and CC addresses after removing blanks and duplicates.                                                      |

It never throws for a delivery problem, so check `success`. A sent email is logged on the generation (`Emailed_To__c`, `Emailed_At__c`) like any other Open Documents email. It runs in user mode: the running user needs **Open Documents User** and read access to the generation and its file.

### How the sample works

1. **OD Quote Approval Submit** (record-triggered on Opportunity, `StageName` becomes `Proposal/Price Quote`, asynchronous path): **Generate Document** with no Email To, then, if `success` is true and `contentDocumentId` is set, the core action **Submit for Approval** with **Record ID** `{!$Record.Id}` and **Approval Process Name or ID** `OD_Quote_Review`.
2. **OD Quote Review** (approval process on Opportunity): one step, approver is the owner's **Manager**. Submitting sets **OD Quote Approval** to `In Review`; approval sets `Approved`; rejection sets `Rejected`. The opportunity is locked while in review (administrators can still edit) and unlocked afterwards. The reviewer opens the quote from the opportunity's Files.
3. **OD Quote Approval Send** (record-triggered on Opportunity, `OD_Quote_Approval__c` becomes `Approved`, asynchronous path): **Get Records** for the newest Succeeded `Document_Generation__c` whose `Record_Id__c` is the opportunity, **Get Records** for the primary `OpportunityContactRole` and its Contact, then **Email Generated Document** to the contact's email. Nothing is sent if there is no quote or no primary contact with an email.

A rejected quote is never sent. To try again, fix the opportunity and move it out of Proposal/Price Quote and back, which generates a new draft and submits it again.

### Set it up

1. Deploy `samples/flows` (see the top of this page) and activate the three flows.
2. Give every opportunity owner a **Manager** (Setup, Users). The approval process needs one; without it the submit step fails and the flow emails its error to the admin.
3. Assign **OD Quote Review** to the sales users and managers who should see the OD Quote Approval field, and add the field to the opportunity page if you like.
4. Make sure the reviewers have **Open Documents User**. The send flow runs as the user who approves, and `Document_Generation__c` is private: the reviewer sees the owner's generations through the role hierarchy (managers above owners) or through a sharing rule on Document Generation that you add.
5. Turn on email (Setup, **Deliverability**, **All email**); see the [admin guide](admin-guide.md#email-deliverability).

To approve the generation row instead of the opportunity, put the approval process on `Document_Generation__c` and pass the Generate Document `generationId` to **Submit for Approval**. The rest is the same.

### Checked

14 December 2026, Developer Edition scratch org, API 68.0, sample deployed and activated, no hosted renderer. An opportunity with a primary contact moved to Proposal/Price Quote: the quote was generated (Succeeded, Native, 979 ms) and the approval request went to the owner's manager, with nothing emailed. After approval, OD Quote Approval became Approved and the send flow emailed the file to the primary contact; the generation's `Emailed_To__c` and `Emailed_At__c` were set.

## Generate and email documents on a schedule

Example: on the first of every month, generate the **Account Statement** for every customer account, save it to the account's Files and email it to the account's contact. This is what Conga Batch and PDF Butler's BULK Butler are usually scheduled for; in Open Documents it is a schedule-triggered flow that calls the **Generate Document** action. No Apex is needed.

### Build it

1. Setup, **Flows**, **New Flow**, **Schedule-Triggered Flow**.
2. **Set a Schedule**: a start date and time, **Frequency** **Daily**. Flow schedules can only be Once, Daily or Weekly, so the flow runs daily and step 4 stops it on every day but the first.
3. **Choose Object**: Account. **Condition requirements**: All conditions are met, `Type` Starts With `Customer`. Each account that matches gets its own run (interview) of the flow. Formula conditions are not allowed here.
4. Add a **Formula** resource `IsStatementDay`, data type Boolean: `DAY({!$Flow.CurrentDate}) = 1`. Add a **Decision** with one outcome, `{!IsStatementDay}` Equals `True`; the default outcome ends the flow.
5. On that outcome, **Get Records**: Contact where `AccountId` Equals `{!$Record.Id}` and `Email` Is Null `False`, sorted by `CreatedDate` ascending, first record only. Then a **Decision**: if the contact's `Email` is not blank, an **Assignment** adds it to a text collection variable `Recipients`.
6. Both paths go to an **Action**: category **Open Documents**, **Generate Document**. Set:
   - **Template Name**: `Account Statement` (or **Template Id**).
   - **Record Id**: `{!$Record.Id}`.
   - **Email To**: `{!Recipients}`. An empty collection saves the file without emailing it. Blank subject and body use the template's own (Template Studio, Settings).
7. Save and activate.

The sample flow `OD_Monthly_Account_Statements` is exactly these steps. It deploys as Draft with a start date of 1 January 2027 at 06:00 UTC; change the date and time before activating. Change the `1` in `IsStatementDay` to send on another day; for a day that some months lack (29 to 31), use a formula such as `DAY({!$Flow.CurrentDate} + 1) = 1` (the last day of the month).

### How it runs

- **As whom.** The `Document_Generation__c` rows, the files and the emails are created by the user the scheduled flow runs as. In the scratch-org check below that was the administrator who deployed and activated the flow. Check the **Created By** of the first run's generations in your org, and give that user the **Open Documents User** permission set and read access to the accounts and contacts.
- **In bulk.** Salesforce runs the interviews in batches of up to 200 records and sends each batch to the action in one call. Open Documents renders while CPU and heap allow and saves the rest as **Queued** generations that a background job finishes and emails, so a large run is spread over several transactions.
- **Limits.** Every matching account starts an interview every day, including the days the decision stops it at once. Salesforce allows 250,000 schedule-triggered interviews per 24 hours, or 200 per user license if that is more. Each emailed statement counts against the org's daily single email limit. With thousands of accounts, narrow the conditions in step 3 or use **Generate Documents in Bulk** (below).
- **Failures.** Each generation, including a failed one, is logged as a `Document_Generation__c` row, with the email address in `Emailed_To__c` once sent. Flow errors are emailed to the flow's last modifier (or the Apex exception email recipients).
- **Email.** Turn on email (Setup, **Deliverability**, **All email**) and set a default From address; see the [admin guide](admin-guide.md#email-deliverability).

### Without email: Generate Documents in Bulk

To generate without emailing, or to get one ZIP or one combined PDF of the whole run, use a schedule-triggered flow **without an object** (it runs once per schedule, not once per record): the `IsStatementDay` decision, **Get Records** for all customer accounts, a **Loop** that adds each `Id` to a text collection, then the **Generate Documents in Bulk** action with that collection as **Record Ids**. It starts one `ODBatchGenerate` job, which saves each file to its record and optionally a ZIP (up to 500 records) and a combined PDF (up to 2,000 records without the ZIP) linked to a record you choose. It does not email. Set **Skip Unchanged Records** to true and a repeated run only makes the documents that changed since the last one; a template that prints today's date, as the sample statement does, changes every day and is always generated.

### Checked

15 December 2026, Developer Edition scratch org, API 68.0, no hosted renderer. The sample deployed as Draft. A copy activated with the start time three minutes ahead and the day in `IsStatementDay` set to that day ran on time: three accounts with `Type` starting `Customer` each got a Succeeded `Document_Generation__c` row (Native renderer, 463 to 630 ms) and a PDF named `Statement - <account name>` in their Files; the two with a contact email were emailed (`Emailed_To__c` set), the one without was not; a `Prospect` account got nothing. A `Monthly` frequency and a formula entry condition were both rejected on deploy, which is why the sample runs daily with a decision.

## Generate a Word contract from a Flow

Example: when an opportunity reaches **Negotiation/Review**, fill your contract's Word template and save the Word file to the opportunity, so the account manager can open it in Word, make any last changes and send it. A [Word template](user-guide.md#word-templates) is filled in Apex with no renderer, so this works the same from a Flow as from the button, with or without the hosted renderer.

### Build it

Build it as [recipe 1](#generate-a-document-when-a-record-changes), with these changes:

1. **Condition requirements**: `StageName` Equals `Negotiation/Review`, and run only when a record is updated to meet the condition requirements.
2. In the **Generate Document** action, set:
   - **Template Name**: your Word template's name. To try it out, use the sample **Opportunity Proposal (Word)**.
   - **Record Id**: `{!$Record.Id}`.
   - **Format**: `DOCX`. A Word template already makes Word files by default; setting the format makes the flow say so, and a `PDF` here needs the hosted renderer (it converts the filled Word file); without it the flow fails with error code `PDF_NEEDS_RENDERER`.
3. Save and activate.

Keep the action on the **Run Asynchronously** path: the file is made after the opportunity is saved, so a slow merge never holds up the user's save, and a failure never rolls it back.

### Use the result

The action returns the same outputs as in recipe 1. The file is named from the template's file name pattern with `.docx` (`Proposal - <opportunity name>.docx` for the sample), and `downloadUrl` downloads it. To send it for signature, pass `contentDocumentId` on as in [recipe 2](#send-the-generated-file-for-e-signature); DocuSign and Adobe Acrobat Sign both accept Word files.

### Checked

19 December 2026, Developer Edition scratch org, API 68.0, no hosted renderer, sample templates installed. A record-triggered flow built as above (asynchronous path, **Template Name** `Opportunity Proposal (Word)`, **Format** `DOCX`) ran when an opportunity with two products and a description was updated to Negotiation/Review: one `Document_Generation__c` row, Succeeded, Native renderer, DOCX, 523 ms, and the file `Proposal - Northwind Rollout.docx` in the opportunity's Files. It opened in Microsoft Word as one page with the logo, one table row per product, the total, the description paragraph and "Page 1 of 1" in the footer.

## Generate a document pack from a Flow

A pack is several templates generated together for one record (the **Document Packs** tab: a name, an object and its templates in order). From Flow, the **Generate Document** action generates every template of a pack as its own file, saved to the record's Files.

1. Add an **Action**: category **Open Documents**, **Generate Document**.
2. Set **Pack Name** (or **Pack Id**) instead of Template Name, and **Record Id**. Leave File Name and the email inputs blank: each part uses its template's file name pattern, and a pack can't be emailed in the same step.
3. Use **Content Document Ids** (a text collection, in the pack's order) to loop over the files, for example to send each for signature. **Content Document Id** is the first part's file.

If any part fails, **Status** is `Failed` with that part's **Error Code**, and the parts already saved stay on the record. The pack uses the hosted renderer when it is set up, like a single template.

The sample autolaunched flow `OD_Generate_Pack` takes `recordId` and `PackName` and returns `ContentDocumentIds`, `Status` and `Message`. Call it as a subflow, or with the REST API (`POST /services/data/vXX.X/actions/custom/flow/OD_Generate_Pack` with `{"inputs": [{"recordId": "006…", "PackName": "Proposal pack"}]}`) once it is active.
