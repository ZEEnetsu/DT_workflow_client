import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useMemo, useState } from 'react'
import { Clock, History, KeyRound, Lock, LogOut, Mail, MonitorSmartphone, Network, Plus, ShieldCheck, Trash2, UserCog, UserRound, X } from 'lucide-react'
import { Drawer } from '../../shared/components/Drawer'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { ListHeader } from '../../shared/components/ListHeader'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { BusyIcon, Field, PageHeading, SearchBox, StatusBadge } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { useAuth, type Role } from '../../state/auth'
import {
  BUSINESS_ROLES, createAccount, DAY_NAMES, deleteAccount, deviceName, istDateTime, loadAccounts, loadLog, loadOverview, resetPassword, setEmail, setProfile, setRoles, setRules, setStatus,
  setUserDevices, signOutAccount, type Account, type AllowedHours, type LogRow, type Overview,
} from './developer-api'
import { DeviceStatusBadge, EVENT_LABEL, eventSummary, ModeBadge, ModeNotice, roleList, SaveButton, Section } from './parts'

const loadBoth = () => Promise.all([loadAccounts(), loadOverview()]).then(([accounts, overview]) => ({ accounts, overview }))

function describeHours(hours: AllowedHours) {
  return `${hours.days.map((day) => DAY_NAMES[day - 1]).join(' ')} · ${hours.from}–${hours.to}`
}

