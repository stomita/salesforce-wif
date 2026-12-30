# sf-plugin-wif

Use the [CLI guide](../docs/cli.md) for installation, login, GitHub Actions, and cleanup. This reference covers provider behavior, output formats, renewal, and development.

## ID token providers

Both `sf org login wif` and `sf wif token` require `--provider` and `--audience`. The issuer and its credentials must remain available for renewal.

### GitHub Actions (`github`)

Grant the job `id-token: write`. The plugin uses the runner's `ACTIONS_ID_TOKEN_REQUEST_URL` and `ACTIONS_ID_TOKEN_REQUEST_TOKEN` to [request an ID token](https://docs.github.com/en/actions/reference/security/oidc#methods-for-requesting-the-oidc-token). It accepts only HTTPS endpoints under `*.actions.githubusercontent.com`. Register the exact [job subject](../docs/setup.md#github-actions) in Salesforce.

### Google Cloud (`gcp`)

By default the plugin requests an ID token for the attached service account from the [metadata server](https://docs.cloud.google.com/docs/authentication/get-id-token). For impersonation, specify `--impersonate-service-account SERVICE_ACCOUNT_EMAIL`.

Enable `iamcredentials.googleapis.com` and grant the caller [Service Account OpenID Connect Identity Token Creator](https://docs.cloud.google.com/iam/docs/service-account-permissions) (`roles/iam.serviceAccountOpenIdTokenCreator`) on the target service account. This role supplies `iam.serviceAccounts.getOpenIdToken`. The plugin runs `gcloud auth print-access-token` for the signed-in caller, then calls [generateIdToken](https://docs.cloud.google.com/iam/docs/reference/credentials/rest/v1/projects.serviceAccounts/generateIdToken) for the target account and requested audience. It does not need to mint an access token for the target account.

For Google-issued service account ID tokens, use `https://accounts.google.com` as Issuer and `https://www.googleapis.com/oauth2/v3/certs` as JWKS URL. Match the service account's numeric `sub` as a **string**. The email field is a separate identifier. The verified impersonation path returned a 21-digit subject, RS256 signature, and 3,600-second lifetime.

### AWS (`aws`)

Use a regional STS endpoint, an authorized IAM role, and an AWS CLI version that supports [aws sts get-web-identity-token](https://docs.aws.amazon.com/cli/latest/reference/sts/get-web-identity-token.html). The plugin requests RS256 and a single audience. Register the IAM role ARN as Subject and confirm the issuer's exact claims. The verified role token had a string audience and the default lifetime of 300 seconds. An array audience fails validation.

### Local executable (`command`)

Specify `--token-command /absolute/path/to/issuer`. The plugin invokes this executable without arguments or shell expansion, passing the audience in `WIF_AUDIENCE`. Write exactly one ID token to standard output. If you need arguments or pipes, put them in a trusted wrapper.

Renewal runs the executable with the caller's privileges. It can read inherited environment variables. The plugin removes `SF_ACCESS_TOKEN`, `SFDX_ACCESS_TOKEN`, and `ACTIONS_ID_TOKEN_REQUEST_TOKEN` from subprocess environments. Protect the executable, its parent directories, and the search path for `aws` and `gcloud`. Avoid executable paths in untrusted checkouts.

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
npm ci --prefix cli --ignore-scripts
npm --prefix cli test
```

The tests link the plugin into a temporary home directory and run the real CLI. They simulate issuance, exchange, REST, revocation, and SOQL and substitute local executables for AWS CLI and gcloud. Coverage includes regular login protection, expiry, concurrent commands, use of the renewed session by the original command, output filtering, and revocation failures. The development environment uses macOS and CLI 2.155.7. Other CLI versions and Windows remain unverified.
