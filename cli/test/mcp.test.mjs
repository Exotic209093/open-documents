import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// A real stdin/stdout pipe with only the Salesforce boundary stubbed.
const program = `
import {main} from "./src/cli.mjs";
let sessions=0;
process.exitCode=await main(["mcp","--target-org","example",...process.argv.slice(1)],{
 runSf:async()=>JSON.stringify({status:0,result:{accessToken:"stub-secret",instanceUrl:"https://example.com",id:String(++sessions)}}),
 fetch:async(url,{method,body})=>{
   const path=url.split("/opendocs/v1")[1];
   if(path==="/templates/missing")return Response.json({message:"missing stub-secret"},{status:404});
   return Response.json({path,method,body:body&&JSON.parse(body),sessions});
 }
});
`;
const init = {
  id: 0,
  method: "initialize",
  params: { protocolVersion: "2025-03-26" }
};
const list = { id: "list", method: "tools/list" };
const call = (id, name, args = {}) => ({
  id,
  method: "tools/call",
  params: { name, arguments: args }
});
const data = (reply) => JSON.parse(reply.result.content[0].text);

function pipe(messages, flags = []) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", program, "--", ...flags],
    {
      cwd: new URL("../", import.meta.url),
      encoding: "utf8",
      timeout: 10000,
      input:
        messages
          .map((msg) =>
            typeof msg === "string"
              ? msg
              : JSON.stringify({ jsonrpc: "2.0", ...msg })
          )
          .join("\n") + "\n"
    }
  );
  assert.equal(status, 0, stderr);
  assert.equal(stderr, "");
  assert.ok(!stdout.includes("stub-secret"));
  return stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("MCP negotiates, lists a compact read-only catalog and serves all six tools over stdio", () => {
  const calls = [
    ["od_grammar", {}, "/grammar"],
    [
      "od_describe",
      { path: "Opportunity.Account", q: "x y" },
      "/describe/Opportunity.Account?q=x%20y"
    ],
    ["od_templates", { object: "Account" }, "/templates?object=Account"],
    ["od_template_get", { template: "My Quote" }, "/templates/My%20Quote"],
    ["od_lint", { html: "{{Name}}" }, "/lint"],
    ["od_preview", { templateId: "t", recordId: "r" }, "/preview"]
  ];
  const [hello, catalog, ...results] = pipe([
    init,
    { method: "notifications/initialized" },
    list,
    ...calls.map(([name, args], i) => call(i + 1, name, args))
  ]);
  assert.equal(hello.id, 0);
  assert.equal(hello.result.protocolVersion, "2025-03-26");
  assert.deepEqual(hello.result.capabilities, { tools: {} });
  assert.equal(catalog.id, "list");
  assert.ok(Buffer.byteLength(JSON.stringify(catalog)) < 6000);
  assert.deepEqual(
    catalog.result.tools.map((t) => t.name),
    calls.map((c) => c[0])
  );
  assert.equal(results.length, calls.length);
  for (const [i, reply] of results.entries()) {
    const [, args, path] = calls[i];
    assert.equal(reply.id, i + 1);
    assert.deepEqual(data(reply), {
      path,
      sessions: 1,
      ...(i < 4 ? { method: "GET" } : { method: "POST", body: args })
    });
  }
});

test("protocol and tool errors are distinct, redacted and recoverable", () => {
  const replies = pipe([
    "{",
    "null",
    list,
    init,
    { id: 1, method: "unknown" },
    call(2, "constructor"),
    call(3, "od_grammar", { path: "extra" }),
    call(4, "od_describe"),
    call(5, "od_template_get", { template: "missing" }),
    { id: 6, method: "ping" }
  ]);
  assert.deepEqual(
    replies.slice(0, 8).map((r) => r.error?.code),
    [-32700, -32600, -32002, undefined, -32601, -32602, -32602, -32602]
  );
  assert.equal(replies[8].result.isError, true);
  assert.match(replies[8].result.content[0].text, /missing \[redacted\]/);
  assert.deepEqual(replies[9].result, {});
});
