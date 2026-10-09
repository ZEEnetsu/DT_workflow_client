#!/bin/bash
set -euo pipefail
umask 077
deploy_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
name="$(docker compose --project-directory "$deploy_dir" -f "$deploy_dir/compose.yaml" run --rm --no-deps -T backup)"
[[ "$name" =~ ^denso-[0-9]{8}T[0-9]{6}Z-[0-9]+\.dump$ ]] || { echo 'Unexpected backup result.' >&2; exit 1; }
/bin/bash "$deploy_dir/scripts/backup-offsite.sh" "$deploy_dir/backups" "$name"
# No automatic local deletion. Set a reviewed retention policy after restore verification.
