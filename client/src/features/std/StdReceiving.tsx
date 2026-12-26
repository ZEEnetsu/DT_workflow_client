import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { daysBetween, dayLabel, dayYearLabel } from '../../domain/days'
import { dayIssue, LIMITS, reasonIssue } from '../../domain/input-rules'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { CountTabs } from '../../shared/ui/CountTabs'
import { DateInput } from '../../shared/ui/DateInput'
import { Facts, Section } from '../../shared/ui/Details'
import { Field, Quantity } from '../../shared/ui/Field'
import { StatusLine } from '../../shared/frame/page-frame'
import { StatusBadge } from '../../shared/components/ui'
import { I } from '../../shared/ui/icons'
import { SheetPage } from '../../shared/ui/SheetPage'
import { GroupRow, SheetState, SheetTable, useFolds } from '../../shared/ui/SheetTable'
import { PanelHead, SidePanel, useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Note, Status, type Signal } from '../../shared/ui/Status'
import { Message } from '../../shared/ui/Message'
import { Changes, Window } from '../../shared/ui/Window'
import { stdAction, type StdLine, type StdShipment } from './std-api'
import { DISPATCH_SIGNAL, daysText, dispatchDueDay, dispatchState, lastShipment, leadLine, plusDays, shippedQty } from './std-lead'
import { StdDelayBadge } from './StdDelayBadge'
import { stdComplete, stdDay, stdDelay, stdDueDay, stdStatus } from './std-flow'
import { DateCell } from './StdCells'
import { useStdDirty, useStdOrder } from './StdOrderScope'
import { byModelNo, StdPartCell, StdPartHead, stdPartLines, stdPartSorts } from './StdPartCell'
import type { PurchaseProps } from './StdPurchase'

type Queue = 'open' | 'undispatched' | 'transit' | 'late' | 'soon' | 'received' | 'all'
const QUEUES: readonly Queue[] = ['open', 'undispatched', 'transit', 'late', 'soon', 'received', 'all']
const QUEUE_LABEL: Record<Queue, string> = { open: 'Open', undispatched: 'Dispatch overdue', transit: 'In transit', late: 'Delayed', soon: 'Due in 3 days', received: 'Received', all: 'All' }
const QUEUE_SIGNAL: Partial<Record<Queue, Signal>> = { undispatched: 'problem', late: 'problem', soon: 'todo' }
const COLUMNS = 15
const poGroupKey = (line: StdLine) => line.poSource === 'manual' ? line.manualPoId ?? line.id : line.poNumber ?? line.id
const poName = (line: StdLine) => line.poNumber || (line.poSource === 'manual' ? 'Off-system · no reference' : '—')
const statusSignal = (line: StdLine): Signal => stdComplete(line) ? 'done' : stdStatus(line) === 'Delayed' ? 'problem' : 'active'
const lastReceipt = (line: StdLine) => (line.receipts ?? []).map((item) => stdDay(item.receivedAt)).filter((day): day is string => !!day).sort().at(-1)
/** "5 days later", "2 days earlier" or "the same day". */
const shift = (days: number) => days === 0 ? 'the same day' : `${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} ${days > 0 ? 'later' : 'earlier'}`

/**
 * Receipt tracking for STD purchase orders: every part with a PO sent, grouped by PO, delayed POs first, with where
 * each part stands before its record. Between the PO and the arrival, the vendor's dispatches can be marked as they
 * are followed up, quantity by quantity; a dispatch day gone by with nothing dispatched is flagged. A new due date is
 * picked in the Revised date cell and saved with the others from the foot of the sheet, with one reason; each
 * dispatch and each arrival is recorded through its own small window.
 */
