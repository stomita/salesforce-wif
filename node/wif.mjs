import { inspect } from "./token.mjs";
import { exchange, myDomain } from "./exchange.mjs";

// Each invocation owns its session. Neither the access token nor the raw
// OAuth response is passed to application code.
export async function withSalesforce(getIdToken, run, env = process.env) {
  const host = myDomain(env.SF_HOST);
  const { SF_CLIENT_ID: clientId, SF_AUDIENCE: audience, SF_EXPECTED_USER_ID: expected } = env;
  if (typeof expected !== "string" || !/^005[A-Za-z0-9]{15}$/.test(expected) ||
      typeof clientId !== "string" || !clientId.trim() ||
      typeof audience !== "string" || !audience.trim() || audience.length > 255 ||
      typeof getIdToken !== "function" || typeof run !== "function")
    throw new Error("Invalid WIF configuration.");

  let token;
  try {
    token = await getIdToken(audience);
  } catch {
    throw new Error("ID token acquisition failed.");
  }
  inspect(token, audience);
  const session = await exchange(host, clientId, token);
  try {
    if (!session.ok || session.scope !== "api" || session.refresh ||
        (session.user !== expected && session.user !== expected.slice(0, 15)))
      throw new Error("Unexpected Salesforce login result.");
    return await run(session.api);
  } finally {
    await session.revoke();
  }
}
