import { useMemo, useRef, useState } from 'react'
import { dayYearLabel } from '../../domain/days'
import { LIMITS, moneyIssue } from '../../domain/input-rules'
import { DropdownMenu } from '../../shared/components/Dropdown'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { DirectOrderBadge, money, StatusBadge } from '../../shared/components/ui'
import { StatusLine } from '../../shared/frame/page-frame'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { DirectButton } from '../../shared/ui/DirectButton'
import { CountTabs } from '../../shared/ui/CountTabs'
import { Facts, Section } from '../../shared/ui/Details'
import { Field } from '../../shared/ui/Field'
import { I, type IconType } from '../../shared/ui/icons'
import { Message } from '../../shared/ui/Message'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { PanelHead, SidePanel, useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Note, Status, TONE_SIGNAL, type Signal } from '../../shared/ui/Status'
import { Changes, Window } from '../../shared/ui/Window'
import { stdAction, type StdLine } from './std-api'
import { stdComplete, stdDay, stdDelay, stdDueDay, stdStatus } from './std-flow'
import { NO_HARDWARE, hasHardware, stdPickable, stdPoQty } from './std-quotes'
import { DateCell, EditCell, LeadCell, LeadText, PriceCell, StdOrderQty, TextCell } from './StdCells'
import { DISPATCH_SIGNAL, daysIssue, dispatchDueDay, dispatchState, leadDays, leadLine, MAX_DISPATCH_DAYS, MAX_TRANSIT_DAYS, plusDays, profileTransit, quoteHasLead, shippedQty, typedDays } from './std-lead'
import { StdDelayBadge } from './StdDelayBadge'
import { StdDirectDialog } from './StdDirectDialog'
import { actualDateIssue, todayIndia, type OfflinePoDraft } from './StdOfflineEdit'
import { useStdDirty, useStdOrder } from './StdOrderScope'
import { byModelNo, StdPartCell, StdPartHead, stdPartLines, stdPartSorts } from './StdPartCell'
import type { PurchaseProps } from './StdPurchase'

const canDirect = (line: StdLine) => line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt && !line.chosenVendorCode
const ready = (line: StdLine) => {
  const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
  // Every PO carries its unit price, recorded on Get quotation or in the Direct order.
  return line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt && !!line.chosenVendorCode && quoteHasLead(quote) && !!quote?.price?.trim() && (line.sourcing === 'Direct' || !!line.rfqSentTo?.[line.chosenVendorCode])
}
/** Why a part with its vendor chosen waits for its PO. */
const waitsFor = (line: StdLine) => {
  const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
  return !quote?.price?.trim() ? 'Add unit price on Get quotation' : 'Add lead time on Get quotation'
}
const orderTone = (line: StdLine) => stdStatus(line) === 'Received' ? 'green' : stdStatus(line) === 'Delayed' ? 'red' : line.poSentAt ? 'blue' : 'amber'
/** A part whose PO can be recorded off-system now: no PO yet, or one recorded off-system that can be corrected. */
const recordable = (line: StdLine) => line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && (!line.poSentAt || line.poSource === 'manual')
/** A row's order action, or a note saying why it waits. */
type RowAction = { label: string; icon: IconType; run: () => void; disabled?: boolean; title?: string } | { note: string }
const shownDay = (value?: string) => value ? dayYearLabel(value) : ''
const shownPrice = (value?: string) => !value ? '' : moneyIssue(value, { label: 'Unit price' }) ? `₹${value}` : money(value)

/** The sheet's lists: what can go out now, what still waits on its quotation, and what is out. */
type Tab = 'send' | 'waiting' | 'ordered' | 'received' | 'all'
const TABS: readonly Tab[] = ['send', 'waiting', 'ordered', 'received', 'all']
const TAB_LABEL: Record<Tab, string> = { send: 'To send', waiting: 'Not ready', ordered: 'Ordered', received: 'Received', all: 'All' }
const inTab = (line: StdLine, tab: Tab) => tab === 'all'
  || tab === 'send' && ready(line)
  || tab === 'waiting' && !!line.approvedAt && !line.cancelledAt && !line.poSentAt && !ready(line)
  || tab === 'ordered' && !!line.poSentAt && !stdComplete(line)
  || tab === 'received' && stdComplete(line)

/**
 * Purchase Major's purchase orders: the result first (status, vendor, price, lead time, dispatch and arrival dates and
 * the action), then the
 * PO's record and the part's details. A PO placed outside the app is recorded in the row's own cells, as on Get
 * quotation: a ▾ list for the vendor, the calendar for dates, the price typed in. All such rows are reviewed and
 * saved together from the foot of the sheet; no email is sent.
 */
