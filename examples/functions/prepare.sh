#!/bin/bash
# Build in a new private directory, outside the checkout. Never copy local state.
set -euo pipefail
umask 077
case "${1:-}" in
  aws) entry=aws-lambda; symbol=handler; provider=aws ;;
  gcp) entry=google-cloud; symbol=checkSalesforce; provider=google ;;
  *) echo 'Usage: examples/functions/prepare.sh aws|gcp' >&2; exit 2 ;;
esac
cd "$(dirname "$0")/../.."
stage=$(mktemp -d "${TMPDIR:-/tmp}/wif-function.XXXXXXXX")
mkdir -p "$stage/source/examples/functions" "$stage/source/node"
cp node/package.json node/package-lock.json "$stage/source/"
cp node/{exchange,token,wif}.mjs "node/$provider.mjs" "$stage/source/node/"
cp examples/functions/check.mjs "examples/functions/$entry.mjs" "$stage/source/examples/functions/"
cd "$stage/source"
printf 'export { %s } from "./examples/functions/%s.mjs";\n' "$symbol" "$entry" > index.js
if [[ $1 == aws ]]; then
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund >&2
  chmod -R a+rX .
  zip -qr "$stage/function.zip" .
fi
printf '%s\n' "$stage"
