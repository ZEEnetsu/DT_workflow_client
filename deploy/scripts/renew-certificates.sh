#!/bin/bash
set -euo pipefail
deploy_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
docker compose --project-directory "$deploy_dir" -f "$deploy_dir/compose.yaml" run --rm --no-deps -T certbot renew --quiet
docker compose --project-directory "$deploy_dir" -f "$deploy_dir/compose.yaml" --profile standalone exec -T web nginx -t
docker compose --project-directory "$deploy_dir" -f "$deploy_dir/compose.yaml" --profile standalone exec -T web nginx -s reload
