import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { I } from '../../shared/ui/icons'
import type { Machinist } from '../../domain/types'
import { shortDate } from '../../shared/components/ui'
import { RecordHistory } from '../../shared/components/HistoryChange'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ActionMenu, type ActionItem } from '../../shared/components/ActionMenu'
import { StatusLine } from '../../shared/frame/page-frame'
import { createLoadedAt } from '../../shared/hooks/loaded-at'
import { useDemo } from '../../state/store'
import { machinistStatus, MACHINIST_SKILLS, notInDirectory, orderedSkills, skillChanges, skillsIssue, skillsLabel, type MachinistSkill } from '../../domain/machinist-fields'
import { listMachinists, setSkills, type MachinistRoster } from './machinists-api'
import { Window, Group, Changes } from '../../shared/ui/Window'
import { Check } from '../../shared/ui/Choice'
import { Button } from '../../shared/ui/Button'
import { FieldError } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { CountTabs } from '../../shared/ui/CountTabs'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { DetailsDrawer } from '../../shared/ui/SidePanel'
import { Nil, Status, type Signal } from '../../shared/ui/Status'

/** Codes of the machines this machinist runs (PPC's Machine settings). */
const machinesOf = (state: { shopMachines?: { code: string; machinistId?: string | null }[] }, id: string) => (state.shopMachines ?? []).filter((machine) => machine.machinistId === id).map((machine) => machine.code)
const labels = { name: 'Name', code: 'Machinist ID', skills: 'Skills', phone: 'Phone', email: 'Email', accountLoginId: 'Account login ID', status: 'Status', assignments: 'Assigned parts', employeeId: 'Employee ID' }
const filterFields: FilterField<Machinist>[] = [{ key: 'skills', label: 'Skills', values: (person) => person.skills, order: MACHINIST_SKILLS }]
const STATUS_SIGNAL: Record<string, Signal> = { Active: 'done', 'On hold': 'hold', Deleted: 'problem', 'Not a machinist': 'idle' }

/** PPC's one change: what a machinist can run. Ticks below, the skills added and taken away in the foot. */
function SkillsDialog({ machinist, onClose, onSaved }: { machinist: Machinist; onClose: () => void; onSaved: (machinist: Machinist) => void }) {
  const [skills, setPicked] = useState<MachinistSkill[]>(orderedSkills(machinist.skills ?? []))
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [tried, setTried] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  const id = useId()
  const issue = tried ? skillsIssue(skills) : undefined
  const { added, removed, changed } = skillChanges(machinist.skills ?? [], skills)
  const toggle = (skill: MachinistSkill) => setPicked((current) => orderedSkills(current.includes(skill) ? current.filter((item) => item !== skill) : [...current, skill]))
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !changed) return
    setError(''); setTried(true)
    if (skillsIssue(skills)) { first.current?.focus(); return }
    setBusy(true)
    try { onSaved(await setSkills(machinist, skills)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save the skills.') } finally { setBusy(false) }
  }
  const title = `Skills of ${machinist.name}`
  return <Window title={title} line={`${machinist.code}. Name, contact and status come from the Director's employee directory.`} closeLabel={`Close ${title.toLowerCase()}`} busy={busy} initialFocus={first} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={changed ? <Changes count items={[...added.length ? [{ name: 'Added', after: skillsLabel(added) }] : [], ...removed.length ? [{ name: 'Taken away', after: skillsLabel(removed) }] : []]} /> : 'No changes yet.'}
    actions={<>
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      <Button disabled={busy || !changed} onClick={() => { setPicked(orderedSkills(machinist.skills ?? [])); setTried(false); setError('') }}>Reset</Button>
      <Button type="submit" kind="main" disabled={!changed} busy={busy} busyLabel="Saving…">Save skills</Button>
    </>}>
    <Group title="Skills" aside={<span aria-live="polite">{skills.length ? `${skills.length} of ${MACHINIST_SKILLS.length} selected` : 'None selected'}</span>}>
      <fieldset aria-label="Skills" aria-describedby={`${id}-skills`} disabled={busy} className="!grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
        {MACHINIST_SKILLS.map((skill, index) => <Check key={skill} ref={index === 0 ? first : undefined} checked={skills.includes(skill)} onChange={() => toggle(skill)} {...(index === 0 && issue ? { 'aria-invalid': true, 'aria-describedby': `${id}-skills` } : {})}>{skill}</Check>)}
      </fieldset>
      {issue ? <FieldError id={`${id}-skills`}>{issue}</FieldError> : <p id={`${id}-skills`} className="ui-field-hint">Choose every machine or operation they can run. Machine settings and Machine planning offer them only for these.</p>}
    </Group>
    {error && <Message>{error}</Message>}
  </Window>
}

