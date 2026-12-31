# Call Salesforce from a function

Start with the [cloud guide](../../docs/cloud.md) for the HTTP exchange, workload permissions and four runtime settings. Use a separate test account or project and a disposable Salesforce org. Only deploy with approval. See the cloud guide for [what has been verified](../../docs/cloud.md#verification-boundary).

## Node.js example

[Lambda](aws-lambda.mjs) and [Cloud Run](google-cloud.mjs) call [checkAccess](check.mjs). It makes one Salesforce REST read, checks the status and discards the body. Neither function accepts identity settings from the request. To use the same helper in a Node.js 24 application in this checkout, run `npm ci --prefix node --ignore-scripts` and use the following pattern from the repository root.

```js
import { withSalesforce } from "./node/wif.mjs";
import { awsIdToken } from "./node/aws.mjs";

await withSalesforce(awsIdToken, async get => {
  const response = await get("sobjects");
  await response.body?.cancel();
  if (response.status !== 200) throw new Error("API check failed.");
});
```

For Google Cloud, pass `googleIdToken` from `./node/google.mjs`. Only the selected SDK loads. The helper checks the target ID, scope and absence of a refresh token before calling the callback. Finish all requests inside the callback. The callback gets a GET function bound to the approved host. The helper attempts revocation in `finally`.

A warm instance can reuse the SDK client. Each invocation obtains a fresh ID token and owns one Salesforce session. This avoids sharing a session that another invocation might revoke. It costs an exchange and a revocation per invocation in addition to API calls. Limit concurrency and retries to protect provider, Salesforce login and API limits. A timeout or killed instance can interrupt cleanup. Check [active sessions](../../docs/setup.md#stop) after failures, even if the external token has expired.

## AWS Lambda

1. Set up [AWS outbound identity federation and the audience policy](../../docs/cloud.md#aws). Create a dedicated [Lambda execution role](https://docs.aws.amazon.com/lambda/latest/dg/lambda-intro-execution-role.html) trusting only `lambda.amazonaws.com` for `sts:AssumeRole`. Attach the example issuance policy. This check needs no AWS data access. Register this role's exact ARN in Salesforce.
2. From the repository root run `stage=$(examples/functions/prepare.sh aws)`. Upload `$stage/function.zip` to a new Node.js 24 Lambda function in the intended AWS region. The [ZIP archive](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-package.html) includes the locked SDK and a root ESM entry point. Select the existing role, handler `index.handler` and a 120-second timeout. Allow outbound HTTPS to regional STS and Salesforce. Leave triggers and function URLs unset.
3. Set the [four runtime variables](../../docs/cloud.md#how-the-exchange-works-in-any-language). Lambda supplies the region. Keep permission to pass the role with the deployer. Limit `lambda:InvokeFunction` to the tester. Invoke synchronously once with `{}`. Expect `{"ok":true}`. Failure returns a generic function error.
4. Delete the test function, any test log group, role policy and role. Leave account-wide federation settings unchanged if shared.

## Google Cloud Run function

1. In a test project enable the [Cloud Run source deployment prerequisites](https://docs.cloud.google.com/run/docs/deploy-functions). Use separate build and runtime service accounts. Give the build identity `roles/run.builder`. The deployer needs `roles/run.sourceDeveloper`, `roles/serviceusage.serviceUsageConsumer` and service account use on the identities it attaches. Give the dedicated runtime account no application data roles. Register its numeric ID in Salesforce.
2. Run `stage=$(examples/functions/prepare.sh gcp)` at the repository root. Prepare a private YAML file outside the source tree containing the [four variables](../../docs/cloud.md#how-the-exchange-works-in-any-language) as quoted strings. Set `ENV_FILE` to its absolute path. Use a new service name and the intended test project, region, build account and runtime account. Cloud Run installs the [Functions Framework](https://docs.cloud.google.com/run/docs/runtimes/nodejs-dependencies) during the build. The [deployment command](https://docs.cloud.google.com/sdk/gcloud/reference/run/deploy) uses the [Node.js 24 runtime](https://docs.cloud.google.com/run/docs/runtimes/nodejs).

```bash
gcloud run deploy "$SERVICE" --project "$PROJECT" --region "$REGION" \
  --source "$stage/source" --function checkSalesforce --base-image nodejs24 \
  --build-service-account "projects/$PROJECT/serviceAccounts/$BUILD_ACCOUNT" \
  --service-account "$RUNTIME_ACCOUNT" --env-vars-file "$ENV_FILE" \
  --no-allow-unauthenticated --concurrency 1 --max-instances 1 --timeout 120
```

3. Keep the service private. Give the tester [Cloud Run Invoker](https://docs.cloud.google.com/run/docs/authenticating/developers) on this service only. Run `gcloud run services proxy "$SERVICE" --project "$PROJECT" --region "$REGION" --port 8080` from the authorized workstation. From another terminal run `curl -sS -o /dev/null -w '%{http_code}\\n' http://localhost:8080/`. Expect HTTP 204 on success or 502 on a failed check. Stop the proxy.
4. Delete the test service with `gcloud run services delete "$SERVICE" --project "$PROJECT" --region "$REGION"`. Remove only the test build artifacts, staged source, grants and dedicated service accounts. Remove the private variables file.

For either cloud, delete the private staging directory printed by the script when done. Disable the test workload mapping, revoke any remaining sessions and remove test-only Salesforce settings. Never remove a provider or remote site shared with another workload.

## Offline tests

```bash
npm ci --prefix node --ignore-scripts
npm --prefix node test
```

The tests simulate the AWS transport, Google metadata and Salesforce responses and block outbound sockets. No credentials or deployments are required.
