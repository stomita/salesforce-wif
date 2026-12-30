# Set up Salesforce Workload Identity Federation

Use Salesforce CLI to deploy the source, then **Quick Find** in Lightning Setup to configure the org. See [Upgrades](#upgrade) if WIF is already deployed.

The **Run As** user runs the handler. The **target user** owns the API session. Keep these roles separate. A job needs neither the administrator's credentials nor the consumer secret.

<a id="prerequisites"></a>

## 1. Check prerequisites

- **Org.** Check [edition support](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_token_exchange_enable.htm&language=en_US&type=5) and API access. Enterprise, Performance, Unlimited, and Developer Editions support handlers. In **Package Manager**, verify that the org has no registered namespace. Salesforce [restricts installation of unlocked packages without a namespace](https://developer.salesforce.com/docs/platform/sfdx-dev/guide/sfdx-dev-unlocked-pkg-namespace-collisions.html). Having other namespaced packages installed is fine.
- **Administrator.** Use Git and an authenticated Salesforce CLI connection. You need permission to install packages, deploy Apex and metadata, and manage users, permission sets, handlers, remote sites, and custom metadata. For external client apps (ECAs), check [Create, edit, and delete External Client Apps](https://help.salesforce.com/s/articleView?id=xcloud.create_a_local_external_client_app.htm&language=en_US&type=5) and [View all External Client Apps, view their settings, and edit their policies](https://help.salesforce.com/s/articleView?id=manage_external_client_app_usage.htm&language=en_US&type=5). Make sure you can receive verification emails.
- **Target user.** Choose an active user with API access and only the business permissions the job needs. Example configurations include Salesforce Integration with **Minimum Access - API Only Integrations** and Salesforce with **Minimum Access - Salesforce**, each with **WIF Access**.
- **Issuer.** Agree on the exact issuer, HTTPS JSON Web Key Set (JWKS) URL, audience for this org and app, and subject for each job. Require RS256 with an RSA key of at least 2,048 bits, a `kid` header, strings for `iss`, `aud`, and `sub`, and integer Unix seconds for `iat` and `exp`. Even a one-element `aud` array is rejected. If another token type uses the same keys and audience, require an issuer-guaranteed condition that distinguishes ID tokens. If you cannot distinguish them, leave the issuer disabled.

## 2. Install ForceScript and deploy WIF

Replace `your-org` with the authenticated CLI alias of the destination org. Verify the destination before continuing. Clone the repository and install ForceScript 0.2.0.1 for administrators only. Skip the install command if that version is already present. This dependency is required even if you leave extra conditions blank.

```bash
git clone https://github.com/stomita/salesforce-wif.git
cd salesforce-wif
sf package install --package 04tHt000000xRuaIAE -o your-org --wait 15 --security-type AdminsOnly
```

Confirm the version in **Installed Packages**. From the repository root, deploy only the WIF source directory.

```bash
sf project deploy start --source-dir force-app -o your-org
```

Check **Apex Classes** for `WifHandler`, **Permission Sets** for **WIF Access**, and **Custom Metadata Types** for **OIDC Provider** and **Workload Identity**. You will create the handler definition in step 6.

## 3. Create a dedicated local external client app

Use one ECA for all providers in the org. [Salesforce's token exchange guide](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_token_exchange_integrate.htm&language=en_US&type=5) describes the app settings.

1. Open **External Client App Manager → New External Client App**. Enter a unique display name, API name, and contact email. Set **Distribution State** to **Local**.
2. Expand **API (Enable OAuth Settings)** and enable OAuth. Enter an HTTPS callback URL controlled by your organization. This flow does not redirect a browser.
3. Select only **Manage user data via APIs (api)**. Omit the refresh token scope.
4. Select **Enable Token Exchange Flow**. Salesforce also selects **Require Secret for Token Exchange Flow**. Clear that second checkbox, then create the app.
5. Open the app's **Policies → Edit → OAuth Policies**. Set **Permitted Users** to **Admin approved users are pre-authorized**. Confirm the change and move **WIF Access** to **Selected Permission Sets**.
6. **Select Enable Token Exchange Flow in the policy as well** and save. The app setting and policy are separate.

## 4. Get the consumer key

Open **External Client App Manager → your app → Settings → OAuth Settings → Consumer Key and Secret**. If prompted, enter the verification code sent to your email. If it does not arrive, check the destination and request another code.

Give the workload owner the **Consumer Key** and the HTTPS URL shown in **My Domain** through a secure channel. Keep the consumer secret, verification code, and administrator credentials private. Keep keys and tokens out of logs, screenshots, and source control.

## 5. Authorize the target user

Open **Permission Sets → WIF Access → Manage Assignments → Add Assignment**. Select the target user, then **Next → Assign**. If the permission set is missing from the first page, use the **W** filter.

If Salesforce reports that a list view was deleted or is inaccessible, choose **Select a List View → Recently Viewed**. If the user is still missing, open **Users → the target user → Permission Set Assignments → Edit Assignments**, add **WIF Access**, and save. Confirm the assignment on the user detail page.

WIF Access enables API access. The policy in step 3 authorizes the user for the ECA. Grant object, field, and record access separately. Keep **Manage Users** and permission to edit trust records off the target account.

## 6. Create and enable the handler

1. In [Token Exchange Handlers](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_token_exchange_handler_define.htm&language=en_US&type=5), click **Create Token Exchange Handler**. Enter a name, unique API name, and description. You can choose your own names, such as **Local WIF** and `LocalWif`.
2. Select only **ID Token**. Leave user and contact creation disabled.
3. Clear **Create Apex class template**. In **Apex Class**, find and select `WifHandler`. Click **Save**.
4. From the handler's row menu, choose **View Details**. Under **Enabled Apps**, click [Enable New App](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_token_exchange_enable.htm&language=en_US&type=5). Select **External Client App → Next**. In **Select App**, choose the app from step 3.
5. For **Run As**, select an active system administrator, including yourself, or follow the [dedicated execution user instructions](#run-as-permissions). This field is required. It does not select the job's API identity.
6. Make this handler the default for the app and click **Done**. Return to the list and choose **Enable** from the handler's row menu.

Keep a single association for this ECA and `WifHandler` across the org. Add issuers and jobs in step 7 without creating more handlers.

## 7. Register issuers and workloads

Follow the steps below in Setup or deploy a private copy of an [example for GitHub Actions, Google Cloud, or AWS](../examples/README.md). The examples include an inactive remote site and two disabled records. Replace the placeholders and verify the values before enabling them.

1. In **Remote Site Settings → New Remote Site**, allow the JWKS origin from the issuer's official documentation. For `https://keys.example.invalid/oidc/jwks`, allow `https://keys.example.invalid`. Make the site active and leave **Disable Protocol Security** unchecked. Never copy a key location from an incoming token.
2. In **Custom Metadata Types**, find **OIDC Provider** and choose **Manage Records → New**. Enter a label, check the generated record name, and fill in the provider fields below. Save with **Enabled** cleared.
3. Return to **Custom Metadata Types**. For **Workload Identity**, choose **Manage Records → New**. Check the target account in **Users** before entering the mapping. Leave it disabled until you finish checking access.

| Type | Field | Value |
|---|---|---|
| OIDC Provider | Issuer | Exact `iss`, including any trailing slash |
| OIDC Provider | Audience | The `aud` requested for this org and ECA, such as `urn:example:salesforce:finance` |
| OIDC Provider | JWKS URL | Full HTTPS URL of the public key set, including the path |
| Workload Identity | Provider | The OIDC Provider record you created |
| Workload Identity | Subject | Exact `sub` of the authorized job. Wildcards are unsupported. |
| Workload Identity | Target Username | Salesforce **Username** as stored, including case. The Email field can differ. |
| Workload Identity | Extra Condition | Optional ForceScript expression over verified `claims`, up to 1,024 characters. Leave blank to omit. |

Only one enabled record may match each issuer/audience pair and each provider/subject pair. Duplicates block exchange. A condition must return Boolean `true`. Use one record per subject even if several jobs share a target user.

Check the mapping and preauthorization. Enable the provider first, then the identity. Before reactivating a provider, review **all** enabled identities that refer to it.

### Key rotation and outages

No Salesforce change is needed when an issuer rotates keys at the same URL. Each signature check fetches the JWKS. If the endpoint stops responding, new exchanges for that issuer fail. Existing Salesforce sessions remain usable until they expire or you [revoke them](#stop).

### GitHub Actions

Use a protected GitHub environment and grant the job `id-token: write`. The [direct exchange workflow](../.github/workflows/oidc-exchange.yml) and [Node.js script](../scripts/github-check.mjs) use the following settings. **Substitute your own subject.** Copying another repository's subject would authorize its jobs.

| Field | Example |
|---|---|
| Issuer | `https://token.actions.githubusercontent.com` |
| JWKS URL | `https://token.actions.githubusercontent.com/.well-known/jwks` |
| Audience | `urn:salesforce-wif:github-check` |
| Subject | `repo:OWNER@OWNER-ID/REPO@REPO-ID:environment:NAME` |
| Extra Condition | `claims.ref === "refs/heads/main"` |

Set the Actions secrets `SF_HOST` and `SF_CLIENT_ID` to the My Domain HTTPS URL and consumer key. The direct exchange script sets the audience in code. When adapting it, use the same org-specific and app-specific audience in the script and the provider record. The [CLI workflow](cli.md#github-actions) accepts an audience secret.

#### Find the exact subject

As a repository administrator, use an authenticated GitHub CLI. Replace `OWNER/REPO` with the repository path.

```bash
gh api repos/OWNER/REPO/actions/oidc/customization/sub
gh api repos/OWNER/REPO --jq '{owner_id: .owner.id, repo_id: .id}'
```

1. The [OIDC customization API](https://docs.github.com/en/rest/actions/oidc#get-the-customization-template-for-an-oidc-subject-claim-for-a-repository) describes the template. Check `use_immutable_subject` even if `use_default` is true. For custom templates, check `include_claim_keys` and organization settings.
2. Compare the actual `sub` issued to the authorized job with the expected owner, repository IDs, and environment. The direct workflow prints `sub` and `ref` before exchange. Use it only for public values. For private identifiers, compare inside the job and log only the outcome. Never print the token.
3. Register the verified value exactly. The older format is `repo:OWNER/REPO:environment:NAME`. A colon in the environment name becomes `%3A`.

[GitHub.com includes immutable IDs by default](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims) for repositories created after July 15, 2026. Older repositories retain the previous format until a rename or transfer after that date, or until the organization or repository opts in. This transition excludes GitHub Enterprise Server. Before changing ownership or configuration, disable the old identity. Verify the owner and repository before updating it.

Branches sharing one environment can share a subject. To allow only `main`, use the condition in the table and restrict deployment branches and reviewers in GitHub. Without an environment, [the subject varies](https://docs.github.com/en/actions/reference/security/oidc#example-subject-claims) by branch, tag, pull request, or other context.

<a id="verify"></a>

## 8. Verify the target user and access

Work with the job owner. Disable debug traces and HTTP body logging. Record only status codes and outcomes.

1. Obtain a fresh ID token. Send a form-encoded [token exchange request](https://help.salesforce.com/s/articleView?id=xcloud.remoteaccess_token_exchange_configure.htm&language=en_US&type=5) by HTTPS POST to `/services/oauth2/token` on the approved My Domain. Use the consumer key as `client_id` and the ID token as `subject_token`. Set `grant_type` to `urn:ietf:params:oauth:grant-type:token-exchange` and `subject_token_type` to `urn:ietf:params:oauth:token-type:id_token`. Omit `client_secret` and `token_handler`.
2. Expect HTTP 200. Check that the response `id` ends with the expected user ID, `scope` is exactly `api`, and the response contains no `refresh_token`. If the user differs, [stop access immediately](#stop).
3. Use the access token for `GET /services/data/v68.0/sobjects`. Expect HTTP 200. Query data the job should see and data it must not see to verify effective access.
4. Confirm that an unregistered test subject or a job that fails the extra condition cannot exchange a token. Revoke test sessions after checking.

<a id="upgrade"></a>

## Upgrades

From the updated checkout, run `sf project deploy start --source-dir force-app -o your-org` again. Check the handler's ECA association, Run As user, default selection, and enabled state. Then [verify the connection and access](#verify).

<a id="rename"></a>

## Rename a target user

1. Record the user ID. Find every Workload Identity that references the old username. Note which records are enabled and disable them.
2. After the rename, verify that the user ID is unchanged. Update **Target Username** to the new stored value on every matching record, including previously disabled records.
3. Check that no references to the old name remain before reassigning it to anyone. Re-enable only the identities that were originally active and [verify access](#verify).

<a id="stop"></a>

## Stop access

**Block new exchanges and revoke existing sessions.** An external ID token can be reused before it expires. A Salesforce session can remain valid after that token expires.

1. Stop the job. Clear **Enabled** on its Workload Identity or on the OIDC Provider to block the entire issuer. To stop all exchanges, open **Token Exchange Handlers** and select **Disable** from the handler's row menu.
2. In **Setup → External Client Apps → OAuth Usage**, click the user count for the dedicated ECA. Identify the affected users and sessions and click [Revoke](https://help.salesforce.com/s/articleView?id=manage_external_client_app_usage.htm&language=en_US&type=5). If you cannot access this page, contact the org's session administrator. Consider other jobs that share the same account.
3. Confirm that new exchanges fail and old sessions cannot access the API. For permanent removal, check other jobs before removing unused permission set assignments and remote sites.

## Troubleshooting

Check **Setup → Login History** before changing settings. Errors can have multiple causes, and some failed exchanges have no history entry.

| Symptom | What to check |
|---|---|
| Installation fails | Check the org namespace in **Package Manager** and the ForceScript version in **Installed Packages**. |
| Salesforce requires a secret or the flow is unavailable | Check the secret requirement in OAuth settings, the flow switch in policies, and the pairing of My Domain and consumer key. |
| Run As saves but exchange returns `access_denied` | Verify that Run As is active and is either the intended administrator or a dedicated account with the [16 permissions below](#run-as-permissions). |
| `invalid_app_access` | Check both ECA preauthorization and the target user's WIF Access assignment. |
| `invalid_request` | Check that the handler is enabled, the ECA display name is unique, and exactly one association uses `WifHandler` across the org. Count disabled handlers too. Check both trust records for exact matches, duplicates, and enabled state. Check the active target, extra condition, JWKS URL, and remote site. |
| Rejection near a time or key change | Check JWKS availability, the published `kid`, upstream caches, and issuer clock. `iat` and optional `nbf` may be up to 60 seconds ahead. There is no grace period for `exp`. |
| Missing JWKS URL, Extra Condition, or Enabled | Open **Custom Metadata Types → the type → Page Layouts**. Add missing fields to **Information** and save. |
| Exchange succeeds but business data is missing | Check the target user's license, object and field permissions, and sharing. Keep business permissions off the Run As account. |

<a id="run-as-permissions"></a>

## Use a dedicated Run As user

Skip this section if a system administrator runs the handler. To limit privileges, create a dedicated account and permission set in your org. WIF does not ship an execution permission set. Salesforce can save a Run As selection even when the user lacks permission to run the exchange.

**Manage Users is powerful.** It allows password resets and permission set assignments through its dependencies. Reserve the account for handler execution. Never use it as a human or workload login or as a target. Protect its credentials and audit login history and permission changes.

1. In **Users → New User**, create an active, nonpersonal account with the **Salesforce** license and **Minimum Access - Salesforce** profile.
2. In **Permission Sets → New**, create a local permission set such as **WIF Handler Execution**.
3. In **System Permissions → Edit**, select **Manage Users**. Compare the [dependent permissions](https://help.salesforce.com/s/articleView?id=platform.users_perm_dependencies.htm&language=en_US&type=5) shown on save with the table below. Resolve differences before assignment.
4. In **Manage Assignments → Add Assignment**, assign the set only to the execution account. Choose it in step 6 and [verify the target user](#verify).

For this profile, grant the 16 permissions below. The Run As account does not need additional WIF Access, API Enabled, WIF Configuration Reader, or Apex class access. Other licenses and profiles can have different dependencies.

| Purpose | Permission API names |
|---|---|
| User administration | `ManageUsers` |
| User access and support | `ManageInternalUsers`, `ViewAllUsers`, `FreezeUsers`, `ResetPasswords`, `DelegatedTwoFactor` |
| Permissions, sharing, and roles | `AssignPermissionSets`, `ManageProfilesPermissionsets`, `ManageSharing`, `ManageRoles`, `ViewRoles` |
| Sign-in and setup | `ManageIpAddresses`, `ManageLoginAccessPolicies`, `ManagePasswordPolicies`, `MonitorLoginHistory`, `ViewSetup` |
