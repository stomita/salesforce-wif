# Run a Salesforce CLI job

Use this job for a script that already depends on `sf`. For code that needs REST responses, see the [function examples](../functions).

1. Follow the [cloud guide](../../docs/cloud.md) for the dedicated role or service account and the four `SF_*` settings. Grant only API access and read access to the mapped user's own ID and username for this check.
2. From the repository root build the image for the target platform. Use Linux amd64 for Cloud Run. Choose the matching architecture for AWS.
3. Use the same image and entry point on either cloud. Set `WIF_PROVIDER=aws` or `WIF_PROVIDER=gcp`. Supply the four settings at runtime, with the AWS region supplied by the environment or profile. Keep the home directory writable and private to one disposable job. Never copy in a developer's CLI state, cloud profile or signing key.

```bash
docker build --platform linux/amd64 -f examples/container/Dockerfile -t wif-job .
```

The image builds with or without BuildKit, including the default Docker builder in Cloud Build. Without BuildKit, Docker ignores [Dockerfile.dockerignore](Dockerfile.dockerignore) and sends the whole checkout to the builder, so build from a clean clone.

| Environment | Run once |
|---|---|
| EC2 | On a dedicated instance with IMDSv2 available to the container, run the command below. |
| ECS | Use a private image in a one-off task with a dedicated task role. Configure the environment on the task. No inbound ports are needed. |
| CodeBuild | Use the image as a custom build environment with the project's service role. Run `/opt/wif/run.sh` in the [buildspec](https://docs.aws.amazon.com/codebuild/latest/userguide/build-spec-ref.html) because CodeBuild controls the entry point. Use `run-as: node` and home (`/home/node`) so the linked plugin is visible. |
| Cloud Run | Create a [job](https://docs.cloud.google.com/run/docs/create-jobs) with the private image, attached service account, one task, no retries and no command override. Execute once. |

```bash
docker run --rm -e WIF_PROVIDER=aws -e AWS_REGION \
  -e SF_HOST -e SF_CLIENT_ID -e SF_AUDIENCE -e SF_EXPECTED_USER_ID wif-job
```

[run.sh](run.sh) logs in, queries the user by ID, checks the username against the login and runs `sf org logout wif` on exit after login. A query or logout failure gives a nonzero exit. The CLI saves a session in its private home until logout. A forced stop can bypass the trap. Check Salesforce sessions after a timeout or unconfirmed revocation. Remove the test job or task definition, image, temporary role grants and test mappings after verification.

## Test locally

Build for the local architecture and run the real CLI against simulated SDKs and Salesforce. The test disables container networking and checks the revocation event for both providers after successful and failed queries.

```bash
docker build -f examples/container/Dockerfile -t wif-job-test .
examples/container/test.sh wif-job-test
docker image rm wif-job-test
```
