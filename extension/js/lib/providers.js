// Image generation providers. Pure helpers plus fetch-based calls (fetch is injectable).

export const DEFAULT_OPENAI_URL =
  "https://api.openai.com/v1/images/generations";

export const SIZE_PRESETS = [
  { id: "logo", label: "Logo 512 × 512", width: 512, height: 512 },
  { id: "banner", label: "Banner 1600 × 400", width: 1600, height: 400 },
  { id: "a4header", label: "A4 header 2480 × 600", width: 2480, height: 600 },
  { id: "square", label: "Square 1024 × 1024", width: 1024, height: 1024 }
];

/** Read a value from parsed JSON using a path like `data[0].b64_json` or `result.images.0.url`. */
export function extractByPath(obj, path) {
  if (typeof path !== "string" || !path.trim()) return undefined;
  const tokens = [];
  const re = /([^.[\]]+)|\[(\d+)\]/g;
  let m;
  while ((m = re.exec(path.trim())) !== null) {
    tokens.push(m[1] !== undefined ? m[1] : Number(m[2]));
  }
  let cur = obj;
  for (const t of tokens) {
    if (cur === null || cur === undefined || typeof cur !== "object")
      return undefined;
    if (typeof t === "string" && Array.isArray(cur) && /^\d+$/.test(t)) {
      cur = cur[Number(t)];
    } else if (Object.prototype.hasOwnProperty.call(cur, t)) {
      cur = cur[t];
    } else {
      return undefined;
    }
  }
  return cur;
}

/** Replace `{{prompt}}` (and `{{width}}`, `{{height}}`) in a JSON body template, escaping for JSON strings. */
export function renderBodyTemplate(template, vars) {
  const esc = (s) => JSON.stringify(String(s)).slice(1, -1);
  return String(template).replace(
    /\{\{\s*(prompt|width|height)\s*\}\}/g,
    (_, key) => esc(vars[key] ?? "")
  );
}

/** The closest OpenAI size string for a preset. gpt-image/dall-e accept a fixed list. */
export function nearestOpenAiSize(width, height) {
  const ratio = width / height;
  if (ratio > 1.2) return "1536x1024";
  if (ratio < 0.83) return "1024x1536";
  return "1024x1024";
}

/** Validate a provider config. Returns a list of problems (empty when OK). */
export function validateProvider(cfg) {
  const problems = [];
  if (!cfg || typeof cfg !== "object") return ["No provider is configured."];
  if (cfg.kind === "openai") {
    if (!isHttpUrl(cfg.url))
      problems.push("Endpoint URL must be a valid http(s) URL.");
    if (!cfg.model) problems.push("Model is required.");
    if (!cfg.key) problems.push("API key is required.");
  } else if (cfg.kind === "custom") {
    if (!isHttpUrl(cfg.url))
      problems.push("Endpoint URL must be a valid http(s) URL.");
    if (!cfg.bodyTemplate || !String(cfg.bodyTemplate).includes("{{prompt}}")) {
      problems.push("Body template must contain {{prompt}}.");
    } else {
      try {
        JSON.parse(
          renderBodyTemplate(cfg.bodyTemplate, {
            prompt: "x",
            width: 1,
            height: 1
          })
        );
      } catch {
        problems.push(
          "Body template is not valid JSON once {{prompt}} is filled in."
        );
      }
    }
    if (!cfg.responsePath) problems.push("Response path is required.");
  } else {
    problems.push("Choose a provider type.");
  }
  return problems;
}

export function isHttpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

/** Origin pattern for an endpoint URL, used with chrome.permissions.request. */
export function originPattern(url) {
  const u = new URL(url);
  return `${u.protocol}//${u.hostname}/*`;
}

/** Build the fetch request for a provider. Pure, so it is unit tested. */
export function buildRequest(cfg, prompt, size) {
  if (cfg.kind === "openai") {
    const body = {
      model: cfg.model,
      prompt,
      n: 1,
      size: nearestOpenAiSize(size.width, size.height)
    };
    if (/^dall-e/i.test(cfg.model)) body.response_format = "b64_json";
    return {
      url: cfg.url,
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.key}`
        },
        body: JSON.stringify(body)
      }
    };
  }
  const headers = { "Content-Type": "application/json" };
  if (cfg.headerName && cfg.headerValue)
    headers[cfg.headerName] = cfg.headerValue;
  return {
    url: cfg.url,
    init: {
      method: "POST",
      headers,
      body: renderBodyTemplate(cfg.bodyTemplate, {
        prompt,
        width: size.width,
        height: size.height
      })
    }
  };
}

/**
 * Turn a response value into a data: URL or an http(s) URL.
 * Accepts a data URL, an http(s) URL, or bare base64 (assumed PNG unless it starts with a JPEG/WebP signature).
 */
export function normaliseImageValue(value) {
  if (typeof value !== "string" || !value) return null;
  if (value.startsWith("data:image/")) return value;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[A-Za-z0-9+/=\s]+$/.test(value) && value.length > 16) {
    const compact = value.replace(/\s+/g, "");
    const mime = compact.startsWith("/9j/")
      ? "image/jpeg"
      : compact.startsWith("UklGR")
        ? "image/webp"
        : "image/png";
    return `data:${mime};base64,${compact}`;
  }
  return null;
}

/** Read the image value from a provider response JSON. */
export function pickImageFromResponse(cfg, json) {
  if (cfg.kind === "openai") {
    const item = json && json.data && json.data[0];
    return normaliseImageValue(item && (item.b64_json || item.url));
  }
  return normaliseImageValue(extractByPath(json, cfg.responsePath));
}

/** Call the provider. Returns a data URL or http(s) URL for the image. */
export async function generateImage(cfg, prompt, size, fetchImpl = fetch) {
  const problems = validateProvider(cfg);
  if (problems.length) throw new Error(problems.join(" "));
  if (!String(prompt || "").trim()) throw new Error("Enter a prompt first.");
  const { url, init } = buildRequest(cfg, prompt, size);
  let res;
  try {
    res = await fetchImpl(url, { ...init, credentials: "omit" });
  } catch (err) {
    throw new Error(
      `Could not reach the image endpoint. Check the URL and that you granted access to it. (${err.message})`,
      { cause: err }
    );
  }
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 200);
    try {
      const j = JSON.parse(text);
      msg = (j.error && (j.error.message || j.error)) || j.message || msg;
    } catch {
      // keep the raw text
    }
    throw new Error(`The image endpoint returned ${res.status}: ${msg}`);
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new Error("The image endpoint did not return JSON.", { cause: err });
  }
  const image = pickImageFromResponse(cfg, json);
  if (!image)
    throw new Error("No image found in the response. Check the response path.");
  return image;
}
