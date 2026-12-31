import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { check, WifError } from "./token.mjs";

// Follow ADC precedence, but allow only user ADC and attached identities.
// Select the typed client ourselves: generic ADC can load signing keys and
// project ID discovery can run a CLI. Neither is needed to request an ID token.
async function userCredentials() {
  const env = process.env;
  const explicit = env.GOOGLE_APPLICATION_CREDENTIALS || env.google_application_credentials;
  const dir = env.CLOUDSDK_CONFIG || (process.platform === "win32"
    ? env.APPDATA && join(env.APPDATA, "gcloud")
    : env.HOME && join(env.HOME, ".config", "gcloud"));
  if (!explicit && !dir) return;
  let json;
  try {
    json = JSON.parse(await readFile(explicit || join(dir, "application_default_credentials.json"), "utf8"));
  } catch (e) {
    if (!explicit && e.code === "ENOENT") return;
    throw new WifError("Cannot read Google Application Default Credentials.");
  }
  check(json?.type === "authorized_user" && !Object.hasOwn(json, "private_key"),
    "Service account keys and other non-user ADC files are disabled. Use an attached identity or user ADC.");
  return json;
}

async function deadline(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new WifError("Google ID token request timed out.")), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

export async function googleIdToken(audience, account) {
  const credentials = await userCredentials();
  const { Compute, UserRefreshClient } = await import("google-auth-library");
  if (!account) {
    check(!credentials, "User ADC requires --impersonate-service-account. For metadata, remove the ADC file.");
    // Compute.fetchIdToken in 11.4.1 interpolates the audience into the query.
    return deadline(new Compute().fetchIdToken(encodeURIComponent(audience)), 4000);
  }

  check(/^[\w.-]+@[\w.-]+\.gserviceaccount\.com$/.test(account), "Invalid Google service account.");
  check(credentials, "Set up user ADC with gcloud auth application-default login.");
  const caller = new UserRefreshClient({
    transporterOptions: { redirect: "error", timeout: 10000, signal: AbortSignal.timeout(10000) },
  });
  caller.fromJSON(credentials);
  // Authenticate as the caller. Never request an access token for the target.
  try {
    const result = await deadline(caller.request({
      url: "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/" + account + ":generateIdToken",
      method: "POST", data: { audience }, redirect: "error", retry: false, timeout: 10000,
      signal: AbortSignal.timeout(10000),
    }), 10000);
    return result.data.token;
  } catch (error) {
    const code = error.response?.status;
    if (Number.isInteger(code)) throw new WifError("ID token request rejected by Google Cloud (HTTP " + code +
      "). Check user ADC and roles/iam.serviceAccountOpenIdTokenCreator.");
    throw error;
  }
}
