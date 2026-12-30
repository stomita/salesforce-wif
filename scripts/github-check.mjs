// Runs inside GitHub Actions. Prints outcomes only, never tokens or org details.
import { exchange } from "./exchange.mjs";

const {
  ACTIONS_ID_TOKEN_REQUEST_URL: url,
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: bearer,
  SF_HOST: host,
  SF_CLIENT_ID: clientId,
  EXPECT: expect,
} = process.env;
if (!url || !bearer || !host || !clientId || !["allow", "deny"].includes(expect))
  throw Error("Missing workflow configuration");

const audience = "urn:salesforce-wif:github-check";
const response = await fetch(url + "&audience=" + encodeURIComponent(audience), {
  headers: { Authorization: "Bearer " + bearer },
  redirect: "error",
});
if (!response.ok) throw Error("GitHub did not issue an ID token");
const { value: jwt } = await response.json();

// The subject and ref name this public repository and are what an admin registers.
const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
console.log("sub", claims.sub);
console.log("ref", claims.ref);

const session = await exchange(host, clientId, jwt);
console.log("exchange", session.status, session.error ?? "");
let passed;
if (session.ok) {
  try {
    const api = await session.api("sobjects");
    console.log("rest", api.status, "scope", session.scope, "refresh", session.refresh);
    passed = expect === "allow" && api.ok && session.scope === "api" && !session.refresh;
  } finally {
    await session.revoke();
    console.log("session revoked");
  }
} else {
  passed = expect === "deny" && session.status === 400;
}
console.log(passed ? "PASS" : "FAIL", "expected", expect);
if (!passed) process.exitCode = 1;
