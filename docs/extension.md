# Open Documents Companion (browser extension)

An optional Chrome and Edge extension for people who build Open Documents templates. Salesforce can't make images for you, so the Companion does it in the browser and saves the result as a Salesforce File. You then paste a one-line snippet into your template.

You don't need it to use Open Documents. Everything in the package works without it.

It has no brand colours of its own. The UI uses your system's light or dark colours, and takes its accent colour from the Salesforce page you are on. If it can't read one, it uses a neutral blue-grey.

## Install

### Load unpacked (now)

1. Download or clone this repository.
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
3. Turn on **Developer mode**.
4. Choose **Load unpacked** and select the `extension/` folder.
5. Pin the extension, then click its button on a Salesforce tab. The side panel opens.

There is no build step and no npm dependency. Edit a file, then press the reload button on the extensions page.

### Chrome Web Store (later)

A store listing is planned. The same folder, zipped, is the package. Chrome 116 or later is required (the side panel API).

## Features

### Where it saves: context detection

On a Salesforce tab (`*.lightning.force.com`, `*.my.salesforce.com`, including sandbox hosts such as `acme--sbx.sandbox.lightning.force.com`) the panel reads:

- **The org's My Domain**, mapped to the API host: `acme.lightning.force.com` becomes `acme.my.salesforce.com`, and `acme--sbx.sandbox.lightning.force.com` becomes `acme--sbx.sandbox.my.salesforce.com`.
- **The current record**, from the URL `/lightning/r/<Object>/<Id>/view`.

The panel then shows **Save to: Acme Corp (Account)**, or **Save to: My Files** when the page isn't a record. A checkbox lets you save to My Files even on a record page. If you switch to a non-Salesforce tab (to capture a web page, say), the panel keeps the last Salesforce tab as the destination.

### Capture

On the **Capture** tab:

- **Capture visible tab** takes a PNG of what the current tab shows.
- **Select a region** puts a drag overlay on the page. Drag a rectangle (Esc cancels), and the panel crops the screenshot to it.

Chrome only lets an extension capture the tab you opened it from. Click the extension button while the page you want is showing. If you need to capture other tabs, the panel offers **Allow capture on any tab**, which asks for optional access to all sites. You can refuse it and nothing else changes.

### Edit

Every image opens in the same editor:

- **Crop:** drag on the preview, or type left, top, width and height.
- **Resize:** type a size, keep proportions, or pick a document preset (logo 512 × 512, banner 1600 × 400, A4 header 2480 × 600, square 1024 × 1024). Choose _stretch_, _fit inside_, or _fill and trim the edges_.
- **Border and corners:** a border width and colour, and a corner radius. Rounded corners stay transparent in the PNG.
- **Undo** (10 steps) and **Download PNG**.

Sizes are limited to 4096 pixels per side.

### Generate

Text-to-image with your own provider. Set it up on the options page (**Settings** in the panel). Two types:

- **OpenAI-compatible images endpoint:** base URL (default `https://api.openai.com/v1/images/generations`), model and key. Works with any service that accepts the same request and returns `data[0].b64_json` or `data[0].url`.
- **Custom HTTP endpoint:** URL, an optional header name and value, a JSON body template, and the response path.
  - In the body template, `{{prompt}}` is replaced with the prompt, escaped for JSON. `{{width}}` and `{{height}}` are the chosen size.
  - The response path reads the image from the JSON response, for example `output.images[0]` or `data[0].b64_json`. The value can be base64, a data URL or an image link.

Pick a size preset and the result is resized to fill it (you can turn that off). Image links in a response need a second permission for that host, which the panel asks for when it happens.

### Make (no AI)

Local images drawn on a canvas, with nothing sent anywhere:

