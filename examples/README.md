# Examples

| Example | What it is |
|---|---|
| [github-actions](github-actions), [aws](aws), [google-cloud](google-cloud) | Salesforce settings that register a workload from each platform. This page explains how to use them. |
| [container](container) | A container that logs in with the Salesforce CLI and runs a query |
| [functions](functions) | An AWS Lambda function and a Cloud Run function that call the Salesforce API |

## Register a workload from a file

In [step 7 of the setup guide](../docs/setup.md#7-register-issuers-and-workloads) you register a workload by creating three things in Setup: a remote site, an OIDC Provider, and a Workload Identity. If you prefer to keep them in files, start from one of these examples. All three parts are disabled until you turn them on.

**1. Make a copy.** Git ignores `.local/`, so your values stay out of the repository. For AWS or Google Cloud, replace `github-actions` with `aws` or `google-cloud` here and in step 3.

```bash
mkdir -p .local/my-org
cp -R examples/github-actions .local/my-org/
```

**2. Fill in your values.** In the copy, set **Audience** to the one you chose for this org and **Target Username** to the Salesforce user the workload acts as. Then change the values for your platform.

| Platform | What to change |
|---|---|
| GitHub Actions | **Subject**: the [exact subject](../docs/setup.md#github-actions) of your workload. **Extra Condition**: the branch to allow. |
| AWS | **Issuer**, **JWKS URL**, and the **remote site URL**: replace the zeros with the UUID in your account's issuer URL. An AWS administrator can look it up with `aws iam get-outbound-web-identity-federation-info`. **Subject**: the ARN of the workload's role. |
| Google Cloud | **Subject**: the numeric unique ID of the workload's service account. |

Leave all three parts disabled until they are deployed.

**3. Deploy the copy.**

```bash
sf project deploy start --source-dir .local/my-org/github-actions -o your-org
```

**4. Check and enable.** In Setup, compare the values with your workload. Activate the remote site, enable the **OIDC Provider**, and then the **Workload Identity**. Finally, [test the login](../docs/setup.md#verify).
