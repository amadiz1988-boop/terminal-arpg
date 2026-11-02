#!/usr/bin/env bash
# Read-only Git manifest. No implicit Production baseline; target and base are required.
set -euo pipefail
exec node "$(dirname "${BASH_SOURCE[0]}")/make-web-manifest.mjs" "$@"
