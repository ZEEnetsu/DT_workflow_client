import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { I, type IconType } from '../../shared/ui/icons'
import {
  EMPLOYEE_ROLES, employeeChanges, employeeFieldsOf, employeeFormIssues, emptyEmployee, fieldsFromMachinist, missingDetails, nameOf, nextOf,
  onlyDirector, roleLabel, roleOpens, roleText, saveEffects, signsIn, viewOf,
  type DeviceLock, type Effect as SaveEffect, type Employee, type EmployeeFields, type EmployeeIssues, type LegacyMachinist, type LoginChange,
} from '../../domain/employee-fields'
import { cleanEmployee } from '../../domain/employee-rules'
import { LIMITS } from '../../domain/input-rules'
import { ActionMenu, type ActionItem } from '../../shared/components/ActionMenu'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { RecordHistory } from '../../shared/components/HistoryChange'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { shortDate, shortDateTime } from '../../shared/components/ui'
import { StatusLine } from '../../shared/frame/page-frame'
import { createLoadedAt } from '../../shared/hooks/loaded-at'
import { useOptionalAuth } from '../../state/auth'
import { useOptionalDemo } from '../../state/store'
import { Button } from '../../shared/ui/Button'
import { CountTabs } from '../../shared/ui/CountTabs'
import { Effect, Effects, Facts, Section } from '../../shared/ui/Details'
import { Field } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Select } from '../../shared/ui/Select'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { DetailsDrawer } from '../../shared/ui/SidePanel'
import { Nil, Note, Status, type Signal } from '../../shared/ui/Status'
import { Changes, Group, Window } from '../../shared/ui/Window'
import {
  addEmployee, addFromMachinist, joinMachinist, listEmployees, removeEmployee, restoreEmployee, setEmployeeStatus, updateEmployee,
  type EmployeeRecords, type Saved,
} from './employees-api'

type View = 'Active' | 'On hold' | 'Deleted' | 'Not in directory'
type Act = 'hold' | 'activate' | 'delete' | 'restore'

const telOf = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
const STATUS_SIGNAL: Record<Exclude<View, 'Not in directory'>, Signal> = { Active: 'done', 'On hold': 'hold', Deleted: 'problem' }
const DEVICE_STATE: Record<string, [Signal, string]> = { approved: ['done', 'Approved'], pending: ['todo', 'Waiting for approval'], changed: ['todo', 'Changed, waiting for approval'], revoked: ['problem', 'Revoked'], seen: ['idle', 'Seen, not approved'] }

/** Where a person's login stands, as the list and its filter say it. */
function loginState(employee: Employee) {
  if (employee.login) return employee.login.status === 'active' ? 'Signs in' : 'Disabled'
  return signsIn(employee.role) && viewOf(employee) === 'Active' ? 'No login' : "Doesn't sign in"
}
const needsDetails = (employee: Employee) => !employee.role || missingDetails(employee).length > 0
const ROLE_ORDER = [...EMPLOYEE_ROLES.map((role) => role.label), 'No role from the list']
const filterFields: FilterField<Employee>[] = [
  { key: 'role', label: 'Role', values: (employee) => [roleLabel(employee.role) || 'No role from the list'], order: ROLE_ORDER },
  { key: 'login', label: 'Login', values: (employee) => [loginState(employee)], order: ['Signs in', 'Disabled', 'No login', "Doesn't sign in"] },
  { key: 'details', label: 'Details', values: (employee) => [needsDetails(employee) ? 'Something missing' : 'Complete'], order: ['Something missing', 'Complete'] },
]

/** The role hint: what a login with this role opens, or that it is kept on record only. */
function roleHint(role: string, empId: string) {
  if (!role) return 'The role decides what their login opens.'
  if (role === 'director') return `Signs in as ${empId || 'their EMP Id'} and switches between every workspace.`
  if (signsIn(role)) return `Signs in as ${empId || 'their EMP Id'} and opens ${roleOpens(role)}.`
  return `Kept on record only: no login.${role === 'machinist' ? ' PPC sets their skills.' : ''}`
}

/** What a save did to the login, for the message after it. */
function loginNote(change: LoginChange | undefined, before?: Employee) {
  if (!change) return ''
  if (change.signedOut) return change.status === 'disabled' ? ' Their login is disabled and they were signed out.' : ' They were signed out and sign in again to open their new workspace.'
  if (change.status === 'active' && before?.login?.status === 'disabled') return ' Their login is enabled again.'
  return ''
}

function EffectList({ effects, label }: { effects: SaveEffect[]; label: string }) {
  return effects.length ? <Effects label={label}>{effects.map((effect) => <Effect key={effect.text} signal={effect.signal}>{effect.text}</Effect>)}</Effects> : null
}

