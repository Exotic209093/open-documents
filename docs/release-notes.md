# Release notes

Changes that affect existing templates or documents. Each package version's notes start here and move to the GitHub release when the version is promoted.

## Unreleased

### App navigation

- The **Open Documents** app has four tabs: Home, Template Studio, Document Generations and Document Packs. **Document Templates** (use Template Studio instead) and Accounts, Contacts, Opportunities, Cases and Files are no longer in its navigation bar. Records opened from search or a lookup inside the app still use the Open Documents record pages. Users can add any tab back with the pencil icon at the end of the navigation bar.
- **Upgrades.** An unlocked package upgrade replaces the app's definition, so the new tab list applies. Users who personalised their navigation bar may keep their own list; **Reset Navigation** in the same dialog returns to the app's tabs. A managed package upgrade has not been tested yet (see `scripts/package/README.md`).

### Home

- **Home has Overview and Settings tabs** (#247). Branding, Rendering, Email and the Generation log retention moved from the setup card to the **Settings** tab, where they stay reachable after setup is complete. The setup card links to each section. `/lightning/n/OD_Home?c__tab=settings&c__section=email` opens a section directly (`branding`, `rendering`, `email` or `log`). Nothing about how settings are saved changed.

### Bulk generation

- A new install runs a bulk run of 50 to 2,000 records as up to 10 background jobs at once (**Bulk Parallel Jobs** in Document Settings is now 10, was 1): about 1,900 one-page documents a minute in a scratch org, against about 200 with one job (#226, [benchmarks](benchmarks.md#bulk-parallel-jobs-default-19-december-2026)). The documents are the same. Set it to 1 to go back to one batch job, or lower it in an org whose background jobs are busy.
- **Upgrades.** Not tested: whether an upgrade changes the value in an org that already has Open Documents. Check **Bulk Parallel Jobs** in Document Settings after upgrading.

### Output changes

- **Picklists print their labels.** `{{Status__c}}` and `{{{Status__c}}}` now print the picklist value's label in the running user's language (`In Progress`), not the API value (`In_Progress`). A multi-select picklist prints its labels joined with `, ` (`Red, Green`) instead of `Red;Green`. The text helpers (`upper`, `lower`, `truncate`, `replace`, `trim`, `capitalize`, `lines`), `concat` and `default` also use the label, and so do file name patterns. Where the label and the API value are the same, which is true for most standard picklists in English, nothing changes. To keep the old output, use `{{value Status__c}}`.
- Comparisons (`eq`, `ne`, `where` and the others), `sortBy` and `groupBy` still use the API value, so conditions keep working.
- Labels do not follow a request's `language` (#17); they are always in the running user's language.
- A Date compared with a Datetime (`(eq CreatedDate $Today)`) now compares the two as dates, ignoring the time of day. It used to fall back to comparing them as text.

### New template helpers

- Date arithmetic: `addDays`, `addMonths`, `daysBetween` (#89).
- Text: `truncate`, `replace`, `trim`, `capitalize`, `lines` (#92).
- Picklists and checkboxes: `value`, `yesno` (#86). The field picker inserts `{{yesno Field "Yes" "No"}}` for a checkbox.
- Content blocks: `{{> Name}}` includes a shared, versioned piece of template markup (#29). See the [user guide](user-guide.md#content-blocks-next-release).

See the [user guide](user-guide.md#tags-every-one-with-an-example) and [contracts](contracts.md#template-language).
