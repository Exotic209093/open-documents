// Thin wrappers over chrome.storage.local. Provider keys and history are never synced between devices.

export const HISTORY_LIMIT = 20;

const PROVIDER_KEY = "provider";
const HISTORY_KEY = "history";

/** Keep only the newest `limit` entries, newest first, one entry per ContentVersion Id. */
export function pushHistory(list, entry, limit = HISTORY_LIMIT) {
  const rest = (Array.isArray(list) ? list : []).filter(
    (e) => e && e.id !== entry.id
  );
  return [entry, ...rest].slice(0, limit);
}

/** Only metadata is kept. Strips anything else a caller might pass in. */
export function historyEntry(input) {
  return {
    id: String(input.id),
    title: String(input.title || ""),
    fileName: String(input.fileName || ""),
    savedAt: input.savedAt || new Date().toISOString(),
    host: String(input.host || ""),
    recordId: input.recordId ? String(input.recordId) : null,
    recordName: input.recordName ? String(input.recordName) : null,
    width: Number(input.width) || 0,
    height: Number(input.height) || 0,
    bytes: Number(input.bytes) || 0
  };
}

export async function getProvider() {
  const o = await chrome.storage.local.get(PROVIDER_KEY);
  return o[PROVIDER_KEY] || null;
}

export async function setProvider(cfg) {
  await chrome.storage.local.set({ [PROVIDER_KEY]: cfg });
}

export async function clearProvider() {
  await chrome.storage.local.remove(PROVIDER_KEY);
}

export async function getHistory() {
  const o = await chrome.storage.local.get(HISTORY_KEY);
  return Array.isArray(o[HISTORY_KEY]) ? o[HISTORY_KEY] : [];
}

export async function addHistory(entry) {
  const next = pushHistory(await getHistory(), historyEntry(entry));
  await chrome.storage.local.set({ [HISTORY_KEY]: next });
  return next;
}

export async function clearHistory() {
  await chrome.storage.local.remove(HISTORY_KEY);
}
