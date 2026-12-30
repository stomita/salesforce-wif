# Salesforce Workload Identity Federation

Let a CI job or cloud workload call Salesforce APIs as an existing user. The workload exchanges a short-lived OpenID Connect (OIDC) ID token for a Salesforce session. It needs no Salesforce client secret, signing key, or refresh token.

Administrators decide which issuers to trust and which Salesforce user each workload can access. Multiple jobs can share one integration user or use separate accounts. Add a compatible issuer or restrict a job to a branch by changing configuration in Setup. No Apex changes are required.

## What you need

- A Salesforce org with API access and **no namespace registered on the org itself**. Salesforce supports token exchange handlers in Enterprise, Performance, Unlimited, and Developer Editions. The verified environment is Developer Edition with API v68.0.
- An active Salesforce user with the permissions the job needs. The handler's **Run As** user executes Apex. The **Target Username** determines whose data the job can access.
- An issuer that signs ID tokens with RS256, publishes its keys over HTTPS, and supports a single string audience specific to this org and app. See [token requirements and trust boundaries](DESIGN.md).

## Install and configure

Install ForceScript 0.2.0.1 and deploy WIF from source. You need Git, Salesforce CLI, and an authenticated administrator connection. Replace `your-org` with the alias of the destination org. Check the [prerequisites](docs/setup.md#prerequisites) first.

```bash
git clone https://github.com/stomita/salesforce-wif.git
cd salesforce-wif
sf package install --package 04tHt000000xRuaIAE -o your-org --wait 15 --security-type AdminsOnly
sf project deploy start --source-dir force-app -o your-org
```

Wait for the installation to succeed before deploying. Deploy only `force-app`. The [administrator guide](docs/setup.md) walks through the remaining steps in Setup.

1. Create one dedicated local External Client App (ECA). Enable token exchange in both settings and policies, turn off the secret requirement, and preauthorize **WIF Access**. Assign it to the target user.
2. Create a token exchange handler using `WifHandler`. Make it the app's default, select a Run As user, and enable the handler.
3. Allow the issuer's public key endpoint. Add an **OIDC Provider** and a **Workload Identity** for the exact subject. You can start with the [optional GitHub Actions, Google Cloud, and AWS examples](examples/README.md). Replace all placeholders and check the mapping before enabling the records.

## Make your first connection

Ask the administrator for the My Domain URL, consumer key, audience, and expected 18-character target user ID. Request an ID token with that audience. Send the token only to the approved My Domain.

The following Node.js example uses [exchange.mjs](scripts/exchange.mjs) from the repository root. Supply the ID token in memory as `idToken` and the other values from trusted configuration. The helper sends the OAuth token exchange request and keeps the access token private.

```js
import { exchange } from './scripts/exchange.mjs'

export async function checkAccess({ host, clientId, idToken, expectedUserId }) {
  if (!/^005[A-Za-z0-9]{15}$/.test(expectedUserId)) throw new Error('Invalid target ID')
  const session = await exchange(host, clientId, idToken)
  try {
    if (!session.ok || session.user?.slice(0, 15) !== expectedUserId.slice(0, 15) ||
        session.scope !== 'api' || session.refresh) {
      throw new Error('Unexpected Salesforce login result')
    }
    const response = await session.api('sobjects')
    if (response.status !== 200) throw new Error('Salesforce API check failed')
  } finally {
    await session.revoke()
  }
}
```

[Verify access](docs/setup.md#verify) to both allowed and restricted records. Keep tokens out of logs, command arguments, and files. **An ID token can be reused until it expires. Salesforce sessions can outlive it.** [Stop new exchanges and revoke existing sessions](docs/setup.md#stop) separately.

## Salesforce CLI

The [CLI plugin](docs/cli.md) obtains an ID token, logs in, and renews an expired session before supported commands. It supports GitHub Actions, Google Cloud, AWS, and a trusted local command. For example, after linking the plugin on an AWS workload with an authorized role, run the following in a private terminal.

```bash
set +x
sf org login wif --provider aws --instance-url "$SF_HOST" \
  --client-id "$SF_CLIENT_ID" --audience "$SF_AUDIENCE" --alias wif
# Check the returned username before querying.
sf data query -o wif --query 'SELECT Id FROM User LIMIT 1'
sf org logout wif -o wif
```

Always run `sf org logout wif` after a successful login, even if the query fails. See [provider requirements](cli/README.md#id-token-providers) for the AWS CLI command and other options.

## GitHub Actions

Give the job `id-token: write` and use a protected environment. Register [your repository's exact subject](docs/setup.md#github-actions) and restrict branches with an extra condition when needed. The [direct exchange workflow](.github/workflows/oidc-exchange.yml) uses Node.js. The [CLI workflow](.github/workflows/cli-login.yml) checks the target user and revokes the session in a cleanup step. See [CLI workflow setup](docs/cli.md#github-actions) for secrets and expected results.

## Contributing

Read the [design](DESIGN.md) before changing authentication behavior. For plugin changes, run the [offline CLI tests](cli/README.md#development). For Apex changes, use a **new disposable scratch org**. The scripts require Bash, Node.js 24, the npm distribution of Salesforce CLI (tested with 2.155.7), and an authenticated Developer Edition Dev Hub. Set `WIF_HUB` to its alias. Allow one free Salesforce Integration license and one free Salesforce license in addition to the administrator.

```bash
scripts/dev.sh scratch wif-dev-demo
scripts/dev.sh install wif-dev-demo "$(node -p 'require("./sfdx-project.json").packageAliases["ForceScript@0.2.0-1"]')"
scripts/dev.sh deploy wif-dev-demo
scripts/dev.sh configure wif-dev-demo
scripts/dev.sh test wif-dev-demo
```

The [development fixtures](dev) provide a sample ECA and handler for these tests. Run the tests serially in an empty scratch org. They change access and handler settings and serve test public keys through `https://httpbingo.org/base64/`. After an interruption, check active sessions and temporary settings.

## License

[MIT](LICENSE)
