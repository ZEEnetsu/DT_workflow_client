import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { I } from '../../shared/ui/icons'
import { demoUsers } from '../../data/demo'
import { groupPartsByAssembly } from '../../domain/grouping'
import { assemblyLabel } from '../../domain/orders'
import { batchFileLabel } from '../../domain/batches'
import { isDirect, nextPoQty, orderBlocker, orderLock, partPriority, requiredPieces, unsentVendors } from '../../domain/model'
import { mailNotice, sendBlocker, useMailStatus } from '../../lib/api'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { BusyIcon, money, PriorityBadge, shortDate } from '../../shared/components/ui'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { columnSort, SheetCell, SheetHeader } from '../../shared/sheet/SheetParts'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { SheetSaveActions } from '../../shared/sheet/SheetSave'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { splitKey, useSheet } from '../../shared/sheet/useSheet'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { CountTabs } from '../../shared/ui/CountTabs'
import { DrawingCell } from '../../shared/ui/DrawingCell'
import { PartCell, PartFlags, type PartFlag } from '../../shared/ui/PartCell'
import { SheetPage } from '../../shared/ui/SheetPage'
import { GroupRow, SheetState, SheetTable, useFolds } from '../../shared/ui/SheetTable'
import { useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Mark, Nil, Note, Status, TONE_SIGNAL, type Signal } from '../../shared/ui/Status'
import { useDemo } from '../../state/store'
import type { Part, Vendor } from '../../domain/types'
import { BatchMailProgress, BatchMailSummary } from './BatchMailSummary'
import { lockedColumns } from './columns'
import { PartDrawer } from './PartDrawer'
import { isQuoteField, isQuotePrice, lowestPrice, quoteColumns, quoteSummary } from './quoteColumns'
import { isoDay, partSorts } from './part-sorts'
import { reorderFlag } from './ReorderBadge'
import { VendorSendReview, sendGroups } from './VendorSendReview'

type Stage = 'Needs vendors' | 'Ready for RFQ' | 'Awaiting prices' | 'Choose winner' | 'Winner locked' | 'Direct order' | 'Ready to order' | 'Ordered'
const stages: Stage[] = ['Needs vendors', 'Ready for RFQ', 'Awaiting prices', 'Choose winner', 'Winner locked', 'Direct order', 'Ready to order', 'Ordered']
/** What a stage asks: PPC acts (todo), the part waits on a vendor or the Purchase orders page (active), or it is done. */
const STAGE_SIGNAL: Record<Stage, Signal> = { 'Needs vendors': 'todo', 'Ready for RFQ': 'todo', 'Awaiting prices': 'active', 'Choose winner': 'todo', 'Winner locked': 'active', 'Direct order': 'todo', 'Ready to order': 'active', Ordered: 'done' }

/** The tabs: every part, then the stages in the order a part moves through them. */
type QuoteTab = 'all' | 'send' | 'prices' | 'winner' | 'order' | 'ordered'
const QUOTE_TABS: readonly QuoteTab[] = ['all', 'send', 'prices', 'winner', 'order', 'ordered']
const TAB_LABEL: Record<QuoteTab, string> = { all: 'All', send: 'RFQ to send', prices: 'Awaiting prices', winner: 'Choose winner', order: 'To order', ordered: 'Ordered' }
const TAB_STAGES: Record<QuoteTab, readonly Stage[]> = {
  all: stages, send: ['Needs vendors', 'Ready for RFQ'], prices: ['Awaiting prices'], winner: ['Choose winner', 'Direct order'], order: ['Winner locked', 'Ready to order'], ordered: ['Ordered'],
}
const TAB_SIGNAL: Partial<Record<QuoteTab, Signal>> = { send: 'todo', winner: 'todo' }
const COLUMNS = 14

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
const flagsOf = (part: Part) => [reorderFlag(part)].filter((flag): flag is PartFlag => !!flag)

/** Get quotation filters; vendor fields show names and match any of a part's vendors. */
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
 * Quotation sheet: up to five vendors per vendor-route part in one cell, RFQ emails per vendor, the quotes in brief and
 * the winner. Prices are recorded in the part's details beside the sheet. A direct-order row skips the RFQ: one vendor,
 * and its purchase order straight from the row. The winner and its delivery date stand right after the part.
 */
