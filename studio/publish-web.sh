#!/usr/bin/env bash
# Run as the registry publisher on CI after checking the merged revision.
set -euo pipefail
umask 077
revision=${1:?pass the tested merge SHA}
[[ $revision =~ ^[0-9a-f]{40}$ ]]
component=${2:-web}
case "$component" in
  web) receipt=tested.image-id; output=image-ref ;;
  api) receipt=tested.api-image-id; output=api-image-ref ;;
  *) exit 2 ;;
esac
repo="127.0.0.1:3317/plane-studio-images/$component"
state=/var/lib/plane-studio-publisher
release="$state/$revision"
mkdir -p "$release"
exec 9>"$state/publish.lock"
flock -w 300 9
docker_ci=(runuser -u plane-ci -- docker --host "unix:///run/user/$(id -u plane-ci)/docker.sock")
image="plane-studio-$component:$revision"
test "$(cat "/home/plane-ci/releases/$revision/$receipt")" = "$("${docker_ci[@]}" image inspect --format '{{.Id}}' "$image")"
test "$("${docker_ci[@]}" image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")" = "$revision"
tmp=$(mktemp -d "$release/export.XXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
"${docker_ci[@]}" save "$image" > "$tmp/web.tar"
skopeo copy --dest-tls-verify=false --dest-authfile "$state/auth.json" --digestfile "$tmp/digest" \
  "docker-archive:$tmp/web.tar" "docker://$repo:$revision"
digest=$(cat "$tmp/digest")
[[ $digest =~ ^sha256:[0-9a-f]{64}$ ]]
skopeo inspect --tls-verify=false --authfile "$state/auth.json" --raw "docker://$repo@$digest" > "$tmp/registry.json"
python3 - "$tmp/web.tar" "$tmp/registry.json" "$digest" <<'PY'
import hashlib, json, sys, tarfile
from pathlib import Path
archive_path, manifest_path, digest = sys.argv[1:]
manifest = Path(manifest_path).read_bytes()
assert "sha256:" + hashlib.sha256(manifest).hexdigest() == digest
with tarfile.open(archive_path) as archive:
    entries = json.load(archive.extractfile("manifest.json"))
    assert len(entries) == 1
    config = archive.extractfile(entries[0]["Config"]).read()
assert "sha256:" + hashlib.sha256(config).hexdigest() == json.loads(manifest)["config"]["digest"]
PY
printf '%s@%s\n' "$repo" "$digest" | tee "$release/$output"
