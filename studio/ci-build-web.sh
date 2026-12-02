#!/usr/bin/env bash
# Install as the forced command for the project's unprivileged CI account.
set -euo pipefail
revision=${SSH_ORIGINAL_COMMAND:-${1:-}}
[[ $revision =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a full Git commit" >&2; exit 2; }
export PATH=/usr/local/bin:/usr/bin:/bin
export XDG_RUNTIME_DIR=/run/user/$(id -u)
export DOCKER_HOST=unix://$XDG_RUNTIME_DIR/docker.sock
umask 077
mkdir -p "$HOME/releases"
exec 9>"$HOME/releases/build.lock"
flock -w 1800 9
release="$HOME/releases/$revision"
mkdir -p "$release"
repo="$HOME/releases/source.git"
if [[ ! -d $repo ]]; then git init --bare "$repo"; fi
git -C "$repo" fetch --no-tags --depth=1 https://github.com/max-panfilov/plane.git "$revision"
test "$(git -C "$repo" rev-parse 'FETCH_HEAD^{commit}')" = "$revision"
stage=$(mktemp -d "$release/source.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
git -C "$repo" archive "$revision" | tar -xf - -C "$stage"
cd "$stage"
export STUDIO_REVISION="$revision" STUDIO_IMAGE="plane-studio-web:$revision"
if [[ ! -s $release/tested.image-id ]] || [[ $(cat "$release/tested.image-id") != "$(docker image inspect --format '{{.Id}}' "$STUDIO_IMAGE" 2>/dev/null || true)" ]]; then
  docker buildx bake -f studio/docker-bake.hcl --progress=plain --load web > "$release/build.log" 2>&1 || { tail -40 "$release/build.log" >&2; exit 1; }
fi
studio/check-web.sh "$STUDIO_IMAGE" "$revision"
if [[ -x studio/check-time-api.sh ]]; then studio/check-time-api.sh "$revision"; fi
docker image inspect --format '{{.Id}}' "$STUDIO_IMAGE" > "$release/tested.image-id.tmp"
mv "$release/tested.image-id.tmp" "$release/tested.image-id"
printf 'Verified %s at %s\n' "$revision" "$(cat "$release/tested.image-id")"
