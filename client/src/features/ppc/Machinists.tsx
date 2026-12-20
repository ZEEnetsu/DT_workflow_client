import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import type { Machinist } from '../../domain/types'
import { PageHeading, SearchBox, shortDate } from '../../shared/components/ui'
import { RecordHistory } from '../../shared/components/HistoryChange'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { ListHeader } from '../../shared/components/ListHeader'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { tw } from '../../shared/styles/classes'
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

const labels = { name: 'Name', code: 'Machinist ID', skills: 'Skills', phone: 'Phone', email: 'Email', accountLoginId: 'Account login ID', status: 'Status', assignments: 'Assigned parts', employeeId: 'Employee ID' }
const filterFields: FilterField<Machinist>[] = [{ key: 'skills', label: 'Skills', values: (person) => person.skills, order: MACHINIST_SKILLS }]

/** A machinist's skills as small chips; older records may have none yet. */
function SkillChips({ skills }: { skills: readonly string[] }) {
  if (!skills.length) return <em className={tw('muted-cell')}>No skills yet</em>
  return <span className="flex max-w-[340px] flex-wrap gap-1">{skills.map((skill) => <span key={skill} className="rounded-md bg-accent-soft px-2 py-0.5 text-small font-bold text-accent-ink">{skill}</span>)}</span>
}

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
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind={deleting ? 'delete' : 'main'} icon={deleting ? Trash2 : RotateCcw} busy={busy} busyLabel={deleting ? 'Deleting…' : 'Restoring…'} onClick={async () => { setBusy(true); setError(''); try { onDone(await (deleting ? removeMachinist : restoreMachinist)(machinist)) } catch (failure) { setError(failure instanceof Error ? failure.message : `Could not ${mode} the machinist.`) } finally { setBusy(false) } }}>{deleting ? 'Delete machinist' : 'Restore machinist'}</Button></>}>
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
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<Machinist | 'new' | null>(null)
  const [confirming, setConfirming] = useState<{ machinist: Machinist; mode: 'delete' | 'restore' } | null>(null)
  const [view, setView] = useState<'active' | 'deleted'>('active')
  const [search, setSearch] = useState('')
  const reload = async () => { setData(await listMachinists()) }
  useEffect(() => { let live = true; listMachinists().then((value) => { if (live) setData(value) }).catch((failure) => { if (live) setError(failure.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [])
  // The workspace carries the directory for the PPC sheets, so refresh it too.
  const changed = (message: string) => { setEditing(null); setConfirming(null); setNotice(message); void Promise.all([reload(), refresh()]).catch((failure) => setError(failure.message)) }
  const assignedTo = (name: string) => state.parts.filter((part) => part.ppc.material?.assignedMachinist === name).length
  const counts = { active: data.machinists.filter((person) => !person.removedAt).length, deleted: data.machinists.filter((person) => person.removedAt).length }
  const query = search.trim().toLowerCase()
  const inView = data.machinists.filter((person) => (view === 'deleted') === !!person.removedAt && (!query || [person.code, person.name, person.phone, person.email, person.employeeId].join(' ').toLowerCase().includes(query)))
  const filters = useListFilters(filterFields, inView)
  const visible = filters.apply(inView).sort((a, b) => a.name.localeCompare(b.name))
  const nameOf = (id: string) => { const person = data.machinists.find((item) => item.id === id); return person ? `${person.name} (${person.code})` : 'Machinist' }
  const history = data.history.map((event) => ({ ...event, reason: `${event.reason} · ${nameOf(event.machinistId)}` }))
  const open = (person: Machinist, mode: 'delete' | 'restore') => { setNotice(''); setConfirming({ machinist: person, mode }) }
  const contact = (value: string | undefined, href: string) => value ? <a className="font-semibold text-accent-ink underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]" href={href}>{value}</a> : <span className={tw('muted-cell')}>—</span>
  return <>
    <PageHeading eyebrow="PPC / DIRECTORY" title="Machinist directory" aside={<button type="button" className={tw('button button-primary')} onClick={() => { setNotice(''); setEditing('new') }}><Plus size={16} />Add machinist</button>} />
    <PersistentMessage scope="machinists-error" text={error} onDismiss={() => setError('')} className="mb-4 rounded-xl bg-danger-soft p-4 text-body text-danger-ink" />
    <PersistentMessage scope="machinists-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-body text-positive-ink" />
    {loading ? <p role="status" className="p-6 text-muted">Loading machinists…</p> : <>
      <section className={tw('surface table-surface')}>
        <ListHeader
          title="Machinists"
          count={counts[view]}
          download={{ name: view === 'deleted' ? 'Deleted machinists' : 'Machinists' }}
          tabs={<div className={tw('segmented')} role="tablist" aria-label="Machinist status">{(['active', 'deleted'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={view === item} onClick={() => setView(item)}>{item === 'active' ? 'Active' : 'Deleted'} <span>{counts[item]}</span></button>)}</div>}
          search={<SearchBox value={search} onChange={setSearch} placeholder="Search name, ID, phone or email" />}
          filters={filters}
        />
        <ScrollableTable><table className={tw('data-table vendor-table')}><thead><tr><th className={tw('sticky-col sticky-head')}>Machinist ID</th><th>Name</th><th>Skills</th><th>Machines</th><th>Work account</th><th>Phone</th><th>Email</th><th>{view === 'deleted' ? 'Deleted' : 'Added'}</th><th className={tw('action-col')} data-export="skip">Actions</th></tr></thead><tbody>{visible.map((person) => <tr key={person.id}>
          <td className={tw('sticky-col sticky-body')}><span className={tw('part-code')}>{person.code}</span></td>
          <td><strong className="text-ink">{person.name}</strong></td>
          <td className="whitespace-normal py-2" data-export-value={skillsLabel(person.skills)}><SkillChips skills={person.skills} /></td>
          <td className="whitespace-normal py-2" data-export-value={machinesOf(state, person.id).join(', ')}>{(() => { const codes = machinesOf(state, person.id); return codes.length ? <span className="flex max-w-[220px] flex-wrap gap-1">{codes.map((code) => <span key={code} className="rounded-md bg-surface-soft px-2 py-0.5 text-small font-bold text-ink ring-1 ring-line">{code}</span>)}</span> : <span className={tw('muted-cell')}>—</span> })()}</td>
          <td>{person.accountLoginId || '—'}</td>
          <td>{contact(person.phone, `tel:${(person.phone ?? '').replace(/[^\d+]/g, '')}`)}</td>
          <td>{contact(person.email, `mailto:${person.email ?? ''}`)}</td>
          <td>{person.removedAt ? `${shortDate(person.removedAt)} · ${person.removedBy ?? ''}` : `${shortDate(person.addedAt)} · ${person.addedBy}`}</td>
          <td className={tw('action-col')} data-export="skip">{person.removedAt
            ? <button type="button" className={tw('table-action')} aria-label={`Restore ${person.name}`} title={`Restore ${person.name}`} onClick={() => open(person, 'restore')}><RotateCcw size={15} /></button>
            : <span className="flex justify-center gap-1.5"><button type="button" className={tw('table-action')} aria-label={`Edit ${person.name}`} title={`Edit ${person.name}`} onClick={() => { setNotice(''); setEditing(person) }}><Pencil size={15} /></button><button type="button" className={`${tw('table-action')} !bg-danger-soft !text-danger-ink`} aria-label={`Delete ${person.name}`} title={`Delete ${person.name}`} onClick={() => open(person, 'delete')}><Trash2 size={15} /></button></span>}</td>
        </tr>)}</tbody></table></ScrollableTable>
        {!visible.length && <p className="p-8 text-center text-body text-muted">{query || filters.active ? 'No matching machinists.' : view === 'deleted' ? 'No deleted machinists.' : 'No machinists yet. Add the first one.'}</p>}
      </section>
      <section className={`${tw('surface')} mt-5 p-5 md:p-6`}><h2 className="mb-4 font-bold">Directory history</h2><RecordHistory events={history} labels={labels} empty="Added, edited, deleted and restored machinists will appear here." /></section>
    </>}
    {editing && <MachinistDialog machinist={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={(person) => changed(editing === 'new' ? `${person.name} added as ${person.code}.` : `${person.name} (${person.code}) saved.`)} />}
    {confirming && <ConfirmDialog machinist={confirming.machinist} mode={confirming.mode} assigned={assignedTo(confirming.machinist.name)} machines={machinesOf(state, confirming.machinist.id)} onClose={() => setConfirming(null)} onDone={(person) => changed(confirming.mode === 'delete' ? `${person.name} deleted. Restore them from the Deleted tab if needed.` : `${person.name} restored.`)} />}
  </>
}
