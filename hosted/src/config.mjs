import { availableParallelism } from "node:os";

export const bearerToken = "[A-Za-z0-9._~+/-]+=*";

/**
 * Default render budget, well above the measured worst cases: the 5,000-line benchmark quote is 359
 * pages, a 5,000-row table is 65,025 DOM nodes (about 13 a row), and a 12-megapixel photo is 12,000,000 image pixels.
 * 50,000,000 decoded pixels take about 200 MiB of a worker's memory.
 */
export const DEFAULT_BUDGET = Object.freeze({
  maxPages: 2_000,
  maxDomNodes: 1_000_000,
  maxImagePixels: 50_000_000
});

function integer(env, name, fallback, min = 1) {
  const value = env[name] ?? fallback;
  if (
    !/^\d+$/.test(String(value)) ||
    Number(value) < min ||
    Number(value) > 2_147_483_647
  ) {
    throw new Error(`Invalid integer for ${name}`);
  }
  return Number(value);
}

export function readConfig(env = process.env) {
  const keys = [
    ...new Set(
      (env.OD_API_KEYS ?? "")
        .split(",")
        .map((key) => key.trim())
        .filter(Boolean)
    )
  ];
  const validKey = new RegExp(`^${bearerToken}$`);
  if (!keys.length || keys.some((key) => !validKey.test(key))) {
    throw new Error("OD_API_KEYS must contain comma-separated Bearer tokens");
  }

  const workers = integer(env, "OD_WORKERS", availableParallelism());
  const port = integer(env, "OD_PORT", 8080, 0);
  if (port > 65535) throw new Error("OD_PORT must be between 0 and 65535");
  const allowRemote = env.OD_ALLOW_REMOTE_IMAGES ?? "false";
  if (allowRemote !== "true" && allowRemote !== "false") {
    throw new Error("OD_ALLOW_REMOTE_IMAGES must be true or false");
  }
  return {
    keys,
    host: env.OD_HOST ?? "127.0.0.1",
    port,
    workers,
    maxQueue: integer(env, "OD_MAX_QUEUE", workers * 2, 0),
    maxBodyBytes: integer(env, "OD_MAX_BODY_BYTES", 10 * 1024 * 1024),
    ratePerMinute: integer(env, "OD_RATE_PER_MINUTE", 120),
    renderTimeout: integer(env, "OD_RENDER_TIMEOUT_MS", 60_000),
    allowRemoteImages: allowRemote === "true",
    budget: {
      maxPages: integer(env, "OD_MAX_PAGES", DEFAULT_BUDGET.maxPages),
      maxDomNodes: integer(env, "OD_MAX_DOM_NODES", DEFAULT_BUDGET.maxDomNodes),
      maxImagePixels: integer(
        env,
        "OD_MAX_IMAGE_PIXELS",
        DEFAULT_BUDGET.maxImagePixels
      )
    }
  };
}
