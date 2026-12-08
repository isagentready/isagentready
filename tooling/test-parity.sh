#!/usr/bin/env bash
# The parity lane of the outbound transport. It compares the attempts of the
# TypeScript transport with recordings of the Elixir transport. The
# recordings stay outside the public repository.
#
#   OUTBOUND_TRANSPORT_RECORDINGS=/path/to/recordings pnpm test:parity
#
# Without the variable the lane does not start.
set -euo pipefail

if [[ -z "${OUTBOUND_TRANSPORT_RECORDINGS:-}" ]]; then
  echo "The parity lane needs OUTBOUND_TRANSPORT_RECORDINGS: a directory of scan recordings." >&2
  exit 2
fi
if [[ ! -d "${OUTBOUND_TRANSPORT_RECORDINGS}" ]]; then
  echo "OUTBOUND_TRANSPORT_RECORDINGS is not a directory: ${OUTBOUND_TRANSPORT_RECORDINGS}" >&2
  exit 2
fi

cd "$(dirname "$0")/../lib/outbound-transport/parity"
exec vp test run --config vite.config.ts "$@"
