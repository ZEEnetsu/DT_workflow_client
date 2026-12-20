import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { I } from '../../shared/ui/icons'
import { demoUsers } from '../../data/demo'
import { groupPartsByAssembly } from '../../domain/grouping'
import { assemblyLabel } from '../../domain/orders'
import { batchFileLabel } from '../../domain/batches'
import { dayIssue, emailIssue, moneyIssue } from '../../domain/input-rules'
import { isDirect, orderBlocker, orderLock, partPriority, requiredPieces, winningQuote } from '../../domain/model'
import { deliveryStage, effectiveDue } from '../../domain/receiving'
import { mailNotice, sendBlocker, useMailStatus } from '../../lib/api'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { BusyIcon, DirectOrderBadge, money, PriorityBadge, shortDate } from '../../shared/components/ui'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { CountTabs } from '../../shared/ui/CountTabs'
import { DrawingCell } from '../../shared/ui/DrawingCell'
import { Message } from '../../shared/ui/Message'
import { PartCell, PartFlags, type PartFlag } from '../../shared/ui/PartCell'
import { SheetPage } from '../../shared/ui/SheetPage'
import { GroupRow, SheetState, SheetTable, useFolds } from '../../shared/ui/SheetTable'
import { useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Nil, Note, Status, TONE_SIGNAL, type Signal } from '../../shared/ui/Status'
import { useDemo } from '../../state/store'
import type { Part, Vendor } from '../../domain/types'
import { BatchMailProgress, BatchMailSummary } from './BatchMailSummary'
import { cancelRequestFlag } from './CancelRequest'
import { dueDisplay } from './columns'
import { DirectOrderDialog } from './DirectOrderDialog'
import { PartDrawer } from './PartDrawer'
import { reorderFlag } from './ReorderBadge'
import { useUnpricedConfirm } from './UnpricedConfirm'
import { VendorSendReview, sendGroups } from './VendorSendReview'
import { VendorInfoButton } from './VendorDetails'

type OrderState = 'Not ordered' | 'Delivery date needed' | 'Ready to order' | 'Ordered' | 'Partially received' | 'Delayed' | 'Received'
const ORDER_STATES: OrderState[] = ['Not ordered', 'Delivery date needed', 'Ready to order', 'Ordered', 'Partially received', 'Delayed', 'Received']
/** Sent orders follow receiving (Delayed past the due day); before that a part is ready (vendor and price chosen) or not ordered yet. */
export function orderState(part: Part): OrderState {
  const flow = part.ppc.vendor
  if (flow?.orderSentAt) { const stage = deliveryStage(flow); return stage === 'Not ordered' ? 'Ordered' : stage }
  if (!flow?.winningVendorCode) return 'Not ordered'
  return winningQuote(flow)?.expectedDate ? 'Ready to order' : 'Delivery date needed'
}
const stateSignal = (value: OrderState): Signal => TONE_SIGNAL[value === 'Received' ? 'green' : value === 'Delayed' ? 'red' : value === 'Not ordered' || value === 'Delivery date needed' ? 'amber' : 'blue']
/** No vendor and price chosen yet, and not ordered: these can be ordered directly. */
export const canOrderDirectly = (part: Part) => !part.ppc.vendor?.orderSentAt && !part.ppc.vendor?.winningVendorCode

/** Match the saved-data checks used by the combined PO send before presenting a row as ready. */
export function orderSendIssue(part: Part, vendors: Vendor[], unsaved = false): string | null {
  if (unsaved) return 'Save or discard this part’s unsaved changes before sending.'
  const blocker = orderBlocker(part)
  if (blocker) return blocker
  if (!part.drawing) return 'Add a PDF drawing before sending.'
  const flow = part.ppc.vendor!
  const code = flow.winningVendorCode!
  const vendor = vendors.find((item) => item.code === code)
  if (!vendor || vendor.deletedAt) return 'The chosen vendor is unavailable. Ask the Director to correct the vendor.'
  if (!vendor.email?.trim() || emailIssue(vendor.email)) return `${vendor.name} has no valid email address. Ask the Director to correct it in Vendors.`
  if (!isDirect(flow) && !flow.rfqSentTo?.[code]) return 'The winning vendor has no sent RFQ. Review the quotation before ordering.'
  const quote = winningQuote(flow)!
  if (quote.price && moneyIssue(quote.price)) return 'Correct the winning quotation unit price on Get quotation.'
  if (dayIssue(quote.expectedDate)) return 'Add a valid delivery date on Get quotation.'
  return null
}

