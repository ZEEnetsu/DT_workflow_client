import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { Eye, IdCard, Pause, Pencil, Play, Plus, RotateCcw, Trash2, UserCheck, UserMinus, Users } from 'lucide-react'
import { cleanEmployee, emptyEmployee, EMPLOYEE_LABELS, employeeChanges, employeeFieldsOf, employeeIssues, ROLE_SUGGESTIONS, type Employee, type EmployeeFields, type EmployeeIssues } from '../../domain/employee-fields'
import { LIMITS } from '../../domain/input-rules'
import { ActionMenu, type ActionItem } from '../../shared/components/ActionMenu'
import { DetailsDrawer } from '../../shared/ui/SidePanel'
import { Facts, Section } from '../../shared/ui/Details'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { RecordHistory } from '../../shared/components/HistoryChange'
import { ListHeader } from '../../shared/components/ListHeader'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { PageHeading, SearchBox, shortDate, shortDateTime, StatCard, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { addEmployee, listEmployees, removeEmployee, restoreEmployee, setEmployeeStatus, updateEmployee, type EmployeeRecords } from './employees-api'
import { Window, Group, Changes } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'

type View = 'Active' | 'On hold' | 'Deleted'
type Act = 'hold' | 'activate' | 'delete' | 'restore'
const viewOf = (employee: Employee): View => employee.removedAt ? 'Deleted' : employee.status
const labels: Record<string, string> = { ...EMPLOYEE_LABELS, Status: 'Status' }
const filterFields: FilterField<Employee>[] = [{ key: 'role', label: 'Role', values: (employee) => [employee.role] }]
const link = 'font-semibold text-accent-ink underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]'

function StatusChip({ employee }: { employee: Employee }) {
  if (employee.removedAt) return <StatusBadge tone="red">Deleted</StatusBadge>
  return <StatusBadge tone={employee.status === 'Active' ? 'green' : 'amber'}>{employee.status}</StatusBadge>
}
const telOf = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`

/**
 * Add or edit one employee. The EMP Id is typed when adding and read-only afterwards. Checks show beside each field
 * once someone tries to save, then follow their typing; an edit lists what will change before it is saved.
 */
function EmployeeDialog({ employee, records, onClose, onSaved }: { employee?: Employee; records: readonly Employee[]; onClose: () => void; onSaved: (employee: Employee) => void }) {
  const original = useMemo(() => employee ? employeeFieldsOf(employee) : emptyEmployee(), [employee])
  const [fields, setFields] = useState<EmployeeFields>(original)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [tried, setTried] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFieldSetElement>(null)
  const id = useId()
  const editing = !!employee
  const issues = employeeIssues(fields, records, employee?.id)
  const shown: EmployeeIssues = tried ? issues : {}
  const count = Object.keys(shown).length
  const changes = editing ? employeeChanges(original, fields) : []
  const set = (key: keyof EmployeeFields) => (event: { target: { value: string } }) => setFields((current) => ({ ...current, [key]: event.target.value }))
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || (editing && !changes.length)) return
    setError(''); setTried(true)
    if (Object.keys(issues).length) { window.setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0); return }
    setBusy(true)
    try { onSaved(employee ? await updateEmployee(employee, fields) : await addEmployee(fields)) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save the employee.') }
    finally { setBusy(false) }
  }
  const title = editing ? `Edit ${employee.name}` : 'Add employee'
  const clean = cleanEmployee(fields)
  return <Window title={title} line={editing ? `${employee.empId}. Changes go to the record history with your name and the time.` : 'The EMP Id cannot be changed after it is saved.'} closeLabel={`Close ${title.toLowerCase()}`} busy={busy} initialFocus={first} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={editing && (changes.length ? <Changes count items={changes.map((change) => ({ name: change.label, before: change.before, after: change.after }))} /> : 'No changes yet.')}
    actions={<>
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      {editing && <Button disabled={busy || !changes.length} onClick={() => { setFields(original); setTried(false); setError('') }}>Reset</Button>}
      <Button type="submit" kind="main" disabled={editing && !changes.length} busy={busy} busyLabel="Saving…">{editing ? 'Save changes' : 'Add employee'}</Button>
    </>}>
    <fieldset ref={form} disabled={busy}>
      <Group columns={2}>
        {editing
          ? <Field label="EMP Id" hint="Fixed once saved."><input value={employee.empId} readOnly aria-readonly="true" /></Field>
          : <Field label="EMP Id" hint="Letters, digits, / _ -. Used once." error={shown.empId}><input ref={first} aria-required autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={LIMITS.empId} placeholder="EMP-014" value={fields.empId} onChange={set('empId')} /></Field>}
        <Field label="Full name" error={shown.name}><input ref={editing ? first : undefined} aria-required autoComplete="off" maxLength={LIMITS.name} placeholder="As on ID proof" value={fields.name} onChange={set('name')} /></Field>
        <div className="ui-wide grid gap-2.5">
          <Field label="Role" error={shown.role} hint="Pick a suggestion or write the role in your own words."><input aria-required autoComplete="off" list={`${id}-roles`} maxLength={LIMITS.role} placeholder="Choose or type a role" value={fields.role} onChange={set('role')} /></Field>
          <datalist id={`${id}-roles`}>{ROLE_SUGGESTIONS.map((role) => <option key={role} value={role} />)}</datalist>
          <div className="ui-days" aria-label="Common roles">{ROLE_SUGGESTIONS.slice(0, 8).map((role) => <button key={role} type="button" aria-pressed={clean.role.toLowerCase() === role.toLowerCase()} onClick={() => setFields((current) => ({ ...current, role }))}>{role}</button>)}</div>
        </div>
      </Group>
      <Group title="Contact" columns={2}>
        <Field label="Email" optional error={shown.email}><input type="email" inputMode="email" autoComplete="off" placeholder="name@example.com" maxLength={LIMITS.email} value={fields.email} onChange={set('email')} /></Field>
        <Field label="Phone no." optional error={shown.phone}><input type="tel" inputMode="tel" autoComplete="off" placeholder="+91 98765 43210" maxLength={30} value={fields.phone} onChange={set('phone')} /></Field>
        <Field className="ui-wide" label="Address" aside={<span aria-live="polite">Optional · {clean.address.length} / {LIMITS.address}</span>} error={shown.address}><textarea rows={3} maxLength={LIMITS.address + 40} placeholder="House, street, area, city, PIN" value={fields.address} onChange={set('address')} /></Field>
      </Group>
    </fieldset>
    {(count > 0 || error) && <Message>{error || (count === 1 ? Object.values(shown)[0] : 'Correct the highlighted fields.')}</Message>}
  </Window>
}

const ACTS: Record<Act, { title: (name: string) => string; text: string; button: string; busy: string; icon: typeof Pause; tone: 'primary' | 'danger' }> = {
  hold: { title: (name) => `Put ${name} on hold?`, text: 'The record moves to On hold with every detail kept. Make them active again at any time.', button: 'Put on hold', busy: 'Saving…', icon: Pause, tone: 'primary' },
  activate: { title: (name) => `Make ${name} active?`, text: 'The record returns to Active.', button: 'Make active', busy: 'Saving…', icon: Play, tone: 'primary' },
  delete: { title: (name) => `Delete ${name}?`, text: 'The record moves to Deleted with its history, and its EMP Id stays reserved. You can restore it later.', button: 'Delete employee', busy: 'Deleting…', icon: Trash2, tone: 'danger' },
  restore: { title: (name) => `Restore ${name}?`, text: 'The record returns with the same EMP Id, details and status it had.', button: 'Restore employee', busy: 'Restoring…', icon: RotateCcw, tone: 'primary' },
}
function ConfirmDialog({ employee, act, onClose, onDone }: { employee: Employee; act: Act; onClose: () => void; onDone: (employee: Employee) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const confirm = useRef<HTMLButtonElement>(null)
  const spec = ACTS[act]
  const run = async () => {
    setBusy(true); setError('')
    try { onDone(await (act === 'hold' ? setEmployeeStatus(employee, 'On hold') : act === 'activate' ? setEmployeeStatus(employee, 'Active') : act === 'delete' ? removeEmployee(employee) : restoreEmployee(employee))) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update the employee.') }
    finally { setBusy(false) }
  }
  return <Window question={act === 'delete' ? 'problem' : act === 'hold' ? 'hold' : 'todo'} title={spec.title(employee.name)} line={[employee.empId, employee.role, employee.phone].filter(Boolean).join(' · ')} busy={busy} initialFocus={confirm} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button ref={confirm} kind={spec.tone === 'danger' ? 'delete' : 'main'} icon={spec.icon} busy={busy} busyLabel={spec.busy} onClick={() => void run()}>{spec.button}</Button></>}>
    <p>{spec.text}</p>
    {error && <Message>{error}</Message>}
  </Window>
}

/** Every detail of one employee and their record's history. */
function EmployeeDrawer({ employee, history, onClose, onEdit, onAct }: { employee: Employee; history: EmployeeRecords['history']; onClose: () => void; onEdit: () => void; onAct: (act: Act) => void }) {
  const events = history.filter((event) => event.employeeId === employee.id)
  const reach = (href: string | undefined, value?: string) => value && <a className={link} href={href}>{value}</a>
  const when = (at: string, by?: string) => <>{shortDateTime(at)}{by && <small className="block">{by}</small>}</>
  return <DetailsDrawer label={`${employee.name} details`} title={employee.name} closeLabel="Close details" className="!w-[min(460px,100vw)]" onClose={onClose}
    line={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">{employee.empId} · {employee.role}<StatusChip employee={employee} /></span>}
    foot={employee.removedAt
      ? <Button kind="main" icon={RotateCcw} onClick={() => onAct('restore')}>Restore</Button>
      : <><Button icon={employee.status === 'Active' ? Pause : Play} onClick={() => onAct(employee.status === 'Active' ? 'hold' : 'activate')}>{employee.status === 'Active' ? 'Put on hold' : 'Make active'}</Button>
        <Button kind="main" icon={Pencil} onClick={onEdit}>Edit</Button></>}>
    <Section title="Contact"><Facts items={[
      ['Email', reach(`mailto:${employee.email}`, employee.email)],
      ['Phone no.', reach(employee.phone && telOf(employee.phone), employee.phone)],
      ['Address', employee.address && <span className="whitespace-pre-line">{employee.address}</span>],
    ]} /></Section>
    <Section title="Record"><Facts items={[
      ['Added', when(employee.addedAt, employee.addedBy)],
      !!employee.updatedAt && ['Last edited', when(employee.updatedAt, employee.updatedBy)],
      !!employee.heldAt && ['On hold since', when(employee.heldAt, employee.heldBy)],
      !!employee.removedAt && ['Deleted', when(employee.removedAt, employee.removedBy)],
    ]} /></Section>
    <Section title="History"><RecordHistory events={events} labels={labels} empty="Edits, holds, deletes and restores of this record will appear here." /></Section>
  </DetailsDrawer>
}

/**
 * The Director's employee records: EMP Id, name, role and contact details, kept Active, On hold or Deleted. Each
 * row's actions sit behind one ⋮ button; deleting keeps the record and its history, and it can be restored.
 */
export function EmployeesPage() {
  const [data, setData] = useState<EmployeeRecords>({ employees: [], history: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<Employee | 'new' | null>(null)
  const [acting, setActing] = useState<{ employee: Employee; act: Act } | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const [view, setView] = useState<View>('Active')
  const [search, setSearch] = useState('')
  const reload = async () => setData(await listEmployees())
  useEffect(() => { let live = true; listEmployees().then((value) => { if (live) setData(value) }).catch((failure) => { if (live) setError(failure.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [])
  const done = (message: string, employee?: Employee) => {
    setEditing(null); setActing(null); setNotice(message)
    if (employee) setView(viewOf(employee))
    void reload().catch((failure) => setError(failure.message))
  }
  const counts: Record<View, number> = { Active: 0, 'On hold': 0, Deleted: 0 }
  for (const employee of data.employees) counts[viewOf(employee)] += 1
  const query = search.trim().toLowerCase()
  const inView = data.employees.filter((employee) => viewOf(employee) === view && (!query || [employee.empId, employee.name, employee.role, employee.email, employee.phone].join(' ').toLowerCase().includes(query)))
  const filters = useListFilters(filterFields, inView)
  const visible = filters.apply(inView).sort((a, b) => a.empId.localeCompare(b.empId, undefined, { numeric: true }))
  const roles = new Set(data.employees.filter((employee) => !employee.removedAt).map((employee) => employee.role.toLowerCase())).size
  const nameOf = (id: string) => { const person = data.employees.find((item) => item.id === id); return person ? `${person.name} (${person.empId})` : 'Employee' }
  const history = data.history.map((event) => ({ ...event, reason: `${event.reason} · ${nameOf(event.employeeId)}` }))
  const viewed = viewing ? data.employees.find((employee) => employee.id === viewing) : undefined
  const act = (employee: Employee, kind: Act) => { setNotice(''); setActing({ employee, act: kind }) }
  const actionsFor = (employee: Employee): ActionItem[] => employee.removedAt
    ? [{ label: 'View details', icon: Eye, onSelect: () => setViewing(employee.id) }, { label: 'Restore', icon: RotateCcw, onSelect: () => act(employee, 'restore') }]
    : [
      { label: 'View details', icon: Eye, onSelect: () => setViewing(employee.id) },
      { label: 'Edit', icon: Pencil, onSelect: () => { setNotice(''); setEditing(employee) } },
      employee.status === 'Active' ? { label: 'Put on hold', icon: Pause, onSelect: () => act(employee, 'hold') } : { label: 'Make active', icon: Play, onSelect: () => act(employee, 'activate') },
      { label: 'Delete', icon: Trash2, danger: true, onSelect: () => act(employee, 'delete') },
    ]
  const contact = (value: string | undefined, href: string) => value ? <a className={link} href={href}>{value}</a> : <span className={tw('muted-cell')}>—</span>
  return <>
    <PageHeading eyebrow="DIRECTOR / PEOPLE" title="Employee records" aside={<button type="button" className={tw('button button-primary')} onClick={() => { setNotice(''); setEditing('new') }}><Plus size={16} />Add employee</button>} />
    <PersistentMessage scope="employees-error" text={error} onDismiss={() => setError('')} className="mb-4 rounded-xl bg-danger-soft p-4 text-body text-danger-ink" />
    <PersistentMessage scope="employees-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-body text-positive-ink" />
    {loading ? <p role="status" className="p-6 text-muted">Loading employee records…</p> : <>
      <div className={tw('stat-grid')}>
        <StatCard icon={<Users size={18} />} label="Employees" value={counts.Active + counts['On hold']} detail={counts.Deleted ? `${counts.Deleted} deleted, kept on record` : 'On the records now'} />
        <StatCard icon={<UserCheck size={18} />} label="Active" value={counts.Active} detail="Working now" tone="green" />
        <StatCard icon={<UserMinus size={18} />} label="On hold" value={counts['On hold']} detail={counts['On hold'] ? 'Details kept, not working' : 'Nobody on hold'} tone="amber" />
        <StatCard icon={<IdCard size={18} />} label="Roles" value={roles} detail="Different roles on the records" tone="purple" />
      </div>
      <section className={tw('surface table-surface')}>
        <ListHeader
          title="Employees"
          count={counts[view]}
          download={{ name: view === 'Active' ? 'Employees' : view === 'On hold' ? 'Employees on hold' : 'Deleted employees' }}
          tabs={<div className={tw('segmented')} role="tablist" aria-label="Employee status">{(['Active', 'On hold', 'Deleted'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={view === item} onClick={() => setView(item)}>{item} <span>{counts[item]}</span></button>)}</div>}
          search={<SearchBox value={search} onChange={setSearch} placeholder="Search EMP Id, name, role, email or phone" />}
          filters={filters}
        />
        <ScrollableTable><table className={tw('data-table vendor-table')}><thead><tr>
          <th className={tw('sticky-col sticky-head')}>EMP Id</th><th>Name</th><th>Role</th><th>Email</th><th>Phone no.</th><th>Address</th><th>Status</th><th className={tw('action-col')} data-export="skip"><span className="sr-only">Actions</span><span aria-hidden="true">Actions</span></th>
        </tr></thead><tbody>{visible.map((employee) => <tr key={employee.id} data-employee={employee.empId}>
          <td className={tw('sticky-col sticky-body')}><button type="button" className={`${tw('part-code')} cursor-pointer border-0 bg-transparent p-0 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]`} title={`View ${employee.name}`} onClick={() => setViewing(employee.id)}>{employee.empId}</button></td>
          <td><strong className="text-ink">{employee.name}</strong></td>
          <td><span className="rounded-md bg-surface-soft px-2 py-0.5 text-small font-semibold text-ink-soft ring-1 ring-line">{employee.role}</span></td>
          <td>{contact(employee.email, `mailto:${employee.email ?? ''}`)}</td>
          <td className="whitespace-nowrap">{contact(employee.phone, telOf(employee.phone ?? ''))}</td>
          <td className="min-w-[180px] max-w-[260px] whitespace-normal py-2" data-export-value={employee.address ?? ''}>{employee.address ? <span className="line-clamp-2 break-words text-body text-ink-soft" title={employee.address}>{employee.address}</span> : <span className={tw('muted-cell')}>—</span>}</td>
          <td data-export-value={viewOf(employee)}><StatusChip employee={employee} />{employee.removedAt && <span className="mt-0.5 block text-small text-muted">{shortDate(employee.removedAt)}</span>}</td>
          <td className={tw('action-col')} data-export="skip"><ActionMenu label={`Actions for ${employee.name}`} items={actionsFor(employee)} /></td>
        </tr>)}</tbody></table></ScrollableTable>
        {!visible.length && <p className="p-8 text-center text-body text-muted">{query || filters.active ? 'No matching employees.' : view === 'Deleted' ? 'No deleted employees.' : view === 'On hold' ? 'Nobody is on hold.' : 'No employees yet. Add the first one.'}</p>}
      </section>
      <section className={`${tw('surface')} mt-5 p-5 md:p-6`}><h2 className="mb-4 font-bold">Records history</h2><RecordHistory events={history} labels={labels} empty="Added, edited, held, deleted and restored employees will appear here." /></section>
    </>}
    {viewed && <EmployeeDrawer employee={viewed} history={data.history} onClose={() => setViewing(null)} onEdit={() => { setViewing(null); setNotice(''); setEditing(viewed) }} onAct={(kind) => { setViewing(null); act(viewed, kind) }} />}
    {editing && <EmployeeDialog employee={editing === 'new' ? undefined : editing} records={data.employees} onClose={() => setEditing(null)} onSaved={(employee) => done(editing === 'new' ? `${employee.name} added as ${employee.empId}.` : `${employee.name} (${employee.empId}) saved.`, employee)} />}
    {acting && <ConfirmDialog employee={acting.employee} act={acting.act} onClose={() => setActing(null)} onDone={(employee) => done(
      acting.act === 'hold' ? `${employee.name} is on hold.` : acting.act === 'activate' ? `${employee.name} is active again.` : acting.act === 'delete' ? `${employee.name} deleted. Restore them from the Deleted tab if needed.` : `${employee.name} restored.`, employee)} />}
  </>
}
