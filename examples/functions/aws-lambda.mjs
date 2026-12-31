import { awsIdToken } from "../../node/aws.mjs";
import { exchangeToken } from "../../node/wif.mjs";

const { SF_HOST, SF_CLIENT_ID, SF_AUDIENCE } = process.env;

export async function handler() {
  const idToken = await awsIdToken(SF_AUDIENCE);
  const { accessToken, instanceUrl } = await exchangeToken({
    instanceUrl: SF_HOST,
    clientId: SF_CLIENT_ID,
    idToken,
  });

  // Call the Salesforce API. Replace this query with your own request.
  const query = encodeURIComponent("SELECT Id, Username FROM User LIMIT 1");
  const response = await fetch(`${instanceUrl}/services/data/v68.0/query?q=${query}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) throw new Error(`Salesforce API returned HTTP ${response.status}.`);
  const { records } = await response.json();
  return records;
}
