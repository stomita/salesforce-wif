# Run Salesforce CLI commands in a container

This container logs in to Salesforce with WIF and runs one query. Use it as a starting point for a job that runs `sf` commands on AWS or Google Cloud. If your program calls the API itself, see the [function examples](../functions).

The container runs [run.sh](run.sh), which logs in and checks that the session belongs to the expected Salesforce user. Keep that check, and add your own commands at the marked place.

## Before you start

Set up the job's identity on [AWS](../../docs/cloud.md#aws) or [Google Cloud](../../docs/cloud.md#google-cloud) and have it registered in Salesforce. The container reads these environment variables.

| Variable | Value |
|---|---|
| `WIF_PROVIDER` | `aws` or `gcp` |
| `SF_HOST` | The org's My Domain URL, such as `https://example.my.salesforce.com` |
| `SF_CLIENT_ID` | Consumer key of the app in Salesforce |
| `SF_AUDIENCE` | The audience registered for the job |
| `SF_EXPECTED_USER_ID` | 18-character ID of the Salesforce user the job should become |

On AWS, set `AWS_REGION` as well unless the service already does. CodeBuild does.

## Build

Run this from the root of a clone of this repository. If your AWS instances use Arm processors, change the platform to `linux/arm64`.

```bash
docker build --platform linux/amd64 -f examples/container/Dockerfile -t wif-job .
```

## Run

Push the image to a private registry and create the job.

| Service | How to run it |
|---|---|
| Cloud Run | Create a [job](https://docs.cloud.google.com/run/docs/create-jobs) with the image, the service account, and the variables. |
| ECS or AWS Batch | Run a task or job with the image, the task or job role, and the variables. |
| EC2 | Use the `docker run` command below. The container must be able to reach the instance metadata service. |
| CodeBuild | Use the image as the build environment, and give the project's service role access to Salesforce. CodeBuild ignores the image's entry point, so in the [buildspec](https://docs.aws.amazon.com/codebuild/latest/userguide/build-spec-ref.html), set `run-as: node` and `HOME` to `/home/node`, and run `/opt/wif/run.sh`. |

On EC2:

```bash
docker run --rm -e WIF_PROVIDER=aws -e AWS_REGION \
  -e SF_HOST -e SF_CLIENT_ID -e SF_AUDIENCE -e SF_EXPECTED_USER_ID wif-job
```

On success the job prints `User query passed.` and exits with 0.

See [which services have been tested](../../docs/cloud.md#tested).

## Test the image without a cloud account

This runs the real CLI in the container against simulated AWS, Google Cloud, and Salesforce responses, with networking disabled.

```bash
docker build -f examples/container/Dockerfile -t wif-job-test .
examples/container/test.sh wif-job-test
```
