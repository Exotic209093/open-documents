import { test } from "node:test";
import assert from "node:assert/strict";
import { apexActionsOf, requestTiming } from "../aura-actions.mjs";

const body = (actions) =>
  new URLSearchParams({
    message: JSON.stringify({ actions }),
    "aura.context": "{}",
    "aura.token": "secret-token"
  }).toString();

test("apexActionsOf names the Apex methods in a boxcar, in order", () => {
  const b = body([
    {
      descriptor: "aura://ApexActionController/ACTION$execute",
      params: {
        namespace: "",
        classname: "ODGenerateController",
        method: "complete",
        params: { base64Pdf: "JVBERi0=" }
      }
    },
    { descriptor: "serviceComponent://ui.force.Record", params: {} },
    {
      params: { classname: "ODGenerateController", method: "getHistory" }
    }
  ]);
  assert.deepEqual(apexActionsOf(b), [
    "ODGenerateController.complete",
    "ODGenerateController.getHistory"
  ]);
});

test("apexActionsOf never returns anything but identifiers", () => {
  const b = body([
    { params: { classname: "OD<script>", method: "complete" } },
    { params: { classname: "ODGenerateController", method: "a b" } }
  ]);
  assert.deepEqual(apexActionsOf(b), ["?.complete", "ODGenerateController.?"]);
});

test("apexActionsOf ignores bodies that are not Aura messages", () => {
  assert.deepEqual(apexActionsOf(null), []);
  assert.deepEqual(apexActionsOf(""), []);
  assert.deepEqual(apexActionsOf("message=not-json"), []);
  assert.deepEqual(apexActionsOf("other=1"), []);
  assert.deepEqual(apexActionsOf(Buffer.from(body([]))), []);
});

test("requestTiming splits waiting from downloading", () => {
  assert.deepEqual(
    requestTiming({ requestStart: 2, responseStart: 302.4, responseEnd: 310 }),
    { waitMs: 300, downloadMs: 8, totalMs: 310 }
  );
  assert.deepEqual(requestTiming({ requestStart: -1, responseEnd: -1 }), {
    waitMs: null,
    downloadMs: null,
    totalMs: null
  });
  assert.deepEqual(requestTiming(undefined), {
    waitMs: null,
    downloadMs: null,
    totalMs: null
  });
});
