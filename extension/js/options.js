import {
  DEFAULT_OPENAI_URL,
  originPattern,
  validateProvider
} from "./lib/providers.js";
import {
  clearHistory,
  clearProvider,
  getProvider,
  setProvider
} from "./lib/storage.js";

const $ = (id) => document.getElementById(id);

function status(msg, isError = false) {
  const el = $("options-status");
  el.textContent = msg;
  el.classList.toggle("error", isError);
}

function showGroup() {
  const kind = $("kind").value;
  $("group-openai").hidden = kind !== "openai";
  $("group-custom").hidden = kind !== "custom";
}

function readForm() {
  const kind = $("kind").value;
  if (kind === "openai") {
    return {
      kind,
      url: $("openai-url").value.trim() || DEFAULT_OPENAI_URL,
      model: $("openai-model").value.trim(),
      key: $("openai-key").value.trim()
    };
  }
  if (kind === "custom") {
    return {
      kind,
      url: $("custom-url").value.trim(),
      headerName: $("custom-header-name").value.trim(),
      headerValue: $("custom-header-value").value.trim(),
      bodyTemplate: $("custom-body").value.trim(),
      responsePath: $("custom-path").value.trim()
    };
  }
  return null;
}

async function load() {
  const cfg = await getProvider();
  if (cfg) {
    $("kind").value = cfg.kind;
    if (cfg.kind === "openai") {
      $("openai-url").value = cfg.url || DEFAULT_OPENAI_URL;
      $("openai-model").value = cfg.model || "";
      $("openai-key").value = cfg.key || "";
    } else if (cfg.kind === "custom") {
      $("custom-url").value = cfg.url || "";
      $("custom-header-name").value = cfg.headerName || "";
      $("custom-header-value").value = cfg.headerValue || "";
      $("custom-body").value = cfg.bodyTemplate || "";
      $("custom-path").value = cfg.responsePath || "";
    }
  }
  showGroup();
}

$("kind").addEventListener("change", showGroup);

$("provider-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const cfg = readForm();
  if (!cfg) {
    await clearProvider();
    return status("No provider is set. Image generation is off.");
  }
  const problems = validateProvider(cfg);
  if (problems.length) return status(problems.join(" "), true);
  try {
    // Ask before saving. The prompt needs the click's user gesture, so nothing slow runs before it.
    const pattern = originPattern(cfg.url);
    const have = await chrome.permissions.contains({ origins: [pattern] });
    if (!have) {
      const granted = await chrome.permissions.request({ origins: [pattern] });
      if (!granted)
        return status(
          `Access to ${new URL(cfg.url).host} was not granted, so nothing was saved.`,
          true
        );
    }
    await setProvider(cfg);
    status(`Saved. Requests go only to ${new URL(cfg.url).host}.`);
  } catch (err) {
    status(err && err.message ? err.message : String(err), true);
  }
});

$("clear-provider").addEventListener("click", async () => {
  await clearProvider();
  $("kind").value = "";
  $("openai-key").value = "";
  $("custom-header-value").value = "";
  showGroup();
  status("Provider and key removed from this browser.");
});

$("clear-history").addEventListener("click", async () => {
  await clearHistory();
  $("history-status").textContent = "History cleared.";
});

load();
