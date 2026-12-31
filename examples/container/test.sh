#!/bin/bash
# Run from the repository root with the local image name as the first argument.
set -eu
for provider in aws gcp; do
  docker run --rm --network none --entrypoint /bin/bash \
    -v "$PWD/cli/test/fixtures/offline.js:/opt/wif/cli/offline.js:ro" \
    -e WIF_PROVIDER="$provider" -e TEST_PROVIDER="$provider" -e AWS_REGION=us-west-2 \
    -e SF_HOST=https://test.my.salesforce.com -e SF_CLIENT_ID=test-client -e SF_AUDIENCE=dev \
    -e SF_EXPECTED_USER_ID=005000000000001AAA -e SESSION=1 -e EXPECT=1 -e TEST_JOB=1 \
    "$1" -c '
      set -eu
      cp -r "$HOME" /tmp/wif-test-container
      export TEST_SF_BIN=$(command -v sf)
      export HOME=/tmp/wif-test-container WIF_TEST_HOME=/tmp/wif-test-container NODE_OPTIONS=--import=/opt/wif/cli/offline.js
      for fail in "" 1; do
        : > "$HOME/events"
        result=0
        FAIL_QUERY="$fail" ./run.sh || result=$?
        echo "$WIF_PROVIDER $result $(cat "$HOME/events" | xargs)"
        test "$(cat "$HOME/events" | xargs)" = "$WIF_PROVIDER exchange probe query"
        test "$result" = "${fail:-0}"
        sf org logout -o wif --no-prompt >/dev/null
      done'
done