export function QuotationPage() {
  const { state, sendRfqForPart, sendOrderForPart, sending, sendAllPending, mailBusy, batchSending, justSent, loadedAt } = useDemo()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const focusId = searchParams.get('part')
  const mail = useMailStatus()
  const [tab, setTab] = useState<QuoteTab>('all')
  const [search, setSearch] = useState('')
  const [history, setHistory] = useState(false)
  const [openPart, setOpenPart] = useState<string | null>(null)
  const [toQuotes, setToQuotes] = useState(false)
  const [review, setReview] = useState<{ kind: 'rfq' | 'order'; parts: Part[]; single?: string } | null>(null)
  const [jump, setJump] = useState<{ id: string; field: string } | null>(() => focusId ? { id: focusId, field: 'winner.date' } : null)
  const beside = useDetailsBeside()
  const machineCode = state.selectedMachineCode
  // A completed order is read-only: no quotation changes and no emails.
  const lock = orderLock(state.machines, machineCode)
  const closed = lock?.reason ?? null
  const columns = useMemo(() => lockedColumns(quoteColumns(state.vendors), closed), [state.vendors, closed])
  const column = (key: string) => columns.find((item) => item.key === key)!
  const vendorParts = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && !!part.drawing && part.ppc.route === 'Vendor' && !!part.ppc.vendor)
  const query = search.trim().toLowerCase()
  const searched = vendorParts.filter((part) => `${part.partNo} ${part.partName} ${part.assemblyName}`.toLowerCase().includes(query))
  const filterFields = useMemo(() => quoteFilterFields(state.vendors), [state.vendors])
  const filters = useListFilters(filterFields, searched)
  const base = filters.apply(searched)
  const inTab = (part: Part, key: QuoteTab) => TAB_STAGES[key].includes(stageOf(part))
  const counts = Object.fromEntries(QUOTE_TABS.map((key) => [key, base.filter((part) => inTab(part, key)).length])) as Record<QuoteTab, number>
  // Every column sorts. Sorted, the sheet is one list without assembly headings; the Part cell names the assembly.
  const sort = useSheetSort<Part>({
    ...partSorts(),
    status: { value: (part) => stageOf(part), order: Object.keys(STAGE_SIGNAL) },
    winner: columnSort(column('winner')),
    'winner.date': columnSort(column('winner.date')),
    poQty: { value: (part) => nextPoQty(part) },
    email: { value: (part) => isoDay(part.ppc.vendor?.orderSentAt) ?? isoDay(lastSent(part)) },
    sourcing: columnSort(column('sourcing')),
    vendors: columnSort(column('vendors')),
    quotes: { value: (part) => lowestPrice(part) },
  })
  const sorted = !!sort.by
  const visible = sort.apply(base.filter((part) => inTab(part, tab)))
  const paging = usePagination(visible, `${machineCode}|${tab}|${search}|${JSON.stringify(filters.selected)}|${JSON.stringify(sort.by)}`)
  const folds = useFolds(paging.exporting || sorted)
  const groups = sorted ? [{ key: '', code: '', name: '', parts: paging.rows }] : groupPartsByAssembly(paging.rows)
  // The heading counts the whole assembly, also the parts on the next page.
  const sizeOf = new Map(groupPartsByAssembly(visible).map((group) => [group.key, group.parts.length]))
  const sheet = useSheet({ sheet: 'Quotation', user: demoUsers.ppc, rows: groups.flatMap((group) => folds.isOpen(group.key) ? group.parts : []), columns })
  useEffect(() => {
    if (!jump) return
    const index = visible.findIndex((part) => part.id === jump.id)
    if (index < 0) return
    const targetPage = Math.floor(index / paging.size) + 1
    if (paging.page !== targetPage) { paging.setPage(targetPage); return }
    folds.open(groupPartsByAssembly([visible[index]])[0].key)
    sheet.revealCell(jump.id, jump.field)
    setJump(null)
  }, [jump, visible, paging.page, paging.size])
  const waiting = vendorParts.filter((part) => !part.ppc.vendor!.orderSentAt && unsentVendors(part.ppc.vendor!).length)
  const waitingVendors = new Set(waiting.flatMap((part) => unsentVendors(part.ppc.vendor!))).size
  const sendAllBlocker = sendBlocker(mail,
    [mailBusy, 'Sending emails…'],
    [!waiting.length, 'No vendors are waiting for an RFQ'])
  const notice = mailNotice(mail)

  // The part's details: a press on its name opens them; beside the sheet they follow the row in use.
  const selected = vendorParts.find((part) => part.id === openPart)
  const lastOpen = useRef(openPart)
  if (openPart) lastOpen.current = openPart
  const openDetails = (id: string, quotes = false) => { setHistory(false); setOpenPart(id); setToQuotes(quotes) }
  const follow = (id: string) => { if (beside && openPart && openPart !== id) setOpenPart(id) }
  const activePart = sheet.active ? splitKey(sheet.active).partId : null
  useOnChange([activePart], () => { if (activePart) follow(activePart) })
  useOnChange([machineCode], () => { setHistory(false); setOpenPart(null); filters.clear() })
  useSideButton('part details', visible.length ? () => openDetails((visible.find((part) => part.id === activePart) ?? visible.find((part) => part.id === lastOpen.current) ?? visible[0]).id) : undefined)
  const showAll = () => { setSearch(''); filters.clear(); setTab('all') }
  // A price lives in the part's details, every other field in a cell.
  const jumpToCell = (partId: string, field: string) => { if (isQuotePrice(field)) { setHistory(false); setOpenPart(partId); return } showAll(); setJump({ id: partId, field }) }

  /** The row's quotes in brief; a press opens the details, where the prices are recorded. */
  const quotesCell = (part: Part) => {
    const flow = part.ppc.vendor!
    const summary = quoteSummary(part, state.vendors)
    if (!summary.codes.length) return <Nil />
    const sent = summary.codes.filter((code) => flow.rfqSentTo?.[code]).length
    const [first, second] = isDirect(flow)
      ? [summary.priced.length ? money(flow.quotes.find((quote) => quote.vendorCode === summary.codes[0])!.price) : 'No price yet', 'Agreed price']
      : !sent ? ['No RFQ sent', 'Prices come after the RFQ']
      : [`${summary.priced.length} of ${summary.codes.length} priced`, summary.lowest ? `Lowest ${money(summary.lowest)} · ${summary.best}` : 'Record prices as replies come']
    return <button type="button" className="ui-quotes" data-export-value={summary.every} aria-label={`Quotes for ${part.partNo}: ${first}. Open the part's details`} onClick={(event) => { event.stopPropagation(); openDetails(part.id, true) }}>
      <span>{summary.lowest && summary.priced.length > 1 ? <Mark signal="done" /> : null}{first}</span><small>{second}</small>
    </button>
  }

  /** The row's email: its next send, or when it went. */
  const emailCell = (part: Part) => {
    const flow = part.ppc.vendor!
    const unsent = flow.orderSentAt ? 0 : unsentVendors(flow).length
    const sentAt = (text: string) => <span className="inline-flex items-center gap-1 text-muted">{justSent[part.id] && <I.okCircle size={14} aria-hidden="true" className={`text-positive-ink ${tw('success-pop')}`} />}{text}</span>
    if (closed && !flow.orderSentAt && !flow.rfqSentAt) return <span className="text-muted">{lock?.label}</span>
    if (isDirect(flow)) {
      if (flow.orderSentAt) return sentAt(`Sent ${shortDate(flow.orderSentAt)}${flow.poNumber ? ` · ${flow.poNumber}` : ''}`)
      if (closed) return <span className="text-muted">{lock?.label}</span>
      const ordering = sending[part.id] === 'order'
      const blocker = sendBlocker(mail, [sheet.rowPending(part.id), 'Save this row before sending'], [!!orderBlocker(part), orderBlocker(part) ?? ''], [ordering || mailBusy, 'Sending emails…'])
      return <button className="ui-link" type="button" disabled={!!blocker} aria-label={`Send purchase order for ${part.partNo}`} title={blocker ?? 'Email the purchase order to this vendor'} onClick={(event) => { event.stopPropagation(); setReview({ kind: 'order', parts: [part], single: part.id }) }}><BusyIcon busy={ordering} icon={I.send} size={14} /> {ordering ? 'Sending…' : 'Send PO'}</button>
    }
    if (unsent && !closed) {
      const busy = sending[part.id] === 'rfq'
      const blocker = sendBlocker(mail, [busy || mailBusy, 'Sending emails…'], [sheet.rowPending(part.id), 'Save this row before sending'])
      return <button className="ui-link" type="button" disabled={!!blocker} aria-label={`Send RFQ for ${part.partNo}`} title={blocker ?? `Email the RFQ to ${unsent} ${unsent === 1 ? 'vendor' : 'vendors'}`} onClick={(event) => { event.stopPropagation(); setReview({ kind: 'rfq', parts: [part], single: part.id }) }}><BusyIcon busy={busy} icon={I.send} size={14} /> {busy ? 'Sending…' : `Send RFQ (${unsent})`}</button>
    }
    return flow.rfqSentAt ? sentAt(`Sent to all · ${shortDate(lastSent(part))}`) : <span className="text-muted">Choose vendors</span>
  }

  const winner = column('winner'), due = column('winner.date'), sourcing = column('sourcing'), poQty = column('poQty')
  return <>
    <SheetPage
      title="Get quotation"
      line={waiting.length > 0 && `${waiting.length} ${waiting.length === 1 ? 'part' : 'parts'} waiting for an RFQ`}
      notices={<>
        {lock && <Note signal={lock.held ? 'hold' : 'done'}>{closed}</Note>}
        {notice && <Note signal={TONE_SIGNAL[notice.tone]}>{notice.text}</Note>}
        <BatchMailProgress kind="rfq" vendors={waitingVendors} />
        <BatchMailSummary kind="rfq" />
      </>}
      tabs={<CountTabs label="Quotation stages" value={tab} onChange={setTab} tabs={QUOTE_TABS.map((key) => ({ key, label: TAB_LABEL[key], count: counts[key], signal: closed ? undefined : TAB_SIGNAL[key] }))} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search part or assembly' }}
      filters={filters}
      download={{ name: `Get quotation ${batchFileLabel(state.machines, machineCode)}`, blocked: sheet.summary.cells ? 'Save or discard your changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      more={[
        { label: 'Sheet history', icon: I.history, onSelect: () => { setOpenPart(null); setHistory(true) } },
        { label: 'Vendor directory', icon: I.users, onSelect: () => navigate('/ppc/vendors') },
      ]}
      actions={!closed && <Button kind="main" icon={I.send} busy={batchSending === 'rfq'} busyLabel="Sending RFQs…" disabled={!!sendAllBlocker} title={sendAllBlocker ?? 'One combined email per vendor for all ready pending parts on this machine'} onClick={() => setReview({ kind: 'rfq', parts: waiting })}>Send all pending RFQs ({waiting.length})</Button>}
      loadedAt={loadedAt}
    >
      <SheetTable width={1880} {...sheet.tableProps} state={!visible.length && <SheetState noun="parts" filtered={vendorParts.length > 0} onShowAll={showAll} title="No vendor-route parts yet">
        Route parts to Vendor on <Link className="ui-link" to="/ppc">Production planning</Link>.
      </SheetState>}>
        <thead><tr>
          <SortHead sort={sort} name="part" label="Part" className="ui-part-col" columns={['Part no.', 'Preview', 'Part name']} />
          <SortHead sort={sort} name="status" label={<span data-export-value="Quote status">Status</span>} />
          <SheetHeader sheet={sheet} column={winner} label="Winner" exportAs="Winning quotation · Winner" className="quote-slot" sort={sort} />
          <SheetHeader sheet={sheet} column={due} label="Delivery date" exportAs="Winning quotation · Delivery date" sort={sort} />
          <SheetHeader sheet={sheet} column={poQty} exportAs="Order now (pieces)" sort={sort} />
          <SortHead sort={sort} name="email" label="Email" title="By the day the RFQ or PO went" />
          <SheetHeader sheet={sheet} column={sourcing} className="quote-slot" sort={sort} />
          <SheetHeader sheet={sheet} column={column('vendors')} className="quote-slot" sort={sort} />
          <SortHead sort={sort} name="quotes" label="Quotes" title="By the lowest quoted price" />
          <SortHead sort={sort} name="priority" label="Priority" className={tw('quote-slot')} />
          <SortHead sort={sort} name="quantity" label="Qty" className="ui-num" />
          <SortHead sort={sort} name="batch" label="Batch qty" className="ui-num" />
          <SortHead sort={sort} name="assembly" label="Assembly" />
          <SortHead sort={sort} name="drawing" label="Drawing" />
        </tr></thead>
        <tbody>{groups.flatMap((group) => [
          ...sorted ? [] : [<GroupRow key={`assembly-${group.key}`} columns={COLUMNS} name={group.name} open={folds.isOpen(group.key)} onToggle={() => folds.toggle(group.key)}
            note={`${assemblyLabel(machineCode, group.code)}, ${sizeOf.get(group.key)} ${sizeOf.get(group.key) === 1 ? 'part' : 'parts'}`}
            exportAs={`${assemblyLabel(machineCode, group.code)} · ${group.name} · ${group.parts.length} ${group.parts.length === 1 ? 'part' : 'parts'}`} />],
          ...(folds.isOpen(group.key) ? group.parts : []).map((part) => {
            const flow = part.ppc.vendor!
            const current = stageOf(part)
            const flags = flagsOf(part)
            const marked = part.id === focusId || part.id === openPart
            return <tr className={tw(`part-row ${marked ? 'selected-row' : ''}`)} data-selected={marked ? 'true' : 'false'} data-part-row={part.id} key={part.id} onClick={() => follow(part.id)}>
              <td className="ui-part-col"><PartCell part={part} flags={flags} assembly={sorted} onOpen={() => openDetails(part.id)} /></td>
              <td>
                {closed && current !== 'Ordered'
                  ? <Status signal="idle">Not ordered</Status>
                  : <Status signal={STAGE_SIGNAL[current]}>{current === 'Awaiting prices' ? `${pricedCount(part)} of ${flow.selectedVendorCodes.length} priced` : current}</Status>}
                <PartFlags flags={flags} />
              </td>
              <SheetCell sheet={sheet} part={part} column={winner} />
              <SheetCell sheet={sheet} part={part} column={due} />
              <SheetCell sheet={sheet} part={part} column={poQty} />
              <td>{emailCell(part)}</td>
              <SheetCell sheet={sheet} part={part} column={sourcing} className="quote-slot" />
              <SheetCell sheet={sheet} part={part} column={column('vendors')} className="quote-slot" />
              <td>{quotesCell(part)}</td>
              <td className={tw('quote-slot')}><PriorityBadge priority={partPriority(part)} /></td>
              <td className="ui-num">{part.quantity}</td>
              <td className="ui-num">{requiredPieces(part)}</td>
              <td>{part.assemblyName}</td>
              <td><DrawingCell drawing={part.drawing} nameOnly /></td>
            </tr>
          }),
        ])}</tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" selection={{
      count: sheet.selectionCount, onClear: sheet.clearSelection,
      choose: sheet.selectionColumn && { label: `Choose a ${sheet.selectionColumn.label.toLowerCase()}`, onSelect: sheet.chooseForSelection },
    }} />
    <SheetSaveActions sheet={sheet} />
    {history && <SheetHistoryPanel sheet="PPC" fields={isQuoteField} onJump={jumpToCell} onClose={() => setHistory(false)} />}
    {selected && <PartDrawer key={selected.id} part={selected} quotes="edit" start={toQuotes ? 'quotes' : undefined} onClose={() => setOpenPart(null)} />}
    {review && <VendorSendReview kind={review.kind} groups={sendGroups(review.kind, review.parts)} vendors={state.vendors} onClose={() => setReview(null)} onConfirm={async (terms) => { if (review.single) { const sent = await (review.kind === 'rfq' ? sendRfqForPart(review.single, demoUsers.ppc, terms) : sendOrderForPart(review.single, demoUsers.ppc, terms)); if (!sent) throw new Error('Vendor mail was not sent. Review the result on this sheet.') } else await sendAllPending(review.kind, undefined, terms) }} />}
  </>
}
