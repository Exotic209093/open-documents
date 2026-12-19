# Hosted renderer

Open Documents uses the hosted renderer for Flow, batch, Agentforce and API generation when you want the same Docify engine used by the browser. Salesforce merges record data into HTML, sends the result to the renderer, and saves the returned document as a Salesforce File. The renderer uses the engine and fonts shipped in the Salesforce static resources.

## Run locally

From the repository root, install dependencies and extract the bundled engine with Node.js 24. Keep the API key in your environment or secret manager.

```sh
cd hosted
npm ci
npm run build
export OD_API_KEYS="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
npm start
```

With PowerShell, set the key with `$env:OD_API_KEYS = node -p "require('node:crypto').randomBytes(32).toString('hex')"` before running `npm start`. Keep the same key for the probe and for the Salesforce External Credential. Rebuild after updating the Docify static resources or bindings.

The service listens on `http://127.0.0.1:8080` by default. From a terminal with the same key, `GET /v1/health` should return `200` with `ok`, `version` and `engine` once a worker has loaded Docify.

```sh
curl --fail --silent --show-error \
  -H "Authorization: Bearer ${OD_API_KEYS%%,*}" \
  http://127.0.0.1:8080/v1/health
```

Use `npm test` in `hosted/` after building to run the HTTP, rendering and recovery tests.

## Run with Docker

Run from the repository root. Set `OD_API_KEYS` in the environment before starting Compose.

```sh
docker compose -f hosted/docker-compose.example.yml up --build
```

To build the image separately, use `docker build -f hosted/Dockerfile -t open-documents-hosted .`. The build uses the repository root as its context so it can extract the Salesforce static resources. The runtime starts as a non-root user and runs with a read-only filesystem in the Compose example. The container listens on port 8080 and the example publishes it to host loopback. For production, have your reverse proxy terminate TLS and forward traffic to the renderer.

## Configuration

| Variable                 | Default                     | Purpose                                                                                                                            |
| ------------------------ | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `OD_API_KEYS`            | Required                    | Comma-separated Bearer tokens. Use a different key for each Salesforce org.                                                        |
| `OD_HOST`                | `127.0.0.1`                 | HTTP bind address. The container sets `0.0.0.0`.                                                                                   |
| `OD_PORT`                | `8080`                      | HTTP port.                                                                                                                         |
| `OD_WORKERS`             | Available logical CPU count | Number of rendering workers and independent WASM instances. The Compose example starts two.                                        |
| `OD_RATE_PER_MINUTE`     | `120`                       | Per-key render requests per minute. The token bucket starts full and refills continuously. Authenticated health probes are exempt. |
| `OD_MAX_BODY_BYTES`      | `10485760`                  | Maximum JSON request body in bytes, including HTML and inline images.                                                              |
| `OD_MAX_QUEUE`           | Twice the worker count      | Maximum queued renders. The number of active and queued requests also bounds admission while reading bodies.                       |
| `OD_RENDER_TIMEOUT_MS`   | `60000`                     | Time from entering the render queue to completion. A worker executing a timed-out job is terminated and replaced.                  |
| `OD_ALLOW_REMOTE_IMAGES` | `false`                     | Enable public HTTPS image downloads.                                                                                               |

`POST /v1/render` accepts JSON with `html`, `pageSize`, `orientation`, `marginMm`, `fileName`, `format` and an optional `watermark`. Omit `format` for PDF. Set `format` to `docx` for a Word file. The bundled Docify `9829e47` supports both formats. The service returns `501` for a DOCX request if the engine build has no DOCX export. Salesforce uses `fileName` when saving the returned bytes.

`POST /v1/convert` turns a filled Word file into a PDF without a browser. Send JSON with `docxBase64` (the `.docx` bytes as Base64) and an optional `fileName`. The service imports the file as written, keeps its page size, orientation, headers, footers, page numbers and embedded pictures, and lays it out with the same engine and fonts as `/v1/render`. Linked pictures are never downloaded, whatever `OD_ALLOW_REMOTE_IMAGES` says. The layout is Docify's, so line breaks, fonts and page counts can differ from Word. A body that is not a Word package returns `400`, and an engine build without the Word importer returns `501`. Authentication, the rate limit, `OD_MAX_BODY_BYTES` (which counts the Base64 text) and the worker pool are shared with `/v1/render`.

`watermark` (at most 50 characters, for example `DRAFT`) is drawn diagonally across every page, in PDF and DOCX output, and the response then carries `X-Watermark: applied`. Salesforce warns when a watermark was asked for and that header is missing, which happens with service versions from before watermarks.

The response includes `X-Page-Count` and `X-Render-Ms`. When images are skipped, `X-Warnings` counts them by reason. Errors return JSON with an `error` field. Rate limiting returns `429` with `Retry-After` in seconds. A full queue returns `503`, and a render deadline returns `504`.

## Connect Salesforce

1. In Setup under **Named Credentials**, create a **Custom** External Credential with an API name such as `OD_Renderer_Auth`. Create a named principal and add an authentication parameter named `ApiKey` containing the renderer key.
2. Add a custom header named `Authorization` to the External Credential. Set its value to the formula below, substituting your External Credential's API name if it differs. [Salesforce guide to API keys in custom headers](https://help.salesforce.com/s/articleView?id=sf.nc_custom_headers_and_api_keys.htm&language=en_US&type=5)

   ```text
   {!'Bearer ' & $Credential.OD_Renderer_Auth.ApiKey}
   ```

