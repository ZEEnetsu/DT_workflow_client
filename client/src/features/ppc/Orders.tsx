import { tw } from '../../shared/styles/classes'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ArrowUpRight, Award, CheckCircle2, PackageCheck, Send, Truck } from 'lucide-react'
import { demoUsers } from '../../data/demo'
import { groupPartsByAssembly } from '../../domain/grouping'
import { isDirect, orderBlocker, winningQuote } from '../../domain/model'
import { mailNotice, sendBlocker, useMailStatus } from '../../lib/api'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { ListHeader } from '../../shared/components/ListHeader'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { BatchMailProgress, BatchMailSummary } from './BatchMailSummary'
import { useDemo } from '../../state/store'
import type { Part, Vendor } from '../../domain/types'
import { AttachmentButton, BusyIcon, money, PageHeading, PartPreview, SearchBox, shortDate, StatCard, StatusBadge } from '../../shared/components/ui'

type OrderState = 'To send' | 'Sent' | 'Delivered'
const orderState = (part: Part): OrderState => !part.ppc.vendor?.orderSentAt ? 'To send' : part.ppc.vendor.deliveryStatus === 'Delivered' ? 'Delivered' : 'Sent'

/** Order filters; order status splits "sent" into the delivery steps. */
const orderFilterFields = (vendors: Vendor[]): FilterField<Part>[] => [
  { key: 'assembly', label: 'Assembly', values: (part) => part.assemblyName },
  { key: 'priority', label: 'Priority', values: (part) => part.priority, order: ['Urgent', 'High', 'Normal'] },
  { key: 'sourcing', label: 'Sourcing', values: (part) => isDirect(part.ppc.vendor) ? 'Direct order' : 'RFQ', order: ['RFQ', 'Direct order'] },
  { key: 'status', label: 'Order status', values: (part) => part.ppc.vendor?.orderSentAt ? part.ppc.vendor.deliveryStatus : 'To send', order: ['To send', 'Ordered', 'In transit', 'Delayed', 'Delivered'] },
  { key: 'winner', label: 'Winning vendor', values: (part) => part.ppc.vendor?.winningVendorCode, format: (code) => vendors.find((vendor) => vendor.code === code)?.name ?? code },
]