- **Signature:** draw with a mouse, finger or pen, or type your name in a script font. Exports a transparent PNG trimmed to the ink.
- **Text banner:** your org's colour plus one or two lines of text, at any document preset size.
- **QR code:** your own encoder (no third-party code), error correction L, M, Q or H, 64 to 2048 pixels, optional transparent background. Handles up to 2,953 bytes (the standard's limit at level L).
- **Placeholder product image:** a neutral grey box and label, for layout work before real photos exist.

### Save to Salesforce

**Save to Salesforce** uploads the PNG as a `ContentVersion` through the REST API (`/services/data/v68.0/sobjects/ContentVersion`, multipart). When the page is a record, `FirstPublishLocationId` is that record, so the file shows in the record's Files list. Otherwise it goes to **My Files**.

Authentication works like Salesforce Inspector: the extension reads the `sid` session cookie for your My Domain and calls the API on `https://<mydomain>.my.salesforce.com`. It is the same access you already have in the browser. No connected app or login is needed. Your user needs to be able to create Files and have API access.

### Use the image in a template

After saving, the panel shows two snippets with a **Copy** button each:

```html
<img
  src="/sfc/servlet.shepherd/version/download/068xx0000000001AAA"
  alt="Logo"
/>
```

```
{{image "068xx0000000001AAA"}}
```

The second is the Open Documents merge tag. It takes a ContentVersion Id and embeds the image in the PDF. See [contracts.md](contracts.md#template-language).

### History

The **History** tab lists the last 20 images you saved: file name, time, size, destination, and copy buttons for both snippets. Only metadata is kept (see Privacy). **Clear history** empties it.

## Permissions

| Permission                                                                                       | Why                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `https://*.my.salesforce.com/*`, `https://*.lightning.force.com/*`, `https://*.salesforce.com/*` | Read the tab's URL for the org and record, call the REST API, read the page's brand colour. These are the only sites the extension can read without asking. |
| `cookies`                                                                                        | Read the `sid` session cookie for your My Domain so the upload is authenticated.                                                                            |
| `activeTab`                                                                                      | Lets Chrome capture the tab you opened the extension on.                                                                                                    |
| `scripting`                                                                                      | Inject the region selector when you ask for it, and read the brand colour from the Salesforce page. Nothing is injected otherwise.                          |
| `storage`                                                                                        | Keep your provider settings and the last 20 saved images in `chrome.storage.local`.                                                                         |
| `sidePanel`                                                                                      | Show the UI as a side panel. Where it isn't available the panel opens as a popup.                                                                           |
| `clipboardWrite`                                                                                 | The **Copy** buttons.                                                                                                                                       |
| Optional: the host of your image endpoint                                                        | Asked for when you save a provider on the options page, for that one host only. Without it the browser blocks the call.                                     |
| Optional: the host of an image link                                                              | Asked for when your provider returns a link instead of image data, for that one host.                                                                       |
| Optional: all sites (`<all_urls>`)                                                               | Only if you click **Allow capture on any tab**. Never requested otherwise.                                                                                  |

The extension does not use `tabs`, `history`, `webRequest` or any always-on content script.

## Privacy

What leaves your browser, and where it goes:

| Data                                         | Goes to                                               | When                                                    |
| -------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------- |
| The image you save, its file name, record Id | `https://<your-mydomain>.my.salesforce.com`, your org | You click **Save to Salesforce**                        |
| Your `sid` session cookie                    | The same host, as the `Authorization` header          | On save, and when reading the record name for the label |
| Your prompt and size (and your key)          | The endpoint you configured, and nowhere else         | You click **Generate**                                  |
| An image link returned by your provider      | The host in that link (fetched without cookies)       | After **Generate**, if the provider returned a link     |

Nothing else is sent. There is no telemetry, no analytics, no remote code and no server run by the project.

Stored in `chrome.storage.local` on this browser only:

- **Provider settings, including the API key or header value.** Never put in `chrome.storage.sync`, so Chrome doesn't copy them to other devices. Removed with **Remove provider and key** on the options page.
- **History:** for each saved image, the ContentVersion Id, file name, time, org host, record Id and name, and pixel and byte sizes. No image data and no session cookie.

The `sid` cookie is read when needed and kept in memory only. It is never written to storage or logs. Images you make, crop or capture stay in the panel's memory until you save, download or close it.

If an org has locked down API access for your user (for example, no **API Enabled** permission), the upload fails with the Salesforce error message. The extension doesn't try another way in.

## Limits

- Chrome and Edge 116 or later. Firefox and Safari aren't supported.
- Capture works on regular web pages. Chrome blocks it on `chrome://` pages and the Web Store.
- Image generation depends on your provider's response shape. Use the custom endpoint with a response path for anything that isn't OpenAI-compatible.
- Signature drawing needs a pointer. Typing a name is the keyboard alternative.

## Develop and test

No dependencies are needed:

```sh
node --test "extension/test/*.test.mjs"
```

The tests cover host mapping, record Id parsing, the multipart body, response-path extraction, provider requests, geometry, colour handling, history limits and the QR encoder. The QR tests decode what the encoder produces (finder patterns, format and version bits, Reed-Solomon syndromes, every version and error correction level) with a separate minimal decoder. A further package test checks that the pages have no inline scripts and that the manifest asks only for Salesforce hosts up front.

To regenerate the icons: `node extension/tools/make-icons.mjs`.

## Verified against a real org

Besides the unit tests and the mocked-page smoke test, the extension was run against a real Salesforce scratch org (Developer Edition, API v68.0). Chromium (full headless mode) loaded it unpacked, a Playwright script logged in without exposing the session, and the side panel page was opened in a tab with the org's Account record page as its context. Results:

| Check                                                                                                                                      | Result                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Detects the org's My Domain (`*.scratch.my.salesforce.com` from a `*.scratch.lightning.force.com` tab)                                     | Pass                                                                                                    |
| Detects the record and shows its name, `Name (Account)`                                                                                    | Pass                                                                                                    |
| Make a QR code, **Save to Salesforce**                                                                                                     | Pass. 9.3 KB PNG saved to the record.                                                                   |
| **Capture visible tab**, **Save to Salesforce**                                                                                            | Pass. 1280 × 900 PNG, about 145 KB, saved to the record.                                                |
| SOQL: both `ContentVersion` rows exist (`PathOnClient` ends `.png`, size matches) and each file has a `ContentDocumentLink` to the Account | Pass                                                                                                    |
| Snippet `<img src="/sfc/servlet.shepherd/version/download/<id>">`                                                                          | Pass. HTTP 200, `image/png`, PNG signature, decodes to 512 × 512 in an `<img>` on the My Domain origin. |
| No `sid` cookie, then **Save**                                                                                                             | Pass. Shows "No Salesforce session found for \<host\>. Log in to the org in a tab, then try again."     |
| Rejected (expired) `sid`, then **Save**                                                                                                    | Pass. Shows "Salesforce rejected the session (401). Log in to the org in a tab and try again."          |
| Console errors in the panel                                                                                                                | None, apart from the browser's own log line for the intended 401                                        |

Two points to know:

- **Capture needs `activeTab`.** Chrome grants it when you click the toolbar button. A headless run can't click it, so the capture check used a test-only copy of the extension with `<all_urls>` added. With the shipped manifest and no toolbar click, the panel shows its explanation and the **Allow capture on any tab** button. That path was also seen working against the real org.
- **The snippet URL is relative on purpose.** It resolves on the org's own domain, which is where a rendered template runs. A `fetch()` of it from a Lightning page fails because the servlet redirects to the files host, which sends no CORS headers. An `<img>` is unaffected.

The checks ran in the scratch org only, which was deleted afterwards. Screenshots from the run are not stored in the repository.
