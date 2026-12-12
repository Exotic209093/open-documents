import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toMyDomainHost,
  isSalesforceHost,
  parseSalesforceUrl,
  parseRecordPath,
  isSalesforceId,
  pickSidCookie,
  safeFileName,
  buildContentVersionMultipart,
  buildContentVersionEntity,
  buildSnippets,
  describeApiError,
  uploadContentVersion,
  fetchRecordName,
  API_VERSION
} from "../js/lib/salesforce.js";

test("toMyDomainHost maps Lightning hosts to My Domain hosts", () => {
  assert.equal(
    toMyDomainHost("acme.lightning.force.com"),
    "acme.my.salesforce.com"
  );
  assert.equal(
    toMyDomainHost("acme--sbx.sandbox.lightning.force.com"),
    "acme--sbx.sandbox.my.salesforce.com"
  );
  assert.equal(
    toMyDomainHost("ACME.Lightning.Force.com"),
    "acme.my.salesforce.com"
  );
  assert.equal(
    toMyDomainHost("acme.my.salesforce.com"),
    "acme.my.salesforce.com"
  );
  assert.equal(
    toMyDomainHost("acme--sbx.sandbox.my.salesforce.com"),
    "acme--sbx.sandbox.my.salesforce.com"
  );
});

test("toMyDomainHost rejects anything that is not an org host", () => {
  for (const h of [
    "example.com",
    "lightning.force.com",
    ".lightning.force.com",
    "my.salesforce.com",
    "evil.com/.lightning.force.com",
    "acme.lightning.force.com.evil.com",
    "login.salesforce.com",
    "",
    null,
    undefined,
    42
  ]) {
    assert.equal(toMyDomainHost(h), null, String(h));
  }
  assert.equal(isSalesforceHost("acme.lightning.force.com"), true);
  assert.equal(isSalesforceHost("acme.com"), false);
});

test("isSalesforceId accepts 15 and 18 character ids only", () => {
  assert.equal(isSalesforceId("001000000000001"), true);
  assert.equal(isSalesforceId("001000000000001AAA"), true);
  assert.equal(isSalesforceId("00100000000000"), false);
  assert.equal(isSalesforceId("001000000000001A"), false);
  assert.equal(isSalesforceId("0010000000000!1"), false);
  assert.equal(isSalesforceId(null), false);
});

test("parseRecordPath reads object and id from record pages", () => {
  assert.deepEqual(
    parseRecordPath("/lightning/r/Account/001000000000001AAA/view"),
    {
      recordId: "001000000000001AAA",
      objectApiName: "Account"
    }
  );
  assert.deepEqual(
    parseRecordPath("/lightning/r/Doc__c/a00000000000001/edit"),
    {
      recordId: "a00000000000001",
      objectApiName: "Doc__c"
    }
  );
  assert.deepEqual(parseRecordPath("/lightning/r/001000000000001AAA/view"), {
    recordId: "001000000000001AAA",
    objectApiName: null
  });
});

test("parseRecordPath returns nothing for non-record pages", () => {
  const none = { recordId: null, objectApiName: null };
  assert.deepEqual(parseRecordPath("/lightning/page/home"), none);
  assert.deepEqual(parseRecordPath("/lightning/o/Account/list"), none);
  assert.deepEqual(parseRecordPath("/lightning/r/Account/notanid/view"), none);
  assert.deepEqual(parseRecordPath("/lightning/r/Account"), none);
  assert.deepEqual(parseRecordPath(""), none);
  assert.deepEqual(parseRecordPath(undefined), none);
});

test("parseSalesforceUrl combines host and record detection", () => {
  const ctx = parseSalesforceUrl(
    "https://acme--sbx.sandbox.lightning.force.com/lightning/r/Opportunity/006000000000001AAA/view?x=1#y"
  );
  assert.deepEqual(ctx, {
    host: "acme--sbx.sandbox.lightning.force.com",
    myDomainHost: "acme--sbx.sandbox.my.salesforce.com",
    recordId: "006000000000001AAA",
    objectApiName: "Opportunity"
  });
  const home = parseSalesforceUrl(
    "https://acme.lightning.force.com/lightning/page/home"
  );
  assert.equal(home.recordId, null);
  assert.equal(home.myDomainHost, "acme.my.salesforce.com");
});