export function StdOrders({ data, busy, act, mail, addVendor }: PurchaseProps) {
  const { code } = useStdOrder()
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<Tab>('all')
  const [selected, setSelected] = useState<string[]>([])
  const [direct, setDirect] = useState<StdLine[] | null>(null)
  const [offline, setOffline] = useState<Record<string, OfflinePoDraft>>({})
  const [reviewing, setReviewing] = useState(false)
  const [pricing, setPricing] = useState<string | null>(null)
  const [price, setPrice] = useState('')
  const [openLine, setOpenLine] = useState<string | null>(null)
  const beside = useDetailsBeside()
  const lines = data.lines.filter((line) => line.orderQty > 0)
  const vendorName = (vendorCode?: string) => data.vendors.find((vendor) => vendor.code === vendorCode)?.name ?? vendorCode ?? '—'
  const fields = useMemo<FilterField<StdLine>[]>(() => [
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
    { key: 'sourcing', label: 'Sourcing', values: (line) => line.sourcing === 'Direct' ? 'Direct order' : 'RFQ' },
    { key: 'status', label: 'Order status', values: stdStatus, order: ['Awaiting approval', 'Awaiting routing', 'Assigned', 'Ready for PO', 'Ordered', 'Delayed', 'Received'] },
    { key: 'vendor', label: 'Vendor', values: (line) => line.chosenVendorCode, format: vendorName },
  ], [data.vendors])
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.modelNo} ${line.part.description} ${line.part.shortForm ?? ''} ${line.part.make} ${line.part.assemblyName} ${line.poNumber ?? ''} ${vendorName(line.chosenVendorCode)}`.toLowerCase().includes(search.trim().toLowerCase()))
  const quoteOf = (line: StdLine) => line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
  // Every column sorts by what is saved. Order: what can go out first, then what waits, then what is out.
  const sort = useSheetSort<StdLine>({
    ...stdPartSorts<StdLine>(),
    status: { value: (line) => line.chosenVendorCode && !ready(line) && !line.poSentAt && !quoteHasLead(quoteOf(line)) ? 'Lead time needed' : stdStatus(line), order: ['Awaiting approval', 'Awaiting routing', 'Assigned', 'Lead time needed', 'Ready for PO', 'Ordered', 'Delayed', 'Received'] },
    vendor: { value: (line) => line.chosenVendorCode ? vendorName(line.chosenVendorCode) : undefined },
    price: { value: (line) => { const value = Number(quoteOf(line)?.price); return value > 0 ? value : undefined } },
    lead: { value: (line) => leadDays(line.poSentAt && line.transitDays !== undefined && quoteOf(line) ? { ...quoteOf(line)!, transitDays: line.transitDays } : quoteOf(line)) },
    dispatch: { value: (line) => dispatchDueDay(line) },
    arrival: { value: (line) => line.poSentAt ? stdDueDay(line) : undefined },
    action: { value: (line) => canDirect(line) ? 'Direct order' : ready(line) ? 'Send PO' : line.poSentAt ? 'Sent' : line.chosenVendorCode ? waitsFor(line) : 'Choose vendor on Get quotation', order: ['Send PO', 'Direct order'] },
    po: { value: (line) => line.poNumber },
    placed: { value: (line) => stdDay(line.poSentAt) },
    delay: { value: (line) => stdDelay(line) },
    sourcing: { value: (line) => line.sourcing === 'Direct' ? 'Direct order' : 'RFQ' },
    orderQty: { value: (line) => line.poSentAt ? line.orderQty : stdPoQty(line) },
  })
  const filters = useListFilters(fields, searched), base = filters.apply(searched)
  const counts = Object.fromEntries(TABS.map((key) => [key, base.filter((line) => inTab(line, key)).length])) as Record<Tab, number>
  const visible = sort.apply(byModelNo(base.filter((line) => inTab(line, tab))))
  const paging = usePagination(visible, `${code}|${tab}|${search}|${JSON.stringify(sort.by)}|${JSON.stringify(filters.selected)}`)
  const eligible = visible.filter(canDirect)
  const picked = eligible.filter((line) => selected.includes(line.id))
  const manualEligible = visible.filter((line) => recordable(line) && !line.poSentAt)
  const manualPicked = manualEligible.filter((line) => selected.includes(line.id))
  const allPicked = manualEligible.length > 0 && manualPicked.length === manualEligible.length
  const offlineRows = lines.filter((line) => !!offline[line.id])
  useStdDirty(offlineRows.length > 0, () => setOffline({}))
  useOnChange([code], () => { setSelected([]); setDirect(null); setOffline({}); setReviewing(false); setSearch(''); setTab('all'); setOpenLine(null) })

  const active = data.order.status === 'Active'
  const editable = (line: StdLine) => active && recordable(line)
  // An off-system record starts from what the part already has: the winner, its price and its lead time.
  const fromLine = (line: StdLine): OfflinePoDraft => {
    const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
    const manual = line.poSource === 'manual'
    const dispatch = quote?.dispatchDays, transit = manual && line.transitDays !== undefined ? line.transitDays : quote?.transitDays
    return { vendorCode: line.chosenVendorCode, vendorName: line.chosenVendorCode ? vendorName(line.chosenVendorCode) : '', placedDate: manual ? stdDay(line.poSentAt) ?? '' : '', dispatchDays: dispatch === undefined ? '' : String(dispatch), transitDays: dispatch === undefined || transit === undefined ? '' : String(transit), price: quote?.price ?? '', reference: manual ? line.poNumber ?? '' : '' }
  }
  /** An older off-system PO kept by its delivery day, without dispatch days. */
  const keptDay = (line: StdLine) => line.poSource === 'manual' && !!line.expectedAt && line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)?.dispatchDays === undefined
  /** The dates a draft gives: placed day + dispatch days, + transit days. */
  const draftDates = (draft: OfflinePoDraft) => {
    const dispatch = typedDays(draft.dispatchDays)
    if (!draft.placedDate || dispatch === undefined || daysIssue(draft.dispatchDays, 'Dispatch days', MAX_DISPATCH_DAYS) || daysIssue(draft.transitDays, 'Transit days', MAX_TRANSIT_DAYS)) return undefined
    return { dispatch: plusDays(draft.placedDate, dispatch), arrival: plusDays(draft.placedDate, dispatch + (typedDays(draft.transitDays) ?? 0)) }
  }
  /** New dispatch days take the vendor profile's transit until it is typed. */
  const setDraftDays = (line: StdLine, draft: OfflinePoDraft, dispatch: string, transit: string) => {
    const fill = !draft.dispatchDays.trim() && dispatch && !transit ? profileTransit(data.vendors, draft.vendorCode) : undefined
    patchOffline(line, { dispatchDays: dispatch, transitDays: fill !== undefined ? String(fill) : dispatch ? transit : '' })
  }
  const startOffline = (line: StdLine) => { if (editable(line)) setOffline((before) => before[line.id] ? before : { ...before, [line.id]: { ...fromLine(line), placedDate: fromLine(line).placedDate || todayIndia() } }) }
  const patchOffline = (line: StdLine, change: Partial<OfflinePoDraft>) => setOffline((before) => ({ ...before, [line.id]: { ...(before[line.id] ?? fromLine(line)), ...change } }))
  const dropOffline = (line: StdLine) => setOffline((before) => { const rest = { ...before }; delete rest[line.id]; return rest })
  // The checks the server makes, at each cell.
  const issuesOf = (draft: OfflinePoDraft & { legacy?: boolean }) => ({
    vendor: !draft.vendorName.trim() ? 'Choose the vendor.' : undefined,
    price: !draft.price.trim() ? 'Enter the unit price.' : moneyIssue(draft.price.trim(), { label: 'Unit price' }),
    placed: !draft.placedDate ? 'Choose the day it was placed.' : actualDateIssue(draft.placedDate, 'Placed date'),
    lead: daysIssue(draft.dispatchDays, 'Dispatch days', MAX_DISPATCH_DAYS, !draft.legacy) || (draft.dispatchDays.trim() ? daysIssue(draft.transitDays, 'Transit days', MAX_TRANSIT_DAYS) : undefined),
  })
  const issuesAt = (line: StdLine) => issuesOf({ ...offline[line.id], legacy: keptDay(line) })
  const invalidCount = offlineRows.filter((line) => Object.values(issuesAt(line)).some(Boolean)).length
  // A recorded PO whose placed day or days change gets new dates; a moved arrival asks why.
  const dueCorrection = offlineRows.some((line) => {
    const now = offline[line.id], was = fromLine(line)
    if (line.poSource !== 'manual' || !now.dispatchDays.trim()) return false
    const moved = now.placedDate !== was.placedDate || now.dispatchDays.trim() !== was.dispatchDays || now.transitDays.trim() !== was.transitDays
    return moved && (!now.transitDays.trim() || draftDates(now)?.arrival !== stdDueDay(line))
  })
  const leadOf = (draft: OfflinePoDraft) => draft.dispatchDays.trim() ? leadLine({ expectedAt: '', dispatchDays: Number(draft.dispatchDays), transitDays: typedDays(draft.transitDays) }) : ''
  const changesOf = (line: StdLine) => {
    const now = offline[line.id], manual = line.poSource === 'manual', before = manual ? fromLine(line) : undefined
    const item = (label: string, after: string, was?: string) => manual && was === after ? [] : [{ name: label, before: manual ? was : undefined, after }]
    return [
      ...item('Vendor', now.vendorName.trim(), before?.vendorName),
      ...item('Unit price', shownPrice(now.price.trim()), shownPrice(before?.price)),
      ...item('Placed date', shownDay(now.placedDate), shownDay(before?.placedDate)),
      ...item('Lead time', leadOf(now) || (keptDay(line) ? `Delivery ${shownDay(stdDueDay(line))}` : ''), before ? leadOf(before) || (keptDay(line) ? `Delivery ${shownDay(stdDueDay(line))}` : '') : undefined),
      ...(draftDates(now) ? item('Dispatch by · arrival', `${shownDay(draftDates(now)!.dispatch)} · ${shownDay(draftDates(now)!.arrival)}`, manual && dispatchDueDay(line) ? `${shownDay(dispatchDueDay(line))} · ${shownDay(stdDueDay(line))}` : undefined) : []),
      ...item('PO no.', now.reference.trim(), before?.reference),
    ]
  }
  const saveOffline = async (reason: string) => {
    const rows = offlineRows.map((line) => {
      const { dispatchDays, transitDays, ...draft } = offline[line.id]
      const dispatch = typedDays(dispatchDays), transit = typedDays(transitDays)
      return { id: line.id, revision: line.revision, ...draft, vendorName: draft.vendorName.trim(), price: draft.price.trim(), reference: draft.reference.trim(), ...(dispatch !== undefined ? { dispatchDays: dispatch, ...(transit !== undefined ? { transitDays: transit } : {}) } : {}) }
    })
    await act(() => stdAction(`orders/${encodeURIComponent(code)}/off-system/pos/save`, 'POST', { rows, reason }), `Saved ${rows.length} off-system PO record${rows.length === 1 ? '' : 's'}.`)
    setOffline({}); setReviewing(false); setSelected([])
  }
  const recordPrice = async (line: StdLine) => {
    await act(() => stdAction(`lines/${line.id}/direct-price`, 'PATCH', { revision: line.revision, price }), 'Unit price recorded without resending the PO.')
    setPricing(null); setPrice('')
  }

  const toSend = lines.filter(ready)
  const sendBlocker = !active ? `This order is ${data.order.status.toLowerCase()}` : busy ? 'Working…' : offlineRows.length ? 'Save or discard off-system changes first' : !toSend.length ? 'No purchase order is ready: choose the winner, its unit price and lead time on Get quotation' : undefined
  const showAll = () => { setSearch(''); filters.clear(); setTab('all') }
  const toggle = (id: string) => setSelected((before) => before.includes(id) ? before.filter((item) => item !== id) : [...before, id])
  const signals: Partial<Record<Tab, Signal>> = active ? { send: 'todo' } : {}

  // The part's details: a press on its name opens them; beside the sheet they follow the row in use.
  const opened = lines.find((line) => line.id === openLine)
  const lastOpen = useRef(openLine)
  if (openLine) lastOpen.current = openLine
  const follow = (id: string) => { if (beside && openLine && openLine !== id) setOpenLine(id) }
  useSideButton('part details', visible.length ? () => setOpenLine((visible.find((line) => line.id === lastOpen.current) ?? visible[0]).id) : undefined)

  /** What a row offers: send, order directly, record or edit off-system, or why it waits. */
  const actionOf = (line: StdLine): RowAction => {
    const blocked = busy || !active
    if (offline[line.id]) return { label: 'Undo', icon: I.back, run: () => dropOffline(line), title: 'Leave this row as it was' }
    if (line.poSource === 'manual') return editable(line) ? { label: 'Edit off-system PO', icon: I.edit, run: () => startOffline(line), disabled: blocked, title: 'Correct the off-system PO in its cells; no email is sent' } : { note: 'Recorded' }
    if (canDirect(line)) return { label: 'Direct order', icon: I.zap, run: () => setDirect([line]), disabled: blocked || !!offlineRows.length, title: !active ? 'This order is not active' : busy ? 'Wait for the current step to finish' : offlineRows.length ? 'Save or discard off-system changes first' : 'Order from one vendor without quotations' }
    if (ready(line)) return { label: 'Send PO', icon: I.send, run: () => void mail('ORDER', [line]).catch(() => undefined), disabled: blocked || !!offlineRows.length, title: 'Review and email the purchase order' }
    if (line.poSentAt) return { note: 'Sent' }
    return { note: line.chosenVendorCode ? waitsFor(line) : 'Choose vendor on Get quotation' }
  }

  const vendorCell = (line: StdLine) => {
    const draft = offline[line.id]
    if (!draft) return <td onDoubleClick={() => startOffline(line)}>{line.chosenVendorCode ? vendorName(line.chosenVendorCode) : '—'}</td>
    const before = fromLine(line), issues = issuesOf(draft)
    const options = stdPickable(data.vendors, [line]).sort((a, b) => a.name.localeCompare(b.name)).map((vendor) => ({ value: vendor.code, label: vendor.name, note: vendor.external ? 'This order only' : undefined }))
    const display = draft.vendorName.trim() ? <span><b>{draft.vendorName}</b>{!draft.vendorCode && <small className="block text-muted">New · this order only</small>}</span> : null
    return <EditCell lock={null} pending={line.poSource !== 'manual' || draft.vendorName !== before.vendorName} issue={issues.vendor} label={`Vendor for ${line.part.partNo}`} display={display} empty={<span className="ui-ask">Choose vendor</span>}
      popup={(anchor, close) => <DropdownMenu anchor={anchor} anchorCloses={false} search label={`Vendor for ${line.part.partNo}`} value={draft.vendorCode ?? ''} width={260} placeholder="Search or type a new name"
        note={hasHardware(data.vendors) ? 'Hardware vendors and this order\'s own' : NO_HARDWARE} options={options}
        foot={(text) => text && !options.some((option) => option.label.toLowerCase() === text.toLowerCase())
          ? <button type="button" className="ui-link" onClick={() => { patchOffline(line, { vendorCode: undefined, vendorName: text }); close() }}><I.plus size={14} aria-hidden="true" /> Use “{text}” as a vendor for this order</button>
          : <small className="text-muted">Not listed? Type the name to add it for this order only.</small>}
        onSelect={(value) => { patchOffline(line, { vendorCode: value, vendorName: vendorName(value) }); close() }} onClose={close} />} />
  }

  return <>
    <SheetPage
      title="Purchase orders"
      line={toSend.length > 0 && `${toSend.length} ${toSend.length === 1 ? 'part' : 'parts'} ready to send`}
      notices={<>
        {!active && <Note signal="hold">This order is {data.order.status.toLowerCase()}: nothing can be sent or recorded.</Note>}
        {active && <Note signal="idle">A PO placed outside the app: tick its parts and choose Record off-system PO, or double-click its Vendor cell. Every PO needs a unit price. No email is sent.</Note>}
      </>}
      tabs={<CountTabs label="Purchase order lists" value={tab} onChange={setTab} tabs={TABS.map((key) => ({ key, label: TAB_LABEL[key], count: counts[key], signal: signals[key] }))} />}
      picked={{ count: manualPicked.length, onClear: () => setSelected([]), actions: <>
        <DirectButton size="s" count={picked.length} disabled={!picked.length || busy || !!offlineRows.length || !active} title={!active ? 'This order is not active' : !picked.length ? 'Only parts without a winner can be ordered directly' : busy ? 'Wait for the current step to finish' : offlineRows.length ? 'Save or discard off-system changes first' : picked.length < manualPicked.length ? 'Only parts without a winner can be ordered directly' : 'Order the ticked parts from one vendor, without quotations'} onClick={() => setDirect(picked)} />
        <Button icon={I.clipboard} disabled={busy || !active} title="Record purchase orders placed outside the app; no email is sent" onClick={() => { manualPicked.forEach(startOffline); setSelected([]) }}>Record off-system PO ({manualPicked.length})</Button>
      </> }}
      search={{ value: search, onChange: setSearch, placeholder: 'Search model no., part, PO or vendor' }}
      filters={filters}
      download={{ name: `STD purchase orders ${code}`, blocked: offlineRows.length ? 'Save or discard off-system changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      downloadIn="more"
      more={[{ label: 'Add external vendor…', icon: I.shop, onSelect: addVendor }]}
      actions={active && <Button kind="main" icon={I.send} disabled={!!sendBlocker} title={sendBlocker ?? 'One combined purchase order per vendor, reviewed before it is sent'} onClick={() => void mail('ORDER', toSend).catch(() => undefined)}>Send all pending orders ({toSend.length})</Button>}
    >
      <SheetTable aria-label="STD Purchase orders sheet" width={2200} state={!visible.length && <SheetState noun="parts" filtered={lines.length > 0} onShowAll={showAll} title="No STD parts to order yet">
        Approved STD parts routed to you appear here; choose the winner on Get quotation first.
      </SheetState>}>
        <thead><tr>
          <th className="ui-tick-col" data-export="skip"><input type="checkbox" aria-label="Select all available PO parts" title="Tick every part without a purchase order" checked={allPicked} disabled={!manualEligible.length}
            ref={(box) => { if (box) box.indeterminate = manualPicked.length > 0 && !allPicked }}
            onChange={() => setSelected(allPicked ? [] : manualEligible.map((line) => line.id))} /></th>
          <StdPartHead sort={sort} />
          <SortHead sort={sort} name="status" label="Order status" className="min-w-[160px]" />
          <SortHead sort={sort} name="vendor" label="Vendor" className="min-w-[180px]" />
          <SortHead sort={sort} name="price" label="Unit price ₹" className="ui-num min-w-[150px]" />
          <SortHead sort={sort} name="lead" label="Lead time" title="The vendor's dispatch days after the PO + our transit days" className="min-w-[230px]" />
          <SortHead sort={sort} name="dispatch" label="Dispatch by" className="min-w-[150px]" />
          <SortHead sort={sort} name="arrival" label="Arrival" className="min-w-[130px]" />
          <SortHead sort={sort} name="action" label="Order" title="What can go out first" className="ui-go" exportSkip />
          <SortHead sort={sort} name="po" label="PO no." className="min-w-[150px]" />
          <SortHead sort={sort} name="placed" label="Placed date" className="min-w-[170px]" />
          <SortHead sort={sort} name="delay" label="Delay days" />
          <SortHead sort={sort} name="sourcing" label="Sourcing" />
          <SortHead sort={sort} name="orderQty" label="Order qty" className="ui-num" />
          <SortHead sort={sort} name="label" label="Label No." />
          <SortHead sort={sort} name="make" label="Make" />
          <SortHead sort={sort} name="category" label="Category" />
          <SortHead sort={sort} name="assembly" label="Assembly" />
        </tr></thead>
        <tbody>{paging.rows.map((line) => {
          const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
          const needsPrice = !!line.poSentAt && line.sourcing === 'Direct' && !quote?.price
          const draft = offline[line.id], before = fromLine(line), manual = line.poSource === 'manual'
          const issues = draft ? issuesAt(line) : undefined
          const dates = draft ? draftDates(draft) : undefined, shipState = dispatchState(line, todayIndia()), shipped = shippedQty(line)
          const changedCell = (key: keyof OfflinePoDraft) => !manual || draft[key] !== before[key]
          const ticked = selected.includes(line.id), marked = line.id === openLine
          const action = actionOf(line)
          return <tr key={line.id} className={tw(`part-row ${ticked || marked ? 'selected-row' : ''}`)} data-selected={ticked || marked ? 'true' : 'false'} onClick={() => follow(line.id)}>
            <td className="ui-tick-col" onClick={(event) => event.stopPropagation()}>{manualEligible.includes(line) && <input type="checkbox" data-export="skip" aria-label={`Select PO ${line.part.partNo}`} checked={ticked} onChange={() => toggle(line.id)} />}</td>
            <StdPartCell part={line.part} onOpen={() => setOpenLine(line.id)} />
            <td><Status signal={TONE_SIGNAL[orderTone(line)]}>{line.chosenVendorCode && !ready(line) && !line.poSentAt && !quoteHasLead(quote) ? 'Lead time needed' : stdStatus(line)}</Status>{manual && <small className="block text-muted">Off-system</small>}</td>
            {vendorCell(line)}
            {draft ? <PriceCell label={`Unit price for ${line.part.partNo}`} value={draft.price} onChange={(value) => patchOffline(line, { price: value })} pending={changedCell('price')} issue={issues!.price} />
              : <td className="ui-num" onDoubleClick={() => startOffline(line)}>{pricing === line.id ? <span className="inline-flex items-center gap-2" onClick={(event) => event.stopPropagation()}><input className={`${tw('field-control')} w-24`} aria-label={`Price for ${line.part.partNo}`} inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} /><button type="button" className="ui-link" disabled={busy || !!moneyIssue(price, { label: 'Unit price' })} onClick={() => void recordPrice(line).catch(() => undefined)}>Save</button><button type="button" className="ui-link" onClick={() => setPricing(null)}>Cancel</button></span>
                : quote?.price ? <span title={line.poSentAt && line.sentUnitPrice === '' && !manual ? 'Price recorded after a quantities-only PO; the sent email was unchanged.' : undefined}>₹{quote.price}{line.poSentAt && line.sentUnitPrice === '' && !manual && <small className="block text-muted">Recorded later</small>}</span>
                : needsPrice ? <button type="button" className="ui-link" onClick={(event) => { event.stopPropagation(); setPricing(line.id); setPrice('') }}>Record price</button> : '—'}</td>}
            {draft ? <LeadCell label={line.part.partNo} dispatch={draft.dispatchDays} transit={draft.transitDays} onChange={(dispatch, transit) => setDraftDays(line, draft, dispatch, transit)} pending={changedCell('dispatchDays') || changedCell('transitDays')} issue={issues!.lead}
                note={keptDay(line) ? <small className="block text-muted" data-export="skip">Older PO: delivery {stdDueDay(line)}</small> : <small className="ui-ask block" data-export="skip">As the vendor quoted</small>} />
              : <td onDoubleClick={() => startOffline(line)}><LeadText quote={line.poSentAt && line.transitDays !== undefined && quote ? { ...quote, transitDays: line.transitDays } : quote} empty="—" /></td>}
            <td className="tabular-nums" onDoubleClick={() => startOffline(line)}>{draft ? dates?.dispatch ?? '—' : dispatchDueDay(line) ?? '—'}
              {!draft && shipState && <small className="block"><Status signal={DISPATCH_SIGNAL[shipState]}>{shipState === 'In transit' ? `${shipped} of ${line.orderQty} dispatched` : shipState}</Status></small>}
              {!draft && !shipState && shipped > 0 && !stdComplete(line) && <small className="block text-muted">{shipped} of {line.orderQty} dispatched</small>}</td>
            <td className="tabular-nums" onDoubleClick={() => startOffline(line)}>{draft ? dates?.arrival ?? (keptDay(line) ? stdDueDay(line) : undefined) ?? '—' : line.poSentAt ? stdDueDay(line) ?? '—' : '—'}</td>
            <td className="ui-go" data-export="skip" onClick={(event) => event.stopPropagation()}>{'run' in action
              ? action.label === 'Direct order' ? <DirectButton look="soft" size="s" disabled={action.disabled} title={action.title} onClick={action.run} />
              : <button type="button" className="ui-link" disabled={action.disabled} title={action.title} onClick={action.run}><action.icon size={14} aria-hidden="true" /> {action.label}</button>
              : <span className="text-muted">{action.note}</span>}</td>
            {draft ? <TextCell label={`PO reference for ${line.part.partNo}`} value={draft.reference} placeholder="Optional" onChange={(value) => patchOffline(line, { reference: value })} pending={!!draft.reference && changedCell('reference')} />
              : <td onDoubleClick={() => startOffline(line)}>{line.poNumber ?? (manual ? 'No external ref.' : '—')}</td>}
            {draft ? <DateCell label={`Placed date for ${line.part.partNo}`} value={draft.placedDate} max={todayIndia()} onChange={(value) => patchOffline(line, { placedDate: value })} pending={changedCell('placedDate')} issue={issues!.placed} />
              : <td className="tabular-nums" onDoubleClick={() => startOffline(line)}>{stdDay(line.poSentAt) ?? '—'}</td>}
            <td><StdDelayBadge days={stdDelay(line)} /></td>
            <td>{line.sourcing === 'Direct' ? <DirectOrderBadge /> : 'RFQ'}</td>
            <td className="ui-num"><StdOrderQty line={line} lines={data.lines} /></td>
            <td>{line.part.shortForm || '—'}</td>
            <td>{line.part.make || '—'}</td>
            <td>{line.part.category}</td>
            <td>{line.part.assemblyName}</td>
          </tr>
        })}</tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" />
    {offlineRows.length > 0 && <StatusLine side="end"><div className={tw('sheet-save')} role="group" aria-label="Unsaved off-system records">
      <span className={tw('sheet-save-count')}><i aria-hidden="true" />{offlineRows.length} unsaved</span>
      {invalidCount > 0 && <StatusBadge tone="red">{invalidCount} to fix</StatusBadge>}
      <button className={tw('sheet-save-ghost')} type="button" disabled={busy} onClick={() => setOffline({})}><I.back size={15} aria-hidden="true" /><span>Discard</span></button>
      <Button kind="main" icon={I.save} disabled={busy || invalidCount > 0} title={invalidCount ? 'Fix the marked cells first' : 'Review and save, without email'} onClick={() => setReviewing(true)}>Save ({offlineRows.length})</Button>
    </div></StatusLine>}
    {opened && <SidePanel label={`${opened.part.partNo} details`} onClose={() => setOpenLine(null)}><div className="pn">
      <PanelHead title={stdPartLines(opened.part).main} line={stdPartLines(opened.part).rest} closeLabel="Close part details" onClose={() => setOpenLine(null)} />
      <div className="pn-body">
        <Section title="Order" aside={<Status signal={TONE_SIGNAL[orderTone(opened)]}>{stdStatus(opened)}</Status>}>
          {offline[opened.id] && <Note signal="todo">Off-system PO being recorded in the sheet: Save at its foot.</Note>}
          <Facts items={(() => {
            const quote = opened.quotes?.find((item) => item.vendorCode === opened.chosenVendorCode)
            return [
              ['Vendor', opened.chosenVendorCode ? vendorName(opened.chosenVendorCode) : ''],
              ['Unit price', quote?.price ? money(quote.price) : ''],
              ['Lead time', leadLine(opened.poSentAt && opened.transitDays !== undefined && quote ? { ...quote, transitDays: opened.transitDays } : quote)],
              ['Dispatch by', shownDay(dispatchDueDay(opened))],
              ['Arrival', shownDay(opened.poSentAt ? stdDueDay(opened) : undefined)],
              ['Dispatched', shippedQty(opened) ? `${shippedQty(opened)} of ${opened.orderQty}` : undefined],
              ['PO no.', opened.poNumber],
              ['Placed', shownDay(stdDay(opened.poSentAt))],
              ['Sourcing', `${opened.sourcing === 'Direct' ? 'Direct order' : 'RFQ'}${opened.poSource === 'manual' ? ' · off-system PO' : ''}`],
              ['Order qty', <StdOrderQty line={opened} lines={data.lines} />],
              ['Delay', stdDelay(opened) ? <StdDelayBadge days={stdDelay(opened)} /> : undefined],
            ] as const
          })()} />
        </Section>
        <Section title="Part">
          <Facts items={[['Part no.', opened.part.partNo], ['Model no.', opened.part.modelNo], ['Description', opened.part.description], ['Label No.', opened.part.shortForm], ['Make', opened.part.make], ['Category', opened.part.category], ['Assembly', opened.part.assemblyName]]} />
        </Section>
      </div>
      {(() => {
        const action = actionOf(opened)
        const record = !offline[opened.id] && !opened.poSentAt && editable(opened)
        if (!('run' in action) && !record) return null
        return <footer className="pn-foot">
          {record && <Button icon={I.clipboard} disabled={busy} onClick={() => startOffline(opened)}>Record off-system PO</Button>}
          {'run' in action && action.label === 'Direct order' && <DirectButton disabled={action.disabled} title={action.title} onClick={action.run} />}
          {'run' in action && action.label !== 'Direct order' && <Button kind={action.label === 'Undo' ? undefined : 'main'} icon={action.icon} disabled={action.disabled} title={action.title} onClick={action.run}>{action.label === 'Undo' ? 'Undo off-system changes' : action.label}</Button>}
        </footer>
      })()}
    </div></SidePanel>}
    {direct && <StdDirectDialog lines={direct} data={data} act={act} onClose={() => { setDirect(null); setSelected([]) }} />}
    {reviewing && <OfflineReview rows={offlineRows.map((line) => ({ id: line.id, partNo: line.part.partNo, name: stdPartLines(line.part).main, rest: stdPartLines(line.part).rest, correction: line.poSource === 'manual', items: changesOf(line) }))} requiresReason={dueCorrection} busy={busy} onClose={() => setReviewing(false)} onConfirm={saveOffline} />}
  </>
}

/** The review of off-system PO records before they are saved; one reason when a recorded arrival date moves. */
function OfflineReview({ rows, requiresReason, busy, onClose, onConfirm }: {
  rows: { id: string; partNo: string; name: string; rest: string; correction: boolean; items: { name: string; before?: string; after: string }[] }[]
  requiresReason: boolean; busy: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const [error, setError] = useState('')
  const problem = requiresReason && !reason.trim() ? 'Write why the arrival date changes.' : undefined
  const save = async () => {
    setTried(true)
    if (problem) return
    try { setError(''); await onConfirm(reason.trim()) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save these records.') }
  }
  const corrections = rows.filter((row) => row.correction).length
  return <Window id="std-offline-po-review" title="Save off-system purchase orders" line={`${rows.length} ${rows.length === 1 ? 'part' : 'parts'}${corrections ? ` · ${corrections} ${corrections === 1 ? 'correction' : 'corrections'}` : ''}`} busy={busy} onClose={onClose}
    summary="Record only. No email is sent."
    actions={<><Button disabled={busy} onClick={onClose}>Keep editing</Button><Button kind="main" icon={I.save} busy={busy} busyLabel="Saving…" disabled={tried && !!problem} onClick={() => void save()}>Save records</Button></>}>
    <ol className="ui-review" aria-label="Records to save">{rows.map((row) => <li key={row.id}>
      <strong>{row.name}<small>{row.correction ? 'Correction' : 'New record'}{row.rest ? ` · ${row.rest}` : ''}</small></strong>
      <Changes label={`Changes to ${row.partNo}`} items={row.items} />
    </li>)}</ol>
    {requiresReason && <Field label="Reason for the date correction" hint="A recorded PO's dispatch and arrival dates move with its placed day and lead time. One reason covers this save and is kept in each part's history." aside={`${reason.length} / ${LIMITS.reason}`} error={tried ? problem : undefined}>
      <textarea rows={3} maxLength={LIMITS.reason} value={reason} onChange={(event) => setReason(event.target.value)} />
    </Field>}
    {error && <Message>{error}</Message>}
  </Window>
}
