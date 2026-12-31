import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Socket } from "node:net";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import { STSClient } from "@aws-sdk/client-sts";
import { withSalesforce } from "../wif.mjs";
import { googleIdToken } from "../google.mjs";
import { handler } from "../../examples/functions/aws-lambda.mjs";
import { checkSalesforce } from "../../examples/functions/google-cloud.mjs";

const host = "https://test.my.salesforce.com";
const expected = "005000000000001AAA";
const audience = "urn:job?a=1&b=2#part";
const config = { SF_HOST: host, SF_CLIENT_ID: "fixture", SF_AUDIENCE: audience, SF_EXPECTED_USER_ID: expected };
const now = Math.floor(Date.now() / 1000);
const jwt = (exp = now + 300) => {
  const part = v => Buffer.from(JSON.stringify(v)).toString("base64url");
  return [part({ alg: "RS256", kid: "demo" }), part({ aud: audience, sub: "job", iss: "example", iat: now, exp }), "ZmFrZQ"].join(".");
};
const require = createRequire(import.meta.url);
const metadata = require("gcp-metadata");

beforeEach(t => {
  const previous = process.env;
  process.env = { ...config, AWS_REGION: "us-west-2", AWS_EC2_METADATA_DISABLED: "true",
    AWS_ACCESS_KEY_ID: "fixture", AWS_SECRET_ACCESS_KEY: "fixture",
    AWS_CONFIG_FILE: "/dev/null", AWS_SHARED_CREDENTIALS_FILE: "/dev/null" };
  t.after(() => { process.env = previous; });
  t.mock.method(Socket.prototype, "connect", () => { throw Error("Network disabled."); });
  t.mock.method(console, "log", () => assert.fail("Unexpected application log."));
});

function salesforce(t, overrides = {}, { rest = 200, revoke = 200 } = {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(new URL(url).origin, host);
    const endpoint = new URL(url).pathname.split("/").pop();
    calls.push(endpoint);
    if (endpoint === "token") {
      assert.equal(options.method, "POST");
      assert.deepEqual(Object.fromEntries(options.body), {
        grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
        subject_token_type: "urn:ietf:params:oauth:token-type:id_token",
        subject_token: jwt(), client_id: "fixture",
      });
      return Response.json({ id: "https://unused.invalid/id/org/" + expected, scope: "api",
        access_token: "mock-session", ...overrides });
    }
    if (endpoint === "revoke") {
      assert.equal(options.method, "POST");
      assert.equal(options.body.get("token"), overrides.refresh_token || "mock-session");
      return new Response("", { status: revoke });
    }
    assert.equal(endpoint, "sobjects");
    assert.equal(options.headers.Authorization, "Bearer mock-session");
    return new Response("private-response", { status: rest });
  });
  return calls;
}

test("Lambda uses regional STS and a separate session for each warm invocation", async t => {
  const calls = salesforce(t);
  const requests = [];
  const send = STSClient.prototype.send;
  t.mock.method(STSClient.prototype, "send", function (command, options) {
    t.mock.method(this.config.requestHandler, "handle", async request => {
      requests.push(request);
      const xml = "<GetWebIdentityTokenResponse><GetWebIdentityTokenResult><WebIdentityToken>" +
        jwt() + "</WebIdentityToken></GetWebIdentityTokenResult></GetWebIdentityTokenResponse>";
      return { response: { statusCode: 200, headers: {}, body: Readable.from([Buffer.from(xml)]) } };
    });
    return send.call(this, command, options);
  });
  for (let i = 0; i < 2; i++) assert.deepEqual(await handler(), { ok: true });
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.hostname, "sts.us-west-2.amazonaws.com");
    const body = new URLSearchParams(request.body);
    assert.equal(body.get("Action"), "GetWebIdentityToken");
    assert.equal(body.get("Audience.member.1"), audience);
    assert.equal(body.get("SigningAlgorithm"), "RS256");
  }
  assert.deepEqual(calls, ["token", "sobjects", "revoke", "token", "sobjects", "revoke"]);
});