/**
 * Add or edit one record, or add an older machinist from PPC's list. The EMP Id is typed once. Checks show beside
 * each field once someone tries to save, then follow their typing; the foot reviews the changes and the body says
 * what saving does to the person's login before it is saved.
 */
function EmployeeDialog({ employee, from, records, me, onClose, onSaved }: {
  employee?: Employee; from?: LegacyMachinist; records: readonly Employee[]; me?: string | null
  onClose: () => void; onSaved: (saved: Saved) => void
}) {
  const original = useMemo(() => employee ? employeeFieldsOf(employee) : from ? fieldsFromMachinist(from) : emptyEmployee(), [employee, from])
  const [fields, setFields] = useState<EmployeeFields>(original)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [tried, setTried] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFieldSetElement>(null)
  const editing = !!employee
  const issues = employeeFormIssues(fields, { others: records, employee, me })
  const shown: EmployeeIssues = tried ? issues : {}
  const count = Object.keys(shown).length
  const changes = editing ? employeeChanges(original, fields, employee.legacyRole) : []
  const clean = cleanEmployee(fields)
  const fullName = nameOf(fields)
  const effects = saveEffects(employee, { ...(employee ? nextOf(employee) : { status: 'Active' as const, removed: false }), role: clean.role, name: fullName, email: clean.email }, clean.empId || 'their EMP Id')
  const set = (key: keyof EmployeeFields) => (event: { target: { value: string } }) => setFields((current) => ({ ...current, [key]: event.target.value }))
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || (editing && !changes.length)) return
    setError(''); setTried(true)
    if (Object.keys(issues).length) { window.setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0); return }
    setBusy(true)
    try { onSaved(employee ? await updateEmployee(employee, fields) : from ? await addFromMachinist(from, fields) : await addEmployee(fields)) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save the employee.') }
    finally { setBusy(false) }
  }
  const title = editing ? `Edit ${employee.name}` : from ? `Add ${from.name} to the directory` : 'Add employee'
  const line = editing ? `${employee.empId}. Changes go to the record history with your name and the time.`
    : from ? `From PPC's machinist list (${from.code}). Their machines, skills and recorded work stay with them.` : 'The EMP Id is fixed once saved. It is also their login ID.'
  const missing = editing ? missingDetails(employee) : []
  return <Window title={title} line={line} size="l" closeLabel={`Close ${title.toLowerCase()}`} busy={busy} initialFocus={first} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={editing && (changes.length ? <Changes count items={changes.map((change) => ({ name: change.label, before: change.before, after: change.after }))} /> : 'No changes yet.')}
    actions={<>
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      {editing && <Button disabled={busy || !changes.length} onClick={() => { setFields(original); setTried(false); setError('') }}>Reset</Button>}
      <Button type="submit" kind="main" disabled={editing && !changes.length} busy={busy} busyLabel="Saving…">{editing ? 'Save changes' : from ? 'Add to directory' : 'Add employee'}</Button>
    </>}>
    {(missing.length > 0 || (editing && !employee.role)) && <Note signal="todo">{[
      missing.length ? `This record was saved before the directory asked for every detail. Add the ${missing.join(', ')}.` : '',
      !employee?.role && employee?.legacyRole ? `Pick a role from the list: it was written as “${employee.legacyRole}”.` : '',
    ].filter(Boolean).join(' ')}</Note>}
    <fieldset ref={form} disabled={busy} className="grid gap-6">
      <Group title="Identity" aside={<output aria-live="polite">{fullName ? <>Full name: <b className="font-semibold text-ink">{fullName}</b></> : 'First and last name are required'}</output>} columns={3}>
        {editing
          ? <Field className="ui-wide max-w-[15rem]" label="EMP Id" hint="Fixed once saved."><input value={employee.empId} readOnly aria-readonly="true" /></Field>
          : <Field className="ui-wide max-w-[15rem]" label="EMP Id" hint={from?.typedId ? 'The ID PPC once typed for them. Change it if it is not their EMP Id.' : 'Letters, digits, / _ -. Used once.'} error={shown.empId}>
            <input ref={first} aria-required autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={LIMITS.empId} placeholder="EMP-014" value={fields.empId} onChange={set('empId')} />
          </Field>}
        <Field label="First name" error={shown.firstName}><input ref={editing ? first : undefined} aria-required autoComplete="off" autoCapitalize="words" maxLength={60} value={fields.firstName} onChange={set('firstName')} /></Field>
        <Field label="Middle name" optional error={shown.middleName}><input autoComplete="off" autoCapitalize="words" maxLength={60} value={fields.middleName} onChange={set('middleName')} /></Field>
        <Field label="Last name" error={shown.lastName}><input aria-required autoComplete="off" autoCapitalize="words" maxLength={60} value={fields.lastName} onChange={set('lastName')} /></Field>
      </Group>
      <Group title="Contact" columns={2}>
        <Field label="Phone number" error={shown.phone}><input aria-required type="tel" inputMode="tel" autoComplete="off" placeholder="+91 98765 43210" maxLength={30} value={fields.phone} onChange={set('phone')} /></Field>
        <Field label="Email" error={shown.email} hint={employee?.login ? 'Their login and daily reminder use it.' : undefined}><input aria-required type="email" inputMode="email" autoComplete="off" spellCheck={false} placeholder="name@example.com" maxLength={LIMITS.email} value={fields.email} onChange={set('email')} /></Field>
        <Field className="ui-wide" label="Address" aside={<span aria-live="polite">Optional · {clean.address.length} / {LIMITS.address}</span>} error={shown.address}><textarea rows={3} maxLength={LIMITS.address + 40} placeholder="House, street, area, city, PIN" value={fields.address} onChange={set('address')} /></Field>
      </Group>
      <Group title="Role and login">
        {from
          ? <Field label="Role" hint="They join as a Machinist. Change the role later if needed."><input value="Machinist" readOnly aria-readonly="true" /></Field>
          : <Field label="Role" error={shown.role} hint={roleHint(clean.role, clean.empId)}>
            <Select aria-required value={fields.role} onChange={set('role')}>
              <option value="" disabled hidden>{employee?.legacyRole ? `Was “${employee.legacyRole}”: pick a role` : 'Choose a role'}</option>
              <optgroup label="Signs in">{EMPLOYEE_ROLES.filter((role) => role.signsIn).map((role) => <option key={role.key} value={role.key} data-note={role.key === 'director' ? 'Every workspace' : `Opens ${role.opens}`}>{role.label}</option>)}</optgroup>
              <optgroup label="Record only">{EMPLOYEE_ROLES.filter((role) => !role.signsIn).map((role) => <option key={role.key} value={role.key} data-note={role.key === 'machinist' ? 'No login; PPC sets skills' : 'No login'}>{role.label}</option>)}</optgroup>
            </Select>
          </Field>}
        {effects.length > 0 && <div className="grid gap-2"><p className="ui-field-hint !m-0">After saving</p><EffectList effects={effects} label="After saving" /></div>}
      </Group>
    </fieldset>
    {(count > 0 || error) && <Message>{error || (count === 1 ? Object.values(shown)[0] : 'Correct the highlighted fields.')}</Message>}
  </Window>
}

