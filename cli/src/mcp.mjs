// od mcp: a Model Context Protocol server on stdio, with no SDK. One JSON-RPC 2.0 message per
// line. Stdout carries protocol messages only, and each one goes through redact().
import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import {
  checkTargetOrg,
  getSession,
  OdError,
  redact,
  request
} from "./auth.mjs";
import { API, CREATE_ONLY, describePath, templatePath } from "./authoring.mjs";
import { generate, SF_ID } from "./generate.mjs";
import pkg from "../package.json" with { type: "json" };

// Newest first. The server answers with the client's version when it is one of these.
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS =
  "Open Documents templates are HTML and CSS with Handlebars-style tags on one root object. " +
  "To write one: od_describe for field and relationship names, od_grammar for helpers, " +
  "od_lint to check the source, then od_preview with a record Id to read the merged result.";
const WRITE_INSTRUCTIONS =
  " To change a template: od_template_get for its stamp, od_template_save with that stamp, " +
  "od_publish with the stamp the save returned, then od_generate.";

const text = (description) => ({ type: "string", description });

const READ_ONLY = { readOnlyHint: true };

function tool(description, properties, required, run, annotations = READ_ONLY) {
  return {
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false
    },
    annotations,
    run
  };
}

// Every tool runs as run(org, args). org.call(path, body?, method?) sends one request to
// /services/apexrest/opendocs/v1.
const READ_TOOLS = {
  od_grammar: tool(
    "List the helpers, blocks, loop variables and globals of the template tag language.",
    {},
    [],
    ({ call }) => call("/grammar")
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
    ({ call }, { path: objectPath, q }) => call(describePath(objectPath, q))
  ),
  od_templates: tool(
    "List the templates the user can see: id, name, root object and published version number.",
    { object: text("Only templates for this object API name") },
    [],
    ({ call }, { object }) =>
      call(
        "/templates" + (object ? "?object=" + encodeURIComponent(object) : "")
      )
  ),
  od_template_get: tool(
    "Read one template: its settings, and the html, css and stamp of its draft or latest version.",
    { template: text("Template name or Id") },
    ["template"],
    ({ call }, { template }) => call(templatePath(template))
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
    ({ call }, args) => call("/lint", args)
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
    ({ call }, args) => {
      if (Object.hasOwn(args, "html") === Object.hasOwn(args, "templateId"))
        throw new OdError("Give exactly one of html and templateId.");
      return call("/preview", args);
    }
  )
};

// A file the model names is written only inside the folder the server runs in, and never over
// an existing file.
async function outputFile(cwd, out) {
  const file = path.resolve(cwd, out);
  const relative = path.relative(cwd, file);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new OdError(
      `"out" must be a file inside the folder the server runs in (${cwd}).`
    );
  }
  const folder = await stat(path.dirname(file)).catch(() => null);
  if (!folder?.isDirectory())
    throw new OdError(`The folder for "out" (${out}) does not exist.`);
  const exists = await stat(file).then(
    () => true,
    (error) => {
      if (error.code === "ENOENT") return false;
      throw new OdError(`Could not use ${out}: ${error.message}`);
    }
  );
  if (exists)
    throw new OdError(`${out} already exists. Choose another file for "out".`);
  return file;
}

// The org reads a blank stamp as no stamp and skips the conflict check, so it never gets one.
function checkStamp(expectedStamp) {
  if (expectedStamp !== undefined && !expectedStamp.trim()) {
    throw new OdError(
      '"expectedStamp" must not be blank. Send the stamp from od_template_get or od_template_save.'
    );
  }
}

