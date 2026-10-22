import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { CircleCheck, RefreshCw, RotateCcw, Stamp, Wrench } from 'lucide-react'
import { dayLabel, istToday } from '../../domain/days'
import { confirmOutcome, DEFECTS, isBackward, pcs, pieces, RETURN_TAB_LABEL, RETURN_TABS, REORDER_STEPS, reorderProgress, returnBoard, type ReturnItem, type ReturnTab, type ReworkItem } from '../../domain/quality'
import { reworkStage } from '../../domain/receiving'
import type { Machine, ReturnStatus } from '../../domain/types'
import { orderLabel } from '../../domain/orders'
import { confirmReturn, QualityRequestError, setReworkDates, setReworkStatus, startReorder } from '../../lib/quality-api'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ListHeader } from '../../shared/components/ListHeader'
import { FilePreviewDialog, PageHeading, SearchBox, StatCard } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { useDemo } from '../../state/store'
import { ClosedCard, ConfirmCard, ReorderCard, ReworkCard, type CardContext, type Photo } from './ReturnCard'
import { ConfirmReturnDialog, ReworkDatesDialog, ReworkReasonDialog } from './ReturnDialogs'

const TAB_ICON = { confirm: Stamp, rework: Wrench, reorder: RotateCcw, closed: CircleCheck } as const
const EMPTY: Record<ReturnTab, string> = {
  confirm: 'Nothing to confirm',
  rework: 'No pieces at a vendor for rework',
  reorder: 'No re-orders open',
  closed: 'No closed returns yet',
}

/** The vendor a card names: a re-order has none until its new vendor is chosen. */
const vendorOf = (item: ReturnItem) => item.kind === 'rework' ? item.batch.vendorCode : item.kind === 'reorder' ? item.flow?.winningVendorCode : item.lot.vendorCode
/** Every PO a card shows: a re-order shows its new order's and the ones its pieces were rejected on. */
const posOf = (item: ReturnItem) => item.kind === 'rework' ? [item.batch.poNumber] : item.kind === 'reorder' ? [item.flow?.poNumber, ...item.lots.map((lot) => lot.poNumber)] : [item.lot.poNumber]
const defectsOf = (item: ReturnItem) => {
  if (item.kind === 'rework') return item.lot?.verdict?.findings.rework?.defects ?? []
  if (item.kind === 'reorder') return item.lots.flatMap((lot) => lot.verdict?.findings.reject?.defects ?? [])
  const findings = item.lot.verdict?.findings
  return [...findings?.rework?.defects ?? [], ...findings?.reject?.defects ?? []]
}
const REORDER_STATES = [...REORDER_STEPS, 'Ready to start', 'Waiting']
/** Rework is At vendor, Delayed (past the day it is due back) or Received; a re-order is its step. */
const statusOf = (item: ReturnItem, today: string) => item.kind === 'rework' ? reworkStage(item.batch, today)
  : item.kind === 'reorder' ? item.flow ? REORDER_STEPS[reorderProgress(item.flow, today).step] : item.startable ? 'Ready to start' : 'Waiting'
  : null

/** Filters for the open tab: machine, assembly, vendor and defect everywhere, status where a tab has steps. */
const returnFilterFields = (tab: ReturnTab, machines: Machine[], vendorName: (code?: string) => string, today: string): FilterField<ReturnItem>[] => [
  { key: 'machine', label: 'Order', values: (item) => item.part.machineCode, format: (code) => `${orderLabel(code)} · ${machines.find((machine) => machine.code === code)?.name ?? ''}` },
  { key: 'assembly', label: 'Assembly', values: (item) => `${orderLabel(item.part.machineCode)} · ${item.part.assemblyName}` },
  { key: 'vendor', label: 'Vendor', values: vendorOf, format: vendorName },
  { key: 'defect', label: 'Defect', values: defectsOf, order: DEFECTS },
  { key: 'status', label: 'Status', values: (item) => statusOf(item, today), order: tab === 'rework' ? ['At vendor', 'Delayed', 'Received'] : REORDER_STATES, hidden: tab === 'confirm' || tab === 'closed' },
]

/**
 * PPC's follow-up on Quality's returns across every active machine: confirm verdicts (rework goes back to
 * its vendor and PO, rejects are re-ordered), track rework at the vendor, and see re-orders through.
 */
