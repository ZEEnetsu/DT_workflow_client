import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { I } from '../../shared/ui/icons'
import { dayLabel, daysBetween, istToday, validDay } from '../../domain/days'
import { confirmOutcome, DEFECTS, isBackward, pcs, pieces, RETURN_TAB_LABEL, RETURN_TABS, REORDER_STEPS, reorderProgress, returnBoard, VERDICT_KEYS, VERDICT_LABEL, type ClosedItem, type ConfirmItem, type ReorderItem, type ReturnItem, type ReturnTab, type ReworkItem } from '../../domain/quality'
import { reworkDue, reworkStage } from '../../domain/receiving'
import type { InspectionLot, Machine, ReturnStatus } from '../../domain/types'
import { orderLabel } from '../../domain/orders'
import { confirmReturn, QualityRequestError, setReworkDates, setReworkStatus, startReorder } from '../../lib/quality-api'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { FilePreviewDialog, shortDate } from '../../shared/components/ui'
import { StatusLine } from '../../shared/frame/page-frame'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { useDemo } from '../../state/store'
import { followUp, reorderState, ReturnDetails, reworkState, type CardContext, type Photo } from './ReturnDetails'
import { ConfirmReturnDialog, ReworkDatesDialog, ReworkReasonDialog } from './ReturnDialogs'
import { DueChip } from './stage-ui'
import { CountTabs } from '../../shared/ui/CountTabs'
import { PartCell } from '../../shared/ui/PartCell'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { useSideButton } from '../../shared/ui/SidePanel'
import { Nil, Status, type Signal } from '../../shared/ui/Status'

