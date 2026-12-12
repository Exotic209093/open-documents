import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractByPath,
  renderBodyTemplate,
  nearestOpenAiSize,
  validateProvider,
  originPattern,
  buildRequest,
  normaliseImageValue,
  pickImageFromResponse,
  generateImage,
  SIZE_PRESETS,
  DEFAULT_OPENAI_URL
} from "../js/lib/providers.js";

test("extractByPath handles dots, brackets and numeric segments", () => {
  const obj = {
    data: [{ b64_json: "AAA" }, { url: "u" }],
    result: { images: ["x", "y"] },
    "a.b": 1
  };
  assert.equal(extractByPath(obj, "data[0].b64_json"), "AAA");
  assert.equal(extractByPath(obj, "data.1.url"), "u");
  assert.equal(extractByPath(obj, "result.images[1]"), "y");
  assert.equal(extractByPath(obj, "result.images.0"), "x");
  assert.equal(extractByPath(obj, "missing.path"), undefined);
  assert.equal(extractByPath(obj, "data[5].url"), undefined);
  assert.equal(extractByPath(obj, ""), undefined);
  assert.equal(extractByPath(null, "a"), undefined);
  assert.equal(extractByPath({ a: "str" }, "a.length"), undefined);
});

test("extractByPath ignores prototype properties", () => {
  assert.equal(extractByPath({}, "constructor"), undefined);
  assert.equal(extractByPath({}, "__proto__"), undefined);
  assert.equal(extractByPath({ a: {} }, "a.toString"), undefined);
});

test("renderBodyTemplate escapes the prompt for JSON", () => {
  const body = renderBodyTemplate(
    '{"prompt":"{{prompt}}","w":{{width}},"h":{{height}}}',
    {
      prompt: 'a "quoted"\nline \\ with tab\t',
      width: 512,
      height: 256
    }
  );
  assert.deepEqual(JSON.parse(body), {
    prompt: 'a "quoted"\nline \\ with tab\t',
    w: 512,
    h: 256
  });
  assert.equal(
    renderBodyTemplate('{"p":"{{ prompt }}"}', { prompt: "x" }),
    '{"p":"x"}'
  );
});

test("nearestOpenAiSize", () => {
  assert.equal(nearestOpenAiSize(1600, 400), "1536x1024");
  assert.equal(nearestOpenAiSize(512, 512), "1024x1024");
  assert.equal(nearestOpenAiSize(600, 900), "1024x1536");
});

test("presets match the documented sizes", () => {
  const byId = Object.fromEntries(
    SIZE_PRESETS.map((p) => [p.id, [p.width, p.height]])
  );
  assert.deepEqual(byId, {
    logo: [512, 512],
    banner: [1600, 400],
    a4header: [2480, 600],
    square: [1024, 1024]
  });
  assert.equal(
    DEFAULT_OPENAI_URL,
    "https://api.openai.com/v1/images/generations"
  );
});

test("validateProvider", () => {
  assert.deepEqual(
    validateProvider({
      kind: "openai",
      url: DEFAULT_OPENAI_URL,
      model: "m",
      key: "k"
    }),
    []
  );
  assert.equal(
    validateProvider({ kind: "openai", url: "nope", model: "", key: "" })
      .length,
    3
  );
  assert.deepEqual(
    validateProvider({
      kind: "custom",
      url: "https://x.test/g",
      bodyTemplate: '{"p":"{{prompt}}"}',
      responsePath: "a"
    }),
    []
  );
  assert.match(
    validateProvider({
      kind: "custom",
      url: "https://x.test",
      bodyTemplate: "{}",
      responsePath: "a"
    })[0],
    /prompt/
  );
  assert.match(
    validateProvider({
      kind: "custom",
      url: "https://x.test",
      bodyTemplate: "{{prompt}}",
      responsePath: "a"
    })[0],
    /valid JSON/
  );
  assert.match(
    validateProvider({
      kind: "custom",
      url: "https://x.test",
      bodyTemplate: '"{{prompt}}"'
    })[0],
    /Response path/
  );
  assert.equal(validateProvider(null).length, 1);
  assert.equal(validateProvider({ kind: "x" }).length, 1);
});

test("originPattern", () => {
  assert.equal(
    originPattern("https://api.openai.com/v1/images/generations"),
    "https://api.openai.com/*"
  );
  assert.equal(
    originPattern("http://localhost:8080/gen"),
    "http://localhost/*"
  );
});

test("buildRequest: OpenAI-compatible", () => {
  const { url, init } = buildRequest(
    {
      kind: "openai",
      url: DEFAULT_OPENAI_URL,
      model: "dall-e-3",
      key: "sk-test"
    },
    "a logo",
    { width: 1600, height: 400 }
  );
  assert.equal(url, DEFAULT_OPENAI_URL);
  assert.equal(init.headers.Authorization, "Bearer sk-test");
  assert.deepEqual(JSON.parse(init.body), {
    model: "dall-e-3",
    prompt: "a logo",
    n: 1,
    size: "1536x1024",
    response_format: "b64_json"
  });
  const gpt = buildRequest(
    { kind: "openai", url: "u", model: "gpt-image-1", key: "k" },
    "p",
    { width: 1, height: 1 }
  );
  assert.equal("response_format" in JSON.parse(gpt.init.body), false);
});

