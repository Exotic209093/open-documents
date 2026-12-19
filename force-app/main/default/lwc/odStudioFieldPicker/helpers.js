/*
 * Snippets for every tag in the template language (docs/contracts.md, "Template language").
 * isHtml snippets insert markup; the rest insert text.
 */
export const HELPER_GROUPS = [
  {
    key: "values",
    label: "Values",
    items: [
      { label: "Field value", text: "{{Name}}" },
      { label: "Parent field", text: "{{Account.Name}}" },
      { label: "Rich text (unescaped)", text: "{{{Description}}}" },
      { label: "Default when blank", text: '{{default Phone "n/a"}}' },
      { label: "Upper case", text: "{{upper Name}}" },
      { label: "Lower case", text: "{{lower Name}}" },
      { label: "Capital first letters", text: "{{capitalize Name}}" },
      { label: "Trim spaces", text: "{{trim Name}}" },
      { label: "Shorten (truncate)", text: "{{truncate Description 80}}" },
      { label: "Replace text", text: '{{replace Name "Ltd" "Limited"}}' },
      { label: "Keep line breaks", text: "{{lines Description}}" },
      { label: "Picklist API value", text: "{{value StageName}}" },
      { label: "Checkbox as words", text: '{{yesno IsPrivate "Yes" "No"}}' },
      {
        label: "Join text (concat)",
        text: '{{concat "https://example.com/pay?ref=" Name}}'
      },
      { label: "Comment", text: "{{!-- comment --}}" }
    ]
  },
  {
    key: "format",
    label: "Formatting",
    items: [
      { label: "Date", text: '{{date CloseDate "d MMMM yyyy"}}' },
      {
        label: "Date plus days",
        text: '{{date (addDays CloseDate 30) "d MMMM yyyy"}}'
      },
      {
        label: "Date plus months",
        text: '{{date (addMonths CloseDate 12) "d MMMM yyyy"}}'
      },
      { label: "Days between", text: "{{daysBetween CreatedDate $Today}}" },
      { label: "Number", text: "{{number Quantity 2}}" },
      { label: "Currency", text: "{{currency Amount}}" },
      { label: "Percent", text: "{{percent Discount}}" },
      { label: "Image", text: "{{image Logo_Url__c}}" },
      { label: "QR code", text: "{{qr Id}}" },
      { label: "Barcode (Code 128)", text: "{{barcode Name}}" }
    ]
  },
  {
    key: "logic",
    label: "Conditions",
    items: [
      { label: "If / else", text: "{{#if Phone}}\n  \n{{else}}\n  \n{{/if}}" },
      { label: "Unless", text: "{{#unless IsClosed}}\n  \n{{/unless}}" },
      {
        label: "Compare (eq)",
        text: '{{#if (eq StageName "Closed Won")}}\n  \n{{/if}}'
      },
      { label: "Not equal (ne)", text: '{{#if (ne Status "Closed")}}{{/if}}' },
      { label: "Greater (gt)", text: "{{#if (gt Amount 10000)}}{{/if}}" },
      { label: "At least (gte)", text: "{{#if (gte Amount 10000)}}{{/if}}" },
      { label: "Less (lt)", text: "{{#if (lt Amount 100)}}{{/if}}" },
      { label: "At most (lte)", text: "{{#if (lte Amount 100)}}{{/if}}" },
      { label: "And", text: "{{#if (and Phone Email)}}{{/if}}" },
      { label: "Or", text: "{{#if (or Phone Email)}}{{/if}}" },
      { label: "Not", text: "{{#if (not IsClosed)}}{{/if}}" },
      {
        label: "Overdue (date before today)",
        text: "{{#if (lt (addDays CloseDate 30) $Today)}}Overdue{{/if}}"
      }
    ]
  },
  {
    key: "lists",
    label: "Lists",
    items: [
      {
        label: "Repeat child records",
        text: "{{#each Contacts}}\n  {{Name}}\n{{else}}\n  None\n{{/each}}"
      },
      { label: "Row number (1-based)", text: "{{@number}}" },
      { label: "Row index (0-based)", text: "{{@index}}" },
      { label: "First row?", text: "{{#if @first}}{{/if}}" },
      { label: "Last row?", text: "{{#if @last}}{{/if}}" },
      { label: "Parent field in a loop", text: "{{../Name}}" },
      {
        label: "Sum of a column",
        text: '{{currency (sum OpportunityLineItems "TotalPrice")}}'
      },
      { label: "Count of rows", text: "{{count OpportunityLineItems}}" },
      {
        label: "Only matching rows (where)",
        text: '{{#each (where OpportunityLineItems "Product2.Family" "Hardware")}}\n  {{Product2.Name}}\n{{/each}}'
      },
      {
        label: "Compare rows (where gt)",
        text: '{{#each (where OpportunityLineItems "Quantity" "gt" 10)}}\n  {{Product2.Name}}\n{{/each}}'
      },
      {
        label: "Total of matching rows",
        text: '{{currency (sum (where Opportunities "IsClosed" false) "Amount")}}'
      },
      {
        label: "Sort rows (sortBy)",
        text: '{{#each (sortBy OpportunityLineItems "TotalPrice" "desc")}}\n  {{Product2.Name}}\n{{/each}}'
      },
      {
        label: "First rows (limit)",
        text: "{{#each (limit OpportunityLineItems 5)}}\n  {{Product2.Name}}\n{{/each}}"
      },
      {
        label: "Group with subtotals (groupBy)",
        text: '{{#each (groupBy OpportunityLineItems "Product2.Family")}}\n  {{Key}}: {{Count}} lines, {{currency (sum Rows "TotalPrice")}}\n  {{#each Rows}}{{Product2.Name}}{{/each}}\n{{/each}}'
      },
      {
        label: "Chart (bar, line or pie)",
        text: '{{chart OpportunityLineItems "bar" "Product2.Name" "TotalPrice"}}'
      }
    ]
  },
  {
    key: "globals",
    label: "Organization, user and dates",
    items: [
      { label: "Org name", text: "{{$Org.Name}}" },
      { label: "Org street", text: "{{$Org.Street}}" },
      { label: "Org city", text: "{{$Org.City}}" },
      { label: "Org postal code", text: "{{$Org.PostalCode}}" },
      { label: "Org country", text: "{{$Org.Country}}" },
      { label: "Org phone", text: "{{$Org.Phone}}" },
      { label: "User name", text: "{{$User.Name}}" },
      { label: "User email", text: "{{$User.Email}}" },
      { label: "User title", text: "{{$User.Title}}" },
      { label: "Brand colour", text: "{{$Brand.PrimaryColor}}" },
      { label: "Brand text colour", text: "{{$Brand.TextColor}}" },
      { label: "Brand logo URL", text: "{{$Brand.LogoUrl}}" },
      { label: "Brand company name", text: "{{$Brand.CompanyName}}" },
      { label: "Today", text: "{{date $Today}}" },
      { label: "Now", text: '{{date $Now "d MMM yyyy HH:mm"}}' },
      { label: "Locale", text: "{{$Locale}}" },
      {
        label: "Text by language",
        text: '{{#if (eq $Language "de")}}Angebot{{else}}Quote{{/if}}'
      }
    ]
  },
  {
    key: "pages",
    label: "Pages",
    items: [
      {
        label: "Running header",
        text: '<div class="od-header"><p>{{$Org.Name}}</p></div>',
        isHtml: true
      },
      {
        label: "Running footer with page numbers",
        text: '<div class="od-footer"><p>Page <span class="od-page"></span> of <span class="od-pages"></span></p></div>',
        isHtml: true
      },
      {
        label: "Page number",
        text: '<span class="od-page"></span>',
        isHtml: true
      },
      {
        label: "Page count",
        text: '<span class="od-pages"></span>',
        isHtml: true
      },
      {
        label: "Page break",
        text: '<div style="page-break-after: always"></div>',
        isHtml: true
      }
    ]
  }
];
