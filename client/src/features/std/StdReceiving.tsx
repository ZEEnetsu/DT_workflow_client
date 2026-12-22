import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { daysBetween, dayLabel } from '../../domain/days'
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
import { I } from '../../shared/ui/icons'
import { SheetPage } from '../../shared/ui/SheetPage'
import { GroupRow, SheetState, SheetTable, useFolds } from '../../shared/ui/SheetTable'
import { PanelHead, SidePanel, useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Nil, Note, Status, type Signal } from '../../shared/ui/Status'
import { Window } from '../../shared/ui/Window'
import { stdAction, type StdLine } from './std-api'
import { StdDelayBadge } from './StdDelayBadge'
import { stdComplete, stdDay, stdDelay, stdDueDay, stdStatus } from './std-flow'
import { useStdOrder } from './StdOrderScope'
import type { PurchaseProps } from './StdPurchase'

type Queue = 'open' | 'late' | 'soon' | 'received' | 'all'
const QUEUES: readonly Queue[] = ['open', 'late', 'soon', 'received', 'all']
const QUEUE_LABEL: Record<Queue, string> = { open: 'Open', late: 'Delayed', soon: 'Due in 3 days', received: 'Received', all: 'All' }
const QUEUE_SIGNAL: Partial<Record<Queue, Signal>> = { late: 'problem', soon: 'todo' }
const poGroupKey = (line: StdLine) => line.poSource === 'manual' ? line.manualPoId ?? line.id : line.poNumber ?? line.id
const poName = (line: StdLine) => line.poNumber || (line.poSource === 'manual' ? 'Off-system · no reference' : '—')
const statusSignal = (line: StdLine): Signal => stdComplete(line) ? 'done' : stdStatus(line) === 'Delayed' ? 'problem' : 'active'
const lastReceipt = (line: StdLine) => (line.receipts ?? []).map((item) => stdDay(item.receivedAt)).filter((day): day is string => !!day).sort().at(-1)
const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
/** "5 days later", "2 days earlier" or "the same day". */
const shift = (days: number) => days === 0 ? 'the same day' : `${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} ${days > 0 ? 'later' : 'earlier'}`

/**
 * Receipt tracking for STD purchase orders: every part with a PO sent, grouped by PO, delayed POs first. Each arrival
 * and each new due date is recorded through a small window, so nothing waits half-typed in the sheet.
 */
