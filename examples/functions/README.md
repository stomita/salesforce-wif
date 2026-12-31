# Call Salesforce from a function

These examples are an AWS Lambda function and a Cloud Run function that sign in to Salesforce with WIF and run one query. Replace the query with your own request. If your workload runs `sf` commands, see the [container example](../container).

## The code

The functions get an ID token from their platform, exchange it for a Salesforce access token, and call the API with it. This is the AWS version.

```js
const idToken = await awsIdToken(SF_AUDIENCE);
const { accessToken, instanceUrl } = await exchangeToken({
  instanceUrl: SF_HOST,
  clientId: SF_CLIENT_ID,
  idToken,
});

const query = encodeURIComponent("SELECT Id, Username FROM User LIMIT 1");
const response = await fetch(`${instanceUrl}/services/data/v68.0/query?q=${query}`, {
  headers: { Authorization: `Bearer ${accessToken}` },
});
```

`awsIdToken` and `exchangeToken` come from the [Node.js module](../../node) in this repository. On Google Cloud, `googleIdToken` takes the place of `awsIdToken`. The access token works with any Salesforce client library, such as [JSforce](https://jsforce.github.io/).

The complete functions are [aws-lambda.mjs](aws-lambda.mjs) and [google-cloud.mjs](google-cloud.mjs).

## Before you start

Set up the function's identity on [AWS](../../docs/cloud.md#aws) or [Google Cloud](../../docs/cloud.md#google-cloud) and have it registered in Salesforce. The functions read these environment variables.

| Variable | Value |
|---|---|
| `SF_HOST` | The org's My Domain URL, such as `https://example.my.salesforce.com` |
| `SF_CLIENT_ID` | Consumer key of the app in Salesforce |
| `SF_AUDIENCE` | The audience registered for the function |

You also need Node.js 24 and Bash. Run the commands from the repository root.

## AWS Lambda

1. Build the package. The script prints the directory it creates.

   ```bash
   stage=$(examples/functions/prepare.sh aws)
   ```

2. Create a Node.js 24 function from `$stage/function.zip`. Select the role you prepared, set the handler to `index.handler`, and set the timeout to 120 seconds.
3. Set the three environment variables. Lambda sets the region.
4. Invoke the function with `{}`. It returns the result of the query.

## Cloud Run function

1. Enable what [deploying from source](https://docs.cloud.google.com/run/docs/deploy-functions) needs, including a service account for the build with the `roles/run.builder` role.
2. Prepare the source. The script prints the directory it creates.

   ```bash
   stage=$(examples/functions/prepare.sh gcp)
   ```

3. Write the three environment variables to a YAML file outside the repository, for example `/path/to/env.yaml`.
4. Deploy. Replace the uppercase names. `RUNTIME_ACCOUNT` is the service account you registered in Salesforce.

   ```bash
   gcloud run deploy SERVICE --project PROJECT --region REGION \
     --source "$stage/source" --function checkSalesforce --base-image nodejs24 \
     --build-service-account projects/PROJECT/serviceAccounts/BUILD_ACCOUNT \
     --service-account RUNTIME_ACCOUNT --env-vars-file /path/to/env.yaml \
     --no-allow-unauthenticated --timeout 120
   ```

5. Call the function to try it. Only signed-in callers can reach it, so send your own Google identity with the request. Your account needs the [Cloud Run Invoker](https://docs.cloud.google.com/run/docs/authenticating/developers) role. Replace `SERVICE_URL` with the URL that the deployment printed.

   ```bash
   curl -H "Authorization: Bearer $(gcloud auth print-identity-token)" SERVICE_URL
   ```

   The function returns the result of the query.

When you no longer need the example, delete the function, the staging directory, and the Workload Identity in Salesforce.

## Test the code without a cloud account

```bash
npm ci --prefix node --ignore-scripts
npm --prefix node test
```

The tests simulate AWS, Google Cloud, and Salesforce, and block network access.
