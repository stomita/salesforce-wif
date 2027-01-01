# sf-plugin-wif reference

This page has the details of each ID token provider, the output of the commands, and how sessions are renewed. To install the plugin and log in for the first time, start with the [CLI guide](../docs/cli.md).

## ID token providers

`--provider` tells the plugin where to get the ID token. The plugin asks again when it renews the session, so the source must stay available until the workload finishes.

### GitHub Actions (`github`)

Give the job the `id-token: write` permission. This works on GitHub.com. On GitHub Enterprise Server, use [`command`](#any-other-issuer-command).

### AWS (`aws`)

The plugin uses the [AWS SDK's default credentials](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html), so a role attached to the service is found automatically. On a workstation, choose a profile with `AWS_PROFILE`.

- Set the region with `AWS_REGION`, `AWS_DEFAULT_REGION`, or the profile.
- The role needs [permission to get ID tokens](../docs/cloud.md#aws).

### Google Cloud (`gcp`)

On Cloud Run, Compute Engine, and GKE, the plugin gets the token for the service account that the workload [runs as](../docs/cloud.md#google-cloud). Nothing needs to be configured in the workload.

On a workstation, the plugin can act as a service account through your own Google login.

1. Enable the API `iamcredentials.googleapis.com` in the project.
2. On that service account, grant yourself the [Service Account OpenID Connect Identity Token Creator](https://docs.cloud.google.com/iam/docs/service-account-permissions) role.
3. Run `gcloud auth application-default login` once.
4. Log in with `--provider gcp --impersonate-service-account SERVICE_ACCOUNT_EMAIL`.

Service account key files are not supported.

### Any other issuer (`command`)

Write a small program that prints one ID token to standard output, and pass its absolute path in `--token-command`. The plugin sets the environment variable `WIF_AUDIENCE` to the audience you specified. It runs the program without arguments, so put any arguments inside the program.

The program runs with your privileges at login and at each renewal. Make sure that nobody else can change it.

## Inspect a token

If a login is rejected, compare what the workload really sends with what is registered in Salesforce.

```bash
sf wif token --provider github --audience urn:example:salesforce:finance --json
```

This shows the issuer (`iss`), subject (`sub`), audience (`aud`), timestamps, algorithm, and key ID, and does not contact Salesforce. The plugin does not verify the signature. The [Salesforce handler](../DESIGN.md) does.

`--show-token` returns the token itself instead. Anyone who has it can log in as the workload until it expires, so never let it reach a log.

## Set up an org without questions

`sf wif setup` asks its questions in a terminal. In a script, answer them with flags and add `--no-prompt`, which also skips the confirmation.

```bash
sf wif setup -o your-org --app-name "Salesforce WIF" --run-as admin@example.com --no-prompt --json
```

Without `--app-name`, the app is called `Salesforce WIF`. Without `--run-as`, the handler runs as the user of the login. If an app with that name exists, the command uses it. It turns on token exchange without a secret, limits the app to approved users, and adds **WIF Access** to its permission sets. It keeps the app's scopes and callback URL.

## Output and exit codes

With `--json`, all commands return `status`, `result`, and `warnings` on success.

| Command | `result` |
|---|---|
| `sf org login wif` | `username`, `instanceUrl`, and `alias` if you set one |
| `sf wif setup` | `instanceUrl` and `clientId`, the consumer key |
| `sf wif token` | The claims above, or the token with `--show-token` |

On failure, `message` explains the error. The exit code is 1, or 2 if a required flag is missing or a flag is unknown.

## Session renewal

Before each `sf` command that uses a WIF login, the plugin checks whether the session is still valid. If it is not, the plugin gets a new ID token and logs in again.

The new session must belong to the same org and user as before. If it does not, the command fails.

The Salesforce CLI stores the session in the same way as any other login. The plugin keeps what it needs for renewal, such as the consumer key and the provider, in `~/.sf/wif/`. It never stores ID tokens.

## Development

Use Node.js 24 and the npm distribution of the Salesforce CLI. Run these commands from the repository root. There is no build step.

```bash
npm ci --prefix node --ignore-scripts
npm --prefix node test
npm ci --prefix cli --ignore-scripts
npm --prefix cli test
```

The tests run the real CLI in a temporary home directory against simulated AWS, Google Cloud, and Salesforce responses. They have been run on macOS with CLI 2.155.7. Windows and other CLI versions have not been tested.
