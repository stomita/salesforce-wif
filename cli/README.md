# sf-plugin-wif

Use the [CLI guide](../docs/cli.md) for installation, login, GitHub Actions, and cleanup. This reference covers provider behavior, output formats, renewal, and development.

## ID token providers

Both `sf org login wif` and `sf wif token` require `--provider` and `--audience`. The issuer and its credentials must remain available for renewal.

### GitHub Actions (`github`)

Grant the job `id-token: write`. The plugin uses the runner's `ACTIONS_ID_TOKEN_REQUEST_URL` and `ACTIONS_ID_TOKEN_REQUEST_TOKEN` to [request an ID token](https://docs.github.com/en/actions/reference/security/oidc#methods-for-requesting-the-oidc-token). It accepts only HTTPS endpoints under `*.actions.githubusercontent.com`. Register the exact [job subject](../docs/setup.md#github-actions) in Salesforce.

### Google Cloud (`gcp`)

Use a dedicated service account per function or job. On Compute Engine, Cloud Run or a suitably configured GKE workload, use the attached account with no credential file. The shared [Google provider](../node/google.mjs) uses the metadata client in `google-auth-library`. It limits the wait for a [metadata ID token](https://docs.cloud.google.com/docs/authentication/get-id-token) to four seconds.

On a workstation, enable `iamcredentials.googleapis.com`. Grant the signed-in user [Service Account OpenID Connect Identity Token Creator](https://docs.cloud.google.com/iam/docs/service-account-permissions) (`roles/iam.serviceAccountOpenIdTokenCreator`) on the dedicated target service account. A new grant can take a few minutes to apply, with HTTP 403 until then. Run `gcloud auth application-default login` once as that user. Use `--provider gcp --impersonate-service-account SERVICE_ACCOUNT_EMAIL`. The plugin authenticates as the **user** and calls [generateIdToken](https://docs.cloud.google.com/iam/docs/reference/credentials/rest/v1/projects.serviceAccounts/generateIdToken) for the **target**. This needs `iam.serviceAccounts.getOpenIdToken` on the target. It never requests an access token for that account. Existing gcloud CLI login alone does not configure ADC.

The provider follows [ADC lookup order](https://docs.cloud.google.com/docs/authentication/application-default-credentials) with a restricted set of credential types. A file from `GOOGLE_APPLICATION_CREDENTIALS` or the local ADC location takes precedence over metadata. Service account keys, impersonated ADC files and external credential files are rejected. Only `authorized_user` ADC with the impersonation flag is allowed. Protect the [local ADC file](https://docs.cloud.google.com/docs/authentication/set-up-adc-local-dev-environment), which contains a user refresh token. The plugin never invokes gcloud.

Use `https://accounts.google.com` as Issuer and `https://www.googleapis.com/oauth2/v3/certs` as JWKS URL. Register the service account's numeric `sub` as a string.

### AWS (`aws`)

Enable [outbound identity federation](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_outbound_getting_started.html) and give a dedicated workload role permission to call `sts:GetWebIdentityToken` for the configured audience. The subject is the role ARN. Everyone using the role shares it, including users of the same IAM Identity Center permission set. It identifies neither a person nor a device or function. Never map a shared or administrator role. Give each Lambda function its own execution role.

Set `AWS_REGION`, `AWS_DEFAULT_REGION` or a shared profile region. The [AWS provider](../node/aws.mjs) uses regional STS, RS256, one audience and the [SDK credential chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html). Use the workload role or a dedicated local profile with an active SSO session (`AWS_PROFILE`). Temporary environment credentials also work. Check for inherited credentials that could select another role. The plugin never invokes the AWS CLI. See [cloud setup](../docs/cloud.md#aws) for policy and runtime details.

### Local executable (`command`)

Specify `--token-command /absolute/path/to/issuer`. The plugin invokes this executable without arguments or shell expansion, passing the audience in `WIF_AUDIENCE`. Write exactly one ID token to standard output. If you need arguments or pipes, put them in a trusted wrapper.

Renewal runs the executable with the caller's privileges. It can read inherited environment variables. The plugin removes `SF_ACCESS_TOKEN`, `SFDX_ACCESS_TOKEN`, and `ACTIONS_ID_TOKEN_REQUEST_TOKEN` from subprocess environments. Protect the executable, its parent directories and any tools it invokes. Avoid executable paths in untrusted checkouts.

## Inspect a token

```bash
sf wif token --provider github --audience "$SF_AUDIENCE" --json
```

By default the command returns only unverified `alg`, `kid`, `iss`, `sub`, `aud`, `iat`, `exp`, and optional `nbf`. The subject can identify a private workload. Use `--show-token` only with a pipe to a trusted consumer that never logs input. Disable shell tracing and debug logging. With `--show-token --json`, the raw token is the value of `result`.

The client checks JWT structure, RS256, key ID, required claims, timestamps, and an exact single string audience. It rejects expired tokens immediately and allows `iat` and `nbf` up to 60 seconds in the future. The [Salesforce handler](../DESIGN.md) verifies the signature, issuer, extra condition, and target user.

## Command results

With `--json` all three commands return `status: 0`, `result`, and `warnings` on success. Login returns `username`, `alias` if supplied, and `instanceUrl`. Logout returns `username`. On failure check the top-level `message`, `name`, `status`, and `exitCode`. Runtime failures return exit code 1. Argument parsing errors such as missing flags return 2.

Login omits `client_secret` and `token_handler`. It requires exactly the `api` scope and no refresh token. If response validation, user lookup, or local storage fails after exchange, the plugin attempts to revoke the new session.

## Session renewal

The oclif `prerun` hook runs before commands with a `target-org` flag. It resolves `-o`, `--target-org`, or the CLI default. It skips login, logout, help, `--flags-dir`, and ordinary CLI authorizations. There is no mid-command renewal or automatic replay.

- **Known lifetime.** If Salesforce returns `expires_in`, the plugin measures the lifetime from the start of the request. It renews early by the smaller of 60 seconds and 20% of that lifetime. This check cannot detect early administrative revocation.
- **Unknown lifetime.** Each eligible command makes one additional authenticated `GET /services/data/v68.0/sobjects/`. Only HTTP 401 with `INVALID_SESSION_ID` triggers renewal. Other failures, including network and permission errors, stop the command. The plugin never infers session expiry from the external token's `exp` or the Salesforce issue time.
- **Identity continuity.** Renewal checks the org ID, user ID, and username. On mismatch the plugin attempts to revoke the new session and retains the existing authorization. A session replaced before expiry may remain valid until it expires.
- **Concurrency.** Commands can check a session in parallel. Before renewal the plugin takes a per-user lock and reuses any replacement saved by another command. Login and logout share the lock. Wait time is limited to about 45 seconds. The owner updates the lock every 5 seconds. A subsequent attempt can reclaim it after 30 seconds without an update.

Salesforce CLI stores the authorization in `AuthInfo`. The per-user file in `~/.sf/wif/` (mode `0600`) contains the destination, consumer key, acquisition settings, renewal time, and a session fingerprint to detect a replacement login. It contains no ID token or issuer credentials.

## Development

Use Node.js 24 and the npm distribution of Salesforce CLI. From the repository root, run the following commands. No build step is required.

```bash
npm ci --prefix node --ignore-scripts
npm --prefix node test
npm ci --prefix cli --ignore-scripts
npm --prefix cli test
```

The tests link the plugin into a temporary home directory and run the real CLI. They simulate issuance, exchange, REST, revocation, and SOQL and mock both provider SDKs. See [what has been verified live](../docs/cloud.md#verification-boundary). Coverage includes regular login protection, expiry, concurrent commands, use of the renewed session by the original command, output filtering, and revocation failures. The development environment uses macOS and CLI 2.155.7. Other CLI versions and Windows remain unverified.