export function QualityReturnsPage() {
  const { state, refresh, notify, selectMachine } = useDemo()
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab') as ReturnTab | null
  const tab: ReturnTab = requested && RETURN_TABS.includes(requested) ? requested : 'confirm'
  const [search, setSearch] = useState(() => params.get('q') ?? '')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [confirmTarget, setConfirmTarget] = useState<{ key: string; partNo: string } | null>(null)
  const [moving, setMoving] = useState<{ key: string; partNo: string; status: ReturnStatus } | null>(null)
  const [dating, setDating] = useState<{ key: string; partNo: string } | null>(null)
  const [photo, setPhoto] = useState<Photo | null>(null)
  const today = istToday()

  const machines = useMemo(() => state.machines.filter((machine) => machine.status === 'Active'), [state.machines])
  const board = useMemo(() => {
    const active = new Set(machines.map((machine) => machine.code))
    return returnBoard(state.parts.filter((part) => active.has(part.machineCode)), today)
  }, [state.parts, machines, today])
  // Open dialogs read their return from the board, so after a reload (a refused save, or the background sync)
  // they show it as it is now and a retry sends its latest revision. A return that left its stage closes its dialog.
  const confirming = confirmTarget && board.confirm.find((item) => item.key === confirmTarget.key)
  const movingBack = moving && board.rework.find((item) => item.key === moving.key && isBackward(item.batch.status, moving.status))
  const datingItem = dating && board.rework.find((item) => item.key === dating.key && item.batch.status !== 'Received')
  const changed = (confirmTarget && !confirming ? confirmTarget.partNo : '') || (moving && !movingBack ? moving.partNo : '') || (dating && !datingItem ? dating.partNo : '')
  useEffect(() => {
    if (!changed) return
    setConfirmTarget(null); setMoving(null); setDating(null)
    notify('error', `${changed} changed in the meantime, so the dialog closed. The page shows where it stands now.`)
  }, [changed])
  const vendorName = (code?: string) => code ? state.vendors.find((vendor) => vendor.code === code)?.name ?? code : 'the vendor'
  const items: ReturnItem[] = board[tab]
  const query = search.trim().toLowerCase()
  const searched = useMemo(() => items.filter((item) => !query || `${item.part.partNo} ${item.part.partName} ${item.part.machineCode} ${item.part.assemblyName} ${vendorOf(item) ? vendorName(vendorOf(item)) : ''} ${posOf(item).filter(Boolean).join(' ')}`.toLowerCase().includes(query)), [items, query, state.vendors])
  const fields = useMemo(() => returnFilterFields(tab, machines, vendorName, today), [tab, machines, state.vendors, today])
  const filters = useListFilters(fields, searched)
  const visible = filters.apply(searched)
  const shownMachines = new Set(visible.map((item) => item.part.machineCode)).size

  const returned = board.confirm.reduce((sum, item) => sum + (item.lot.verdict ? item.lot.verdict.counts.rework + item.lot.verdict.counts.reject : 0), 0)
  const reworkPieces = (received: boolean) => board.rework.filter((item) => (item.batch.status === 'Received') === received).reduce((sum, item) => sum + item.batch.qty, 0)
  const atVendor = reworkPieces(false), backWithQuality = reworkPieces(true)
  const toReplace = board.reorder.reduce((sum, item) => sum + item.qty, 0)

  const choose = (next: ReturnTab) => setParams((current) => {
    const copy = new URLSearchParams(current)
    copy.set('tab', next)
    return copy
  }, { replace: true })
  const reload = () => refresh().catch(() => undefined)
  // Another PPC user (or Quality) changed the part: show the current state.
  const stale = (failure: unknown) => { if (failure instanceof QualityRequestError && failure.status === 409) void reload() }
  const run = async (key: string, action: () => Promise<unknown>, done: string) => {
    if (busyKey) return
    setBusyKey(key)
    try {
      await action()
      await reload()
      notify('success', done)
    } catch (failure) {
      notify('error', failure instanceof Error ? failure.message : 'Could not save this change.')
      stale(failure)
    } finally { setBusyKey(null) }
  }

  const ctx: CardContext = {
    vendorName,
    machineName: (code) => state.machines.find((machine) => machine.code === code)?.name ?? code,
    busyKey,
    onPhoto: setPhoto,
    onOpen: selectMachine,
    today,
  }
  const move = (item: ReworkItem, status: ReturnStatus) => {
    if (isBackward(item.batch.status, status)) { setMoving({ key: item.key, partNo: item.part.partNo, status }); return }
    void run(item.key, () => setReworkStatus(item.part.id, item.batch.id, { qualityRevision: item.part.quality!.revision, status }), `${pcs(item.batch.qty)} of ${item.part.partNo} marked ${status}.`)
  }

  return <>
    <PageHeading eyebrow="PPC / QUALITY / ALL ACTIVE ORDERS" title="Quality returns" aside={<button type="button" className={tw('button button-secondary')} disabled={refreshing} onClick={() => { setRefreshing(true); void reload().finally(() => setRefreshing(false)) }}>
      <RefreshCw size={15} aria-hidden="true" className={refreshing ? 'animate-spin motion-reduce:animate-none' : ''} />Refresh
    </button>} />
    <div className={tw('stat-grid')}>
      <StatCard icon={<Stamp size={19} />} label="To confirm" value={board.confirm.length} detail={`${pieces(returned)} returned by Quality`} tone="purple" animatedPending />
      <StatCard icon={<Wrench size={19} />} label="Rework at vendor" value={board.rework.length} detail={backWithQuality ? `${atVendor} at the vendor · ${backWithQuality} with Quality` : `${pieces(atVendor)} at the vendor`} tone="amber" />
      <StatCard icon={<RotateCcw size={19} />} label="Re-orders open" value={board.reorder.length} detail={`${pieces(toReplace)} to replace`} tone="red" />
      <StatCard icon={<CircleCheck size={19} />} label="Closed" value={board.closed.length} detail="Returns fully followed up" tone="green" />
    </div>

    <section className={tw('surface qr-list')}>
      <ListHeader
        title="Returns"
        count={items.length}
        tabs={<div className={tw('qr-tabs')} role="tablist" aria-label="Return stages">{RETURN_TABS.map((key) => {
          const Icon = TAB_ICON[key]
          return <button key={key} type="button" role="tab" id={`qr-tab-${key}`} aria-selected={tab === key} aria-controls="qr-panel" className={tw('qr-tab')} onClick={() => choose(key)}>
            <Icon size={15} aria-hidden="true" />{RETURN_TAB_LABEL[key]}<span className={tw(`qr-tab-count ${board[key].length ? `qr-tone-${key}` : 'qr-tone-none'}`)}>{board[key].length}</span>
          </button>
        })}</div>}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, vendor or PO" />}
        filters={filters}
        meta={<span><b>{visible.length}</b> of {items.length} · {shownMachines} {shownMachines === 1 ? 'order' : 'orders'}</span>}
      />
    </section>

    {visible.length
      ? <div id="qr-panel" role="tabpanel" aria-labelledby={`qr-tab-${tab}`} className={tw('qr-grid')}>{visible.map((item) =>
        item.kind === 'confirm' ? <ConfirmCard key={item.key} item={item} ctx={ctx} onConfirm={() => setConfirmTarget({ key: item.key, partNo: item.part.partNo })} />
          : item.kind === 'rework' ? <ReworkCard key={item.key} item={item} ctx={ctx} onMove={(status) => move(item, status)} onDates={() => setDating({ key: item.key, partNo: item.part.partNo })} />
          : item.kind === 'reorder' ? <ReorderCard key={item.key} item={item} ctx={ctx} onStart={() => void run(item.key, () => startReorder(item.part.id, { qualityRevision: item.part.quality!.revision, revision: item.part.revision ?? 0 }), `Re-order started for ${pieces(item.startable)} of ${item.part.partNo}.`)} />
          : <ClosedCard key={item.key} item={item} ctx={ctx} />)}
      </div>
      : <div id="qr-panel" role="tabpanel" aria-labelledby={`qr-tab-${tab}`} className={tw('qr-empty')}>{items.length
        ? <span>No returns match. <button type="button" className={tw('text-link')} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></span>
        : <><CircleCheck size={30} aria-hidden="true" /><strong>{EMPTY[tab]}</strong></>}</div>}

    {confirming && <ConfirmReturnDialog item={confirming} outcome={confirmOutcome(confirming.part, confirming.lot, vendorName)} onClose={() => setConfirmTarget(null)} onConfirm={async (expectedDate) => {
      const { part, lot } = confirming
      try { await confirmReturn(part.id, lot.id, part.quality!.revision, expectedDate) } catch (failure) { stale(failure); throw failure }
      // Saved: the lot leaves To confirm, which is no change to report.
      setConfirmTarget(null)
      await reload()
      notify('success', `Round ${lot.round} of ${part.partNo} confirmed. No email was sent.`)
    }} />}
    {moving && movingBack && <ReworkReasonDialog item={movingBack} status={moving.status} onClose={() => setMoving(null)} onSubmit={async (reason) => {
      const item = movingBack, { status } = moving
      try { await setReworkStatus(item.part.id, item.batch.id, { qualityRevision: item.part.quality!.revision, status, reason }) } catch (failure) { stale(failure); throw failure }
      setMoving(null)
      await reload()
      notify('success', `${pcs(item.batch.qty)} of ${item.part.partNo} moved back to ${status}.`)
    }} />}
    {dating && datingItem && <ReworkDatesDialog item={datingItem} onClose={() => setDating(null)} onSubmit={async (dates) => {
      const item = datingItem
      try { await setReworkDates(item.part.id, item.batch.id, { qualityRevision: item.part.quality!.revision, ...dates }) } catch (failure) { stale(failure); throw failure }
      setDating(null)
      await reload()
      notify('success', dates.revisedDate
        ? `${pcs(item.batch.qty)} of ${item.part.partNo} now due back ${dayLabel(dates.revisedDate)}.`
        : `${pcs(item.batch.qty)} of ${item.part.partNo} expected back ${dayLabel(dates.expectedDate!)}.`)
    }} />}
    {photo && <FilePreviewDialog attachment={{ name: photo.name, type: 'IMAGE' }} url={photo.url} downloadable={false} kind={{ kicker: 'INSPECTION PHOTO', label: 'Inspection photo' }} onClose={() => setPhoto(null)} />}
  </>
}
