import { useEffect, useMemo, useRef, useState, type SetStateAction } from 'react'
import { dayLabel } from '../../domain/days'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { Checklist, DropdownMenu, type ChecklistOption } from '../../shared/components/Dropdown'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { money, StatusBadge } from '../../shared/components/ui'
import { StatusLine } from '../../shared/frame/page-frame'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { CountTabs } from '../../shared/ui/CountTabs'
import { DateInput } from '../../shared/ui/DateInput'
import { I } from '../../shared/ui/icons'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { PanelHead, SidePanel, useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Mark, Nil, Note, Status, type Signal } from '../../shared/ui/Status'
import { Changes, Window } from '../../shared/ui/Window'
import { Field } from '../../shared/ui/Field'
import { LIMITS } from '../../domain/input-rules'
import { useAuth } from '../../state/auth'
import { showDateTime, stdAction, type StdLine } from './std-api'
import { stdDay } from './std-flow'
import { NO_HARDWARE, STAGES, STAGE_SIGNAL, draftChanges, draftIssues, draftRow, fromLine, hasHardware, pendingRfq, pricedQuote, quoteSummary, sameDraft, settle, stage, stdPickable, unsentCodes, vendorNamer, type Draft, type Stage } from './std-quotes'
import { StdLineDrawer } from './StdLineDrawer'
import { useStdDirty, useStdOrder } from './StdOrderScope'
import type { PurchaseProps } from './StdPurchase'
import { StdRfqRecord, recordable } from './StdRfqRecord'
import { EditCell } from './StdCells'
import { byModelNo, STD_MODEL_SORT, StdPartCell, StdPartHead, stdPartLines, stdPartTitle } from './StdPartCell'

type Tab = 'all' | 'send' | 'awaiting' | 'date' | 'ready' | 'ordered'
const TABS: readonly Tab[] = ['all', 'send', 'awaiting', 'date', 'ready', 'ordered']
const TAB_LABEL: Record<Tab, string> = { all: 'All', send: 'RFQ to send', awaiting: 'Awaiting quotation', date: 'Date needed', ready: 'Ready for PO', ordered: 'Ordered' }
const TAB_STAGES: Record<Tab, readonly Stage[]> = {
  all: STAGES, send: ['Needs vendors', 'Ready for RFQ'], awaiting: ['Awaiting quotation'], date: ['Delivery date needed'], ready: ['Ready for PO', 'Direct order'], ordered: ['Ordered'],
}
const TAB_SIGNAL: Partial<Record<Tab, Signal>> = { send: 'todo', date: 'todo' }
const MAX_VENDORS = 5
const day = (value?: string) => { const plain = stdDay(value); return plain ? dayLabel(plain) : '' }

/**
 * Purchase's STD quotation sheet: up to five RFQ vendors per part in one cell, the quotes in brief, the winner and its
 * delivery date. Prices and RFQs made off-system are noted in the part's details beside the sheet. Every edit, in the
 * sheet or the details, stays in this tab until all of them are reviewed and saved together.
 */