// Served only with --allow-write: these change the org, and od_generate can write a file.
const WRITE_TOOLS = {
  od_template_save: tool(
    "Save a template's draft and return its new stamp and lint result. A new name creates the template (rootObject needed). To change an existing template, send the stamp from od_template_get or the last save as expectedStamp; without it nothing existing is overwritten.",
    {
      template: text("Template name or Id"),
      html: text("Template body: HTML with {{tags}}"),
      css: text("Stylesheet; left out, the current one is kept"),
      rootObject: text("Root object API name; needed for a new template"),
      settings: {
        type: "object",
        description:
          "Settings to change, as od_template_get names them: description, pageSize, orientation, marginMm, fileNamePattern, outputFormat, preferredRenderer"
      },
      expectedStamp: text("The stamp of the version you read")
    },
    ["template", "html"],
    async ({ call }, { template, expectedStamp, ...body }) => {
      checkStamp(expectedStamp);
      try {
        return await call(
          templatePath(template),
          { ...body, expectedStamp: expectedStamp ?? CREATE_ONLY },
          "PUT"
        );
      } catch (error) {
        if (error?.status !== 409 || expectedStamp !== undefined) throw error;
        throw new OdError(
          `${template} already exists and was not changed. Read it with od_template_get and send its stamp as expectedStamp.`
        );
      }
    },
    { readOnlyHint: false, destructiveHint: true }
  ),
  od_publish: tool(
    "Publish a template's saved draft, so new documents use it. Returns the version and its field warnings w. Refuses a draft with errors, or one that changed since the stamp.",
    {
      template: text("Template name or Id"),
      expectedStamp: text("The stamp od_template_save returned")
    },
    ["template", "expectedStamp"],
    ({ call }, { template, expectedStamp }) => {
      checkStamp(expectedStamp);
      return call(templatePath(template) + "/publish", { expectedStamp });
    },
    { readOnlyHint: false, destructiveHint: false }
  ),
  od_generate: tool(
    "Generate a document from a published template for one record. It is saved in Salesforce Files and logged. Returns status, errorCode, message, warnings and the generation and file Ids.",
    {
      template: text("Template name"),
      templateId: text("Template Id, instead of template"),
      recordId: text("Id of the record"),
      out: text(
        "Also save the file here: a new file inside the folder the server runs in"
      ),
      locale: text("Locale for dates and numbers, such as de_DE"),
      language: text("Language for {{$Language}}, such as de"),
      timeoutSeconds: {
        type: "integer",
        minimum: 0,
        description: "How long to wait for a queued generation (default 50)"
      }
    },
    ["recordId"],
    async (org, args) => {
      if (Object.hasOwn(args, "template") === Object.hasOwn(args, "templateId"))
        throw new OdError("Give exactly one of template and templateId.");
      for (const key of ["recordId", "templateId"]) {
        if (Object.hasOwn(args, key) && !SF_ID.test(args[key]))
          throw new OdError(
            `"${key}" must be a 15- or 18-character Salesforce Id.`
          );
      }
      // Checked before anything is generated, and again when the file is written.
      const out =
        args.out === undefined
          ? undefined
          : await outputFile(org.cwd, args.out);
      const result = await generate(
        {
          "target-org": org.targetOrg,
          json: true,
          record: args.recordId,
          "template-id": args.templateId,
          out,
          locale: args.locale,
          language: args.language,
          timeout: String(args.timeoutSeconds ?? 50)
        },
        {
          ...org.deps,
          session: await org.open(),
          writeFile: (file, bytes) => writeFile(file, bytes, { flag: "wx" })
        },
        org.secrets,
        { args: args.template ? [args.template] : [], progress: () => {} }
      );
      // A generation that failed or is still queued is an error result that keeps its Ids.
      if (result.code !== 0) throw new OdError(result.stdout.trim());
      return JSON.parse(result.stdout);
    },
    { readOnlyHint: false, destructiveHint: false }
  )
};

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function expected(rule) {
  if (rule.enum) return "one of " + rule.enum.join(", ");
  if (rule.type === "integer")
    return `a whole number of at least ${rule.minimum}`;
  return (rule.type === "object" ? "an " : "a ") + rule.type;
}

function matches(rule, value) {
  if (rule.type === "integer")
    return Number.isSafeInteger(value) && value >= rule.minimum;
  if (rule.type === "object") return isObject(value);
  return (
    typeof value === rule.type && (!rule.enum || rule.enum.includes(value))
  );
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
    if (!matches(properties[key], value))
      throw new OdError(`"${key}" must be ${expected(properties[key])}.`);
  }
}

// One sf session for the life of the server, opened on first use and kept in memory. When
// Salesforce answers 401 the token has expired: ask sf for a new one and send that request once
// more. Renewing per request, not per tool, means od_generate never starts a second generation.
function connect(values, deps, secrets) {
  const targetOrg = values["target-org"];
  const newSession = () => getSession(targetOrg, { run: deps.runSf, secrets });
  let session;
  const open = async () => (session ??= await newSession());
  const fetchFn = async (url, init) => {
    const response = await deps.fetch(url, init);
    if (response.status !== 401) return response;
    const renewed = await newSession();
    // The request was built for the first org, and a token goes only to its own org.
    if (renewed.instanceUrl !== session.instanceUrl) {
      throw new OdError(
        `${targetOrg} now points at another org. Start od mcp again.`
      );
    }
    // Updated in place, because a running od_generate holds this object.
    Object.assign(session, renewed);
    return deps.fetch(url, {
      ...init,
      headers: {
        ...init.headers,
        Authorization: `Bearer ${session.accessToken}`
      }
    });
  };
  return {
    targetOrg,
    secrets,
    cwd: deps.cwd || process.cwd(),
    deps: { ...deps, fetch: fetchFn },
    open,
    call: async (apiPath, body, method) =>
      request(await open(), API + apiPath, { fetchFn, body, method })
  };
}

const failure = (code, message) => ({ error: { code, message } });
const toolError = (message) => ({
  result: { isError: true, content: [{ type: "text", text: message }] }
});

export async function mcp(values, deps, secrets) {
  checkTargetOrg(values["target-org"]);
  const allowWrite = values["allow-write"] === true;
  const tools = allowWrite ? { ...READ_TOOLS, ...WRITE_TOOLS } : READ_TOOLS;
  const org = connect(values, deps, secrets);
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
          instructions: INSTRUCTIONS + (allowWrite ? WRITE_INSTRUCTIONS : "")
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
    const name = params.name;
    if (typeof name !== "string" || !Object.hasOwn(tools, name)) {
      // Without --allow-write the write tools are neither listed nor run.
      return failure(
        -32602,
        typeof name === "string" && Object.hasOwn(WRITE_TOOLS, name)
          ? `${name} changes data and this server is read-only. Start od mcp with --allow-write to use it.`
          : "Unknown tool: " + name
      );
    }
    const spec = tools[name];
    // A bad argument or a failed call is a tool result, so the model reads the reason.
    try {
      const args = params.arguments ?? {};
      checkArguments(spec.inputSchema, args);
      const data = await spec.run(org, args);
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
