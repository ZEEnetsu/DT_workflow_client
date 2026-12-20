import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { I } from '../../shared/ui/icons'
import type { Machinist } from '../../domain/types'
import { shortDate } from '../../shared/components/ui'
import { RecordHistory } from '../../shared/components/HistoryChange'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ActionMenu, type ActionItem } from '../../shared/components/ActionMenu'
import { StatusLine } from '../../shared/frame/page-frame'
import { createLoadedAt } from '../../shared/hooks/loaded-at'
import { useDemo } from '../../state/store'
import { LIMITS } from '../../domain/input-rules'
import { emptyMachinist, fieldsOf, machinistChanges, machinistIssues, MACHINIST_SKILLS, skillsLabel, type MachinistFields, type MachinistIssues, type MachinistSkill } from '../../domain/machinist-fields'
/** Codes of the machines this machinist runs (PPC's Machine settings). */
const machinesOf = (state: { shopMachines?: { code: string; machinistId?: string | null }[] }, id: string) => (state.shopMachines ?? []).filter((machine) => machine.machinistId === id).map((machine) => machine.code)
import { addMachinist, listMachinists, removeMachinist, restoreMachinist, updateMachinist, type MachinistRoster } from './machinists-api'
import { Window, Group, Changes } from '../../shared/ui/Window'
import { Check } from '../../shared/ui/Choice'
import { Button } from '../../shared/ui/Button'
import { Field, FieldError } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { CountTabs } from '../../shared/ui/CountTabs'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { DetailsDrawer } from '../../shared/ui/SidePanel'
import { Nil } from '../../shared/ui/Status'

const labels = { name: 'Name', code: 'Machinist ID', skills: 'Skills', phone: 'Phone', email: 'Email', accountLoginId: 'Account login ID', status: 'Status', assignments: 'Assigned parts', employeeId: 'Employee ID' }
const filterFields: FilterField<Machinist>[] = [{ key: 'skills', label: 'Skills', values: (person) => person.skills, order: MACHINIST_SKILLS }]

/**
 * Add or edit one machinist. The machinist ID is assigned by the server. Checks show beside each field once someone
 * tries to save, then follow their typing; an edit lists what will change before it is saved.
 */
function MachinistDialog({ machinist, onClose, onSaved }: { machinist?: Machinist; onClose: () => void; onSaved: (machinist: Machinist) => void }) {
  const original = useMemo(() => machinist ? fieldsOf(machinist) : emptyMachinist(), [machinist])
  const [fields, setFields] = useState<MachinistFields>(original)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tried, setTried] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFieldSetElement>(null)
  const id = useId()
  const issues = machinistIssues(fields)
  const shown: MachinistIssues = tried ? issues : {}
  const count = Object.keys(shown).length
  const changes = machinist ? machinistChanges(original, fields) : []
  const editing = !!machinist
  const toggle = (skill: MachinistSkill) => setFields((current) => ({ ...current, skills: current.skills.includes(skill) ? current.skills.filter((item) => item !== skill) : [...current.skills, skill] }))
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || (editing && !changes.length)) return
    setError(''); setTried(true)
    if (Object.keys(issues).length) { window.setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0); return }
    setBusy(true)
    try { onSaved(machinist ? await updateMachinist(machinist, fields) : await addMachinist(fields)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save the machinist.') } finally { setBusy(false) }
  }
  const title = editing ? `Edit ${machinist.name}` : 'Add machinist'
  return <Window title={title} line={editing ? `${machinist.code}. Changes go to the directory history with your name and the time.` : 'A machinist ID (MCH-…) is assigned when you save.'} closeLabel={`Close ${title.toLowerCase()}`} busy={busy} initialFocus={nameRef} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={editing && (changes.length ? <Changes count items={changes.map((change) => ({ name: change.label, before: change.before, after: change.after }))} /> : 'No changes yet.')}
    actions={<>
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      {editing && <Button disabled={busy || !changes.length} onClick={() => { setFields(original); setTried(false); setError('') }}>Reset</Button>}
      <Button type="submit" kind="main" disabled={editing && !changes.length} busy={busy} busyLabel="Saving…">{editing ? 'Save changes' : 'Add machinist'}</Button>
    </>}>
    <fieldset ref={form} disabled={busy}>
      <Field label="Full name" error={shown.name}><input ref={nameRef} aria-required autoComplete="off" maxLength={LIMITS.name} value={fields.name} onChange={(event) => setFields({ ...fields, name: event.target.value })} /></Field>
      <Group title="Skills" aside={<span aria-live="polite">{fields.skills.length ? `${fields.skills.length} of ${MACHINIST_SKILLS.length} selected` : 'None selected'}</span>}>
        <fieldset aria-label="Skills" aria-describedby={`${id}-skills`} className="!grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
          {MACHINIST_SKILLS.map((skill, index) => <Check key={skill} checked={fields.skills.includes(skill)} onChange={() => toggle(skill)} {...(index === 0 && shown.skills ? { 'aria-invalid': true, 'aria-describedby': `${id}-skills` } : {})}>{skill}</Check>)}
        </fieldset>
        {shown.skills ? <FieldError id={`${id}-skills`}>{shown.skills}</FieldError> : <p id={`${id}-skills`} className="ui-field-hint">Choose every machine or operation they can run.</p>}
      </Group>
      <Group title="Contact" columns={2}>
        <Field label="Phone number" optional error={shown.phone}><input type="tel" inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" maxLength={30} value={fields.phone} onChange={(event) => setFields({ ...fields, phone: event.target.value })} /></Field>
        <Field label="Email address" optional error={shown.email}><input type="email" inputMode="email" autoComplete="email" placeholder="name@example.com" maxLength={LIMITS.email} value={fields.email} onChange={(event) => setFields({ ...fields, email: event.target.value })} /></Field>
      </Group>
      <Field label="Mechanist login ID" optional error={shown.accountLoginId} hint="Link an active Mechanist account to let this person start, pause, stop and finish assigned work."><input autoComplete="off" maxLength={80} placeholder="Existing Mechanist account" value={fields.accountLoginId} onChange={(event) => setFields({ ...fields, accountLoginId: event.target.value })} /></Field>
    </fieldset>
    {(count > 0 || error) && <Message>{error || (count === 1 ? Object.values(shown)[0] : 'Correct the highlighted fields.')}</Message>}
  </Window>
}

