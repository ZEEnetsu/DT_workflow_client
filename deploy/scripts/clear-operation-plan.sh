#!/usr/bin/env bash
# Preview or clear PPC's Operation planning of one order (5069, 5069-2, ...): operations, queued machine jobs and job order.
# Recorded shop-floor work or pieces with Quality block it. --with-history also removes, for parts whose raw material
# is Received, their machine jobs (running ones too), work log, operation history and the machine time it counted.
# No backup is taken.
set -euo pipefail

usage() {
  echo 'Usage: bash deploy/scripts/clear-operation-plan.sh ORDER_CODE [--with-history] [--apply] (for example, 5069 or 5069-2)' >&2
  exit 2
}

[[ $# -ge 1 && $# -le 3 && ${1-} =~ ^[0-9]{4}(-[0-9]+)?$ ]] || usage
seen=' '
for flag in "${@:2}"; do
  [[ ($flag == --apply || $flag == --with-history) && $seen != *" $flag "* ]] || usage
  seen+="$flag "
done

deploy_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
compose=(docker compose --project-directory "$deploy_dir" -f "$deploy_dir/compose.yaml")

"${compose[@]}" exec -T api node --env-file=/run/secrets/app_env dist/cli/clear-operation-plan.js "$@"
