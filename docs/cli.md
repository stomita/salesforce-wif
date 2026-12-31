# Use Salesforce WIF with the Salesforce CLI

This plugin adds a login command to the Salesforce CLI (`sf`). The command lets a workload, such as a CI job or a container, sign in with an ID token from its platform, without a stored Salesforce secret. After that, ordinary `sf` commands work as they do with any other login.

| Command | What it does |
|---|---|
| `sf org login wif` | Gets an ID token, exchanges it for a Salesforce session, and saves the login under an alias |
| `sf wif token` | Gets an ID token and shows selected claims, to [compare with the settings in Salesforce](../cli/README.md#inspect-a-token) |

## Install the plugin

Run these commands at the root of a clone of this repository with Node.js 24. Skip the first line if you already have the Salesforce CLI.

```bash
npm install --global @salesforce/cli@2.155.7
npm ci --prefix cli --ignore-scripts
sf plugins link "$PWD/cli" --no-install
sf org login wif --help
```

The CLI runs the plugin from the clone, so keep the directory in place. After updating the clone, repeat the `npm ci` command.

## Before you log in

Ask an administrator to [set up WIF](setup.md), create a Workload Identity for your workload, and give its target user access to the data your workload needs. The target user is the Salesforce user that your workload acts as.

Get three values from the administrator. You pass them to the login command as flags.

| Flag | Value |
|---|---|
| `--instance-url` | The org's My Domain URL, such as `https://example.my.salesforce.com` |
| `--client-id` | Consumer key of the External Client App in that org |
| `--audience` | The audience registered in the org for your workload's provider |

## Log in and run a query

Choose the provider for the place where the workload runs.

| Where the workload runs | Flags |
|---|---|
| GitHub Actions | `--provider github` |
| AWS, with an IAM role | `--provider aws` |
| Google Cloud, such as Cloud Run or a virtual machine | `--provider gcp` |
| Your own computer, using a Google Cloud service account | `--provider gcp --impersonate-service-account SERVICE_ACCOUNT_EMAIL` |
| Anywhere else | `--provider command --token-command /path/to/issuer` |

Each has its own [requirements](../cli/README.md#id-token-providers), such as an AWS region or a prior `gcloud` login.

This example logs in from AWS. Replace the three values with yours.

```bash
sf org login wif --provider aws \
  --instance-url https://example.my.salesforce.com \
  --client-id YOUR_CONSUMER_KEY \
  --audience urn:example:salesforce:finance \
  --alias wif
```

The command shows the username it logged in as. If it is not the one you expect, ask the administrator to check the **Target Username** of the Workload Identity. Otherwise, run your commands.

```bash
sf data query -o wif --query 'SELECT Id FROM User LIMIT 1'
```

To omit `-o wif` from later commands, add `--set-default` at login.

## Session renewal and logout

By default, a Salesforce session expires after two hours without activity. The administrator can change this time. If the session expires while the workload is running, the plugin gets a new ID token and signs in again before the next command. See [how renewal works](../cli/README.md#session-renewal).

To remove the login from a machine you keep using, run `sf org logout -o wif`. As with other access token logins, the session in Salesforce ends when it times out. To end it earlier, the administrator can [revoke it](setup.md#stop).

## GitHub Actions

Ask the administrator to [register the job](setup.md#github-actions). Then add these steps to it. The example stores the org's URL and the consumer key as repository secrets. Replace `COMMIT_SHA` with the commit of this repository to use.

```yaml
jobs:
  query:
    runs-on: ubuntu-latest
    environment: production
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@v7
        with:
          repository: stomita/salesforce-wif
          ref: COMMIT_SHA
          path: salesforce-wif
      - uses: actions/setup-node@v6
        with:
          node-version: '24'
      - name: Install the CLI and the plugin
        run: |
          npm install --global @salesforce/cli@2.155.7
          npm ci --prefix salesforce-wif/cli --ignore-scripts
          sf plugins link "$PWD/salesforce-wif/cli" --no-install
      - name: Log in
        run: |
          sf org login wif --provider github --alias wif \
            --instance-url "${{ secrets.SF_HOST }}" \
            --client-id "${{ secrets.SF_CLIENT_ID }}" \
            --audience urn:example:salesforce:finance
      - name: Query
        run: sf data query -o wif --query 'SELECT Id FROM User LIMIT 1'
```

The log shows the username and query results. In a public repository, redirect the output.

## AWS and Google Cloud

First give the workload an identity on [AWS](cloud.md#aws) or [Google Cloud](cloud.md#google-cloud). To run the workload in a container, start from the [container example](../examples/container). The workload does not need the AWS or Google Cloud CLI.

## Compatibility

The plugin has been tested with Salesforce CLI 2.155.7 on macOS and Linux. Windows and other CLI versions have not been tested. Login and queries have been run against Salesforce from GitHub Actions, [AWS, and Google Cloud](cloud.md#tested), and with the `command` provider.

## If you cannot install the plugin

Make [the token exchange request](cloud.md#exchange) yourself and pass the access token to [`sf org login access-token`](https://developer.salesforce.com/docs/platform/salesforce-cli-reference/guide/cli_reference_org_login_access-token.html).

When the session expires, it is not renewed automatically. Repeat both steps to log in again.