export function StdReceiving({ data, busy, act }: PurchaseProps) {
  const { code } = useStdOrder()
  const [queue, setQueue] = useState<Queue>('open')
  const [search, setSearch] = useState('')
  const [arrival, setArrival] = useState<string | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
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
  const sort = useSheetSort<StdLine>({ category: { value: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] } })
  const byCategory = !!sort.by
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.modelNo} ${line.part.description} ${line.part.assemblyName} ${line.poNumber ?? ''} ${vendorName(line.chosenVendorCode)}`.toLowerCase().includes(search.trim().toLowerCase()))
  const filters = useListFilters(fields, searched)
  const base = filters.apply(searched)
  const inQueue = (line: StdLine, key: Queue) => key === 'all' || key === 'received' && stdComplete(line) || key === 'late' && stdStatus(line) === 'Delayed' || key === 'open' && !stdComplete(line)
    || key === 'soon' && !stdComplete(line) && !!stdDueDay(line) && stdDueDay(line)! >= today && stdDueDay(line)! <= soonEnd
  const counts = Object.fromEntries(QUEUES.map((key) => [key, base.filter((line) => inQueue(line, key)).length])) as Record<Queue, number>
  const queueLines = base.filter((line) => inQueue(line, queue))
  const lateOrders = new Set(queueLines.filter((line) => stdStatus(line) === 'Delayed').map(poGroupKey))
  // Delayed POs first, then by PO and part; a category order sorts above that and keeps each PO together.
  const visible = sort.apply(queueLines.sort((a, b) => Number(lateOrders.has(poGroupKey(b))) - Number(lateOrders.has(poGroupKey(a))) || poGroupKey(a).localeCompare(poGroupKey(b)) || a.part.partNo.localeCompare(b.part.partNo)))
  const paging = usePagination(visible, `${code}|${queue}|${search}|${JSON.stringify(sort.by)}|${JSON.stringify(filters.selected)}`)
  const folds = useFolds(paging.exporting)
  useOnChange([code], () => { setQueue('open'); setSearch(''); setArrival(null); setMoving(null); setOpenLine(null) })

  const saveReceipt = async (line: StdLine, quantity: number, receivedAt: string) => {
    await act(() => stdAction(`lines/${line.id}/receipts`, 'POST', { revision: line.revision, quantity, receivedAt, reason: '' }), 'STD receipt recorded.')
    setArrival(null)
  }
  const saveDue = async (line: StdLine, revisedExpectedAt: string, reason: string) => {
    await act(() => stdAction(`lines/${line.id}/expected`, 'PATCH', { revision: line.revision, revisedExpectedAt, reason }), 'Expected delivery date revised.')
    setMoving(null)
  }

  // A press on the part opens its details; beside the sheet they follow the row in use.
  const selected = lines.find((line) => line.id === openLine)
  const lastOpen = useRef(openLine)
  if (openLine) lastOpen.current = openLine
  const follow = (id: string) => { if (beside && openLine && openLine !== id) setOpenLine(id) }
  useSideButton('part details', visible.length ? () => setOpenLine((visible.find((line) => line.id === lastOpen.current) ?? visible[0]).id) : undefined)
  const showAll = () => { setSearch(''); filters.clear(); setQueue('all') }
  const blocker = !active ? `This order is ${data.order.status.toLowerCase()}` : busy ? 'Working…' : undefined

  // Rows with their PO heading (and the category heading when sorted by category), folding by PO.
  const rows: ReactNode[] = []
  paging.rows.forEach((line, index) => {
    const previous = paging.rows[index - 1]
    const newCategory = byCategory && (!previous || previous.part.category !== line.part.category)
    if (newCategory) rows.push(<GroupRow key={`cat-${line.part.category}-${index}`} columns={12} name={line.part.category} exportAs={line.part.category} open={folds.isOpen(`cat:${line.part.category}`)} onToggle={() => folds.toggle(`cat:${line.part.category}`)} />)
    if (byCategory && !folds.isOpen(`cat:${line.part.category}`)) return
    const group = `${byCategory ? line.part.category : ''}:${poGroupKey(line)}`
    if (!previous || newCategory || poGroupKey(previous) !== poGroupKey(line)) {
      const members = visible.filter((item) => poGroupKey(item) === poGroupKey(line) && (!byCategory || item.part.category === line.part.category))
      const ordered = members.reduce((sum, item) => sum + item.orderQty, 0), got = members.reduce((sum, item) => sum + item.receivedQty, 0)
      rows.push(<GroupRow key={`po-${group}-${index}`} columns={12} name={poName(line)} note={`${vendorName(line.chosenVendorCode)}, ${got} of ${ordered} pcs received`} exportAs={`${poName(line)} · ${vendorName(line.chosenVendorCode)}`} open={folds.isOpen(group)} onToggle={() => folds.toggle(group)}>
        {lateOrders.has(poGroupKey(line)) && <Status signal="problem">Delayed</Status>}
      </GroupRow>)
    }
    if (!folds.isOpen(group)) return
    const remaining = line.orderQty - line.receivedQty
    const marked = line.id === openLine
    rows.push(<tr key={line.id} className={tw(`part-row ${marked ? 'selected-row' : ''}`)} data-selected={marked ? 'true' : 'false'} data-po={poGroupKey(line)} onClick={() => follow(line.id)}>
      <td className="ui-part-col"><div className="ui-part"><span className="ui-part-text">
        <button type="button" title={line.part.description || line.part.modelNo} aria-label={`Open ${line.part.partNo} details`} aria-haspopup="dialog" onClick={(event) => { event.stopPropagation(); setOpenLine(line.id) }}>
          <span data-export-part="Description" data-export-value={line.part.description}>{line.part.description || line.part.modelNo || line.part.partNo}</span>
        </button>
        <small title={`${line.part.partNo} · ${line.part.modelNo}`}><span data-export-part="Part no.">{line.part.partNo}</span>{line.part.modelNo && <> · <span data-export-part="Model no.">{line.part.modelNo}</span></>}</small>
      </span></div></td>
      <td>{line.part.category}</td>
      <td>{line.part.assemblyName}</td>
      <td className="ui-num">{line.orderQty}</td>
      <td className="ui-num">{line.receivedQty}</td>
      <td className="tabular-nums">{stdDay(line.poSentAt) ?? '—'}</td>
      <td className="tabular-nums">{stdDay(line.expectedAt) ?? '—'}</td>
      <td className="tabular-nums">{line.revisedExpectedAt ? stdDueDay(line) : '—'}</td>
      <td><StdDelayBadge days={stdDelay(line)} /></td>
      <td className="tabular-nums">{lastReceipt(line) ?? '—'}</td>
      <td><Status signal={statusSignal(line)}>{stdStatus(line)}</Status>{line.poSource === 'manual' && <small className="block text-muted">Off-system</small>}</td>
      <td className="ui-go" data-export="skip">{remaining > 0
        ? <span className="inline-flex items-center gap-3">
          <button type="button" className="ui-link" disabled={!!blocker} title={blocker} aria-label={`Record arrival for ${line.part.partNo}`} onClick={(event) => { event.stopPropagation(); setArrival(line.id) }}><I.box size={14} aria-hidden="true" /> Record arrival</button>
          <button type="button" className="ui-link" disabled={!!blocker} title={blocker} aria-label={`Change due date for ${line.part.partNo}`} onClick={(event) => { event.stopPropagation(); setMoving(line.id) }}><I.cal size={14} aria-hidden="true" /> Due date</button>
        </span>
        : <span className="text-muted">Complete</span>}</td>
    </tr>)
  })

  const arriving = lines.find((line) => line.id === arrival)
  const revising = lines.find((line) => line.id === moving)
  return <>
    <SheetPage
      title="Receiving"
      line={counts.late > 0 && `${counts.late} ${counts.late === 1 ? 'part is' : 'parts are'} past the due date`}
      notices={!active && <Note signal="hold">This order is {data.order.status.toLowerCase()}: no arrival or due date can be recorded.</Note>}
      tabs={<CountTabs label="STD receiving queues" value={queue} onChange={setQueue} tabs={QUEUES.map((key) => ({ key, label: QUEUE_LABEL[key], count: counts[key], signal: QUEUE_SIGNAL[key] }))} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search part, PO or vendor' }}
      filters={filters}
      download={{ name: `STD receiving ${code}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      downloadIn="more"
    >
      <SheetTable aria-label="STD Receiving sheet" width={1700} state={!visible.length && <SheetState noun="parts" filtered={lines.length > 0} onShowAll={showAll} title="No purchase orders sent on this order yet">
        Parts appear here once their purchase order is sent from Purchase orders.
      </SheetState>}>
        <thead><tr>
          <th className="ui-part-col" data-export-columns="Part no.|Model no.|Description">Part</th>
          <SortHead sort={sort} name="category" label="Category" />
          <th>Assembly</th>
          <th className="ui-num">Order qty</th>
          <th className="ui-num">Received qty</th>
          <th>Order date</th>
          <th>Expected date</th>
          <th>Revised date</th>
          <th>Delay days</th>
          <th>Received date</th>
          <th className="min-w-[150px]">Status</th>
          <th className="ui-go" data-export="skip"><span className="sr-only">Record</span></th>
        </tr></thead>
        <tbody>{rows}</tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" />
    {selected && <SidePanel label={`${selected.part.partNo} details`} onClose={() => setOpenLine(null)}><div className="pn">
      <PanelHead title={selected.part.description || selected.part.partNo} line={`${selected.part.partNo} · ${poName(selected)} · ${vendorName(selected.chosenVendorCode)}`} closeLabel="Close part details" onClose={() => setOpenLine(null)} />
      <div className="pn-body">
        <Section title="Receipt" aside={<Status signal={statusSignal(selected)}>{stdStatus(selected)}</Status>}>
          <Facts items={[
            ['Received', `${selected.receivedQty} of ${selected.orderQty}`],
            ['Order date', stdDay(selected.poSentAt)],
            ['Due', stdDueDay(selected) && `${dayLabel(stdDueDay(selected)!)}${selected.revisedExpectedAt ? ' · revised' : ''}`],
            ['Delay', stdDelay(selected) ? <StdDelayBadge days={stdDelay(selected)} /> : undefined],
          ]} />
        </Section>
        <Section title="Arrivals">{(selected.receipts ?? []).length
          ? <ul className="pn-rows" aria-label="Arrivals">{[...(selected.receipts ?? [])].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)).map((item, index) => <li key={index}><div><b>{item.quantity} pcs</b><small className="block text-muted">{dayLabel(stdDay(item.receivedAt)!)}</small></div></li>)}</ul>
          : <p className="text-muted">Nothing has arrived yet.</p>}</Section>
      </div>
      {selected.orderQty > selected.receivedQty && <footer className="pn-foot">
        <Button icon={I.cal} disabled={!!blocker} title={blocker} onClick={() => setMoving(selected.id)}>Change due date</Button>
        <Button kind="main" icon={I.box} disabled={!!blocker} title={blocker} onClick={() => setArrival(selected.id)}>Record arrival</Button>
      </footer>}
    </div></SidePanel>}
    {arriving && <ArrivalWindow line={arriving} today={today} busy={busy} onClose={() => setArrival(null)} onSave={(quantity, date) => saveReceipt(arriving, quantity, date)} />}
    {revising && <DueWindow line={revising} today={today} busy={busy} onClose={() => setMoving(null)} onSave={(date, reason) => saveDue(revising, date, reason)} />}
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
  return <Window id="std-arrival" size="s" title="Record arrival" line={`${line.part.partNo} · ${line.part.description || line.part.modelNo}`} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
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

