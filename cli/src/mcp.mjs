import { createInterface } from "node:readline";
import { checkTargetOrg, OdError, redact } from "./auth.mjs";
import { authoring, templatePath, describePath } from "./authoring.mjs";
import pkg from "../package.json" with { type: "json" };

const string = { type: "string" };
const selector = {
  template: { type: "string", description: "Template name or Id" }
};
const source = {
  html: string,
  css: string,
  rootObject: string,
  templateId: string
};

function tool(description, properties, required, run) {
  return {
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false
    },
    run
  };
}

const readTools = {
  od_grammar: tool("List merge helpers, blocks and globals.", {}, [], (call) =>
    call("/grammar")
  ),
  od_describe: tool(
    "Find readable fields and relationships on an object or path.",
    { path: string, q: string },
    ["path"],
    (call, { path, q }) => call(describePath(path, q))
  ),
  od_templates: tool(
    "List visible templates, optionally by root object.",
    { object: string },
    [],
    (call, { object }) =>
      call(
        "/templates" + (object ? "?object=" + encodeURIComponent(object) : "")
      )
  ),
  od_template_get: tool(
    "Get the draft or latest source, settings and stamp.",
    selector,
    ["template"],
    (call, { template }) => call(templatePath(template))
  ),
  od_lint: tool(
    "Check HTML and CSS without saving. Supply rootObject for field warnings.",
    source,
    ["html"],
    (call, args) => call("/lint", args)
  ),
  od_preview: tool(
    "Merge a published templateId or unsaved html for a record. Saves nothing.",
    {
      ...source,
      recordId: string,
      as: { type: "string", enum: ["text", "html"] },
      maxChars: { type: "integer", minimum: 1 }
    },
    ["recordId"],
    (call, args) => {
      if (Object.hasOwn(args, "html") === Object.hasOwn(args, "templateId"))
        throw new OdError("Give either html or templateId.");
      return call("/preview", args);
    }
  )
};

const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
function validate({ properties, required }, args) {
  if (!object(args)) throw new OdError("Expected an arguments object.");
  for (const key of required) {
    if (!Object.hasOwn(args, key)) throw new OdError("Missing " + key);
  }
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key))
      throw new OdError("Unknown argument: " + key);
    const rule = properties[key];
    if (
      rule.type === "integer"
        ? !Number.isSafeInteger(value) || value < rule.minimum
        : typeof value !== rule.type ||
          (rule.enum && !rule.enum.includes(value))
    )
      throw new OdError("Invalid " + key);
  }
}

const protocols = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const failure = (code, message) => ({ error: { code, message } });

export async function mcp(values, deps, secrets) {
  checkTargetOrg(values["target-org"]);
  const tools = readTools;
  const input = createInterface({
    input: deps.stdin ?? process.stdin,
    crlfDelay: Infinity
  });
  const output = deps.stdout ?? process.stdout;
  const send = (id, reply) =>
    output.write(
      redact(JSON.stringify({ jsonrpc: "2.0", id, ...reply }), secrets) + "\n"
    );
  let call;
  let initialized = false;

  async function dispatch({ method, params = {} }) {
    if (!object(params)) return failure(-32602, "Invalid params");
    if (method === "ping") return { result: {} };
    if (method === "initialize") {
      initialized = true;
      return {
        result: {
          protocolVersion: protocols.includes(params.protocolVersion)
            ? params.protocolVersion
            : protocols[0],
          capabilities: { tools: {} },
          serverInfo: { name: "open-documents", version: pkg.version }
        }
      };
    }
    if (!initialized) return failure(-32002, "Initialize first");
    if (method === "tools/list") {
      return {
        result: {
          tools: Object.entries(tools).map(
            ([name, { description, inputSchema }]) => ({
              name,
              description,
              inputSchema
            })
          )
        }
      };
    }
    if (method !== "tools/call") return failure(-32601, "Method not found");
    if (typeof params.name !== "string" || !Object.hasOwn(tools, params.name))
      return failure(-32602, "Unknown tool");
    const spec = tools[params.name];
    const args = params.arguments === undefined ? {} : params.arguments;
    try {
      validate(spec.inputSchema, args);
    } catch (error) {
      return failure(-32602, error.message);
    }
    try {
      call ??= await authoring(values, deps, secrets);
      const data = await spec.run(call, args);
      return {
        result: { content: [{ type: "text", text: JSON.stringify(data) }] }
      };
    } catch (error) {
      return {
        result: {
          isError: true,
          content: [{ type: "text", text: error.message }]
        }
      };
    }
  }

  // One JSON-RPC message per line. Never execute tools for notifications.
  for await (const line of input) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send(null, failure(-32700, "Parse error"));
      continue;
    }
    if (
      !object(msg) ||
      msg.jsonrpc !== "2.0" ||
      typeof msg.method !== "string" ||
      ("id" in msg && !["string", "number"].includes(typeof msg.id))
    ) {
      send(null, failure(-32600, "Invalid request"));
      continue;
    }
    if (!("id" in msg)) continue;
    send(msg.id, await dispatch(msg));
  }
  return "";
}