function ConfirmDialog({ machinist, mode, assigned, machines, onClose, onDone }: { machinist: Machinist; mode: 'delete' | 'restore'; assigned: number; machines: string[]; onClose: () => void; onDone: (machinist: Machinist) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const deleting = mode === 'delete'
  return <Window question={deleting ? 'problem' : 'todo'} title={deleting ? `Delete ${machinist.name}?` : `Restore ${machinist.name}?`} line={[machinist.code, machinist.phone, machinist.email].filter(Boolean).join(' · ')} busy={busy} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind={deleting ? 'delete' : 'main'} icon={deleting ? I.trash : I.back} busy={busy} busyLabel={deleting ? 'Deleting…' : 'Restoring…'} onClick={async () => { setBusy(true); setError(''); try { onDone(await (deleting ? removeMachinist : restoreMachinist)(machinist)) } catch (failure) { setError(failure instanceof Error ? failure.message : `Could not ${mode} the machinist.`) } finally { setBusy(false) } }}>{deleting ? 'Delete machinist' : 'Restore machinist'}</Button></>}>
    <p>{deleting
      ? <>They move to <b className="text-ink">Deleted</b> and can be restored later.{assigned ? ` The ${assigned} ${assigned === 1 ? 'part' : 'parts'} already assigned keep this name.` : ''}{machines.length ? ` They run ${machines.join(', ')}: ${machines.length === 1 ? 'its work shows' : 'their work shows'} “Machinist is unavailable” in Machine planning until PPC picks someone else in Machine settings.` : ''} The history is kept.</>
      : <>They return to the active directory with the same machinist ID and details.</>}</p>
    <PersistentMessage scope={`machinists-${mode}-${machinist.id}-error`} text={error} onDismiss={() => setError('')} />
  </Window>
}

