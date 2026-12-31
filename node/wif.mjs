import { exchange, myDomain } from "./exchange.mjs";

// Exchange an ID token for a Salesforce access token.
export async function exchangeToken({ instanceUrl, clientId, idToken }) {
  const session = await exchange(instanceUrl, clientId, idToken);
  if (!session.ok)
    throw new Error("Salesforce rejected token exchange (HTTP " + session.status + ")" +
      (session.error ? ": " + session.error : "") + ".");
  return { accessToken: session.accessToken, instanceUrl: myDomain(instanceUrl), userId: session.user };
}