/** A new due date for a part, with the reason; the shift against the current date is shown as it is chosen. */
function DueWindow({ line, today, busy, onClose, onSave }: { line: StdLine; today: string; busy: boolean; onClose: () => void; onSave: (date: string, reason: string) => Promise<void> }) {
  const current = stdDueDay(line)
  const [date, setDate] = useState('')
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const dateIssue = !date ? 'Choose the new due date.' : date === current ? 'Choose a day other than the current due date.' : dayIssue(date, 'Due date')
  const whyIssue = reasonIssue(reason)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (dateIssue || whyIssue) return
    await onSave(date, reason.trim()).catch(() => undefined)
  }
  const late = date && !dateIssue ? daysBetween(date, today) : 0
  return <Window id="std-due" size="s" title="Change due date" line={`${line.part.partNo} · ${line.part.description || line.part.modelNo}`} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={date && !dateIssue && current ? <span><b>{dayLabel(current)} → {dayLabel(date)}</b> · {shift(daysBetween(current, date))}{late > 0 ? ` · already ${late} ${late === 1 ? 'day' : 'days'} late` : ''}</span> : 'The vendor is not emailed.'}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" icon={I.save} busy={busy} busyLabel="Saving…">Save due date</Button></>}>
    <Facts items={[['Due now', current ? `${dayLabel(current)}${line.revisedExpectedAt ? ' · revised before' : ''}` : <Nil />], ['Ordered', stdDay(line.poSentAt)]]} />
    <Field label="New due date" error={tried ? dateIssue : undefined}>
      <DateInput className={tw('field-control')} aria-label={`Revised due date for ${line.part.partNo}`} value={date} aria-invalid={tried && !!dateIssue} onChange={(event) => setDate(event.target.value)} />
    </Field>
    <Field label="Reason" hint="What the vendor said, or why the date moves." aside={`${reason.length} / ${LIMITS.reason}`} error={tried ? whyIssue : undefined}>
      <textarea className={tw('field-control')} rows={3} maxLength={LIMITS.reason} aria-label={`Revision reason for ${line.part.partNo}`} value={reason} aria-invalid={tried && !!whyIssue} onChange={(event) => setReason(event.target.value)} />
    </Field>
  </Window>
}
