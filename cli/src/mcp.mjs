// od mcp: a Model Context Protocol server on stdio, with no SDK. One JSON-RPC 2.0 message per
// line. Stdout carries protocol messages only, and each one goes through redact().
import { createInterface } from "node:readline";
import {
  checkTargetOrg,
  getSession,
  OdError,
  redact,
  request
} from "./auth.mjs";
import { API, describePath, templatePath } from "./authoring.mjs";
import pkg from "../package.json" with { type: "json" };

// Newest first. The server answers with the client's version when it is one of these.
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS =
  "Open Documents templates are HTML and CSS with Handlebars-style tags on one root object. " +
  "To write one: od_describe for field and relationship names, od_grammar for helpers, " +
  "od_lint to check the source, then od_preview with a record Id to read the merged result.";

const text = (description) => ({ type: "string", description });

function tool(description, properties, required, run) {
  return {
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false
    },
    annotations: { readOnlyHint: true },
    run
  };
}

// Every tool runs as call(path, body?, method?) against /services/apexrest/opendocs/v1.
const READ_TOOLS = {
  od_grammar: tool(
    "List the helpers, blocks, loop variables and globals of the template tag language.",
    {},
    [],
    (call) => call("/grammar")
  ),
  od_describe: tool(
    "List the fields (name:type), lookups and child relationships the user can read on an object or path.",
    {
      path: text(
        "Object API name, or a path through relationships: Opportunity, Opportunity.Account, Opportunity.OpportunityLineItems"
      ),
      q: text("Keep only names containing this text")
    },
    ["path"],
    (call, { path, q }) => call(describePath(path, q))
  ),
  od_templates: tool(
    "List the templates the user can see: id, name, root object and published version number.",
    { object: text("Only templates for this object API name") },
    [],
    (call, { object }) =>
      call(
        "/templates" + (object ? "?object=" + encodeURIComponent(object) : "")
      )
  ),
  od_template_get: tool(
    "Read one template: its settings, and the html, css and stamp of its draft or latest version.",
    { template: text("Template name or Id") },
    ["template"],
    (call, { template }) => call(templatePath(template))
  ),
  od_lint: tool(
    "Check template source without saving. Returns ok, errors e as [line, col, message] and warnings w as [line, col, feature, message].",
    {
      html: text("Template body: HTML with {{tags}}"),
      css: text("Stylesheet"),
      rootObject: text(
        "Object API name to check field names against, such as Opportunity"
      ),
      templateId: text("An existing template, for its root object and renderer")
    },
    ["html"],
    (call, args) => call("/lint", args)
  ),
  od_preview: tool(
    "Merge a template with one record and return the document (out) and warnings (w). Saves nothing. Give html for unsaved source or templateId for the published version.",
    {
      recordId: text("Id of the record to merge"),
      html: text("Unsaved template body"),
      css: text("Stylesheet for html"),
      rootObject: text("Root object of html; defaults to the record's object"),
      templateId: text("Template whose published version is merged"),
      as: {
        type: "string",
        enum: ["text", "html"],
        description: "text (default) or the merged html"
      },
      maxChars: {
        type: "integer",
        minimum: 1,
        description: "Cut out to this length; text defaults to 4,000"
      }
    },
    ["recordId"],
    (call, args) => {
      if (Object.hasOwn(args, "html") === Object.hasOwn(args, "templateId"))
        throw new OdError("Give exactly one of html and templateId.");
      return call("/preview", args);
    }
  )
};

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function expected(rule) {
  if (rule.enum) return "one of " + rule.enum.join(", ");
  if (rule.type === "integer")
    return `a whole number of at least ${rule.minimum}`;
  return "a " + rule.type;
}

// The subset of JSON Schema the tools use. The message names the argument and the fix, because
// the caller is a model that corrects itself from it.
function checkArguments({ properties, required }, args) {
  if (!isObject(args)) throw new OdError("arguments must be an object.");
  for (const key of required) {
    if (!Object.hasOwn(args, key))
      throw new OdError(`Missing argument "${key}".`);
  }
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key)) {
      throw new OdError(
        `Unknown argument "${key}". This tool takes: ${Object.keys(properties).join(", ") || "no arguments"}.`
      );
    }
    const rule = properties[key];
    const valid =
      rule.type === "integer"
        ? Number.isSafeInteger(value) && value >= rule.minimum
        : typeof value === rule.type &&
          (!rule.enum || rule.enum.includes(value));
    if (!valid) throw new OdError(`"${key}" must be ${expected(rule)}.`);
  }
}

// One sf session for the life of the server, opened on first use. A 401 means the token has
// expired: ask sf for a new one and try once more.
function connect(values, deps, secrets) {
  let session;
  const open = async () =>
    (session ??= await getSession(values["target-org"], {
      run: deps.runSf,
      secrets
    }));
  return async function call(path, body, method) {
    const send = async () =>
      request(await open(), API + path, { fetchFn: deps.fetch, body, method });
    try {
      return await send();
    } catch (error) {
      if (error?.status !== 401) throw error;
      session = undefined;
      return send();
    }
  };
}

const failure = (code, message) => ({ error: { code, message } });
const toolError = (message) => ({
  result: { isError: true, content: [{ type: "text", text: message }] }
});

export async function mcp(values, deps, secrets) {
  checkTargetOrg(values["target-org"]);
  const tools = READ_TOOLS;
  const call = connect(values, deps, secrets);
  const output = deps.stdout ?? process.stdout;
  const send = (id, reply) =>
    output.write(
      redact(JSON.stringify({ jsonrpc: "2.0", id, ...reply }), secrets) + "\n"
    );
  let initialized = false;

  async function dispatch({ method, params = {} }) {
    if (!isObject(params)) return failure(-32602, "Invalid params");
    if (method === "ping") return { result: {} };
    if (method === "initialize") {
      initialized = true;
      return {
        result: {
          protocolVersion: PROTOCOLS.includes(params.protocolVersion)
            ? params.protocolVersion
            : PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "open-documents", version: pkg.version },
          instructions: INSTRUCTIONS
        }
      };
    }
    if (!initialized) return failure(-32002, "Send initialize first");
    if (method === "tools/list") {
      return {
        result: {
          tools: Object.entries(tools).map(([name, spec]) => ({
            name,
            description: spec.description,
            inputSchema: spec.inputSchema,
            annotations: spec.annotations
          }))
        }
      };
    }
    if (method !== "tools/call") return failure(-32601, "Method not found");
    if (typeof params.name !== "string" || !Object.hasOwn(tools, params.name))
      return failure(-32602, "Unknown tool: " + params.name);
    const spec = tools[params.name];
    // A bad argument or a failed call is a tool result, so the model reads the reason.
    try {
      const args = params.arguments ?? {};
      checkArguments(spec.inputSchema, args);
      const data = await spec.run(call, args);
      return {
        result: { content: [{ type: "text", text: JSON.stringify(data) }] }
      };
    } catch (error) {
      return toolError(error?.message || String(error));
    }
  }

  const lines = createInterface({
    input: deps.stdin ?? process.stdin,
    crlfDelay: Infinity
  });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send(null, failure(-32700, "Parse error"));
      continue;
    }
    if (
      !isObject(message) ||
      message.jsonrpc !== "2.0" ||
      typeof message.method !== "string" ||
      ("id" in message && !["string", "number"].includes(typeof message.id))
    ) {
      send(null, failure(-32600, "Invalid request"));
      continue;
    }
    // A message without an id is a notification: it gets no reply and never runs a tool.
    if (!("id" in message)) continue;
    send(message.id, await dispatch(message));
  }
  return "";
}
