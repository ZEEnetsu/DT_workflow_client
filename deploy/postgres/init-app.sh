#!/bin/sh
set -eu
# Runs only on an empty PostgreSQL volume. The application role is not a superuser.
export DENSO_APP_PASSWORD="$(cat /run/secrets/app_db_password)"
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 <<'SQL'
\getenv app_password DENSO_APP_PASSWORD
CREATE ROLE denso_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';
ALTER DATABASE denso_workflow OWNER TO denso_app;
GRANT ALL ON SCHEMA public TO denso_app;
SQL
unset DENSO_APP_PASSWORD
