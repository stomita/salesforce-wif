#!/bin/bash
set +x
set -euo pipefail

case "${WIF_PROVIDER:-}" in
  aws|gcp) ;;
  *) echo 'Set WIF_PROVIDER to aws or gcp.' >&2; exit 2 ;;
esac
: "${SF_HOST:?}" "${SF_CLIENT_ID:?}" "${SF_AUDIENCE:?}"
[[ ${SF_EXPECTED_USER_ID:-} =~ ^005[A-Za-z0-9]{15}$ ]] || {
  echo 'Set SF_EXPECTED_USER_ID to the 18-character target ID.' >&2
  exit 2
}

logout() {
  if ! sf org logout wif -o wif --json >/dev/null 2>&1; then
    echo 'Revocation unconfirmed. Check Salesforce sessions.' >&2
    exit 1
  fi
}

if ! login=$(sf org login wif --provider "$WIF_PROVIDER" --instance-url "$SF_HOST" \
    --client-id "$SF_CLIENT_ID" --audience "$SF_AUDIENCE" --alias wif --json 2>/dev/null); then
  echo 'WIF login failed.' >&2
  exit 1
fi
trap logout EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

# Only report the outcome. The alias, login and query results stay in this job.
if ! sf data query -o wif --api-version 68.0 --json 2>/dev/null \
    --query "SELECT Id, Username FROM User WHERE Id = '$SF_EXPECTED_USER_ID'" |
  WIF_LOGIN="$login" node --input-type=module -e '
    import { readFileSync } from "node:fs"
    const login = JSON.parse(process.env.WIF_LOGIN)
    const query = JSON.parse(readFileSync(0, "utf8"))
    const user = query.result?.records?.[0]
    if (login.status !== 0 || query.status !== 0 || query.result?.totalSize !== 1 ||
        user?.Id !== process.env.SF_EXPECTED_USER_ID || !user.Username ||
        user.Username !== login.result?.username) process.exit(1)
  ' 2>/dev/null; then
  echo 'Query or identity check failed.' >&2
  exit 1
fi
echo 'User query passed.'