export function StdReceiving({ data, busy, act }: PurchaseProps) {
  const { code } = useStdOrder()
  const [queue, setQueue] = useState<Queue>('open')
  const [search, setSearch] = useState('')
  const [arrival, setArrival] = useState<string | null>(null)
  const [dispatching, setDispatching] = useState<string | null>(null)
  const [unmarking, setUnmarking] = useState<{ line: string; shipment: StdShipment } | null>(null)
  const [dates, setDates] = useState<Record<string, string>>({})
  const [reviewing, setReviewing] = useState(false)
  const [openLine, setOpenLine] = useState<string | null>(null)
  const beside = useDetailsBeside()
  const today = stdDay(new Date().toISOString())!
  const soonEnd = plusDays(today, 3)
  const lines = data.lines.filter((line) => !!line.poSentAt)
  const active = data.order.status === 'Active'
  const vendorName = (vendorCode?: string) => data.vendors.find((vendor) => vendor.code === vendorCode)?.name ?? vendorCode ?? '—'
  const fields = useMemo<FilterField<StdLine>[]>(() => [
    { key: 'vendor', label: 'Vendor', values: (line) => line.chosenVendorCode, format: vendorName },
    { key: 'status', label: 'Status', values: stdStatus, order: ['Ordered', 'Delayed', 'Received'] },
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
  ], [data.vendors])
  // Every column sorts. Sorted, the sheet is one list without PO headings: each part names its PO under its status.
  const sort = useSheetSort<StdLine>({
    ...stdPartSorts<StdLine>(),
    status: { value: (line) => stdStatus(line), order: ['Delayed', 'Ordered', 'Received'] },
    dispatch: { value: (line) => dispatchDueDay(line) },
    dispatched: { value: (line) => shippedQty(line) || undefined },
    dispatchAction: { value: (line) => line.orderQty - shippedQty(line) > 0 && !stdComplete(line) ? 'Mark dispatched' : shippedQty(line) >= line.orderQty ? 'All dispatched' : undefined },
    expected: { value: (line) => stdDay(line.expectedAt) },
    revised: { value: (line) => line.revisedExpectedAt ? stdDueDay(line) : undefined },
    delay: { value: (line) => stdDelay(line) },
    received: { value: (line) => line.receivedQty },
    receivedOn: { value: lastReceipt },
    arrival: { value: (line) => line.orderQty > line.receivedQty ? 'Record arrival' : 'Complete' },
    orderDate: { value: (line) => stdDay(line.poSentAt) },
    orderQty: { value: (line) => line.orderQty },
  })
  const sorted = !!sort.by
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.modelNo} ${line.part.description} ${line.part.assemblyName} ${line.poNumber ?? ''} ${vendorName(line.chosenVendorCode)}`.toLowerCase().includes(search.trim().toLowerCase()))
  const filters = useListFilters(fields, searched)
  const base = filters.apply(searched)
  const inQueue = (line: StdLine, key: Queue) => key === 'all' || key === 'received' && stdComplete(line) || key === 'late' && stdStatus(line) === 'Delayed' || key === 'open' && !stdComplete(line)
    || key === 'soon' && !stdComplete(line) && !!stdDueDay(line) && stdDueDay(line)! >= today && stdDueDay(line)! <= soonEnd
    || key === 'undispatched' && dispatchState(line, today) === 'Dispatch overdue' || key === 'transit' && dispatchState(line, today) === 'In transit'
  const counts = Object.fromEntries(QUEUES.map((key) => [key, base.filter((line) => inQueue(line, key)).length])) as Record<Queue, number>
  const queueLines = base.filter((line) => inQueue(line, queue))
  const lateOrders = new Set(queueLines.filter((line) => stdStatus(line) === 'Delayed').map(poGroupKey))
  // Late POs first, then by PO; inside a PO the parts keep Model no. order (the sort is stable).
  const visible = sort.apply(byModelNo(queueLines).sort((a, b) => Number(lateOrders.has(poGroupKey(b))) - Number(lateOrders.has(poGroupKey(a))) || poGroupKey(a).localeCompare(poGroupKey(b))))
  const paging = usePagination(visible, `${code}|${queue}|${search}|${JSON.stringify(sort.by)}|${JSON.stringify(filters.selected)}`)
  const folds = useFolds(paging.exporting)
  const drafted = lines.filter((line) => dates[line.id] !== undefined)
  useStdDirty(drafted.length > 0, () => setDates({}))
  useOnChange([code], () => { setQueue('open'); setSearch(''); setArrival(null); setDispatching(null); setUnmarking(null); setDates({}); setReviewing(false); setOpenLine(null) })
  // A due date moves while something is still to come; the cell shows the revised day, or is empty before any.
  const revisable = (line: StdLine) => active && !line.cancelledAt && line.orderQty > line.receivedQty
  const savedRevised = (line: StdLine) => line.revisedExpectedAt ? stdDueDay(line) ?? '' : ''
  const pick = (line: StdLine, value: string) => setDates((before) => {
    const rest = { ...before }
    if (!value || value === savedRevised(line) || !line.revisedExpectedAt && value === stdDueDay(line)) delete rest[line.id]
    else rest[line.id] = value
    return rest
  })
  const dateProblem = (line: StdLine) => dates[line.id] === undefined ? undefined : dayIssue(dates[line.id], 'Revised date')
  const invalidCount = drafted.filter((line) => !!dateProblem(line)).length

  const saveReceipt = async (line: StdLine, quantity: number, receivedAt: string) => {
    await act(() => stdAction(`lines/${line.id}/receipts`, 'POST', { revision: line.revision, quantity, receivedAt, reason: '' }), 'STD receipt recorded.')
    setArrival(null)
  }
  const saveShipment = async (line: StdLine, quantity: number, dispatchedAt: string, reference: string) => {
    await act(() => stdAction(`lines/${line.id}/shipments`, 'POST', { revision: line.revision, quantity, dispatchedAt, reference }), `${quantity} marked dispatched.`)
    setDispatching(null)
  }
  const removeShipment = async (line: StdLine, shipment: StdShipment, reason: string) => {
    await act(() => stdAction(`lines/${line.id}/shipments/${encodeURIComponent(shipment.id)}`, 'DELETE', { revision: line.revision, reason }), 'Dispatch entry removed.')
    setUnmarking(null)
  }
  /** Pieces still to be marked dispatched: never more than the order. */
  const undispatched = (line: StdLine) => line.orderQty - shippedQty(line)
  const saveDates = async (reason: string) => {
    const rows = drafted.map((line) => ({ id: line.id, revision: line.revision, revisedExpectedAt: dates[line.id] }))
    await act(() => stdAction(`orders/${encodeURIComponent(code)}/expected/batch`, 'POST', { rows, reason }), `${rows.length} due ${rows.length === 1 ? 'date' : 'dates'} revised.`)
    setDates({}); setReviewing(false)
  }

  // A press on the part opens its details; beside the sheet they follow the row in use.
  const selected = lines.find((line) => line.id === openLine)
  const lastOpen = useRef(openLine)
  if (openLine) lastOpen.current = openLine
  const follow = (id: string) => { if (beside && openLine && openLine !== id) setOpenLine(id) }
  useSideButton('part details', visible.length ? () => setOpenLine((visible.find((line) => line.id === lastOpen.current) ?? visible[0]).id) : undefined)
  const showAll = () => { setSearch(''); filters.clear(); setQueue('all') }
  const blocker = !active ? `This order is ${data.order.status.toLowerCase()}` : busy ? 'Working…' : undefined

  // Rows with their PO heading, folding by PO; sorted by a column, one list without headings.
  const rows: ReactNode[] = []
  paging.rows.forEach((line, index) => {
    const previous = paging.rows[index - 1]
    const group = `:${poGroupKey(line)}`
    if (!sorted && (!previous || poGroupKey(previous) !== poGroupKey(line))) {
      const members = visible.filter((item) => poGroupKey(item) === poGroupKey(line))
      const ordered = members.reduce((sum, item) => sum + item.orderQty, 0), got = members.reduce((sum, item) => sum + item.receivedQty, 0), sent = members.reduce((sum, item) => sum + shippedQty(item), 0)
      rows.push(<GroupRow key={`po-${group}-${index}`} columns={COLUMNS} name={poName(line)} note={`${vendorName(line.chosenVendorCode)}, ${sent > got ? `${sent} dispatched, ` : ''}${got} of ${ordered} pcs received`} exportAs={`${poName(line)} · ${vendorName(line.chosenVendorCode)}`} open={folds.isOpen(group)} onToggle={() => folds.toggle(group)}>
        {lateOrders.has(poGroupKey(line)) && <Status signal="problem">Delayed</Status>}
        {!lateOrders.has(poGroupKey(line)) && members.some((item) => dispatchState(item, today) === 'Dispatch overdue') && <Status signal="problem">Dispatch overdue</Status>}
      </GroupRow>)
    }
    if (!sorted && !folds.isOpen(group)) return
    const remaining = line.orderQty - line.receivedQty
    const marked = line.id === openLine
    const due = stdDueDay(line), draft = dates[line.id], shipState = dispatchState(line, today), shipped = shippedQty(line), dispatchDue = dispatchDueDay(line)
    const dispatchBlocker = blocker ?? (line.cancelledAt ? 'This part was cancelled' : undefined)
    rows.push(<tr key={line.id} className={tw(`part-row ${marked ? 'selected-row' : ''}`)} data-selected={marked ? 'true' : 'false'} data-po={poGroupKey(line)} onClick={() => follow(line.id)}>
      <StdPartCell part={line.part} onOpen={() => setOpenLine(line.id)} />
      <td><Status signal={statusSignal(line)}>{stdStatus(line)}</Status>{line.poSource === 'manual' && <small className="block text-muted">Off-system</small>}
        {sorted && <small className="block text-muted" data-export="skip">{poName(line)} · {vendorName(line.chosenVendorCode)}</small>}</td>
      <td className="tabular-nums">{dispatchDue ?? '—'}{shipState && <small className="block"><Status signal={DISPATCH_SIGNAL[shipState]}>{shipState}</Status></small>}</td>
      <td className="ui-num tabular-nums" data-export-value={String(shipped)}>{shipped ? <>{shipped} <span className="text-muted">of {line.orderQty}</span>{lastShipment(line) && <small className="block text-muted">Last {lastShipment(line)}</small>}</> : '—'}</td>
      <td className="ui-go" data-export="skip">{undispatched(line) > 0 && !stdComplete(line)
        ? <button type="button" className="ui-link" disabled={!!dispatchBlocker} title={dispatchBlocker ?? 'Note what the vendor has sent; no email is sent'} aria-label={`Mark dispatched for ${line.part.partNo}`} onClick={(event) => { event.stopPropagation(); setDispatching(line.id) }}><I.send size={14} aria-hidden="true" /> Mark dispatched</button>
        : <span className="text-muted">{shipped >= line.orderQty ? 'All dispatched' : '—'}</span>}</td>
      <td className="tabular-nums">{stdDay(line.expectedAt) ?? '—'}</td>
      {revisable(line)
        ? <DateCell label={`Revised date for ${line.part.partNo}`} value={draft ?? savedRevised(line)} pending={draft !== undefined} issue={dateProblem(line)} onChange={(value) => pick(line, value)}
          note={draft !== undefined && due ? <small className="block text-small text-muted" data-export="skip">{shift(daysBetween(due, draft))}</small> : undefined} />
        : <td className="tabular-nums">{line.revisedExpectedAt ? due : '—'}</td>}
      <td><StdDelayBadge days={stdDelay(line)} /></td>
      <td className="ui-num tabular-nums" data-export-value={String(line.receivedQty)}>{line.receivedQty} <span className="text-muted">of {line.orderQty}</span></td>
      <td className="tabular-nums">{lastReceipt(line) ?? '—'}</td>
      <td className="ui-go" data-export="skip">{remaining > 0
        ? <button type="button" className="ui-link" disabled={!!blocker} title={blocker} aria-label={`Record arrival for ${line.part.partNo}`} onClick={(event) => { event.stopPropagation(); setArrival(line.id) }}><I.box size={14} aria-hidden="true" /> Record arrival</button>
        : <span className="text-muted">Complete</span>}</td>
      <td className="tabular-nums">{stdDay(line.poSentAt) ?? '—'}</td>
      <td className="ui-num">{line.orderQty}</td>
      <td>{line.part.category}</td>
      <td>{line.part.assemblyName}</td>
    </tr>)
  })

  const arriving = lines.find((line) => line.id === arrival)
  const shipping = lines.find((line) => line.id === dispatching)
  const unmarkLine = unmarking ? lines.find((line) => line.id === unmarking.line) : undefined
  return <>
    <SheetPage
      title="Receiving"
      line={counts.late > 0 && `${counts.late} ${counts.late === 1 ? 'part is' : 'parts are'} past the due date`}
      notices={!active ? <Note signal="hold">This order is {data.order.status.toLowerCase()}: no arrival or due date can be recorded.</Note>
        : <Note signal="idle">Following up with a vendor? Mark what it has dispatched, part by part. A vendor moved a delivery? Pick the new day in Revised date, then Save at the foot of the sheet. The vendor is not emailed.</Note>}
      tabs={<CountTabs label="STD receiving queues" value={queue} onChange={setQueue} tabs={QUEUES.map((key) => ({ key, label: QUEUE_LABEL[key], count: counts[key], signal: QUEUE_SIGNAL[key] }))} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search model no., part, PO or vendor' }}
      filters={filters}
      download={{ name: `STD receiving ${code}`, blocked: drafted.length ? 'Save or discard the new due dates first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      downloadIn="more"
    >
      <SheetTable aria-label="STD Receiving sheet" width={2150} state={!visible.length && <SheetState noun="parts" filtered={lines.length > 0} onShowAll={showAll} title="No purchase orders sent on this order yet">
        Parts appear here once their purchase order is sent from Purchase orders.
      </SheetState>}>
        <thead><tr>
          <StdPartHead sort={sort} />
          <SortHead sort={sort} name="status" label="Status" className="min-w-[150px]" />
          <SortHead sort={sort} name="dispatch" label="Vendor dispatch" title="Our PO day + the dispatch days the vendor quoted; moves with a revised date" className="min-w-[150px]" />
          <SortHead sort={sort} name="dispatched" label="Dispatched qty" className="ui-num min-w-[120px]" />
          <SortHead sort={sort} name="dispatchAction" label="Dispatch" className="ui-go" exportSkip />
          <SortHead sort={sort} name="expected" label="Expected date" title="Vendor dispatch + our transit days" />
          <SortHead sort={sort} name="revised" label="Revised date" className="min-w-[170px]" />
          <SortHead sort={sort} name="delay" label="Delay days" />
          <SortHead sort={sort} name="received" label="Received qty" className="ui-num" />
          <SortHead sort={sort} name="receivedOn" label="Received date" />
          <SortHead sort={sort} name="arrival" label="Arrival" className="ui-go" exportSkip />
          <SortHead sort={sort} name="orderDate" label="Order date" />
          <SortHead sort={sort} name="orderQty" label="Order qty" className="ui-num" />
          <SortHead sort={sort} name="category" label="Category" />
          <SortHead sort={sort} name="assembly" label="Assembly" />
        </tr></thead>
        <tbody>{rows}</tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" />
    {drafted.length > 0 && <StatusLine side="end"><div className={tw('sheet-save')} role="group" aria-label="Unsaved due dates">
      <span className={tw('sheet-save-count')}><i aria-hidden="true" />{drafted.length} unsaved</span>
      {invalidCount > 0 && <StatusBadge tone="red">{invalidCount} to fix</StatusBadge>}
      <button className={tw('sheet-save-ghost')} type="button" disabled={busy} onClick={() => setDates({})}><I.back size={15} aria-hidden="true" /><span>Discard</span></button>
      <Button kind="main" icon={I.save} disabled={busy || invalidCount > 0 || !active} title={invalidCount ? 'Fix the marked dates first' : 'Review the new due dates and save them'} onClick={() => setReviewing(true)}>Save ({drafted.length})</Button>
    </div></StatusLine>}
    {selected && <SidePanel label={`${selected.part.partNo} details`} onClose={() => setOpenLine(null)}><div className="pn">
      <PanelHead title={stdPartLines(selected.part).main} line={[stdPartLines(selected.part).rest, poName(selected), vendorName(selected.chosenVendorCode)].filter(Boolean).join(' · ')} closeLabel="Close part details" onClose={() => setOpenLine(null)} />
      <div className="pn-body">
        <Section title="Receipt" aside={<Status signal={statusSignal(selected)}>{stdStatus(selected)}</Status>}>
          {dates[selected.id] !== undefined && <Note signal="todo">New due date {dayLabel(dates[selected.id])} picked in the sheet: Save at its foot.</Note>}
          <Facts items={[
            ['Received', `${selected.receivedQty} of ${selected.orderQty}`],
            ['Order date', stdDay(selected.poSentAt)],
            ['Lead time', leadLine(selected.quotes?.find((item) => item.vendorCode === selected.chosenVendorCode) && { ...selected.quotes!.find((item) => item.vendorCode === selected.chosenVendorCode)!, ...(selected.transitDays !== undefined ? { transitDays: selected.transitDays } : {}) })],
            ['Vendor dispatch', dispatchDueDay(selected) && <>{dayLabel(dispatchDueDay(selected)!)}{dispatchState(selected, today) === 'Dispatch overdue' && <> · <Status signal="problem">Dispatch overdue</Status></>}</>],
            ['Due', stdDueDay(selected) && `${dayLabel(stdDueDay(selected)!)}${selected.revisedExpectedAt ? ' · revised' : ''}`],
            ['Delay', stdDelay(selected) ? <StdDelayBadge days={stdDelay(selected)} /> : undefined],
          ]} />
        </Section>
        <Section title="Dispatches" aside={shippedQty(selected) ? `${shippedQty(selected)} of ${selected.orderQty}` : undefined}>{(selected.shipments ?? []).length
          ? <ul className="pn-rows" aria-label="Dispatches">{[...(selected.shipments ?? [])].sort((a, b) => a.dispatchedAt.localeCompare(b.dispatchedAt)).map((item) => <li key={item.id}><div>
            <b>{item.quantity} pcs</b>
            <small className="block text-muted">{[`Dispatched ${dayLabel(item.dispatchedAt)}`, selected.transitDays !== undefined && `expected ${dayLabel(plusDays(item.dispatchedAt, selected.transitDays))}`, item.reference, item.actor].filter(Boolean).join(' · ')}</small>
          </div>{active && <Button kind="quiet" icon={I.x} disabled={busy} aria-label={`Remove dispatch of ${item.quantity} on ${dayLabel(item.dispatchedAt)}`} onClick={() => setUnmarking({ line: selected.id, shipment: item })}>Remove</Button>}</li>)}</ul>
          : <p className="text-muted">No dispatch noted yet. Receiving works without one.</p>}</Section>
        <Section title="Arrivals">{(selected.receipts ?? []).length
          ? <ul className="pn-rows" aria-label="Arrivals">{[...(selected.receipts ?? [])].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)).map((item, index) => <li key={index}><div><b>{item.quantity} pcs</b><small className="block text-muted">{dayLabel(stdDay(item.receivedAt)!)}</small></div></li>)}</ul>
          : <p className="text-muted">Nothing has arrived yet.</p>}</Section>
      </div>
      {selected.orderQty > selected.receivedQty && <footer className="pn-foot">
        {undispatched(selected) > 0 && <Button icon={I.send} disabled={!!blocker || !!selected.cancelledAt} title={blocker} onClick={() => setDispatching(selected.id)}>Mark dispatched</Button>}
        <Button kind="main" icon={I.box} disabled={!!blocker} title={blocker} onClick={() => setArrival(selected.id)}>Record arrival</Button>
      </footer>}
    </div></SidePanel>}
    {arriving && <ArrivalWindow line={arriving} today={today} busy={busy} onClose={() => setArrival(null)} onSave={(quantity, date) => saveReceipt(arriving, quantity, date)} />}
    {shipping && <DispatchWindow line={shipping} today={today} busy={busy} onClose={() => setDispatching(null)} onSave={(quantity, date, reference) => saveShipment(shipping, quantity, date, reference)} />}
    {unmarkLine && unmarking && <UnmarkWindow line={unmarkLine} shipment={unmarking.shipment} busy={busy} onClose={() => setUnmarking(null)} onConfirm={(reason) => removeShipment(unmarkLine, unmarking.shipment, reason)} />}
    {reviewing && <DueReview rows={drafted.map((line) => ({ line, from: stdDueDay(line), to: dates[line.id] }))} today={today} busy={busy} onClose={() => setReviewing(false)} onConfirm={saveDates} />}
  </>
}

/** One arrival of a part: how many came and on which day. What is left is shown as it is typed. */
function ArrivalWindow({ line, today, busy, onClose, onSave }: { line: StdLine; today: string; busy: boolean; onClose: () => void; onSave: (quantity: number, date: string) => Promise<void> }) {
  const remaining = line.orderQty - line.receivedQty
  const [quantity, setQuantity] = useState(String(remaining))
  const [date, setDate] = useState(today)
  const [tried, setTried] = useState(false)
  const count = Number(quantity)
  const quantityIssue = !quantity.trim() ? 'Enter how many arrived.' : !Number.isInteger(count) || count < 1 ? 'Enter a whole number of 1 or more.' : count > remaining ? `Only ${remaining} ${remaining === 1 ? 'is' : 'are'} still to come.` : undefined
  const dateIssue = !date ? 'Choose the day it arrived.' : date > today ? 'The day cannot be in the future.' : dayIssue(date, 'Received date')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (quantityIssue || dateIssue) return
    await onSave(count, date).catch(() => undefined)
  }
  const after = quantityIssue ? line.receivedQty : line.receivedQty + count
  return <Window id="std-arrival" size="s" title="Record arrival" line={[stdPartLines(line.part).main, stdPartLines(line.part).rest].filter(Boolean).join(' · ')} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={<span><b>{after} of {line.orderQty}</b> received after this{after === line.orderQty ? ' · complete' : ` · ${line.orderQty - after} still to come`}</span>}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" icon={I.box} busy={busy} busyLabel="Recording…">Record arrival</Button></>}>
    <Field label="Quantity arrived" hint={`${remaining} of ${line.orderQty} still to come. Record each delivery on its own.`} error={tried ? quantityIssue : undefined}>
      <Quantity aria-label={`Receipt quantity for ${line.part.partNo}`} min={1} max={remaining} value={quantity} aria-invalid={tried && !!quantityIssue} onChange={(event) => setQuantity(event.target.value)} />
    </Field>
    <Field label="Received on" error={tried ? dateIssue : undefined}>
      <DateInput className={tw('field-control')} aria-label={`Receipt date for ${line.part.partNo}`} max={today} value={date} aria-invalid={tried && !!dateIssue} onChange={(event) => setDate(event.target.value)} />
    </Field>
  </Window>
}

/** The new due dates picked in the sheet, before → after per part, saved together with one reason. */
function DueReview({ rows, today, busy, onClose, onConfirm }: { rows: { line: StdLine; from?: string; to: string }[]; today: string; busy: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const [error, setError] = useState('')
  const whyIssue = reasonIssue(reason)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (whyIssue) return
    try { setError(''); await onConfirm(reason.trim()) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the due dates.') }
  }
  const late = rows.filter((row) => daysBetween(row.to, today) > 0).length
  return <Window id="std-due-review" title="Save new due dates" line={`${rows.length} ${rows.length === 1 ? 'part' : 'parts'}${late ? ` · ${late} already past the new date` : ''}`} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary="The vendor is not emailed. Each part's history keeps the reason."
    actions={<><Button disabled={busy} onClick={onClose}>Keep editing</Button><Button type="submit" kind="main" icon={I.save} busy={busy} busyLabel="Saving…">Save due dates</Button></>}>
    <ol className="ui-review" aria-label="Due dates to save">{rows.map(({ line, from, to }) => <li key={line.id}>
      <strong>{stdPartLines(line.part).main}<small>{stdPartLines(line.part).rest}</small></strong>
      <Changes label={`New due date for ${line.part.partNo}`} items={[{ name: 'Due date', before: from ? dayYearLabel(from) : undefined, after: <>{dayYearLabel(to)}{from && <span className="font-normal text-muted"> · {shift(daysBetween(from, to))}</span>}</> }]} />
    </li>)}</ol>
    <Field label="Reason" hint="What the vendor said, or why the dates move. One reason covers every part above." aside={`${reason.length} / ${LIMITS.reason}`} error={tried ? whyIssue : undefined}>
      <textarea rows={3} maxLength={LIMITS.reason} aria-label="Reason for the new due dates" value={reason} onChange={(event) => setReason(event.target.value)} />
    </Field>
    {error && <Message>{error}</Message>}
  </Window>
}

/**
 * One dispatch by the vendor, as followed up: how many it sent, on which day (not before our PO, not in the future)
 * and its LR, docket or invoice no. The day it is expected here follows from our transit days.
 */
function DispatchWindow({ line, today, busy, onClose, onSave }: { line: StdLine; today: string; busy: boolean; onClose: () => void; onSave: (quantity: number, date: string, reference: string) => Promise<void> }) {
  const shipped = shippedQty(line), left = line.orderQty - shipped
  const [quantity, setQuantity] = useState(String(Math.max(1, line.orderQty - Math.max(shipped, line.receivedQty))))
  const [date, setDate] = useState(today)
  const [reference, setReference] = useState('')
  const [tried, setTried] = useState(false)
  const placed = stdDay(line.poSentAt) ?? ''
  const count = Number(quantity)
  const quantityIssue = !quantity.trim() ? 'Enter how many were dispatched.' : !Number.isInteger(count) || count < 1 ? 'Enter a whole number of 1 or more.' : count > left ? `Only ${left} more can be marked dispatched.` : undefined
  const dateIssue = !date ? 'Choose the day it was dispatched.' : date > today ? 'The day cannot be in the future.' : placed && date < placed ? `The PO was placed on ${dayLabel(placed)}; a dispatch cannot be before it.` : dayIssue(date, 'Dispatch date')
  const referenceIssue = reference.length > 100 ? 'Keep the reference to 100 characters.' : undefined
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (quantityIssue || dateIssue || referenceIssue) return
    await onSave(count, date, reference.trim()).catch(() => undefined)
  }
  const expected = !dateIssue && line.transitDays !== undefined ? plusDays(date, line.transitDays) : undefined
  const after = quantityIssue ? shipped : shipped + count
  return <Window id="std-dispatch" size="s" title="Mark dispatched" line={[stdPartLines(line.part).main, stdPartLines(line.part).rest].filter(Boolean).join(' · ')} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={<span><b>{after} of {line.orderQty}</b> dispatched after this{expected ? <> · expected here <b>{dayYearLabel(expected)}</b></> : ''}</span>}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" icon={I.send} busy={busy} busyLabel="Saving…">Mark dispatched</Button></>}>
    <Field label="Quantity dispatched" hint={`${left} of ${line.orderQty} not marked dispatched yet${line.receivedQty ? ` · ${line.receivedQty} already received` : ''}.`} error={tried ? quantityIssue : undefined}>
      <Quantity aria-label={`Dispatched quantity for ${line.part.partNo}`} min={1} max={left} value={quantity} aria-invalid={tried && !!quantityIssue} onChange={(event) => setQuantity(event.target.value)} />
    </Field>
    <Field label="Dispatched on" hint={expected ? `With ${daysText(line.transitDays!)} of transit, expected here ${dayLabel(expected)}.` : dispatchDueDay(line) ? `The vendor's dispatch day was ${dayLabel(dispatchDueDay(line)!)}.` : undefined} error={tried ? dateIssue : undefined}>
      <DateInput className={tw('field-control')} aria-label={`Dispatch date for ${line.part.partNo}`} min={placed || undefined} max={today} value={date} aria-invalid={tried && !!dateIssue} onChange={(event) => setDate(event.target.value)} />
    </Field>
    <Field label="LR, docket or invoice no." optional hint="As the vendor or transporter gave it." aside={`${reference.length} / 100`} error={tried ? referenceIssue : undefined}>
      <input className={tw('field-control')} autoComplete="off" maxLength={100} placeholder="e.g. LR 45821" value={reference} aria-label={`Dispatch reference for ${line.part.partNo}`} onChange={(event) => setReference(event.target.value)} />
    </Field>
  </Window>
}