/** The number is loud where PPC has to act. */
const TAB_SIGNAL: Partial<Record<ReturnTab, Signal>> = { confirm: 'todo', reorder: 'todo' }
const EMPTY: Record<ReturnTab, string> = {
  confirm: 'Nothing to confirm',
  rework: 'No pieces at a vendor for rework',
  reorder: 'No re-orders open',
  closed: 'No closed returns yet',
}
const EMPTY_TEXT: Partial<Record<ReturnTab, string>> = {
  confirm: 'When Quality sends pieces back, they wait here for you.',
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

/** Quality's counts in a few words, e.g. "1 OK, 1 rework, 1 reject"; counts of 0 are left out. */
const verdictWords = (lot: InspectionLot) => lot.verdict ? VERDICT_KEYS.filter((key) => lot.verdict!.counts[key] > 0).map((key) => `${lot.verdict!.counts[key]} ${key === 'ok' ? 'OK' : VERDICT_LABEL[key].toLowerCase()}`).join(', ') : ''
const lines = (top: ReactNode, below?: ReactNode) => <>{top || <Nil />}{below && <small>{below}</small>}</>

/** The columns of a tab after Part and Order: what the row says about this kind of return. */
interface Column { head: string; num?: boolean; wrap?: boolean; cell: (item: ReturnItem) => ReactNode; /** What the column sorts by. */ sort: (item: ReturnItem) => string | number | undefined }
const columnsFor = (tab: ReturnTab, vendorName: (code?: string) => string, today: string): Column[] => {
  const vendor = (code: string | undefined, po: string | undefined, none = 'Not chosen yet') => lines(code ? vendorName(code) : <span className="text-muted">{none}</span>, po)
  if (tab === 'confirm') {
    const of = (item: ReturnItem) => item as ConfirmItem
    return [
      { head: 'Vendor', cell: (item) => vendor(of(item).lot.vendorCode, of(item).lot.poNumber), sort: (item) => of(item).lot.vendorCode && vendorName(of(item).lot.vendorCode) },
      { head: 'Round', cell: (item) => lines(`Round ${of(item).lot.round}`, of(item).lot.source), sort: (item) => of(item).lot.round },
      { head: 'Pieces', num: true, cell: (item) => of(item).lot.qty, sort: (item) => of(item).lot.qty },
      { head: 'Quality found', cell: (item) => lines(verdictWords(of(item).lot), of(item).lot.verdict && `by ${of(item).lot.verdict!.by}, ${shortDate(of(item).lot.verdict!.at)}`), sort: (item) => verdictWords(of(item).lot) },
      { head: 'Defects', wrap: true, cell: (item) => defectsOf(item).join(', ') || <Nil />, sort: (item) => defectsOf(item).join(', ') },
      { head: 'Received', cell: (item) => <span className="tabular-nums">{shortDate(of(item).lot.deliveredAt)}</span>, sort: (item) => of(item).lot.deliveredAt },
    ]
  }
  if (tab === 'rework') {
    const of = (item: ReturnItem) => item as ReworkItem
    return [
      { head: 'Vendor', cell: (item) => of(item).batch.inHouse ? lines('In-house', of(item).batch.remake ? 'Machine again' : 'Shop floor') : vendor(of(item).batch.vendorCode, of(item).batch.poNumber), sort: (item) => of(item).batch.inHouse ? 'In-house' : of(item).batch.vendorCode && vendorName(of(item).batch.vendorCode) },
      { head: 'Return', cell: (item) => lines(of(item).batch.remake ? 'Remake' : 'Rework', of(item).lot && `from round ${of(item).lot!.round}`), sort: (item) => of(item).batch.remake ? 'Remake' : 'Rework' },
      { head: 'Pieces', num: true, cell: (item) => of(item).batch.qty, sort: (item) => of(item).batch.qty },
      { head: 'Status', sort: (item) => reworkState(of(item).batch, today).label, cell: (item) => { const { batch, returnLot } = of(item); const state = reworkState(batch, today); return <Status signal={state.signal} note={batch.status === 'Received' && returnLot ? `With Quality as round ${returnLot.round}` : undefined}>{state.label}</Status> } },
      { head: 'Expected back', sort: (item) => validDay(of(item).batch.revisedDate) ?? validDay(of(item).batch.expectedDate), cell: (item) => {
        const { batch } = of(item)
        const expected = validDay(batch.expectedDate), revised = validDay(batch.revisedDate), due = reworkDue(batch)
        if (!expected) return batch.status === 'Received' ? <Nil /> : <span className="ui-ask">Not set</span>
        return <span className="inline-flex flex-wrap items-center gap-x-2"><span className="tabular-nums">{dayLabel(revised ?? expected)}</span>{due && batch.status !== 'Received' && <DueChip days={daysBetween(today, due)} />}{revised && <small>was {dayLabel(expected)}</small>}</span>
      } },
      { head: 'Since', cell: (item) => lines(<span className="tabular-nums">{shortDate(of(item).batch.statusAt)}</span>, `by ${of(item).batch.confirmedBy}`), sort: (item) => of(item).batch.statusAt },
    ]
  }
  if (tab === 'reorder') {
    const of = (item: ReturnItem) => item as ReorderItem
    return [
      { head: 'Vendor', cell: (item) => vendor(of(item).flow?.winningVendorCode, of(item).flow?.poNumber), sort: (item) => of(item).flow?.winningVendorCode && vendorName(of(item).flow?.winningVendorCode) },
      { head: 'Status', cell: (item) => { const state = reorderState(of(item), today); return <Status signal={state.signal}>{state.label}</Status> }, sort: (item) => reorderState(of(item), today).label },
      { head: 'Pieces', num: true, cell: (item) => of(item).qty, sort: (item) => of(item).qty },
      { head: 'Waiting', sort: (item) => of(item).startable || undefined, cell: (item) => { const { backlog, startable } = of(item); const short = startable - backlog; return [backlog > 0 && `${pieces(backlog)} to re-order`, short > 0 && `${pieces(short)} short`].filter(Boolean).join(', ') || <Nil /> } },
      { head: 'Rejected', wrap: true, cell: (item) => of(item).lots.map((lot) => `Round ${lot.round}${lot.poNumber ? ` on ${lot.poNumber}` : ''}`).join(', ') || <Nil />, sort: (item) => of(item).lots.length || undefined },
    ]
  }
  const of = (item: ReturnItem) => item as ClosedItem
  return [
    { head: 'Vendor', cell: (item) => vendor(of(item).lot.vendorCode, of(item).lot.poNumber), sort: (item) => of(item).lot.vendorCode && vendorName(of(item).lot.vendorCode) },
    { head: 'Round', cell: (item) => lines(`Round ${of(item).lot.round}`, of(item).lot.source), sort: (item) => of(item).lot.round },
    { head: 'Pieces', num: true, cell: (item) => of(item).lot.qty, sort: (item) => of(item).lot.qty },
    { head: 'Quality found', cell: (item) => verdictWords(of(item).lot) || <Nil />, sort: (item) => verdictWords(of(item).lot) },
    { head: 'Follow-up', wrap: true, cell: (item) => followUp(of(item), vendorName).map((line) => line.text).join('; ') || <Nil />, sort: (item) => followUp(of(item), vendorName).map((line) => line.text).join('; ') },
    { head: 'Confirmed', cell: (item) => lines(<span className="tabular-nums">{shortDate(of(item).lot.finalizedAt)}</span>, `by ${of(item).lot.finalizedBy ?? 'PPC'}`), sort: (item) => of(item).lot.finalizedAt },
  ]
}

/**
 * PPC's follow-up on Quality's returns across every active order: confirm verdicts (rework goes back to its vendor
 * and PO, rejects are re-ordered), track rework at the vendor, and see re-orders through. One row for each return; a
 * press on it shows everything about it on the right.
 */
export function QualityReturnsPage() {
  const { state, refresh, notify, selectMachine, loadedAt } = useDemo()
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab') as ReturnTab | null
  const tab: ReturnTab = requested && RETURN_TABS.includes(requested) ? requested : 'confirm'
  const [search, setSearch] = useState(() => params.get('q') ?? '')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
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
  const machineName = (code: string) => state.machines.find((machine) => machine.code === code)?.name ?? code
  const items: ReturnItem[] = board[tab]
  const query = search.trim().toLowerCase()
  const searched = useMemo(() => items.filter((item) => !query || `${item.part.partNo} ${item.part.partName} ${item.part.machineCode} ${orderLabel(item.part.machineCode)} ${item.part.assemblyName} ${vendorOf(item) ? vendorName(vendorOf(item)) : ''} ${posOf(item).filter(Boolean).join(' ')}`.toLowerCase().includes(query)), [items, query, state.vendors])
  const fields = useMemo(() => returnFilterFields(tab, machines, vendorName, today), [tab, machines, state.vendors, today])
  const filters = useListFilters(fields, searched)
  const columns = columnsFor(tab, vendorName, today)
  // Every column sorts; a tab's columns differ, so the order goes back to normal on another tab.
  const sort = useSheetSort<ReturnItem>({
    part: { value: (item) => item.part.partNo },
    order: { value: (item) => orderLabel(item.part.machineCode) },
    ...Object.fromEntries(columns.map((column) => [column.head, { value: column.sort }])),
  })
  useOnChange([tab], () => sort.set('', null))
  const visible = sort.apply(filters.apply(searched))
  const shownMachines = new Set(visible.map((item) => item.part.machineCode)).size
  // The details follow the board, so they show the return as it is now; one that left this tab closes them.
  const openItem = items.find((item) => item.key === opened)
  const lastOpen = useRef(opened)
  if (opened) lastOpen.current = opened
  useOnChange([tab], () => setOpened(null))
  useSideButton('return details', visible.length ? () => setOpened((visible.find((item) => item.key === lastOpen.current) ?? visible[0]).key) : undefined)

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

  const ctx: CardContext = { vendorName, machineName, busyKey, onPhoto: setPhoto, onOpen: selectMachine, today }
  const move = (item: ReworkItem, status: ReturnStatus) => {
    if (isBackward(item.batch.status, status)) { setMoving({ key: item.key, partNo: item.part.partNo, status }); return }
    void run(item.key, () => setReworkStatus(item.part.id, item.batch.id, { qualityRevision: item.part.quality!.revision, status }), `${pcs(item.batch.qty)} of ${item.part.partNo} marked ${status}.`)
  }
  const confirm = (item: ConfirmItem) => setConfirmTarget({ key: item.key, partNo: item.part.partNo })
  const date = (item: ReworkItem) => setDating({ key: item.key, partNo: item.part.partNo })
  const start = (item: ReorderItem) => void run(item.key, () => startReorder(item.part.id, { qualityRevision: item.part.quality!.revision, revision: item.part.revision ?? 0 }), `Re-order started for ${pieces(item.startable)} of ${item.part.partNo}.`)
  /** The one thing to do now, in the row; everything else is in the details. */
  const rowAction = (item: ReturnItem) => {
    const stop = (action: () => void) => (event: { stopPropagation: () => void }) => { event.stopPropagation(); action() }
    if (item.kind === 'confirm') return <button type="button" className="ui-link" disabled={!!busyKey} aria-label={`Confirm verdict of ${item.part.partNo} round ${item.lot.round}`} onClick={stop(() => confirm(item))}>Confirm</button>
    if (item.kind === 'rework' && item.batch.status !== 'Received' && !validDay(item.batch.expectedDate)) return <button type="button" className="ui-link" disabled={!!busyKey} aria-label={`Set expected return date of ${item.part.partNo}`} onClick={stop(() => date(item))}>Set date</button>
    if (item.kind === 'reorder' && item.startable > 0) return <button type="button" className="ui-link" disabled={!!busyKey} aria-busy={busyKey === item.key || undefined} aria-label={`Start re-order of ${item.part.partNo} (${item.startable})`} onClick={stop(() => start(item))}>{busyKey === item.key ? 'Starting…' : `Start re-order (${item.startable})`}</button>
    return <button type="button" className="ui-link" aria-label={`Open ${item.part.partNo} return`} onClick={stop(() => setOpened(item.key))}>Open</button>
  }

  return <>
    <SheetPage
      title="Quality returns"
      line={`${pieces(returned)} returned by Quality · ${pieces(atVendor)} out for rework${backWithQuality ? `, ${backWithQuality} with Quality` : ''} · ${pieces(toReplace)} to replace`}
      tabs={<CountTabs label="Return stages" value={tab} onChange={choose} tabs={RETURN_TABS.map((key) => ({ key, label: RETURN_TAB_LABEL[key], count: board[key].length, signal: TAB_SIGNAL[key] }))} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search part, vendor or PO' }}
      filters={filters}
      download={{ name: `Quality returns ${RETURN_TAB_LABEL[tab]}` }}
      more={[{ label: 'Refresh', icon: I.turn, onSelect: () => void reload() }]}
      loadedAt={loadedAt}
    >
      <SheetTable list width={1180} aria-label={RETURN_TAB_LABEL[tab]} state={!visible.length && <SheetState noun="returns" filtered={items.length > 0} onShowAll={() => { setSearch(''); filters.clear() }} title={EMPTY[tab]}>{EMPTY_TEXT[tab]}</SheetState>}>
        <thead><tr>
          <SortHead sort={sort} name="part" label="Part" className="ui-part-col" columns={['Part no.', 'Preview', 'Part name']} />
          <SortHead sort={sort} name="order" label="Order" columns={['Order', 'Assembly']} />
          {columns.map((column) => <SortHead key={column.head} sort={sort} name={column.head} label={column.head} className={column.num ? 'ui-num' : undefined} />)}
          <th className="ui-go" data-export="skip"><span className="sr-only">Action</span></th>
        </tr></thead>
        <tbody>{visible.map((item) => <tr key={item.key} data-open="" data-selected={opened === item.key || undefined} onClick={() => setOpened(item.key)}>
          <td className="ui-part-col"><PartCell part={item.part} onOpen={() => setOpened(item.key)} /></td>
          <td title={machineName(item.part.machineCode)}><span data-export-part="Order">{orderLabel(item.part.machineCode)}</span><small data-export-part="Assembly">{item.part.assemblyName}</small></td>
          {columns.map((column) => <td key={column.head} className={column.num ? 'ui-num' : column.wrap ? 'min-w-[180px] max-w-[320px] whitespace-normal' : undefined}>{column.cell(item)}</td>)}
          <td className="ui-go" data-export="skip">{rowAction(item)}</td>
        </tr>)}</tbody>
      </SheetTable>
    </SheetPage>
    <StatusLine><p className="ui-foot" role="status">{visible.length === items.length ? '' : `${visible.length} of `}{items.length} {items.length === 1 ? 'return' : 'returns'}{visible.length > 0 && ` · ${shownMachines} ${shownMachines === 1 ? 'order' : 'orders'}`}</p></StatusLine>
    {openItem && <ReturnDetails key={openItem.key} item={openItem} ctx={ctx} onClose={() => setOpened(null)}
      onConfirm={() => openItem.kind === 'confirm' && confirm(openItem)}
      onMove={(status) => openItem.kind === 'rework' && move(openItem, status)}
      onDates={() => openItem.kind === 'rework' && date(openItem)}
      onStart={() => openItem.kind === 'reorder' && start(openItem)} />}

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
    {photo && <FilePreviewDialog attachment={{ name: photo.name, type: 'IMAGE' }} url={photo.url} downloadable={false} label="Inspection photo" onClose={() => setPhoto(null)} />}
  </>
}
