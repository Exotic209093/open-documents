# Template Studio

Open [studio.html](studio.html) directly in a current desktop browser. All data is fictional. The prototype saves drafts and publication history to browser storage when available. No network connection is required.

## Design rationale

An author needs to see where data will land on paper. The quote gets the largest continuous area. Fields, outline and reusable blocks share one rail. The inspector follows the selection, so a table cell, its enclosing repeat and the page can each expose different settings without leaving the quote.

Blue marks merge values, purple marks repeated content and green marks conditional content. Icons and text repeat those distinctions. Preview removes the editing marks. Paper stays white even in dark mode. The shell uses system fonts, Lightning-style spacing, visible focus and a single primary publishing action. At 1024 px the toolbar contracts and the page scales while field targets retain their minimum size.

## Interactions to try

- Drag Account Phone into the customer address, or place the caret and choose Phone. Select a chip to inspect its path and sample value.
- Select the purple label to reorder columns, set a row limit or change sorting. Select the table header for styling. Select the green label to reverse the condition.
- Switch between Juniper Labs and Greenway Studio in Preview. The line items and total change. Greenway has no description, so its notes disappear. Choose a thumbnail to jump pages.
- Open Problems, jump to the unknown email field and apply the suggested replacement. Type `{{` in HTML to see field suggestions. Compare the draft with version 11, then enter a publish note and publish locally.
- Use the template name menu for settings and Word import. The logo opens the gallery. F6 cycles regions, Ctrl/Cmd+K opens commands and ? opens shortcuts.

## Production considerations

Under Lightning Web Security, keep the editing surface inside one owning LWC. Exchange field paths, block IDs and source offsets across component boundaries. Selection ranges are fragile across shadow roots, focus changes and rerenders. Track logical positions and restore the caret after updates. Keep drag payloads small and provide equivalent keyboard actions.

Round-tripping arbitrary HTML, preserving nested tags inside tables and mapping compiler diagnostics back to visual nodes are the hardest parts. Use a source-aware parser and preserve unsupported markup in Code. Sanitize rendered content, isolate template CSS and keep the existing Apex compiler, permission checks, draft conflict handling and Docify rendering pipeline. Discard stale preview responses after rapid edits or record changes.

The prototype models a subset of HTML, CSS and merge helpers, uses explicit page breaks and offers browser printing. Word import extracts paragraphs and tags only. It demonstrates importing into an HTML draft. Native Word templates retain their separate source-file workflow.

## Salesforce metadata

The publish note, shared preview record and presence event are described in the [LWC guide](../README.md). Derive the outline and inspector from existing HTML, CSS and describe results. Ship built-in blocks as static snippets. Keep zoom, theme and panel state local. Continue using the current template and version records for settings, drafts and releases.
