#!/usr/bin/env bash
# Checks the trust set of the scan runner image: a public site passes, a
# self-signed certificate fails. The default image is RUNNER_IMAGE of
# apps/scan-runner/src/containerSettings.ts, the pinned base image of the
# runner containers.
#
#   tooling/transport/check-image-trust.sh [image] [public host]
#
# Needs Docker, openssl on the host and network access. The check runs
# image-trust.ts inside the image, with the repository mounted read-only.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
pinned="$(sed -n 's/^  "\(node:[^"]*\)";$/\1/p' "$repo/apps/scan-runner/src/containerSettings.ts")"
image="${1:-$pinned}"
public_host="${2:-www.cloudflare.com}"
if [[ -z "$image" ]]; then
  echo "No image: RUNNER_IMAGE not found in apps/scan-runner/src/containerSettings.ts." >&2
  exit 2
fi
echo "image: $image"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=localhost" \
  -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
chmod 644 "$work/key.pem" "$work/cert.pem"
docker run --rm -v "$repo:/repo:ro" -v "$work:/work:ro" -w /repo "$image" \
  node tooling/transport/image-trust.ts /work "$public_host"
