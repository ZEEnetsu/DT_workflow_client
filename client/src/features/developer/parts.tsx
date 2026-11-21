import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Check, Eye, Lock, ShieldCheck, ShieldOff } from 'lucide-react'
import { StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import type { LockMode } from '../device/device-identity'
import { ROLE_LABEL, type AccountLite, type DeviceStatus, type LogRow } from './developer-api'

export const MODE_LABEL: Record<LockMode, string> = { off: 'Off', watch: 'Watch', enforce: 'Enforce' }

/** The lock mode, with its consequence in a tooltip; links to the settings. */
export function ModeBadge({ mode }: { mode: LockMode }) {
  const Icon = mode === 'enforce' ? ShieldCheck : mode === 'watch' ? Eye : ShieldOff
  const tone = mode === 'enforce' ? 'bg-positive-soft text-positive-ink' : mode === 'watch' ? 'bg-warning-soft text-warning-ink' : 'bg-danger-soft text-danger-ink'
  const title = mode === 'enforce' ? 'Every account signs in only on its approved devices.' : mode === 'watch' ? 'Devices are recorded; nobody is blocked yet.' : 'The device lock is off.'
  return <Link to="/developer/settings" title={title} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-extrabold ${tone} focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]`}>
    <Icon size={14} aria-hidden="true" />Device lock: {MODE_LABEL[mode]}
  </Link>
}

/** The Watch / Off reminder above device and account lists. */
export function ModeNotice({ mode }: { mode: LockMode }) {
  if (mode === 'enforce') return null
  return <p role="note" className={`mb-4 rounded-xl p-4 text-[13px] leading-relaxed ${mode === 'watch' ? 'bg-warning-soft text-warning-ink' : 'bg-danger-soft text-danger-ink'}`}>
    {mode === 'watch'
      ? <>Watch mode: devices are recorded and nobody is blocked. Approve each account's devices, then switch to Enforce in <Link to="/developer/settings" className="font-bold underline">Security settings</Link>.</>
      : <>The device lock is off: any browser can sign in. Turn it on in <Link to="/developer/settings" className="font-bold underline">Security settings</Link>.</>}
  </p>
}

const STATUS: Record<DeviceStatus, { label: string; tone: 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple' }> = {
  seen: { label: 'Seen', tone: 'purple' }, pending: { label: 'Pending', tone: 'blue' }, approved: { label: 'Approved', tone: 'green' },
  changed: { label: 'Changed', tone: 'amber' }, revoked: { label: 'Revoked', tone: 'red' },
}
export const DeviceStatusBadge = ({ status }: { status: DeviceStatus }) => <StatusBadge tone={STATUS[status].tone}>{STATUS[status].label}</StatusBadge>

export const roleList = (roles: readonly string[]) => roles.map((role) => ROLE_LABEL[role as keyof typeof ROLE_LABEL] ?? role).join(', ')

/**
 * Tick list of accounts with a filter. Another Developer's account is shown but locked: it is changed on the server.
 * `seen` marks accounts that signed in on the device.
 */
export function AccountTicks({ accounts, selected, onChange, selfId, seen = [], disabled }: {
  accounts: AccountLite[]
  selected: string[]
  onChange: (ids: string[]) => void
  selfId?: string
  seen?: string[]
  disabled?: boolean
}) {
  const [filter, setFilter] = useState('')
  const shown = useMemo(() => accounts.filter((account) => `${account.loginId} ${account.displayName} ${roleList(account.roles)}`.toLowerCase().includes(filter.toLowerCase())), [accounts, filter])
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id])
  return <div className="grid gap-2">
    {accounts.length > 6 && <input className={tw('field-control')} placeholder="Filter accounts" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Filter accounts" />}
    <ul className="m-0 grid max-h-72 list-none gap-1 overflow-y-auto p-0" aria-label="Accounts">
      {shown.map((account) => {
        const locked = account.roles.includes('developer') && account.id !== selfId
        const on = selected.includes(account.id)
        return <li key={account.id}>
          <label className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-[13px] transition-colors ${on ? 'border-accent/40 bg-accent-soft' : 'border-line bg-surface hover:bg-surface-hover'} ${locked || disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
            <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={on} disabled={locked || disabled} onChange={() => toggle(account.id)} />
            <span className="min-w-0 flex-1"><strong className="block truncate text-ink">{account.displayName}</strong><span className="block truncate text-[11px] text-muted">{account.loginId} · {roleList(account.roles)}{account.status === 'disabled' ? ' · disabled' : ''}</span></span>
            {seen.includes(account.id) && <span className="rounded-md bg-purple-soft px-1.5 py-0.5 text-[10px] font-extrabold text-purple-ink" title="Signed in on this device">SEEN</span>}
            {locked && <Lock size={14} className="text-muted" aria-label="Managed on the server" />}
          </label>
        </li>
      })}
      {!shown.length && <li className="p-3 text-center text-[12px] text-muted">No matching accounts.</li>}
    </ul>
  </div>
}

/** A titled card inside a drawer. */
export function Section({ title, icon, aside, children }: { title: string; icon?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return <section className={tw('q-dsection')}>
    {/* The title is bare text: the recipe pushes the last span (the aside) to the right. */}
    <h3 className={tw('q-dsection-title')}>{icon}{title}{aside && <span>{aside}</span>}</h3>
    {children}
  </section>
}

/** A Save button that shows a tick for a moment after saving. */
export function SaveButton({ busy, saved, disabled, label = 'Save', onClick }: { busy: boolean; saved: boolean; disabled?: boolean; label?: string; onClick: () => void }) {
  return <button type="button" className={tw('button button-primary')} disabled={busy || disabled} onClick={onClick}>
    {saved ? <Check size={15} aria-hidden="true" /> : null}{busy ? 'Saving…' : saved ? 'Saved' : label}
  </button>
}

/** What each security-log event is called, and its colour. */
export const EVENT_LABEL: Record<string, { label: string; tone: 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple' }> = {
  LoginSucceeded: { label: 'Signed in', tone: 'green' },
  LoginFailed: { label: 'Wrong password', tone: 'amber' },
  LoginBlocked: { label: 'Blocked', tone: 'red' },
  WouldBlock: { label: 'Would block', tone: 'amber' },
  AccountLocked: { label: 'Account locked', tone: 'red' },
  LoggedOut: { label: 'Signed out', tone: 'neutral' },
  RoleSwitched: { label: 'Director switched role', tone: 'blue' },
  SessionEnded: { label: 'Session ended', tone: 'neutral' },
  UserCreated: { label: 'Account created', tone: 'blue' },
  UserProfileChanged: { label: 'Profile changed', tone: 'blue' },
  UserDeleted: { label: 'Account deleted', tone: 'red' },
  UserRolesChanged: { label: 'Roles changed', tone: 'blue' },
  PasswordChanged: { label: 'Password changed', tone: 'blue' },
  PasswordChangeRequired: { label: 'Must change password', tone: 'amber' },
  UserStatusChanged: { label: 'Account status', tone: 'blue' },
  EmailChanged: { label: 'Email changed', tone: 'blue' },
  AccountRulesChanged: { label: 'Sign-in rules', tone: 'blue' },
  DeviceRequested: { label: 'Device request', tone: 'blue' },
  DeviceSeen: { label: 'Device seen', tone: 'purple' },
  DeviceChanged: { label: 'Device changed', tone: 'amber' },
  DeviceApproved: { label: 'Device approved', tone: 'green' },
  DeviceRenamed: { label: 'Device renamed', tone: 'neutral' },
  DeviceRevoked: { label: 'Device revoked', tone: 'red' },
  DeviceAccountsChanged: { label: 'Device accounts', tone: 'blue' },
  SecuritySettingsChanged: { label: 'Settings changed', tone: 'purple' },
}

const list = (value: unknown) => Array.isArray(value) ? value.join(', ') : ''

/** One line about what happened, from the event's detail. */
export function eventSummary(row: LogRow): string {
  const detail = (row.detail ?? {}) as Record<string, unknown>
  switch (row.type) {
    case 'LoginFailed': return detail.reason ? String(detail.reason) : detail.attempts ? `Attempt ${detail.attempts}` : ''
    case 'LoginBlocked': case 'WouldBlock': case 'SessionEnded': case 'PasswordChangeRequired': return String(detail.reason ?? '')
    case 'AccountLocked': return detail.until ? `Until ${new Date(String(detail.until)).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} IST` : ''
    case 'UserRolesChanged': return `${list(detail.from)} → ${list(detail.to)}`
    case 'RoleSwitched': return `${String(detail.from ?? 'Director')} → ${String(detail.to ?? 'Director')}`
    case 'UserCreated': return list(detail.roles)
    case 'UserProfileChanged': {
      const from = (detail.from ?? {}) as { loginId?: string; displayName?: string }
      const to = (detail.to ?? {}) as { loginId?: string; displayName?: string }
      return [from.loginId !== to.loginId ? `${from.loginId ?? '—'} → ${to.loginId ?? '—'}` : '', from.displayName !== to.displayName ? `Name: ${from.displayName ?? '—'} → ${to.displayName ?? '—'}` : ''].filter(Boolean).join(' · ')
    }
    case 'UserDeleted': return [detail.displayName, roleList(Array.isArray(detail.roles) ? detail.roles : [])].filter(Boolean).join(' · ')
    case 'PasswordChanged': return detail.reset ? detail.mustChange === false ? 'Reset; password can be kept' : 'Reset; must choose a new one' : 'By the account'
    case 'UserStatusChanged': return String(detail.status ?? '')
    case 'EmailChanged': return String(detail.email ?? 'cleared')
    case 'AccountRulesChanged': {
      const to = (detail.to ?? {}) as { allowedIps?: string[]; allowedHours?: { days: number[]; from: string; to: string } | null }
      return [to.allowedIps?.length ? `Networks: ${to.allowedIps.join(', ')}` : 'Any network', to.allowedHours ? `${to.allowedHours.from}–${to.allowedHours.to}` : 'any time'].join(' · ')
    }
    case 'DeviceRequested': return [detail.code, detail.requesterName, detail.requesterNote].filter(Boolean).join(' · ')
    case 'DeviceSeen': return String(detail.device ?? '')
    case 'DeviceChanged': return Array.isArray(detail.changes) ? (detail.changes as { label: string; from: string; to: string }[]).map((change) => `${change.label}: ${change.from} → ${change.to}`).join('; ') : ''
    // The device's name is in its own column; this says who it was approved for.
    case 'DeviceApproved': return `${detail.from === 'changed' ? 'Re-approved' : 'Approved'}${Array.isArray(detail.accounts) && detail.accounts.length ? ` for ${list(detail.accounts)}` : ' with no accounts'}`
    case 'DeviceRenamed': return `${detail.from ?? '—'} → ${detail.to ?? ''}`
    case 'DeviceRevoked': return detail.sessionsEnded ? `${detail.sessionsEnded} session(s) ended` : ''
    case 'DeviceAccountsChanged': return [Array.isArray(detail.added) && detail.added.length ? `+ ${list(detail.added)}` : '', Array.isArray(detail.removed) && detail.removed.length ? `− ${list(detail.removed)}` : ''].filter(Boolean).join(' · ')
    case 'SecuritySettingsChanged': {
      const from = detail.from as { mode?: string } | undefined, to = detail.to as { mode?: string } | undefined
      return from?.mode !== to?.mode ? `Device lock ${from?.mode} → ${to?.mode}` : 'Password or lockout rules'
    }
    default: return ''
  }
}
