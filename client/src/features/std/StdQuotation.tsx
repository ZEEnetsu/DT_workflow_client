import { useEffect, useMemo, useState, type SetStateAction } from 'react'
import { Award, Boxes, ClipboardCheck, History, Save, Send } from 'lucide-react'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { SearchBox, StatCard, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { stdAction, type StdLine, type StdQuote } from './std-api'
import { stdDay } from './std-flow'
import { useAuth } from '../../state/auth'
import { useStdOrder, useStdDirty } from './StdOrderScope'
import { StdIdentityCells, StdIdentityHead, type PurchaseProps } from './StdPurchase'
import { dayIssue, moneyIssue } from '../../domain/input-rules'
import { CategorySort, sortByCategory, type CategoryOrder } from './StdCategory'
import { OfflineField, StdOfflineReview, actualDateIssue, priceIssue, type OfflineRfqDraft, type OfflineRfqSlot } from './StdOfflineEdit'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { Select } from '../../shared/ui/Select'
import { DateInput } from '../../shared/ui/DateInput'

type Draft = { codes: string[]; quotes: StdQuote[]; winner: string }
const fromLine = (line: StdLine): Draft => ({ codes: [...line.rfqVendorCodes ?? []], quotes: [...line.quotes ?? []], winner: line.chosenVendorCode ?? '' })
const stage = (line: StdLine) => line.poSentAt ? 'Ordered' : !line.approvedAt ? 'Awaiting approval' : line.sourcing === 'Direct' ? 'Direct order' : line.chosenVendorCode ? line.quotes?.find((quote) => quote.vendorCode === line.chosenVendorCode)?.expectedAt ? 'Ready for PO' : 'Delivery date needed' : !(line.rfqVendorCodes ?? []).length ? 'Needs vendors' : (line.rfqVendorCodes ?? []).some((code) => !line.rfqSentTo?.[code]) ? 'Ready for RFQ' : 'Awaiting quotation'
const pendingRfq = (line: StdLine) => !!line.approvedAt && !line.cancelledAt && !line.poSentAt && line.sourcing !== 'Direct' && (line.rfqVendorCodes ?? []).some((code) => !line.rfqSentTo?.[code])
const editCue = 'enabled:border-accent-ink/40 enabled:bg-accent-soft/40 enabled:hover:border-accent-ink enabled:focus-visible:outline-2 enabled:focus-visible:outline-[var(--focus-line)] disabled:cursor-not-allowed disabled:bg-surface-soft disabled:text-muted'

export function StdQuotation({ data, busy, act, mail }: PurchaseProps) {
  const { code } = useStdOrder()
  const { profile } = useAuth()
  const draftKey = `denso-std-quotation-drafts:${profile?.user.id ?? ''}`
  const [search, setSearch] = useState('')
  const [categoryOrder, setCategoryOrder] = useState<CategoryOrder>('original')
  const [draftBook, setDraftBook] = useState<Record<string, Record<string, Draft>>>(() => {
    try { return JSON.parse(window.sessionStorage.getItem(draftKey) ?? '{}') }
    catch { return {} }
  })
  const drafts = draftBook[code] ?? {}
  const setDrafts = (next: SetStateAction<Record<string, Draft>>) => setDraftBook((before) => ({ ...before, [code]: typeof next === 'function' ? next(before[code] ?? {}) : next }))
  const [selected, setSelected] = useState<string[]>([])
  const [history, setHistory] = useState(false)
  const [offline, setOffline] = useState<Record<string, OfflineRfqDraft>>({})
  const [offlineReview, setOfflineReview] = useState(false)
  const [focusCell, setFocusCell] = useState('')
  const lines = data.lines.filter((line) => line.orderQty > 0)
  const vendorName = (code: string) => data.vendors.find((vendor) => vendor.code === code)?.name ?? code
  const fields = useMemo<FilterField<StdLine>[]>(() => [
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
    { key: 'sourcing', label: 'Sourcing', values: (line) => line.sourcing === 'Direct' ? 'Direct order' : 'RFQ' },
    { key: 'stage', label: 'Stage', values: stage, order: ['Awaiting approval', 'Needs vendors', 'Ready for RFQ', 'Awaiting quotation', 'Delivery date needed', 'Ready for PO', 'Direct order', 'Ordered'] },
    { key: 'vendor', label: 'Vendor', values: (line) => line.rfqVendorCodes ?? [], format: vendorName },
  ], [data.vendors])
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.modelNo} ${line.part.description} ${line.part.shortForm ?? ''} ${line.part.make} ${line.part.assemblyName}`.toLowerCase().includes(search.trim().toLowerCase()))
  const filters = useListFilters(fields, searched)
  const visible = sortByCategory(filters.apply(searched), categoryOrder)
  const paging = usePagination(visible, `${code}|${search}|${categoryOrder}|${JSON.stringify(filters.selected)}`)
  const candidate = (line: StdLine) => drafts[line.id] ?? fromLine(line)
  const changed = Object.entries(drafts).filter(([id, draft]) => {
    const line = lines.find((item) => item.id === id)
    return line && JSON.stringify(draft) !== JSON.stringify(fromLine(line))
  })
  const invalidDraft = changed.some(([, draft]) => draft.quotes.some((quote) => !!quote.price && !!moneyIssue(quote.price, { label: 'Unit price' })))
  const offlineRows = lines.filter((line) => !!offline[line.id])
  useStdDirty(changed.length > 0 || offlineRows.length > 0, () => { setDrafts({}); setOffline({}) })
  useEffect(() => { try { window.sessionStorage.setItem(draftKey, JSON.stringify(draftBook)) } catch { /* Session storage is optional. */ } }, [draftBook, draftKey])
  useOnChange([code], () => { setSelected([]); setHistory(false); setOffline({}); setOfflineReview(false); setFocusCell(''); setSearch('') })
  const manualCodes = (line: StdLine) => (line.rfqVendorCodes ?? []).filter((vendorCode) => line.rfqSource?.[vendorCode] === 'manual')
  const systemCodes = (line: StdLine) => (line.rfqVendorCodes ?? []).filter((vendorCode) => line.rfqSource?.[vendorCode] !== 'manual')
  const fromOfflineLine = (line: StdLine): OfflineRfqDraft => {
    const slots = manualCodes(line).map((vendorCode) => { const quote = line.quotes?.find((item) => item.vendorCode === vendorCode); return { vendorCode, name: vendorName(vendorCode), requestedDate: stdDay(line.rfqSentTo?.[vendorCode]) ?? '', price: quote?.price ?? '', expectedAt: stdDay(quote?.expectedAt) ?? '' } })
    return { slots, winnerSlot: slots.findIndex((slot) => slot.vendorCode === line.chosenVendorCode) >= 0 ? slots.findIndex((slot) => slot.vendorCode === line.chosenVendorCode) : undefined, winnerCode: systemCodes(line).includes(line.chosenVendorCode ?? '') ? line.chosenVendorCode : undefined }
  }
  const emptySlot = (): OfflineRfqSlot => ({ name: '', requestedDate: '', price: '', expectedAt: '' })
  const startOffline = (line: StdLine, focus?: string) => {
    if (changed.length || data.order.status !== 'Active' || !line.approvedAt || line.cancelledAt || line.poSentAt && line.poSource !== 'manual') return
    setOffline((before) => before[line.id] ? before : { ...before, [line.id]: { ...fromOfflineLine(line), slots: fromOfflineLine(line).slots.length ? fromOfflineLine(line).slots : [emptySlot()] } })
    if (focus) setFocusCell(focus)
  }
  const patchOffline = (line: StdLine, slot: number, change: Partial<OfflineRfqSlot>) => setOffline((before) => {
    const draft = before[line.id] ?? fromOfflineLine(line), slots = [...draft.slots]
    while (slots.length <= slot) slots.push(emptySlot())
    slots[slot] = { ...slots[slot], ...change }
    return { ...before, [line.id]: { ...draft, slots } }
  })
  const offlineIssue = (line: StdLine, draft: OfflineRfqDraft) => draft.slots.length + systemCodes(line).length > 5 || draft.slots.some((slot) => !slot.name.trim() || !!actualDateIssue(slot.requestedDate, 'RFQ date') || !!priceIssue(slot.price) || !!slot.expectedAt && (!!dayIssue(slot.expectedAt, 'Expected date') || slot.expectedAt < slot.requestedDate)) || draft.winnerSlot !== undefined && (!draft.slots[draft.winnerSlot]?.price || !!line.poSentAt && !draft.slots[draft.winnerSlot]?.expectedAt)
  const offlineInvalid = offlineRows.some((line) => offlineIssue(line, offline[line.id]))
  const dueCorrection = offlineRows.some((line) => line.poSource === 'manual' && offline[line.id].slots.find((_, index) => index === offline[line.id].winnerSlot)?.expectedAt !== stdDay(line.revisedExpectedAt ?? line.expectedAt) && offline[line.id].winnerSlot !== undefined)
  const saveOffline = async (reason: string) => {
    const rows = offlineRows.map((line) => ({ id: line.id, revision: line.revision, ...offline[line.id] }))
    await act(() => stdAction(`orders/${encodeURIComponent(code)}/off-system/rfqs/save`, 'POST', { rows, reason }), `Saved ${rows.length} off-system RFQ record${rows.length === 1 ? '' : 's'}.`)
    setOffline({}); setOfflineReview(false); setSelected([]); setFocusCell('')
  }
  const patch = (line: StdLine, change: (draft: Draft) => Draft) => setDrafts((before) => ({ ...before, [line.id]: change(before[line.id] ?? fromLine(line)) }))
  const setVendor = (line: StdLine, slot: number, code: string) => patch(line, (before) => {
    const old = before.codes[slot]
    if (old === code) return before
    if (code && before.codes.some((item, index) => item === code && index !== slot)) return before
    const codes = [...before.codes]; codes[slot] = code
    const used = codes.filter(Boolean)
    return { codes: used, quotes: before.quotes.filter((quote) => quote.vendorCode !== old && used.includes(quote.vendorCode)).concat(code ? [{ vendorCode: code, price: '', expectedAt: '' }] : []), winner: before.winner === old ? '' : before.winner }
  })
  const setQuote = (line: StdLine, code: string, field: 'price' | 'expectedAt', value: string) => patch(line, (before) => ({ ...before, winner: field === 'price' && !value && before.winner === code ? '' : before.winner, quotes: before.quotes.some((quote) => quote.vendorCode === code) ? before.quotes.map((quote) => quote.vendorCode === code ? { ...quote, [field]: value } : quote) : [...before.quotes, { vendorCode: code, price: field === 'price' ? value : '', expectedAt: field === 'expectedAt' ? value : '' }] }))
  const save = async () => {
    if (!changed.length) return
    const rows = changed.map(([id, draft]) => ({ id, revision: lines.find((line) => line.id === id)!.revision, sourcing: 'RFQ', rfqVendorCodes: draft.codes, quotes: draft.quotes, chosenVendorCode: draft.winner || undefined }))
    await act(() => stdAction(`orders/${encodeURIComponent(code)}/sourcing/batch`, 'PUT', { rows }), `${rows.length} quotation row${rows.length === 1 ? '' : 's'} saved.`)
    setDrafts({})
  }
  const eligible = visible.filter(pendingRfq)
  const picked = eligible.filter((line) => selected.includes(line.id))
  const manualEligible = visible.filter((line) => line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt)
  const manualPicked = manualEligible.filter((line) => selected.includes(line.id))
  const allPicked = manualEligible.length > 0 && manualPicked.length === manualEligible.length

  return <>
    <div className={tw('stat-grid')}><StatCard icon={<Boxes size={19} />} label="Assigned parts" value={lines.length} detail="Routed to your account" /><StatCard icon={<Send size={19} />} label="RFQs to send" value={lines.filter(pendingRfq).length} detail="Vendor requests waiting" tone="amber" /><StatCard icon={<ClipboardCheck size={19} />} label="Awaiting quotation" value={lines.filter((line) => stage(line) === 'Awaiting quotation').length} detail="Requests recorded or sent" tone="purple" /><StatCard icon={<Award size={19} />} label="Ready for PO" value={lines.filter((line) => stage(line) === 'Ready for PO').length} detail="Winner and date saved" tone="green" /></div>
    <section className={tw('surface table-surface')} aria-label="STD Get quotation sheet">
      <ListHeader title="Get quotation" count={lines.length} search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, model or assembly" />} filters={filters}
        download={{ name: `STD quotations ${code}`, blocked: changed.length || offlineRows.length ? 'Save or discard changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        actions={<div className="flex flex-wrap items-center gap-2"><CategorySort value={categoryOrder} onChange={setCategoryOrder} /><button className={tw('button button-secondary toolbar-button')} disabled={!changed.length && !offlineRows.length || busy} onClick={() => { setDrafts({}); setOffline({}); setFocusCell('') }}>Discard</button><button className={tw('button button-primary toolbar-button')} disabled={!changed.length || invalidDraft || busy || !!offlineRows.length} title={invalidDraft ? 'Correct the highlighted unit price before saving.' : undefined} onClick={() => void save().catch(() => undefined)}><Save size={15} /> Save ({changed.length})</button>{offlineRows.length > 0 && <button className={tw('button button-primary toolbar-button')} disabled={offlineInvalid || busy} onClick={() => setOfflineReview(true)}><Save size={15} /> Save off-system ({offlineRows.length})</button>}<button className={tw('button button-secondary toolbar-button')} disabled={!picked.length || !!changed.length || !!offlineRows.length || busy || data.order.status !== 'Active'} onClick={() => void mail('RFQ', picked).catch(() => undefined)}><Send size={15} /> Send selected RFQs ({picked.length})</button><button className={tw('button button-secondary toolbar-button')} disabled={!eligible.length || !!changed.length || !!offlineRows.length || busy || data.order.status !== 'Active'} onClick={() => void mail('RFQ', eligible).catch(() => undefined)}>Send all pending RFQs ({eligible.length})</button><button className={tw('button button-secondary toolbar-button')} disabled={!manualPicked.length || !!changed.length || busy || data.order.status !== 'Active'} onClick={() => { manualPicked.forEach((line) => startOffline(line)); setSelected([]) }}>Record off-system RFQ ({manualPicked.length})</button><button className={tw('button button-secondary toolbar-button')} aria-pressed={history} onClick={() => setHistory(!history)}><History size={15} /> History</button></div>}
        meta={<span><b>{visible.length}</b> of {lines.length} parts · {picked.length} selected</span>} />
      <p className="px-5 py-2 text-small text-muted">Email RFQs use the vendor selectors. For off-system RFQs, double-click an empty vendor cell or choose Record off-system RFQ, then edit each vendor, request date, price and expected date in the sheet. Save off-system reviews the records without sending email.</p>
      <ScrollableTable><table className={`${tw('data-table')} min-w-[2900px]`}><thead><tr><StdIdentityHead scrollDescription first={<><input type="checkbox" aria-label="Select all available RFQ parts" data-export="skip" checked={allPicked} disabled={!manualEligible.length} onChange={() => setSelected(allPicked ? [] : manualEligible.map((line) => line.id))} /> Part no.</>} /><th>Label No.</th><th>Make</th><th>Category</th><th>Assembly</th><th className={tw('number-col')}>Order qty</th><th>Sourcing</th>{Array.from({ length: 5 }, (_, slot) => <th key={slot}>Vendor {slot + 1} / Unit price</th>)}<th>Winning vendor</th><th>Delivery date</th><th>Stage</th><th data-export="skip">RFQ</th></tr></thead><tbody>{paging.rows.map((line) => {
        const draft = candidate(line), locked = !line.approvedAt || !!line.cancelledAt || !!line.poSentAt || line.sourcing === 'Direct' || data.order.status !== 'Active'
        const offlineMode = !!offline[line.id] || manualCodes(line).length > 0
        const off = offline[line.id] ?? fromOfflineLine(line)
        const fixedCodes = systemCodes(line)
        const offEditable = data.order.status === 'Active' && !!line.approvedAt && !line.cancelledAt && (!line.poSentAt || line.poSource === 'manual')
        return <tr key={line.id} className={tw('part-row')}><StdIdentityCells scrollDescription line={line} first={manualEligible.includes(line) && <input type="checkbox" aria-label={`Select RFQ ${line.part.partNo}`} data-export="skip" checked={selected.includes(line.id)} onChange={() => setSelected((before) => before.includes(line.id) ? before.filter((id) => id !== line.id) : [...before, line.id])} />} /><td>{line.part.shortForm || '—'}</td><td>{line.part.make || '—'}</td><td>{line.part.category}</td><td>{line.part.assemblyName}</td><td className={tw('number-col')}>{line.orderQty}</td><td><StatusBadge tone={line.sourcing === 'Direct' ? 'purple' : 'blue'}>{line.sourcing === 'Direct' ? 'Direct order' : 'RFQ'}</StatusBadge></td>
          {Array.from({ length: 5 }, (_, slot) => {
            if (offlineMode) {
              const fixedCode = fixedCodes[slot]
              if (fixedCode) { const fixedQuote = draft.quotes.find((item) => item.vendorCode === fixedCode); return <td key={slot} className="min-w-[210px]"><strong className="text-small">{vendorName(fixedCode)}</strong><small className="mt-1 block text-muted">{line.rfqSentTo?.[fixedCode] ? `RFQ sent by email · ${stdDay(line.rfqSentTo[fixedCode])}` : 'RFQ awaiting email'}</small><input aria-label={`Quote price from ${vendorName(fixedCode)} for ${line.part.partNo}`} className={`w-full rounded border border-line px-2 py-1 text-small ${editCue}`} inputMode="decimal" placeholder="Unit price ₹" value={fixedQuote?.price ?? ''} disabled={locked || !line.rfqSentTo?.[fixedCode] || !!offline[line.id]} onChange={(event) => setQuote(line, fixedCode, 'price', event.target.value)} />{fixedQuote?.price && moneyIssue(fixedQuote.price, { label: 'Unit price' }) && <small className="text-danger-ink">{moneyIssue(fixedQuote.price, { label: 'Unit price' })}</small>}</td> }
              const index = slot - fixedCodes.length, entry = off.slots[index], canAdd = index === off.slots.length && fixedCodes.length + off.slots.length < 5 && !line.poSentAt
              if (!entry && !canAdd) return <td key={slot}>—</td>
              const value = entry ?? emptySlot(), prefix = `RFQ vendor ${slot + 1} for ${line.part.partNo}`
              return <td key={slot} className="min-w-[210px]"><div className="grid gap-1.5">
                <OfflineField label={prefix} value={value.name} disabled={!offEditable} autoStart={focusCell === `${line.id}:${slot}:vendor`} onStart={() => startOffline(line)} onChange={(name) => patchOffline(line, index, { name })} issue={offline[line.id] && !value.name.trim() && !!entry ? 'Vendor is required.' : undefined} placeholder="Vendor name" />
                {entry && <><OfflineField label={`Request date from ${prefix}`} value={value.requestedDate} kind="date" disabled={!offEditable} onStart={() => startOffline(line)} onChange={(requestedDate) => patchOffline(line, index, { requestedDate })} issue={offline[line.id] ? actualDateIssue(value.requestedDate, 'RFQ date') : undefined} />
                  <OfflineField label={`Unit price from ${prefix}`} value={value.price} kind="price" disabled={!offEditable} onStart={() => startOffline(line)} onChange={(price) => patchOffline(line, index, { price })} issue={priceIssue(value.price)} placeholder="Optional price ₹" />
                  <OfflineField label={`Expected date from ${prefix}`} value={value.expectedAt} kind="date" disabled={!offEditable} onStart={() => startOffline(line)} onChange={(expectedAt) => patchOffline(line, index, { expectedAt })} issue={value.expectedAt ? dayIssue(value.expectedAt, 'Expected date') || (value.requestedDate && value.expectedAt < value.requestedDate ? 'Expected date must follow RFQ date.' : undefined) : undefined} />
                  {value.vendorCode && <small className="text-muted">Recorded off-system</small>}</>}
              </div></td>
            }
            const code = draft.codes[slot] ?? '', quote = draft.quotes.find((item) => item.vendorCode === code), sent = !!line.rfqSentTo?.[code]
            const quotePriceIssue = quote?.price ? moneyIssue(quote.price, { label: 'Unit price' }) : undefined
            return <td key={slot} className="min-w-[210px]"><div className="grid gap-1"><Select aria-label={`Vendor ${slot + 1} for ${line.part.partNo}`} className={`${tw('toolbar-select')} ${editCue}`} value={code} disabled={locked || sent || !!offlineRows.length} title={sent ? 'RFQ already recorded for this vendor.' : undefined} onChange={(event) => setVendor(line, slot, event.target.value)}><option value="">Choose vendor</option>{data.vendors.map((vendor) => <option key={vendor.code} value={vendor.code} disabled={draft.codes.includes(vendor.code) && vendor.code !== code}>{vendor.name}</option>)}</Select>{code ? <><span className="text-small text-muted">{sent ? 'RFQ sent · enter price' : 'Save, then send RFQ'}</span><input aria-label={`Quote price from ${vendorName(code)} for ${line.part.partNo}`} aria-invalid={!!quotePriceIssue} className={`w-full rounded border border-line px-2 py-1 text-small ${editCue}`} inputMode="decimal" placeholder="Unit price ₹" value={quote?.price ?? ''} disabled={locked || !sent || !!offlineRows.length} onChange={(event) => setQuote(line, code, 'price', event.target.value)} />{quotePriceIssue && <small className="text-danger-ink">{quotePriceIssue}</small>}</> : <div className="rounded border border-accent-ink/30 bg-accent-soft/30 px-2 py-1 text-small text-muted" tabIndex={locked ? undefined : 0} role={locked ? undefined : 'button'} aria-label={`Edit off-system vendor ${slot + 1} for ${line.part.partNo}`} onDoubleClick={() => startOffline(line, `${line.id}:${systemCodes(line).length}:vendor`)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); startOffline(line, `${line.id}:${systemCodes(line).length}:vendor`) } }}>Double-click for off-system vendor</div>}</div></td>
          })}{(() => {
            if (offlineMode) return <><td className="min-w-[185px]"><Select aria-label={`Winning off-system vendor for ${line.part.partNo}`} className={`${tw('toolbar-select')} ${editCue}`} value={off.winnerSlot !== undefined ? `manual:${off.winnerSlot}` : off.winnerCode ? `system:${off.winnerCode}` : ''} disabled={!offEditable || !!line.poSentAt} onChange={(event) => { const value = event.target.value; startOffline(line); setOffline((before) => ({ ...before, [line.id]: { ...(before[line.id] ?? off), winnerSlot: value.startsWith('manual:') ? Number(value.slice(7)) : undefined, winnerCode: value.startsWith('system:') ? value.slice(7) : undefined } })) }}><option value="">Choose winner</option>{fixedCodes.filter((code) => !!line.rfqSentTo?.[code] && !!draft.quotes.find((quote) => quote.vendorCode === code && !!quote.price && !moneyIssue(quote.price, { label: 'Unit price' }))).map((code) => <option key={code} value={`system:${code}`}>{vendorName(code)} · email</option>)}{off.slots.map((slot, index) => slot.name && slot.price && !priceIssue(slot.price) ? <option key={index} value={`manual:${index}`}>{slot.name}</option> : null)}</Select><small className="mt-1 block text-muted">Choose a priced vendor before placing the PO.</small></td><td className="min-w-[170px]">{off.winnerSlot !== undefined ? off.slots[off.winnerSlot]?.expectedAt || 'Date needed before PO' : off.winnerCode ? stdDay(draft.quotes.find((quote) => quote.vendorCode === off.winnerCode)?.expectedAt) ?? 'Date needed before PO' : 'Choose winner'}</td></>
            const choices = draft.codes.filter((code) => !!line.rfqSentTo?.[code] && !!draft.quotes.find((quote) => quote.vendorCode === code && !!quote.price && !moneyIssue(quote.price, { label: 'Unit price' })))
            const winningQuote = draft.quotes.find((quote) => quote.vendorCode === draft.winner)
            return <><td className="min-w-[185px]"><Select aria-label={`Winning vendor for ${line.part.partNo}`} className={`${tw('toolbar-select')} ${editCue}`} value={draft.winner} disabled={locked} onChange={(event) => patch(line, (before) => ({ ...before, winner: event.target.value }))}><option value="">Choose winner</option>{choices.map((code) => <option key={code} value={code}>{vendorName(code)}</option>)}</Select><small className="mt-1 block text-muted">{draft.winner ? 'Can change until PO is placed' : choices.length ? 'Choose a priced RFQ vendor' : 'Send or record RFQ, then enter a price'}</small></td><td className="min-w-[170px]"><DateInput aria-label={`Delivery date for ${line.part.partNo}`} className={`w-full rounded border border-line px-2 py-1 text-small ${editCue}`} value={stdDay(winningQuote?.expectedAt) ?? ''} disabled={locked || !draft.winner} onChange={(event) => setQuote(line, draft.winner, 'expectedAt', event.target.value)} /><small className="mt-1 block text-muted">{draft.winner ? winningQuote?.expectedAt ? 'Agreed date saved with winner' : 'Required before sending PO' : 'Choose winner first'}</small></td></>
          })()}<td><StatusBadge tone={line.poSentAt ? 'green' : 'amber'}>{stage(line)}</StatusBadge></td><td data-export="skip">{offlineMode ? <button className={tw('button button-secondary')} disabled={busy || !offEditable} onClick={() => startOffline(line)}>Correct RFQ</button> : <button className={tw('button button-secondary')} disabled={busy || locked || !pendingRfq(line) || !!changed.length || !!offlineRows.length} title={changed.length ? 'Save changes before sending RFQ.' : undefined} onClick={() => void mail('RFQ', [line]).catch(() => undefined)}>Send RFQ</button>}</td></tr>
      })}</tbody></table>{!visible.length && <div className={tw('empty-table')}>No assigned STD parts match.</div>}</ScrollableTable><Pagination {...paging} />
    </section>
    {history && <section className={`${tw('surface')} mt-4 p-4`} aria-label="STD quotation history"><h2 className="font-bold">Quotation history</h2><ul className="mt-2 max-h-72 space-y-1 overflow-y-auto text-small text-muted">{data.events.filter((event) => /quotation|RFQ|sourcing|direct/i.test(event.reason ?? '')).map((event) => <li key={event.id}>{event.at} · {event.actor} · {event.reason}</li>)}</ul></section>}
    {offlineReview && <StdOfflineReview title="Review off-system RFQs" rows={offlineRows.map((line) => ({ partNo: line.part.partNo, correction: manualCodes(line).length > 0, summary: offline[line.id].slots.map((slot) => `${slot.name} · requested ${slot.requestedDate}${slot.price ? ` · ₹${slot.price}` : ''}${slot.expectedAt ? ` · expected ${slot.expectedAt}` : ''}`).join('; ') }))} requiresReason={dueCorrection} busy={busy} onClose={() => setOfflineReview(false)} onConfirm={saveOffline} />}
  </>
}
