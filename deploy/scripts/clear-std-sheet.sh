#!/usr/bin/env bash
# Clear the STD sheet of the first order of a model (5069), never 5069-2.
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo 'Usage: bash deploy/scripts/clear-std-sheet.sh MODEL_NUMBER (for example, 5069)' >&2
  exit 2
fi
if [[ ! $1 =~ ^[0-9]{4}$ ]]; then
  echo 'Usage: bash deploy/scripts/clear-std-sheet.sh MODEL_NUMBER (for example, 5069)' >&2
  exit 2
fi

model="$1"
deploy_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
compose=(docker compose --project-directory "$deploy_dir" -f "$deploy_dir/compose.yaml")

psql_for_model() {
  "${compose[@]}" exec -T db sh -c '
    export PGPASSWORD="$(cat /run/secrets/postgres_password)"
    exec psql -X -v ON_ERROR_STOP=1 -v model="$1" -U postgres -d denso_workflow
  ' sh "$model"
}

echo "STD sheet preview for order $model (later orders of this model are excluded):"
psql_for_model <<'SQL'
SELECT set_config('denso.target_model', :'model', false);
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM workflow_state s,
         jsonb_array_elements(s.data->'machines') machine
    WHERE s.id = 1 AND machine->>'code' = current_setting('denso.target_model')
  ) THEN
    RAISE EXCEPTION 'Machine order % does not exist', current_setting('denso.target_model');
  END IF;
END $$;

SELECT machine->>'code' AS order_code,
       machine->>'name' AS machine_name,
       (SELECT count(*) FROM jsonb_array_elements(coalesce(s.data->'stdLines', '[]'::jsonb)) line
        WHERE line->>'orderCode' = :'model') AS std_rows,
       coalesce(s.data->'stdImportedOrders', '[]'::jsonb) ? :'model' AS imported
FROM workflow_state s,
     jsonb_array_elements(s.data->'machines') machine
WHERE s.id = 1 AND machine->>'code' = :'model';
SQL

echo 'Creating and verifying a production database backup...'
/bin/bash "$deploy_dir/scripts/backup-compose.sh"

psql_for_model <<'SQL'
BEGIN;
SET LOCAL lock_timeout = '10s';
SELECT set_config('denso.target_model', :'model', true);
SELECT pg_advisory_xact_lock(hashtext('denso-workflow-write'));
SELECT 1 FROM workflow_state WHERE id = 1 FOR UPDATE;

DO $$
DECLARE target text := current_setting('denso.target_model');
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM workflow_state s,
         jsonb_array_elements(s.data->'machines') machine
    WHERE s.id = 1 AND machine->>'code' = target
  ) THEN
    RAISE EXCEPTION 'Machine order % does not exist', target;
  END IF;

  IF EXISTS (
    SELECT 1 FROM workflow_state s,
         jsonb_array_elements(coalesce(s.data->'stdLines', '[]'::jsonb)) line
    WHERE s.id = 1 AND line->>'orderCode' = target
      AND (
        nullif(line->>'poSentAt', '') IS NOT NULL
        OR jsonb_array_length(coalesce(line->'receipts', '[]'::jsonb)) > 0
        OR EXISTS (
          SELECT 1
          FROM jsonb_array_elements(coalesce(s.data->'stdDispatches', '[]'::jsonb)) dispatch
          WHERE dispatch->>'lineId' = line->>'id'
             OR coalesce(dispatch->'lineIds', '[]'::jsonb) ? (line->>'id')
        )
      )
  ) OR EXISTS (
    SELECT 1 FROM workflow_mail_dispatches
    WHERE machine_code = target AND kind = 'STD'
  ) THEN
    RAISE EXCEPTION 'STD purchasing or vendor-mail history exists for %. No data changed.', target;
  END IF;
END $$;

UPDATE workflow_state
SET data = jsonb_set(
             jsonb_set(
               data, '{stdLines}',
               coalesce((
                 SELECT jsonb_agg(item.line ORDER BY item.position)
                 FROM jsonb_array_elements(coalesce(data->'stdLines', '[]'::jsonb))
                   WITH ORDINALITY AS item(line, position)
                 WHERE item.line->>'orderCode' IS DISTINCT FROM current_setting('denso.target_model')
               ), '[]'::jsonb)
             ),
             '{stdImportedOrders}',
             coalesce(data->'stdImportedOrders', '[]'::jsonb)
               - current_setting('denso.target_model')
           ),
    version = version + 1,
    updated_at = now()
WHERE id = 1;
COMMIT;

SELECT (SELECT count(*) FROM jsonb_array_elements(coalesce(data->'stdLines', '[]'::jsonb)) line
        WHERE line->>'orderCode' = :'model') AS remaining_std_rows,
       coalesce(data->'stdImportedOrders', '[]'::jsonb) ? :'model' AS still_imported
FROM workflow_state WHERE id = 1;
SQL

echo "STD sheet cleared for order $model. Other orders and audit history were retained."