const ACTS: Record<Act, { title: (name: string) => string; text: string; button: string; busy: string; icon: IconType; question: Signal }> = {
  hold: { title: (name) => `Put ${name} on hold?`, text: 'The record moves to On hold with every detail kept. Make them active again at any time.', button: 'Put on hold', busy: 'Saving…', icon: I.pause, question: 'hold' },
  activate: { title: (name) => `Make ${name} active?`, text: 'The record returns to Active.', button: 'Make active', busy: 'Saving…', icon: I.play, question: 'todo' },
  delete: { title: (name) => `Delete ${name}?`, text: 'The record moves to Deleted with its history, and its EMP Id stays reserved. You can restore it later.', button: 'Delete employee', busy: 'Deleting…', icon: I.trash, question: 'problem' },
  restore: { title: (name) => `Restore ${name}?`, text: 'The record returns with the same EMP Id, details and status it had.', button: 'Restore employee', busy: 'Restoring…', icon: I.back, question: 'todo' },
}
const nextFor = (employee: Employee, act: Act) => nextOf(employee, act === 'hold' ? { status: 'On hold' } : act === 'activate' ? { status: 'Active' } : act === 'delete' ? { removed: true } : { removed: false })

/** Hold, make active, delete or restore, with what it does to the person's login and machines. */
function ConfirmDialog({ employee, act, onClose, onDone }: { employee: Employee; act: Act; onClose: () => void; onDone: (saved: Saved) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const confirm = useRef<HTMLButtonElement>(null)
  const spec = ACTS[act]
  const effects = saveEffects(employee, nextFor(employee, act))
  const run = async () => {
    setBusy(true); setError('')
    try { onDone(await (act === 'hold' ? setEmployeeStatus(employee, 'On hold') : act === 'activate' ? setEmployeeStatus(employee, 'Active') : act === 'delete' ? removeEmployee(employee) : restoreEmployee(employee))) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update the employee.') }
    finally { setBusy(false) }
  }
  return <Window question={spec.question} title={spec.title(employee.name)} line={[employee.empId, roleText(employee), employee.phone].filter(Boolean).join(' · ')} busy={busy} initialFocus={confirm} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button ref={confirm} kind={act === 'delete' ? 'delete' : 'main'} icon={spec.icon} busy={busy} busyLabel={spec.busy} onClick={() => void run()}>{spec.button}</Button></>}>
    <p>{spec.text}</p>
    <EffectList effects={effects} label="What happens" />
    {error && <Message>{error}</Message>}
  </Window>
}

/** An older machinist is the same person as a Machinist already in the directory: pick them, review, join. */
function JoinDialog({ machinist, records, onClose, onDone }: { machinist: LegacyMachinist; records: readonly Employee[]; onClose: () => void; onDone: (saved: Saved) => void }) {
  const choices = records.filter((person) => person.role === 'machinist' && !person.removedAt).sort((a, b) => a.name.localeCompare(b.name))
  const [picked, setPicked] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [tried, setTried] = useState(false)
  const target = choices.find((person) => person.id === picked)
  const skills = target ? [...new Set([...machinist.skills, ...target.machinist?.skills ?? []])] : machinist.skills
  const issue = tried && !target ? 'Choose who they are in the directory.' : undefined
  // Each machine has one machinist, so a record that already runs one can't take over another entry's machines.
  const blocked = !!target?.machinist?.machines.length
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true); setError('')
    if (!target || blocked || busy) return
    setBusy(true)
    try { onDone(await joinMachinist(machinist, target)) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not join the records.') }
    finally { setBusy(false) }
  }
  const title = `Who is ${machinist.name} in the directory?`
  return <Window title={title} line={`${machinist.code} from PPC's machinist list. Pick their record; the list keeps one entry for them.`} closeLabel="Close" busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={target && !blocked && <Changes items={[
      { name: 'Machinist', before: `${machinist.name} (${machinist.code})`, after: `${target.name} (${target.empId})` },
      { name: 'Skills', after: skills.join(', ') || 'None yet' },
      ...machinist.machines.length ? [{ name: 'Machines', after: machinist.machines.join(', ') }] : [],
    ]} label="What joining saves" />}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" disabled={blocked} busy={busy} busyLabel="Joining…">Join records</Button></>}>
    {choices.length
      ? <Field label="Same person as" error={issue} hint="Machinists in the directory, on hold included.">
        <Select aria-required value={picked} onChange={(event) => setPicked(event.target.value)}>
          <option value="" disabled hidden>Choose a Machinist</option>
          {choices.map((person) => <option key={person.id} value={person.id} data-note={[person.empId, person.status === 'On hold' ? 'On hold' : '', person.phone].filter(Boolean).join(' · ')}>{person.name}</option>)}
        </Select>
      </Field>
      : <Note signal="todo">No one in the directory has the role Machinist yet. Use Add to directory instead.</Note>}
    {target && blocked && <Note signal="problem">{`${target.name} already runs ${target.machinist!.machines.join(', ')}, so the two can't be joined. Ask PPC to give ${target.machinist!.machines.length === 1 ? 'it' : 'them'} to someone else in Machine settings first, or use Add to directory.`}</Note>}
    {target && !blocked && <Effects label="What happens">
      <Effect signal="done">{`${target.name} keeps ${machinist.name}'s machines and recorded work${machinist.machines.length ? ` (${machinist.machines.join(', ')})` : ''}.`}</Effect>
      {target.name !== machinist.name && <Effect>{`Parts PPC assigned to ${machinist.name} show ${target.name}.`}</Effect>}
    </Effects>}
    {error && <Message>{error}</Message>}
  </Window>
}