3. Create a Named Credential such as `OD_Renderer` with the base HTTPS URL of the renderer and select the External Credential. Enable it for callouts, clear **Generate Authorization Header**, and enable **Allow Formulas in HTTP Header**. The Named Credential supplies the authorized endpoint, so no separate Remote Site Setting is needed. [Salesforce Named Credential callout options](https://developer.salesforce.com/docs/platform/apex-dev/references/apex-dev/apex-callouts-named-credentials-custom-headers-bodies.html)
4. Grant access to the External Credential principal in a permission set and assign it to the users and automation identities that make the callout. [Salesforce guide to granting principal access](https://help.salesforce.com/s/articleView?id=sf.nc_enable_ext_cred_principal.htm&language=en_US&type=5)
5. Edit the **Default** record in **Document Settings** (`Document_Settings__mdt`). Select **Hosted Renderer Enabled** (`Hosted_Renderer_Enabled__c`) and enter the Named Credential's API name in **Named Credential** (`Named_Credential__c`). **Warn On Native Fallback** (`Warn_On_Native_Fallback__c`) controls warnings when Open Documents falls back to its native renderer.

## Busy answers and retries

Salesforce treats `429`, `503` and `504` as temporary. The generation is saved as **Queued**, no more hosted callouts are made in that transaction, and the `ODGenerationJob` background job tries again after `Retry-After` (whole seconds, rounded up to minutes; 1 minute without the header; at most 10). `Document_Generation__c.Attempts__c` counts the busy answers, and the fifth one marks the generation **Failed**. Any other error status fails the generation at once. A batch larger than `OD_RATE_PER_MINUTE` per minute therefore finishes in the background instead of leaving Failed rows. Developer Edition and trial orgs allow only five chained background jobs, so a very large batch at a low rate can still fail there.

In background Apex (batch, queueable), Salesforce may itself hold a `429` callout until `Retry-After` and try once more, which can take up to a minute inside one callout. A transaction has 120 seconds of callouts in total, so after 60 seconds of hosted callouts the remaining documents are Queued for the background job instead of failing.

Salesforce also refuses callouts after uncommitted record changes (an after-save Flow, a trigger). Those hosted requests are Queued and rendered by the background job straight away.

## Data handling

The service processes merged HTML, images and documents in memory. It never writes document content to disk. Each HTTP request emits a JSON log entry with the method, route, status, elapsed milliseconds, response byte count and key position. HTML, document bytes, image URLs and API keys stay out of the logs. Rate limits and queues are held in memory per instance.

Inline data URIs work without Salesforce authentication. Open Documents inlines images from Salesforce Files as data URIs in Apex before the callout (PNG, JPEG, GIF and BMP, up to 20 per document, read with the running user's access), so they reach the service inside the request body and count towards `OD_MAX_BODY_BYTES`. Salesforce keeps the request under the default 10 MiB and the Apex callout limit (6 MB synchronous, 12 MB in the background) and adds a warning for every Files image it leaves out. The renderer skips any other Salesforce-relative images and includes a warning. When remote images are enabled, the service checks DNS results and connects only to vetted public IP addresses over HTTPS. Redirects are rejected. Each document can attempt up to 16 downloads in a shared eight-second window, with a 2 MiB limit per image and an 8 MiB combined limit.

## Benchmark

From `hosted/`, run `npm run bench` after building. The benchmark generates quotes with 1, 25, 200 and 1,000 line items and running page headers and footers. It measures a direct sequential baseline and HTTP requests at concurrency 1, 4 and 8. Each case is warmed before measurement. The HTTP latency includes sending JSON and receiving the full PDF on loopback. Throughput is completed documents divided by elapsed wall-clock time. It ends with one Word file (a letter with a 200-row table, built in the script) converted directly and through `POST /v1/convert`. Set `OD_WORKERS` or `OD_BENCH_RUNS` to override the benchmark defaults of four workers and 64 measured documents per case.

Measured on Windows with Node 24.19.0, an AMD Ryzen 7 9800X3D, four workers, Docify `9829e47` and 64 measured documents per case. These are local rendering figures. Salesforce callout, merge and Files limits are separate.

| Quote rows | Pages | Mode              | p50 (ms) | p95 (ms) | Documents/min |
| ---------: | ----: | ----------------- | -------: | -------: | ------------: |
|          1 |     1 | Direct sequential |      2.3 |      3.1 |        24,537 |
|          1 |     1 | HTTP ×1           |      2.5 |      4.1 |        20,157 |
|          1 |     1 | HTTP ×4           |      3.4 |      4.3 |        69,739 |
|          1 |     1 | HTTP ×8           |      4.3 |     18.0 |        77,775 |
|         25 |     2 | Direct sequential |      2.8 |      3.2 |        20,844 |
|         25 |     2 | HTTP ×1           |     15.4 |     16.7 |         4,036 |
|         25 |     2 | HTTP ×4           |      5.2 |     15.2 |        37,864 |
|         25 |     2 | HTTP ×8           |      6.9 |     13.2 |        60,171 |
|        200 |     9 | Direct sequential |     13.8 |     18.0 |         4,211 |
|        200 |     9 | HTTP ×1           |     29.4 |     34.4 |         2,201 |
|        200 |     9 | HTTP ×4           |     23.1 |     29.4 |        10,039 |
|        200 |     9 | HTTP ×8           |     38.4 |     48.5 |        11,619 |
|      1,000 |    44 | Direct sequential |     71.0 |     93.2 |           802 |
|      1,000 |    44 | HTTP ×1           |     80.7 |     93.0 |           742 |
|      1,000 |    44 | HTTP ×4           |     98.8 |    114.7 |         2,358 |
|      1,000 |    44 | HTTP ×8           |    184.9 |    201.6 |         2,537 |
