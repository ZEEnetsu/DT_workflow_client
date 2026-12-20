import { tw } from '../../shared/styles/classes'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ArrowUpRight, Award, CheckCircle2, PackageCheck, RotateCcw, Send, Truck, Zap } from 'lucide-react'
import { demoUsers } from '../../data/demo'
import { groupPartsByAssembly } from '../../domain/grouping'
import { assemblyLabel, orderLabel } from '../../domain/orders'
import { batchFileLabel } from '../../domain/batches'
import { dayIssue, emailIssue, moneyIssue } from '../../domain/input-rules'
import { isDirect, orderBlocker, orderLock, partPriority, requiredPieces, winningQuote } from '../../domain/model'
import { deliveryStage, effectiveDue } from '../../domain/receiving'
import { mailNotice, sendBlocker, useMailStatus } from '../../lib/api'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { BatchMailProgress, BatchMailSummary } from './BatchMailSummary'
import { CancelRequestBadge } from './CancelRequest'
import { dueDisplay } from './columns'
import { DirectOrderDialog } from './DirectOrderDialog'
import { ReorderBadge } from './ReorderBadge'
import { useUnpricedConfirm } from './UnpricedConfirm'
import { VendorSendReview, sendGroups } from './VendorSendReview'
import { PartOpenButton } from './PartOpenButton'
import { VendorInfoButton } from './VendorDetails'
import { useDemo } from '../../state/store'
import type { Part, Vendor } from '../../domain/types'
import { AttachmentButton, BusyIcon, DirectOrderBadge, money, PageHeading, PartPreview, PriorityBadge, SearchBox, shortDate, StatCard, StatusBadge } from '../../shared/components/ui'
import { useOnChange } from '../../shared/hooks/useOnChange'

type OrderState = 'Not ordered' | 'Delivery date needed' | 'Ready to order' | 'Ordered' | 'Partially received' | 'Delayed' | 'Received'
const ORDER_STATES: OrderState[] = ['Not ordered', 'Delivery date needed', 'Ready to order', 'Ordered', 'Partially received', 'Delayed', 'Received']
/** Sent orders follow receiving (Delayed past the due day); before that a part is ready (vendor and price chosen) or not ordered yet. */
export function orderState(part: Part): OrderState {
  const flow = part.ppc.vendor
  if (flow?.orderSentAt) { const stage = deliveryStage(flow); return stage === 'Not ordered' ? 'Ordered' : stage }
  if (!flow?.winningVendorCode) return 'Not ordered'
  return winningQuote(flow)?.expectedDate ? 'Ready to order' : 'Delivery date needed'
}
const stateTone = (value: OrderState) => value === 'Received' ? 'green' : value === 'Delayed' ? 'red' : value === 'Not ordered' || value === 'Delivery date needed' ? 'amber' : 'blue'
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

/**
 * Every vendor-route part on the machine: send the purchase order for a chosen quotation, or order
 * directly from one vendor without quotations, one part or many at once.
 */