test("buildRequest: custom endpoint sets the header only when configured", () => {
  const cfg = {
    kind: "custom",
    url: "https://x.test/gen",
    headerName: "X-Api-Key",
    headerValue: "secret",
    bodyTemplate: '{"text":"{{prompt}}","size":"{{width}}x{{height}}"}',
    responsePath: "out.image"
  };
  const { init } = buildRequest(cfg, "hi", { width: 10, height: 20 });
  assert.equal(init.headers["X-Api-Key"], "secret");
  assert.deepEqual(JSON.parse(init.body), { text: "hi", size: "10x20" });
  const bare = buildRequest({ ...cfg, headerName: "", headerValue: "" }, "hi", {
    width: 1,
    height: 1
  });
  assert.deepEqual(Object.keys(bare.init.headers), ["Content-Type"]);
});

test("normaliseImageValue", () => {
  assert.equal(
    normaliseImageValue("data:image/png;base64,AAAA"),
    "data:image/png;base64,AAAA"
  );
  assert.equal(
    normaliseImageValue("https://cdn.test/a.png"),
    "https://cdn.test/a.png"
  );
  assert.equal(
    normaliseImageValue("iVBORw0KGgoAAAANSUhEUgAA"),
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA"
  );
  assert.equal(
    normaliseImageValue("/9j/4AAQSkZJRgABAQEASABIAAD"),
    "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD"
  );
  assert.equal(
    normaliseImageValue("UklGRiQAAABXRUJQVlA4IBgAAAAw"),
    "data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAw"
  );
  assert.equal(normaliseImageValue("short"), null);
  assert.equal(normaliseImageValue("javascript:alert(1)"), null);
  assert.equal(normaliseImageValue(""), null);
  assert.equal(normaliseImageValue(5), null);
});

test("pickImageFromResponse", () => {
  assert.equal(
    pickImageFromResponse(
      { kind: "openai" },
      { data: [{ b64_json: "iVBORw0KGgoAAAANSUhEUgAA" }] }
    ),
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA"
  );
  assert.equal(
    pickImageFromResponse(
      { kind: "openai" },
      { data: [{ url: "https://a.test/x.png" }] }
    ),
    "https://a.test/x.png"
  );
  assert.equal(pickImageFromResponse({ kind: "openai" }, { data: [] }), null);
  assert.equal(
    pickImageFromResponse(
      { kind: "custom", responsePath: "r.items[0].img" },
      { r: { items: [{ img: "https://a.test/y.png" }] } }
    ),
    "https://a.test/y.png"
  );
});

test("generateImage returns the image, and reports errors without leaking the key", async () => {
  const cfg = {
    kind: "openai",
    url: DEFAULT_OPENAI_URL,
    model: "m",
    key: "sk-SECRET"
  };
  const good = async () => ({
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({ data: [{ b64_json: "iVBORw0KGgoAAAANSUhEUgAA" }] })
  });
  assert.match(
    await generateImage(cfg, "p", { width: 1, height: 1 }, good),
    /^data:image\/png;base64,/
  );

  const denied = async () => ({
    ok: false,
    status: 401,
    text: async () => JSON.stringify({ error: { message: "Bad key" } })
  });
  await assert.rejects(
    generateImage(cfg, "p", { width: 1, height: 1 }, denied),
    /401: Bad key/
  );

  const down = async () => {
    throw new TypeError("Failed to fetch");
  };
  await assert.rejects(
    generateImage(cfg, "p", { width: 1, height: 1 }, down),
    (e) => /Could not reach/.test(e.message) && !e.message.includes("sk-SECRET")
  );

  const html = async () => ({
    ok: true,
    status: 200,
    text: async () => "<html>"
  });
  await assert.rejects(
    generateImage(cfg, "p", { width: 1, height: 1 }, html),
    /did not return JSON/
  );

  const empty = async () => ({ ok: true, status: 200, text: async () => "{}" });
  await assert.rejects(
    generateImage(cfg, "p", { width: 1, height: 1 }, empty),
    /No image found/
  );

  await assert.rejects(
    generateImage(cfg, "  ", { width: 1, height: 1 }, good),
    /prompt/
  );
  await assert.rejects(
    generateImage({ kind: "openai" }, "p", { width: 1, height: 1 }, good),
    /required/
  );
});

test("generateImage never sends cookies", async () => {
  let creds;
  const cfg = { kind: "openai", url: DEFAULT_OPENAI_URL, model: "m", key: "k" };
  await generateImage(cfg, "p", { width: 1, height: 1 }, async (_u, init) => {
    creds = init.credentials;
    return {
      ok: true,
      status: 200,
      text: async () => '{"data":[{"url":"https://a.test/x.png"}]}'
    };
  });
  assert.equal(creds, "omit");
});
