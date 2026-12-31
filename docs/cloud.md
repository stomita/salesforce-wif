# Run in the cloud

| Choose | Use it for | Start here |
|---|---|---|
| A script using Salesforce CLI | Existing `sf` automation on EC2, ECS, AWS Batch, CodeBuild or Cloud Run jobs | [Build the container and run a query](../examples/container) |
| A program calling Salesforce directly | API logic inside a Lambda or Cloud Run function | [Package and invoke a function](../examples/functions) |

## How the exchange works in any language

1. **Assign the identity.** Give the workload its own IAM role or Google service account. Anyone who can assume that role, deploy code under that identity or mint its ID tokens can exercise the same Salesforce access. Limit those privileges. Ask the Salesforce administrator to [register the exact issuer, audience and subject](setup.md#7-register-issuers-and-workloads) and to preauthorize the target user.
2. **Get an ID token** with the configured audience. On AWS call regional STS `GetWebIdentityToken` with `Audience` set to a list containing that one value and `SigningAlgorithm` set to `RS256`. Read `WebIdentityToken`. On Google Cloud, GET `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=<URL-encoded-audience>&format=full` with `Metadata-Flavor: Google`. The body is the ID token. Expect a signed JWT with one string audience. Stop on a missing or expired token. Salesforce verifies the signature and the registered conditions.
3. **[Exchange the ID token](https://help.salesforce.com/s/articleView?id=xcloud.remoteaccess_token_exchange_configure.htm&language=en_US&type=5).** POST to `$SF_HOST/services/oauth2/token` as `application/x-www-form-urlencoded` with the four fields below. Use TLS, reject redirects and set timeouts. The dedicated app has a default handler and requires no client secret.
4. **Check the response before using it.** Require HTTP success, a nonempty `access_token`, exactly `scope=api`, no `refresh_token` and the expected target user ID at the end of `id`. For a 15-character response compare the case-sensitive first 15 characters. The CLI looks up the mapped username and the job checks it against a query for the configured ID.
5. **Use and [revoke](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_revoke_token.htm&language=en_US&type=5).** For example, GET `$SF_HOST/services/data/v68.0/sobjects` with `Authorization: Bearer <access_token>`. In a cleanup block, even on validation or API failure, POST a form with `token=<access_token>` to `$SF_HOST/services/oauth2/revoke`. Revoke any unexpected refresh token instead to invalidate its grant. Require confirmation and investigate failures in [Setup](setup.md#stop). Keep tokens, organization details, response bodies and SDK diagnostics out of logs. Disable SDK debug logging and shell tracing.

| Form field | Value |
|---|---|
| `grant_type` | `urn:ietf:params:oauth:grant-type:token-exchange` |
| `subject_token_type` | `urn:ietf:params:oauth:token-type:id_token` |
| `subject_token` | ID token held in memory |
| `client_id` | `SF_CLIENT_ID` |

Configure these values through the workload's trusted runtime settings. Never take them from an event, incoming request or unverified JWT.

| Variable | Value |
|---|---|
| `SF_HOST` | Approved HTTPS Salesforce My Domain origin |
| `SF_CLIENT_ID` | Consumer key of the dedicated External Client App |
| `SF_AUDIENCE` | One audience specific to this org and app |
| `SF_EXPECTED_USER_ID` | 18-character ID of the mapped, active Salesforce user |

## AWS

An account administrator must [enable outbound identity federation](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_outbound_getting_started.html) once (`iam:EnableOutboundWebIdentityFederation`). Enabling returns the account's issuer URL (`IssuerIdentifier`), which has the form `https://<UUID>.tokens.sts.global.api.aws`. Register that exact value in Salesforce. The UUID is not the account ID. Keep this account-wide permission off the workload role. Use [regional STS](https://docs.aws.amazon.com/STS/latest/APIReference/API_GetWebIdentityToken.html). Choose the runtime region through `AWS_REGION`, `AWS_DEFAULT_REGION` or a profile. The global endpoint cannot issue these tokens.

Give a dedicated workload role this [identity policy](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_outbound_policies.html), replacing the placeholder. Remove broader grants. No tags, scopes or delegated subject are requested.

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": "sts:GetWebIdentityToken",
    "Resource": "*",
    "Condition": {
      "ForAllValues:StringEquals": { "sts:IdentityTokenAudience": ["REPLACE_WITH_SF_AUDIENCE"] },
      "Null": { "sts:IdentityTokenAudience": "false" },
      "StringEquals": { "sts:SigningAlgorithm": "RS256", "sts:SubjectMode": "AWSIdentity" }
    }
  }]
}
```

With the default `AWSIdentity` subject mode and role credentials, register the IAM role ARN including any path. Every person, device and job using the role has the same `sub`. This includes everyone using the same SSO permission set role in that account. Never authorize an administrator or shared role. Create a separate role per workload and restrict who can assume or pass it.

The [JavaScript SDK credential chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html) supports the following sources. Remove competing profiles or environment credentials. The same Node.js provider works wherever the chain can obtain temporary role credentials and reach regional STS.

| Environment | Identity and constraints |
|---|---|
| Lambda | Use a dedicated [function execution role](https://docs.aws.amazon.com/lambda/latest/dg/lambda-intro-execution-role.html). Lambda supplies temporary credentials. |
| EC2 | Use a dedicated instance profile and allow SDK access to IMDSv2. Check metadata access from the container network. Other processes with metadata access share this role. |
| ECS including Fargate | Set the [task role](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-iam-roles.html). The execution role is for the ECS agent. All containers in the task share the task identity. |
| AWS Batch | Set the [job role](https://docs.aws.amazon.com/batch/latest/userguide/job_definition_parameters.html) (`jobRoleArn`) in the job definition. The execution role is not the workload identity. |
| CodeBuild | Use a dedicated [project service role](https://docs.aws.amazon.com/codebuild/latest/userguide/setting-up-service-role.html) and run directly in the build environment. Restrict the source and buildspec. A nested Docker container needs its own supported credential source. |
| Workstation | Use a dedicated role profile with an active IAM Identity Center session or temporary session credentials. Check the resolved role before mapping it. |

[SDK v3.935.0](https://github.com/aws/aws-sdk-js-v3/releases/tag/v3.935.0) added the STS operation. The [Lambda runtime SDK](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html) minor version varies by runtime and region. The examples bundle `@aws-sdk/client-sts` 3.1199.0. No AWS CLI installation is needed in the workload.

## Google Cloud

Attach a dedicated service account to each function or job. The [metadata server](https://docs.cloud.google.com/docs/authentication/get-id-token) issues an ID token for that identity. Register the numeric service account ID as a string. Anyone allowed to mint ID tokens for that account can present the same subject. Do not grant project-wide Token Creator. An attached Cloud Run or Compute Engine service account needs no additional project data permissions for this check.

Use the [metadata source of ADC](https://docs.cloud.google.com/docs/authentication/application-default-credentials) without a credentials file. On [GKE](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/workload-identity), configure the GKE metadata server and link the Kubernetes service account to the intended IAM service account. Verify the resulting subject and audience before enabling access. For local development only, see [user ADC and service account impersonation](../cli/README.md#google-cloud-gcp).

## Verification boundary

Verified against live services:

- AWS Lambda (Node.js 24): the function example obtained an ID token and called Salesforce directly.
- Google Cloud Run function (Node.js 24): the function example obtained an ID token from the metadata server and called Salesforce directly.
- Google Cloud Run job: the container example, built by Cloud Build, logged in, queried and logged out with Salesforce CLI. An unregistered service account was rejected.
- Workstation with user ADC and `--impersonate-service-account`: Salesforce CLI logged in, queried and logged out.
- AWS CodeBuild: `examples/container/run.sh` logged in, queried and logged out with Salesforce CLI, run directly in the standard build image. An unregistered role was rejected.

EC2, ECS, AWS Batch, Compute Engine and GKE have not been tested, and the container image has not been run on AWS. CLI session renewal with these providers and cleanup after failures were tested with simulated services only.