test("parseSalesforceUrl ignores other sites, http and garbage", () => {
  assert.equal(
    parseSalesforceUrl(
      "https://example.com/lightning/r/Account/001000000000001AAA/view"
    ),
    null
  );
  assert.equal(parseSalesforceUrl("http://acme.lightning.force.com/"), null);
  assert.equal(parseSalesforceUrl("not a url"), null);
  assert.equal(parseSalesforceUrl(undefined), null);
});

test("pickSidCookie prefers the exact host and skips empty values", () => {
  const cookies = [
    { name: "sid", value: "", domain: "acme.my.salesforce.com" },
    { name: "sid", value: "parent", domain: ".my.salesforce.com" },
    { name: "sid", value: "exact", domain: "acme.my.salesforce.com" },
    { name: "other", value: "x", domain: "acme.my.salesforce.com" }
  ];
  assert.equal(pickSidCookie(cookies, "acme.my.salesforce.com").value, "exact");
  assert.equal(
    pickSidCookie(cookies.slice(0, 2), "acme.my.salesforce.com").value,
    "parent"
  );
  assert.equal(pickSidCookie([], "acme.my.salesforce.com"), null);
  assert.equal(pickSidCookie(null, "acme.my.salesforce.com"), null);
  assert.equal(
    pickSidCookie(
      [{ name: "sid", value: "x", domain: "other.my.salesforce.com" }],
      "acme.my.salesforce.com"
    ),
    null
  );
});

test("safeFileName strips unsafe characters and adds the extension", () => {
  assert.equal(safeFileName("My Logo!"), "My-Logo.png");
  assert.equal(safeFileName("../../etc/passwd"), "etcpasswd.png");
  assert.equal(safeFileName("banner.png"), "banner.png");
  assert.equal(safeFileName(""), "image.png");
  assert.equal(safeFileName("a".repeat(200)).length, 84);
  assert.equal(safeFileName("sig", "jpg"), "sig.jpg");
});

const decode = (u8) => new TextDecoder("latin1").decode(u8);

test("multipart body: JSON part has no filename, binary part has VersionData", () => {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255, 13, 10]);
  const { body, contentType } = buildContentVersionMultipart({
    boundary: "BOUNDARY123",
    entity: {
      Title: "Logo",
      PathOnClient: "logo.png",
      FirstPublishLocationId: "001000000000001AAA"
    },
    fileName: "logo.png",
    bytes,
    mimeType: "image/png"
  });
  assert.equal(contentType, "multipart/form-data; boundary=BOUNDARY123");
  const text = decode(body);
  const parts = text.split("--BOUNDARY123");
  assert.equal(parts[0], "");
  assert.equal(parts[parts.length - 1], "--\r\n");
  const json = parts[1];
  assert.match(
    json,
    /^\r\nContent-Disposition: form-data; name="entity_content"\r\nContent-Type: application\/json\r\n\r\n/
  );
  assert.doesNotMatch(json, /filename/);
  const payload = JSON.parse(json.split("\r\n\r\n")[1].trim());
  assert.deepEqual(payload, {
    Title: "Logo",
    PathOnClient: "logo.png",
    FirstPublishLocationId: "001000000000001AAA"
  });
  const bin = parts[2];
  assert.match(
    bin,
    /^\r\nContent-Disposition: form-data; name="VersionData"; filename="logo.png"\r\nContent-Type: image\/png\r\n\r\n/
  );
});

test("multipart body keeps binary bytes intact", () => {
  const bytes = new Uint8Array(256).map((_, i) => i);
  const { body } = buildContentVersionMultipart({
    boundary: "B",
    entity: { Title: "t" },
    fileName: "a.png",
    bytes
  });
  const marker = new TextEncoder().encode(
    "Content-Type: application/octet-stream\r\n\r\n"
  );
  let at = -1;
  outer: for (let i = 0; i < body.length - marker.length; i++) {
    for (let j = 0; j < marker.length; j++)
      if (body[i + j] !== marker[j]) continue outer;
    at = i + marker.length;
    break;
  }
  assert.ok(at > 0);
  assert.deepEqual(Array.from(body.slice(at, at + 256)), Array.from(bytes));
  assert.equal(decode(body.slice(at + 256)), "\r\n--B--\r\n");
});

test("multipart rejects unsafe boundaries and sanitises file names", () => {
  assert.throws(() =>
    buildContentVersionMultipart({
      boundary: "a\r\nb",
      entity: {},
      fileName: "x",
      bytes: new Uint8Array()
    })
  );
  assert.throws(() =>
    buildContentVersionMultipart({
      boundary: "",
      entity: {},
      fileName: "x",
      bytes: new Uint8Array()
    })
  );
  const { body } = buildContentVersionMultipart({
    boundary: "B",
    entity: {},
    fileName: 'a"b\r\nX: y.png',
    bytes: new Uint8Array()
  });
  assert.match(decode(body), /filename="a_b__X: y.png"/);
});

