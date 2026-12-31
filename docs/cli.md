# Use Salesforce WIF with the Salesforce CLI

The plugin obtains an OIDC ID token, exchanges it for a Salesforce API session, and saves a CLI login. Use ordinary `sf` commands against that login. Finish with **`sf org logout wif`** to revoke the session.

## Run in the cloud

Choose the [CLI container](../examples/container) to run an existing script on EC2, ECS, CodeBuild or Cloud Run jobs. Choose [direct API calls](../examples/functions) to process data inside a Lambda or Cloud Run function. Both use the [workload identity and exchange steps](cloud.md). Neither example requires a cloud CLI at runtime.

## Before you start

Ask an administrator to [set up WIF](setup.md) with a dedicated local ECA, a default handler, and a mapping for your job. The **Target Username** determines API access. The handler's Run As privileges stay with the execution account.

Assign **WIF Access** to the active target user and preauthorize it on the app. The plugin needs API access and permission to read the user's own `User.Id` and `User.Username`. Grant business data permissions separately. Metadata operations may require `ModifyAllData` or `ModifyMetadata`. A data query alone does not justify either permission.

Get these values from the administrator. Never derive the destination from an incoming token.

| Variable | Value |
|---|---|
| `SF_HOST` | HTTPS My Domain URL without a trailing slash |
| `SF_CLIENT_ID` | Consumer key of the dedicated ECA in that org |
| `SF_AUDIENCE` | Exact audience registered for that org and app |
| `SF_EXPECTED_USER_ID` | 18-character target user ID for the container and function examples |

## Install the plugin

Run these commands at the repository root with Node.js 24. Skip the first line if you already have the Salesforce CLI.

```bash
npm install --global @salesforce/cli@2.155.7
npm ci --prefix cli --ignore-scripts
sf plugins link "$PWD/cli" --no-install
sf org login wif --help
```

Link only a trusted checkout. The CLI loads the plugin before other commands as well. Keep the linked directory in place while using it. The install copies the local `node/` package. Repeat `npm ci --prefix cli --ignore-scripts` after updating that package.

## Log in and run a query

The example uses `command`. Set `WIF_ISSUER` to the absolute path of a trusted executable. It receives the requested audience in `WIF_AUDIENCE` and must write one ID token to standard output. For a built-in provider, replace `--provider command --token-command "$WIF_ISSUER"` with one of the alternatives below.

| Environment | Flags |
|---|---|
| AWS role | `--provider aws` |
| Google Cloud attached service account | `--provider gcp` |
| Google Cloud service account impersonation | `--provider gcp --impersonate-service-account "$SERVICE_ACCOUNT_EMAIL"` |
| GitHub Actions | `--provider github` |

For AWS, set `AWS_REGION` or configure the profile region. For a PC using Google impersonation, first run `gcloud auth application-default login` as the user with OpenID token creation rights on the target. The plugin reads user ADC on each login or renewal. Do not install user ADC or a key file on the cloud job.

