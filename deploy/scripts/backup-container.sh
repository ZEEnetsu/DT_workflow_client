#!/bin/sh
set -eu
umask 077
export PGPASSWORD="$(cat /run/secrets/postgres_password)"
name="denso-$(date -u +%Y%m%dT%H%M%SZ)-$$.dump"
temporary="/backups/$name.partial"
trap 'rm -f "$temporary"' EXIT HUP INT TERM
pg_dump --format=custom --no-owner --file="$temporary"
pg_restore --list "$temporary" >/dev/null
mv "$temporary" "/backups/$name"
cd /backups
sha256sum "$name" > "$name.sha256"
unset PGPASSWORD
printf '%s\n' "$name"
