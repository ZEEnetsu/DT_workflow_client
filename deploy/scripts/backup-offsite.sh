#!/bin/bash
set -euo pipefail
directory="${1:?Backup directory required}"
name="${2:?Backup filename required}"
[[ "$name" =~ ^denso-[0-9]{8}T[0-9]{6}Z-[0-9]+\.dump$ ]] || { echo 'Invalid backup filename.' >&2; exit 1; }
[[ -f "$directory/$name" && -f "$directory/$name.sha256" ]] || { echo 'Verified dump/checksum files are missing.' >&2; exit 1; }
if [[ -z "${BACKUP_REMOTE:-}" ]]; then
  echo "Database backup verified locally: $name; offsite transfer is not configured."
  exit 0
fi
command -v rclone >/dev/null
remote="${BACKUP_REMOTE%/}/database"
rclone copyto "$directory/$name" "$remote/$name"
rclone copyto "$directory/$name.sha256" "$remote/$name.sha256"
echo "Database backup verified and copied to the configured offsite remote: $name"
