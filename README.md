# Salesforce Workload Identity Federation

Let a CI job or cloud program call Salesforce APIs without storing a Salesforce secret.

Platforms such as GitHub Actions, AWS, and Google Cloud can give a running workload, such as a CI job, a function, or a container, a short-lived, signed ID token that says which workload it is. With this project (WIF), Salesforce accepts that token and returns a session for a user you chose in advance. There is no client secret, private key, or refresh token to store, rotate, or leak.

The project has two parts.

- **For the Salesforce org:** an Apex handler and two kinds of settings. An OIDC Provider states which issuer to trust. A Workload Identity states which Salesforce user a workload may act as. You add a workload in Setup, without changing code.
- **For the workload:** a Salesforce CLI plugin that adds `sf org login wif`, and a small Node.js module for programs that call the API directly. In other languages, the exchange is [one HTTP request](docs/cloud.md#exchange).

## What you need

- An org in Enterprise, Performance, Unlimited, or Developer Edition with API access. It has been tested in Developer Edition with API v68.0.
- Administrator access to that org, for the one-time setup.
- An active Salesforce user for the workload to act as, with only the permissions the workload needs.
- A workload on a platform that issues OpenID Connect (OIDC) ID tokens. GitHub Actions, AWS, and Google Cloud have been tested. Others work if they meet the [token requirements](docs/setup.md#prerequisites).

## Get started

**1. Set up the org.** You need Git and the Salesforce CLI, logged in to the org as an administrator. Replace `your-org` with the alias of that login.

```bash
git clone https://github.com/stomita/salesforce-wif.git
cd salesforce-wif
sf package install --package ForceScript@0.2.0-1 -o your-org --wait 15 --publish-wait 10 --security-type AdminsOnly
sf project deploy start --source-dir force-app -o your-org
```

The first `sf` command installs [ForceScript](https://github.com/stomita/forcescript), a scripting language that runs on Apex, and the second deploys WIF.

WIF uses ForceScript for access control based on the attributes of the workload's identity. Besides the subject, an ID token carries attributes (claims) that the platform vouches for, such as the repository, branch, and environment of a GitHub Actions job. The administrator can write a condition on these attributes, and WIF lets the workload in only if it holds. For example, `claims.ref === "refs/heads/main"` limits access to jobs on the `main` branch.

Then follow the [setup guide](docs/setup.md) from step 3 to create the app and handler in Setup and register your workload.

**2. Connect the workload.** Choose the guide for the way your workload calls Salesforce.

| Your workload | Guide |
|---|---|
| Runs `sf` commands in GitHub Actions, AWS, Google Cloud, or elsewhere | [Use WIF with the Salesforce CLI](docs/cli.md) |
| Is a program on AWS or Google Cloud that calls the API itself | [Use WIF from AWS and Google Cloud](docs/cloud.md) |

With the CLI, a workload looks like this.

```bash
sf org login wif --provider github --alias wif \
  --instance-url https://example.my.salesforce.com \
  --client-id YOUR_CONSUMER_KEY \
  --audience urn:example:salesforce:finance
sf data query -o wif --query 'SELECT Id, Name FROM Account LIMIT 10'
```

All three values come from the org setup. The URL is the org's My Domain, and the consumer key belongs to the app you create in [step 3](docs/setup.md#3-create-the-app). The audience is a name you choose and enter in the OIDC Provider in [step 7](docs/setup.md#7-register-issuers-and-workloads). WIF accepts only tokens made for that name.

## Before you use it for real work

- Give each workload its own identity on its platform. Everything that shares an identity gets the same access to Salesforce.
- The Salesforce session has its own lifetime and continues after the ID token expires. To cut off a workload, [stop new logins and end its sessions](docs/setup.md#stop).

[How WIF works](DESIGN.md) explains each check and what is left to Salesforce.

## Contributing

Read [How WIF works](DESIGN.md) before changing how tokens are checked. For the plugin and the Node.js module, run the [offline tests](cli/README.md#development).

For Apex, use a new disposable scratch org. You need Bash, Node.js 24, the npm distribution of Salesforce CLI (tested with 2.155.7), and a Developer Edition Dev Hub. The tests create two users, so the org needs one free Salesforce Integration license and one free Salesforce license.

```bash
export WIF_HUB=your-dev-hub
scripts/dev.sh scratch wif-dev-demo
scripts/dev.sh install wif-dev-demo ForceScript@0.2.0-1
scripts/dev.sh deploy wif-dev-demo
scripts/dev.sh configure wif-dev-demo
scripts/dev.sh test wif-dev-demo
```

`configure` deploys the sample app and handler in [dev](dev). `test` runs the Apex tests and then real token exchanges. It publishes its temporary public keys through `https://httpbingo.org`, and changes access settings while it runs, so do not run it twice at once or in an org you use.

## License

[MIT](LICENSE)
