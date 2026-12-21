import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useMemo, useState } from 'react'
import { I } from '../../shared/ui/icons'
import { fieldClass } from '../../shared/components/Dialog'
import { ListHeader } from '../../shared/components/ListHeader'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { BusyIcon, PageHeading, SearchBox, StatusBadge } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { useAuth } from '../../state/auth'
import { roleLabel, roleOpens } from '../../domain/employee-rules'
import {
  createEmployeeLogin, createScreenLogin, DAY_NAMES, deleteAccount, deviceName, istDateTime, linkEmployee, loadAccounts, loadEmployees, loadLog, loadOverview, resetPassword, setEmail, setProfile, setRules, setStatus,
  setUserDevices, signOutAccount, type Account, type AllowedHours, type EmployeeChoice, type LogRow, type Overview,
} from './developer-api'
import { DeviceStatusBadge, EVENT_LABEL, eventSummary, ModeBadge, ModeNotice, roleList, SaveButton } from './parts'
import { TimeInput } from '../../shared/ui/DateInput'
import { Window, Group, Changes } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field } from '../../shared/ui/Field'
import { Check, ChoiceCard } from '../../shared/ui/Choice'
import { Effect, Effects, Facts, Section } from '../../shared/ui/Details'
import { Select } from '../../shared/ui/Select'
import { Note } from '../../shared/ui/Status'
import { DetailsDrawer } from '../../shared/ui/SidePanel'
import { CountTabs } from '../../shared/ui/CountTabs'

// The directory may be unavailable (no workflow database); the accounts still load without it.
const loadAll = () => Promise.all([loadAccounts(), loadOverview(), loadEmployees().catch(() => [] as EmployeeChoice[])]).then(([accounts, overview, employees]) => ({ accounts, overview, employees }))

const SCREEN = 'shopfloor'
/** A business login that should belong to an employee record but doesn't yet. */
const unlinked = (account: Account) => !account.employeeId && !account.roles.includes('developer') && !account.roles.includes(SCREEN)
/** What the employee picker says of a record: its EMP Id, role and email. */
const employeeNote = (employee: EmployeeChoice) => [employee.empId, roleLabel(employee.role ?? undefined) || 'No role from the list', employee.email].filter(Boolean).join(' · ')
/** Why a record can't get a login now, or ''. */
const notPickable = (employee: EmployeeChoice) => employee.hasLogin ? 'Already has a login.' : employee.problem ?? ''
const byName = (a: EmployeeChoice, b: EmployeeChoice) => a.name.localeCompare(b.name)

function describeHours(hours: AllowedHours) {
  return `${hours.days.map((day) => DAY_NAMES[day - 1]).join(' ')} · ${hours.from}–${hours.to}`
}

