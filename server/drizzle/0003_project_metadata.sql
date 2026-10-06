-- Existing machines stay published. New drafts are created only through Director APIs.
UPDATE workflow_state
SET data = jsonb_set(data, '{machines}', COALESCE((
  SELECT jsonb_agg(machine || jsonb_build_object(
    'projectId', COALESCE(machine->>'projectId', gen_random_uuid()::text),
    'revision', COALESCE((machine->>'revision')::int, 0),
    'codeLocked', COALESCE((machine->>'codeLocked')::boolean, false) OR EXISTS (
      SELECT 1 FROM workflow_imports WHERE machine_code = machine->>'code' AND status = 'committed'
    )
  )) FROM jsonb_array_elements(COALESCE(data->'machines', '[]'::jsonb)) AS machine
), '[]'::jsonb)), version = version + 1, updated_at = now();