/** Every detail of one person: contact, role and login, devices (view only), their machinist side, and history. */
function EmployeeDrawer({ employee, history, deviceLock, blocked, onClose, onEdit, onAct }: {
  employee: Employee; history: EmployeeRecords['history']; deviceLock: DeviceLock
  /** Why their status can't change from here (their own record, or the only Director). */
  blocked?: string
  onClose: () => void; onEdit: () => void; onAct: (act: Act) => void
}) {
  const events = history.filter((event) => event.employeeId === employee.id)
  const view = viewOf(employee)
  const missing = missingDetails(employee)
  const when = (at: string, by?: string) => <>{shortDateTime(at)}{by && <small className="block text-muted">{by}</small>}</>
  const login = employee.login
  const devices = login?.devices ?? []
  const loginFact = login
    ? <>{employee.empId} · {login.status === 'active' ? 'Signs in' : 'Disabled'}</>
    : signsIn(employee.role) ? <>No login yet<small className="block text-muted">Ask the Developer to create one; its login ID will be {employee.empId}.</small></> : "Doesn't sign in"
  return <DetailsDrawer label={`${employee.name} details`} title={employee.name} closeLabel="Close details" className="!w-[min(480px,100vw)]" onClose={onClose}
    line={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">{employee.empId} · {roleText(employee) || 'No role'}<Status signal={STATUS_SIGNAL[view as Exclude<View, 'Not in directory'>]}>{view}</Status></span>}
    foot={employee.removedAt
      ? <Button kind="main" icon={I.back} onClick={() => onAct('restore')}>Restore</Button>
      : <><Button icon={employee.status === 'Active' ? I.pause : I.play} disabled={!!blocked} title={blocked} onClick={() => onAct(employee.status === 'Active' ? 'hold' : 'activate')}>{employee.status === 'Active' ? 'Put on hold' : 'Make active'}</Button>
        <Button kind="main" icon={I.edit} onClick={onEdit}>Edit</Button></>}>
    {(missing.length > 0 || !employee.role) && <Note signal="todo">{[!employee.role ? `Pick a role from the list${employee.legacyRole ? ` (written as “${employee.legacyRole}”)` : ''}.` : '', missing.length ? `Add the ${missing.join(', ')}.` : ''].filter(Boolean).join(' ')} Edit the record to fix it.</Note>}
    <Section title="Contact"><Facts items={[
      ['Phone number', employee.phone && <a className="ui-link" href={telOf(employee.phone)}>{employee.phone}</a>],
      ['Email', employee.email && <a className="ui-link" href={`mailto:${employee.email}`}>{employee.email}</a>],
      ['Address', employee.address && <span className="whitespace-pre-line">{employee.address}</span>],
    ]} /></Section>
    <Section title="Role and login"><Facts items={[
      ['Role', roleText(employee) && <>{roleText(employee)}<small className="block text-muted">{employee.role ? signsIn(employee.role) ? `Opens ${roleOpens(employee.role)}` : 'On record only' : 'Not from the list'}</small></>],
      ['Login', loginFact],
    ]} /></Section>
    {login && <Section title="Devices" aside={<small>View only</small>}>
      {devices.length
        ? <ul className="grid gap-2" aria-label="Devices">{devices.map((device, index) => { const [signal, text] = DEVICE_STATE[device.status] ?? ['idle', device.status]; return <li key={`${device.name}-${index}`} className="flex flex-wrap items-center justify-between gap-x-3"><span className="font-semibold text-ink">{device.name}</span><Status signal={signal}>{text}</Status></li> })}</ul>
        : <p className="text-body text-muted">None assigned.</p>}
      {!devices.some((device) => device.status === 'approved') && (deviceLock === 'enforce'
        ? <Note signal="todo">The device lock is on: they can't sign in until the Developer approves a device for their login.</Note>
        : <p className="mt-2 text-small text-muted">The Developer approves devices and assigns them to logins.</p>)}
    </Section>}
    {(employee.role === 'machinist' || employee.machinist) && <Section title="Machinist" aside={<small>Set by PPC</small>}><Facts items={[
      ['Skills', employee.machinist?.skills.join(', ') || 'None yet'],
      ['Machines', employee.machinist?.machines.join(', ')],
    ]} /></Section>}
    <Section title="Record"><Facts items={[
      ['Added', when(employee.addedAt, employee.addedBy)],
      !!employee.updatedAt && ['Last edited', when(employee.updatedAt, employee.updatedBy)],
      !!employee.heldAt && employee.status === 'On hold' && ['On hold since', when(employee.heldAt, employee.heldBy)],
      !!employee.removedAt && ['Deleted', when(employee.removedAt, employee.removedBy)],
    ]} /></Section>
    <Section title="History"><RecordHistory events={events} labels={{}} empty="Edits, holds, deletes and restores of this record will appear here." /></Section>
  </DetailsDrawer>
}

/**
 * The Director's employee directory, the one place a person is recorded: EMP Id, name, contact, role, status, and
 * the login and devices that follow from them. Machinists come from it, and PPC's older machinists move into it
 * from the Not in directory tab. Deleting keeps the record and its history, and it can be restored.
 */
export function EmployeesPage() {
  const me = useOptionalAuth()?.profile?.user.employeeId ?? null
  const workspace = useOptionalDemo()
  const [data, setData] = useState<EmployeeRecords>({ employees: [], legacyMachinists: [], deviceLock: 'off', history: [] })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<Employee | 'new' | null>(null)
  const [adding, setAdding] = useState<LegacyMachinist | null>(null)
  const [joining, setJoining] = useState<LegacyMachinist | null>(null)
  const [acting, setActing] = useState<{ employee: Employee; act: Act } | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const [view, setView] = useState<View>('Active')
  const [search, setSearch] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [loadedAt] = useState(createLoadedAt)
  const load = async () => { const records = await listEmployees(); loadedAt.touch(); return records }
  useEffect(() => { let live = true; load().then((value) => { if (live) setData(value) }).catch((failure) => { if (live) setLoadError(failure.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [])
  const retry = () => { setLoadError(''); setLoading(true); load().then(setData).catch((failure) => setLoadError(failure.message)).finally(() => setLoading(false)) }
  // Machine settings and the Job floor read machinists from the workspace, so it is read again too.
  const done = (message: string, next?: View) => {
    setEditing(null); setAdding(null); setJoining(null); setActing(null); setNotice(message)
    if (next) setView(next)
    void Promise.all([load().then(setData), workspace?.refresh()]).catch((failure) => setError(failure.message))
  }
  const counts: Record<View, number> = { Active: 0, 'On hold': 0, Deleted: 0, 'Not in directory': data.legacyMachinists.length }
  for (const employee of data.employees) counts[viewOf(employee)] += 1
  const query = search.trim().toLowerCase()
  const matches = (values: (string | undefined)[]) => !query || values.join(' ').toLowerCase().includes(query)
  const inView = view === 'Not in directory' ? [] : data.employees.filter((employee) => viewOf(employee) === view && matches([employee.empId, employee.name, roleText(employee), employee.email, employee.phone]))
  const filters = useListFilters(filterFields, inView)
  const visible = filters.apply(inView).sort((a, b) => a.empId.localeCompare(b.empId, undefined, { numeric: true }))
  const legacy = data.legacyMachinists.filter((machinist) => matches([machinist.code, machinist.name, machinist.phone, machinist.email, machinist.typedId])).sort((a, b) => a.name.localeCompare(b.name))
  const nameOfId = (id: string) => { const person = data.employees.find((item) => item.id === id); return person ? `${person.name} (${person.empId})` : 'Employee' }
  const history = data.history.map((event) => ({ ...event, reason: `${event.reason} · ${nameOfId(event.employeeId)}` }))
  const viewed = viewing ? data.employees.find((employee) => employee.id === viewing) : undefined
  /** Why this person's status can't be changed here; the server says the same. */
  const blockedFor = (employee: Employee) => employee.id === me ? "You can't change your own status. Ask another Director."
    : onlyDirector(employee, data.employees) ? `${employee.name} is the only active Director. Add another Director first.` : undefined
  const act = (employee: Employee, kind: Act) => { setNotice(''); setActing({ employee, act: kind }) }
  const open = (employee: Employee) => { setNotice(''); setViewing(employee.id) }
  const actionsFor = (employee: Employee): ActionItem[] => {
    if (employee.removedAt) return [{ label: 'View details', icon: I.eye, onSelect: () => open(employee) }, { label: 'Restore', icon: I.back, onSelect: () => act(employee, 'restore') }]
    const blocked = blockedFor(employee)
    return [
      { label: 'View details', icon: I.eye, onSelect: () => open(employee) },
      { label: 'Edit', icon: I.edit, onSelect: () => { setNotice(''); setEditing(employee) } },
      employee.status === 'Active' ? { label: 'Put on hold', icon: I.pause, disabled: !!blocked, reason: blocked, onSelect: () => act(employee, 'hold') } : { label: 'Make active', icon: I.play, disabled: !!blocked, reason: blocked, onSelect: () => act(employee, 'activate') },
      { label: 'Delete', icon: I.trash, danger: true, disabled: !!blocked, reason: blocked, onSelect: () => act(employee, 'delete') },
    ]
  }
  const contact = (value: string | undefined, href: string) => value ? <a className="ui-link" href={href} onClick={(event) => event.stopPropagation()}>{value}</a> : <Nil />
  const legacyView = view === 'Not in directory'
  const tabs: View[] = ['Active', 'On hold', 'Deleted', ...counts['Not in directory'] || legacyView ? ['Not in directory' as const] : []]
  const empty = legacyView ? { title: 'Every machinist is in the directory' }
    : view === 'Deleted' ? { title: 'No deleted employees' } : view === 'On hold' ? { title: 'Nobody is on hold' } : { title: 'No employees yet', text: 'Add the first one with Add employee.' }
  const shownCount = legacyView ? legacy.length : visible.length
  const people = data.employees.filter((employee) => !employee.removedAt)
  const noLogin = people.filter((employee) => loginState(employee) === 'No login').length
  const incomplete = people.filter(needsDetails).length
  const saved = (saved: Saved, before?: Employee) => done(`${saved.name} (${saved.empId}) saved.${loginNote(saved.loginChange, before)}`, viewOf(saved))
  return <>
    <SheetPage
      title="Employees"
      line={legacyView ? "PPC's machinists from before the directory. Add each one, or join them to their record." : 'One record per person: role, login and devices follow from it'}
      notices={<>
        <PersistentMessage scope="employees-error" text={error} onDismiss={() => setError('')} />
        <PersistentMessage scope="employees-notice" text={notice} kind="success" onDismiss={() => setNotice('')} />
      </>}
      tabs={<CountTabs label="Employee status" value={view} onChange={(tab) => { setView(tab); setViewing(null) }} tabs={tabs.map((key) => ({ key, label: key === 'Not in directory' ? 'Not in directory yet' : key, count: counts[key] }))} />}
      search={{ value: search, onChange: setSearch, placeholder: legacyView ? 'Search name, ID, phone or email' : 'Search EMP Id, name, role, email or phone' }}
      filters={legacyView ? undefined : filters}
      download={{ name: legacyView ? 'Machinists not in the directory' : view === 'Active' ? 'Employees' : view === 'On hold' ? 'Employees on hold' : 'Deleted employees' }}
      more={[{ label: 'Records history', icon: I.history, onSelect: () => setShowHistory(true) }]}
      actions={<Button kind="main" icon={I.plus} onClick={() => { setNotice(''); setEditing('new') }}>Add employee</Button>}
      loadedAt={loadedAt}
    >
      {legacyView
        ? <SheetTable list width={960} state={!legacy.length && <SheetState noun="machinists" loading={loading} error={loading ? null : loadError} onRetry={retry} filtered={!!query} onShowAll={() => setSearch('')} title={empty.title} />}>
          <thead><tr>
            <th className="ui-name-col" data-export-columns="Machinist ID|Name">Machinist</th>
            <th>Skills</th><th>Machines</th><th>Phone</th><th>Email</th>
            <th className="ui-go" data-export="skip"><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody>{legacy.map((machinist) => <tr key={machinist.id} data-machinist={machinist.code}>
            <td className="ui-name-col"><strong data-export-part="Name">{machinist.name}</strong><small className="tabular-nums" data-export-part="Machinist ID">{machinist.code}{machinist.typedId ? ` · typed ID ${machinist.typedId}` : ''}</small></td>
            <td><span data-export-value={machinist.skills.join(' · ')}>{machinist.skills.join(', ') || <Nil />}</span></td>
            <td><span data-export-value={machinist.machines.join(' · ')}>{machinist.machines.join(', ') || <Nil />}</span></td>
            <td className="whitespace-nowrap">{contact(machinist.phone, telOf(machinist.phone ?? ''))}</td>
            <td>{contact(machinist.email, `mailto:${machinist.email ?? ''}`)}</td>
            <td className="ui-go" data-export="skip"><ActionMenu label={`Actions for ${machinist.name}`} items={[
              { label: 'Add to directory', icon: I.plus, onSelect: () => { setNotice(''); setAdding(machinist) } },
              { label: 'Same person as…', icon: I.users, onSelect: () => { setNotice(''); setJoining(machinist) } },
            ]} /></td>
          </tr>)}</tbody>
        </SheetTable>
        : <SheetTable list width={1180} state={!visible.length && <SheetState noun="employees" loading={loading} error={loading ? null : loadError} onRetry={retry}
          filtered={!!query || !!filters.active} onShowAll={() => { setSearch(''); filters.clear() }} title={empty.title}>{empty.text}</SheetState>}>
          <thead><tr>
            <th className="ui-name-col" data-export-columns="EMP Id|Name">Employee</th>
            <th>Role</th><th>Phone</th><th>Email</th><th>Login</th><th>Devices</th><th>Status</th>
            <th className="ui-go" data-export="skip"><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody>{visible.map((employee) => {
            const state = loginState(employee)
            const devices = employee.login?.devices ?? []
            const noDevice = !!employee.login && employee.login.status === 'active' && !devices.some((device) => device.status === 'approved')
            const missing = missingDetails(employee)
            const status = viewOf(employee)
            return <tr key={employee.id} data-employee={employee.empId} data-open="" data-selected={viewing === employee.id || undefined} onClick={() => open(employee)}>
              <td className="ui-name-col">
                <strong><button type="button" className="ui-link" data-quiet="" data-export-part="Name" aria-label={`View details of ${employee.name}`} onClick={(event) => { event.stopPropagation(); open(employee) }}>{employee.name}</button></strong>
                <small className="tabular-nums" data-export-part="EMP Id">{employee.empId}</small>
                {missing.length > 0 && <small className="ui-flags" data-export="skip"><span data-s="todo" title={`Missing: ${missing.join(', ')}`}>Details missing</span></small>}
              </td>
              <td data-export-value={roleText(employee)}>{employee.role ? roleLabel(employee.role) : <span className="ui-flags"><span data-s="todo" title={employee.legacyRole ? `Written as “${employee.legacyRole}”` : undefined}>Pick a role</span></span>}</td>
              <td className="whitespace-nowrap">{contact(employee.phone, telOf(employee.phone ?? ''))}</td>
              <td>{contact(employee.email, `mailto:${employee.email ?? ''}`)}</td>
              <td data-export-value={state}>{state === 'No login' ? <span className="ui-flags"><span data-s="todo">No login</span></span> : state === "Doesn't sign in" ? <span className="text-muted">Doesn't sign in</span> : state}</td>
              <td data-export-value={devices.map((device) => device.name).join(' · ')}>{devices.length
                ? <span title={devices.map((device) => `${device.name}: ${DEVICE_STATE[device.status]?.[1] ?? device.status}`).join('\n')}>{devices.map((device) => device.name).join(', ')}</span>
                : noDevice && data.deviceLock === 'enforce' ? <span className="ui-flags"><span data-s="todo" title="The device lock is on: they can't sign in until the Developer approves a device.">None</span></span> : <Nil />}</td>
              <td data-export-value={status}><Status signal={STATUS_SIGNAL[status as Exclude<View, 'Not in directory'>]} note={employee.removedAt ? shortDate(employee.removedAt) : employee.status === 'On hold' && employee.heldAt ? `Since ${shortDate(employee.heldAt)}` : undefined}>{status}</Status></td>
              <td className="ui-go" data-export="skip" onClick={(event) => event.stopPropagation()}><ActionMenu label={`Actions for ${employee.name}`} items={actionsFor(employee)} /></td>
            </tr>
          })}</tbody>
        </SheetTable>}
    </SheetPage>
    {!loading && <StatusLine><p className="ui-foot" role="status">{legacyView
      ? `${shownCount === counts[view] ? '' : `${shownCount} of `}${plural(counts[view], 'machinist')} not in the directory yet`
      : [`${shownCount === counts[view] ? '' : `${shownCount} of `}${plural(counts[view], 'employee')}`, noLogin ? `${noLogin} without a login` : '', incomplete ? `${incomplete} with details missing` : ''].filter(Boolean).join(' · ')}</p></StatusLine>}
    {showHistory && <DetailsDrawer label="Records history" title="Records history" line="Who added, edited, held, deleted or restored whom" closeLabel="Close records history" onClose={() => setShowHistory(false)}>
      <RecordHistory events={history} labels={{}} empty="Added, edited, held, deleted and restored employees will appear here." />
    </DetailsDrawer>}
    {viewed && <EmployeeDrawer employee={viewed} history={data.history} deviceLock={data.deviceLock} blocked={blockedFor(viewed)} onClose={() => setViewing(null)}
      onEdit={() => { setViewing(null); setNotice(''); setEditing(viewed) }} onAct={(kind) => { setViewing(null); act(viewed, kind) }} />}
    {editing && <EmployeeDialog employee={editing === 'new' ? undefined : editing} records={data.employees} me={me} onClose={() => setEditing(null)}
      onSaved={(result) => editing === 'new'
        ? done(`${result.name} added as ${result.empId}.${signsIn(result.role) ? ' Ask the Developer to create their login.' : ''}`, 'Active')
        : saved(result, editing)} />}
    {adding && <EmployeeDialog from={adding} records={data.employees} onClose={() => setAdding(null)}
      onSaved={(result) => done(`${result.name} added to the directory as ${result.empId}, with ${adding.code}'s machines and skills.`, data.legacyMachinists.length > 1 ? 'Not in directory' : 'Active')} />}
    {joining && <JoinDialog machinist={joining} records={data.employees} onClose={() => setJoining(null)}
      onDone={(result) => done(`${joining.name} (${joining.code}) joined to ${result.name} (${result.empId}).`, data.legacyMachinists.length > 1 ? 'Not in directory' : 'Active')} />}
    {acting && <ConfirmDialog employee={acting.employee} act={acting.act} onClose={() => setActing(null)} onDone={(result) => {
      const note = loginNote(result.loginChange, acting.employee)
      done(acting.act === 'hold' ? `${result.name} is on hold.${note}` : acting.act === 'activate' ? `${result.name} is active again.${note}`
        : acting.act === 'delete' ? `${result.name} deleted. Restore them from the Deleted tab if needed.${note}` : `${result.name} restored.${note}`, viewOf(result))
    }} />}
  </>
}