test("entity sets FirstPublishLocationId only for a valid record id", () => {
  assert.deepEqual(
    buildContentVersionEntity({
      title: "T",
      fileName: "t.png",
      recordId: "001000000000001AAA"
    }),
    {
      Title: "T",
      PathOnClient: "t.png",
      FirstPublishLocationId: "001000000000001AAA"
    }
  );
  assert.deepEqual(
    buildContentVersionEntity({
      title: "T",
      fileName: "t.png",
      recordId: null
    }),
    {
      Title: "T",
      PathOnClient: "t.png"
    }
  );
  assert.deepEqual(
    buildContentVersionEntity({
      title: "T",
      fileName: "t.png",
      recordId: "bad"
    }),
    {
      Title: "T",
      PathOnClient: "t.png"
    }
  );
});

test("snippets", () => {
  const s = buildSnippets("068000000000001AAA", 'Our "logo" <b>');
  assert.equal(
    s.img,
    '<img src="/sfc/servlet.shepherd/version/download/068000000000001AAA" alt="Our &#34;logo&#34; &#60;b&#62;">'
  );
  assert.equal(s.tag, '{{image "068000000000001AAA"}}');
  assert.equal(
    buildSnippets("068000000000001AAA").img.endsWith('alt="">'),
    true
  );
});

test("describeApiError", () => {
  assert.match(describeApiError(401, "[]"), /401/);
  assert.match(
    describeApiError(403, '[{"errorCode":"X","message":"no"}]'),
    /X: no/
  );
  assert.equal(
    describeApiError(
      400,
      '[{"errorCode":"INVALID_FIELD","message":"bad field"}]'
    ),
    "Salesforce returned 400: INVALID_FIELD: bad field."
  );
  assert.equal(
    describeApiError(500, "<html>boom</html>"),
    "Salesforce returned 500: <html>boom</html>."
  );
});

test("uploadContentVersion posts to the REST endpoint with a Bearer sid", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return {
      ok: true,
      status: 201,
      text: async () => '{"id":"068000000000001AAA","success":true,"errors":[]}'
    };
  };
  const res = await uploadContentVersion({
    myDomainHost: "acme.my.salesforce.com",
    sid: "SID",
    title: "Logo",
    fileName: "logo.png",
    bytes: new Uint8Array([1, 2, 3]),
    recordId: "001000000000001AAA",
    fetchImpl
  });
  assert.deepEqual(res, { id: "068000000000001AAA" });
  assert.equal(
    seen.url,
    `https://acme.my.salesforce.com/services/data/${API_VERSION}/sobjects/ContentVersion`
  );
  assert.equal(API_VERSION, "v68.0");
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.headers.Authorization, "Bearer SID");
  assert.match(
    seen.init.headers["Content-Type"],
    /^multipart\/form-data; boundary=----OpenDocs[0-9a-f]{24}$/
  );
  assert.equal(seen.init.credentials, "omit");
});

test("uploadContentVersion surfaces API errors", async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 401,
    text: async () =>
      '[{"message":"Session expired","errorCode":"INVALID_SESSION_ID"}]'
  });
  await assert.rejects(
    uploadContentVersion({
      myDomainHost: "a.my.salesforce.com",
      sid: "x",
      title: "t",
      fileName: "t.png",
      bytes: new Uint8Array(),
      fetchImpl
    }),
    /401/
  );
});

test("fetchRecordName returns Name, or null on any failure", async () => {
  const ok = async () => ({ ok: true, json: async () => ({ Name: "Acme" }) });
  const args = {
    myDomainHost: "a.my.salesforce.com",
    sid: "x",
    objectApiName: "Account",
    recordId: "001000000000001AAA"
  };
  assert.equal(await fetchRecordName({ ...args, fetchImpl: ok }), "Acme");
  assert.equal(
    await fetchRecordName({ ...args, fetchImpl: async () => ({ ok: false }) }),
    null
  );
  assert.equal(
    await fetchRecordName({
      ...args,
      fetchImpl: async () => {
        throw new Error("net");
      }
    }),
    null
  );
  assert.equal(
    await fetchRecordName({ ...args, objectApiName: null, fetchImpl: ok }),
    null
  );
});
