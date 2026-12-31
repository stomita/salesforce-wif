import { googleIdToken } from "../../node/google.mjs";
import { checkAccess } from "./check.mjs";

export async function checkSalesforce(_request, response) {
  try {
    await checkAccess(googleIdToken);
    response.status(204).end();
  } catch {
    response.status(502).end();
  }
}
