import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calloutsFromLog,
  classifyHost,
  containsMarker,
  hostPattern,
  isSalesforceHost,
  orgLabelOf,
  summariseCapture
} from "../network-hosts.mjs";

const ORG = "acme-dev-ed";

test("Salesforce domains match on a label boundary only", () => {
  assert.equal(isSalesforceHost("static.lightning.force.com"), true);
  assert.equal(isSalesforceHost("c1.sfdcstatic.com"), true);
  assert.equal(isSalesforceHost("force.com"), true);
  assert.equal(isSalesforceHost("evilforce.com"), false);
  assert.equal(isSalesforceHost("force.com.attacker.net"), false);
  assert.equal(isSalesforceHost("example.com"), false);
});

test("orgLabelOf reads the My Domain label of a Lightning host", () => {
  assert.equal(orgLabelOf(`${ORG}.develop.lightning.force.com`), ORG);
  assert.equal(orgLabelOf(`${ORG}--c.vf.force.com`), ORG);
  assert.equal(orgLabelOf("static.lightning.force.com"), null);
  assert.equal(orgLabelOf("acme.example.com"), null);
  assert.equal(orgLabelOf(undefined), null);
});

test("classifyHost separates the org, shared Salesforce hosts and the rest", () => {
  assert.equal(classifyHost(`${ORG}.my.salesforce.com`, ORG), "org");
  assert.equal(classifyHost(`${ORG}.develop.lightning.force.com`, ORG), "org");
  assert.equal(classifyHost(`${ORG}--c.develop.vf.force.com`, ORG), "org");
  assert.equal(classifyHost("static.lightning.force.com", ORG), "salesforce");
  assert.equal(classifyHost("other-org.my.salesforce.com", ORG), "salesforce");
  // A prefix of the label is not the org.
  assert.equal(classifyHost(`${ORG}x.my.salesforce.com`, ORG), "salesforce");
  assert.equal(classifyHost("www.google-analytics.com", ORG), "other");
  assert.equal(classifyHost(`${ORG}.my.salesforce.com.evil.io`, ORG), "other");
});

test("hostPattern never contains the org label", () => {
  assert.equal(
    hostPattern(`${ORG}.develop.my.salesforce.com`, ORG),
    "<org>.develop.my.salesforce.com"
  );
  assert.equal(
    hostPattern(`${ORG}--c.develop.vf.force.com`, ORG),
    "<org>--c.develop.vf.force.com"
  );
  assert.equal(
    hostPattern("cs42.salesforce.com", ORG),
    "<instance>.salesforce.com"
  );
  assert.equal(
    hostPattern("static.lightning.force.com", ORG),
    "static.lightning.force.com"
  );
  assert.equal(hostPattern("cdn.example.net", ORG), "cdn.example.net");
});

test("containsMarker finds raw and URL-encoded markers and ignores short ones", () => {
  const markers = ["[OD Demo] Quote 1 line", "006000000000001AAA", "abc"];
  assert.equal(
    containsMarker("q=%5BOD%20Demo%5D%20Quote%201%20line", markers),
    true
  );
  assert.equal(containsMarker("name=[OD+Demo]+Quote+1+line", markers), true);
  assert.equal(containsMarker('{"id":"006000000000001AAA"}', markers), true);
  assert.equal(containsMarker("abcdef", markers), false);
  assert.equal(containsMarker("", markers), false);
  assert.equal(containsMarker("%E0%A4%A", markers), false);
});

test("summariseCapture passes only with nothing outside Salesforce and no record data outside the org", () => {
  const ok = summariseCapture(
    [
      {
        host: `${ORG}.lightning.force.com`,
        cls: "org",
        phase: "generate",
        sentBytes: 900,
        receivedBytes: 5000,
        recordData: true
      },
      {
        host: `${ORG}.lightning.force.com`,
        cls: "org",
        phase: "generate",
        sentBytes: 100,
        receivedBytes: 0,
        recordData: false
      },
      {
        host: "static.lightning.force.com",
        cls: "salesforce",
        phase: "page",
        sentBytes: 50,
        receivedBytes: 70000,
        recordData: false
      }
    ],
    ORG
  );
  assert.equal(ok.pass, true);
  assert.equal(ok.hosts.length, 2);
  assert.deepEqual(ok.totals.generate.org, {
    requests: 2,
    sentBytes: 1000,
    receivedBytes: 5000,
    recordDataRequests: 1
  });
  assert.ok(ok.hosts.every((h) => !h.host.includes(ORG)));

  const leak = summariseCapture(
    [
      {
        host: "static.lightning.force.com",
        cls: "salesforce",
        phase: "generate",
        sentBytes: 10,
        receivedBytes: 0,
        recordData: true
      }
    ],
    ORG
  );
  assert.equal(leak.pass, false);
  assert.equal(leak.recordDataOutsideOrg, 1);

  const third = summariseCapture(
    [
      {
        host: "cdn.example.net",
        cls: "other",
        phase: "page",
        sentBytes: 300,
        receivedBytes: 0,
        recordData: false
      }
    ],
    ORG
  );
  assert.equal(third.pass, false);
  assert.equal(third.otherSentBytes, 300);
});

test("calloutsFromLog sums every namespace and returns null without the limit block", () => {
  const log = [
    "10:11:30.211 (1211529563)|CUMULATIVE_LIMIT_USAGE",
    "10:11:30.211 (1211529563)|LIMIT_USAGE_FOR_NS|(default)|",
    "  Number of callouts: 0 out of 100",
    "10:11:30.211 (1211529563)|LIMIT_USAGE_FOR_NS|odocs|",
    "  Number of callouts: 2 out of 100",
    "10:11:30.211 (1211529563)|CUMULATIVE_LIMIT_USAGE_END"
  ].join("\n");
  assert.equal(calloutsFromLog(log), 2);
  assert.equal(calloutsFromLog(log.replace("2 out", "0 out")), 0);
  assert.equal(calloutsFromLog("USER_DEBUG only"), null);
  assert.equal(calloutsFromLog(undefined), null);
});
