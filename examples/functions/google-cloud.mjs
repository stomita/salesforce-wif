import { googleIdToken } from "../../node/google.mjs";
import { exchangeToken } from "../../node/wif.mjs";

const { SF_HOST, SF_CLIENT_ID, SF_AUDIENCE } = process.env;

export async function checkSalesforce(_request, response) {
  const idToken = await googleIdToken(SF_AUDIENCE);
  const { accessToken, instanceUrl } = await exchangeToken({
    instanceUrl: SF_HOST,
    clientId: SF_CLIENT_ID,
    idToken,
  });

  // Call the Salesforce API. Replace this query with your own request.
  const query = encodeURIComponent("SELECT Id, Username FROM User LIMIT 1");
  const result = await fetch(`${instanceUrl}/services/data/v68.0/query?q=${query}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!result.ok) throw new Error(`Salesforce API returned HTTP ${result.status}.`);
  const { records } = await result.json();
  response.json(records);
}
