import { generateKeyPairSync, sign } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  devHandler,
  devHandlerQuery,
  metadata,
  saveMeta,
  one,
  query,
  host,
  record,
  orgId,
  conn,
} from "./org.mjs";
import { writeTrust, removeTrust } from "./trust.mjs";
import { exchange } from "./exchange.mjs";
const refreshProbe = process.argv.includes("--refresh-probe");
const conditionProbe = process.argv.includes("--conditions");
const globalSettings = await metadata(
  "ExtlClntAppGlobalOauthSettings",
  "WifDevGlobal",
);
const client = globalSettings.consumerKey;
if (
  !client ||
  String(globalSettings.isSecretRequiredForTokenExchange) !== "false" ||
  String(globalSettings.isTokenExchangeEnabled) !== "true"
)
  throw Error("Check global settings");
if (
  (
    await conn.tooling.query(
      "SELECT Id FROM TraceFlag WHERE ExpirationDate > " +
        new Date().toISOString(),
    )
  ).totalSize
)
  throw Error("Active debug trace, do not send tokens");
if (
  (await query("SELECT Id FROM OidcProvider__mdt LIMIT 1")).length ||
  (await query("SELECT Id FROM WorkloadIdentity__mdt LIMIT 1")).length
)
  throw Error("Use an empty development scratch org");
if (
  (await conn.metadata.list([{ type: "RemoteSiteSetting" }])).some(
    (x) => x.fullName === "WifDevPublic",
  )
)
  throw Error("WifDevPublic already exists");
const users = {}, usernames = {};
for (const key of ["a", "b"]) {
  const user = await one(
    `SELECT Id,Username FROM User WHERE Username='wif-${key}-${orgId}@example.invalid'`,
  );
  users[key] = user.Id;
  usernames[key] = user.Username;
}
const b64 = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
function provider(kid) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = {
    ...publicKey.export({ format: "jwk" }),
    kid,
    alg: "RS256",
    use: "sig",
  };
  const jwks = JSON.stringify({ keys: [jwk] });
  const url =
    "https://httpbingo.org/base64/" + Buffer.from(jwks).toString("base64");
  const iss = "https://" + kid + ".example.invalid",
    aud = "urn:wif:" + orgId;
  return {
    iss,
    aud,
    url,
    jwks,
    mint(extra = {}, header = {}) {
      const payload = {
        iss,
        aud,
        sub: "job1",
        env: "ci",
        iat: now(),
        exp: now() + 120,
        ...extra,
      };
      const input =
        b64({ alg: "RS256", typ: "JWT", kid, ...header }) + "." + b64(payload);
      return (
        input +
        "." +
        sign("sha256", Buffer.from(input), privateKey).toString("base64url")
      );
    },
  };
}
const a = provider("first"),
  b = provider("second");
const ids = [],
  sessions = [];
