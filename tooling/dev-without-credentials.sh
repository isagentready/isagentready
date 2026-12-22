#!/usr/bin/env bash
# Starts `alchemy dev` with no access to Cloudflare credentials.
# The script removes the credential variables and points HOME at an empty
# directory, so Alchemy cannot read a wrangler login or an Alchemy profile.
# It also removes ALCHEMY_HOME, which can point Alchemy at another profile folder.
# Only the Docker CLI plugins are linked into that directory: the container
# image build needs buildx.
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_root"

# Writes the generated modules that the Workers import: font data, MCP App views and messages.
pnpm generate

empty_home="$(mktemp -d)"
trap 'rm -rf "$empty_home"' EXIT

mkdir -p "$empty_home/.docker"
if [ -d "$HOME/.docker/cli-plugins" ]; then
  ln -s "$HOME/.docker/cli-plugins" "$empty_home/.docker/cli-plugins"
fi

docker_host="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
# Resolve the real Node binary directory before clearing HOME so version-manager
# shims (mise, asdf, nvm) do not fail when HOME points at the empty directory.
node_bin_dir="$(dirname "$(node -e 'console.log(process.execPath)')")"

# No `exec`: the shell must stay alive so that the EXIT trap removes the directory.
env \
  -u CLOUDFLARE_API_TOKEN -u CLOUDFLARE_ACCOUNT_ID -u CLOUDFLARE_API_KEY -u CLOUDFLARE_EMAIL \
  -u CLOUDFLARE_ACCOUNT_EMAIL -u ALCHEMY_HOME -u ALCHEMY_PROFILE \
  HOME="$empty_home" DOCKER_HOST="$docker_host" PATH="$node_bin_dir:$PATH" \
  INTERNAL_API_SECRET="${INTERNAL_API_SECRET:-$(openssl rand -hex 32)}" \
  ./node_modules/.bin/alchemy dev --no-input "$@"
