import { tw } from '../../shared/styles/classes'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowUpRight, Award, CheckCircle2, History, Mail, Send, Truck, Users } from 'lucide-react'
import { demoUsers } from '../../data/demo'
import { groupPartsByAssembly } from '../../domain/grouping'
import { assemblyLabel, orderLabel } from '../../domain/orders'
import { batchFileLabel } from '../../domain/batches'
import { isDirect, orderBlocker, orderLock, partPriority, requiredPieces, unsentVendors } from '../../domain/model'
import { mailNotice, sendBlocker, useMailStatus } from '../../lib/api'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { BatchMailProgress, BatchMailSummary } from './BatchMailSummary'
import { ReorderBadge } from './ReorderBadge'
import { useUnpricedConfirm } from './UnpricedConfirm'
import { VendorSendReview, sendGroups } from './VendorSendReview'
import { PartOpenButton } from './PartOpenButton'
import { SelectionHint, SheetCell, SheetHeader } from '../../shared/sheet/SheetParts'
import { SheetSaveActions } from '../../shared/sheet/SheetSave'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { useSheet } from '../../shared/sheet/useSheet'
import { useDemo } from '../../state/store'
import { isQuoteField, quoteColumns, VENDOR_SLOTS } from './quoteColumns'
import { lockedColumns } from './columns'
import type { Part, Vendor } from '../../domain/types'
import { AttachmentButton, BusyIcon, PageHeading, PartPreview, PriorityBadge, SearchBox, shortDate, StatCard, StatusBadge } from '../../shared/components/ui'
import { useOnChange } from '../../shared/hooks/useOnChange'

type Stage = 'Needs vendors' | 'Ready for RFQ' | 'Awaiting prices' | 'Choose winner' | 'Winner locked' | 'Direct order' | 'Ready to order' | 'Ordered'
const stages: Stage[] = ['Needs vendors', 'Ready for RFQ', 'Awaiting prices', 'Choose winner', 'Winner locked', 'Direct order', 'Ready to order', 'Ordered']
const stageTone = { 'Needs vendors': 'amber', 'Ready for RFQ': 'blue', 'Awaiting prices': 'neutral', 'Choose winner': 'amber', 'Winner locked': 'purple', 'Direct order': 'amber', 'Ready to order': 'purple', Ordered: 'green' } as const

const pricedCount = (part: Part) => {
  const flow = part.ppc.vendor
  return flow ? flow.selectedVendorCodes.filter((code) => flow.quotes.find((quote) => quote.vendorCode === code)?.price).length : 0
}

function stageOf(part: Part): Stage {
  const flow = part.ppc.vendor
  if (flow?.orderSentAt) return 'Ordered'
  if (isDirect(flow)) return flow?.winningVendorCode ? 'Ready to order' : 'Direct order'
  if (flow?.winningVendorCode) return 'Winner locked'
  if (!flow?.selectedVendorCodes.length) return 'Needs vendors'
  if (unsentVendors(flow).length) return 'Ready for RFQ'
  return pricedCount(part) < flow.selectedVendorCodes.length ? 'Awaiting prices' : 'Choose winner'
}

const lastSent = (part: Part) => Object.values(part.ppc.vendor?.rfqSentTo ?? {}).sort().at(-1)

/** Get quotation filters; vendor fields show names and match any of a part's five slots. */
const quoteFilterFields = (vendors: Vendor[]): FilterField<Part>[] => {
  const name = (code: string) => vendors.find((vendor) => vendor.code === code)?.name ?? code
  return [
    { key: 'assembly', label: 'Assembly', values: (part) => part.assemblyName },
    { key: 'priority', label: 'Priority', values: (part) => partPriority(part), order: ['Urgent', 'High', 'Normal'] },
    { key: 'sourcing', label: 'Sourcing', values: (part) => isDirect(part.ppc.vendor) ? 'Direct order' : 'RFQ', order: ['RFQ', 'Direct order'] },
    { key: 'stage', label: 'Stage', values: (part) => stageOf(part), order: stages },
    { key: 'vendor', label: 'Vendor', values: (part) => part.ppc.vendor?.selectedVendorCodes ?? [], format: name },
    { key: 'winner', label: 'Winning vendor', values: (part) => part.ppc.vendor?.winningVendorCode, format: name },
  ]
}