/** Order filters; order status splits "sent" into the receiving steps. */
const orderFilterFields = (vendors: Vendor[]): FilterField<Part>[] => [
  { key: 'assembly', label: 'Assembly', values: (part) => part.assemblyName },
  { key: 'priority', label: 'Priority', values: (part) => partPriority(part), order: ['Urgent', 'High', 'Normal'] },
  { key: 'sourcing', label: 'Sourcing', values: (part) => isDirect(part.ppc.vendor) ? 'Direct order' : 'RFQ', order: ['RFQ', 'Direct order'] },
  { key: 'status', label: 'Order status', values: orderState, order: ORDER_STATES },
  { key: 'vendor', label: 'Vendor', values: (part) => part.ppc.vendor?.winningVendorCode, format: (code) => vendors.find((vendor) => vendor.code === code)?.name ?? code },
]

/** To send: the purchase order has not gone out. Sent: it has, and receiving follows it. */
type OrderTab = 'send' | 'sent' | 'all'
const ORDER_TABS: readonly OrderTab[] = ['send', 'sent', 'all']
const TAB_LABEL: Record<OrderTab, string> = { send: 'To send', sent: 'Sent', all: 'All' }
const inTab = (part: Part, tab: OrderTab) => tab === 'all' || (tab === 'sent') === !!part.ppc.vendor?.orderSentAt
const flagsOf = (part: Part) => [reorderFlag(part), cancelRequestFlag(part)].filter((flag): flag is PartFlag => !!flag)

/**
 * Every vendor-route part on the machine: send the purchase order for a chosen quotation, or order
 * directly from one vendor without quotations, one part or many at once. One Order cell says where the order
 * stands and what comes next.
 */
