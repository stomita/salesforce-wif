# Configure an OIDC provider from an example

After [steps 1–6](../docs/setup.md), choose one directory below. Each contains an inactive remote site, a disabled OIDC Provider, and a disabled Workload Identity. Deploying `force-app` or running `scripts/dev.sh` skips these files. You can also [enter the same settings in Setup](../docs/setup.md#7-register-issuers-and-workloads).

**Never enable an unedited example.** A wrong subject or audience can give another workload access to the target user's data. Check the issuer and key URL against the provider's documentation.

For the workload itself, choose a [CLI container](container) or a [function](functions). Both use the [same exchange](../docs/cloud.md).

## Make a private copy

From the repository root, copy the directory you need to a new location under the ignored `.local/` directory. Keep separate copies for each org. For example, to use GitHub Actions, run the following commands once.

```bash
mkdir -p .local/my-org
cp -R examples/github-actions .local/my-org/
```

In your copy, replace **Audience** with a value specific to the org and app. Set **Target Username** to the exact Salesforce username of the preauthorized user. Replace every `REPLACE_…` value and all zero-filled IDs. Keep the XML string types and both **Enabled** fields set to `false`.

| Directory | What to change |
|---|---|
| [github-actions](github-actions) | Copy the exact [GitHub subject](../docs/setup.md#github-actions), including the immutable IDs. Remove the `@…_ID` parts only if your repository still uses the older format. Set the branch in `claims.ref` to the permitted Git ref. |
| [google-cloud](google-cloud) | Replace the 21 zeros in **Subject** with the service account's numeric `sub` as a string. Use a dedicated service account per function. Every caller able to mint its ID token shares that identity. |
| [aws](aws) | Replace the zero-filled UUID in **Issuer**, **JWKS URL**, and **Remote Site URL** with the one AWS assigned to your account. It is not the account ID. An IAM administrator can read the full issuer URL (`IssuerIdentifier`) with `aws iam get-outbound-web-identity-federation-info` after enabling the feature. Replace the 12 zeros in **Subject** with the AWS account ID. Use the exact IAM role ARN, including any path, as **Subject**. Everyone using that role shares its subject, including users of the same SSO permission set. Use a dedicated workload role, never a shared or administrator role. Verify the [account-specific STS issuer and JWKS](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sts_oidc_vpc_endpoint_create.html). |

## Deploy and verify

Check for existing components with the same names before deployment. Replace `your-org` with the destination alias and adjust the directory for your provider.

```bash
sf project deploy start --source-dir .local/my-org/github-actions -o your-org
```

To inspect the unchanged examples in a disposable org, deploy just the directory you want. Leave all three components disabled.

```bash
sf project deploy start --source-dir examples/github-actions -o your-org
sf project deploy start --source-dir examples/google-cloud -o your-org
sf project deploy start --source-dir examples/aws -o your-org
```

For a configured copy, review both records in **Setup → Custom Metadata Types → Manage Records**. Confirm the provider relationship, subject, target user, and ECA preauthorization. In **Remote Site Settings**, verify the JWKS origin and activate the site. Enable the **OIDC Provider** first, then the **Workload Identity**. [Verify the session user, API access, and rejection of an unauthorized job](../docs/setup.md#verify).

**Redeploying an example overwrites changes made in Setup**, including the enabled state. For WIF upgrades, deploy only `force-app`. Reconcile any manual edits with your private copy before redeploying it.