async function register(name, provider) {
  const r = await fetch(provider.url, { redirect: "error" });
  if (!r.ok || (await r.text()) !== provider.jwks)
    throw Error("Public JWKS unavailable");
  ids.push(await writeTrust("OidcProvider", name, {
    Issuer: provider.iss, Audience: provider.aud, JwksUrl: provider.url, Enabled: true,
  }));
}
const primary = {
  Provider: "WifDevFirst", Subject: "job1", Enabled: true,
  TargetUsername: usernames.a,
  ExtraCondition: 'claims.env === "ci"',
};
async function change(overrides) {
  await writeTrust("WorkloadIdentity", "WifDevJob1", { ...primary, ...overrides }, true);
}
async function check(label, token, user, handler) {
  const session = await exchange(host, client, token, handler);
  if (session.ok) sessions.push(session);
  const match = user
    ? session.ok && session.user?.slice(0, 15) === users[user].slice(0, 15)
    : !session.ok && session.status === 400;
  console.log(
    label,
    session.status,
    session.error ?? "",
    match ? "PASS" : "FAIL",
    session.ok ? { scope: session.scope, refresh: session.refresh } : "",
  );
  if (
    !match ||
    (session.ok &&
      (session.refresh !== refreshProbe ||
        (!refreshProbe && session.scope !== "api")))
  )
    throw Error("Unexpected exchange: " + label);
  return session;
}
try {
  await saveMeta("RemoteSiteSetting", {
    fullName: "WifDevPublic",
    isActive: true,
    disableProtocolSecurity: false,
    url: "https://httpbingo.org",
  });
  await register("WifDevFirst", a);
  await register("WifDevSecond", b);
  ids.push(await writeTrust("WorkloadIdentity", "WifDevJob1",
    { ...primary, ExtraCondition: conditionProbe ? null : primary.ExtraCondition }));
  ids.push(await writeTrust("WorkloadIdentity", "WifDevJob2", { ...primary, Subject: "job2" }));
  ids.push(await writeTrust("WorkloadIdentity", "WifDevJob3", {
    ...primary, Provider: "WifDevSecond", TargetUsername: usernames.b,
  }));
  if (conditionProbe) {
    const jwt = a.mint({
      repository_id: "12345678",
      ref: "refs/heads/release/1",
      context: { trusted: true, environments: ["stage", "prod"] },
    });
    const cases = [
      ["none", null, "a"],
      ["simple", 'claims.env === "ci"', "a"],
      ["complex", 'claims.repository_id === "12345678" && ' +
        '(claims.ref === "refs/heads/main" || claims.ref?.startsWith("refs/heads/release/") === true) && ' +
        'claims.context.trusted === true && claims.context.environments.includes("prod")', "a"],
      ["after255", "true" + " ".repeat(260) + "&& false"],
      ["overlength", "true" + " ".repeat(1020) + "|| true"],
      ["false", 'claims.env === "prod"'],
      ["runtime", "claims.absent.value === 1"],
      ["syntax", "claims."],
      ["string", '"true"'],
      ["number", "1"],
      ["missing", "claims.absent"],
      ["restored", 'claims.env === "ci"', "a"],
    ];
    for (const [label, expression, user] of cases) {
      if (expression !== null) await change({ ExtraCondition: expression });
      const s = await check(label, jwt, user);
      if (user && !(await s.api("sobjects")).ok) throw Error("REST failed");
      if (!user && s.error !== "invalid_request") throw Error("Unexpected denial");
    }
  } else if (refreshProbe) {
    const type = "ExtlClntAppOauthSettings";
    const oauth = await metadata(type, "WifDevOauth");
    if (oauth.commaSeparatedOauthScopes !== "Api")
      throw Error("Expected Api only");
    try {
      await saveMeta(type, {
        ...oauth,
        commaSeparatedOauthScopes: "Api, RefreshToken",
      });
      console.log(
        "readback scopes",
        (await metadata(type, "WifDevOauth")).commaSeparatedOauthScopes,
      );
      await check("refresh probe", a.mint(), "a");
    } finally {
      await saveMeta(type, oauth);
    }
  } else {
    const jwt = a.mint({ exp: now() + 12 });
    const session = await check("valid", jwt, "a");
    await check("reuse", jwt, "a");
    const active = await query(
      `SELECT SessionType,NumSecondsValid FROM AuthSession WHERE UsersId='${users.a}'`,
    );
    console.log(
      "Session settings",
      active.map((s) => [s.SessionType, s.NumSecondsValid]),
    );
    for (const path of [
      "sobjects",
      "query?q=SELECT+Id+FROM+Account+LIMIT+1",
    ]) {
      const response = await session.api(path);
      const code = response.ok ? "OK" : (await response.json())[0]?.errorCode;
      console.log(path, response.status, code);
      if (path === "sobjects" ? !response.ok : code !== "INVALID_TYPE")
        throw Error("Unexpected API rights");
    }
    await check("fixed", a.mint({ sub: "job2" }), "a", devHandler);
    await check("second", b.mint(), "b");
    await check(
      "user claim ignored",
      a.mint({ user_id: users.b, username: "admin" }),
      "a",
    );
    await check("iat within skew", a.mint({ iat: now() + 30 }), "a");
    await check("nbf within skew", a.mint({ nbf: now() + 30 }), "a");
    for (const [label, token] of Object.entries({
      signature: b.mint({ iss: a.iss }, { kid: "first" }),
      noIat: a.mint({ iat: undefined }),
      futureIat: a.mint({ iat: now() + 180, exp: now() + 300 }),
      arrayAudience: a.mint({ aud: [a.aud] }),
      expired: a.mint({ exp: now() - 60 }),
      future: a.mint({ nbf: now() + 180, exp: now() + 300 }),
      issuer: a.mint({ iss: "unknown" }),
      audience: a.mint({ aud: "other" }),
      subject: a.mint({ sub: "JOB1" }),
      claims: a.mint({ env: "dev" }),
      algorithm: a.mint({}, { alg: "none" }),
    }))
      await check(label, token);
    await sleep(13000);
    await check("same JWT after exp", jwt);
    console.log("API after exp", (await session.api("sobjects")).status);
    await change({ Enabled: false });
    await check("disabled identity", a.mint());
    await change({});
    await check("restored identity", a.mint(), "a");
    ids.push(await writeTrust("WorkloadIdentity", "WifDevDuplicate", primary));
    await check("duplicate identity", a.mint());
    await removeTrust(ids.at(-1));
    ids.pop();
    await register("WifDevDupProvider", a);
    await check("duplicate provider", a.mint());
    await removeTrust(ids.at(-1));
    ids.pop();
    await check("restored unique", a.mint(), "a");
    const handler = (await one(devHandlerQuery)).Id;
    try {
      await record("OauthTokenExchangeHandler", handler, { IsEnabled: false });
      await check("disabled handler", a.mint());
      console.log(
        "API after handler disabled",
        (await session.api("sobjects")).status,
      );
    } finally {
      await record("OauthTokenExchangeHandler", handler, { IsEnabled: true });
    }
    await check("restored handler", a.mint(), "a");
    const assignment = await one(
      `SELECT Id,PermissionSetId FROM PermissionSetAssignment WHERE AssigneeId='${users.a}' AND PermissionSet.Name='WifAccess'`,
    );
    await record("PermissionSetAssignment", assignment.Id);
    try {
      await check("no ECA permission", a.mint());
    } finally {
      await record("PermissionSetAssignment", null, {
        AssigneeId: users.a,
        PermissionSetId: assignment.PermissionSetId,
      });
    }
    await check("restored permission", a.mint(), "a");
    await record("User", users.b, { IsActive: false });
    try {
      await check("inactive user", b.mint());
    } finally {
      await record("User", users.b, { IsActive: true });
    }
    await check("active user", b.mint(), "b");
  }
} finally {
  for (const s of sessions)
    await s.revoke().catch(() => {
      console.error("revoke failed");
      process.exitCode = 1;
    });
  for (const id of ids.reverse())
    await removeTrust(id).catch(() => {
      console.error("rule cleanup failed");
      process.exitCode = 1;
    });
  const removed = await conn.metadata.delete(
    "RemoteSiteSetting",
    "WifDevPublic",
  );
  if (String(removed.success) !== "true")
    throw Error("Remote Site cleanup failed");
}
