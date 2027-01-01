# Use WIF from AWS and Google Cloud

A program on AWS or Google Cloud can already prove who it is through its IAM role or service account. This guide shows how to use that identity to call Salesforce.

If the program is a script that runs `sf` commands, use the [Salesforce CLI plugin](cli.md). It performs the steps below for you. You still need the [AWS](#aws) or [Google Cloud](#google-cloud) setup on this page.

## What happens

1. The program asks AWS or Google Cloud for an ID token.
2. It sends the ID token to Salesforce and receives an access token.
3. It calls the Salesforce API with the access token.

In Node.js, the [module in this repository](../node) does the first two. The [function examples](../examples/functions) show it in AWS Lambda and Cloud Run. In other languages, follow [the requests](#exchange).

## Before you start

1. Ask the Salesforce administrator to [set up WIF](setup.md) and give you three values: the org's My Domain URL, the consumer key of the app, and the audience for your program.
2. Create an IAM role or service account for the program, as described for [AWS](#aws) or [Google Cloud](#google-cloud). Do not reuse a shared one, because everything that uses it gets the same access to Salesforce.
3. Give its issuer and subject to the administrator, who [registers them in Salesforce](setup.md#4-register-issuers-and-workloads).

## AWS

**Turn on ID tokens for the account.** An AWS administrator does this once, by [enabling outbound identity federation](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_outbound_getting_started.html). AWS then assigns the account an issuer URL of the form `https://<UUID>.tokens.sts.global.api.aws`. The Salesforce administrator needs that URL.

**Create a role for the program** and attach this [policy](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_outbound_policies.html). It lets the role request ID tokens for your audience and no other.

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": "sts:GetWebIdentityToken",
    "Resource": "*",
    "Condition": {
      "ForAllValues:StringEquals": { "sts:IdentityTokenAudience": ["REPLACE_WITH_YOUR_AUDIENCE"] },
      "Null": { "sts:IdentityTokenAudience": "false" },
      "StringEquals": { "sts:SigningAlgorithm": "RS256", "sts:SubjectMode": "AWSIdentity" }
    }
  }]
}
```

The subject to register in Salesforce is the role's ARN, including any path.

**Attach the role** in the place that fits the service.

| Service | Where the role goes |
|---|---|
| Lambda | The function's [execution role](https://docs.aws.amazon.com/lambda/latest/dg/lambda-intro-execution-role.html) |
| EC2 | The instance profile |
| ECS and Fargate | The [task role](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-iam-roles.html), not the task execution role |
| AWS Batch | The [job role](https://docs.aws.amazon.com/batch/latest/userguide/job_definition_parameters.html) (`jobRoleArn`), not the execution role |
| CodeBuild | The project's [service role](https://docs.aws.amazon.com/codebuild/latest/userguide/setting-up-service-role.html) |
| Workstation | A profile for a dedicated role |

The program must know its AWS region. Lambda sets it for you. Elsewhere, set `AWS_REGION` if the service does not.

## Google Cloud

On Google Cloud, a program runs as a service account, an identity for programs rather than people. You choose which one in the settings of the Cloud Run service or job, function, or virtual machine. Google calls this [attaching a service account](https://docs.cloud.google.com/iam/docs/attach-service-accounts). The program can then get ID tokens for that account without a key file.

**Create a service account for the program** and attach it. On GKE, [link the Kubernetes service account](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/workload-identity) to it.

The issuer is `https://accounts.google.com`. The subject to register in Salesforce is the service account's numeric unique ID, not its email address.

To try it from a workstation, use the CLI plugin with [service account impersonation](../cli/README.md#google-cloud-gcp).

<a id="exchange"></a>

## The requests, for any language

**1. Get an ID token** for your audience.

- On AWS, call [`GetWebIdentityToken`](https://docs.aws.amazon.com/STS/latest/APIReference/API_GetWebIdentityToken.html) on the regional STS endpoint with `Audience` set to a list that contains only your audience and `SigningAlgorithm` set to `RS256`. The token is in `WebIdentityToken`.
- On Google Cloud, use the [metadata server](https://docs.cloud.google.com/docs/authentication/get-id-token). The response body is the token.

  ```http
  GET /computeMetadata/v1/instance/service-accounts/default/identity?audience=YOUR_AUDIENCE&format=full
  Host: metadata.google.internal
  Metadata-Flavor: Google
  ```

**2. Exchange it.** Send this [token exchange request](https://help.salesforce.com/s/articleView?id=xcloud.remoteaccess_token_exchange_configure.htm&language=en_US&type=5) to the org's My Domain, with the values URL-encoded.

```http
POST /services/oauth2/token
Host: example.my.salesforce.com
Content-Type: application/x-www-form-urlencoded

grant_type=urn:ietf:params:oauth:grant-type:token-exchange
&subject_token_type=urn:ietf:params:oauth:token-type:id_token
&subject_token=THE_ID_TOKEN
&client_id=YOUR_CONSUMER_KEY
```

A successful response contains `access_token`.

**3. Call the API** with the header `Authorization: Bearer ACCESS_TOKEN`.

<a id="tested"></a>

## What has been tested

| Where | What ran | Result |
|---|---|---|
| AWS Lambda | [Function example](../examples/functions) | Called the Salesforce API |
| AWS CodeBuild | [Container example's script](../examples/container/run.sh), in the standard build image | Login and query with the CLI. A role that was not registered was rejected. |
| Cloud Run function | [Function example](../examples/functions) | Called the Salesforce API |
| Cloud Run job | [Container example](../examples/container) | Login and query with the CLI. A service account that was not registered was rejected. |
| Workstation with Google Cloud | CLI plugin with service account impersonation | Login and query with the CLI |

EC2, ECS, AWS Batch, Compute Engine, and GKE have not been tested, and the container image has not been run on AWS. They provide the same kind of identity, so they are expected to work.
