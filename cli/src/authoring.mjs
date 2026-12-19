import { getSession, OdError, request } from "./auth.mjs";

export const API = "/services/apexrest/opendocs/v1";

// Share one sf session across all the requests in an authoring command.
export async function authoring(values, deps, secrets) {
  const session = await getSession(values["target-org"], {
    run: deps.runSf,
    secrets
  });
  return (path, body, method) =>
    request(session, API + path, { fetchFn: deps.fetch, body, method });
}

export function templatePath(name) {
  if (!name.trim() || [".", ".."].includes(name.trim()))
    throw new OdError("Invalid template name.", 2);
  return "/templates/" + encodeURIComponent(name);
}

// A new template ignores expectedStamp. An existing version can never have this stamp.
export const CREATE_ONLY = "1970-01-01T00:00:00.000Z";

// An object API name, optionally followed by relationship names: Opportunity.Account.
const DESCRIBE_PATH = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*$/;

export function describePath(objectPath, q) {
  if (!DESCRIBE_PATH.test(objectPath)) {
    throw new OdError(
      `${objectPath} is not an object or path; use API names such as Opportunity or Opportunity.Account`,
      2
    );
  }
  const query = q ? `?q=${encodeURIComponent(q)}` : "";
  return `/describe/${objectPath}${query}`;
}