/** Every account: its roles, devices, sign-in rules and password. Developer accounts are read-only here. */
export function AccountsPage() {
  const [busy, setBusy] = useState(false)
  const query = useLiveQuery(loadAll, { busy })
  const [view, setView] = useState<'active' | 'disabled' | 'unlinked'>('active')
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [linking, setLinking] = useState<Account | null>(null)
  const [notice, setNotice] = useState('')
  const accounts = query.data?.accounts ?? []
  const devices = useMemo(() => new Map(query.data?.overview.devices.map((device) => [device.id, device]) ?? []), [query.data])
  const employees = useMemo(() => query.data?.employees ?? [], [query.data])
  const employeeOf = (account: Account) => employees.find((employee) => employee.id === account.employeeId)
  const counts = { active: accounts.filter((account) => account.status === 'active').length, disabled: accounts.filter((account) => account.status === 'disabled').length, unlinked: accounts.filter(unlinked).length }
  const inView = (account: Account) => view === 'unlinked' ? unlinked(account) : account.status === view
  const rows = accounts.filter((account) => inView(account) && `${account.loginId} ${account.displayName} ${roleList(account.roles)} ${employeeOf(account)?.empId ?? ''}`.toLowerCase().includes(search.toLowerCase()))
  const open = accounts.find((account) => account.id === openId)
  const approvedDevices = (account: Account) => account.deviceIds.map((id) => devices.get(id)).filter((device) => device?.status === 'approved')

  return <>
    <PageHeading eyebrow="DEVELOPER / ACCESS" title="Accounts" aside={<>{query.data && <ModeBadge mode={query.data.overview.mode} />}<button type="button" className={tw('button button-primary')} onClick={() => { setNotice(''); setCreating(true) }}><I.plus size={16} />New account</button></>} />
    {query.data && <ModeNotice mode={query.data.overview.mode} />}
    <PersistentMessage scope="developer-accounts-query" text={query.error} className="mb-4 rounded-xl bg-danger-soft p-4 text-body text-danger-ink" />
    <PersistentMessage scope="developer-accounts-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-body text-positive-ink" />
    <section className={tw('surface table-surface')}>
      <ListHeader
        title="Accounts"
        count={counts.active}
        download={{ name: view === 'disabled' ? 'Disabled accounts' : 'Accounts' }}
        tabs={<CountTabs label="Account status" value={view} onChange={setView} tabs={[{ key: 'active', label: 'Active', count: counts.active }, { key: 'disabled', label: 'Disabled', count: counts.disabled }, ...counts.unlinked || view === 'unlinked' ? [{ key: 'unlinked' as const, label: 'Not linked', count: counts.unlinked }] : []]} />}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search login ID, EMP Id, name or role" />}
      />
      {query.loading && !query.data ? <p role="status" className="p-8 text-center text-body text-muted">Loading accounts…</p> : <ScrollableTable><table className={tw('data-table')}>
        <thead><tr><th className={tw('sticky-col sticky-head')}>Account</th><th>Employee</th><th>Roles</th><th>Approved devices</th><th>Sign-in rules</th><th>State</th><th className={tw('action-col')} data-export="skip">Open</th></tr></thead>
        <tbody>{rows.map((account) => {
          const ready = approvedDevices(account)
          return <tr key={account.id} className="cursor-pointer" onClick={() => setOpenId(account.id)}>
            <td className={tw('sticky-col sticky-body')}><strong className="block">{account.displayName}</strong><span className="text-small text-muted">{account.loginId}</span></td>
            <td data-export-value={employeeOf(account)?.empId ?? (unlinked(account) ? 'Not linked' : '')}>{account.employeeId
              ? <span className="font-semibold text-ink">{employeeOf(account)?.empId ?? account.loginId.toUpperCase()}</span>
              : unlinked(account)
                ? <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><StatusBadge tone="amber">Not linked</StatusBadge><button type="button" className={tw('text-link')} aria-label={`Link ${account.loginId} to an employee`} onClick={(event) => { event.stopPropagation(); setNotice(''); setLinking(account) }}>Link…</button></span>
                : <span className="text-small text-muted">{account.roles.includes('developer') ? 'Developer, outside the directory' : 'Job floor screen, outside the directory'}</span>}</td>
            <td>{roleList(account.roles)}</td>
            <td>{ready.length ? ready.map((device) => deviceName(device!)).join(', ') : <span className="font-bold text-danger-ink">None: can't sign in under Enforce</span>}</td>
            <td className="text-small">{[account.allowedIps.length ? `${account.allowedIps.length} network${account.allowedIps.length === 1 ? '' : 's'}` : '', account.allowedHours ? describeHours(account.allowedHours) : ''].filter(Boolean).join(' · ') || <span className="text-muted">Any network, any time</span>}</td>
            <td><div className="flex flex-wrap gap-1">
              {account.lockedUntil && <StatusBadge tone="red">Locked</StatusBadge>}
              {account.mustChangePassword && <StatusBadge tone="amber">New password due</StatusBadge>}
              {!account.lockedUntil && !account.mustChangePassword && <StatusBadge tone={account.status === 'active' ? 'green' : 'neutral'}>{account.status === 'active' ? 'Active' : 'Disabled'}</StatusBadge>}
            </div></td>
            <td className={tw('action-col')}><button type="button" className={tw('table-action')} aria-label={`Open ${account.loginId}`} onClick={(event) => { event.stopPropagation(); setOpenId(account.id) }}><I.user size={15} /></button></td>
          </tr>
        })}</tbody>
      </table></ScrollableTable>}
      {query.data && !rows.length && <p className="p-8 text-center text-body text-muted">{search ? 'No matching accounts.' : view === 'unlinked' ? 'Every staff login belongs to an employee.' : view === 'disabled' ? 'No disabled accounts.' : 'No accounts yet.'}</p>}
    </section>
    {open && query.data && <AccountDrawer key={open.id} account={open} employee={employeeOf(open)} overview={query.data.overview} onBusy={setBusy} onClose={() => setOpenId(null)} onSaved={() => void query.refresh()} onLink={() => { setNotice(''); setLinking(open) }} onDeleted={() => { setOpenId(null); setNotice(`${open.loginId} deleted.`); void query.refresh() }} />}
    {creating && <NewAccountDialog employees={employees} onClose={() => setCreating(false)} onCreated={(account, who) => { setCreating(false); setNotice(`${who} created. ${account.mustChangePassword ? 'They choose their own password at first sign-in.' : 'They can keep the password provided.'} Assign a device so they can sign in under Enforce.`); void query.refresh(); setOpenId(account.id) }} />}
    {linking && <LinkDialog account={linking} employees={employees} onClose={() => setLinking(null)} onLinked={(account, employee) => { setLinking(null); setNotice(`${linking.loginId} now belongs to ${employee.name} and signs in as ${employee.empId}. It was signed out everywhere: tell them the new login ID; the password stays.`); void query.refresh(); setOpenId(account.id) }} />}
  </>
}

const sameList = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join()

function AccountDrawer({ account, employee, overview, onBusy, onClose, onSaved, onLink, onDeleted }: { account: Account; employee?: EmployeeChoice; overview: Overview; onBusy: (busy: boolean) => void; onClose: () => void; onSaved: () => void; onLink: () => void; onDeleted: () => void }) {
  const { profile } = useAuth()
  const self = account.id === profile?.user.id
  const developer = account.roles.includes('developer')
  // A linked login's name, email and role come from its employee record; the Director changes them there.
  const linked = !!account.employeeId
  const screen = account.roles.includes(SCREEN)
  // Another Developer's account is changed on the server; your own takes devices, rules and email here.
  const locked = developer && !self
  const [loginId, setLoginId] = useState(account.loginId)
  const [displayName, setDisplayName] = useState(account.displayName)
  const [deviceIds, setDeviceIds] = useState(account.deviceIds)
  const [ips, setIps] = useState(account.allowedIps.join('\n'))
  const [hoursOn, setHoursOn] = useState(!!account.allowedHours)
  const [hours, setHours] = useState<AllowedHours>(account.allowedHours ?? { days: [1, 2, 3, 4, 5, 6], from: '08:00', to: '20:00' })
  const [email, setEmailDraft] = useState(account.email ?? '')
  const [password, setPassword] = useState('')
  const [mustChangePassword, setMustChangePassword] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState('')
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [activity, setActivity] = useState<LogRow[] | null>(null)
  const ipList = ips.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean)
  const rulesDirty = !sameList(ipList, account.allowedIps) || JSON.stringify(hoursOn ? hours : null) !== JSON.stringify(account.allowedHours)
  const profileDirty = loginId !== account.loginId || displayName !== account.displayName
  const dirty = profileDirty || !!password || deleting || !sameList(deviceIds, account.deviceIds) || rulesDirty || email !== (account.email ?? '')
  useEffect(() => { onBusy(!!busy || dirty) }, [busy, dirty, onBusy])
  useEffect(() => () => onBusy(false), [onBusy])
  useEffect(() => { let live = true; loadLog({ userId: account.id, limit: 8 }).then((page) => { if (live) setActivity(page.rows) }).catch(() => { if (live) setActivity([]) }); return () => { live = false } }, [account.id])

  const run = async (kind: string, action: () => Promise<unknown>, done?: string) => {
    setBusy(kind); setError(''); setSaved(''); setMessage('')
    try {
      await action()
      setSaved(kind)
      if (done) setMessage(done)
      onSaved()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save.')
    } finally { setBusy('') }
  }
  const devices = overview.devices.filter((device) => device.status !== 'revoked' || deviceIds.includes(device.id))

  return <><DetailsDrawer label={`Account ${account.loginId}`} title={account.displayName} closeLabel="Close account" className="!w-[min(480px,100vw)]" onClose={onClose}
    line={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">{account.loginId} · {roleList(account.roles)} · created {istDateTime(account.createdAt)}<StatusBadge tone={account.status === 'active' ? 'green' : 'neutral'}>{account.status === 'active' ? 'Active' : 'Disabled'}</StatusBadge></span>}>
        <PersistentMessage scope={`developer-account-${account.id}-error`} text={error} onDismiss={() => setError('')} className="rounded-xl bg-danger-soft p-3 text-body text-danger-ink" />
        <PersistentMessage scope={`developer-account-${account.id}-notice`} text={message} kind="success" onDismiss={() => setMessage('')} className="rounded-xl bg-positive-soft p-3 text-body text-positive-ink" />
        {developer && <p role="note" className="m-0 flex items-start gap-2 rounded-xl bg-surface-soft p-3 text-small text-muted"><I.lock size={14} className="mt-0.5 shrink-0" />{self ? 'Your profile, roles, password reset, status and deletion are managed on the server (SSH). Your devices, rules and email can be set here.' : 'Another Developer\'s account is managed on the server (SSH).'}</p>}

        {linked && <Section title="Employee record">
          <Facts items={[
            ['Employee', employee ? `${employee.name} (${employee.empId})` : 'Not in the directory list (deleted?)'],
            ['Role', employee?.role ? `${roleLabel(employee.role)}${roleOpens(employee.role) ? ` · opens ${roleOpens(employee.role)}` : ''}` : roleList(account.roles)],
            ['Login ID', account.loginId],
            ['Email', account.email ?? 'None'],
          ]} />
          <p className="m-0 text-small text-muted">The name, email and role come from this record: the Director changes them in Employees. Holding or deleting the record disables this login.</p>
        </Section>}

        {!developer && !linked && <Section title="Profile">
          {unlinked(account) && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-soft p-3 text-small text-muted"><span>Not linked to an employee yet. Link it so the record decides its name, email and role.</span><button type="button" className={tw('button button-secondary')} onClick={onLink}><I.users size={15} />Link to employee</button></div>}
          <Field label="Name"><input className={fieldClass} maxLength={80} value={displayName} disabled={!!busy} onChange={(event) => setDisplayName(event.target.value)} /></Field>
          <Field label="Login ID" hint="Changing it signs them out; tell them the new ID."><input className={fieldClass} maxLength={32} autoComplete="off" spellCheck={false} value={loginId} disabled={!!busy} onChange={(event) => setLoginId(event.target.value)} /></Field>
          <div className="flex justify-end"><SaveButton busy={busy === 'profile'} saved={saved === 'profile'} disabled={!!busy || !profileDirty || !loginId.trim() || !displayName.trim()} onClick={() => void run('profile', async () => {
            const updated = await setProfile(account.id, { loginId, displayName })
            setLoginId(updated.loginId); setDisplayName(updated.displayName)
          }, loginId.trim().toLowerCase() !== account.loginId ? 'Profile saved. The account is signed out everywhere; tell them the new login ID.' : 'Profile saved.')} /></div>
        </Section>}

        {!developer && !linked && <Section title="Roles">
          <p className="m-0 font-semibold text-ink">{roleList(account.roles) || 'None'}</p>
          <p className="m-0 text-small text-muted">{screen ? 'The Job floor screen login keeps the Job floor role.' : 'Roles come from the employee record. Link this login to its employee to change them.'}</p>
        </Section>}

        <Section title="Devices" aside={<span className={tw('count-chip')}>{deviceIds.length}</span>}>
          {devices.length ? <ul className="pn-rows max-h-72 overflow-y-auto">{devices.map((device) => {
            const on = deviceIds.includes(device.id)
            return <li key={device.id}>
              <Check className="flex-1" checked={on} disabled={locked} onChange={() => setDeviceIds((list) => on ? list.filter((id) => id !== device.id) : [...list, device.id])} line={`${device.summary} · ${device.lastIp ?? 'no IP'}`}><b>{deviceName(device)}</b></Check>
              <DeviceStatusBadge status={device.status} />
            </li>
          })}</ul> : <p className="m-0 text-small text-muted">No devices yet. They appear when a browser asks for approval or signs in during Watch mode.</p>}
          {!locked && <div className="flex justify-end"><SaveButton busy={busy === 'devices'} saved={saved === 'devices'} disabled={sameList(deviceIds, account.deviceIds)} onClick={() => void run('devices', () => setUserDevices(account.id, deviceIds))} /></div>}
          <p className="m-0 text-small text-muted">Only approved devices let the account sign in. Taking a device away signs the account out there.</p>
        </Section>

        <Section title="Sign-in rules">
          <Field label="Allowed networks" hint="One IP or range per line, e.g. 203.0.113.7 or 203.0.113.0/24. Empty: any network.">
            <textarea className={`${fieldClass} min-h-24 font-mono`} disabled={locked} value={ips} onChange={(event) => setIps(event.target.value)} spellCheck={false} />
          </Field>
          <Check disabled={locked} checked={hoursOn} onChange={(event) => setHoursOn(event.target.checked)}>Limit sign-in hours (IST)</Check>
          {hoursOn && <div className="grid gap-3 pl-7">
            <div className="ui-days" role="group" aria-label="Days">{DAY_NAMES.map((day, index) => {
              const on = hours.days.includes(index + 1)
              return <button key={day} type="button" aria-pressed={on} disabled={locked} onClick={() => setHours((value) => ({ ...value, days: on ? value.days.filter((item) => item !== index + 1) : [...value.days, index + 1].sort() }))}>{day}</button>
            })}</div>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="From"><TimeInput disabled={locked} value={hours.from} onChange={(event) => setHours((value) => ({ ...value, from: event.target.value }))} /></Field>
              <Field label="To"><TimeInput disabled={locked} value={hours.to} onChange={(event) => setHours((value) => ({ ...value, to: event.target.value }))} /></Field>
              {hours.to < hours.from && <span className="pb-2.5 text-small text-muted">Runs past midnight into the next day.</span>}
            </div>
            <p className="m-0 text-small text-muted">When the window closes, the account is signed out.</p>
          </div>}
          {!locked && <div className="flex justify-end"><SaveButton busy={busy === 'rules'} saved={saved === 'rules'} disabled={!rulesDirty || (hoursOn && !hours.days.length)} onClick={() => void run('rules', () => setRules(account.id, { allowedIps: ipList, allowedHours: hoursOn ? hours : null }))} /></div>}
        </Section>

        {!locked && !linked && <Section title="Email">
          <input className={fieldClass} type="email" aria-label="Email address" maxLength={254} placeholder={developer ? 'Where security alerts go' : 'Daily reminder digest'} value={email} onChange={(event) => setEmailDraft(event.target.value)} />
          <div className="flex justify-end"><SaveButton busy={busy === 'email'} saved={saved === 'email'} disabled={email === (account.email ?? '')} onClick={() => void run('email', () => setEmail(account.id, email))} /></div>
        </Section>}

        {!developer && <Section title="Password and access">
          {account.lockedUntil && <p className="m-0 rounded-xl bg-danger-soft p-3 text-small text-danger-ink">Locked after wrong passwords until {istDateTime(account.lockedUntil)}. A reset unlocks it.</p>}
          <Field label="Password" hint="Leave empty to use the shared development password (not available in production).">
            <input className={fieldClass} type="text" autoComplete="off" spellCheck={false} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          <PasswordChangeChoice checked={mustChangePassword} onChange={setMustChangePassword} disabled={!!busy} />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={tw('button button-secondary')} disabled={!!busy} onClick={() => void run('signout', async () => { const { sessionsEnded } = await signOutAccount(account.id); setMessage(`${sessionsEnded} session${sessionsEnded === 1 ? '' : 's'} ended.`) })}><BusyIcon busy={busy === 'signout'} icon={I.out} />Sign out everywhere</button>
            <button type="button" className={tw('button button-secondary')} disabled={!!busy} onClick={() => void run('status', () => setStatus(account.id, account.status === 'active' ? 'disabled' : 'active'), account.status === 'active' ? 'Account disabled and signed out.' : 'Account enabled.')}><BusyIcon busy={busy === 'status'} icon={I.shieldOk} />{account.status === 'active' ? 'Disable' : 'Enable'}</button>
            <button type="button" className={tw('button button-primary')} disabled={!!busy} onClick={() => void run('reset', async () => { await resetPassword(account.id, password, mustChangePassword); setPassword('') }, mustChangePassword ? 'Password reset: the account is unlocked, signed out, and chooses a new password at the next sign-in.' : 'Password set: the account is unlocked and signed out. They can keep this password at the next sign-in.')}><BusyIcon busy={busy === 'reset'} icon={I.key} />Reset password</button>
          </div>
        </Section>}

        <Section title="Recent activity">
          {activity === null ? <p className="m-0 text-small text-muted">Loading…</p> : activity.length ? <ul className="m-0 grid list-none gap-1.5 p-0">{activity.map((row) => <li key={row.id} className="flex flex-wrap items-baseline gap-x-2 text-small">
            <StatusBadge tone={EVENT_LABEL[row.type]?.tone ?? 'neutral'}>{EVENT_LABEL[row.type]?.label ?? row.type}</StatusBadge>
            <span className="text-muted">{eventSummary(row)}</span>{row.device && <span className="text-ink">{row.device.name ?? 'device'}</span>}<span className="ml-auto text-muted">{istDateTime(row.at)}</span>
          </li>)}</ul> : <p className="m-0 text-small text-muted">Nothing recorded yet.</p>}
        </Section>

        {!developer && <Section title="Danger zone">
          {account.status === 'active' ? <>
            <p className="m-0 text-small text-muted">Disable the account first to delete it.</p>
            <div className="flex justify-end"><button type="button" className={tw('button button-secondary')} disabled={!!busy} onClick={() => void run('status', () => setStatus(account.id, 'disabled'), 'Account disabled and signed out.')}><BusyIcon busy={busy === 'status'} icon={I.shieldOk} />Disable account</button></div>
          </> : <>
            <p className="m-0 text-small text-muted">Permanently remove this account. Business history and the security log stay.</p>
            <div className="flex justify-end"><button type="button" className={`${tw('button status-red')} border-transparent`} disabled={!!busy} onClick={() => setDeleting(true)}><I.trash size={15} />Delete account</button></div>
          </>}
        </Section>}
  </DetailsDrawer>
    {deleting && <DeleteAccountDialog account={account} onClose={() => setDeleting(false)} onDeleted={onDeleted} />}
  </>
}

/** What a new staff login takes from its record, shown before it is made. */
function EmployeeFacts({ employee }: { employee: EmployeeChoice }) {
  return <Facts items={[
    ['Login ID', <>{employee.empId}<small className="block text-muted">Their EMP Id, in any case</small></>],
    ['Name', employee.name],
    ['Email', employee.email ?? 'None: the Director can add one'],
    ['Role', employee.role ? `${roleLabel(employee.role)}${roleOpens(employee.role) ? ` · opens ${roleOpens(employee.role)}` : ''}` : '—'],
  ]} />
}

/** The employee records to pick from: the ones that can get a login first; the others say why not. */
function EmployeePicker({ employees, value, error, hint, onChange }: { employees: EmployeeChoice[]; value: string; error?: string; hint: string; onChange: (id: string) => void }) {
  const ready = employees.filter((employee) => !notPickable(employee)).sort(byName)
  const others = employees.filter((employee) => notPickable(employee)).sort(byName)
  return <Field label="Employee" error={error} hint={hint}>
    <Select aria-required value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="" disabled hidden>{ready.length ? 'Choose an employee' : 'No employee can get a login now'}</option>
      {ready.length > 0 && <optgroup label="Can get a login">{ready.map((employee) => <option key={employee.id} value={employee.id} data-note={employeeNote(employee)}>{`${employee.name} · ${employee.empId}`}</option>)}</optgroup>}
      {others.length > 0 && <optgroup label="Can't get one now">{others.map((employee) => <option key={employee.id} value={employee.id} disabled title={notPickable(employee)}>{`${employee.name} · ${employee.empId}`}</option>)}</optgroup>}
    </Select>
  </Field>
}

function NewAccountDialog({ employees, onClose, onCreated }: { employees: EmployeeChoice[]; onClose: () => void; onCreated: (account: Account, who: string) => void }) {
  const [kind, setKind] = useState<'employee' | 'screen'>('employee')
  const [employeeId, setEmployeeId] = useState('')
  const [form, setForm] = useState({ loginId: '', displayName: '', password: '' })
  const [mustChangePassword, setMustChangePassword] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tried, setTried] = useState(false)
  const employee = employees.find((item) => item.id === employeeId && !notPickable(item))
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm((value) => ({ ...value, [key]: event.target.value }))
  const issues: Record<string, string> = kind === 'employee'
    ? { employee: !employee ? 'Choose the employee this login is for.' : '' }
    : { loginId: !form.loginId.trim() ? 'Enter a login ID.' : '', displayName: !form.displayName.trim() ? 'Enter a name.' : '' }
  const shown: Record<string, string | undefined> = tried ? issues : {}
  const ready = employees.some((item) => !notPickable(item))
  return <Window id="new-account" title="New account" line="A login for an employee, or the shared Job floor screen. Developer accounts are created on the server." busy={busy} onClose={onClose}
    onSubmit={async (event) => {
      event.preventDefault()
      setTried(true)
      if (busy || Object.values(issues).some(Boolean)) return
      setBusy(true); setError('')
      try {
        const created = kind === 'employee' && employee
          ? await createEmployeeLogin({ employeeId: employee.id, password: form.password, mustChangePassword })
          : await createScreenLogin({ loginId: form.loginId, displayName: form.displayName, password: form.password, mustChangePassword })
        onCreated({ ...created, deviceIds: [] }, employee && kind === 'employee' ? `Login ${employee.empId} for ${employee.name}` : created.loginId)
      } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not create the account.') } finally { setBusy(false) }
    }}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" busy={busy} busyLabel="Creating…">Create account</Button></>}>
    <fieldset disabled={busy} className="grid gap-6">
      <Group title="For" label="Kind of account" columns={2}>
        <ChoiceCard name="account-kind" checked={kind === 'employee'} onChange={() => { setKind('employee'); setTried(false) }} line="Login ID is the EMP Id; name, email and role come from the record.">Employee</ChoiceCard>
        <ChoiceCard name="account-kind" checked={kind === 'screen'} onChange={() => { setKind('screen'); setTried(false) }} line="The one shared login of the shop-floor screen, outside the directory.">Job floor screen</ChoiceCard>
      </Group>
      {kind === 'employee'
        ? <Group label="Employee">
          {ready || employees.length ? <EmployeePicker employees={employees} value={employeeId} error={shown.employee} hint="Active records with a role that signs in and no login yet." onChange={setEmployeeId} />
            : <Note signal="todo">No employee records yet. The Director adds people in Employees first.</Note>}
          {employee && <EmployeeFacts employee={employee} />}
        </Group>
        : <Group columns={2}>
          <Field label="Login ID" hint="1–32 letters, numbers, dot, dash, underscore or slash" error={shown.loginId}><input required maxLength={32} autoComplete="off" spellCheck={false} value={form.loginId} onChange={set('loginId')} /></Field>
          <Field label="Name" error={shown.displayName}><input required maxLength={80} placeholder="Job floor screen" value={form.displayName} onChange={set('displayName')} /></Field>
        </Group>}
      <Group title="First sign-in">
        <Field label="Password" hint="Give this password to the account holder."><input type="text" autoComplete="off" spellCheck={false} maxLength={128} value={form.password} onChange={set('password')} /></Field>
        <PasswordChangeChoice checked={mustChangePassword} onChange={setMustChangePassword} />
      </Group>
    </fieldset>
    <PersistentMessage scope="developer-account-create-error" text={error} onDismiss={() => setError('')} />
  </Window>
}

/** An older login joins its employee record, after a review of what changes. */
function LinkDialog({ account, employees, onClose, onLinked }: { account: Account; employees: EmployeeChoice[]; onClose: () => void; onLinked: (account: Account, employee: EmployeeChoice) => void }) {
  const [employeeId, setEmployeeId] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [tried, setTried] = useState(false)
  const employee = employees.find((item) => item.id === employeeId && !notPickable(item))
  const nextRoles = employee?.loginRole ? [employee.loginRole] : []
  return <Window id="link-account" title={`Link ${account.loginId} to an employee`} line={`${account.displayName}. The login keeps its password and devices; the record decides the rest from now on.`} busy={busy} onClose={onClose}
    onSubmit={async (event) => {
      event.preventDefault()
      setTried(true)
      if (busy || !employee) return
      setBusy(true); setError('')
      try { onLinked(await linkEmployee(account.id, employee.id), employee) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not link the login.') } finally { setBusy(false) }
    }}
    summary={employee && <Changes label="What linking changes" items={[
      { name: 'Login ID', before: account.loginId, after: employee.empId },
      ...account.displayName !== employee.name ? [{ name: 'Name', before: account.displayName, after: employee.name }] : [],
      ...(account.email ?? '') !== (employee.email ?? '') ? [{ name: 'Email', before: account.email ?? '', after: employee.email ?? '' }] : [],
      ...!sameList(account.roles, nextRoles) ? [{ name: 'Roles', before: roleList(account.roles), after: roleList(nextRoles) }] : [],
    ]} />}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" busy={busy} busyLabel="Linking…">Link and sign out</Button></>}>
    <fieldset disabled={busy} className="grid gap-5">
      <EmployeePicker employees={employees} value={employeeId} error={tried && !employee ? 'Choose the employee this login belongs to.' : undefined} hint="The person who uses this login. Records that already have a login can't be chosen." onChange={setEmployeeId} />
      {employee && <Effects label="What happens">
        <Effect signal="active">{`They are signed out everywhere. Tell them to sign in with ${employee.empId}; the password stays the same.`}</Effect>
        <Effect>The Director's record decides the name, email and role, and whether the login can sign in.</Effect>
      </Effects>}
    </fieldset>
    <PersistentMessage scope={`developer-account-${account.id}-link-error`} text={error} onDismiss={() => setError('')} />
  </Window>
}

function PasswordChangeChoice({ checked, onChange, disabled }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return <Check checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)}>Must choose a new password at next sign-in</Check>
}

function DeleteAccountDialog({ account, onClose, onDeleted }: { account: Account; onClose: () => void; onDeleted: () => void }) {
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const confirmed = confirmation === account.loginId
  return <Window id="delete-account" size="s" title="Delete account" describedBy="delete-account-description" busy={busy} onClose={onClose}
    onSubmit={async (event) => {
      event.preventDefault()
      if (!confirmed || busy) return
      setBusy(true); setError('')
      try { await deleteAccount(account.id); onDeleted() } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not delete the account.') } finally { setBusy(false) }
    }}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="delete" icon={I.trash} disabled={!confirmed} busy={busy} busyLabel="Deleting…">Delete account</Button></>}>
    <p id="delete-account-description" className="text-soft">Permanently delete <strong className="break-all text-ink">{account.loginId}</strong> ({account.displayName})? Sessions, device links and password history will be removed. Business history and the security log stay. This cannot be undone.</p>
    <Field label={`Type ${account.loginId} to confirm`}><input autoComplete="off" spellCheck={false} value={confirmation} disabled={busy} onChange={(event) => setConfirmation(event.target.value)} /></Field>
    <PersistentMessage scope={`developer-account-${account.id}-delete-error`} text={error} onDismiss={() => setError('')} />
  </Window>
}
