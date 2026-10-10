import { tw } from '../../shared/styles/classes'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ArrowUpRight, Award, CheckCircle2, History, Mail, Send, Truck, Users } from 'lucide-react'
import { demoUsers } from '../../data/demo'
import { groupPartsByAssembly } from '../../domain/grouping'
import { unsentVendors } from '../../domain/model'
import { MAIL_OFFLINE_REASON, mailStatusText, sendBlocker, testModeText, useMailStatus } from '../../lib/api'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { BatchMailProgress, BatchMailSummary } from './BatchMailSummary'
import { SelectionHint, SheetCell, SheetFooter, SheetHeader } from '../../shared/sheet/SheetParts'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { useSheet } from '../../shared/sheet/useSheet'
import { useDemo } from '../../state/store'
import { isQuoteField, quoteColumns, VENDOR_SLOTS } from './quoteColumns'
import type { Part } from '../../domain/types'
import { AttachmentButton, BusyIcon, DemoHint, PageHeading, PartPreview, SearchBox, shortDate, StatCard, StatusBadge } from '../../shared/components/ui'

type Stage = 'Needs vendors' | 'Ready for RFQ' | 'Awaiting prices' | 'Choose winner' | 'Winner locked' | 'Ordered'
const stages: Stage[] = ['Needs vendors', 'Ready for RFQ', 'Awaiting prices', 'Choose winner', 'Winner locked', 'Ordered']
const stageTone = { 'Needs vendors': 'amber', 'Ready for RFQ': 'blue', 'Awaiting prices': 'neutral', 'Choose winner': 'amber', 'Winner locked': 'purple', Ordered: 'green' } as const

const pricedCount = (part: Part) => {
  const flow = part.ppc.vendor
  return flow ? flow.selectedVendorCodes.filter((code) => flow.quotes.find((quote) => quote.vendorCode === code)?.price).length : 0
}

function stageOf(part: Part): Stage {
  const flow = part.ppc.vendor
  if (flow?.orderSentAt) return 'Ordered'
  if (flow?.winningVendorCode) return 'Winner locked'
  if (!flow?.selectedVendorCodes.length) return 'Needs vendors'
  if (unsentVendors(flow).length) return 'Ready for RFQ'
  return pricedCount(part) < flow.selectedVendorCodes.length ? 'Awaiting prices' : 'Choose winner'
}

const lastSent = (part: Part) => Object.values(part.ppc.vendor?.rfqSentTo ?? {}).sort().at(-1)

