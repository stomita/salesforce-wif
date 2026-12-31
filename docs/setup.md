# Set up WIF in a Salesforce org

This guide is for the Salesforce administrator. At the end, a workload such as a GitHub Actions job, an AWS Lambda function, or a container on Google Cloud can log in as a Salesforce user you choose. If WIF is already installed and you only want to add a workload, go to [step 7](#7-register-issuers-and-workloads).

You will set up these parts.

| Part | Purpose | Step |
|---|---|---|
| WIF itself | The Apex code that decides which user a workload may act as | 2 |
| An External Client App | The entry point that workloads connect to | 3 and 4 |
| The target user | The Salesforce user that the workload acts as | 5 |
| A token exchange handler | Connects the app to WIF | 6 |
| An OIDC Provider for each issuer and a Workload Identity for each workload | State whom to trust and as which user | 7 |

Steps 1 to 6 are done once per org.

<a id="prerequisites"></a>

## 1. Check prerequisites

- **The org** is Enterprise, Performance, Unlimited, or Developer Edition with API access.
- **You** are a system administrator of the org, or have equivalent permissions to install packages, deploy Apex, and manage users and External Client Apps. You have Git and the Salesforce CLI, logged in to the org.
- **The workload's platform** issues ID tokens that meet these requirements. GitHub Actions, AWS, and Google Cloud do.
  - They are signed with RS256, name their key in the `kid` header, and have `iss`, `sub`, `aud`, `iat`, and `exp` claims.
  - The workload can set the audience (`aud`) to a single value.
  - The public keys are available at an HTTPS URL without authentication.

## 2. Install ForceScript and deploy WIF

Replace `your-org` with the alias of your CLI login to the org.

```bash
git clone https://github.com/stomita/salesforce-wif.git
cd salesforce-wif
sf package install --package ForceScript@0.2.0-1 -o your-org --wait 15 --publish-wait 10 --security-type AdminsOnly
sf project deploy start --source-dir force-app -o your-org
```

The first `sf` command installs [ForceScript](https://github.com/stomita/forcescript) 0.2.0.1, the scripting language that WIF uses to check [extra conditions](../DESIGN.md#extra-conditions). The second deploys WIF.

The rest of this guide takes place in Setup, in Lightning Experience. Use **Quick Find** to open each page.

## 3. Create the app

One app can serve all your workloads. Salesforce describes the settings in its [token exchange guide](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_token_exchange_integrate.htm&language=en_US&type=5).

1. Open **External Client App Manager** and click **New External Client App**. Enter a name, API name, and contact email. Set **Distribution State** to **Local**.
2. Expand **API (Enable OAuth Settings)** and enable OAuth. Salesforce requires a callback URL, but this flow does not use it. Enter an HTTPS URL that your organization controls.
3. Select the scope **Manage user data via APIs (api)**, which covers the REST API and most `sf` commands. Add others if your workloads need them.
4. Select **Enable Token Exchange Flow**. Salesforce also selects **Require Secret for Token Exchange Flow**. Clear that checkbox, because the workload has no secret. Create the app.
5. Open the app's **Policies → Edit → OAuth Policies**. Set **Permitted Users** to **Admin approved users are pre-authorized** and confirm. Move **WIF Access**, a permission set included with WIF, to **Selected Permission Sets**. You can select a profile or another permission set instead.
6. In the same place, select **Enable Token Exchange Flow** and save.

## 4. Get the values for the workload

Open the app's **Settings → OAuth Settings → Consumer Key and Secret**.

Give the workload's owner the **Consumer Key** and the org's URL from **My Domain**, such as `https://example.my.salesforce.com`. The workload does not need the consumer secret.

## 5. Prepare the target user

Choose an active user for the workload to act as, or create one. A user with the **Salesforce Integration** license and the **Minimum Access - API Only Integrations** profile is a good choice for a workload.

1. Open **Permission Sets → WIF Access → Manage Assignments → Add Assignment** and assign the permission set to the user. It gives API access and, with the policy from step 3, permission to use the app. If you selected a profile or another permission set in step 3, make sure that the user has it and has API access.
2. Give the user access to the objects, fields, and records the workload needs. The workload can do whatever this user can do through the API, so do not use an administrator.

## 6. Create the handler

1. In **Token Exchange Handlers**, click [Create Token Exchange Handler](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_token_exchange_handler_define.htm&language=en_US&type=5). Enter any name, API name, and description, such as `Local WIF` and `LocalWif`.
2. Select only **ID Token**. Leave user and contact creation turned off.
3. Clear **Create Apex class template**. In **Apex Class**, select `WifHandler`. Click **Save**.
4. In the list, open the handler's row menu and choose **View Details**. Under **Enabled Apps**, click [Enable New App](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_token_exchange_enable.htm&language=en_US&type=5). Select **External Client App → Next**, then the app from step 3.
5. For **Run As**, select an active system administrator, such as yourself. Salesforce runs the handler as this user. It is not the user the workload acts as. You can also use a [dedicated account](#run-as-permissions).
6. Make the handler the default for the app and click **Done**. Return to the list and choose **Enable** from the row menu.

## 7. Register issuers and workloads

To register an issuer and a workload, you need three values from the platform: the issuer, the URL of its public keys, and the subject that identifies the workload. See [the values for GitHub Actions, AWS, and Google Cloud](#values).

You choose the fourth value, the audience. It ties a token to this org, so use a name of your own that no other org uses, such as `urn:example:salesforce:finance`. The workload must request its token with exactly this audience.

1. In **Remote Site Settings**, click **New Remote Site**. Enter the scheme and host of the public key URL. For `https://keys.example.com/oidc/jwks`, that is `https://keys.example.com`. Keep it active and leave **Disable Protocol Security** cleared.
2. In **Custom Metadata Types**, click **Manage Records** for **OIDC Provider**, then **New**.

   | Field | Value |
   |---|---|
   | Issuer | The issuer, exactly as in the token, including any trailing slash |
   | Audience | The audience you chose |
   | JWKS URL | The full URL of the public keys |
   | Enabled | Selected |

3. In **Custom Metadata Types**, click **Manage Records** for **Workload Identity**, then **New**.

   | Field | Value |
   |---|---|
   | Provider | The OIDC Provider you just created |
   | Subject | The subject of the workload, exactly as in the token. Wildcards do not work. |
   | Target Username | The **Username** of the target user, not the email address |
   | Extra Condition | Optional. A condition on the other attributes (claims) in the token. For example, `claims.ref === "refs/heads/main"` accepts a GitHub Actions job only on the `main` branch. See [how to write one](../DESIGN.md#extra-conditions). |
   | Enabled | Selected |

To add another workload later, create a Workload Identity, and prepare its target user as in step 5 if the user is new. You need another OIDC Provider only for a different issuer or audience.

You can also [keep these settings in files](../examples/README.md) and deploy them.

<a id="verify"></a>

## 8. Test the login

Run the workload, or a small test under the same identity, with the [CLI plugin](cli.md) or [your own program](cloud.md). Check three things.

1. The workload logs in as the target user you chose.
2. It can read the data it needs, and cannot read data it should not see.
3. A workload with a different subject is rejected.

If the login fails, see [Troubleshooting](#troubleshooting).

<a id="values"></a>

## Values for each platform

| | Issuer | JWKS URL | Subject |
|---|---|---|---|
| GitHub Actions | `https://token.actions.githubusercontent.com` | `https://token.actions.githubusercontent.com/.well-known/jwks` | The repository and environment. See [below](#github-actions). |
| AWS | `https://<UUID>.tokens.sts.global.api.aws`, from the [AWS account settings](cloud.md#aws) | The issuer followed by `/.well-known/jwks.json` | ARN of the IAM role |
| Google Cloud | `https://accounts.google.com` | `https://www.googleapis.com/oauth2/v3/certs` | Numeric unique ID of the service account |

To see the exact values in a token, run [`sf wif token`](../cli/README.md#inspect-a-token) in the workload.

### GitHub Actions

Run the job in a GitHub environment, and restrict in GitHub who and which branches can use it. The subject then has this form.

```text
repo:OWNER@OWNER-ID/REPO@REPO-ID:environment:NAME
```

Find the two IDs with the GitHub CLI.

```bash
gh api repos/OWNER/REPO --jq '{owner_id: .owner.id, repo_id: .id}'
```

- [Repositories created after July 15, 2026](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims) use this form. Older ones may use `repo:OWNER/REPO:environment:NAME`.
- Without an environment, the subject [depends on the branch, tag, or pull request](https://docs.github.com/en/actions/reference/security/oidc#example-subject-claims).
- The branch is not part of a subject with an environment. To allow only `main` in Salesforce as well, set **Extra Condition** to `claims.ref === "refs/heads/main"`.

<a id="stop"></a>

## Stop a workload's access

Do both. Blocking new logins does not end a session that is already open.

1. **Block new logins.** Clear **Enabled** on the workload's Workload Identity. To block a whole platform, clear it on the OIDC Provider. To block everything, disable the handler in **Token Exchange Handlers**.
2. **End open sessions.** Open **External Client Apps → OAuth Usage**, click the user count of the app, and [revoke](https://help.salesforce.com/s/articleView?id=manage_external_client_app_usage.htm&language=en_US&type=5) the sessions of the target user. Other workloads that act as the same user may be affected.

<a id="rename"></a>

## Rename a target user

A Workload Identity names its user by username. If you rename the user, the workload stops working until you update **Target Username**. Do that before you give the old username to anyone else. Otherwise the workload would log in as that person.

<a id="upgrade"></a>

## Upgrade WIF

Get the new version of this repository and deploy it again. Then [test the login](#verify).

```bash
sf project deploy start --source-dir force-app -o your-org
```

## Troubleshooting

Salesforce does not say why WIF rejected a token. Start with the error code, which the CLI plugin shows in its message, and check **Login History** in Setup.

| Error or symptom | What to check |
|---|---|
| `invalid_request` | WIF rejected the token, or the handler is disabled or not connected to the app. Compare the token's issuer, audience, and subject with the OIDC Provider and the Workload Identity, character by character. Check that both are enabled and have no duplicates, that the target user is active, and that the extra condition holds. Check the JWKS URL and that its remote site is active. |
| `invalid_app_access` | The app's policy must include the target user's profile or one of the user's permission sets, such as **WIF Access**. |
| `access_denied` | The Run As user is inactive or [lacks permissions](#run-as-permissions). |
| Salesforce asks for a client secret, or says the flow is not enabled | Recheck items 4 and 6 of step 3, and that the consumer key belongs to this org. |
| Login works but data is missing | Check the target user's license, object and field permissions, and sharing. |
| ForceScript cannot be installed | Salesforce does not let an org with a registered namespace [install this kind of package](https://developer.salesforce.com/docs/platform/sfdx-dev/guide/sfdx-dev-unlocked-pkg-namespace-collisions.html). Deploy [ForceScript from source](https://github.com/stomita/forcescript#installation-and-testing) instead. |
| A field is missing when you edit an OIDC Provider or Workload Identity | In **Custom Metadata Types**, open the type's page layout and add the field. |
| The target user is missing when you assign the permission set | Open the user in **Users** and add **WIF Access** under **Permission Set Assignments**. |

<a id="run-as-permissions"></a>

## Use a dedicated Run As user

Skip this section if a system administrator is the Run As user. A dedicated account keeps the handler working when that person leaves or loses administrator access.

The account still needs **Manage Users**, a powerful permission that allows password resets and permission set assignments. Use the account only as the Run As user. Never let a person or a workload log in with it, and never make it a target user.

1. In **Users → New User**, create an active, nonpersonal account with the **Salesforce** license and **Minimum Access - Salesforce** profile.
2. In **Permission Sets → New**, create a local permission set such as **WIF Handler Execution**.
3. In **System Permissions → Edit**, select **Manage Users**. Salesforce adds the permissions it depends on.
4. In **Manage Assignments → Add Assignment**, assign the set only to the execution account. Choose it in step 6 and [verify the target user](#verify).
