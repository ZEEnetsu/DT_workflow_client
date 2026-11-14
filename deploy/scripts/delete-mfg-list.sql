-- Deletes the MFG parts list of ONE model (e.g. 5070): the Designer's list and its copies on every order of
-- that model (5070, 5070-2, ...). STD parts, other models, history entries and stored files are left alone.
-- It refuses when PPC, Quality or Assembly has started on any of those parts unless force=true, which lists that
-- work (and any vendor emails that named those parts) and deletes anyway. Sent-mail records and history stay.
-- Without apply=true it is a dry run that only reports what it would delete. Takes the app's own write lock,
-- so no save can interleave.
--
-- Dry run:  psql -U postgres -d denso_workflow -v model=5070 < delete-mfg-list.sql
-- Delete:   psql -U postgres -d denso_workflow -v model=5070 -v apply=true < delete-mfg-list.sql
-- Started:  add -v force=true to either command
\set ON_ERROR_STOP on
\if :{?model}
\else
  \echo 'Pass the model code: -v model=5070'
  \quit
\endif
\if :{?apply}
\else
  \set apply false
\endif
\if :{?force}
\else
  \set force false
\endif

begin;
select set_config('purge.model', :'model', true) as purge_model \gset
select set_config('purge.force', :'force', true) as purge_force \gset

do $$
declare
  m text := current_setting('purge.model');
  force boolean := current_setting('purge.force')::boolean;
  doc jsonb;
  designs int;
  copies int;
  orders text;
  started text;
  mails text;
  r record;
begin
  if m !~ '^[0-9]{4}$' then raise exception 'model must be the 4-digit model code, e.g. 5070 (got "%")', m; end if;
  -- The app's write lock, held until commit or rollback.
  perform pg_advisory_xact_lock(hashtext('denso-workflow-write'));
  select data into doc from workflow_state where id = 1 for update;
  if doc is null then raise exception 'No workflow data found.'; end if;

  select count(*) into designs
    from jsonb_array_elements(coalesce(doc->'designParts', '[]')) d
   where d->>'kind' = 'MFG' and d->>'modelCode' = m;
  select count(*), string_agg(distinct p->>'machineCode', ', ') into copies, orders
    from jsonb_array_elements(coalesce(doc->'parts', '[]')) p
   where p->>'kind' = 'MFG' and (p->>'machineCode' = m or p->>'machineCode' like m || '-%');
  -- Started = PPC chose a route or holds vendor/material data, or Quality recorded anything.
  select string_agg(p->>'partNo' || ' on ' || (p->>'machineCode'), ', ') into started
    from jsonb_array_elements(coalesce(doc->'parts', '[]')) p
   where p->>'kind' = 'MFG' and (p->>'machineCode' = m or p->>'machineCode' like m || '-%')
     and (coalesce(p->'ppc'->>'route', 'Unassigned') <> 'Unassigned'
          or (select count(*) from jsonb_object_keys(coalesce(p->'ppc', '{}'))) > 1
          or p ? 'quality');

  if started is not null and not force then
    raise exception 'Refused: work has already started on model % MFG parts: %', m, left(started, 600)
      using hint = 'Add -v force=true to see that work and delete anyway.';
  end if;
  if started is not null then
    raise notice 'force=true: discarding work already started on these parts:';
    for r in
      select p->>'partNo' as part_no, p->>'machineCode' as machine,
             coalesce(p->'ppc'->>'route', 'Unassigned') as route, p ? 'quality' as has_quality
        from jsonb_array_elements(coalesce(doc->'parts', '[]')) p
       where p->>'kind' = 'MFG' and (p->>'machineCode' = m or p->>'machineCode' like m || '-%')
         and (coalesce(p->'ppc'->>'route', 'Unassigned') <> 'Unassigned'
              or (select count(*) from jsonb_object_keys(coalesce(p->'ppc', '{}'))) > 1
              or p ? 'quality')
    loop
      raise notice '  % on %: route %, quality data %', r.part_no, r.machine, r.route, case when r.has_quality then 'yes' else 'no' end;
    end loop;
    select string_agg(distinct d.kind || ' ' || d.status || coalesce(' ' || d.po_number, '') || ' to ' || d.vendor_code, '; ') into mails
      from workflow_mail_dispatches d
     where exists (select 1 from jsonb_array_elements(coalesce(d.data->'lines', '[]')) l
                    where l->>'partId' in (select p->>'id' from jsonb_array_elements(coalesce(doc->'parts', '[]')) p
                                            where p->>'kind' = 'MFG' and (p->>'machineCode' = m or p->>'machineCode' like m || '-%')));
    raise notice 'Vendor emails that named these parts (records are kept): %', coalesce(mails, 'none');
  end if;
  if designs = 0 and copies = 0 then raise exception 'Nothing to delete: model % has no MFG parts.', m; end if;
  raise notice 'Model %: deleting % MFG parts from the parts list and % copies on orders [%].', m, designs, copies, coalesce(orders, 'none');

  update workflow_state set
    data = jsonb_set(jsonb_set(data,
             '{designParts}', coalesce((select jsonb_agg(d order by i) from jsonb_array_elements(coalesce(data->'designParts', '[]')) with ordinality t(d, i)
                                         where not (d->>'kind' = 'MFG' and d->>'modelCode' = m)), '[]'::jsonb)),
             '{parts}', coalesce((select jsonb_agg(p order by i) from jsonb_array_elements(coalesce(data->'parts', '[]')) with ordinality t(p, i)
                                   where not (p->>'kind' = 'MFG' and (p->>'machineCode' = m or p->>'machineCode' like m || '-%'))), '[]'::jsonb))
           -- Forget the imported MFG file name, so the Designer sees "Not imported" and can upload again.
           || jsonb_build_object('importedFiles',
                case when (coalesce(data->'importedFiles'->m, '{}'::jsonb) - 'MFG') = '{}'::jsonb
                     then coalesce(data->'importedFiles', '{}'::jsonb) - m
                     else jsonb_set(data->'importedFiles', array[m], (data->'importedFiles'->m) - 'MFG') end),
    version = version + 1,
    updated_at = now()
  where id = 1;
end $$;

\if :apply
commit;
\echo 'Deleted. Open sheets refresh on their next sync (within 30 seconds).'
\else
rollback;
\echo 'Dry run only: nothing was changed. Run again with -v apply=true to delete.'
\endif