export function StdQuotation({ data, busy, act, mail, addVendor }: PurchaseProps) {
  const { code } = useStdOrder()
  const { profile } = useAuth()
  const draftKey = `denso-std-quotation-drafts:${profile?.user.id ?? ''}`
  const [tab, setTab] = useState<Tab>('all')
  const [search, setSearch] = useState('')
  const [draftBook, setDraftBook] = useState<Record<string, Record<string, Draft>>>(() => {
    try { return JSON.parse(window.sessionStorage.getItem(draftKey) ?? '{}') }
    catch { return {} }
  })
  const drafts = draftBook[code] ?? {}
  const setDrafts = (next: SetStateAction<Record<string, Draft>>) => setDraftBook((before) => ({ ...before, [code]: typeof next === 'function' ? next(before[code] ?? {}) : next }))
  const [openLine, setOpenLine] = useState<string | null>(null)
  const [toQuotes, setToQuotes] = useState(false)
  const [history, setHistory] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [recording, setRecording] = useState(false)
  const [reason, setReason] = useState('')
  const [triedSave, setTriedSave] = useState(false)
  const beside = useDetailsBeside()
  const name = vendorNamer(data)
  const active = data.order.status === 'Active'
  const lines = data.lines.filter((line) => line.orderQty > 0)

  const fields = useMemo<FilterField<StdLine>[]>(() => [
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
    { key: 'sourcing', label: 'Sourcing', values: (line) => line.sourcing === 'Direct' ? 'Direct order' : 'RFQ' },
    { key: 'stage', label: 'Stage', values: stage, order: STAGES },
    { key: 'vendor', label: 'Vendor', values: (line) => line.rfqVendorCodes ?? [], format: name },
  ], [data.vendors])
  const sort = useSheetSort<StdLine>({ part: STD_MODEL_SORT, category: { value: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] } })
  const query = search.trim().toLowerCase()
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.modelNo} ${line.part.description} ${line.part.shortForm ?? ''} ${line.part.make} ${line.part.assemblyName}`.toLowerCase().includes(query))
  const filters = useListFilters(fields, searched)
  const base = filters.apply(searched)
  const inTab = (line: StdLine, key: Tab) => TAB_STAGES[key].includes(stage(line))
  const counts = Object.fromEntries(TABS.map((key) => [key, base.filter((line) => inTab(line, key)).length])) as Record<Tab, number>
  const visible = sort.apply(byModelNo(base.filter((line) => inTab(line, tab))))
  const paging = usePagination(visible, `${code}|${tab}|${search}|${JSON.stringify(sort.by)}|${JSON.stringify(filters.selected)}`)

  // The sheet's edits: kept for this order in this browser tab until saved or discarded.
  const candidate = (line: StdLine) => drafts[line.id] ?? fromLine(line)
  const changed = lines.flatMap((line) => drafts[line.id] && !sameDraft(settle(line, drafts[line.id], name), fromLine(line)) ? [{ line, draft: drafts[line.id] }] : [])
  const pending = (line: StdLine) => changed.some((item) => item.line.id === line.id)
  const winnerDay = (draft: Draft) => stdDay(draft.quotes.find((quote) => quote.vendorCode === draft.winner)?.expectedAt) ?? ''
  const issuesOf = (line: StdLine, draft: Draft) => draftIssues(line, draft, name)
  const issueCount = changed.filter(({ line, draft }) => issuesOf(line, draft).count > 0).length
  const needsReason = changed.some(({ line, draft }) => issuesOf(line, draft).needsReason)
  const reasonProblem = needsReason && !reason.trim() ? 'Write why the delivery date changes.' : undefined
  useStdDirty(changed.length > 0, () => setDrafts({}))
  useEffect(() => { try { window.sessionStorage.setItem(draftKey, JSON.stringify(draftBook)) } catch { /* Session storage is optional. */ } }, [draftBook, draftKey])
  useOnChange([code], () => { setHistory(false); setOpenLine(null); setReviewing(false); setRecording(false); setSearch(''); setTab('all') })
  useEffect(() => { if (!changed.length) { setReviewing(false); setReason(''); setTriedSave(false) } }, [changed.length])

  const patch = (line: StdLine, change: (draft: Draft) => Draft) => setDrafts((before) => {
    const next = settle(line, change(before[line.id] ?? fromLine(line)), name)
    const rest = { ...before }
    delete rest[line.id]
    return sameDraft(next, fromLine(line)) ? rest : { ...rest, [line.id]: next }
  })
  const setVendors = (line: StdLine, values: string[]) => patch(line, (before) => {
    const codes = [...before.codes.filter((item) => values.includes(item)), ...values.filter((item) => !before.codes.includes(item))]
    return { codes, quotes: before.quotes.filter((quote) => codes.includes(quote.vendorCode)), winner: codes.includes(before.winner) ? before.winner : '' }
  })
  const setWinner = (line: StdLine, winner: string) => patch(line, (before) => ({ ...before, winner }))
  const setDue = (line: StdLine, expectedAt: string) => patch(line, (before) => ({
    ...before,
    quotes: before.quotes.some((quote) => quote.vendorCode === before.winner)
      ? before.quotes.map((quote) => quote.vendorCode === before.winner ? { ...quote, expectedAt } : quote)
      : [...before.quotes, { vendorCode: before.winner, price: '', expectedAt }],
  }))
  const save = async () => {
    setTriedSave(true)
    if (reasonProblem) return
    const rows = changed.map(({ line, draft }) => draftRow(line, draft))
    await act(() => stdAction(`orders/${encodeURIComponent(code)}/sourcing/batch`, 'PUT', { rows, reason: needsReason ? reason.trim() : '' }), `${rows.length} ${rows.length === 1 ? 'part' : 'parts'} saved.`)
    setDrafts({}); setReviewing(false); setReason(''); setTriedSave(false)
  }

  /** Why a row's vendors and winner can't change on the sheet, or null. */
  const lockOf = (line: StdLine) => !active ? `This order is ${data.order.status.toLowerCase()}`
    : !line.approvedAt ? 'Waiting for approval'
    : line.cancelledAt ? 'This part was cancelled'
    : line.poSentAt ? `The purchase order is sent${line.poSource === 'manual' ? ' off-system; correct its RFQs in the details' : ''}`
    : line.sourcing === 'Direct' ? 'A direct order has no RFQ' : null

  const waiting = lines.filter(pendingRfq)
  const sendAllBlocker = !active ? `This order is ${data.order.status.toLowerCase()}` : busy ? 'Working…' : changed.length ? 'Save or discard your changes first' : !waiting.length ? 'No vendors are waiting for an RFQ' : undefined
  const recordLines = lines.filter(recordable)
  const recordBlocker = !active ? `This order is ${data.order.status.toLowerCase()}` : changed.length ? 'Save or discard your changes first' : !recordLines.length ? 'No part can take an RFQ now' : undefined

  // The part's details: a press on its name or its quotes opens them; beside the sheet they follow the row in use.
  const selected = lines.find((line) => line.id === openLine)
  const lastOpen = useRef(openLine)
  if (openLine) lastOpen.current = openLine
  const openDetails = (id: string, quotes = false) => { setHistory(false); setOpenLine(id); setToQuotes(quotes) }
  const follow = (id: string) => { if (beside && openLine && openLine !== id) setOpenLine(id) }
  useSideButton('part details', visible.length ? () => openDetails((visible.find((line) => line.id === lastOpen.current) ?? visible[0]).id) : undefined)
  const showAll = () => { setSearch(''); filters.clear(); setTab('all') }

  const vendorsCell = (line: StdLine) => {
    const draft = candidate(line), lock = lockOf(line), issue = pending(line) ? issuesOf(line, draft).vendors : undefined
    const sent = draft.codes.filter((item) => line.rfqSentTo?.[item]).length
    const display = draft.codes.length ? <span className="ui-vendor" data-export-value={draft.codes.map(name).join('; ')}>
      <span><strong>{draft.codes.slice(0, 2).map(name).join(', ')}</strong>{draft.codes.length > 2 && <small className="shrink-0 text-muted">&nbsp;+{draft.codes.length - 2} more</small>}</span>
      <small className="text-muted">{sent === draft.codes.length ? `RFQ to all ${draft.codes.length}` : `${sent} of ${draft.codes.length} RFQs sent`}</small>
    </span> : null
    // Hardware vendors only; a vendor of another type the part already has stays, so it can be unticked.
    const options: ChecklistOption[] = stdPickable(data.vendors, [line]).map((vendor) => {
      const at = line.rfqSentTo?.[vendor.code]
      return { value: vendor.code, label: vendor.name, note: vendor.external ? 'This order only' : undefined, locked: at ? `${line.rfqSource?.[vendor.code] === 'manual' ? 'Off-system RFQ' : 'RFQ sent'} ${day(at)}` : undefined }
    })
    return <EditCell lock={lock} pending={pending(line)} issue={issue} label={`Vendors for ${line.part.partNo}`} display={display} empty={<span className="ui-ask">Choose vendors</span>}
      popup={(anchor, close) => <Checklist anchor={anchor} anchorCloses={false} label={`Vendors for ${line.part.partNo}`} noun="vendors" note={hasHardware(data.vendors) ? 'Hardware vendors' : NO_HARDWARE} max={MAX_VENDORS} options={options} value={draft.codes} onClose={close} onDone={(values) => { setVendors(line, values); close() }} />} />
  }

  const winnerCell = (line: StdLine) => {
    const draft = candidate(line), lock = lockOf(line)
    const choices = draft.codes.filter((item) => !!line.rfqSentTo?.[item] && pricedQuote(draft.quotes.find((quote) => quote.vendorCode === item)))
    const priceOf = (item: string) => Number(draft.quotes.find((quote) => quote.vendorCode === item)!.price)
    const lowest = choices.length > 1 ? Math.min(...choices.map(priceOf)) : undefined
    const display = draft.winner ? <b>{name(draft.winner)}</b> : null
    if (!lock && !draft.winner && !choices.length) return <td className="text-muted"><span data-export-value="">{draft.codes.length ? 'No prices yet' : <Nil />}</span></td>
    return <EditCell lock={lock} pending={pending(line)} label={`Winner for ${line.part.partNo}`} display={display} empty={<span className="ui-ask">Choose winner</span>}
      popup={(anchor, close) => <DropdownMenu anchor={anchor} anchorCloses={false} label={`Winner for ${line.part.partNo}`} value={draft.winner} width={240}
        options={[{ value: '', label: 'No winner yet' }, ...choices.map((item) => ({ value: item, label: name(item), note: `${money(priceOf(item))}${priceOf(item) === lowest ? ' · lowest' : ''}` }))]}
        onSelect={(value) => { setWinner(line, value); close() }} onClose={close} />} />
  }

  const dueCell = (line: StdLine) => {
    const draft = candidate(line), lock = lockOf(line), value = winnerDay(draft), issue = pending(line) ? issuesOf(line, draft).date : undefined
    if (lock || !draft.winner) return <td className={lock && value ? undefined : 'text-muted'}><span data-export-value={value}>{value ? dayLabel(value) : lock ? <Nil /> : 'Choose winner first'}</span></td>
    return <td className={tw(`${pending(line) && value !== winnerDay(fromLine(line)) ? 'cell-pending' : ''} ${issue ? 'cell-invalid' : ''}`)}>
      <DateInput away={false} className={`${tw('field-control')} ui-cell-date`} value={value} aria-label={`Delivery date for ${line.part.partNo}`} aria-invalid={!!issue} onChange={(event) => setDue(line, event.target.value)} />
      {issue ? <span className={tw('cell-error')} data-export="skip">{issue}</span> : !value && <small className="ui-ask block" data-export="skip">Needed before the PO</small>}
    </td>
  }

  const emailCell = (line: StdLine) => {
    if (line.poSentAt) return <span className="text-muted">PO {line.poSource === 'manual' ? 'recorded' : 'sent'} {day(line.poSentAt)}</span>
    if (line.sourcing === 'Direct') return <span className="text-muted">Direct order</span>
    const unsent = unsentCodes(line).length
    if (pendingRfq(line) && active) {
      const blocker = busy ? 'Working…' : pending(line) ? 'Save this row before sending' : undefined
      return <button className="ui-link" type="button" disabled={!!blocker} aria-label={`Send RFQ for ${line.part.partNo}`} title={blocker ?? `Email the RFQ to ${unsent} ${unsent === 1 ? 'vendor' : 'vendors'}`} onClick={(event) => { event.stopPropagation(); void mail('RFQ', [line]).catch(() => undefined) }}><I.send size={14} aria-hidden="true" /> Send RFQ ({unsent})</button>
    }
    const last = Object.values(line.rfqSentTo ?? {}).sort().at(-1)
    return <span className="text-muted">{last ? `RFQ sent · ${day(last)}` : 'Choose vendors'}</span>
  }

  const quotesCell = (line: StdLine) => {
    const summary = quoteSummary(line, name)
    if (line.sourcing === 'Direct') {
      const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
      return <button type="button" className="ui-quotes" data-export-value={quote?.price ? money(quote.price) : ''} aria-label={`Quotes for ${line.part.partNo}: direct order. Open the part's details`} onClick={(event) => { event.stopPropagation(); openDetails(line.id, true) }}>
        <span>{pricedQuote(quote) ? money(quote!.price) : 'No price'}</span><small>Direct order</small>
      </button>
    }
    if (!summary.codes.length) return <Nil />
    const sent = summary.codes.filter((item) => line.rfqSentTo?.[item]).length
    const [first, second] = !sent ? ['No RFQ sent', 'Prices come after the RFQ']
      : [`${summary.priced.length} of ${summary.codes.length} priced`, summary.lowest !== undefined ? `Lowest ${money(summary.lowest)} · ${summary.best}` : 'Record prices as replies come']
    return <button type="button" className="ui-quotes" data-export-value={summary.every} aria-label={`Quotes for ${line.part.partNo}: ${first}. Open the part's details`} onClick={(event) => { event.stopPropagation(); openDetails(line.id, true) }}>
      <span>{summary.lowest !== undefined && summary.priced.length > 1 ? <Mark signal="done" /> : null}{first}</span><small>{second}</small>
    </button>
  }

  const events = data.events.filter((event) => /quotation|RFQ|sourcing|direct/i.test(event.reason ?? ''))
  const partNo = (id: string) => { const part = data.lines.find((line) => line.id === id)?.part; return part && stdPartTitle(part) }
  return <>
    <SheetPage
      title="Get quotation"
      line={waiting.length > 0 && `${waiting.length} ${waiting.length === 1 ? 'part' : 'parts'} waiting for an RFQ`}
      notices={!active && <Note signal="hold">This order is {data.order.status.toLowerCase()}: the sheet is read-only and no RFQ can be sent.</Note>}
      tabs={<CountTabs label="Quotation stages" value={tab} onChange={setTab} tabs={TABS.map((key) => ({ key, label: TAB_LABEL[key], count: counts[key], signal: active ? TAB_SIGNAL[key] : undefined }))} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search model no., part, label or assembly' }}
      filters={filters}
      download={{ name: `STD quotations ${code}`, blocked: changed.length ? 'Save or discard your changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      more={[
        { label: 'Quotation history', icon: I.history, onSelect: () => { setOpenLine(null); setHistory(true) } },
        { label: 'Record off-system RFQ for several parts…', icon: I.clipboard, disabled: !!recordBlocker, reason: recordBlocker, onSelect: () => setRecording(true) },
        { label: 'Add external vendor…', icon: I.shop, onSelect: addVendor },
      ]}
      actions={active && <Button kind="main" icon={I.send} disabled={!!sendAllBlocker} title={sendAllBlocker ?? 'One combined email per vendor for every part waiting for an RFQ'} onClick={() => void mail('RFQ', waiting).catch(() => undefined)}>Send all pending RFQs ({waiting.length})</Button>}
    >
      <SheetTable width={1560} state={!visible.length && <SheetState noun="parts" filtered={lines.length > 0} onShowAll={showAll} title="No STD parts to quote yet">
        Approved STD parts routed to you appear here.
      </SheetState>}>
        <thead><tr>
          <StdPartHead sort={sort} />
          <th>Stage</th>
          <th className="min-w-[180px]"><span data-export-value="Winning vendor">Winner</span></th>
          <th>Delivery date</th>
          <th data-export="skip">Email</th>
          <th>Sourcing</th>
          <th className="min-w-[240px]">Vendors</th>
          <th className="min-w-[200px]">Quotes</th>
          <th className="ui-num">Order qty</th>
          <th>Label No.</th>
          <th>Make</th>
          <SortHead sort={sort} name="category" label="Category" />
          <th>Assembly</th>
        </tr></thead>
        <tbody>{paging.rows.map((line) => {
          const current = stage(line)
          const marked = line.id === openLine
          return <tr key={line.id} className={tw(`part-row ${marked ? 'selected-row' : ''}`)} data-selected={marked ? 'true' : 'false'} onClick={() => follow(line.id)}>
            <StdPartCell part={line.part} onOpen={() => openDetails(line.id)} />
            <td><Status signal={STAGE_SIGNAL[current]}>{current}</Status></td>
            {winnerCell(line)}
            {dueCell(line)}
            <td data-export="skip">{emailCell(line)}</td>
            <td>{line.sourcing === 'Direct' ? 'Direct order' : 'RFQ'}</td>
            {vendorsCell(line)}
            <td>{quotesCell(line)}</td>
            <td className="ui-num">{line.orderQty}</td>
            <td>{line.part.shortForm || <Nil />}</td>
            <td>{line.part.make || <Nil />}</td>
            <td>{line.part.category}</td>
            <td>{line.part.assemblyName}</td>
          </tr>
        })}</tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" />
    {changed.length > 0 && <StatusLine side="end"><div className={tw('sheet-save')} role="group" aria-label="Unsaved sheet changes">
      <span className={tw('sheet-save-count')}><i aria-hidden="true" />{changed.length} unsaved</span>
      {issueCount > 0 && <StatusBadge tone="red">{issueCount} to fix</StatusBadge>}
      <button className={tw('sheet-save-ghost')} type="button" disabled={busy} onClick={() => setDrafts({})}><I.back size={15} aria-hidden="true" /><span>Discard</span></button>
      <Button kind="main" icon={I.save} disabled={issueCount > 0 || busy} title={issueCount ? 'Fix the highlighted cells first' : 'Review and save'} onClick={() => setReviewing(true)}>Save ({changed.length})</Button>
    </div></StatusLine>}
    {reviewing && <Window id="std-quote-save" title="Save quotation changes" line={`${changed.length} ${changed.length === 1 ? 'part' : 'parts'}, saved together`} busy={busy} onClose={() => setReviewing(false)}
      summary="No email is sent."
      actions={<><Button disabled={busy} onClick={() => setReviewing(false)}>Keep editing</Button><Button kind="main" busy={busy} busyLabel="Saving…" disabled={triedSave && !!reasonProblem} onClick={() => void save().catch(() => undefined)}>Save changes</Button></>}>
      <ol className="ui-review" aria-label="Changes to save">{changed.map(({ line, draft }) => <li key={line.id}>
        <strong>{stdPartLines(line.part).main}<small>{stdPartLines(line.part).rest}</small></strong>
        <Changes label={`Changes to ${line.part.partNo}`} items={draftChanges(line, draft, name)} />
      </li>)}</ol>
      {needsReason && <Field label="Reason for the delivery-date correction" hint="An off-system PO's delivery date changes. One reason covers this save and is kept in the part's history." aside={`${reason.length} / ${LIMITS.reason}`} error={triedSave ? reasonProblem : undefined}>
        <textarea rows={3} maxLength={LIMITS.reason} value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>}
    </Window>}
    {history && <SidePanel label="Quotation history" onClose={() => setHistory(false)}><div className="pn">
      <PanelHead title="Quotation history" line={`${events.length} ${events.length === 1 ? 'event' : 'events'} on this order`} closeLabel="Close quotation history" onClose={() => setHistory(false)} />
      <div className="pn-body">{events.length ? <ul className="pn-rows" aria-label="Quotation events">{events.map((event) => <li key={event.id}><div>
        <b>{event.reason}</b>
        <small className="block text-muted">{[partNo(event.partId), event.actor, showDateTime(event.at)].filter(Boolean).join(' · ')}</small>
      </div></li>)}</ul> : <p className="text-muted">No quotation changes yet.</p>}</div>
    </div></SidePanel>}
    {selected && <StdLineDrawer key={selected.id} line={selected} data={data} draft={candidate(selected)} start={toQuotes ? 'quotes' : undefined} onChange={(next) => patch(selected, () => next)} onClose={() => setOpenLine(null)} />}
    {recording && <StdRfqRecord data={data} lines={recordLines} act={act} onClose={() => setRecording(false)} />}
  </>
}