/** Locked winning quotations, ready for the purchase-order email. */
export function OrderPage() {
  const { state, sendOrderForPart, sending, sendAllPending, mailBusy, batchSending, justSent } = useDemo()
  const mail = useMailStatus()
  const [search, setSearch] = useState('')
  const machineCode = state.selectedMachineCode
  const winners = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && !!part.drawing && part.ppc.route === 'Vendor' && !!part.ppc.vendor?.winningVendorCode)
  const searched = winners.filter((part) => `${part.partNo} ${part.partName} ${part.assemblyName}`.toLowerCase().includes(search.trim().toLowerCase()))
  const filterFields = useMemo(() => orderFilterFields(state.vendors), [state.vendors])
  const filters = useListFilters(filterFields, searched)
  const visible = filters.apply(searched)
  const notice = mailNotice(mail)
  useEffect(() => { filters.clear() }, [machineCode])
  const groups = groupPartsByAssembly(visible)
  const ready = winners.filter((part) => !orderBlocker(part))
  const sendAllBlocker = sendBlocker(mail, [mailBusy, 'Sending emails…'], [!winners.some((part) => !part.ppc.vendor?.orderSentAt), 'No winning quotation is pending'])
  const count = (value: OrderState) => winners.filter((part) => orderState(part) === value).length
  const vendorOf = (code?: string) => state.vendors.find((vendor) => vendor.code === code)

  return <>
    <PageHeading eyebrow={`PPC / SOURCING / ${machineCode}`} title="Order" aside={<Link className={tw("button button-secondary")} to="/ppc/quotations"><Award size={16} /> Get quotation <ArrowUpRight size={15} /></Link>} />
    <div className={tw("stat-grid")}>
      <StatCard icon={<Award size={19} />} label="Winners locked" value={winners.length} detail="Chosen on Get quotation" />
      <StatCard icon={<Send size={19} />} label="Orders to send" value={count('To send')} detail="Purchase order email pending" tone="amber" animatedPending />
      <StatCard icon={<Truck size={19} />} label="Orders sent" value={count('Sent')} detail="Awaiting delivery" tone="purple" />
      <StatCard icon={<PackageCheck size={19} />} label="Delivered" value={count('Delivered')} detail="Received from vendors" tone="green" />
    </div>

    <section className={tw("surface table-surface")}>
      <ListHeader
        title="Winning quotations"
        count={winners.length}
        search={<SearchBox value={search} onChange={setSearch} />}
        filters={filters}
        actions={<button className={tw("button button-primary toolbar-button")} type="button" disabled={!!sendAllBlocker} title={sendAllBlocker ?? 'One combined purchase order per vendor for all ready pending parts on this machine'} onClick={() => void sendAllPending('order')}><BusyIcon busy={batchSending === 'order'} icon={Send} /> {batchSending === 'order' ? 'Sending orders…' : mailBusy ? 'Sending emails…' : `Send all pending orders (${winners.filter((part) => !part.ppc.vendor?.orderSentAt).length})`}</button>}
        meta={<><span><b>{visible.length}</b> of {winners.length} quotations · {groups.length} assemblies</span><span className="inline-flex flex-wrap items-center gap-2">{notice && <StatusBadge tone={notice.tone}>{notice.text}</StatusBadge>}{ready.length > 0 && <span>{ready.length} ready to order</span>}</span></>}
      />
      <BatchMailProgress kind="order" vendors={new Set(ready.map((part) => part.ppc.vendor?.winningVendorCode)).size} />
      <BatchMailSummary kind="order" />
      <ScrollableTable>
        <table className={tw("data-table order-table")}>
          <thead><tr><th className={tw("sticky-col sticky-head")}>Part no.</th><th>Preview</th><th>Assembly</th><th>Part name</th><th className={tw("number-col")}>Qty</th><th>Drawing</th><th>Winning vendor</th><th className={tw("number-col")}>Unit price</th><th>Delivery date</th><th>Order status</th><th>Order email</th><th className={tw("action-col")}>Open</th></tr></thead>
          <tbody>{groups.flatMap((group) => [<tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}><td colSpan={12}><span className={tw("assembly-group-code")}>{machineCode}-{group.code}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? 'part' : 'parts'}</span></td></tr>, ...group.parts.map((part) => {
            const flow = part.ppc.vendor!
            const quote = winningQuote(flow)
            const vendor = vendorOf(flow.winningVendorCode)
            const blocker = orderBlocker(part)
            const busy = sending[part.id] === 'order'
            const rowBlocker = sendBlocker(mail, [!!blocker, blocker ?? ''], [busy || mailBusy, 'Sending emails…'])
            return <tr className={tw("part-row")} key={part.id}>
              <td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{part.partNo}</span></td>
              <td><PartPreview part={part} /></td>
              <td>{part.assemblyName}</td>
              <td><strong className={tw("part-name")}>{part.partName}</strong></td>
              <td className={tw("number-col quantity-cell")}>{part.quantity}</td>
              <td><AttachmentButton attachment={part.drawing} label="View PDF" /></td>
              <td><span className={tw("quote-vendor")}><strong className="inline-flex items-center gap-2">{vendor?.name ?? flow.winningVendorCode}{isDirect(flow) && <StatusBadge tone="purple">Direct</StatusBadge>}</strong><small>{vendor?.email || 'No email — add it in Vendors'}</small></span></td>
              <td className={tw("number-col")}>{money(quote?.price)}</td>
              <td>{quote?.expectedDate ? shortDate(quote.expectedDate) : <span className={tw("muted-cell")}>Add on Get quotation</span>}</td>
              <td>{flow.orderSentAt
                ? <StatusBadge tone={flow.deliveryStatus === 'Delivered' ? 'green' : flow.deliveryStatus === 'Delayed' ? 'red' : 'blue'}>{flow.deliveryStatus}</StatusBadge>
                : <StatusBadge tone="amber">Not sent</StatusBadge>}</td>
              <td>{flow.orderSentAt
                ? <span className={`${tw("muted-cell")} inline-flex items-center gap-1`}>{justSent[part.id] && <CheckCircle2 size={14} aria-hidden="true" className={`text-positive-ink ${tw('success-pop')}`} />}Sent {shortDate(flow.orderSentAt)}{flow.poNumber ? ` · ${flow.poNumber}` : ''}</span>
                : <button className={tw("attachment-link")} type="button" disabled={!!rowBlocker} aria-label={`Send order for ${part.partNo}`} title={rowBlocker ?? `Email purchase order to ${vendor?.name}`} onClick={() => sendOrderForPart(part.id, demoUsers.ppc)}><BusyIcon busy={busy} icon={Send} size={14} /> {busy ? 'Sending…' : 'Send order'}</button>}</td>
              <td className={tw("action-col")}><Link className={tw("table-action")} aria-label={`Open PPC row ${part.partNo}`} title="Open this part in Production planning" to={`/ppc?part=${part.id}`}><ArrowUpRight size={15} /></Link></td>
            </tr>
          })])}</tbody>
        </table>
        {!visible.length && <div className={tw("empty-table")}>{winners.length ? <>No orders match. <button type="button" className={tw("text-link")} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></> : 'No winning quotations yet.'}</div>}
      </ScrollableTable>
    </section>
  </>
}