/** Every account: its roles, devices, sign-in rules and password. Developer accounts are read-only here. */
export function AccountsPage() {
  const [busy, setBusy] = useState(false)
  const query = useLiveQuery(loadBoth, { busy })
  const [view, setView] = useState<'active' | 'disabled'>('active')
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState('')
  const accounts = query.data?.accounts ?? []
  const devices = useMemo(() => new Map(query.data?.overview.devices.map((device) => [device.id, device]) ?? []), [query.data])
  const counts = { active: accounts.filter((account) => account.status === 'active').length, disabled: accounts.filter((account) => account.status === 'disabled').length }
  const rows = accounts.filter((account) => account.status === view && `${account.loginId} ${account.displayName} ${roleList(account.roles)}`.toLowerCase().includes(search.toLowerCase()))
  const open = accounts.find((account) => account.id === openId)
  const approvedDevices = (account: Account) => account.deviceIds.map((id) => devices.get(id)).filter((device) => device?.status === 'approved')

  return <>
    <PageHeading eyebrow="DEVELOPER / ACCESS" title="Accounts" aside={<>{query.data && <ModeBadge mode={query.data.overview.mode} />}<button type="button" className={tw('button button-primary')} onClick={() => { setNotice(''); setCreating(true) }}><Plus size={16} />New account</button></>} />
    {query.data && <ModeNotice mode={query.data.overview.mode} />}
    <PersistentMessage scope="developer-accounts-query" text={query.error} className="mb-4 rounded-xl bg-danger-soft p-4 text-body text-danger-ink" />
    <PersistentMessage scope="developer-accounts-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-body text-positive-ink" />
    <section className={tw('surface table-surface')}>
      <ListHeader
        title="Accounts"
        count={counts.active}
        download={{ name: view === 'disabled' ? 'Disabled accounts' : 'Accounts' }}
        tabs={<div className={tw('segmented')} role="tablist" aria-label="Account status">{(['active', 'disabled'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={view === item} onClick={() => setView(item)}>{item === 'active' ? 'Active' : 'Disabled'} <span>{counts[item]}</span></button>)}</div>}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search login ID, name or role" />}
      />
      {query.loading && !query.data ? <p role="status" className="p-8 text-center text-body text-muted">Loading accounts…</p> : <ScrollableTable><table className={tw('data-table')}>
        <thead><tr><th className={tw('sticky-col sticky-head')}>Account</th><th>Roles</th><th>Approved devices</th><th>Sign-in rules</th><th>State</th><th className={tw('action-col')} data-export="skip">Open</th></tr></thead>
        <tbody>{rows.map((account) => {
          const ready = approvedDevices(account)
          return <tr key={account.id} className="cursor-pointer" onClick={() => setOpenId(account.id)}>
            <td className={tw('sticky-col sticky-body')}><strong className="block">{account.displayName}</strong><span className="text-small text-muted">{account.loginId}</span></td>
            <td>{roleList(account.roles)}</td>
            <td>{ready.length ? ready.map((device) => deviceName(device!)).join(', ') : <span className="font-bold text-danger-ink">None: can't sign in under Enforce</span>}</td>
            <td className="text-small">{[account.allowedIps.length ? `${account.allowedIps.length} network${account.allowedIps.length === 1 ? '' : 's'}` : '', account.allowedHours ? describeHours(account.allowedHours) : ''].filter(Boolean).join(' · ') || <span className="text-muted">Any network, any time</span>}</td>
            <td><div className="flex flex-wrap gap-1">
              {account.lockedUntil && <StatusBadge tone="red">Locked</StatusBadge>}
              {account.mustChangePassword && <StatusBadge tone="amber">New password due</StatusBadge>}
              {!account.lockedUntil && !account.mustChangePassword && <StatusBadge tone={account.status === 'active' ? 'green' : 'neutral'}>{account.status === 'active' ? 'Active' : 'Disabled'}</StatusBadge>}
            </div></td>
            <td className={tw('action-col')}><button type="button" className={tw('table-action')} aria-label={`Open ${account.loginId}`} onClick={(event) => { event.stopPropagation(); setOpenId(account.id) }}><UserCog size={15} /></button></td>
          </tr>
        })}</tbody>
      </table></ScrollableTable>}
      {query.data && !rows.length && <p className="p-8 text-center text-body text-muted">{search ? 'No matching accounts.' : view === 'disabled' ? 'No disabled accounts.' : 'No accounts yet.'}</p>}
    </section>
    {open && query.data && <AccountDrawer key={open.id} account={open} overview={query.data.overview} onBusy={setBusy} onClose={() => setOpenId(null)} onSaved={() => void query.refresh()} onDeleted={() => { setOpenId(null); setNotice(`${open.loginId} deleted.`); void query.refresh() }} />}
    {creating && <NewAccountDialog onClose={() => setCreating(false)} onCreated={(account) => { setCreating(false); setNotice(`${account.loginId} created. ${account.mustChangePassword ? 'They choose their own password at first sign-in.' : 'They can keep the password provided.'} Assign a device so they can sign in under Enforce.`); void query.refresh(); setOpenId(account.id) }} />}
  </>
}

const sameList = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join()

function AccountDrawer({ account, overview, onBusy, onClose, onSaved, onDeleted }: { account: Account; overview: Overview; onBusy: (busy: boolean) => void; onClose: () => void; onSaved: () => void; onDeleted: () => void }) {
  const { profile } = useAuth()
  const self = account.id === profile?.user.id
  const developer = account.roles.includes('developer')
  // Another Developer's account is changed on the server; your own takes devices, rules and email here.
  const locked = developer && !self
  const [loginId, setLoginId] = useState(account.loginId)
  const [displayName, setDisplayName] = useState(account.displayName)
  const [roles, setRoleDraft] = useState<Role[]>(account.roles)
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
  const dirty = profileDirty || !!password || deleting || !sameList(roles, account.roles) || !sameList(deviceIds, account.deviceIds) || rulesDirty || email !== (account.email ?? '')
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

  return <Drawer label={`Account ${account.loginId}`} onClose={onClose}>
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={tw('q-dhead')}>
        <div className={tw('q-dhead-title')}><small>{account.loginId} · {roleList(account.roles)}</small><h2>{account.displayName}</h2><p>Created {istDateTime(account.createdAt)}</p></div>
        <StatusBadge tone={account.status === 'active' ? 'green' : 'neutral'}>{account.status === 'active' ? 'Active' : 'Disabled'}</StatusBadge>
        <button type="button" className={tw('close-danger')} aria-label="Close account" title="Close (Esc)" onClick={onClose}><X size={20} /></button>
      </header>
      <div className={tw('q-dbody')}>
        <PersistentMessage scope={`developer-account-${account.id}-error`} text={error} onDismiss={() => setError('')} className="rounded-xl bg-danger-soft p-3 text-body text-danger-ink" />
        <PersistentMessage scope={`developer-account-${account.id}-notice`} text={message} kind="success" onDismiss={() => setMessage('')} className="rounded-xl bg-positive-soft p-3 text-body text-positive-ink" />
        {developer && <p role="note" className="m-0 flex items-start gap-2 rounded-xl bg-surface-soft p-3 text-small text-muted"><Lock size={14} className="mt-0.5 shrink-0" />{self ? 'Your profile, roles, password reset, status and deletion are managed on the server (SSH). Your devices, rules and email can be set here.' : 'Another Developer\'s account is managed on the server (SSH).'}</p>}

        {!developer && <Section title="Profile" icon={<UserCog size={16} />}>
          <Field label="Name"><input className={fieldClass} maxLength={80} value={displayName} disabled={!!busy} onChange={(event) => setDisplayName(event.target.value)} /></Field>
          <Field label="Login ID" hint="Changing it signs them out; tell them the new ID."><input className={fieldClass} maxLength={32} autoComplete="off" spellCheck={false} value={loginId} disabled={!!busy} onChange={(event) => setLoginId(event.target.value)} /></Field>
          <div className="flex justify-end"><SaveButton busy={busy === 'profile'} saved={saved === 'profile'} disabled={!!busy || !profileDirty || !loginId.trim() || !displayName.trim()} onClick={() => void run('profile', async () => {
            const updated = await setProfile(account.id, { loginId, displayName })
            setLoginId(updated.loginId); setDisplayName(updated.displayName)
          }, loginId.trim().toLowerCase() !== account.loginId ? 'Profile saved. The account is signed out everywhere; tell them the new login ID.' : 'Profile saved.')} /></div>
        </Section>}

        {!developer && <Section title="Roles" icon={<UserRound size={16} />}>
          <div className="flex flex-wrap gap-2">{BUSINESS_ROLES.map(({ role, label }) => {
            const on = roles.includes(role)
            return <label key={role} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-small font-bold ${on ? 'border-accent-ink/40 bg-accent-soft text-accent-ink' : 'border-line text-ink-soft'}`}>
              <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={on} onChange={() => setRoleDraft((list) => on ? list.filter((item) => item !== role) : [...list, role])} />{label}
            </label>
          })}</div>
          <div className="flex justify-end"><SaveButton busy={busy === 'roles'} saved={saved === 'roles'} disabled={!roles.length || sameList(roles, account.roles)} onClick={() => void run('roles', () => setRoles(account.id, roles))} /></div>
        </Section>}

        <Section title="Devices" icon={<MonitorSmartphone size={16} />} aside={<span className={tw('count-chip')}>{deviceIds.length}</span>}>
          {devices.length ? <ul className="m-0 grid max-h-72 list-none gap-1 overflow-y-auto p-0">{devices.map((device) => {
            const on = deviceIds.includes(device.id)
            return <li key={device.id}><label className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-body ${on ? 'border-accent-ink/40 bg-accent-soft' : 'border-line bg-surface hover:bg-surface-hover'} ${locked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
              <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={on} disabled={locked} onChange={() => setDeviceIds((list) => on ? list.filter((id) => id !== device.id) : [...list, device.id])} />
              <span className="min-w-0 flex-1"><strong className="block truncate">{deviceName(device)}</strong><span className="block truncate text-small text-muted">{device.summary} · {device.lastIp ?? 'no IP'}</span></span>
              <DeviceStatusBadge status={device.status} />
            </label></li>
          })}</ul> : <p className="m-0 text-small text-muted">No devices yet. They appear when a browser asks for approval or signs in during Watch mode.</p>}
          {!locked && <div className="flex justify-end"><SaveButton busy={busy === 'devices'} saved={saved === 'devices'} disabled={sameList(deviceIds, account.deviceIds)} onClick={() => void run('devices', () => setUserDevices(account.id, deviceIds))} /></div>}
          <p className="m-0 text-small text-muted">Only approved devices let the account sign in. Taking a device away signs the account out there.</p>
        </Section>

        <Section title="Sign-in rules" icon={<Network size={16} />}>
          <Field label="Allowed networks" hint="One IP or range per line, e.g. 203.0.113.7 or 203.0.113.0/24. Empty: any network.">
            <textarea className={`${fieldClass} min-h-24 font-mono`} disabled={locked} value={ips} onChange={(event) => setIps(event.target.value)} spellCheck={false} />
          </Field>
          <label className="flex items-center gap-2 text-small font-bold text-ink-soft"><input type="checkbox" className="size-4 accent-[var(--accent)]" disabled={locked} checked={hoursOn} onChange={(event) => setHoursOn(event.target.checked)} /><Clock size={14} />Limit sign-in hours (IST)</label>
          {hoursOn && <div className="grid gap-3 rounded-xl bg-surface-soft p-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days">{DAY_NAMES.map((day, index) => {
              const on = hours.days.includes(index + 1)
              return <button key={day} type="button" aria-pressed={on} disabled={locked} onClick={() => setHours((value) => ({ ...value, days: on ? value.days.filter((item) => item !== index + 1) : [...value.days, index + 1].sort() }))}
                className={`min-w-11 cursor-pointer rounded-lg px-2.5 py-1.5 text-small font-bold ${on ? 'bg-accent text-accent-on' : 'bg-surface text-muted ring-1 ring-line'}`}>{day}</button>
            })}</div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1"><span className={tw('field-label')}>From</span><input type="time" className={fieldClass} disabled={locked} value={hours.from} onChange={(event) => setHours((value) => ({ ...value, from: event.target.value }))} /></label>
              <label className="grid gap-1"><span className={tw('field-label')}>To</span><input type="time" className={fieldClass} disabled={locked} value={hours.to} onChange={(event) => setHours((value) => ({ ...value, to: event.target.value }))} /></label>
              {hours.to < hours.from && <span className="pb-2.5 text-small text-muted">Runs past midnight into the next day.</span>}
            </div>
            <p className="m-0 text-small text-muted">When the window closes, the account is signed out.</p>
          </div>}
          {!locked && <div className="flex justify-end"><SaveButton busy={busy === 'rules'} saved={saved === 'rules'} disabled={!rulesDirty || (hoursOn && !hours.days.length)} onClick={() => void run('rules', () => setRules(account.id, { allowedIps: ipList, allowedHours: hoursOn ? hours : null }))} /></div>}
        </Section>

        {!locked && <Section title="Email" icon={<Mail size={16} />}>
          <input className={fieldClass} type="email" maxLength={254} placeholder={developer ? 'Where security alerts go' : 'Daily reminder digest'} value={email} onChange={(event) => setEmailDraft(event.target.value)} />
          <div className="flex justify-end"><SaveButton busy={busy === 'email'} saved={saved === 'email'} disabled={email === (account.email ?? '')} onClick={() => void run('email', () => setEmail(account.id, email))} /></div>
        </Section>}

        {!developer && <Section title="Password and access" icon={<KeyRound size={16} />}>
          {account.lockedUntil && <p className="m-0 rounded-xl bg-danger-soft p-3 text-small text-danger-ink">Locked after wrong passwords until {istDateTime(account.lockedUntil)}. A reset unlocks it.</p>}
          <Field label="Password" hint="Leave empty to use the shared development password (not available in production).">
            <input className={fieldClass} type="text" autoComplete="off" spellCheck={false} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          <PasswordChangeChoice checked={mustChangePassword} onChange={setMustChangePassword} disabled={!!busy} />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={tw('button button-secondary')} disabled={!!busy} onClick={() => void run('signout', async () => { const { sessionsEnded } = await signOutAccount(account.id); setMessage(`${sessionsEnded} session${sessionsEnded === 1 ? '' : 's'} ended.`) })}><BusyIcon busy={busy === 'signout'} icon={LogOut} />Sign out everywhere</button>
            <button type="button" className={tw('button button-secondary')} disabled={!!busy} onClick={() => void run('status', () => setStatus(account.id, account.status === 'active' ? 'disabled' : 'active'), account.status === 'active' ? 'Account disabled and signed out.' : 'Account enabled.')}><BusyIcon busy={busy === 'status'} icon={ShieldCheck} />{account.status === 'active' ? 'Disable' : 'Enable'}</button>
            <button type="button" className={tw('button button-primary')} disabled={!!busy} onClick={() => void run('reset', async () => { await resetPassword(account.id, password, mustChangePassword); setPassword('') }, mustChangePassword ? 'Password reset: the account is unlocked, signed out, and chooses a new password at the next sign-in.' : 'Password set: the account is unlocked and signed out. They can keep this password at the next sign-in.')}><BusyIcon busy={busy === 'reset'} icon={KeyRound} />Reset password</button>
          </div>
        </Section>}

        <Section title="Recent activity" icon={<History size={16} />}>
          {activity === null ? <p className="m-0 text-small text-muted">Loading…</p> : activity.length ? <ul className="m-0 grid list-none gap-1.5 p-0">{activity.map((row) => <li key={row.id} className="flex flex-wrap items-baseline gap-x-2 text-small">
            <StatusBadge tone={EVENT_LABEL[row.type]?.tone ?? 'neutral'}>{EVENT_LABEL[row.type]?.label ?? row.type}</StatusBadge>
            <span className="text-muted">{eventSummary(row)}</span>{row.device && <span className="text-ink">{row.device.name ?? 'device'}</span>}<span className="ml-auto text-muted">{istDateTime(row.at)}</span>
          </li>)}</ul> : <p className="m-0 text-small text-muted">Nothing recorded yet.</p>}
        </Section>

        {!developer && <Section title="Danger zone" icon={<Trash2 size={16} />}>
          {account.status === 'active' ? <>
            <p className="m-0 text-small text-muted">Disable the account first to delete it.</p>
            <div className="flex justify-end"><button type="button" className={tw('button button-secondary')} disabled={!!busy} onClick={() => void run('status', () => setStatus(account.id, 'disabled'), 'Account disabled and signed out.')}><BusyIcon busy={busy === 'status'} icon={ShieldCheck} />Disable account</button></div>
          </> : <>
            <p className="m-0 text-small text-muted">Permanently remove this account. Business history and the security log stay.</p>
            <div className="flex justify-end"><button type="button" className={`${tw('button status-red')} border-transparent`} disabled={!!busy} onClick={() => setDeleting(true)}><Trash2 size={15} />Delete account</button></div>
          </>}
        </Section>}
      </div>
      {deleting && <DeleteAccountDialog account={account} onClose={() => setDeleting(false)} onDeleted={onDeleted} />}
    </div>
  </Drawer>
}

function NewAccountDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (account: Account) => void }) {
  const [form, setForm] = useState({ loginId: '', displayName: '', email: '', password: '' })
  const [roles, setRoleDraft] = useState<Role[]>([])
  const [mustChangePassword, setMustChangePassword] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm((value) => ({ ...value, [key]: event.target.value }))
  return <dialog {...modal} aria-labelledby="new-account-title" className={`${dialogClass} max-w-[560px]`}>
    <div className="mb-6 flex items-start justify-between gap-4"><div><span className="text-small font-bold text-accent-ink">Accounts</span><h2 id="new-account-title" className="mt-2 text-head font-bold">New account</h2><p className="mt-2 text-body text-muted">{mustChangePassword ? 'They choose their own password at first sign-in.' : 'They can keep the password provided.'} Developer accounts are created on the server.</p></div><button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button></div>
    <form onSubmit={async (event) => {
      event.preventDefault()
      setBusy(true); setError('')
      try { onCreated({ ...(await createAccount({ ...form, roles, mustChangePassword })), deviceIds: [] }) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not create the account.') } finally { setBusy(false) }
    }}>
      <fieldset disabled={busy} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Login ID" hint="3–32 letters, numbers, dot, dash or underscore"><input className={fieldClass} required maxLength={32} autoComplete="off" value={form.loginId} onChange={set('loginId')} /></Field>
          <Field label="Name"><input className={fieldClass} required maxLength={80} value={form.displayName} onChange={set('displayName')} /></Field>
        </div>
        <Field label="Email (optional)"><input className={fieldClass} type="email" maxLength={254} value={form.email} onChange={set('email')} /></Field>
        <div className="grid gap-2"><span className={tw('field-label')}>Roles</span><div className="flex flex-wrap gap-2">{BUSINESS_ROLES.map(({ role, label }) => {
          const on = roles.includes(role)
          return <label key={role} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-small font-bold ${on ? 'border-accent-ink/40 bg-accent-soft text-accent-ink' : 'border-line text-ink-soft'}`}><input type="checkbox" className="size-4 accent-[var(--accent)]" checked={on} onChange={() => setRoleDraft((list) => on ? list.filter((item) => item !== role) : [...list, role])} />{label}</label>
        })}</div></div>
        <Field label="Password" hint="Give this password to the account holder."><input className={fieldClass} type="text" autoComplete="off" spellCheck={false} maxLength={128} value={form.password} onChange={set('password')} /></Field>
        <PasswordChangeChoice checked={mustChangePassword} onChange={setMustChangePassword} />
      </fieldset>
      <PersistentMessage scope={"developer-account-create-error"} text={error} onDismiss={() => setError('')} className="mt-4 rounded-xl bg-danger-soft p-3 text-body text-danger-ink" />
      <div className="mt-6 flex justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={tw('button button-primary')} disabled={busy || !roles.length}><BusyIcon busy={busy} icon={Plus} />{busy ? 'Creating…' : 'Create account'}</button></div>
    </form>
  </dialog>
}

function PasswordChangeChoice({ checked, onChange, disabled }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return <label className="flex items-start gap-2 text-small leading-relaxed text-ink-soft"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />Must choose a new password at next sign-in</label>
}

function DeleteAccountDialog({ account, onClose, onDeleted }: { account: Account; onClose: () => void; onDeleted: () => void }) {
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  const confirmed = confirmation === account.loginId
  return <dialog {...modal} aria-labelledby="delete-account-title" aria-describedby="delete-account-description" className={`${dialogClass} max-w-[480px]`}>
    <h2 id="delete-account-title" className="m-0 text-head font-bold">Delete account</h2>
    <p id="delete-account-description" className="my-4 text-body leading-relaxed text-muted">Permanently delete <strong className="break-all text-ink">{account.loginId}</strong> ({account.displayName})? Sessions, device links and password history will be removed. Business history and the security log stay. This cannot be undone.</p>
    <form onSubmit={async (event) => {
      event.preventDefault()
      if (!confirmed || busy) return
      setBusy(true); setError('')
      try { await deleteAccount(account.id); onDeleted() } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not delete the account.') } finally { setBusy(false) }
    }}>
      <Field label={`Type ${account.loginId} to confirm`}><input className={fieldClass} autoComplete="off" spellCheck={false} value={confirmation} disabled={busy} onChange={(event) => setConfirmation(event.target.value)} /></Field>
      <PersistentMessage scope={`developer-account-${account.id}-delete-error`} text={error} onDismiss={() => setError('')} className="mt-4 rounded-xl bg-danger-soft p-3 text-body text-danger-ink" />
      <div className="mt-6 flex flex-wrap justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={`${tw('button status-red')} border-transparent`} disabled={!confirmed || busy}><BusyIcon busy={busy} icon={Trash2} />{busy ? 'Deleting…' : 'Delete account'}</button></div>
    </form>
  </dialog>
}
