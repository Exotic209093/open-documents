// Pure helpers for talking to Salesforce. No DOM, no chrome.* here, so they run under `node --test`.

export const API_VERSION = "v68.0";

const ID_RE = /^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/;

/** True for a 15 or 18 character Salesforce Id. */
export function isSalesforceId(value) {
  return typeof value === "string" && ID_RE.test(value);
}

/**
 * Map any Salesforce UI host to the My Domain host that serves the REST API.
 *   x.lightning.force.com                  -> x.my.salesforce.com
 *   x--sbx.sandbox.lightning.force.com     -> x--sbx.sandbox.my.salesforce.com
 *   x.my.salesforce.com                    -> x.my.salesforce.com
 * Returns null for hosts that are not Salesforce org hosts.
 */
export function toMyDomainHost(host) {
  if (typeof host !== "string") return null;
  const h = host.trim().toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(h)) return null;
  if (h.endsWith(".lightning.force.com")) {
    const base = h.slice(0, -".lightning.force.com".length);
    return base ? `${base}.my.salesforce.com` : null;
  }
  if (h.endsWith(".my.salesforce.com")) {
    return h.length > ".my.salesforce.com".length ? h : null;
  }
  return null;
}

/** True when the host is a Salesforce org host this extension understands. */
export function isSalesforceHost(host) {
  return toMyDomainHost(host) !== null;
}

/**
 * Read org context from a tab URL.
 * Returns { host, myDomainHost, recordId, objectApiName } or null when the URL is not a Salesforce org page.
 * recordId and objectApiName are null when the page is not a record page.
 *   /lightning/r/<Object>/<Id>/view
 *   /lightning/r/<Id>/view
 */
export function parseSalesforceUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const myDomainHost = toMyDomainHost(u.hostname);
  if (!myDomainHost) return null;
  const { recordId, objectApiName } = parseRecordPath(u.pathname);
  return {
    host: u.hostname.toLowerCase(),
    myDomainHost,
    recordId,
    objectApiName
  };
}