Review the [provider requirements](../cli/README.md#id-token-providers) first. The following commands display the username and query results. Use a private terminal with tracing disabled.

```bash
set +x
export SF_DISABLE_LOG_FILE=true SF_DISABLE_TELEMETRY=true
sf org login wif --provider command --token-command "$WIF_ISSUER" \
  --instance-url "$SF_HOST" --client-id "$SF_CLIENT_ID" \
  --audience "$SF_AUDIENCE" --alias wif
```

Check the returned username before proceeding. If it differs from the expected target, skip the query and revoke the session immediately.

```bash
sf data query -o wif --query 'SELECT Id FROM User LIMIT 1'
sf org logout wif -o wif
```

The plugin refuses to overwrite an existing alias or a login for the same username. Add `--set-default` at login to omit `-o wif` from subsequent queries. This can change the project's default org.

## Renew and revoke sessions

Keep the issuer available through the end of the job. Before supported commands, the plugin checks the session and obtains a fresh ID token when necessary. It never replays an operation that failed midway. Check which changes took effect before retrying. See [how renewal works](../cli/README.md#session-renewal).

Always run `sf org logout wif -o wif` after a successful login, including on job failure. The plugin confirms revocation in Salesforce before deleting local authorization. If it cannot confirm revocation, retry after connectivity returns. If a runner terminates early, ask the administrator to [check active sessions](setup.md#stop). Standard `sf org logout` alone can leave the API session active.

## GitHub Actions

The manual [CLI login workflow](../.github/workflows/cli-login.yml) grants `id-token: write`, installs the CLI and links the plugin, then runs `sf org login wif --provider github` and `sf data query -o wif`. After any successful login, an `always()` step runs `sf org logout wif -o wif` even if a check fails. The workflow suppresses CLI responses and query results.

1. In **Settings → Environments**, create `wif-test` and `wif-unregistered`. Restrict both to trusted branches and reviewers. Follow the [GitHub Actions setup](setup.md#github-actions) and register only the subject for `wif-test`. Use an extra condition on `claims.ref` if needed.
2. Set the same `SF_HOST` and `SF_CLIENT_ID` secrets in both environments. In the authorized environment, add `SF_EXPECTED_USER_ID` with the target user's **18-character ID**. Set the same `SF_AUDIENCE` secret in both. The default is `urn:salesforce-wif:github-check`.
3. Open **Actions → WIF CLI login check → Run workflow**. Run the following checks in order from the same branch.

| Environment | Expected result | Pass condition |
|---|---|---|
| `wif-test` | `allow` | One user matches the expected ID and the login username, and revocation succeeds. |
| `wif-unregistered` | `deny` | Salesforce returns HTTP 400 for the token exchange. |

A token acquisition or network failure fails either check. HTTP 400 alone does not identify the cause. First establish a successful login, then change only the environment that determines the subject.

## Compatibility

With Salesforce CLI 2.155.7, login, query, renewal, and logout have been verified with `command`. With `aws`, login, query, logout, and rejection of an unregistered role have been verified in AWS CodeBuild. With `gcp`, login, query, and logout have been verified in a Cloud Run job and on a workstation with service account impersonation. An unregistered service account was rejected. In GitHub Actions, login, query, logout, and rejection of an unregistered environment have been verified. The `command` path supports both explicit and default org selection. Three simultaneous commands after session loss obtained one replacement ID token. The exchange response contained no session lifetime. Logout left no active sessions for the target.

The [direct GitHub exchange](../.github/workflows/oidc-exchange.yml) uses a separate Node.js script.

## If you cannot install the plugin

[Exchange the ID token](setup.md#verify) and check the user, scope, and absence of a refresh token. In a disposable shell, keep the resulting access token in an unexported variable named `access_token`. Disable tracing before obtaining it. [Noninteractive CLI login](https://developer.salesforce.com/docs/platform/salesforce-cli-reference/guide/cli_reference_org_login_access-token.html) needs `SF_ACCESS_TOKEN` with `--no-prompt`. Standard input alone is insufficient.

```bash
(
  set +x
  set -euo pipefail
  export SF_DISABLE_LOG_FILE=true SF_DISABLE_TELEMETRY=true
  revoke() {
    printf '%s' "$access_token" | curl -qfsS --max-time 30 -o /dev/null \
      --data-urlencode 'token@-' "$SF_HOST/services/oauth2/revoke" || exit 1
    if [[ $logged_in == yes ]]; then sf org logout -o wif --no-prompt >/dev/null 2>&1; fi
  }
  logged_in=no
  trap revoke EXIT
  SF_ACCESS_TOKEN="$access_token" sf org login access-token \
    --instance-url "$SF_HOST" --alias wif --no-prompt >/dev/null 2>&1
  logged_in=yes
  sf data query -o wif --query 'SELECT Id FROM User LIMIT 1' >/dev/null 2>&1
)
```

This fallback has no automatic renewal. The exit trap calls the [Salesforce revocation endpoint](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_revoke_token.htm&language=en_US&type=5) even on failure. If revocation fails, check the session in Setup.