/**
 * Quotation sheet: up to five vendors per vendor-route part, RFQ emails per vendor, prices side by side, and the winner.
 * A direct-order row skips all of that: one vendor at an agreed price, then its purchase order straight from the row.
 */
export function QuotationPage() {
  const { state, sendRfqForPart, sendOrderForPart, sending, sendAllPending, mailBusy, batchSending, justSent } = useDemo()
  const [searchParams] = useSearchParams()
  const mail = useMailStatus()
  const [search, setSearch] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [review, setReview] = useState<{ kind: 'rfq' | 'order'; parts: Part[]; single?: string } | null>(null)
  const [jump, setJump] = useState<{ id: string; field: string } | null>(() => searchParams.get('part') ? { id: searchParams.get('part')!, field: 'winner.date' } : null)
  const machineCode = state.selectedMachineCode
  // A completed order is read-only: no quotation changes and no emails.
  const lock = orderLock(state.machines, machineCode)
  const closed = lock?.reason ?? null
  const columns = useMemo(() => lockedColumns(quoteColumns(state.vendors), closed), [state.vendors, closed])
  const unpricedConfirm = useUnpricedConfirm(state.vendors)
  const vendorParts = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && !!part.drawing && part.ppc.route === 'Vendor' && !!part.ppc.vendor)
  const searched = vendorParts.filter((part) => `${part.partNo} ${part.partName} ${part.assemblyName}`.toLowerCase().includes(search.trim().toLowerCase()))
  const filterFields = useMemo(() => quoteFilterFields(state.vendors), [state.vendors])
  const filters = useListFilters(filterFields, searched)
  const visible = filters.apply(searched)
  const paging = usePagination(visible, `${machineCode}|${search}|${JSON.stringify(filters.selected)}`)
  const notice = mailNotice(mail)
  const groups = groupPartsByAssembly(paging.rows)
  const sheet = useSheet({ sheet: 'Quotation', user: demoUsers.ppc, rows: groups.flatMap((group) => group.parts), columns })
  useEffect(() => {
    if (!jump) return
    const index = visible.findIndex((part) => part.id === jump.id)
    if (index < 0) return
    const targetPage = Math.floor(index / paging.size) + 1
    if (paging.page !== targetPage) { paging.setPage(targetPage); return }
    sheet.revealCell(jump.id, jump.field)
    setJump(null)
  }, [jump, visible, paging.page, paging.size])
  const count = (value: Stage) => vendorParts.filter((part) => stageOf(part) === value).length
  const waiting = vendorParts.filter((part) => !part.ppc.vendor!.orderSentAt && unsentVendors(part.ppc.vendor!).length)
  const waitingVendors = new Set(waiting.flatMap((part) => unsentVendors(part.ppc.vendor!))).size
  const sendAllBlocker = sendBlocker(mail,
    [mailBusy, 'Sending emails…'],
    [!waiting.length, 'No vendors are waiting for an RFQ'])
  useOnChange([machineCode], () => { setShowHistory(false); filters.clear() })
  useEffect(() => {
    if (!showHistory) return
    const frame = requestAnimationFrame(() => document.querySelector('[data-row-editor]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [showHistory])

  const jumpToCell = (partId: string, field: string) => {
    setSearch('')
    filters.clear()
    setJump({ id: partId, field })
  }

  return <>
    <PageHeading eyebrow={`PPC / SOURCE / ${orderLabel(machineCode)}`} title="Get quotation" aside={<Link className={tw("button button-secondary")} to="/ppc/vendors"><Users size={16} /> Vendor directory <ArrowUpRight size={15} /></Link>} />
    <div className={tw("stat-grid")}>
      <StatCard icon={<Truck size={19} />} label="Vendor-route parts" value={vendorParts.length} detail="Drawing-ready parts sent to vendors" />
      <StatCard icon={<Users size={19} />} label="RFQs to send" value={count('Needs vendors') + count('Ready for RFQ')} detail="Choose vendors and send the RFQ" tone="amber" animatedPending />
      <StatCard icon={<Mail size={19} />} label="Awaiting prices" value={count('Awaiting prices')} detail="RFQ sent, replies pending" tone="purple" />
      <StatCard icon={<Award size={19} />} label="Winners locked" value={count('Winner locked') + count('Ready to order') + count('Ordered')} detail="Ready for the Order page" tone="green" />
    </div>

    <section className={tw("surface table-surface")}>
      <ListHeader
        title="Vendor quotations"
        count={vendorParts.length}
        download={{ name: `Get quotation ${batchFileLabel(state.machines, machineCode)}`, blocked: sheet.summary.cells ? 'Save or discard your changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        search={<SearchBox value={search} onChange={setSearch} />}
        filters={filters}
        actions={<>
          <SheetSaveActions sheet={sheet} />
          <button className={tw("button button-secondary toolbar-button")} type="button" aria-pressed={showHistory} onClick={() => setShowHistory((value) => !value)}><History size={16} /> Sheet history</button>
          {closed ? <StatusBadge tone={lock?.held ? "amber" : "neutral"}>{closed}</StatusBadge> : <button className={tw("button button-primary toolbar-button")} type="button" disabled={!!sendAllBlocker} title={sendAllBlocker ?? 'One combined email per vendor for all ready pending parts on this machine'} onClick={() => setReview({ kind: 'rfq', parts: waiting })}><BusyIcon busy={batchSending === 'rfq'} icon={Send} /> {batchSending === 'rfq' ? 'Sending RFQs…' : mailBusy ? 'Sending emails…' : `Send all pending RFQs (${waiting.length})`}</button>}
        </>}
        meta={<><SelectionHint sheet={sheet}><span><b>{visible.length}</b> of {vendorParts.length} parts · {groups.length} assemblies</span></SelectionHint><span className="inline-flex flex-wrap items-center gap-2">{notice && <StatusBadge tone={notice.tone}>{notice.text}</StatusBadge>}{waiting.length > 0 && <span>{waiting.length} waiting for an RFQ</span>}</span></>}
      />
      <BatchMailProgress kind="rfq" vendors={waitingVendors} />
      <BatchMailSummary kind="rfq" />
      <ScrollableTable>
        <table className={tw("data-table quote-table")} {...sheet.tableProps}>
          <thead>
            <tr>
              <th rowSpan={2} className={tw("mfg-pin-no sticky-head")}>Part no.</th><th rowSpan={2} className={tw("mfg-pin-preview sticky-head")}>Preview</th><th rowSpan={2} className={tw("mfg-pin-name sticky-head")}>Part name</th><th rowSpan={2}>Assembly</th><th rowSpan={2}>Priority</th><th rowSpan={2} className={tw("number-col")}>Qty</th><th rowSpan={2} className={tw("number-col")}>Batch qty</th><th rowSpan={2}>Drawing</th>
              <SheetHeader sheet={sheet} column={columns[0]} rowSpan={2} />
              {VENDOR_SLOTS.map((slot) => <th key={slot} colSpan={2} className={tw("quote-group-head")}>Vendor {slot + 1}</th>)}
              <th colSpan={2} className={tw("quote-group-head")}>Winning quotation</th>
              <th rowSpan={2}>Quote status</th><th rowSpan={2}>Email</th><th rowSpan={2} className={tw("action-col")} data-export="skip">Open</th>
            </tr>
            <tr>{columns.slice(1).map((column) => <SheetHeader key={column.key} sheet={sheet} column={column} label={column.key.startsWith('vendor.') ? 'Vendor' : column.key.startsWith('price.') ? 'Unit price ₹' : column.label} className={`thead-sub ${column.className?.includes('quote-slot') ? 'quote-slot' : ''}`} />)}</tr>
          </thead>
          <tbody>{groups.flatMap((group) => [<tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}><td colSpan={8 + columns.length + 3}><span className={tw("group-row-label")}><span className={tw("assembly-group-code")}>{assemblyLabel(machineCode, group.code)}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? 'part' : 'parts'}</span></span></td></tr>, ...group.parts.map((part) => {
            const flow = part.ppc.vendor!
            const unsent = flow.orderSentAt ? 0 : unsentVendors(flow).length
            const current = stageOf(part)
            const busy = sending[part.id] === 'rfq'
            const rowBlocker = sendBlocker(mail, [busy || mailBusy, 'Sending emails…'], [sheet.rowPending(part.id), 'Save this row before sending'])
            const ordering = sending[part.id] === 'order'
            const orderRowBlocker = sendBlocker(mail, [sheet.rowPending(part.id), 'Save this row before sending'], [!!orderBlocker(part), orderBlocker(part) ?? ''], [ordering || mailBusy, 'Sending emails…'])
            return <tr className={tw("part-row")} key={part.id}>
              <td className={tw("mfg-pin-no sticky-body")}><span className={tw("part-code")}>{part.partNo}</span></td>
              <td className={tw("mfg-pin-preview sticky-body")}><PartPreview part={part} /></td>
              <td className={tw("mfg-pin-name sticky-body")} title={part.partName}><span className="flex min-w-0 items-center gap-1.5"><strong className={tw("part-name")}>{part.partName}</strong><ReorderBadge part={part} /></span></td>
              <td>{part.assemblyName}</td>
              <td><PriorityBadge priority={partPriority(part)} /></td><td className={tw("number-col quantity-cell")}>{part.quantity}</td>
              <td className={tw("number-col quantity-cell")}>{requiredPieces(part)}</td>
              <td><AttachmentButton attachment={part.drawing} label="View PDF" /></td>
              {columns.map((column) => <SheetCell key={column.key} sheet={sheet} part={part} column={column} />)}
              <td>{closed && current !== 'Ordered' ? <StatusBadge tone="neutral">Not ordered</StatusBadge> : <StatusBadge tone={stageTone[current]}>{current === 'Awaiting prices' ? `${pricedCount(part)} of ${flow.selectedVendorCodes.length} priced` : current}</StatusBadge>}</td>
              <td>{closed && !flow.orderSentAt && !flow.rfqSentAt
                ? <span className={tw("muted-cell")}>{lock?.label}</span>
                : isDirect(flow)
                ? flow.orderSentAt
                  ? <span className={`${tw("muted-cell")} inline-flex items-center gap-1`}>{justSent[part.id] && <CheckCircle2 size={14} aria-hidden="true" className={`text-positive-ink ${tw('success-pop')}`} />}Sent {shortDate(flow.orderSentAt)}{flow.poNumber ? ` · ${flow.poNumber}` : ''}</span>
                  : closed ? <span className={tw("muted-cell")}>{lock?.label}</span>
                  : <button className={tw("attachment-link")} type="button" disabled={!!orderRowBlocker} aria-label={`Send purchase order for ${part.partNo}`} title={orderRowBlocker ?? 'Email the purchase order to this vendor'} onClick={() => unpricedConfirm.confirm([part], () => setReview({ kind: 'order', parts: [part], single: part.id }))}><BusyIcon busy={ordering} icon={Send} size={14} /> {ordering ? 'Sending…' : 'Send PO'}</button>
                : unsent && !closed
                ? <button className={tw("attachment-link")} type="button" disabled={!!rowBlocker} aria-label={`Send RFQ for ${part.partNo}`} title={rowBlocker ?? `Email the RFQ to ${unsent} ${unsent === 1 ? 'vendor' : 'vendors'}`} onClick={() => setReview({ kind: 'rfq', parts: [part], single: part.id })}><BusyIcon busy={busy} icon={Send} size={14} /> {busy ? 'Sending…' : `Send RFQ (${unsent})`}</button>
                : flow.rfqSentAt ? <span className={`${tw("muted-cell")} inline-flex items-center gap-1`}>{justSent[part.id] && <CheckCircle2 size={14} aria-hidden="true" className={`text-positive-ink ${tw('success-pop')}`} />}Sent to all · {shortDate(lastSent(part))}</span> : <span className={tw("muted-cell")}>Choose vendors</span>}</td>
              <td className={tw("action-col")}><PartOpenButton part={part} /></td>
            </tr>
          })])}</tbody>
        </table>
        {!visible.length && <div className={tw("empty-table")}>{vendorParts.length ? <>No parts match. <button type="button" className={tw("text-link")} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></> : 'No vendor-route parts yet.'}</div>}
      </ScrollableTable>
      <Pagination {...paging} noun="parts" />
    </section>
    {showHistory && <SheetHistoryPanel sheet="PPC" fields={isQuoteField} onJump={jumpToCell} onClose={() => setShowHistory(false)} />}
    {review && <VendorSendReview kind={review.kind} groups={sendGroups(review.kind, review.parts)} vendors={state.vendors} onClose={() => setReview(null)} onConfirm={async (terms) => { if (review.single) { const sent = await (review.kind === 'rfq' ? sendRfqForPart(review.single, demoUsers.ppc, terms) : sendOrderForPart(review.single, demoUsers.ppc, terms)); if (!sent) throw new Error('Vendor mail was not sent. Review the result on this sheet.') } else await sendAllPending(review.kind, undefined, terms) }} />}
    {unpricedConfirm.dialog}
  </>
}
