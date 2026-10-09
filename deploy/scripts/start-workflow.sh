#!/bin/bash
# Initialize or update the configured stack without resetting records or credentials.
set -euo pipefail
deploy_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
compose=(docker compose --project-directory "$deploy_dir" -f "$deploy_dir/compose.yaml")

command -v docker >/dev/null || { echo 'Docker Engine is required.' >&2; exit 1; }
version="$(docker compose version --short)"
version="${version#v}"
IFS=. read -r major minor _ <<< "$version"
if ! [[ "$major" =~ ^[0-9]+$ && "$minor" =~ ^[0-9]+$ ]] ||
   (( major < 2 || (major == 2 && minor < 24) )); then
    echo 'Docker Compose 2.24 or newer is required.' >&2
    exit 1
fi
docker info >/dev/null
for file in .env secrets/app.env secrets/postgres-password secrets/app-db-password; do
    [[ -f "$deploy_dir/$file" ]] || { echo "Missing deploy/$file; follow DIGITALOCEAN.md first." >&2; exit 1; }
done
# Restrict this helper to the approved workflow-only deployment.
config="$(sed -n 's/^WEB_CONFIG=//p' "$deploy_dir/.env" | tr -d '\r')"
if [[ "$config" != bootstrap.conf && "$config" != workflow-only.conf ]]; then
    echo 'Use WEB_CONFIG=bootstrap.conf or workflow-only.conf.' >&2
    exit 1
fi
"${compose[@]}" --profile standalone config --quiet
echo 'Building API, then frontend sequentially.'
"${compose[@]}" build api
"${compose[@]}" --profile standalone build web
# Fail on incomplete production configuration before starting a fresh database.
"${compose[@]}" run --rm --no-deps -T api node --env-file=/run/secrets/app_env dist/cli/deployment-check.js
"${compose[@]}" up -d --wait db
"${compose[@]}" run --rm --no-deps -T api node --env-file=/run/secrets/app_env dist/cli/migrate.js
"${compose[@]}" run --rm --no-deps -T api node --env-file=/run/secrets/app_env dist/cli/deployment-check.js --services
"${compose[@]}" up -d --wait api
"${compose[@]}" --profile standalone up -d --wait web
"${compose[@]}" --profile standalone exec -T web nginx -t
# Refresh upstream DNS after an API recreation, even when the web image is unchanged.
"${compose[@]}" --profile standalone exec -T web nginx -s reload
"${compose[@]}" --profile standalone ps
if [[ "$config" == bootstrap.conf ]]; then
    echo 'Bootstrap is ready. Issue the workflow certificate, then activate workflow-only.conf (DIGITALOCEAN.md).'
else
    echo 'Services are running. Run the HTTPS smoke checks and account/workflow checks before staff access.'
fi
