import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const transformer = require("../jest/lwcTransformer.js");
const lwcTransformer = require("@lwc/jest-transformer");

const SOURCE = "export default class Example {}";
const PATH = "force-app/main/default/lwc/example/example.js";

function options(instrument) {
  return { configString: "{}", instrument };
}

test("coverage and plain runs get different cache keys", () => {
  const plain = transformer.getCacheKey(SOURCE, PATH, options(false));
  const instrumented = transformer.getCacheKey(SOURCE, PATH, options(true));
  assert.notEqual(plain, instrumented);
});

test("plain runs keep the stock transformer's cache key", () => {
  assert.equal(
    transformer.getCacheKey(SOURCE, PATH, options(false)),
    lwcTransformer.getCacheKey(SOURCE, PATH, options(false))
  );
});

test("the wrapper still transforms with the stock transformer", () => {
  assert.equal(transformer.process, lwcTransformer.process);
});