/** Quotation sheet: up to five vendors per vendor-route part, RFQ emails per vendor, prices side by side, and the winner. */
export function QuotationPage() {
  const { state, sendRfqForPart, sending, sendAllPending, mailBusy, batchSending, justSent } = useDemo()
  const mail = useMailStatus()
  const [search, setSearch] = useState('')
  const [stage, setStage] = useState<Stage | 'All stages'>('All stages')
  const [showHistory, setShowHistory] = useState(false)
  const machineCode = state.selectedMachineCode
  const columns = useMemo(() => quoteColumns(state.vendors), [state.vendors])
  const vendorParts = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && !!part.drawing && part.ppc.route === 'Vendor' && !!part.ppc.vendor)
  const visible = vendorParts.filter((part) => {
    const text = `${part.partNo} ${part.partName} ${part.assemblyName}`.toLowerCase()
    return text.includes(search.trim().toLowerCase()) && (stage === 'All stages' || stageOf(part) === stage)
  })
  const groups = groupPartsByAssembly(visible)
  const sheet = useSheet({ sheet: 'Quotation', user: demoUsers.ppc, rows: groups.flatMap((group) => group.parts), columns })
  const count = (value: Stage) => vendorParts.filter((part) => stageOf(part) === value).length
  const waiting = vendorParts.filter((part) => !part.ppc.vendor!.orderSentAt && unsentVendors(part.ppc.vendor!).length)
  const waitingVendors = new Set(waiting.flatMap((part) => unsentVendors(part.ppc.vendor!))).size
  const sendAllBlocker = sendBlocker(mail,
    [mailBusy, 'Sending emails…'],
    [!waiting.length, 'No vendors are waiting for an RFQ'])
  useEffect(() => setShowHistory(false), [machineCode])
  useEffect(() => {
    if (!showHistory) return
    const frame = requestAnimationFrame(() => document.querySelector('[data-row-editor]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [showHistory])

  const jumpToCell = (partId: string, field: string) => {
    setSearch('')
    setStage('All stages')
    sheet.revealCell(partId, field)
  }

  return <>
    <PageHeading eyebrow={`PPC / SOURCING / ${machineCode}`} title="Get quotation" description="Email RFQs to up to five vendors per part, record their prices side by side, and choose the winning quotation." aside={<Link className={tw("button button-secondary")} to="/ppc/vendors"><Users size={16} /> Vendor directory <ArrowUpRight size={15} /></Link>} />
    <div className={tw("stat-grid")}>
      <StatCard icon={<Truck size={19} />} label="Vendor-route parts" value={vendorParts.length} detail="Drawing-ready parts sent to vendors" />
      <StatCard icon={<Users size={19} />} label="RFQs to send" value={count('Needs vendors') + count('Ready for RFQ')} detail="Choose vendors and send the RFQ" tone="amber" animatedPending />
      <StatCard icon={<Mail size={19} />} label="Awaiting prices" value={count('Awaiting prices')} detail="RFQ sent, replies pending" tone="purple" />
      <StatCard icon={<Award size={19} />} label="Winners locked" value={count('Winner locked') + count('Ordered')} detail="Ready for the Order page" tone="green" />
    </div>

    <section className={tw("surface table-surface")}>
      <div className={tw("surface-topline")}><div><span className={tw("section-kicker")}>QUOTATION SHEET / {machineCode}</span><h2>Vendor quotations</h2><p>Each vendor locks once its RFQ is emailed; add more vendors any time. Unit prices (per piece) unlock per vendor, the lowest is highlighted, and the saved winner moves to Order. RFQ emails carry the PDF drawing; the STEP model is sent with the purchase order.</p></div></div>
      <div className={tw("list-toolbar")}>
        <div className={tw("toolbar-title")}><span className={tw("active-dot")} /> Vendor-route parts <span className={tw("count-chip")}>{vendorParts.length}</span></div>
        <div className={tw("toolbar-right")}>
          <SearchBox value={search} onChange={setSearch} />
          <select className={tw("toolbar-select")} aria-label="Filter by quote status" value={stage} onChange={(event) => setStage(event.target.value as Stage | 'All stages')}><option>All stages</option>{stages.map((item) => <option key={item}>{item}</option>)}</select>
          <button className={tw("button button-secondary toolbar-button")} type="button" aria-pressed={showHistory} onClick={() => setShowHistory((value) => !value)}><History size={16} /> Sheet history</button>
          <button className={tw("button button-primary toolbar-button")} type="button" disabled={!!sendAllBlocker} title={sendAllBlocker ?? 'One combined email per vendor for all ready pending parts on this machine'} onClick={() => void sendAllPending('rfq')}><BusyIcon busy={batchSending === 'rfq'} icon={Send} /> {batchSending === 'rfq' ? 'Sending RFQs…' : mailBusy ? 'Sending emails…' : `Send all pending RFQs (${waiting.length})`}</button>
        </div>
      </div>
      <BatchMailProgress kind="rfq" vendors={waitingVendors} />
      <BatchMailSummary kind="rfq" />
      <div className={tw("list-meta")}><SelectionHint sheet={sheet}><span><b>{visible.length}</b> of {vendorParts.length} parts across {groups.length} assemblies</span></SelectionHint>{mail.state === 'offline' ? <StatusBadge tone="red">{MAIL_OFFLINE_REASON}</StatusBadge> : <span className="inline-flex flex-wrap items-center gap-2">{testModeText(mail) && <StatusBadge tone="amber">{testModeText(mail)}</StatusBadge>}<span>{waiting.length} {waiting.length === 1 ? 'part has' : 'parts have'} vendors waiting for an RFQ</span></span>}</div>
      <ScrollableTable>
        <table className={tw("data-table quote-table")} {...sheet.tableProps}>
          <thead>
            <tr>
              <th rowSpan={2} className={tw("sticky-col sticky-head")}>Part no.</th><th rowSpan={2}>Preview</th><th rowSpan={2}>Assembly</th><th rowSpan={2}>Part name</th><th rowSpan={2} className={tw("number-col")}>Qty</th><th rowSpan={2}>Drawing</th>
              {VENDOR_SLOTS.map((slot) => <th key={slot} colSpan={2} className={tw("quote-group-head")}>Vendor {slot + 1}</th>)}
              <th colSpan={2} className={tw("quote-group-head")}>Winning quotation</th>
              <th rowSpan={2}>Quote status</th><th rowSpan={2}>RFQ email</th><th rowSpan={2} className={tw("action-col")}>Open</th>
            </tr>
            <tr>{columns.map((column) => <SheetHeader key={column.key} sheet={sheet} column={column} label={column.key.startsWith('vendor.') ? 'Vendor' : column.key.startsWith('price.') ? 'Unit price ₹' : column.label} className={`thead-sub ${column.className?.includes('quote-slot') ? 'quote-slot' : ''}`} />)}</tr>
          </thead>
          <tbody>{groups.flatMap((group) => [<tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}><td colSpan={6 + columns.length + 3}><span className={tw("assembly-group-code")}>{machineCode}-{group.code}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? 'part' : 'parts'}</span></td></tr>, ...group.parts.map((part) => {
            const flow = part.ppc.vendor!
            const unsent = flow.orderSentAt ? 0 : unsentVendors(flow).length
            const current = stageOf(part)
            const busy = sending[part.id] === 'rfq'
            const rowBlocker = sendBlocker(mail, [busy || mailBusy, 'Sending emails…'], [sheet.rowPending(part.id), 'Save this row before sending'])
            return <tr className={tw("part-row")} key={part.id}>
              <td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{part.partNo}</span></td>
              <td><PartPreview part={part} /></td>
              <td>{part.assemblyName}</td>
              <td><strong className={tw("part-name")}>{part.partName}</strong></td>
              <td className={tw("number-col quantity-cell")}>{part.quantity}</td>
              <td><AttachmentButton attachment={part.drawing} label="View PDF" /></td>
              {columns.map((column) => <SheetCell key={column.key} sheet={sheet} part={part} column={column} />)}
              <td><StatusBadge tone={stageTone[current]}>{current === 'Awaiting prices' ? `${pricedCount(part)} of ${flow.selectedVendorCodes.length} priced` : current}</StatusBadge></td>
              <td>{unsent
                ? <button className={tw("attachment-link")} type="button" disabled={!!rowBlocker} aria-label={`Send RFQ for ${part.partNo}`} title={rowBlocker ?? `Email the RFQ to ${unsent} ${unsent === 1 ? 'vendor' : 'vendors'}`} onClick={() => sendRfqForPart(part.id, demoUsers.ppc)}><BusyIcon busy={busy} icon={Send} size={14} /> {busy ? 'Sending…' : `Send RFQ (${unsent})`}</button>
                : flow.rfqSentAt ? <span className={`${tw("muted-cell")} inline-flex items-center gap-1`}>{justSent[part.id] && <CheckCircle2 size={14} aria-hidden="true" className={`text-positive-ink ${tw('success-pop')}`} />}Sent to all · {shortDate(lastSent(part))}</span> : <span className={tw("muted-cell")}>Choose vendors</span>}</td>
              <td className={tw("action-col")}><Link className={tw("table-action")} aria-label={`Open PPC row ${part.partNo}`} title="Open this part in Production planning" to={`/ppc?part=${part.id}`}><ArrowUpRight size={15} /></Link></td>
            </tr>
          })])}</tbody>
        </table>
        {!visible.length && <div className={tw("empty-table")}>{vendorParts.length ? 'No parts match this filter.' : 'No vendor-route parts yet. Set a part’s route to Vendor in Production planning.'}</div>}
      </ScrollableTable>
      <SheetFooter sheet={sheet}>
        <div className={tw("surface-foot")}><DemoHint>{mailStatusText(mail)}</DemoHint><span>Double-click to edit selected cells · Save before sending →</span></div>
      </SheetFooter>
    </section>
    {showHistory && <SheetHistoryPanel sheet="PPC" fields={isQuoteField} onJump={jumpToCell} onClose={() => setShowHistory(false)} />}
  </>
}