for (const rest of [200, 403]) {
  test("Cloud Run returns only status and revokes after REST " + rest, async t => {
    const calls = salesforce(t, {}, { rest });
    const api = t.mock.method(metadata, "instance", async () => jwt());
    let status;
    await checkSalesforce({}, { status(code) {
      status = code;
      return { end: (...args) => assert.equal(args.length, 0) };
    } });
    const path = api.mock.calls[0].arguments[0].property;
    assert.equal(path.split("?")[0], "service-accounts/default/identity");
    assert.equal(new URLSearchParams(path.split("?")[1]).get("audience"), audience);
    assert.equal(status, rest === 200 ? 204 : 502);
    assert.deepEqual(calls, ["token", "sobjects", "revoke"]);
  });
}

for (const [name, fields] of Object.entries({
  user: { id: "https://unused.invalid/id/org/005000000000002AAA" },
  scope: { scope: "api refresh_token" }, refresh: { refresh_token: "mock-refresh" },
})) {
  test("unexpected " + name + " stops before REST and revokes", async t => {
    const calls = salesforce(t, fields);
    await assert.rejects(withSalesforce(() => jwt(), assert.fail), /Unexpected Salesforce/);
    assert.deepEqual(calls, ["token", "revoke"]);
  });
}

test("15 character user ID accepted, unconfirmed revocation fails the invocation", async t => {
  const calls = salesforce(t, { id: "https://unused.invalid/id/org/" + expected.slice(0, 15) }, { revoke: 500 });
  await assert.rejects(withSalesforce(() => jwt(), get => get("sobjects")), /Revocation failed/);
  assert.deepEqual(calls, ["token", "sobjects", "revoke"]);
});

test("no exchange on missing, expired or unavailable ID token", async t => {
  const calls = salesforce(t);
  for (const get of [() => undefined, () => jwt(now), () => { throw Error("private-response"); }]) {
    await assert.rejects(withSalesforce(get, assert.fail), e => !e.message.includes("private-response"));
  }
  t.mock.method(STSClient.prototype, "send", async () => { throw Error("private-response"); });
  await assert.rejects(handler(), /^Error: WIF check failed\.$/);
  assert.deepEqual(calls, []);
});

test("a silent metadata server fails within four seconds", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let started;
  const pending = new Promise(resolve => { started = resolve; });
  t.mock.method(metadata, "instance", () => { started(); return new Promise(() => {}); });
  const request = googleIdToken(audience);
  await pending;
  t.mock.timers.tick(4000);
  await assert.rejects(request, /timed out/);
});

test("local user ADC refreshes only the caller and invokes generateIdToken once", async t => {
  const dir = mkdtempSync(join(tmpdir(), "wif-test-adc-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.CLOUDSDK_CONFIG = dir;
  const file = join(dir, "application_default_credentials.json");
  const account = "job@example.iam.gserviceaccount.com";
  const requests = [];
  const { Gaxios } = require("gaxios");
  t.mock.method(Gaxios.prototype, "request", async options => {
    requests.push(options);
    const data = requests.length === 1 ? { access_token: "mock-user", expires_in: 600 } : { token: jwt() };
    return { data, headers: new Headers() };
  });
  writeFileSync(file, JSON.stringify({ type: "service_account" }));
  await assert.rejects(googleIdToken(audience, account), /keys/);
  assert.equal(requests.length, 0);
  writeFileSync(file, JSON.stringify({
    type: "authorized_user", client_id: "fixture", client_secret: "fixture", refresh_token: "fixture",
  }));
  assert.equal(await googleIdToken(audience, account), jwt());
  assert.deepEqual(requests.map(r => String(r.url)), [
    "https://oauth2.googleapis.com/token",
    "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/" + account + ":generateIdToken",
  ]);
  assert.equal(requests[0].data.get("grant_type"), "refresh_token");
  assert.equal(requests[1].headers.get("authorization"), "Bearer mock-user");
  assert.deepEqual(requests[1].data, { audience });
});

test("metadata sends the Google header and a single encoded audience", async t => {
  const { Gaxios } = require("gaxios");
  const transport = t.mock.method(Gaxios.prototype, "request", async () => ({
    headers: new Headers({ "Metadata-Flavor": "Google" }), data: jwt(),
  }));
  assert.equal(await googleIdToken(audience), jwt());
  assert.equal(transport.mock.callCount(), 1);
  const request = transport.mock.calls[0].arguments[0];
  assert.equal(request.headers.get("Metadata-Flavor"), "Google");
  const url = new URL(request.url);
  assert.equal(url.origin, "http://169.254.169.254");
  assert.equal(url.pathname, "/computeMetadata/v1/instance/service-accounts/default/identity");
  assert.deepEqual(url.searchParams.getAll("audience"), [audience]);
});
