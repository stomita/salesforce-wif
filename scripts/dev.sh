#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export SF_DISABLE_LOG_FILE=true SF_DISABLE_TELEMETRY=true SF_LOG_LEVEL=fatal
action=${1:?scratch|deploy|install|configure|test}
alias_name=${2:-}
hub=${WIF_HUB:?Set WIF_HUB to your development Dev Hub alias}
def=config/project-scratch-def.json
[[ "$alias_name" =~ ^wif-dev-[a-z0-9-]+$ ]] || { echo "Expected wif-dev-*"; exit 2; }
if [[ "$action" != scratch ]]; then
  node scripts/org.mjs "$alias_name"
else
  sf data query -o "$hub" -q 'SELECT OrganizationType FROM Organization' --json |
    node -e 'const r=JSON.parse(require("fs").readFileSync(0));if(r.result?.records[0].OrganizationType!=="Developer Edition")process.exit(1)'
fi
case "$action" in
  scratch)
    sf org create scratch --target-dev-hub "$hub" --alias "$alias_name" --no-namespace --definition-file "$def" --duration-days 2 --wait 10 ;;
  deploy)
    sf project deploy start -o "$alias_name" -d force-app --wait 10 ;;
  install)
    sf package install --target-org "$alias_name" --package "${3:?Specify a package version ID}" --wait 15 --publish-wait 10 --security-type AdminsOnly --no-prompt ;;
  configure)
    sf project deploy start -o "$alias_name" -d dev --wait 10
    sf org assign permset -o "$alias_name" -n WifAdmin
    node scripts/prepare.mjs "$alias_name" ;;
  test)
    sf apex run test -o "$alias_name" -n WifHandlerTest --synchronous --code-coverage --result-format human
    node scripts/e2e.mjs "$alias_name" ;;
  *) echo "Unknown action"; exit 2 ;;
esac
