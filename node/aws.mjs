import { check } from "./token.mjs";

// Reuse the SDK connection pool across warm invocations, never the JWT.
let sts;

export async function awsIdToken(audience) {
  const { GetWebIdentityTokenCommand, STSClient } = await import("@aws-sdk/client-sts");
  if (!sts) {
    const client = new STSClient({
      region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || undefined,
      useGlobalEndpoint: false,
      ignoreConfiguredEndpointUrls: true,
    });
    const region = await client.config.region().catch(() => "");
    check(region && region !== "aws-global", "Set AWS_REGION or configure a region in your AWS profile. STS requires a regional endpoint.");
    sts ??= client;
  }
  const { WebIdentityToken } = await sts.send(
    new GetWebIdentityTokenCommand({ Audience: [audience], SigningAlgorithm: "RS256" }),
    { abortSignal: AbortSignal.timeout(10000) },
  );
  return WebIdentityToken;
}