/** PPC's machinist directory: who they are, what they can run and how to reach them. Deleting keeps earlier assignments and history. */
export function MachinistsPage() {
  const { state, refresh } = useDemo()
  const [data, setData] = useState<MachinistRoster>({ machinists: [], history: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<Machinist | 'new' | null>(null)
  const [confirming, setConfirming] = useState<{ machinist: Machinist; mode: 'delete' | 'restore' } | null>(null)
  const [view, setView] = useState<'active' | 'deleted'>('active')
  const [search, setSearch] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [loadedAt] = useState(createLoadedAt)
  const load = async () => { const roster = await listMachinists(); loadedAt.touch(); return roster }
  const reload = async () => { setData(await load()) }
  useEffect(() => { let live = true; load().then((value) => { if (live) setData(value) }).catch((failure) => { if (live) setLoadError(failure.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [])
  // The workspace carries the directory for the PPC sheets, so refresh it too.
  const changed = (message: string) => { setEditing(null); setConfirming(null); setNotice(message); void Promise.all([reload(), refresh()]).catch((failure) => setError(failure.message)) }
  const retry = () => { setLoadError(''); setLoading(true); load().then(setData).catch((failure) => setLoadError(failure.message)).finally(() => setLoading(false)) }
  const assignedTo = (name: string) => state.parts.filter((part) => part.ppc.material?.assignedMachinist === name).length
  const counts = { active: data.machinists.filter((person) => !person.removedAt).length, deleted: data.machinists.filter((person) => person.removedAt).length }
  const query = search.trim().toLowerCase()
  const inView = data.machinists.filter((person) => (view === 'deleted') === !!person.removedAt && (!query || [person.code, person.name, person.phone, person.email, person.employeeId].join(' ').toLowerCase().includes(query)))
  const filters = useListFilters(filterFields, inView)
  const visible = filters.apply(inView).sort((a, b) => a.name.localeCompare(b.name))
  const nameOf = (id: string) => { const person = data.machinists.find((item) => item.id === id); return person ? `${person.name} (${person.code})` : 'Machinist' }
  const history = data.history.map((event) => ({ ...event, reason: `${event.reason} · ${nameOf(event.machinistId)}` }))
  const open = (person: Machinist, mode: 'delete' | 'restore') => { setNotice(''); setConfirming({ machinist: person, mode }) }
  const actionsFor = (person: Machinist): ActionItem[] => person.removedAt
    ? [{ label: 'Restore', icon: I.back, onSelect: () => open(person, 'restore') }]
    : [{ label: 'Edit', icon: I.edit, onSelect: () => { setNotice(''); setEditing(person) } }, { label: 'Delete', icon: I.trash, danger: true, onSelect: () => open(person, 'delete') }]
  const contact = (value: string | undefined, href: string) => value ? <a className="ui-link" href={href}>{value}</a> : <Nil />
  const empty = view === 'deleted' ? { title: 'No deleted machinists' } : { title: 'No machinists yet', text: 'Add the first one with Add machinist.' }
  return <>
    <SheetPage
      title="Machinists"
      line="Skills, machines and contacts"
      notices={<>
        <PersistentMessage scope="machinists-error" text={error} onDismiss={() => setError('')} />
        <PersistentMessage scope="machinists-notice" text={notice} kind="success" onDismiss={() => setNotice('')} />
      </>}
      tabs={<CountTabs label="Machinist status" value={view} onChange={setView} tabs={[{ key: 'active', label: 'Active', count: counts.active }, { key: 'deleted', label: 'Deleted', count: counts.deleted }]} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search name, ID, phone or email' }}
      filters={filters}
      download={{ name: view === 'deleted' ? 'Deleted machinists' : 'Machinists' }}
      more={[{ label: 'Directory history', icon: I.history, onSelect: () => setShowHistory(true) }]}
      actions={<Button kind="main" icon={I.plus} onClick={() => { setNotice(''); setEditing('new') }}>Add machinist</Button>}
      loadedAt={loadedAt}
    >
      <SheetTable list width={1040} state={!visible.length && <SheetState noun="machinists" loading={loading} error={loading ? null : loadError} onRetry={retry}
        filtered={!!query || !!filters.active} onShowAll={() => { setSearch(''); filters.clear() }} title={empty.title}>{empty.text}</SheetState>}>
        <thead><tr>
          <th className="ui-name-col" data-export-columns="Machinist ID|Name|Skills">Machinist</th>
          <th>Machines</th>
          <th>Work account</th>
          <th>Phone</th>
          <th>Email</th>
          <th>{view === 'deleted' ? 'Deleted' : 'Added'}</th>
          <th className="ui-go" data-export="skip"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>{visible.map((person) => {
          const machines = machinesOf(state, person.id)
          return <tr key={person.id}>
            <td className="ui-name-col">
              <strong data-export-part="Name">{person.name}</strong>
              <small><span className="tabular-nums" data-export-part="Machinist ID">{person.code}</span> · <span data-export-part="Skills"><span data-export-value={person.skills.join(' · ') || 'No skills yet'}>{skillsLabel(person.skills) || 'No skills yet'}</span></span></small>
            </td>
            <td><span data-export-value={machines.join(' · ')}>{machines.join(', ') || <Nil />}</span></td>
            <td>{person.accountLoginId || <Nil />}</td>
            <td className="whitespace-nowrap">{contact(person.phone, `tel:${(person.phone ?? '').replace(/[^\d+]/g, '')}`)}</td>
            <td>{contact(person.email, `mailto:${person.email ?? ''}`)}</td>
            <td className="whitespace-nowrap">{person.removedAt ? `${shortDate(person.removedAt)} · ${person.removedBy ?? ''}` : `${shortDate(person.addedAt)} · ${person.addedBy}`}</td>
            <td className="ui-go" data-export="skip"><ActionMenu label={`Actions for ${person.name}`} items={actionsFor(person)} /></td>
          </tr>
        })}</tbody>
      </SheetTable>
    </SheetPage>
    {!loading && <StatusLine><p className="ui-foot" role="status">{visible.length === counts[view] ? '' : `${visible.length} of `}{counts[view]} {counts[view] === 1 ? 'machinist' : 'machinists'}</p></StatusLine>}
    {showHistory && <DetailsDrawer label="Directory history" title="Directory history" line="Who added, edited, deleted or restored whom" closeLabel="Close directory history" onClose={() => setShowHistory(false)}>
      <RecordHistory events={history} labels={labels} empty="Added, edited, deleted and restored machinists will appear here." />
    </DetailsDrawer>}
    {editing && <MachinistDialog machinist={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={(person) => changed(editing === 'new' ? `${person.name} added as ${person.code}.` : `${person.name} (${person.code}) saved.`)} />}
    {confirming && <ConfirmDialog machinist={confirming.machinist} mode={confirming.mode} assigned={assignedTo(confirming.machinist.name)} machines={machinesOf(state, confirming.machinist.id)} onClose={() => setConfirming(null)} onDone={(person) => changed(confirming.mode === 'delete' ? `${person.name} deleted. Restore them from the Deleted tab if needed.` : `${person.name} restored.`)} />}
  </>
}
