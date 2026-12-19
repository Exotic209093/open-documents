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

The service listens on `http://127.0.0.1:8080` by default. From a terminal with the same key, `GET /v1/health` should return `200` with `ok`, `version`, `engine`, `image` and `revision` once a worker has loaded Docify.

```sh
curl --fail --silent --show-error \
  -H "Authorization: Bearer ${OD_API_KEYS%%,*}" \
  http://127.0.0.1:8080/v1/health
```

Use `npm test` in `hosted/` after building to run the HTTP, rendering and recovery tests.

## Container image

The renderer is published as one image for `linux/amd64` and `linux/arm64`:

```text
ghcr.io/exotic209093/open-documents-hosted:<version>-<Docify commit>
```

| Tag             | Meaning                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `1.2.0-9829e47` | Service version from `hosted/package.json`, then the Docify engine commit from `vendor/docify/VERSION`. Never moved or reused. |
| `latest`        | The most recent release. Use it to try the renderer, not in production.                                                        |

Pin a version tag in production so every instance runs the same engine, and so you can roll back. The image starts as the non-root `node` user, listens on port 8080 and has a Docker `HEALTHCHECK` that calls `/v1/health` with the first configured key.

Run it with Docker, setting `OD_API_KEYS` first (see [Run locally](#run-locally)):

```sh
docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:8080:8080 -e OD_API_KEYS -e OD_WORKERS=2 \
  ghcr.io/exotic209093/open-documents-hosted:1.2.0-9829e47
```

Or with Compose from the repository root: `docker compose -f hosted/docker-compose.example.yml up`. The Compose example pulls the pinned image, or builds it from source if it can't be pulled, publishes port 8080 to host loopback only and runs with a read-only filesystem. On a server, put a TLS-terminating proxy in front, or use one of the [managed platforms](#deploy) below.

`GET /v1/health` reports what is running:

```json
{
  "ok": true,
  "version": "1.2.0",
  "engine": "docify 9829e47",
  "image": "1.2.0-9829e47",
  "revision": "<source commit>",
  "features": ["charts"]
}
```

`image` is the image tag of this build. `revision` is the repository commit the published image was built from, or `null` for an image or checkout built without it. `features` lists what this version can do that older ones can't; Salesforce reads it before sending charts (see [Charts](#charts)). **Test connection** (Home, **Settings**, **Rendering**) shows `version` and `engine`.

### Upgrade and roll back

1. Read the changes between your tag and the new one. A new Docify commit can change layout slightly, so plan to compare a few real documents.
2. Deploy the new tag next to the old one (a new revision, a second container or a staging service) with the same `OD_API_KEYS`.
3. Check `GET /v1/health` on it: `image` must show the new tag.
4. Point the Named Credential at it, or move traffic to it, and run **Test connection** (Home, **Settings**, **Rendering**). Generate a few documents from a Flow and compare them with the previous version.
5. Remove the old version. To roll back, deploy the previous tag again: tags never change, so you get exactly the earlier build.

### Build from source

Build from the repository root, because the image extracts the engine and fonts from the Salesforce static resources:

```sh
docker build -f hosted/Dockerfile -t open-documents-hosted:local .
OD_IMAGE=open-documents-hosted:local docker compose -f hosted/docker-compose.example.yml up
```

Or let Compose build it: `docker compose -f hosted/docker-compose.example.yml up --build`. Without `OD_IMAGE`, Compose tags that local build with the pinned release name, so set `OD_IMAGE` when your working tree differs from the release.

The Node base image is pinned in the Dockerfile's `NODE_IMAGE` argument. Pass `--build-arg OD_REVISION=$(git rev-parse HEAD)` to report the commit in `/v1/health`.

### Licences

The service code is Apache-2.0 (`/app/LICENSE`). The Docify engine in the image (`/app/engine/docify_wasm_bg.wasm` and `docifyGlue.mjs`) is not: it is under the Docify Binary Licence in `/app/engine/LICENSE.txt`, the same text as [`vendor/docify/LICENSE`](../vendor/docify/LICENSE). Read it before you redistribute the image. The fonts keep their own licences, also in `/app/engine/` (SIL Open Font License 1.1 and the DejaVu font licence). The image's `org.opencontainers.image.licenses` label lists all of these.

### Publish a release (maintainers)

GitHub Actions can't run on this account, so releases are built locally with `hosted/scripts/publish-image.mjs`. It needs Docker with Buildx and a builder that can produce both platforms, for example `docker buildx create --name od-multiarch --driver docker-container --use`. Docker Desktop includes the emulator for the other platform; on Linux, install it with `docker run --privileged --rm tonistiigi/binfmt --install arm64,amd64`.

1. Raise `version` in `hosted/package.json` (`npm version <x.y.z> --no-git-tag-version` in `hosted/`) whenever anything in the image changes: service code, Docify engine or fonts. Update the default tag in `hosted/docker-compose.example.yml` and in this guide to match; `npm test` checks the Compose file. Merge to `main`.
2. From a clean checkout of that commit, run `node hosted/scripts/publish-image.mjs`. It builds both platforms with the version and commit labels, then loads the local platform as `ghcr.io/exotic209093/open-documents-hosted:<tag>` and `:latest`. Nothing is pushed. Add `--dry-run` to print the commands only, or `--repository <name>` (or `OD_IMAGE_REPOSITORY`) to build for another registry.
3. Run the loaded image with a test key and check `GET /v1/health` shows the new `image` and `engine`, and that a render with Chinese, Japanese or Korean text works.
4. Sign in with `docker login ghcr.io` (a token with `write:packages`) and run the script again with `--push`. It refuses to push when tracked files have local changes or when there are untracked files in the paths the image is built from, and it refuses to overwrite a tag that is already published.
5. The first time, set the package's visibility to **Public** in GitHub's package settings, so it can be pulled without signing in.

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
| `OD_MAX_PAGES`           | `2000`                      | Most pages one document may have.                                                                                                  |
| `OD_MAX_DOM_NODES`       | `1000000`                   | Most HTML elements and text nodes one document may have, header and footer included.                                               |
| `OD_MAX_IMAGE_PIXELS`    | `50000000`                  | Most decoded image pixels in one document, all images together. 50 million pixels take about 200 MiB of a worker's memory.         |

**Render budget.** `OD_MAX_PAGES`, `OD_MAX_DOM_NODES` and `OD_MAX_IMAGE_PIXELS` stop one request from using up a worker's memory before `OD_RENDER_TIMEOUT_MS` replaces the worker. A small, highly compressed image can decode to hundreds of megabytes, and a repeated table can grow to thousands of pages. A document over a limit gets `422` with an error that names the limit and the numbers, for example `The document is too large to render: 2,001 pages, over the limit of 2,000. Raise OD_MAX_PAGES on the service to allow more.` The worker carries on with the next request. The defaults are well above measured documents: the 5,000-line benchmark quote is 359 pages, and a 5,000-row table is about 65,000 DOM nodes (13 a row). The limits apply to `/v1/convert` too.

`POST /v1/render` accepts JSON with `html`, `pageSize`, `orientation`, `marginMm`, `fileName`, `format` and an optional `watermark`. Omit `format` for PDF. Set `format` to `docx` for a Word file. The bundled Docify `9829e47` supports both formats. The service returns `501` for a DOCX request if the engine build has no DOCX export. Salesforce uses `fileName` when saving the returned bytes.

`POST /v1/convert` turns a filled Word file into a PDF without a browser. Send JSON with `docxBase64` (the `.docx` bytes as Base64) and an optional `fileName`. The service imports the file as written, keeps its page size, orientation, headers, footers, page numbers and embedded pictures, and lays it out with the same engine and fonts as `/v1/render`. Linked pictures are never downloaded, whatever `OD_ALLOW_REMOTE_IMAGES` says. The layout is Docify's, so line breaks, fonts and page counts can differ from Word. A body that is not a Word package returns `400`, and an engine build without the Word importer returns `501`. Authentication, the rate limit, `OD_MAX_BODY_BYTES` (which counts the Base64 text) and the worker pool are shared with `/v1/render`.

`watermark` (at most 50 characters, for example `DRAFT`) is drawn diagonally across every page, in PDF and DOCX output, and the response then carries `X-Watermark: applied`. Salesforce warns when a watermark was asked for and that header is missing, which happens with service versions from before watermarks.

### Charts

From version 1.2.0 the service draws `{{chart}}` charts. Each inline `svg.od-chart-svg` is drawn to a PNG at twice its size with [resvg](https://github.com/linebender/resvg) (`@resvg/resvg-wasm`, MPL-2.0), labels in DejaVu Sans, and placed as an image with the chart's description as alt text, as the in-browser renderer does. A chart that can't be drawn shows its data table instead, and `X-Warnings` says so. Salesforce sends charts as SVG only when `GET /v1/health` lists `charts` in `features`; for older versions, or when health can't be read, it sends the tables and warns.

The response includes `X-Page-Count` and `X-Render-Ms`. When images are skipped or a chart can't be drawn, `X-Warnings` says why. Errors return JSON with an `error` field. Rate limiting returns `429` with `Retry-After` in seconds. A full queue returns `503`, and a render deadline returns `504`.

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

## Sizing

Each worker is an independent WebAssembly instance with its own copy of the engine and fonts. WebAssembly memory grows to fit the largest document a worker has rendered and is never given back, so size for the largest document you expect, not the average.

Measured with `npm run bench:memory` in `hosted/` on 14 December 2026: Windows 11, Node 24.19.0, Intel Core Ultra X7 358H, 32 GB RAM, Docify `9829e47`. Each case is a fresh process that renders the benchmark quote (with a running header and footer) on every worker at once, three times. Peak is the process's peak resident memory.

| Quote rows | Pages | Workers | Idle (MiB) | Peak (MiB) |
| ---------: | ----: | ------: | ---------: | ---------: |
|      1,000 |    44 |       1 |        146 |        212 |
|      1,000 |    44 |       2 |        196 |        277 |
|      1,000 |    44 |       4 |        268 |        385 |
|      5,000 |   218 |       1 |        143 |        276 |
|      5,000 |   218 |       2 |        184 |        483 |
|      5,000 |   218 |       4 |        280 |        810 |

Idle memory is about 90 MiB for the process plus about 50 MiB per worker (the engine, the Latin fonts and 4.3 MiB of Chinese, Japanese and Korean fonts). At peak, a worker needs about 60 MiB more for a 44-page document and about 200 MiB more for a 218-page one.

Sizing rule:

- **CPU:** one vCPU per worker. Always set `OD_WORKERS` in a container, because the default (the logical CPU count Node sees) can be the host's rather than the container's limit.
- **Memory:** 100 MiB, plus per worker 110 MiB for documents up to about 50 pages or 250 MiB for documents up to about 220 pages. Add 25% headroom. For example, two workers rendering 200-page statements need (100 + 2 × 250) × 1.25 = 750 MiB, so 1 GiB.
- **Concurrency:** each instance accepts `OD_WORKERS` + `OD_MAX_QUEUE` requests at once (three times the worker count by default) and answers `503` beyond that. Set the platform's per-instance request limit to that number, so it starts another instance instead.

## Deploy

Every recipe below follows the same pattern:

- Run a pinned image tag. Some platforms pull only from their own registry; copy the image there first with `docker buildx imagetools create`, which copies both platforms without pulling them.
- Store `OD_API_KEYS` as a platform secret and expose it to the container as the `OD_API_KEYS` environment variable. Never put a key in an image, a repository or a command you save.
- Serve HTTPS on the platform's endpoint. The container itself speaks plain HTTP on port 8080.
- Keep at least one instance running, so a Flow never waits for a cold start, and allow requests of at least 120 seconds (the longest Salesforce callout).
- Use TCP probes, or the image's `HEALTHCHECK` command where the platform runs it. An HTTP probe without the Bearer key gets `401`.
- Set CPU, memory and `OD_WORKERS` from [Sizing](#sizing). The examples use two workers and 2 vCPU, with 1 to 4 GiB of memory depending on the platform's fixed sizes.

The **Named Credential URL** is the service's HTTPS base URL with no path, such as `https://od-renderer-abc123-nw.a.run.app`. Open Documents adds `/v1/render` and `/v1/health` itself.

Create a key in your shell for the commands below, and keep it for the External Credential:

```sh
TAG=1.2.0-9829e47
OD_API_KEYS="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
```

| Recipe               | Followed end to end with **Test connection** |
| -------------------- | -------------------------------------------- |
| Google Cloud Run     | Not yet                                      |
| Azure Container Apps | Not yet                                      |
| AWS App Runner       | Not yet                                      |

When you follow a recipe end to end and **Test connection** (Home, **Settings**, **Rendering**) succeeds, record the platform and date in this table.

### Google Cloud Run

Cloud Run pulls from Artifact Registry, so copy the image there first.

```sh
PROJECT=my-project
REGION=europe-west2
IMAGE=$REGION-docker.pkg.dev/$PROJECT/open-documents/open-documents-hosted:$TAG

gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com --project=$PROJECT
gcloud artifacts repositories create open-documents --repository-format=docker --location=$REGION --project=$PROJECT
gcloud auth configure-docker $REGION-docker.pkg.dev
docker buildx imagetools create --tag $IMAGE ghcr.io/exotic209093/open-documents-hosted:$TAG

printf %s "$OD_API_KEYS" | gcloud secrets create od-api-keys --data-file=- --project=$PROJECT
gcloud secrets add-iam-policy-binding od-api-keys --project=$PROJECT \
  --member="serviceAccount:$(gcloud projects describe $PROJECT --format='value(projectNumber)')-compute@developer.gserviceaccount.com" \
  --role=roles/secretmanager.secretAccessor

gcloud run deploy od-renderer --project=$PROJECT --region=$REGION --image=$IMAGE \
  --port=8080 --allow-unauthenticated \
  --set-secrets=OD_API_KEYS=od-api-keys:latest --set-env-vars=OD_WORKERS=2 \
  --cpu=2 --memory=1Gi --concurrency=6 --timeout=120 \
  --min-instances=1 --max-instances=4 --cpu-boost

gcloud run services describe od-renderer --project=$PROJECT --region=$REGION --format='value(status.url)'
```

The last command prints the Named Credential URL. `--allow-unauthenticated` lets Salesforce reach the service, because a Named Credential cannot present a Google identity token; the renderer's own Bearer keys authenticate every request. If an organisation policy blocks public services, ask your Google Cloud administrator for an exception for this service. Cloud Run's default startup probe is a TCP check on the port. The service runs as the default compute service account; use a dedicated one with `--service-account` if your project requires it.

### Azure Container Apps

Container Apps can pull the public image from GitHub directly.

```sh
GROUP=od-renderer
LOCATION=uksouth

az group create --name $GROUP --location $LOCATION
az containerapp env create --name od-env --resource-group $GROUP --location $LOCATION
az containerapp create --name od-renderer --resource-group $GROUP --environment od-env \
  --image ghcr.io/exotic209093/open-documents-hosted:$TAG \
  --ingress external --target-port 8080 --transport http \
  --secrets "od-api-keys=$OD_API_KEYS" \
  --env-vars OD_API_KEYS=secretref:od-api-keys OD_WORKERS=2 \
  --cpu 2.0 --memory 4.0Gi \
  --min-replicas 1 --max-replicas 4 \
  --scale-rule-name http --scale-rule-type http --scale-rule-http-concurrency 6

az containerapp show --name od-renderer --resource-group $GROUP --query properties.configuration.ingress.fqdn --output tsv
```

Prefix the printed host name with `https://` for the Named Credential URL. External ingress serves HTTPS with a managed certificate and redirects HTTP. On the Consumption plan, CPU and memory come in fixed pairs (2 vCPU with 4 GiB). For production, keep the key in Azure Key Vault and reference it from the Container Apps secret.

### AWS App Runner

App Runner pulls from Amazon ECR, so copy the image there first. It needs an access role that can read ECR (`od-renderer-ecr-access` below, with the managed policy `AWSAppRunnerServicePolicyForECRAccess`) and an instance role that can read the secret (`od-renderer-instance`, allowed `secretsmanager:GetSecretValue` on it).

```sh
REGION=eu-west-2
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
REPO=$ACCOUNT.dkr.ecr.$REGION.amazonaws.com/open-documents-hosted

aws ecr create-repository --repository-name open-documents-hosted --region $REGION
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $ACCOUNT.dkr.ecr.$REGION.amazonaws.com
docker buildx imagetools create --tag $REPO:$TAG ghcr.io/exotic209093/open-documents-hosted:$TAG

SECRET=$(aws secretsmanager create-secret --name od-api-keys --secret-string "$OD_API_KEYS" \
  --region $REGION --query ARN --output text)
SCALING=$(aws apprunner create-auto-scaling-configuration --auto-scaling-configuration-name od-renderer \
  --max-concurrency 6 --min-size 1 --max-size 4 --region $REGION \
  --query AutoScalingConfiguration.AutoScalingConfigurationArn --output text)

aws apprunner create-service --service-name od-renderer --region $REGION \
  --auto-scaling-configuration-arn $SCALING \
  --health-check-configuration Protocol=TCP \
  --instance-configuration "Cpu=2 vCPU,Memory=4 GB,InstanceRoleArn=arn:aws:iam::$ACCOUNT:role/od-renderer-instance" \
  --source-configuration "{
    \"AuthenticationConfiguration\": { \"AccessRoleArn\": \"arn:aws:iam::$ACCOUNT:role/od-renderer-ecr-access\" },
    \"AutoDeploymentsEnabled\": false,
    \"ImageRepository\": {
      \"ImageIdentifier\": \"$REPO:$TAG\",
      \"ImageRepositoryType\": \"ECR\",
      \"ImageConfiguration\": {
        \"Port\": \"8080\",
        \"RuntimeEnvironmentVariables\": { \"OD_WORKERS\": \"2\" },
        \"RuntimeEnvironmentSecrets\": { \"OD_API_KEYS\": \"$SECRET\" }
      }
    }
  }" \
  --query Service.ServiceUrl --output text
```

Prefix the printed host name with `https://` for the Named Credential URL. App Runner serves HTTPS and has a fixed 120-second request timeout. If App Runner is not available to your account or region, ECS on Fargate behind an Application Load Balancer runs the same image: pass the secret through the task definition's `secrets`, use the image's `HEALTHCHECK` command as the container health check, and terminate HTTPS on the load balancer with an ACM certificate.

## Restrict ingress to Salesforce

The API key is what protects the renderer. Limiting which addresses can reach it is an optional second layer.

Salesforce publishes the outbound IP ranges of Hyperforce instances, by cloud region, at [ip-ranges.salesforce.com/ip-ranges.json](https://ip-ranges.salesforce.com/ip-ranges.json). Find your org's instance under **Setup > Company Information**, look up its region on [Salesforce Trust](https://status.salesforce.com), and allow that region's `ip_prefix` entries. For example, for an org in AWS `eu-west-2`:

```sh
curl -s https://ip-ranges.salesforce.com/ip-ranges.json \
  | jq -r '.prefixes[] | select(.region == "eu-west-2") | .ip_prefix[]'
```

These ranges are shared by every Salesforce customer in the region, so they never replace the key. They also change, for example when an org moves instance. Review them regularly (the file has a `createDate`), and run **Test connection** after each change.

| Platform                   | How to allow only those ranges                                                                                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Cloud Run           | Not on the service itself. Put an external Application Load Balancer with a Cloud Armor allow list in front, and deploy with `--ingress=internal-and-cloud-load-balancing`.       |
| Azure Container Apps       | Ingress IP restrictions: `az containerapp ingress access-restriction set --rule-name salesforce-1 --ip-address <CIDR> --action Allow` for each range. Other addresses are denied. |
| AWS App Runner             | Associate an AWS WAF web ACL that allows an IP set of the ranges and blocks everything else.                                                                                      |
| ECS on Fargate, own server | Allow the ranges in the load balancer's security group, or in the firewall in front of the reverse proxy.                                                                         |

## Rotate API keys

`OD_API_KEYS` accepts several comma-separated keys and accepts all of them at once, so you can rotate without downtime. Rotate at least once a year, whenever someone who knew a key leaves, and at once if a key may have leaked.

1. **Add the new key.** Generate it as in [Run locally](#run-locally), set the secret to `<old key>,<new key>`, and make the running instances read it (see the table below). Both keys now work.
2. **Update Salesforce.** In Setup, open **Named Credentials**, then **External Credentials**, the renderer's credential (such as `OD_Renderer_Auth`) and its named principal. Replace the `ApiKey` authentication parameter with the new key.
3. **Check it.** Run **Test connection** (Home, **Settings**, **Rendering**), then generate one document from a Flow. The renderer's request log records the position of the key each request used (`keyId`: `key-1` is the first key in the list, `key-2` the second). Wait until no requests use the old key's position.
4. **Remove the old key.** Set the secret to the new key alone, make the instances read it, and run **Test connection** again.

Give each Salesforce org its own key, so you can rotate or revoke one org without touching another. Removing a key shifts the positions of the keys after it, so compare `keyId` values only within one deployment.

How each platform picks up a changed secret (`KEYS` holds the new comma-separated value):

| Platform             | Change the secret                                                                                     | Make instances read it                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Google Cloud Run     | `printf %s "$KEYS" \| gcloud secrets versions add od-api-keys --data-file=-`                          | `gcloud run services update od-renderer --region=$REGION --update-secrets=OD_API_KEYS=od-api-keys:latest` (new revision) |
| Azure Container Apps | `az containerapp secret set --name od-renderer --resource-group $GROUP --secrets "od-api-keys=$KEYS"` | `az containerapp revision restart --name od-renderer --resource-group $GROUP --revision <name>` for the active revision  |
| AWS App Runner       | `aws secretsmanager put-secret-value --secret-id od-api-keys --secret-string "$KEYS"`                 | `aws apprunner start-deployment --service-arn <service ARN>`                                                             |
| Docker or Compose    | Change `OD_API_KEYS` in the environment or secret file                                                | Recreate the container, for example `docker compose up -d`                                                               |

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
