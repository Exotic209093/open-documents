// Salesforce session and page probing. Uses chrome.* APIs, so it is not unit tested.
import { pickSidCookie, fetchRecordName } from "./salesforce.js";
import { BRAND_VARIABLES } from "./colour.js";

/**
 * Read the `sid` cookie for the org's My Domain, the way Salesforce Inspector does.
 * The cookie stays in this extension page's memory and is only sent to https://<mydomain>.
 */
export async function getSid(myDomainHost) {
  const cookies = await chrome.cookies.getAll({
    url: `https://${myDomainHost}/`,
    name: "sid"
  });
  const hit = pickSidCookie(cookies, myDomainHost);
  return hit ? hit.value : null;
}

export async function resolveRecordName(ctx) {
  if (!ctx || !ctx.recordId) return null;
  const sid = await getSid(ctx.myDomainHost);
  if (!sid) return null;
  return fetchRecordName({
    myDomainHost: ctx.myDomainHost,
    sid,
    objectApiName: ctx.objectApiName,
    recordId: ctx.recordId
  });
}

/**
 * Runs inside the Salesforce page. Must stay self-contained: no imports, no outer variables.
 * Returns candidate brand colours, most specific first.
 */
export function probeBrandColours(variableNames) {
  const out = [];
  const roots = [document.documentElement, document.body].filter(Boolean);
  for (const name of variableNames) {
    for (const el of roots) {
      const v = getComputedStyle(el).getPropertyValue(name).trim();
      if (v) out.push(v);
    }
  }
  // Resolve var() chains and named colours by letting the browser compute them.
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.appendChild(probe);
  for (const name of variableNames) {
    probe.style.color = "";
    probe.style.color = `var(${name})`;
    const c = getComputedStyle(probe).color;
    if (c && probe.style.color) out.push(c);
  }
  probe.remove();
  const brandButton = document.querySelector(".slds-button_brand");
  if (brandButton) out.push(getComputedStyle(brandButton).backgroundColor);
  return out;
}

/** Ask the Salesforce tab for its brand colour candidates. Returns [] when it cannot be read. */
export async function readBrandCandidates(tabId) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: probeBrandColours,
      args: [BRAND_VARIABLES]
    });
    return Array.isArray(res && res.result) ? res.result : [];
  } catch {
    return [];
  }
}

/** Inject the region selector into a tab. */
export async function injectRegionSelector(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/region.js"]
  });
}
