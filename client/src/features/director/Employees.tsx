import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, Check, Eye, IdCard, Mail, MapPin, Pause, Pencil, Phone, Play, Plus, RotateCcw, Trash2, UserCheck, UserMinus, Users, X } from 'lucide-react'
import { cleanEmployee, emptyEmployee, EMPLOYEE_LABELS, employeeChanges, employeeFieldsOf, employeeIssues, ROLE_SUGGESTIONS, type Employee, type EmployeeFields, type EmployeeIssues } from '../../domain/employee-fields'
import { LIMITS } from '../../domain/input-rules'
import { ActionMenu, type ActionItem } from '../../shared/components/ActionMenu'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { Drawer } from '../../shared/components/Drawer'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { RecordHistory } from '../../shared/components/HistoryChange'
import { ListHeader } from '../../shared/components/ListHeader'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { BusyIcon, Field, PageHeading, SearchBox, shortDate, shortDateTime, StatCard, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { addEmployee, listEmployees, removeEmployee, restoreEmployee, setEmployeeStatus, updateEmployee, type EmployeeRecords } from './employees-api'

type View = 'Active' | 'On hold' | 'Deleted'
type Act = 'hold' | 'activate' | 'delete' | 'restore'
const viewOf = (employee: Employee): View => employee.removedAt ? 'Deleted' : employee.status
const labels: Record<string, string> = { ...EMPLOYEE_LABELS, Status: 'Status' }
const filterFields: FilterField<Employee>[] = [{ key: 'role', label: 'Role', values: (employee) => [employee.role] }]
const invalidField = 'aria-[invalid=true]:!outline-danger-ink aria-[invalid=true]:shadow-[0_0_0_2px_var(--danger-soft)]'
const errorText = 'mt-1.5 block text-[11px] font-semibold leading-snug text-danger-ink'
const kicker = `${tw('section-kicker')} mb-3`
const link = 'font-semibold text-accent underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]'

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
  const form = useRef<HTMLFormElement>(null)
  const modal = useModal(onClose, busy, first)
  const id = useId()
  const editing = !!employee
  const issues = employeeIssues(fields, records, employee?.id)
  const shown: EmployeeIssues = tried ? issues : {}
  const count = Object.keys(shown).length
  const changes = editing ? employeeChanges(original, fields) : []
  const set = (key: keyof EmployeeFields) => (event: { target: { value: string } }) => setFields((current) => ({ ...current, [key]: event.target.value }))
  const invalid = (key: keyof EmployeeFields) => shown[key] ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-${key}` } : {}
  const message = (key: keyof EmployeeFields) => shown[key] && <span id={`${id}-${key}`} className={errorText}>{shown[key]}</span>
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
  return <dialog {...modal} aria-labelledby={`${id}-title`} className={`${dialogClass} max-w-[640px] !overflow-hidden`}>
    <div className="flex max-h-[calc(90dvh-2.5rem)] min-h-0 flex-col md:max-h-[calc(90dvh-3rem)]">
      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line pb-4">
        <div className="min-w-0">
          <span className="text-xs font-bold uppercase tracking-widest text-accent">Employee records</span>
          <h2 id={`${id}-title`} className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xl font-bold"><span className="min-w-0 break-words">{title}</span>{editing && <span className="rounded-md bg-surface-soft px-2 py-1 text-xs font-extrabold tracking-wide text-accent ring-1 ring-line">{employee.empId}</span>}</h2>
          <p className="mt-1.5 text-sm text-muted">{editing ? 'Changes are saved to the record history with your name and the time.' : 'Fields marked * are required. The EMP Id cannot be changed after it is saved.'}</p>
        </div>
        <button type="button" className={tw('icon-button')} aria-label={`Close ${title.toLowerCase()}`} disabled={busy} onClick={onClose}><X size={18} /></button>
      </header>
      <form ref={form} noValidate onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-5 pr-1">
          <fieldset disabled={busy} className="grid min-w-0 gap-6">
            <section aria-labelledby={`${id}-identity`}>
              <h3 id={`${id}-identity`} className={kicker}>IDENTITY</h3>
              <div className="grid gap-4 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)]">
                <div className="min-w-0">
                  {editing
                    ? <Field label="EMP Id"><input className={`${fieldClass} font-bold tracking-wide`} value={employee.empId} readOnly aria-readonly="true" aria-describedby={`${id}-empId-hint`} /></Field>
                    : <Field label="EMP Id *"><input ref={first} className={`${fieldClass} ${invalidField} font-bold tracking-wide`} aria-required autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={LIMITS.empId} placeholder="EMP-014" {...invalid('empId')} {...(!shown.empId ? { 'aria-describedby': `${id}-empId-hint` } : {})} value={fields.empId} onChange={set('empId')} /></Field>}
                  {message('empId') || <span id={`${id}-empId-hint`} className={`${tw('field-hint')} mt-1.5 block`}>{editing ? 'Fixed once saved.' : 'Letters, digits, / _ -. Used once.'}</span>}
                </div>
                <div className="min-w-0">
                  <Field label="Full name *"><input ref={editing ? first : undefined} className={`${fieldClass} ${invalidField}`} aria-required autoComplete="off" maxLength={LIMITS.name} placeholder="As on ID proof" {...invalid('name')} value={fields.name} onChange={set('name')} /></Field>
                  {message('name')}
                </div>
              </div>
              <div className="mt-4 min-w-0">
                <Field label="Role *"><input className={`${fieldClass} ${invalidField}`} aria-required autoComplete="off" list={`${id}-roles`} maxLength={LIMITS.role} placeholder="Choose or type a role" {...invalid('role')} {...(!shown.role ? { 'aria-describedby': `${id}-role-hint` } : {})} value={fields.role} onChange={set('role')} /></Field>
                <datalist id={`${id}-roles`}>{ROLE_SUGGESTIONS.map((role) => <option key={role} value={role} />)}</datalist>
                {message('role') || <span id={`${id}-role-hint`} className={`${tw('field-hint')} mt-1.5 block`}>Pick a suggestion or write the role in your own words.</span>}
                <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Common roles">{ROLE_SUGGESTIONS.slice(0, 8).map((role) => <button key={role} type="button" aria-pressed={clean.role.toLowerCase() === role.toLowerCase()} onClick={() => setFields((current) => ({ ...current, role }))}
                  className="rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] font-semibold text-ink-soft transition-colors hover:bg-surface-hover aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)]">{role}</button>)}</div>
              </div>
            </section>
            <section aria-labelledby={`${id}-contact`}>
              <h3 id={`${id}-contact`} className={kicker}>CONTACT · OPTIONAL</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0"><Field label="Email"><input className={`${fieldClass} ${invalidField}`} type="email" inputMode="email" autoComplete="off" placeholder="name@example.com" maxLength={LIMITS.email} {...invalid('email')} value={fields.email} onChange={set('email')} /></Field>{message('email')}</div>
                <div className="min-w-0"><Field label="Phone no."><input className={`${fieldClass} ${invalidField}`} type="tel" inputMode="tel" autoComplete="off" placeholder="+91 98765 43210" maxLength={30} {...invalid('phone')} value={fields.phone} onChange={set('phone')} /></Field>{message('phone')}</div>
              </div>
            </section>
            <section aria-labelledby={`${id}-address`}>
              <div className="mb-3 flex items-baseline justify-between gap-3"><h3 id={`${id}-address`} className={tw('section-kicker')}>ADDRESS · OPTIONAL</h3><span className="text-[11px] font-semibold tabular-nums text-muted" aria-live="polite">{clean.address.length} / {LIMITS.address}</span></div>
              <textarea aria-labelledby={`${id}-address`} className={`${fieldClass} ${invalidField} min-h-[92px] resize-y`} rows={3} maxLength={LIMITS.address + 40} placeholder="House, street, area, city, PIN" {...invalid('address')} value={fields.address} onChange={set('address')} />
              {message('address')}
            </section>
          </fieldset>
        </div>
        <footer className="shrink-0 border-t border-line pt-4">
          {editing && <div className="mb-3 rounded-xl bg-surface-soft p-3 text-sm" aria-live="polite">
            {changes.length ? <><p className="mb-1.5 text-xs font-bold text-ink-soft">{changes.length} {changes.length === 1 ? 'change' : 'changes'} to save</p>
              <ul className="grid gap-1">{changes.map((change) => <li key={change.field} className="flex min-w-0 flex-wrap items-center gap-x-2 text-[13px]"><b className="text-ink">{change.label}</b><span className="min-w-0 break-words text-muted line-through decoration-muted/60">{change.before || '—'}</span><ArrowRight size={13} className="shrink-0 text-muted" aria-label="to" /><span className="min-w-0 break-words font-semibold text-ink">{change.after || '—'}</span></li>)}</ul></>
              : <p className="text-muted">No changes yet.</p>}
          </div>}
          {(count > 0 || error) && <p role="alert" className="mb-3 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error || (count === 1 ? Object.values(shown)[0] : 'Correct the highlighted fields.')}</p>}
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button>
            {editing && <button type="button" className={tw('button button-secondary')} disabled={busy || !changes.length} onClick={() => { setFields(original); setTried(false); setError('') }}>Reset</button>}
            <button type="submit" className={tw('button button-primary')} disabled={busy || (editing && !changes.length)}><BusyIcon busy={busy} icon={editing ? Check : Plus} />{busy ? 'Saving…' : editing ? 'Save changes' : 'Add employee'}</button>
          </div>
        </footer>
      </form>
    </div>
  </dialog>
}

/** The person an action works on, so the choice can be checked before confirming. */
function PersonCard({ employee }: { employee: Employee }) {
  return <div className="mt-4 grid gap-1.5 rounded-xl bg-surface-soft p-3 text-sm">
    <div className="flex flex-wrap items-center gap-2"><span className={tw('part-code')}>{employee.empId}</span><b className="text-ink">{employee.name}</b><StatusChip employee={employee} /></div>
    <span className="text-ink-soft">{employee.role}</span>
    {(employee.phone || employee.email) && <span className="break-words text-muted">{[employee.phone, employee.email].filter(Boolean).join(' · ')}</span>}
  </div>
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
  const modal = useModal(onClose, busy, confirm)
  const id = useId()
  const spec = ACTS[act]
  const run = async () => {
    setBusy(true); setError('')
    try { onDone(await (act === 'hold' ? setEmployeeStatus(employee, 'On hold') : act === 'activate' ? setEmployeeStatus(employee, 'Active') : act === 'delete' ? removeEmployee(employee) : restoreEmployee(employee))) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update the employee.') }
    finally { setBusy(false) }
  }
  return <dialog {...modal} aria-labelledby={`${id}-title`} className={`${dialogClass} max-w-[480px]`}>
    <header className="flex items-start justify-between gap-3"><div><span className="text-xs font-bold uppercase tracking-widest text-accent">Employee records</span><h2 id={`${id}-title`} className="mt-1 text-xl font-bold">{spec.title(employee.name)}</h2></div><button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <PersonCard employee={employee} />
    <p className="mt-4 text-sm leading-relaxed text-muted">{spec.text}</p>
    {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <footer className="mt-6 flex flex-wrap justify-end gap-3 border-t border-line pt-4"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button>
      <button ref={confirm} type="button" className={spec.tone === 'danger' ? `${tw('button status-red')} border-transparent` : tw('button button-primary')} disabled={busy} onClick={() => void run()}><BusyIcon busy={busy} icon={spec.icon} />{busy ? spec.busy : spec.button}</button></footer>
  </dialog>
}

/** Every detail of one employee and their record's history. */
function DetailsDrawer({ employee, history, onClose, onEdit, onAct }: { employee: Employee; history: EmployeeRecords['history']; onClose: () => void; onEdit: () => void; onAct: (act: Act) => void }) {
  const events = history.filter((event) => event.employeeId === employee.id)
  const row = (icon: ReactNode, label: string, value: ReactNode) => <div className="grid grid-cols-[20px_92px_minmax(0,1fr)] items-start gap-2 py-2 text-sm"><span className="mt-0.5 text-muted" aria-hidden="true">{icon}</span><dt className="text-muted">{label}</dt><dd className="min-w-0 break-words text-ink">{value}</dd></div>
  return <Drawer label={`${employee.name} details`} onClose={onClose} className="!w-[min(460px,100vw)]">
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line p-5">
        <div className="min-w-0"><span className={tw('part-code')}>{employee.empId}</span><h2 className="mt-1 break-words text-xl font-bold text-ink">{employee.name}</h2><p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-soft">{employee.role}<StatusChip employee={employee} /></p></div>
        <button type="button" className={tw('icon-button')} aria-label="Close details" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <h3 className={kicker}>CONTACT</h3>
        <dl className="divide-y divide-line rounded-xl bg-surface-soft px-3">
          {row(<Mail size={15} />, 'Email', employee.email ? <a className={link} href={`mailto:${employee.email}`}>{employee.email}</a> : <span className="text-muted">—</span>)}
          {row(<Phone size={15} />, 'Phone no.', employee.phone ? <a className={link} href={telOf(employee.phone)}>{employee.phone}</a> : <span className="text-muted">—</span>)}
          {row(<MapPin size={15} />, 'Address', employee.address ? <span className="whitespace-pre-line">{employee.address}</span> : <span className="text-muted">—</span>)}
        </dl>
        <h3 className={`${kicker} mt-6`}>RECORD</h3>
        <dl className="divide-y divide-line rounded-xl bg-surface-soft px-3">
          {row(<IdCard size={15} />, 'Added', `${shortDateTime(employee.addedAt)} · ${employee.addedBy}`)}
          {employee.updatedAt && row(<Pencil size={15} />, 'Last edited', `${shortDateTime(employee.updatedAt)} · ${employee.updatedBy ?? ''}`)}
          {employee.heldAt && row(<Pause size={15} />, 'On hold since', `${shortDateTime(employee.heldAt)} · ${employee.heldBy ?? ''}`)}
          {employee.removedAt && row(<Trash2 size={15} />, 'Deleted', `${shortDateTime(employee.removedAt)} · ${employee.removedBy ?? ''}`)}
        </dl>
        <h3 className={`${kicker} mt-6`}>HISTORY</h3>
        <RecordHistory events={events} labels={labels} empty="Edits, holds, deletes and restores of this record will appear here." />
      </div>
      <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line p-4">
        {employee.removedAt
          ? <button type="button" className={tw('button button-primary')} onClick={() => onAct('restore')}><RotateCcw size={15} />Restore</button>
          : <><button type="button" className={tw('button button-secondary')} onClick={() => onAct(employee.status === 'Active' ? 'hold' : 'activate')}>{employee.status === 'Active' ? <><Pause size={15} />Put on hold</> : <><Play size={15} />Make active</>}</button>
            <button type="button" className={tw('button button-primary')} onClick={onEdit}><Pencil size={15} />Edit</button></>}
      </footer>
    </div>
  </Drawer>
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
    <PersistentMessage scope="employees-error" text={error} onDismiss={() => setError('')} className="mb-4 rounded-xl bg-danger-soft p-4 text-sm text-danger-ink" />
    <PersistentMessage scope="employees-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-sm text-positive-ink" />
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
          <td><span className="rounded-md bg-surface-soft px-2 py-0.5 text-[12px] font-semibold text-ink-soft ring-1 ring-line">{employee.role}</span></td>
          <td>{contact(employee.email, `mailto:${employee.email ?? ''}`)}</td>
          <td className="whitespace-nowrap">{contact(employee.phone, telOf(employee.phone ?? ''))}</td>
          <td className="min-w-[180px] max-w-[260px] whitespace-normal py-2" data-export-value={employee.address ?? ''}>{employee.address ? <span className="line-clamp-2 break-words text-[13px] text-ink-soft" title={employee.address}>{employee.address}</span> : <span className={tw('muted-cell')}>—</span>}</td>
          <td data-export-value={viewOf(employee)}><StatusChip employee={employee} />{employee.removedAt && <span className="mt-0.5 block text-[11px] text-muted">{shortDate(employee.removedAt)}</span>}</td>
          <td className={tw('action-col')} data-export="skip"><ActionMenu label={`Actions for ${employee.name}`} items={actionsFor(employee)} /></td>
        </tr>)}</tbody></table></ScrollableTable>
        {!visible.length && <p className="p-8 text-center text-sm text-muted">{query || filters.active ? 'No matching employees.' : view === 'Deleted' ? 'No deleted employees.' : view === 'On hold' ? 'Nobody is on hold.' : 'No employees yet. Add the first one.'}</p>}
      </section>
      <section className={`${tw('surface')} mt-5 p-5 md:p-6`}><h2 className="mb-4 font-bold">Records history</h2><RecordHistory events={history} labels={labels} empty="Added, edited, held, deleted and restored employees will appear here." /></section>
    </>}
    {viewed && <DetailsDrawer employee={viewed} history={data.history} onClose={() => setViewing(null)} onEdit={() => { setViewing(null); setNotice(''); setEditing(viewed) }} onAct={(kind) => { setViewing(null); act(viewed, kind) }} />}
    {editing && <EmployeeDialog employee={editing === 'new' ? undefined : editing} records={data.employees} onClose={() => setEditing(null)} onSaved={(employee) => done(editing === 'new' ? `${employee.name} added as ${employee.empId}.` : `${employee.name} (${employee.empId}) saved.`, employee)} />}
    {acting && <ConfirmDialog employee={acting.employee} act={acting.act} onClose={() => setActing(null)} onDone={(employee) => done(
      acting.act === 'hold' ? `${employee.name} is on hold.` : acting.act === 'activate' ? `${employee.name} is active again.` : acting.act === 'delete' ? `${employee.name} deleted. Restore them from the Deleted tab if needed.` : `${employee.name} restored.`, employee)} />}
  </>
}