/** Parse the record Id (and object) out of a Lightning path. */
export function parseRecordPath(pathname) {
  const empty = { recordId: null, objectApiName: null };
  if (typeof pathname !== "string") return empty;
  const parts = pathname.split("/").filter(Boolean).map(safeDecode);
  if (parts[0] !== "lightning" || parts[1] !== "r") return empty;
  const a = parts[2];
  const b = parts[3];
  if (isSalesforceId(b) && a && /^[A-Za-z][A-Za-z0-9_]*$/.test(a)) {
    return { recordId: b, objectApiName: a };
  }
  if (isSalesforceId(a)) {
    return { recordId: a, objectApiName: null };
  }
  return empty;
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Choose the session cookie to use as the API bearer token.
 * `cookies` is the result of chrome.cookies.getAll({ name: "sid" }) style lookups.
 * Prefers an exact host match, then a parent domain of the host. Skips empty values.
 */
export function pickSidCookie(cookies, myDomainHost) {
  if (!Array.isArray(cookies)) return null;
  const host = String(myDomainHost || "").toLowerCase();
  const usable = cookies.filter(
    (c) => c && c.name === "sid" && typeof c.value === "string" && c.value
  );
  const strip = (d) =>
    String(d || "")
      .replace(/^\./, "")
      .toLowerCase();
  const exact = usable.find((c) => strip(c.domain) === host);
  if (exact) return exact;
  const parent = usable.find((c) => host.endsWith(`.${strip(c.domain)}`));
  return parent || null;
}

/** Build a safe PathOnClient / file name from a title. */
export function safeFileName(title, ext = "png") {
  const base =
    String(title || "image")
      .replace(/\.[a-z0-9]{2,4}$/i, "")
      .replace(/[^\w\- ]+/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 80) || "image";
  return `${base}.${ext}`;
}

const encoder = new TextEncoder();

/**
 * Build the multipart/form-data body Salesforce expects for a ContentVersion insert.
 * Part 1: JSON `entity_content`, Content-Type application/json, no filename.
 * Part 2: binary `VersionData` with a filename.
 * Returns { body: Uint8Array, contentType }.
 */
export function buildContentVersionMultipart({
  boundary,
  entity,
  fileName,
  bytes,
  mimeType = "application/octet-stream"
}) {
  if (!boundary || /[\r\n"]/.test(boundary))
    throw new Error("Invalid multipart boundary");
  const safeName = String(fileName).replace(/["\r\n\\]/g, "_");
  const head = encoder.encode(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="entity_content"\r\n` +
      `Content-Type: application/json\r\n\r\n` +
      `${JSON.stringify(entity)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="VersionData"; filename="${safeName}"\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`
  );
  const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

/** A random multipart boundary. */
export function makeBoundary() {
  const rand = new Uint8Array(12);
  crypto.getRandomValues(rand);
  return (
    "----OpenDocs" +
    Array.from(rand, (b) => b.toString(16).padStart(2, "0")).join("")
  );
}

/** The ContentVersion entity JSON. FirstPublishLocationId is only set for a record. */
export function buildContentVersionEntity({ title, fileName, recordId }) {
  const entity = { Title: title, PathOnClient: fileName };
  if (recordId && isSalesforceId(recordId))
    entity.FirstPublishLocationId = recordId;
  return entity;
}

/** Snippets to paste into a template. */
export function buildSnippets(contentVersionId, alt = "") {
  const safeAlt = String(alt).replace(
    /[&<>"']/g,
    (c) => `&#${c.charCodeAt(0)};`
  );
  return {
    img: `<img src="/sfc/servlet.shepherd/version/download/${contentVersionId}" alt="${safeAlt}">`,
    tag: `{{image "${contentVersionId}"}}`
  };
}

/** Turn a Salesforce REST error payload into a readable message. */
export function describeApiError(status, bodyText) {
  let detail = "";
  try {
    const parsed = JSON.parse(bodyText);
    const first = Array.isArray(parsed) ? parsed[0] : parsed;
    if (first) {
      detail = [first.errorCode, first.message].filter(Boolean).join(": ");
    }
  } catch {
    detail = String(bodyText || "").slice(0, 200);
  }
  if (status === 401) {
    return "Salesforce rejected the session (401). Log in to the org in a tab and try again.";
  }
  if (status === 403) {
    return `Salesforce refused the request (403)${detail ? `: ${detail}` : ""}. Check that your user can create Files and use the API.`;
  }
  return `Salesforce returned ${status}${detail ? `: ${detail}` : ""}.`;
}

/**
 * Upload PNG bytes as a ContentVersion. `fetchImpl` is injectable for tests.
 * Returns { id }.
 */
export async function uploadContentVersion({
  myDomainHost,
  sid,
  title,
  fileName,
  bytes,
  mimeType = "image/png",
  recordId,
  fetchImpl = fetch
}) {
  const { body, contentType } = buildContentVersionMultipart({
    boundary: makeBoundary(),
    entity: buildContentVersionEntity({ title, fileName, recordId }),
    fileName,
    bytes,
    mimeType
  });
  const res = await fetchImpl(
    `https://${myDomainHost}/services/data/${API_VERSION}/sobjects/ContentVersion`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${sid}`, "Content-Type": contentType },
      body,
      credentials: "omit"
    }
  );
  const text = await res.text();
  if (!res.ok) throw new Error(describeApiError(res.status, text));
  const json = JSON.parse(text);
  if (!json.success || !json.id)
    throw new Error("Salesforce did not return a ContentVersion Id.");
  return { id: json.id };
}

/** Best-effort record name for the "Save to" label. Never throws. */
export async function fetchRecordName({
  myDomainHost,
  sid,
  objectApiName,
  recordId,
  fetchImpl = fetch
}) {
  if (!objectApiName || !isSalesforceId(recordId)) return null;
  try {
    const res = await fetchImpl(
      `https://${myDomainHost}/services/data/${API_VERSION}/sobjects/${encodeURIComponent(objectApiName)}/${recordId}?fields=Name`,
      { headers: { Authorization: `Bearer ${sid}` }, credentials: "omit" }
    );
    if (!res.ok) return null;
    const json = await res.json();
    return typeof json.Name === "string" && json.Name ? json.Name : null;
  } catch {
    return null;
  }
}
