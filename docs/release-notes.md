# Release notes

Changes that affect existing templates or documents. Each package version's notes start here and move to the GitHub release when the version is promoted.

## Unreleased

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
