import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useMemo, useState } from 'react'
import { RotateCcw, Save } from 'lucide-react'
import { ListHeader } from '../../shared/components/ListHeader'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { BusyIcon, PageHeading, SearchBox } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { useAuth } from '../../state/auth'
import { deviceName, loadOverview, saveMatrix } from './developer-api'
import { DeviceStatusBadge, ModeBadge, ModeNotice, roleList } from './parts'
import { useUnsaved } from '../../shared/frame/page-frame'

const key = (deviceId: string, userId: string) => `${deviceId}|${userId}`

/** Accounts × devices in one grid: tick, untick, then save all changes together. */
export function MatrixPage() {
  const { profile } = useAuth()
  const [draft, setDraft] = useState<Map<string, boolean>>(new Map())
  const query = useLiveQuery(loadOverview, { busy: draft.size > 0 })
  useUnsaved(draft.size > 0, () => setDraft(new Map()))
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const data = query.data
  const linked = useMemo(() => new Set(data?.devices.flatMap((device) => device.accountIds.map((userId) => key(device.id, userId))) ?? []), [data])
  // Approved and changed devices: the ones accounts can (again) sign in on. Requests are approved from Devices.
  const devices = (data?.devices ?? []).filter((device) => device.status === 'approved' || device.status === 'changed')
  const accounts = (data?.accounts ?? []).filter((account) => account.status === 'active' && `${account.loginId} ${account.displayName} ${roleList(account.roles)}`.toLowerCase().includes(search.toLowerCase()))
  const ticked = (deviceId: string, userId: string) => draft.get(key(deviceId, userId)) ?? linked.has(key(deviceId, userId))
  const toggle = (deviceId: string, userId: string) => setDraft((current) => {
    const next = new Map(current)
    const value = !ticked(deviceId, userId)
    if (value === linked.has(key(deviceId, userId))) next.delete(key(deviceId, userId)); else next.set(key(deviceId, userId), value)
    return next
  })
  const save = async () => {
    setBusy(true); setError(''); setNotice('')
    try {
      const changes = [...draft].map(([pair, assigned]) => { const [deviceId, userId] = pair.split('|'); return { deviceId: deviceId!, userId: userId!, assigned } })
      const next = await saveMatrix(changes)
      query.replace(() => next)
      setDraft(new Map())
      setNotice(`${changes.length} change${changes.length === 1 ? '' : 's'} saved. Removed accounts were signed out on those devices.`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save.')
    } finally { setBusy(false) }
  }

  return <>
    <PageHeading eyebrow="DEVELOPER / ACCESS" title="Access matrix" aside={<>{data && <ModeBadge mode={data.mode} />}
      {draft.size > 0 && <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={() => setDraft(new Map())}><RotateCcw size={15} />Discard</button>}
      <button type="button" className={tw('button button-primary')} disabled={busy || !draft.size} onClick={() => void save()}><BusyIcon busy={busy} icon={Save} />{busy ? 'Saving…' : `Save (${draft.size})`}</button></>} />
    {data && <ModeNotice mode={data.mode} />}
    <PersistentMessage scope="developer-matrix-error" text={error || query.error} onDismiss={() => setError('')} className="mb-4 rounded-xl bg-danger-soft p-4 text-body text-danger-ink" />
    <PersistentMessage scope="developer-matrix-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-body text-positive-ink" />
    <section className={tw('surface table-surface')}>
      <ListHeader title="Who may sign in where" count={devices.length} download={data && devices.length ? { name: 'Sign-in matrix', blocked: draft.size ? 'Save or discard your changes first' : undefined } : undefined} search={<SearchBox value={search} onChange={setSearch} placeholder="Search account or role" />} />
      {!data ? <p role="status" className="p-8 text-center text-body text-muted">Loading…</p> : !devices.length ? <p className="p-8 text-center text-body text-muted">No approved devices yet. Approve one on the Devices page first.</p> : <ScrollableTable><table className={tw('data-table')}>
        <thead><tr>
          <th className={tw('sticky-col sticky-head')}>Account</th>
          {devices.map((device) => <th key={device.id} className="min-w-32 text-center align-bottom"><span className="block truncate font-bold text-ink" title={`${deviceName(device)} · ${device.summary}`}>{deviceName(device)}</span><span className="mt-1 inline-block"><DeviceStatusBadge status={device.status} /></span></th>)}
        </tr></thead>
        <tbody>{accounts.map((account) => {
          const locked = account.roles.includes('developer') && account.id !== profile?.user.id
          return <tr key={account.id}>
            <td className={tw('sticky-col sticky-body')}><strong className="block">{account.displayName}</strong><span className="text-small text-muted">{account.loginId} · {roleList(account.roles)}</span></td>
            {devices.map((device) => {
              const on = ticked(device.id, account.id)
              const changed = draft.has(key(device.id, account.id))
              return <td key={device.id} className={`text-center ${changed ? 'bg-warning-soft' : ''}`}>
                <input type="checkbox" className="size-4 cursor-pointer accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50" checked={on} disabled={locked}
                  title={locked ? 'Another Developer: managed on the server' : undefined} aria-label={`${account.loginId} on ${deviceName(device)}`} onChange={() => toggle(device.id, account.id)} />
              </td>
            })}
          </tr>
        })}</tbody>
      </table></ScrollableTable>}
    </section>
  </>
}