export function OrderPage() {
  const { state, drafts, sendOrderForPart, sending, sendAllPending, directOrder, mailBusy, batchSending, justSent, batchResult, loadedAt } = useDemo()
  const navigate = useNavigate()
  const mail = useMailStatus()
  const machineCode = state.selectedMachineCode
  const vendorParts = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && !!part.drawing && part.ppc.route === 'Vendor' && !!part.ppc.vendor)
  // Opens on the orders still to send, or on all of them when none is left.
  const firstTab = (): OrderTab => vendorParts.some((part) => inTab(part, 'send')) ? 'send' : 'all'
  const [tab, setTab] = useState<OrderTab>(firstTab)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [ordering, setOrdering] = useState<Part[] | null>(null)
  const [review, setReview] = useState<{ parts: Part[]; single?: string } | null>(null)
  const [openPart, setOpenPart] = useState<string | null>(null)
  const beside = useDetailsBeside()
  const unpricedConfirm = useUnpricedConfirm(state.vendors)
  // A completed order is read-only: nothing is ordered or sent for it any more.
  const lock = orderLock(state.machines, machineCode)
  const closed = lock?.reason ?? null
  // Rows whose purchase order the last send could not deliver offer to send it again.
  const failed = new Set(batchResult?.kind === 'order' && batchResult.machineCode === machineCode ? batchResult.response.results.filter((result) => !result.ok && result.status === 'failed').flatMap((result) => result.partIds) : [])
  const query = search.trim().toLowerCase()
  const searched = vendorParts.filter((part) => `${part.partNo} ${part.partName} ${part.assemblyName}`.toLowerCase().includes(query))
  const filterFields = useMemo(() => orderFilterFields(state.vendors), [state.vendors])
  const filters = useListFilters(filterFields, searched)
  const base = filters.apply(searched)
  const counts = Object.fromEntries(ORDER_TABS.map((key) => [key, base.filter((part) => inTab(part, key)).length])) as Record<OrderTab, number>
  const visible = base.filter((part) => inTab(part, tab))
  const paging = usePagination(visible, `${machineCode}|${tab}|${search}|${JSON.stringify(filters.selected)}`)
  const folds = useFolds(paging.exporting)
  const notice = mailNotice(mail)
  useOnChange([machineCode], () => { filters.clear(); setSelected(new Set()); setOpenPart(null); setTab(firstTab()) })
  const groups = groupPartsByAssembly(paging.rows)
  const sizeOf = new Map(groupPartsByAssembly(visible).map((group) => [group.key, group.parts.length]))
  const pending = vendorParts.filter((part) => part.ppc.vendor?.winningVendorCode && !part.ppc.vendor.orderSentAt)
  const issue = (part: Part) => orderSendIssue(part, state.vendors, Object.values(drafts).some((draft) => !!draft.patches[part.id]))
  const ready = pending.filter((part) => !issue(part))
  const blocked = pending.flatMap((part) => { const reason = issue(part); return reason ? [{ partNo: part.partNo, reason }] : [] })
  const sendAllBlocker = sendBlocker(mail, [mailBusy, 'Sending emails…'], [!pending.length, 'No order is waiting to be sent'], [!ready.length, 'No pending orders are ready. See the reasons below.'])
  const vendorOf = (code?: string) => state.vendors.find((vendor) => vendor.code === code)
  // Ticks only count on rows that can still be ordered directly and are on screen.
  const ticks = !closed && tab !== 'sent'
  const eligible = ticks ? visible.filter(canOrderDirectly) : []
  const picked = eligible.filter((part) => selected.has(part.id))
  const allPicked = eligible.length > 0 && picked.length === eligible.length
  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  // The part's details: a press on its name opens them; beside the sheet they follow the row in use.
  const shown = vendorParts.find((part) => part.id === openPart)
  const lastOpen = useRef(openPart)
  if (openPart) lastOpen.current = openPart
  const follow = (id: string) => { if (beside && openPart && openPart !== id) setOpenPart(id) }
  useSideButton('part details', visible.length ? () => setOpenPart((visible.find((part) => part.id === lastOpen.current) ?? visible[0]).id) : undefined)
  const showAll = () => { setSearch(''); filters.clear(); setTab('all') }

  /** The Order cell's second line: when it went, or what to do now. Excel gets it as the Order column. */
  const nextLine = (part: Part) => {
    const flow = part.ppc.vendor!
    if (flow.orderSentAt) return <span className="inline-flex items-center gap-1 text-muted">{justSent[part.id] && <I.okCircle size={14} aria-hidden="true" className={`text-positive-ink ${tw('success-pop')}`} />}Sent {shortDate(flow.orderSentAt)}{flow.poNumber ? ` · ${flow.poNumber}` : ''}</span>
    if (closed) return <span className="text-muted">{lock?.label}</span>
    if (canOrderDirectly(part)) return <button className="ui-link" type="button" data-export="skip" disabled={mailBusy} aria-label={`Direct order for ${part.partNo}`} title="Order from one vendor without quotations" onClick={(event) => { event.stopPropagation(); setOrdering([part]) }}><I.zap size={14} aria-hidden="true" /> Direct order</button>
    const blocker = issue(part)
    const busy = sending[part.id] === 'order'
    const rowBlocker = sendBlocker(mail, [!!blocker, blocker ?? ''], [busy || mailBusy, 'Sending emails…'])
    return <button className="ui-link" type="button" disabled={!!rowBlocker} aria-label={`Send order for ${part.partNo}`} title={rowBlocker ?? `Email purchase order to ${vendorOf(flow.winningVendorCode)?.name}`} onClick={(event) => { event.stopPropagation(); unpricedConfirm.confirm([part], () => setReview({ parts: [part], single: part.id })) }}><BusyIcon busy={busy} icon={failed.has(part.id) ? I.back : I.send} size={14} /> {busy ? 'Sending…' : failed.has(part.id) ? 'Retry' : 'Send order'}</button>
  }

  const columns = 10 + (ticks ? 1 : 0)
  return <>
    <SheetPage
      title="Purchase orders"
      line={pending.length > 0 && `${ready.length} ready of ${pending.length} pending`}
      notices={<>
        {lock && <Note signal={lock.held ? 'hold' : 'done'}>{closed}</Note>}
        {notice && <Note signal={TONE_SIGNAL[notice.tone]}>{notice.text}</Note>}
        {!!blocked.length && <Message signal="todo" title="Orders needing attention">
          <ul className="list-disc pl-5">{blocked.map((item) => <li key={item.partNo}><b>{item.partNo}</b>: {item.reason}</li>)}</ul>
        </Message>}
        <BatchMailProgress kind="order" vendors={new Set(ready.map((part) => part.ppc.vendor?.winningVendorCode)).size} />
        <BatchMailSummary kind="order" />
      </>}
      tabs={<CountTabs label="Purchase order lists" value={tab} onChange={setTab} tabs={ORDER_TABS.map((key) => ({ key, label: TAB_LABEL[key], count: counts[key], signal: key === 'send' && !closed ? 'todo' as const : undefined }))} />}
      picked={{ count: picked.length, onClear: () => setSelected(new Set()), actions: <Button icon={I.zap} disabled={mailBusy} title="Order the ticked parts from one vendor, without quotations" onClick={() => setOrdering(picked)}>Direct order ({picked.length})</Button> }}
      search={{ value: search, onChange: setSearch, placeholder: 'Search part or assembly' }}
      filters={filters}
      download={{ name: `Purchase orders ${batchFileLabel(state.machines, machineCode)}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      more={[{ label: 'Get quotation', icon: I.quote, onSelect: () => navigate('/ppc/quotations') }]}
      actions={!closed && <Button kind="main" icon={I.send} busy={batchSending === 'order'} busyLabel="Sending orders…" disabled={!!sendAllBlocker} title={sendAllBlocker ?? 'One combined purchase order per vendor for all ready pending parts on this machine'} onClick={() => unpricedConfirm.confirm(ready, () => setReview({ parts: ready }))}>Send all pending orders ({ready.length})</Button>}
      loadedAt={loadedAt}
    >
      <SheetTable width={1500} state={!visible.length && <SheetState noun="parts" filtered={vendorParts.length > 0} onShowAll={showAll} title="No vendor-route parts yet">
        Route parts to Vendor on <Link className="ui-link" to="/ppc">Production planning</Link>.
      </SheetState>}>
        <thead><tr>
          {ticks && <th className="ui-tick-col" data-export="skip"><input type="checkbox" aria-label="Tick every part without an order" title="Tick every part without an order" disabled={!eligible.length} checked={allPicked}
            ref={(box) => { if (box) box.indeterminate = picked.length > 0 && !allPicked }}
            onChange={() => setSelected(allPicked ? new Set() : new Set(eligible.map((part) => part.id)))} /></th>}
          <th className="ui-part-col" data-export-columns="Part no.|Preview|Part name">Part</th>
          <th data-export-columns="Order status|Order">Order</th>
          <th>Vendor</th>
          <th className="ui-num">Unit price</th>
          <th>Delivery date</th>
          <th>Priority</th>
          <th className="ui-num">Qty</th>
          <th className="ui-num">Batch qty</th>
          <th>Assembly</th>
          <th>Drawing</th>
        </tr></thead>
        <tbody>{groups.flatMap((group) => [
          <GroupRow key={`assembly-${group.key}`} columns={columns} name={group.name} open={folds.isOpen(group.key)} onToggle={() => folds.toggle(group.key)}
            note={`${assemblyLabel(machineCode, group.code)}, ${sizeOf.get(group.key)} ${sizeOf.get(group.key) === 1 ? 'part' : 'parts'}`}
            exportAs={`${assemblyLabel(machineCode, group.code)} · ${group.name} · ${group.parts.length} ${group.parts.length === 1 ? 'part' : 'parts'}`} />,
          ...(folds.isOpen(group.key) ? group.parts : []).map((part) => {
            const flow = part.ppc.vendor!
            const quote = winningQuote(flow)
            const vendor = vendorOf(flow.winningVendorCode)
            const flags = flagsOf(part)
            // A completed order takes no more orders, so a chosen vendor there is not 'ready'.
            const current = orderState(part), status = closed && (current === 'Ready to order' || current === 'Delivery date needed') ? 'Not ordered' : current
            const open = part.id === openPart
            return <tr className={tw(`part-row ${open ? 'selected-row' : ''}`)} data-selected={open ? 'true' : 'false'} data-part-row={part.id} key={part.id} onClick={() => follow(part.id)}>
              {ticks && <td className="ui-tick-col">{canOrderDirectly(part) && <input type="checkbox" data-export="skip" aria-label={`Tick ${part.partNo} for a direct order`} checked={selected.has(part.id)} onClick={(event) => event.stopPropagation()} onChange={() => toggle(part.id)} />}</td>}
              <td className="ui-part-col"><PartCell part={part} flags={flags} onOpen={() => setOpenPart(part.id)} /></td>
              <td className="ui-order">
                <span data-export-part="Order status"><span className="ui-order-status" data-export-value={[isDirect(flow) && 'Direct order', status].filter(Boolean).join(' · ')}>
                  <Status signal={closed && status === 'Not ordered' ? 'idle' : stateSignal(status)}>{status}</Status>
                  {isDirect(flow) && <DirectOrderBadge />}
                </span></span>
                <span className="ui-order-next" data-export-part="Order">{nextLine(part)}</span>
                <PartFlags flags={flags} />
              </td>
              <td>{flow.winningVendorCode
                ? <span className="ui-vendor">
                  <span><strong title={vendor?.name ?? flow.winningVendorCode}>{vendor?.name ?? flow.winningVendorCode}</strong>{vendor && <VendorInfoButton vendor={vendor} />}</span>
                  <small title={vendor?.email || undefined}>{vendor?.email || 'No email — add it in Vendors'}</small>
                </span>
                : <span className="text-muted">{flow.rfqSentAt ? 'Quotation in progress' : 'Not chosen'}</span>}</td>
              <td className="ui-num">{quote?.price ? money(quote.price) : <Nil />}</td>
              <td>{effectiveDue(flow) ? dueDisplay(flow) : flow.winningVendorCode && !closed ? <Link className="ui-link" to={`/ppc/quotations?part=${encodeURIComponent(part.id)}`} onClick={(event) => event.stopPropagation()}>Add delivery date</Link> : flow.winningVendorCode ? <span className="text-muted">Add on Get quotation</span> : <Nil />}</td>
              <td><PriorityBadge priority={partPriority(part)} /></td>
              <td className="ui-num">{part.quantity}</td>
              <td className="ui-num">{requiredPieces(part)}</td>
              <td>{part.assemblyName}</td>
              <td><DrawingCell drawing={part.drawing} nameOnly /></td>
            </tr>
          }),
        ])}</tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" />
    {shown && <PartDrawer key={shown.id} part={shown} onClose={() => setOpenPart(null)} />}
    {ordering && <DirectOrderDialog parts={ordering} vendors={state.vendors} blocker={sendBlocker(mail)} onClose={() => setOrdering(null)} onOrder={async (order) => {
      await directOrder(ordering.map((part) => part.id), order)
      setSelected(new Set())
    }} />}
    {review && <VendorSendReview kind="order" groups={sendGroups('order', review.parts)} vendors={state.vendors} onClose={() => setReview(null)} onConfirm={async (terms) => { if (review.single) { const sent = await sendOrderForPart(review.single, demoUsers.ppc, terms); if (!sent) throw new Error('Purchase order was not sent. Review the result on this sheet.') } else await sendAllPending('order', undefined, terms) }} />}
    {unpricedConfirm.dialog}
  </>
}