export function OrderPage() {
  const { state, drafts, sendOrderForPart, sending, sendAllPending, directOrder, mailBusy, batchSending, justSent, batchResult } = useDemo()
  const mail = useMailStatus()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [ordering, setOrdering] = useState<Part[] | null>(null)
  const [review, setReview] = useState<{ parts: Part[]; single?: string } | null>(null)
  const unpricedConfirm = useUnpricedConfirm(state.vendors)
  const machineCode = state.selectedMachineCode
  // A completed order is read-only: nothing is ordered or sent for it any more.
  const lock = orderLock(state.machines, machineCode)
  const closed = lock?.reason ?? null
  // Rows whose purchase order the last send could not deliver offer to send it again.
  const failed = new Set(batchResult?.kind === 'order' && batchResult.machineCode === machineCode ? batchResult.response.results.filter((result) => !result.ok && result.status === 'failed').flatMap((result) => result.partIds) : [])
  const vendorParts = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && !!part.drawing && part.ppc.route === 'Vendor' && !!part.ppc.vendor)
  const searched = vendorParts.filter((part) => `${part.partNo} ${part.partName} ${part.assemblyName}`.toLowerCase().includes(search.trim().toLowerCase()))
  const filterFields = useMemo(() => orderFilterFields(state.vendors), [state.vendors])
  const filters = useListFilters(filterFields, searched)
  const visible = filters.apply(searched)
  const paging = usePagination(visible, `${machineCode}|${search}|${JSON.stringify(filters.selected)}`)
  const notice = mailNotice(mail)
  useOnChange([machineCode], () => { filters.clear(); setSelected(new Set()) })
  const groups = groupPartsByAssembly(paging.rows)
  const pending = vendorParts.filter((part) => part.ppc.vendor?.winningVendorCode && !part.ppc.vendor.orderSentAt)
  const issue = (part: Part) => orderSendIssue(part, state.vendors, Object.values(drafts).some((draft) => !!draft.patches[part.id]))
  const ready = pending.filter((part) => !issue(part))
  const blocked = pending.flatMap((part) => { const reason = issue(part); return reason ? [{ partNo: part.partNo, reason }] : [] })
  const sendAllBlocker = sendBlocker(mail, [mailBusy, 'Sending emails…'], [!pending.length, 'No order is waiting to be sent'], [!ready.length, 'No pending orders are ready. See the reasons below.'])
  const count = (...values: OrderState[]) => vendorParts.filter((part) => values.includes(orderState(part))).length
  const vendorOf = (code?: string) => state.vendors.find((vendor) => vendor.code === code)
  // Ticks only count on rows that can still be ordered directly and are on screen.
  const eligible = closed ? [] : visible.filter(canOrderDirectly)
  const picked = eligible.filter((part) => selected.has(part.id))
  const allPicked = eligible.length > 0 && picked.length === eligible.length
  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  return <>
    <PageHeading eyebrow={`PPC / SOURCE / ${orderLabel(machineCode)}`} title="Purchase orders" aside={<Link className={tw("button button-secondary")} to="/ppc/quotations"><Award size={16} /> Get quotation <ArrowUpRight size={15} /></Link>} />
    <div className={tw("stat-grid")}>
      <StatCard icon={<Award size={19} />} label="Vendor parts" value={vendorParts.length} detail="On the vendor route" />
      <StatCard icon={<Send size={19} />} label="Orders to send" value={count('Not ordered', 'Delivery date needed', 'Ready to order')} detail="Purchase order not sent" tone="amber" animatedPending />
      <StatCard icon={<Truck size={19} />} label="Orders sent" value={count('Ordered', 'Delayed')} detail="Awaiting receipt" tone="purple" />
      <StatCard icon={<PackageCheck size={19} />} label="Received" value={count('Received')} detail="Handed to Quality" tone="green" />
    </div>

    <section className={tw("surface table-surface")}>
      <ListHeader
        title="Purchase orders"
        count={vendorParts.length}
        download={{ name: `Purchase orders ${batchFileLabel(state.machines, machineCode)}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        search={<SearchBox value={search} onChange={setSearch} />}
        filters={filters}
        actions={closed ? <StatusBadge tone={lock?.held ? "amber" : "neutral"}>{closed}</StatusBadge> : <>
          <button className={tw("button button-secondary toolbar-button")} type="button" disabled={!picked.length || mailBusy} title={picked.length ? 'Order the ticked parts from one vendor, without quotations' : 'Tick parts that have no order yet'} onClick={() => setOrdering(picked)}><Zap size={16} /> Direct order{picked.length ? ` (${picked.length})` : ''}</button>
          <button className={tw("button button-primary toolbar-button")} type="button" disabled={!!sendAllBlocker} title={sendAllBlocker ?? 'One combined purchase order per vendor for all ready pending parts on this machine'} onClick={() => unpricedConfirm.confirm(ready, () => setReview({ parts: ready }))}><BusyIcon busy={batchSending === 'order'} icon={Send} /> {batchSending === 'order' ? 'Sending orders…' : mailBusy ? 'Sending emails…' : `Send all pending orders (${ready.length})`}</button>
        </>}
        meta={<><span><b>{visible.length}</b> of {vendorParts.length} parts · {groups.length} assemblies{picked.length ? <> · <b>{picked.length}</b> ticked</> : null}</span><span className="inline-flex flex-wrap items-center gap-2">{notice && <StatusBadge tone={notice.tone}>{notice.text}</StatusBadge>}{pending.length > 0 && <span>{ready.length} ready of {pending.length} pending</span>}</span></>}
      />
      {!!blocked.length && <div className="border-t border-line-soft px-5 py-3 text-small text-muted" role="status"><strong className="text-ink-soft">Orders needing attention:</strong><ul className="mt-1 list-disc pl-5">{blocked.map((item) => <li key={item.partNo}><b>{item.partNo}</b>: {item.reason}</li>)}</ul></div>}
      <BatchMailProgress kind="order" vendors={new Set(ready.map((part) => part.ppc.vendor?.winningVendorCode)).size} />
      <BatchMailSummary kind="order" />
      <ScrollableTable>
        <table className={tw("data-table order-table")}>
          <thead><tr><th className={tw("mfg-pin-no sticky-head")}><input type="checkbox" data-export="skip" className="mr-2 accent-accent align-middle" aria-label="Tick every part without an order" disabled={!eligible.length} checked={allPicked} onChange={() => setSelected(allPicked ? new Set() : new Set(eligible.map((part) => part.id)))} />Part no.</th><th className={tw("mfg-pin-preview sticky-head")}>Preview</th><th className={tw("mfg-pin-name sticky-head")}>Part name</th><th>Assembly</th><th>Priority</th><th className={tw("number-col")}>Qty</th><th className={tw("number-col")}>Batch qty</th><th>Drawing</th><th>Vendor</th><th className={tw("number-col")}>Unit price</th><th>Delivery date</th><th>Order status</th><th>Order</th><th className={tw("action-col")} data-export="skip">Open</th></tr></thead>
          <tbody>{groups.flatMap((group) => [<tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}><td colSpan={14}><span className={tw("group-row-label")}><span className={tw("assembly-group-code")}>{assemblyLabel(machineCode, group.code)}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? 'part' : 'parts'}</span></span></td></tr>, ...group.parts.map((part) => {
            const flow = part.ppc.vendor!
            const quote = winningQuote(flow)
            const vendor = vendorOf(flow.winningVendorCode)
            const blocker = issue(part)
            const busy = sending[part.id] === 'order'
            const rowBlocker = sendBlocker(mail, [!!blocker, blocker ?? ''], [busy || mailBusy, 'Sending emails…'])
            const direct = !closed && canOrderDirectly(part)
            // A completed order takes no more orders, so a chosen vendor there is not 'ready'.
            const state = orderState(part), status = closed && (state === 'Ready to order' || state === 'Delivery date needed') ? 'Not ordered' : state
            return <tr className={tw("part-row")} key={part.id}>
              <td className={tw("mfg-pin-no sticky-body")}><span className="inline-flex items-center gap-2">{direct
                ? <input type="checkbox" data-export="skip" className="accent-accent" aria-label={`Tick ${part.partNo} for a direct order`} checked={selected.has(part.id)} onChange={() => toggle(part.id)} />
                : <span className="inline-block size-[13px]" aria-hidden="true" />}<span className={tw("part-code")}>{part.partNo}</span></span></td>
              <td className={tw("mfg-pin-preview sticky-body")}><PartPreview part={part} /></td>
              <td className={tw("mfg-pin-name sticky-body")} title={part.partName}><span className="flex min-w-0 items-center gap-1.5"><strong className={tw("part-name")}>{part.partName}</strong><ReorderBadge part={part} /><CancelRequestBadge part={part} /></span></td>
              <td>{part.assemblyName}</td>
              <td><PriorityBadge priority={partPriority(part)} /></td><td className={tw("number-col quantity-cell")}>{part.quantity}</td>
              <td className={tw("number-col quantity-cell")}>{requiredPieces(part)}</td>
              <td><AttachmentButton attachment={part.drawing} label="View PDF" /></td>
              <td>{flow.winningVendorCode
                ? <span className="flex items-start gap-2"><span className={tw("quote-vendor")}><strong>{vendor?.name ?? flow.winningVendorCode}</strong><small>{vendor?.email || 'No email — add it in Vendors'}</small></span>{vendor && <VendorInfoButton vendor={vendor} />}</span>
                : <span className={tw("muted-cell")}>{flow.rfqSentAt ? 'Quotation in progress' : 'Not chosen'}</span>}</td>
              <td className={tw("number-col")}>{quote?.price ? money(quote.price) : <span className={tw("muted-cell")}>—</span>}</td>
              <td>{effectiveDue(flow) ? dueDisplay(flow) : flow.winningVendorCode && !closed ? <Link className={tw("attachment-link")} to={`/ppc/quotations?part=${encodeURIComponent(part.id)}`}>Add delivery date</Link> : <span className={tw("muted-cell")}>{flow.winningVendorCode ? 'Add on Get quotation' : '—'}</span>}</td>
              <td><span className="inline-flex flex-wrap items-center gap-1">{isDirect(flow) && <DirectOrderBadge />}<StatusBadge tone={stateTone(status)}>{status}</StatusBadge></span></td>
              <td>{flow.orderSentAt
                ? <span className={`${tw("muted-cell")} inline-flex items-center gap-1`}>{justSent[part.id] && <CheckCircle2 size={14} aria-hidden="true" className={`text-positive-ink ${tw('success-pop')}`} />}Sent {shortDate(flow.orderSentAt)}{flow.poNumber ? ` · ${flow.poNumber}` : ''}</span>
                : closed ? <span className={tw("muted-cell")}>{lock?.label}</span>
                : direct
                  ? <button className={tw("attachment-link")} type="button" data-export="skip" disabled={mailBusy} aria-label={`Direct order for ${part.partNo}`} title="Order from one vendor without quotations" onClick={() => setOrdering([part])}><Zap size={14} /> Direct order</button>
                  : <button className={tw("attachment-link")} type="button" disabled={!!rowBlocker} aria-label={`Send order for ${part.partNo}`} title={rowBlocker ?? `Email purchase order to ${vendor?.name}`} onClick={() => unpricedConfirm.confirm([part], () => setReview({ parts: [part], single: part.id }))}><BusyIcon busy={busy} icon={failed.has(part.id) ? RotateCcw : Send} size={14} /> {busy ? 'Sending…' : failed.has(part.id) ? 'Retry' : 'Send order'}</button>}</td>
              <td className={tw("action-col")}><PartOpenButton part={part} /></td>
            </tr>
          })])}</tbody>
        </table>
        {!visible.length && <div className={tw("empty-table")}>{vendorParts.length ? <>No parts match. <button type="button" className={tw("text-link")} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></> : 'No vendor-route parts yet.'}</div>}
      </ScrollableTable>
      <Pagination {...paging} />
    </section>
    {ordering && <DirectOrderDialog parts={ordering} vendors={state.vendors} blocker={sendBlocker(mail)} onClose={() => setOrdering(null)} onOrder={async (order) => {
      await directOrder(ordering.map((part) => part.id), order)
      setSelected(new Set())
    }} />}
    {review && <VendorSendReview kind="order" groups={sendGroups('order', review.parts)} vendors={state.vendors} onClose={() => setReview(null)} onConfirm={async (terms) => { if (review.single) { const sent = await sendOrderForPart(review.single, demoUsers.ppc, terms); if (!sent) throw new Error('Purchase order was not sent. Review the result on this sheet.') } else await sendAllPending('order', undefined, terms) }} />}
    {unpricedConfirm.dialog}
  </>
}
