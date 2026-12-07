#!/usr/bin/env bash
# Preview or grant one hour to upload missing STEP/DXF files for one model part.
set -euo pipefail

if [[ $# -lt 2 || $# -gt 3 || ! ${1-} =~ ^[0-9]{4}$ || -z ${2-} || ( $# -eq 3 && ${3-} != --apply ) ]]; then
  echo 'Usage: bash deploy/scripts/unlock-cad-upload.sh MODEL_NUMBER PART_NUMBER [--apply]' >&2
  exit 2
fi

deploy_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
compose=(docker compose --project-directory "$deploy_dir" -f "$deploy_dir/compose.yaml")
args=(--model "$1" --part "$2")
if [[ $# -eq 3 ]]; then args+=(--apply); fi

"${compose[@]}" exec -T api node --env-file=/run/secrets/app_env dist/cli/unlock-cad-upload.js "${args[@]}"
