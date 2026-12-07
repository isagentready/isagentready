#!/usr/bin/env bash
# Generates the random keys of a stage and writes them into a new 1Password
# item, without printing a secret:
#
#   tooling/secrets/generate-stage-keys.sh <stage>
#
# The item is `isagentready.com <stage>` in the vault `isagentready.com` (set
# OP_VAULT to change the vault). The script stops when the item exists: a
# key rotation adds a key to a ring by hand, it does not replace the item.
# The production stage needs ALLOW_PRODUCTION=1, and keeps the SECRET_KEY_BASE
# of the Phoenix application, which the owner adds to the item.
set -euo pipefail

stage="${1:-}"
if ! [[ "$stage" =~ ^[a-z0-9][a-z0-9-]{0,30}$ ]]; then
  echo "usage: $0 <stage>   (lower-case letters, digits and -)" >&2
  exit 2
fi
if [ "$stage" = "production" ] && [ "${ALLOW_PRODUCTION:-}" != "1" ]; then
  echo "the production item needs ALLOW_PRODUCTION=1" >&2
  exit 2
fi
here="$(cd "$(dirname "$0")" && pwd)"
vault="${OP_VAULT:-isagentready.com}"
title="isagentready.com $stage"

# Only "not an item" allows a new item. Any other failure, for example a locked
# 1Password app, stops the script, so that it never creates a second item.
# The item values go to /dev/null; only the error text is kept.
if lookup_error="$(op item get "$title" --vault "$vault" --format json 2>&1 > /dev/null)"; then
  echo "the item \"$title\" exists in $vault: stop" >&2
  exit 1
fi
if ! grep -q "isn't an item" <<< "$lookup_error"; then
  echo "cannot check the item \"$title\" in $vault: $lookup_error" >&2
  exit 1
fi

# The template goes from node to op through a pipe. op prints the new item with
# its values, so its output goes to /dev/null.
STAGE_KEYS_TO_OP=1 node "$here/../../tools/env/src/stage-keys.ts" "$title" "$stage" \
  | op item create --vault "$vault" - > /dev/null

echo "created \"$title\" in $vault with the fields:"
op item get "$title" --vault "$vault" --format json | jq -r '.fields[] | select(.type == "CONCEALED") | "  \(.label)"'
