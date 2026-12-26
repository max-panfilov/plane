#!/usr/bin/env bash
# Build the matching backend and exercise migrations and worklogs against real PostgreSQL.
set -euo pipefail
revision=${1:?pass full source SHA}
[[ $revision =~ ^[0-9a-f]{40}$ ]]
release="$HOME/releases/$revision"
api="plane-studio-api:$revision"
docker build --label "org.opencontainers.image.revision=$revision" --build-arg "STUDIO_REVISION=$revision" \
  -t "$api" -f studio/Dockerfile.api . > "$release/api-build.log" 2>&1 || { tail -30 "$release/api-build.log"; exit 1; }
fixture="plane-time-${revision:0:12}-$$"
docker network create --internal "$fixture" >/dev/null
cleanup() {
  docker rm -f "$fixture-db" "$fixture-cache" >/dev/null 2>&1 || true
  docker network rm "$fixture" >/dev/null
}
trap cleanup EXIT
docker run -d --name "$fixture-db" --network "$fixture" --network-alias db --tmpfs /var/lib/postgresql/data:rw,size=1g \
  -e POSTGRES_DB=plane -e POSTGRES_PASSWORD=fixture postgres:15.19-alpine >/dev/null
docker run -d --name "$fixture-cache" --network "$fixture" --network-alias cache valkey/valkey:7.2.14-alpine >/dev/null
for i in {1..60}; do docker exec "$fixture-db" pg_isready -qh /var/run/postgresql && break; sleep 1; done
manage=(docker run --rm --network "$fixture" -e DATABASE_URL=postgresql://postgres:fixture@db/plane \
  -e REDIS_URL=redis://cache:6379/0 -e SECRET_KEY=isolated-ci -e WEB_URL=http://testserver "$api" python manage.py)
"${manage[@]}" makemigrations --check --dry-run
"${manage[@]}" test plane.studio_time.tests plane.authentication.test_studio --noinput > "$release/time-api-tests.log" 2>&1 || { tail -50 "$release/time-api-tests.log"; exit 1; }
tail -5 "$release/time-api-tests.log"
docker image inspect --format '{{.Id}}' "$api" > "$release/tested.api-image-id.tmp"
mv "$release/tested.api-image-id.tmp" "$release/tested.api-image-id"
