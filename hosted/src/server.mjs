import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { bearerToken } from "./config.mjs";
import { PX_PER_MM } from "./html.mjs";
import { HttpError, RenderPool } from "./render-pool.mjs";

const mediaTypes = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
};
/** Same limit as ODGenerationService.MAX_WATERMARK_CHARS. */
const MAX_WATERMARK_CHARS = 50;
const routes = new Map([
  ["/v1/health", "GET"],
  ["/v1/render", "POST"],
  ["/v1/convert", "POST"]
]);
const authorization = new RegExp(`^Bearer +(${bearerToken})$`, "i");
const digest = (key) => createHash("sha256").update(key).digest();

function authenticator(keys, rate) {
  const buckets = keys.map((key, index) => ({
    id: `key-${index + 1}`,
    hash: digest(key),
    tokens: rate,
    last: performance.now()
  }));
  return {
    authenticate(header) {
      const token = authorization.exec(header ?? "")?.[1];
      if (!token) return null;
      const hash = digest(token);
      let result = null;
      for (const bucket of buckets) {
        if (timingSafeEqual(hash, bucket.hash)) result = bucket;
      }
      return result;
    },
    spend(bucket) {
      const now = performance.now();
      bucket.tokens = Math.min(
        rate,
        bucket.tokens + ((now - bucket.last) * rate) / 60_000
      );
      bucket.last = now;
      if (bucket.tokens < 1)
        return Math.ceil(((1 - bucket.tokens) * 60) / rate);
      bucket.tokens--;
      return 0;
    }
  };
}

// Content types /v1/convert takes as the Word file's bytes, instead of JSON with docxBase64.
const binaryDocxTypes = new Set([mediaTypes.docx, "application/octet-stream"]);

/** True when a /v1/convert request sends the Word file itself as its body. */
function isBinaryDocx(req) {
  const type = String(req.headers["content-type"] ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  return binaryDocxTypes.has(type);
}

async function readRequest(req, limit, binary = false) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "Request body is too large");
    chunks.push(chunk);
  }
  if (binary) return Buffer.concat(chunks, size);
  let body;
  try {
    body = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks, size)
      )
    );
  } catch {
    throw new HttpError(400, "Request body must be UTF-8 JSON");
  }
  return body;
}

// Every Word package is a zip file, which starts with a local file header.
const isZip = (bytes) =>
  bytes && bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50;

function convertRequest(body) {
  if (Buffer.isBuffer(body)) {
    if (!isZip(body)) {
      throw new HttpError(400, "The request body must be a Word file (.docx)");
    }
    return { docx: new Uint8Array(body), format: "pdf" };
  }
  const { docxBase64, fileName } = body ?? {};
  if (fileName != null && typeof fileName !== "string") {
    throw new HttpError(400, "fileName must be a string");
  }
  const docx =
    typeof docxBase64 === "string" &&
    docxBase64.length % 4 === 0 &&
    /^[A-Za-z0-9+/]*={0,2}$/.test(docxBase64)
      ? Buffer.from(docxBase64, "base64")
      : null;
  if (!isZip(docx)) {
    throw new HttpError(400, "docxBase64 must be a Base64 Word file (.docx)");
  }
  return { docx: new Uint8Array(docx), format: "pdf" };
}

function renderRequest(body) {
  if (!body || typeof body.html !== "string" || !body.html.trim()) {
    throw new HttpError(400, "html must be a non-empty string");
  }
  const { html, pageSize, orientation, marginMm, fileName, format, watermark } =
    body;
  for (const [name, value] of Object.entries({
    pageSize,
    orientation,
    fileName,
    format,
    watermark
  })) {
    if (value != null && typeof value !== "string") {
      throw new HttpError(400, `${name} must be a string`);
    }
  }
  if (
    marginMm != null &&
    (!["number", "string"].includes(typeof marginMm) ||
      !Number.isFinite(Number(marginMm) * PX_PER_MM))
  ) {
    throw new HttpError(400, "marginMm must be a finite number");
  }
  const output = format?.toLowerCase() ?? "pdf";
  if (!Object.hasOwn(mediaTypes, output))
    throw new HttpError(400, "format must be pdf or docx");
  if (watermark?.length > MAX_WATERMARK_CHARS) {
    throw new HttpError(
      400,
      `watermark must be at most ${MAX_WATERMARK_CHARS} characters`
    );
  }
  return {
    html,
    pageSize,
    orientation,
    marginMm,
    format: output,
    watermark: watermark?.trim() || undefined
  };
}

