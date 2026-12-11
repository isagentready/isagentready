#!/usr/bin/env bash
# Checks the JA4 fingerprint of the Node client in the scan runner image.
# The default image is RUNNER_IMAGE of apps/scan-runner/src/containerSettings.ts,
# the pinned base image of the runner containers.
#
#   tooling/transport/check-image-ja4.sh [image]
#
# Needs Docker. The check runs image-ja4.ts inside the image, with the
# repository mounted read-only. No request leaves the container.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
pinned="$(sed -n 's/^  "\(node:[^"]*\)";$/\1/p' "$repo/apps/scan-runner/src/containerSettings.ts")"
image="${1:-$pinned}"
if [[ -z "$image" ]]; then
  echo "No image: RUNNER_IMAGE not found in apps/scan-runner/src/containerSettings.ts." >&2
  exit 2
fi
echo "image: $image"
docker run --rm --network none -v "$repo:/repo:ro" -w /repo "$image" \
  node tooling/transport/image-ja4.ts