/** Takes back a dispatch noted by mistake, with the reason kept in the part's history. */
function UnmarkWindow({ line, shipment, busy, onClose, onConfirm }: { line: StdLine; shipment: StdShipment; busy: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const [error, setError] = useState('')
  const whyIssue = reasonIssue(reason)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (whyIssue) return
    try { setError(''); await onConfirm(reason.trim()) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not remove the dispatch entry.') }
  }
  return <Window id="std-unmark-dispatch" size="s" title="Remove dispatch entry" line={[stdPartLines(line.part).main, stdPartLines(line.part).rest].filter(Boolean).join(' · ')} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={<span><b>{shipment.quantity} pcs</b> dispatched {dayLabel(shipment.dispatchedAt)}{shipment.reference ? ` · ${shipment.reference}` : ''}</span>}
    actions={<><Button disabled={busy} onClick={onClose}>Keep it</Button><Button type="submit" kind="main" icon={I.x} busy={busy} busyLabel="Removing…">Remove entry</Button></>}>
    <p className="text-muted">Arrivals stay as recorded. The vendor is not emailed.</p>
    <Field label="Reason" hint="Why this dispatch is taken back; kept in the part's history." aside={`${reason.length} / ${LIMITS.reason}`} error={tried ? whyIssue : undefined}>
      <textarea rows={3} maxLength={LIMITS.reason} aria-label="Reason for removing the dispatch" value={reason} onChange={(event) => setReason(event.target.value)} />
    </Field>
    {error && <Message>{error}</Message>}
  </Window>
}