// What this service version can do beyond rendering, for clients that adapt to older versions
// (ODHostedRenderer checks "charts" before sending inline SVG charts, and "convert-binary" before
// sending a Word file to /v1/convert as its bytes rather than Base64 JSON).
export const FEATURES = Object.freeze(["charts", "convert-binary"]);

export function createService(
  config,
  {
    version,
    engine,
    image = null,
    revision = null,
    log = console.log,
    workerUrl
  }
) {
  const pool = new RenderPool(config, workerUrl);
  const auth = authenticator(config.keys, config.ratePerMinute);
  let inFlight = 0;

  async function handle(req, res, expectContinue = false) {
    const started = performance.now();
    const path = req.url.split("?", 1)[0];
    const method = routes.get(path);
    const controller = new AbortController();
    let id = null;
    let bytes = 0;
    res.once("close", () => {
      controller.abort();
      log(
        JSON.stringify({
          method: req.method,
          path: method ? path : "[unmatched]",
          status: res.writableFinished ? res.statusCode : 499,
          ms: Math.round(performance.now() - started),
          bytes: res.writableFinished ? bytes : 0,
          keyId: id
        })
      );
    });

    function send(status, body, type = "application/json", headers = {}) {
      if (res.destroyed) return;
      const payload = typeof body === "string" ? Buffer.from(body) : body;
      bytes = payload.length;
      if (!req.complete) res.setHeader("Connection", "close");
      res.writeHead(status, {
        "Content-Type": type,
        "Content-Length": bytes,
        "Cache-Control": "no-store",
        ...headers
      });
      res.end(payload);
    }
    const json = (status, body, headers) =>
      send(status, JSON.stringify(body), undefined, headers);

    try {
      const key = auth.authenticate(req.headers.authorization);
      if (!key)
        return json(
          401,
          { error: "Valid Bearer authentication is required" },
          { "WWW-Authenticate": "Bearer" }
        );
      id = key.id;
      if (!method) return json(404, { error: "Endpoint not found" });
      if (req.method !== method)
        return json(405, { error: "Method not allowed" }, { Allow: method });
      if (path === "/v1/health") {
        const ok = pool.ready;
        return json(ok ? 200 : 503, {
          ok,
          version,
          engine,
          image,
          revision,
          features: FEATURES
        });
      }
      const retry = auth.spend(key);
      if (retry)
        return json(
          429,
          { error: "Rate limit exceeded" },
          { "Retry-After": retry }
        );
      if (Number(req.headers["content-length"]) > config.maxBodyBytes) {
        return json(413, { error: "Request body is too large" });
      }
      if (inFlight >= config.workers + config.maxQueue) {
        return json(503, { error: "Render queue is full" });
      }
      inFlight++;
      try {
        if (expectContinue) res.writeContinue();
        const body = await readRequest(
          req,
          config.maxBodyBytes,
          path === "/v1/convert" && isBinaryDocx(req)
        );
        const request =
          path === "/v1/convert" ? convertRequest(body) : renderRequest(body);
        const result = await pool.submit(request, controller.signal);
        if (result.error) return json(result.status, { error: result.error });
        send(200, result.bytes, mediaTypes[request.format], {
          "X-Page-Count": result.pageCount,
          "X-Render-Ms": result.ms,
          ...(result.watermark ? { "X-Watermark": "applied" } : {}),
          ...(result.warnings.length
            ? { "X-Warnings": result.warnings.join("; ") }
            : {})
        });
      } finally {
        inFlight--;
      }
    } catch (error) {
      if (error instanceof HttpError)
        json(error.status, { error: error.message });
      else json(500, { error: "An internal error occurred" });
    }
  }

  const server = createServer(
    {
      headersTimeout: 10_000,
      requestTimeout: 30_000,
      connectionsCheckingInterval: 1000
    },
    handle
  );
  server.on("checkContinue", (req, res) => void handle(req, res, true));
  return {
    server,
    async close() {
      const forceClose = setTimeout(
        () => server.closeAllConnections(),
        Math.min(
          2_147_483_647,
          server.requestTimeout + config.renderTimeout + 5000
        )
      );
      try {
        await new Promise((resolve) => server.close(resolve));
      } finally {
        clearTimeout(forceClose);
        await pool.close();
      }
    }
  };
}
