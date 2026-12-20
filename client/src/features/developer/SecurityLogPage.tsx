import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { ListHeader } from '../../shared/components/ListHeader'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { BusyIcon, PageHeading, StatusBadge } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { istDateTime, loadAccounts, loadLog, setRules, type Account, type LogRow } from './developer-api'
import { EVENT_LABEL, eventSummary } from './parts'
import { Select } from '../../shared/ui/Select'

const GROUPS: { key: string; label: string; types?: string[] }[] = [
  { key: 'all', label: 'All' },
  { key: 'blocked', label: 'Blocked', types: ['LoginBlocked', 'WouldBlock', 'AccountLocked', 'SessionEnded'] },
  { key: 'signin', label: 'Sign-ins', types: ['LoginSucceeded', 'LoginFailed', 'LoginBlocked', 'WouldBlock', 'AccountLocked', 'LoggedOut', 'RoleSwitched'] },
  { key: 'devices', label: 'Devices', types: ['DeviceRequested', 'DeviceSeen', 'DeviceChanged', 'DeviceApproved', 'DeviceRenamed', 'DeviceRevoked', 'DeviceAccountsChanged'] },
  { key: 'accounts', label: 'Accounts & settings', types: ['UserCreated', 'UserProfileChanged', 'UserDeleted', 'UserRolesChanged', 'PasswordChanged', 'PasswordChangeRequired', 'UserStatusChanged', 'EmailChanged', 'AccountRulesChanged', 'SecuritySettingsChanged'] },
]
const PAGE = 50

/** Every sign-in, refusal, device and settings change, newest first. */
export function SecurityLogPage() {
  const [group, setGroup] = useState('all')
  const [userId, setUserId] = useState('')
  const [offset, setOffset] = useState(0)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [allowing, setAllowing] = useState('')
  const types = GROUPS.find((item) => item.key === group)?.types
  const load = useCallback(() => Promise.all([loadLog({ types, userId: userId || undefined, offset, limit: PAGE }), loadAccounts()]).then(([page, accounts]) => ({ page, accounts })), [types, userId, offset])
  const query = useLiveQuery(load)
  // The live query loads on mount; a new filter or page loads at once.
  const first = useRef(true)
  const { refresh } = query
  useEffect(() => { if (first.current) { first.current = false; return } void refresh() }, [load, refresh])
  const accounts = query.data?.accounts ?? []
  const page = query.data?.page
  const pick = (next: () => void) => { setOffset(0); next() }

  /** A refused network becomes allowed for that account: the dynamic office IP changed. */
  const allowIp = async (row: LogRow, account: Account, ip: string) => {
    setAllowing(row.id); setError(''); setNotice('')
    try {
      await setRules(account.id, { allowedIps: [...account.allowedIps, ip], allowedHours: account.allowedHours })
      setNotice(`${ip} allowed for ${account.loginId}.`)
      void query.refresh()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not allow the network.')
    } finally { setAllowing('') }
  }

  return <>
    <PageHeading eyebrow="DEVELOPER / SECURITY" title="Security log" />
    <PersistentMessage scope="developer-log-error" text={error || query.error} onDismiss={() => setError('')} className="mb-4 rounded-xl bg-danger-soft p-4 text-body text-danger-ink" />
    <PersistentMessage scope="developer-log-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-body text-positive-ink" />
    <section className={tw('surface table-surface')}>
      <ListHeader
        title="Events"
        count={page?.total ?? 0}
        download={{ name: 'Security log' }}
        tabs={<div className={tw('segmented')} role="tablist" aria-label="Event kind">{GROUPS.map((item) => <button key={item.key} type="button" role="tab" aria-selected={group === item.key} onClick={() => pick(() => setGroup(item.key))}>{item.label}</button>)}</div>}
        search={<Select className={`${tw('field-control')} max-w-72`} aria-label="Account" value={userId} onChange={(event) => pick(() => setUserId(event.target.value))}>
          <option value="">All accounts</option>
          {accounts.map((account) => <option key={account.id} value={account.id}>{account.loginId} · {account.displayName}</option>)}
        </Select>}
      />
      {!page ? <p role="status" className="p-8 text-center text-body text-muted">Loading the log…</p> : <ScrollableTable><table className={tw('data-table')}>
        <thead><tr><th className={tw('sticky-col sticky-head')}>Time (IST)</th><th>Event</th><th>Account</th><th>Device</th><th>IP</th><th>Details</th></tr></thead>
        <tbody>{page.rows.map((row) => {
          const account = accounts.find((item) => item.id === row.user?.id)
          const ip = typeof row.detail?.ip === 'string' ? row.detail.ip : null
          const canAllow = row.type === 'LoginBlocked' && ip && account && !account.allowedIps.includes(ip) && !account.roles.includes('developer')
          return <tr key={row.id}>
            <td className={`${tw('sticky-col sticky-body')} whitespace-nowrap`}>{istDateTime(row.at)}</td>
            <td><StatusBadge tone={EVENT_LABEL[row.type]?.tone ?? 'neutral'}>{EVENT_LABEL[row.type]?.label ?? row.type}</StatusBadge></td>
            <td>{row.user ? <><strong>{row.user.loginId}</strong>{row.actor && row.actor.id !== row.user.id && <span className="block text-small text-muted">by {row.actor.loginId}</span>}</> : row.loginId ? <span>{row.loginId}</span> : row.actor ? <span className="text-muted">by {row.actor.loginId}</span> : <span className="text-muted">—</span>}</td>
            <td>{row.device ? row.device.name ?? <span className="text-muted">Unnamed</span> : <span className="text-muted">—</span>}</td>
            <td className="font-mono text-small">{row.ip ?? '—'}</td>
            <td className="min-w-64 text-small">
              {eventSummary(row)}
              {canAllow && <button type="button" className={`${tw('text-link')} ml-2 inline-flex items-center gap-1`} disabled={!!allowing} onClick={() => void allowIp(row, account!, ip!)}><BusyIcon busy={allowing === row.id} icon={Plus} size={13} />Allow this IP</button>}
            </td>
          </tr>
        })}</tbody>
      </table></ScrollableTable>}
      {page && !page.rows.length && <p className="p-8 text-center text-body text-muted">No events.</p>}
      {page && page.total > PAGE && <div className="flex items-center justify-end gap-2 border-t border-line-soft px-5 py-3 text-small text-muted">
        <span>{offset + 1}–{Math.min(offset + PAGE, page.total)} of {page.total}</span>
        <button type="button" className={tw('icon-button')} aria-label="Newer" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}><ChevronLeft size={16} /></button>
        <button type="button" className={tw('icon-button')} aria-label="Older" disabled={offset + PAGE >= page.total} onClick={() => setOffset(offset + PAGE)}><ChevronRight size={16} /></button>
      </div>}
    </section>
  </>
}
