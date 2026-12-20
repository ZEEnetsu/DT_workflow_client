import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Ban, CheckCheck, Lock, LogOut, ShieldCheck } from 'lucide-react'
import { FINGERPRINT_KEYS, FINGERPRINT_LABELS, LOCKING_KEYS } from '../../domain/device-proof'
import { fieldClass } from '../../shared/components/Dialog'
import { BusyIcon, StatusBadge } from '../../shared/components/ui'
import { StatusLine } from '../../shared/frame/page-frame'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { useAuth } from '../../state/auth'
import {
  approveDevice, approveSeen, deviceName, istDateTime, loadLog, loadOverview, renameDevice, revokeDevice, setDeviceAccounts, signOutDevice,
  type DeviceRow, type LogRow, type Overview,
} from './developer-api'
import { AccountTicks, DeviceStatusBadge, EVENT_LABEL, eventSummary, ModeBadge, ModeNotice, SaveButton } from './parts'
import { Changes, Window } from '../../shared/ui/Window'
import { Facts, Section } from '../../shared/ui/Details'
import { DetailsDrawer } from '../../shared/ui/SidePanel'
import { Button } from '../../shared/ui/Button'
import { Check } from '../../shared/ui/Choice'
import { CountTabs } from '../../shared/ui/CountTabs'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { Nil } from '../../shared/ui/Status'

const TABS = [
  { key: 'pending', label: 'Pending', signal: 'todo', match: (device: DeviceRow) => device.status === 'pending' },
  { key: 'changed', label: 'Needs re-approval', signal: 'todo', match: (device: DeviceRow) => device.status === 'changed' },
  { key: 'seen', label: 'Seen in Watch', signal: undefined, match: (device: DeviceRow) => device.status === 'seen' },
  { key: 'approved', label: 'Approved', signal: undefined, match: (device: DeviceRow) => device.status === 'approved' },
  { key: 'revoked', label: 'Revoked', signal: undefined, match: (device: DeviceRow) => device.status === 'revoked' },
] as const
type Tab = (typeof TABS)[number]['key']
const EMPTY: Record<Tab, { title: string; text?: string }> = {
  pending: { title: 'No device is waiting', text: 'A new browser asks for approval from the sign-in page.' },
  changed: { title: 'No approved device has changed' },
  seen: { title: 'No device seen yet', text: 'Devices that sign in during Watch mode appear here.' },
  approved: { title: 'No approved devices yet' },
  revoked: { title: 'No revoked devices' },
}
const LOCKING = new Set<string>(LOCKING_KEYS)

