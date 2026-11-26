#!/usr/bin/env bash
# Clear the STD sheet of the first order of a model (5069), never 5069-2.
set -euo pipefail

usage() {
  echo 'Usage: bash deploy/scripts/clear-std-sheet.sh [--force] MODEL_NUMBER (for example, 5073)' >&2
  exit 2
}

force=0
case $# in
  1) model="$1" ;;
  2) [[ $1 == --force ]] || usage; force=1; model="$2" ;;
  *) usage ;;
esac
[[ $model =~ ^[0-9]{4}$ ]] || usage

deploy_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
compose=(docker compose --project-directory "$deploy_dir" -f "$deploy_dir/compose.yaml")

psql_for_model() {
  "${compose[@]}" exec -T db sh -c '
    export PGPASSWORD="$(cat /run/secrets/postgres_password)"
    exec psql -X -v ON_ERROR_STOP=1 -v model="$1" -v force="$2" -U postgres -d denso_workflow
  ' sh "$model" "$force"
}

if [[ $force == 1 ]]; then
  echo 'FORCE mode: existing STD purchasing and vendor-mail history will not block the reset.'
  echo 'Rows with PO and receipt details will leave the live sheet; the backup and mail history remain.'
  echo 'Mail still being sent or awaiting mailbox reconciliation continues to block the reset.'
fi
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
       coalesce(s.data->'stdImportedOrders', '[]'::jsonb) ? :'model' AS imported,
       (SELECT count(*) FROM jsonb_array_elements(coalesce(s.data->'stdLines', '[]'::jsonb)) line
        WHERE line->>'orderCode' = :'model' AND nullif(line->>'poSentAt', '') IS NOT NULL) AS sent_po_rows,
       (SELECT count(*) FROM jsonb_array_elements(coalesce(s.data->'stdLines', '[]'::jsonb)) line
        WHERE line->>'orderCode' = :'model' AND jsonb_array_length(coalesce(line->'receipts', '[]'::jsonb)) > 0) AS received_rows,
       (SELECT count(*) FROM workflow_mail_dispatches
        WHERE machine_code = :'model' AND kind = 'STD') AS legacy_mail_records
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
SELECT set_config('denso.force_std_reset', :'force', true);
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
         jsonb_array_elements(coalesce(s.data->'stdLines', '[]'::jsonb)) line,
         jsonb_array_elements(coalesce(s.data->'stdDispatches', '[]'::jsonb)) dispatch
    WHERE s.id = 1 AND line->>'orderCode' = target
      AND dispatch->>'status' IN ('sending', 'uncertain')
      AND (dispatch->>'lineId' = line->>'id'
           OR coalesce(dispatch->'lineIds', '[]'::jsonb) ? (line->>'id'))
  ) OR EXISTS (
    SELECT 1 FROM workflow_mail_dispatches
    WHERE machine_code = target AND kind = 'STD'
      AND status IN ('prepared', 'sending', 'uncertain')
  ) THEN
    RAISE EXCEPTION 'STD vendor mail is still pending for %. Reconcile it before clearing the sheet.', target;
  END IF;

  IF current_setting('denso.force_std_reset') <> '1' AND (EXISTS (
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
  )) THEN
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
