import { awsIdToken } from "../../node/aws.mjs";
import { checkAccess } from "./check.mjs";

export async function handler() {
  try {
    await checkAccess(awsIdToken);
    return { ok: true };
  } catch {
    // Lambda logs uncaught errors. Never propagate SDK errors or response bodies.
    throw new Error("WIF check failed.");
  }
}
