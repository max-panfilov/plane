#!/usr/bin/env bash
# Check the finished image, including the actual compiled header chunk.
set -euo pipefail
image=${1:?pass the built web image}
revision=${2:?pass the full source commit}
test "$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image")" = "$revision"
docker run --rm --network none --entrypoint sh "$image" -eu -c '
  cd /usr/share/caddy/html
  grep -Fq "https://github.com/max-panfilov/plane/tree/$1" studio-source.html
  grep -lF "desktop-header-actions" assets/*.js > /tmp/headers
  test -s /tmp/headers
  while IFS= read -r chunk; do
    if grep -Fq "home.star_us_on_github" "$chunk"; then exit 1; fi
  done < /tmp/headers
  grep -lF "/studio-source.html" assets/*.js >/dev/null
' sh "$revision"

docker run --rm --network none -v "$PWD:/src:ro" -w /src node:22-alpine \
  node --experimental-strip-types --test studio/tests/worklog-timeline.test.mjs