/**
 * PPC's machinists: the employees with the role Machinist in the Director's directory, with what each can run, the
 * machines they run and how to reach them. PPC sets the skills; the Director adds, edits, holds and deletes people.
 */
export function MachinistsPage() {
  const { state, refresh, notify } = useDemo()
  const [data, setData] = useState<MachinistRoster>({ machinists: [], history: [] })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [editing, setEditing] = useState<Machinist | null>(null)
  const [view, setView] = useState<'active' | 'inactive'>('active')
  const [search, setSearch] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [loadedAt] = useState(createLoadedAt)
  const load = async () => { const roster = await listMachinists(); loadedAt.touch(); return roster }
  useEffect(() => { let live = true; load().then((value) => { if (live) setData(value) }).catch((failure) => { if (live) setLoadError(failure.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [])
  // The workspace carries the machinists for the PPC sheets, so it is read again too.
  const saved = (person: Machinist) => { setEditing(null); notify('success', `Skills of ${person.name} (${person.code}) saved.`); void Promise.all([load().then(setData), refresh()]).catch((failure) => notify('error', failure.message)) }
  const retry = () => { setLoadError(''); setLoading(true); load().then(setData).catch((failure) => setLoadError(failure.message)).finally(() => setLoading(false)) }
  const counts = { active: data.machinists.filter((person) => !person.removedAt).length, inactive: data.machinists.filter((person) => person.removedAt).length }
  const query = search.trim().toLowerCase()
  const inView = data.machinists.filter((person) => (view === 'inactive') === !!person.removedAt && (!query || [person.code, person.name, person.phone, person.email].join(' ').toLowerCase().includes(query)))
  const filters = useListFilters(filterFields, inView)
  // Every column sorts; the normal order is by name.
  const sort = useSheetSort<Machinist>({
    name: { value: (person) => person.name },
    machines: { value: (person) => machinesOf(state, person.id).join(', ') },
    phone: { value: (person) => person.phone?.trim() },
    email: { value: (person) => person.email?.trim() },
    status: { value: (person) => machinistStatus(person) },
  })
  const visible = sort.apply(filters.apply(inView).sort((a, b) => a.name.localeCompare(b.name)))
  const outside = data.machinists.filter((person) => !person.removedAt && notInDirectory(person)).length
  const nameOf = (id: string) => { const person = data.machinists.find((item) => item.id === id); return person ? `${person.name} (${person.code})` : 'Machinist' }
  const history = data.history.map((event) => ({ ...event, reason: `${event.reason} · ${nameOf(event.machinistId)}` }))
  const actionsFor = (person: Machinist): ActionItem[] => [{
    label: 'Edit skills', icon: I.edit, disabled: !!person.removedAt,
    reason: person.removedAt ? `${person.inactive === 'On hold' ? 'On hold' : person.inactive === 'Not a machinist' ? 'No longer a machinist' : 'Deleted'} in the employee directory.` : undefined,
    onSelect: () => setEditing(person),
  }]
  const contact = (value: string | undefined, href: string) => value ? <a className="ui-link" href={href}>{value}</a> : <Nil />
  const empty = view === 'inactive' ? { title: 'No inactive machinists', text: 'Machinists on hold, deleted or given another role in the employee directory show here.' }
    : { title: 'No machinists yet', text: 'The Director adds people with the role Machinist in Employees.' }
  return <>
    <SheetPage
      title="Machinists"
      line="People come from the Director's employee directory; PPC sets their skills"
      tabs={<CountTabs label="Machinist status" value={view} onChange={setView} tabs={[{ key: 'active', label: 'Active', count: counts.active }, { key: 'inactive', label: 'Inactive', count: counts.inactive }]} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search name, ID, phone or email' }}
      filters={filters}
      download={{ name: view === 'inactive' ? 'Inactive machinists' : 'Machinists' }}
      more={[{ label: 'Skills history', icon: I.history, onSelect: () => setShowHistory(true) }]}
      loadedAt={loadedAt}
    >
      <SheetTable list width={980} state={!visible.length && <SheetState noun="machinists" loading={loading} error={loading ? null : loadError} onRetry={retry}
        filtered={!!query || !!filters.active} onShowAll={() => { setSearch(''); filters.clear() }} title={empty.title}>{empty.text}</SheetState>}>
        <thead><tr>
          <SortHead sort={sort} name="name" label="Machinist" className="ui-name-col" columns={['Machinist ID', 'Name', 'Skills']} />
          <SortHead sort={sort} name="machines" label="Machines" />
          <SortHead sort={sort} name="phone" label="Phone" />
          <SortHead sort={sort} name="email" label="Email" />
          <SortHead sort={sort} name="status" label="Status" />
          <th className="ui-go" data-export="skip"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>{visible.map((person) => {
          const machines = machinesOf(state, person.id)
          const status = machinistStatus(person)
          return <tr key={person.id} data-machinist={person.code}>
            <td className="ui-name-col">
              <strong data-export-part="Name">{person.name}</strong>
              <small><span className="tabular-nums" data-export-part="Machinist ID">{person.code}</span> · <span data-export-part="Skills"><span data-export-value={person.skills.join(' · ') || 'No skills yet'}>{skillsLabel(person.skills) || 'No skills yet'}</span></span></small>
            </td>
            <td><span data-export-value={machines.join(' · ')}>{machines.join(', ') || <Nil />}</span></td>
            <td className="whitespace-nowrap">{contact(person.phone, `tel:${(person.phone ?? '').replace(/[^\d+]/g, '')}`)}</td>
            <td>{contact(person.email, `mailto:${person.email ?? ''}`)}</td>
            <td data-export-value={notInDirectory(person) && !person.removedAt ? `${status} · Not in directory yet` : status}>
              <Status signal={STATUS_SIGNAL[status] ?? 'idle'} note={person.removedAt ? shortDate(person.removedAt) : undefined}>{status}</Status>
              {notInDirectory(person) && !person.removedAt && <small className="ui-flags"><span data-s="todo" title="From PPC's older list. The Director moves them into the employee directory.">Not in directory yet</span></small>}
            </td>
            <td className="ui-go" data-export="skip"><ActionMenu label={`Actions for ${person.name}`} items={actionsFor(person)} /></td>
          </tr>
        })}</tbody>
      </SheetTable>
    </SheetPage>
    {!loading && <StatusLine><p className="ui-foot" role="status">{[`${visible.length === counts[view] ? '' : `${visible.length} of `}${counts[view]} ${counts[view] === 1 ? 'machinist' : 'machinists'}`, view === 'active' && outside ? `${outside} not in the employee directory yet` : ''].filter(Boolean).join(' · ')}</p></StatusLine>}
    {showHistory && <DetailsDrawer label="Skills history" title="Skills history" line="Who changed whose skills, and the older directory's changes" closeLabel="Close skills history" onClose={() => setShowHistory(false)}>
      <RecordHistory events={history} labels={labels} empty="Skill changes will appear here." />
    </DetailsDrawer>}
    {editing && <SkillsDialog machinist={editing} onClose={() => setEditing(null)} onSaved={saved} />}
  </>
}
