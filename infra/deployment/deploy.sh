#!/usr/bin/env bash
# Runs ON the VM as `deploy` (the GitHub workflow calls it over SSH):
#
#   /opt/musa/deploy.sh <api-image> <migrate-image> [website-release]
#
# 1. Pulls the new images. 2. Runs the database migrations (release step): if they fail, the
# running version is left untouched. 3. Starts the new version. 4. Waits for /health through
# Caddy; if it doesn't come up, rolls back to the previous images (migrations are
# expand-and-contract, so the previous version still works with the new schema). 5. Switches the
# join website to the new files in web/releases/<website-release>, last: it needs the new API.
set -euo pipefail
cd /opt/musa

API_IMAGE_NEW="${1:?api image}"
MIGRATE_IMAGE_NEW="${2:?migrate image}"
WEB_RELEASE="${3:-}"
[[ -f .env ]] || { echo ".env is missing in /opt/musa" >&2; exit 1; }

current() { grep -E "^$1=" .env | head -1 | cut -d= -f2- || true; }
set_image() {
  if grep -qE "^$1=" .env; then sed -i "s#^$1=.*#$1=$2#" .env; else echo "$1=$2" >> .env; fi
}

API_IMAGE_OLD="$(current API_IMAGE)"
MIGRATE_IMAGE_OLD="$(current MIGRATE_IMAGE)"
DOMAIN="$(current API_DOMAIN)"

echo "Deploying ${API_IMAGE_NEW} (was ${API_IMAGE_OLD:-none})"
docker pull --quiet "$API_IMAGE_NEW"
docker pull --quiet "$MIGRATE_IMAGE_NEW"

set_image API_IMAGE "$API_IMAGE_NEW"
set_image MIGRATE_IMAGE "$MIGRATE_IMAGE_NEW"

if ! docker compose run --rm migrate; then
  echo "Migrations failed: keeping the running version." >&2
  set_image API_IMAGE "$API_IMAGE_OLD"
  set_image MIGRATE_IMAGE "$MIGRATE_IMAGE_OLD"
  exit 1
fi

docker compose up -d --remove-orphans
# `up` doesn't notice a changed Caddyfile. A bad one is refused and the old one stays in use.
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile

for attempt in $(seq 1 30); do
  if curl -fsS --max-time 5 "https://${DOMAIN}/health" >/dev/null; then
    echo "Healthy after ${attempt} checks."
    if [[ -n "$WEB_RELEASE" && -f "web/releases/${WEB_RELEASE}/index.html" ]]; then
      ln -sfn "releases/${WEB_RELEASE}" web/next && mv -T web/next web/current
      # Keep the last three, for going back by hand. `|| true`: with nothing to delete, grep
      # fails, and that must not fail a deploy that worked.
      ls -1dt web/releases/*/ | tail -n +4 | { grep -v "/${WEB_RELEASE}/" || true; } | xargs -r rm -rf
      echo "Website: ${WEB_RELEASE}"
    fi
    docker image prune -f --filter "until=168h" >/dev/null
    exit 0
  fi
  sleep 4
done

echo "Not healthy: rolling back to ${API_IMAGE_OLD}" >&2
docker compose logs --tail 80 api >&2 || true
if [[ -n "$API_IMAGE_OLD" ]]; then
  set_image API_IMAGE "$API_IMAGE_OLD"
  set_image MIGRATE_IMAGE "$MIGRATE_IMAGE_OLD"
  docker compose up -d --remove-orphans
fi
exit 1
