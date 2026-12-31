import { withSalesforce } from "../../node/wif.mjs";

export async function checkAccess(getIdToken) {
  return withSalesforce(getIdToken, async (get) => {
    const response = await get("sobjects");
    await response.body?.cancel();
    if (response.status !== 200) throw new Error("Salesforce API check failed.");
  });
}
