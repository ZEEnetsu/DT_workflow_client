#!/bin/bash
set -euo pipefail
umask 077
: "${PGHOST:?}" "${PGUSER:?}" "${PGDATABASE:?}" "${PGPASSFILE:?}"
backup_dir="${BACKUP_DIR:-/var/backups/denso-workflow}"
mkdir -p -- "$backup_dir"
name="denso-$(date -u +%Y%m%dT%H%M%SZ)-$$.dump"
temporary="$backup_dir/$name.partial"
trap 'rm -f -- "$temporary"' EXIT
pg_dump --format=custom --no-owner --file="$temporary"
pg_restore --list "$temporary" >/dev/null
mv -- "$temporary" "$backup_dir/$name"
(cd -- "$backup_dir" && sha256sum "$name" > "$name.sha256")
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
/bin/bash "$script_dir/backup-offsite.sh" "$backup_dir" "$name"