/** Every browser that asked for, or was given, access: approve, re-approve, assign accounts, revoke. */
export function DevicesPage() {
  const [params, setParams] = useSearchParams()
  const [busy, setBusy] = useState(false)
  const query = useLiveQuery(loadOverview, { busy, interval: 15_000 })
  const data = query.data
  const counts = Object.fromEntries(TABS.map((tab) => [tab.key, data?.devices.filter(tab.match).length ?? 0])) as Record<Tab, number>
  // Start where the work is: open requests first, then changed devices, else the approved list.
  const fallback: Tab = counts.pending ? 'pending' : counts.changed ? 'changed' : counts.seen ? 'seen' : 'approved'
  const tab = (TABS.find((item) => item.key === params.get('tab'))?.key ?? fallback) as Tab
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [bulk, setBulk] = useState(false)
  const [notice, setNotice] = useState('')

  const nameOf = useMemo(() => new Map(data?.accounts.map((account) => [account.id, account.loginId]) ?? []), [data])
  const rows = (data?.devices ?? []).filter(TABS.find((item) => item.key === tab)!.match).filter((device) => {
    const text = [deviceName(device), device.requestCode, device.summary, device.lastIp, device.requesterNote, ...device.accountIds.map((id) => nameOf.get(id)), ...device.seenAccountIds.map((id) => nameOf.get(id))].join(' ').toLowerCase()
    return text.includes(search.toLowerCase())
  })
  const open = data?.devices.find((device) => device.id === openId)
  const done = (message: string, next?: Overview) => { setNotice(message); if (next) query.replace(() => next); else void query.refresh() }

  const all = data?.devices.filter(TABS.find((item) => item.key === tab)!.match).length ?? 0

  return <>
    <SheetPage
      title="Devices"
      line={data && <ModeBadge mode={data.mode} />}
      notices={<>
        {data && <ModeNotice mode={data.mode} />}
        <PersistentMessage scope="developer-devices-query" text={data && query.error} />
        <PersistentMessage scope="developer-devices-notice" text={notice} kind="success" onDismiss={() => setNotice('')} />
      </>}
      tabs={<CountTabs<Tab> label="Device status" value={tab} onChange={(key) => setParams({ tab: key }, { replace: true })}
        tabs={TABS.map((item) => ({ key: item.key, label: item.label, count: counts[item.key], signal: item.signal }))} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search name, code, IP or account' }}
      download={{ name: `Devices ${tab}` }}
      actions={tab === 'seen' && counts.seen > 0 && <Button kind="main" icon={CheckCheck} onClick={() => { setNotice(''); setBulk(true) }}>Approve as seen</Button>}
      loadedAt={query.loadedAt}
    >
      <SheetTable list width={980} state={!rows.length && <SheetState noun="devices" loading={query.loading && !data} error={data ? null : query.error} onRetry={() => void query.refresh()}
        filtered={all > 0} onShowAll={() => setSearch('')} title={EMPTY[tab].title}>{EMPTY[tab].text}</SheetState>}>
        <thead><tr>
          <th className="ui-name-col">{tab === 'pending' ? 'Code' : 'Device'}</th>
          <th>{tab === 'pending' ? 'Requested by' : tab === 'seen' ? 'Signed in as' : 'Accounts'}</th>
          <th>{tab === 'changed' ? 'What changed' : 'Browser'}</th>
          <th>IP</th>
          <th>{tab === 'pending' ? 'Requested' : tab === 'revoked' ? 'Revoked' : 'Last seen'}</th>
          <th className="ui-go" data-export="skip"><span className="sr-only">Open</span></th>
        </tr></thead>
        <tbody>{rows.map((device) => <tr key={device.id} data-open="" data-selected={openId === device.id || undefined} onClick={() => setOpenId(device.id)}>
          <td className="ui-name-col">
            <strong data-export-value={`${tab === 'pending' ? device.requestCode : deviceName(device)}${device.id === data?.currentDeviceId ? ' THIS DEVICE' : ''}`}>{tab === 'pending' ? device.requestCode : deviceName(device)}</strong>
            {(device.id === data?.currentDeviceId || device.unused) && <small data-export="skip" title={device.unused ? 'No sign-in for 30 days or more' : undefined}>{[device.id === data?.currentDeviceId && 'This device', device.unused && 'Unused 30+ days'].filter(Boolean).join(', ')}</small>}
          </td>
          <td>{tab === 'pending'
            ? <>{device.requesterName}{device.requesterNote && <small>{device.requesterNote}</small>}</>
            : (tab === 'seen' ? device.seenAccountIds : device.accountIds).map((id) => nameOf.get(id)).filter(Boolean).join(', ') || <span className="text-muted">None</span>}</td>
          <td>{tab === 'changed' ? device.changes.filter((change) => change.locking).map((change) => `${change.label}: ${change.from} → ${change.to}`).join('; ') : device.summary}</td>
          <td className="tabular-nums">{device.lastIp ?? <Nil />}</td>
          <td className="tabular-nums">{istDateTime(tab === 'pending' ? device.createdAt : tab === 'revoked' ? device.revokedAt : device.lastSeenAt)}</td>
          <td className="ui-go" data-export="skip"><button type="button" className="ui-link" aria-label={`Open ${deviceName(device)}`} onClick={(event) => { event.stopPropagation(); setOpenId(device.id) }}>Open</button></td>
        </tr>)}</tbody>
      </SheetTable>
    </SheetPage>
    {data && <StatusLine><p className="ui-foot" role="status">{rows.length === all ? '' : `${rows.length} of `}{all} {all === 1 ? 'device' : 'devices'}</p></StatusLine>}
    {open && data && <DeviceDrawer key={open.id} device={open} overview={data} onBusy={setBusy} onClose={() => setOpenId(null)} onDone={done} />}
    {bulk && data && <ApproveSeenDialog overview={data} onClose={() => setBulk(false)} onDone={(next, count) => { setBulk(false); done(`${count} device${count === 1 ? '' : 's'} approved for the accounts seen on them.`, next) }} />}
  </>
}

function DeviceDrawer({ device, overview, onBusy, onClose, onDone }: { device: DeviceRow; overview: Overview; onBusy: (busy: boolean) => void; onClose: () => void; onDone: (message: string) => void }) {
  const { profile } = useAuth()
  const approved = device.status === 'approved'
  const [name, setName] = useState(device.name ?? device.requesterName ?? '')
  const [accounts, setAccounts] = useState(device.status === 'seen' && !device.accountIds.length ? device.seenAccountIds : device.accountIds)
  const [busy, setBusy] = useState<'' | 'approve' | 'rename' | 'accounts' | 'revoke' | 'signout'>('')
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const [activity, setActivity] = useState<LogRow[] | null>(null)
  const dirtyAccounts = [...accounts].sort().join() !== [...device.accountIds].sort().join()
  useEffect(() => { onBusy(!!busy || (approved && (dirtyAccounts || name !== (device.name ?? '')))) }, [busy, dirtyAccounts, name, approved, device.name, onBusy])
  useEffect(() => () => onBusy(false), [onBusy])
  useEffect(() => { let live = true; loadLog({ deviceId: device.id, limit: 8 }).then((page) => { if (live) setActivity(page.rows) }).catch(() => { if (live) setActivity([]) }); return () => { live = false } }, [device.id, device.lastSeenAt])

  const run = async (kind: typeof busy, action: () => Promise<unknown>, message?: string) => {
    setBusy(kind); setError(''); setSaved('')
    try {
      await action()
      if (message) onDone(message)
      else setSaved(kind)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save.')
    } finally { setBusy('') }
  }
  const verb = device.status === 'changed' ? 'Re-approve' : device.status === 'revoked' ? 'Approve again' : 'Approve'

  return <><DetailsDrawer label={`Device ${deviceName(device)}`} title={deviceName(device)} closeLabel="Close device" className="!w-[min(480px,100vw)]" onClose={onClose}
    line={<>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">{device.summary}{device.requestCode ? ` · code ${device.requestCode}` : ''}<DeviceStatusBadge status={device.status} /></span>
      {/* Unnamed devices go by the requester's name, so this line gives only what the title doesn't. */}
      <span className="block">{device.name && device.requesterName ? `Requested by ${device.requesterName}${device.requesterNote ? ` — ${device.requesterNote}` : ''}` : device.requesterNote ?? `First seen ${istDateTime(device.createdAt)}`}</span>
    </>}
    foot={device.status !== 'revoked' && <>
      {approved && <Button icon={LogOut} disabled={!!busy} busy={busy === 'signout'} onClick={() => void run('signout', async () => { const { sessionsEnded } = await signOutDevice(device.id); onDone(`${sessionsEnded} session${sessionsEnded === 1 ? '' : 's'} ended on ${deviceName(device)}.`) })}>Sign out device</Button>}
      <Button kind="reject" icon={Ban} disabled={!!busy} onClick={() => setConfirmRevoke(true)}>{device.status === 'pending' ? 'Reject request' : 'Revoke device'}</Button>
    </>}>
        <PersistentMessage scope={`developer-device-${device.id}-error`} text={error} onDismiss={() => setError('')} className="rounded-xl bg-danger-soft p-3 text-body text-danger-ink" />

        {device.status === 'changed' && <Section title="What changed since approval">
          <Changes label="What changed" items={device.changes.map((change) => ({ name: <>{change.locking && <Lock size={12} className="mr-1.5 inline text-todo-ink" aria-label="Locks the device" />}{change.label}</>, before: change.from || '—', after: change.to }))} />
          <p className="m-0 text-small text-muted">Only the locked items send a device back. Re-approve if this is the same computer (a new graphics driver, a CPU upgrade); revoke it if not.</p>
        </Section>}

        <Section title={approved ? 'Name' : verb}>
          <label className="grid gap-1.5"><span className={tw('field-label')}>Device name</span><input className={fieldClass} maxLength={60} placeholder="e.g. PPC desk 2" value={name} onChange={(event) => setName(event.target.value)} /></label>
          {approved
            ? <div className="flex justify-end"><SaveButton busy={busy === 'rename'} saved={saved === 'rename'} disabled={!name.trim() || name === device.name} label="Rename" onClick={() => void run('rename', () => renameDevice(device.id, name))} /></div>
            : <>
              <span className={tw('field-label')}>Accounts that may sign in here</span>
              <AccountTicks accounts={overview.accounts} selected={accounts} onChange={setAccounts} selfId={profile?.user.id} seen={device.seenAccountIds} />
              <div className="flex justify-end"><button type="button" className={tw('button button-primary')} disabled={!!busy || !name.trim()} onClick={() => void run('approve', () => approveDevice(device.id, name, accounts), `${name.trim()} approved${accounts.length ? '' : ' (no accounts yet)'}.`)}><BusyIcon busy={busy === 'approve'} icon={ShieldCheck} />{busy === 'approve' ? 'Saving…' : verb}</button></div>
            </>}
        </Section>

        {approved && <Section title="Accounts on this device" aside={<span className={tw('count-chip')}>{accounts.length}</span>}>
          <AccountTicks accounts={overview.accounts} selected={accounts} onChange={setAccounts} selfId={profile?.user.id} seen={device.seenAccountIds} />
          <div className="flex justify-end"><SaveButton busy={busy === 'accounts'} saved={saved === 'accounts'} disabled={!dirtyAccounts} onClick={() => void run('accounts', () => setDeviceAccounts(device.id, accounts))} /></div>
          <p className="m-0 text-small text-muted">An account taken off is signed out on this device at once.</p>
        </Section>}

        <Section title="Fingerprint">
          <Facts items={[
            ...FINGERPRINT_KEYS.map((key) => [<>{FINGERPRINT_LABELS[key]}{LOCKING.has(key) && <Lock size={12} className="ml-1.5 inline" aria-label="Locks the device" />}</>, device.fingerprint[key]] as const),
            ['IP first / last', `${device.firstIp ?? '—'} / ${device.lastIp ?? '—'}`],
            ['Approved', device.approvedAt && `${istDateTime(device.approvedAt)}${device.approvedBy ? ` by ${device.approvedBy}` : ' on the server'}`],
            ['Last sign-in', istDateTime(device.lastSignInAt)],
          ]} />
        </Section>

        <Section title="Recent activity">
          {activity === null ? <p className="m-0 text-small text-muted">Loading…</p> : activity.length ? <ul className="m-0 grid list-none gap-1.5 p-0">{activity.map((row) => <li key={row.id} className="flex flex-wrap items-baseline gap-x-2 text-small">
            <StatusBadge tone={EVENT_LABEL[row.type]?.tone ?? 'neutral'}>{EVENT_LABEL[row.type]?.label ?? row.type}</StatusBadge>
            <span className="text-ink">{row.user?.loginId ?? row.loginId}</span><span className="text-muted">{eventSummary(row)}</span><span className="ml-auto text-muted">{istDateTime(row.at)}</span>
          </li>)}</ul> : <p className="m-0 text-small text-muted">Nothing recorded yet.</p>}
        </Section>
  </DetailsDrawer>
    {confirmRevoke && <ConfirmRevoke device={device} busy={busy === 'revoke'} onClose={() => setConfirmRevoke(false)} onConfirm={() => void run('revoke', () => revokeDevice(device.id), `${deviceName(device)} revoked. Its sessions have ended.`)} />}
  </>
}

function ConfirmRevoke({ device, busy, onClose, onConfirm }: { device: DeviceRow; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  return <Window id="revoke" question="problem" title={device.status === 'pending' ? 'Reject this request?' : `Revoke ${deviceName(device)}?`} busy={busy} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="delete" icon={Ban} busy={busy} busyLabel="Revoking…" onClick={onConfirm}>{device.status === 'pending' ? 'Reject' : 'Revoke'}</Button></>}>
    <p>The browser is refused from now on and anyone signed in on it is signed out. It can't ask again; you can approve it again from the Revoked tab.</p>
  </Window>
}

/** After Watch mode: every seen device with the accounts that used it, named and approved in one go. */
function ApproveSeenDialog({ overview, onClose, onDone }: { overview: Overview; onClose: () => void; onDone: (next: Overview, count: number) => void }) {
  const nameOf = new Map(overview.accounts.map((account) => [account.id, account.loginId]))
  const seen = overview.devices.filter((device) => device.status === 'seen')
  const [items, setItems] = useState(() => seen.map((device) => ({ deviceId: device.id, include: true, name: `${device.summary} · ${device.seenAccountIds.map((id) => nameOf.get(id)).join(', ')}`.slice(0, 60), accountIds: device.seenAccountIds })))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const chosen = items.filter((item) => item.include)
  return <Window id="approve-seen" size="l" title="Approve devices as seen" line="Each device is approved for the accounts that signed in on it. Name them so you can tell them apart later." busy={busy} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button>
      <Button kind="approve" disabled={!chosen.length || chosen.some((item) => !item.name.trim())} busy={busy} busyLabel="Approving…" onClick={async () => {
        setBusy(true); setError('')
        try { onDone(await approveSeen(chosen.map(({ deviceId, name, accountIds }) => ({ deviceId, name, accountIds }))), chosen.length) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not approve.') } finally { setBusy(false) }
      }}>{`Approve ${chosen.length}`}</Button></>}>
    <ul className="pn-rows">{items.map((item, index) => {
      const device = seen.find((row) => row.id === item.deviceId)!
      return <li key={item.deviceId}><div className="grid gap-2">
        <Check checked={item.include} onChange={(event) => setItems((list) => list.map((entry, at) => at === index ? { ...entry, include: event.target.checked } : entry))} line={`${device.lastIp ?? 'no IP'} · last seen ${istDateTime(device.lastSeenAt)} · for ${item.accountIds.map((id) => nameOf.get(id)).join(', ')}`}><b>{device.summary}</b></Check>
        <input className={`${fieldClass} ml-7 !w-auto`} maxLength={60} aria-label="Device name" value={item.name} disabled={!item.include} onChange={(event) => setItems((list) => list.map((entry, at) => at === index ? { ...entry, name: event.target.value } : entry))} />
      </div></li>
    })}</ul>
    <PersistentMessage scope="developer-device-approval-error" text={error} onDismiss={() => setError('')} />
  </Window>
}
