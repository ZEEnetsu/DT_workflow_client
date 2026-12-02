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
import { useStdOrder } from './StdOrderScope'
import { StdIdentityCells, StdIdentityHead, type PurchaseProps } from './StdPurchase'
import { moneyIssue } from '../../domain/input-rules'

type Draft = { codes: string[]; quotes: StdQuote[]; winner: string }
const fromLine = (line: StdLine): Draft => ({ codes: [...line.rfqVendorCodes ?? []], quotes: [...line.quotes ?? []], winner: line.chosenVendorCode ?? '' })
const stage = (line: StdLine) => line.poSentAt ? 'Ordered' : !line.approvedAt ? 'Awaiting approval' : line.sourcing === 'Direct' ? 'Direct order' : line.chosenVendorCode ? line.quotes?.find((quote) => quote.vendorCode === line.chosenVendorCode)?.expectedAt ? 'Ready for PO' : 'Delivery date needed' : !(line.rfqVendorCodes ?? []).length ? 'Needs vendors' : (line.rfqVendorCodes ?? []).some((code) => !line.rfqSentTo?.[code]) ? 'Ready for RFQ' : 'Awaiting quotation'
const pendingRfq = (line: StdLine) => !!line.approvedAt && !line.cancelledAt && !line.poSentAt && line.sourcing !== 'Direct' && (line.rfqVendorCodes ?? []).some((code) => !line.rfqSentTo?.[code])
const editCue = 'enabled:border-accent/40 enabled:bg-accent-soft/40 enabled:hover:border-accent enabled:focus-visible:outline-2 enabled:focus-visible:outline-[var(--focus-line)] disabled:cursor-not-allowed disabled:bg-surface-soft disabled:text-muted'

export function StdQuotation({ data, busy, act, mail }: PurchaseProps) {
  const { code, setDirty } = useStdOrder()
  const { profile } = useAuth()
  const draftKey = `denso-std-quotation-drafts:${profile?.user.id ?? ''}`
  const [search, setSearch] = useState('')
  const [draftBook, setDraftBook] = useState<Record<string, Record<string, Draft>>>(() => {
    try { return JSON.parse(window.sessionStorage.getItem(draftKey) ?? '{}') }
    catch { return {} }
  })
  const drafts = draftBook[code] ?? {}
  const setDrafts = (next: SetStateAction<Record<string, Draft>>) => setDraftBook((before) => ({ ...before, [code]: typeof next === 'function' ? next(before[code] ?? {}) : next }))
  const [selected, setSelected] = useState<string[]>([])
  const [history, setHistory] = useState(false)
  const lines = data.lines.filter((line) => line.orderQty > 0)
  const vendorName = (code: string) => data.vendors.find((vendor) => vendor.code === code)?.name ?? code
  const fields = useMemo<FilterField<StdLine>[]>(() => [
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'sourcing', label: 'Sourcing', values: (line) => line.sourcing === 'Direct' ? 'Direct order' : 'RFQ' },
    { key: 'stage', label: 'Stage', values: stage, order: ['Awaiting approval', 'Needs vendors', 'Ready for RFQ', 'Awaiting quotation', 'Delivery date needed', 'Ready for PO', 'Direct order', 'Ordered'] },
    { key: 'vendor', label: 'Vendor', values: (line) => line.rfqVendorCodes ?? [], format: vendorName },
  ], [data.vendors])
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.modelNo} ${line.part.description} ${line.part.assemblyName}`.toLowerCase().includes(search.trim().toLowerCase()))
  const filters = useListFilters(fields, searched)
  const visible = filters.apply(searched)
  const paging = usePagination(visible, `${code}|${search}|${JSON.stringify(filters.selected)}`)
  const candidate = (line: StdLine) => drafts[line.id] ?? fromLine(line)
  const changed = Object.entries(drafts).filter(([id, draft]) => {
    const line = lines.find((item) => item.id === id)
    return line && JSON.stringify(draft) !== JSON.stringify(fromLine(line))
  })
  const invalidDraft = changed.some(([, draft]) => draft.quotes.some((quote) => !!quote.price && !!moneyIssue(quote.price, { label: 'Unit price' })))
  useEffect(() => setDirty(changed.length > 0), [changed.length, setDirty])
  useEffect(() => () => setDirty(false), [setDirty])
  useEffect(() => { try { window.sessionStorage.setItem(draftKey, JSON.stringify(draftBook)) } catch { /* Session storage is optional. */ } }, [draftBook, draftKey])
  useEffect(() => { setSelected([]); setHistory(false); setSearch('') }, [code])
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
  const allPicked = eligible.length > 0 && picked.length === eligible.length

  return <>
    <div className={tw('stat-grid')}><StatCard icon={<Boxes size={19} />} label="Assigned parts" value={lines.length} detail="Routed to your account" /><StatCard icon={<Send size={19} />} label="RFQs to send" value={lines.filter(pendingRfq).length} detail="Vendor requests waiting" tone="amber" /><StatCard icon={<ClipboardCheck size={19} />} label="Awaiting quotation" value={lines.filter((line) => stage(line) === 'Awaiting quotation').length} detail="RFQs already sent" tone="purple" /><StatCard icon={<Award size={19} />} label="Ready for PO" value={lines.filter((line) => stage(line) === 'Ready for PO').length} detail="Winner and date saved" tone="green" /></div>
    <section className={tw('surface table-surface')} aria-label="STD Get quotation sheet">
      <ListHeader title="Get quotation" count={lines.length} search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, model or assembly" />} filters={filters}
        download={{ name: `STD quotations ${code}`, blocked: changed.length ? 'Save or discard changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        actions={<div className="flex flex-wrap gap-2"><button className={tw('button button-secondary toolbar-button')} disabled={!changed.length || busy} onClick={() => setDrafts({})}>Discard</button><button className={tw('button button-primary toolbar-button')} disabled={!changed.length || invalidDraft || busy} title={invalidDraft ? 'Correct the highlighted unit price before saving.' : undefined} onClick={() => void save().catch(() => undefined)}><Save size={15} /> Save ({changed.length})</button><button className={tw('button button-secondary toolbar-button')} disabled={!picked.length || !!changed.length || busy || data.order.status !== 'Active'} onClick={() => void mail('RFQ', picked).catch(() => undefined)}><Send size={15} /> Send selected RFQs ({picked.length})</button><button className={tw('button button-secondary toolbar-button')} disabled={!eligible.length || !!changed.length || busy || data.order.status !== 'Active'} onClick={() => void mail('RFQ', eligible).catch(() => undefined)}>Send all pending RFQs ({eligible.length})</button><button className={tw('button button-secondary toolbar-button')} aria-pressed={history} onClick={() => setHistory(!history)}><History size={15} /> History</button></div>}
        meta={<span><b>{visible.length}</b> of {lines.length} parts · {picked.length} selected</span>} />
      <p className="px-5 py-2 text-xs text-muted">Tinted fields can be edited. Save vendors before sending RFQs; record prices, choose a winner, then add the delivery date before the PO.</p>
      <ScrollableTable><table className={`${tw('data-table')} min-w-[2520px]`}><thead><tr><StdIdentityHead first={<><input type="checkbox" aria-label="Select all pending RFQs" data-export="skip" checked={allPicked} disabled={!eligible.length} onChange={() => setSelected(allPicked ? [] : eligible.map((line) => line.id))} /> Part no.</>} /><th>Assembly</th><th className={tw('number-col')}>Order qty</th><th>Sourcing</th>{Array.from({ length: 5 }, (_, slot) => <th key={slot}>Vendor {slot + 1} / Unit price</th>)}<th>Winning vendor</th><th>Delivery date</th><th>Stage</th><th data-export="skip">RFQ</th></tr></thead><tbody>{paging.rows.map((line) => {
        const draft = candidate(line), locked = !line.approvedAt || !!line.cancelledAt || !!line.poSentAt || line.sourcing === 'Direct' || data.order.status !== 'Active'
        return <tr key={line.id} className={tw('part-row')}><StdIdentityCells line={line} first={pendingRfq(line) && <input type="checkbox" aria-label={`Select RFQ ${line.part.partNo}`} data-export="skip" checked={selected.includes(line.id)} onChange={() => setSelected((before) => before.includes(line.id) ? before.filter((id) => id !== line.id) : [...before, line.id])} />} /><td>{line.part.assemblyName}</td><td className={tw('number-col')}>{line.orderQty}</td><td><StatusBadge tone={line.sourcing === 'Direct' ? 'purple' : 'blue'}>{line.sourcing === 'Direct' ? 'Direct order' : 'RFQ'}</StatusBadge></td>
          {Array.from({ length: 5 }, (_, slot) => {
            const code = draft.codes[slot] ?? '', quote = draft.quotes.find((item) => item.vendorCode === code), sent = !!line.rfqSentTo?.[code]
            const priceIssue = quote?.price ? moneyIssue(quote.price, { label: 'Unit price' }) : undefined
            return <td key={slot} className="min-w-[210px]"><div className="grid gap-1"><select aria-label={`Vendor ${slot + 1} for ${line.part.partNo}`} className={`${tw('toolbar-select')} ${editCue}`} value={code} disabled={locked || sent} title={sent ? 'RFQ already sent to this vendor.' : undefined} onChange={(event) => setVendor(line, slot, event.target.value)}><option value="">Choose vendor</option>{data.vendors.map((vendor) => <option key={vendor.code} value={vendor.code} disabled={draft.codes.includes(vendor.code) && vendor.code !== code}>{vendor.name}</option>)}</select>{code && <><span className="text-[11px] text-muted">{sent ? 'RFQ sent · enter price' : 'Save, then send RFQ'}</span><input aria-label={`Quote price from ${vendorName(code)} for ${line.part.partNo}`} aria-invalid={!!priceIssue} className={`w-full rounded border border-line px-2 py-1 text-xs ${editCue}`} inputMode="decimal" placeholder="Unit price ₹" value={quote?.price ?? ''} disabled={locked || !sent} onChange={(event) => setQuote(line, code, 'price', event.target.value)} />{priceIssue && <small className="text-danger-ink">{priceIssue}</small>}</>}</div></td>
          })}{(() => {
            const choices = draft.codes.filter((code) => !!line.rfqSentTo?.[code] && !!draft.quotes.find((quote) => quote.vendorCode === code && !!quote.price && !moneyIssue(quote.price, { label: 'Unit price' })))
            const winningQuote = draft.quotes.find((quote) => quote.vendorCode === draft.winner)
            return <><td className="min-w-[185px]"><select aria-label={`Winning vendor for ${line.part.partNo}`} className={`${tw('toolbar-select')} ${editCue}`} value={draft.winner} disabled={locked} onChange={(event) => patch(line, (before) => ({ ...before, winner: event.target.value }))}><option value="">Choose winner</option>{choices.map((code) => <option key={code} value={code}>{vendorName(code)}</option>)}</select><small className="mt-1 block text-muted">{draft.winner ? 'Can change until PO is sent' : choices.length ? 'Choose a priced RFQ vendor' : 'Send RFQ, then enter a price'}</small></td><td className="min-w-[170px]"><input aria-label={`Delivery date for ${line.part.partNo}`} className={`w-full rounded border border-line px-2 py-1 text-xs ${editCue}`} type="date" value={stdDay(winningQuote?.expectedAt) ?? ''} disabled={locked || !draft.winner} onChange={(event) => setQuote(line, draft.winner, 'expectedAt', event.target.value)} /><small className="mt-1 block text-muted">{draft.winner ? winningQuote?.expectedAt ? 'Agreed date saved with winner' : 'Required before sending PO' : 'Choose winner first'}</small></td></>
          })()}<td><StatusBadge tone={line.poSentAt ? 'green' : 'amber'}>{stage(line)}</StatusBadge></td><td data-export="skip"><button className={tw('button button-secondary')} disabled={busy || locked || !pendingRfq(line) || !!changed.length} title={changed.length ? 'Save changes before sending RFQ.' : undefined} onClick={() => void mail('RFQ', [line]).catch(() => undefined)}>Send RFQ</button></td></tr>
      })}</tbody></table>{!visible.length && <div className={tw('empty-table')}>No assigned STD parts match.</div>}</ScrollableTable><Pagination {...paging} />
    </section>
    {history && <section className={`${tw('surface')} mt-4 p-4`} aria-label="STD quotation history"><h2 className="font-bold">Quotation history</h2><ul className="mt-2 max-h-72 space-y-1 overflow-y-auto text-xs text-muted">{data.events.filter((event) => /quotation|RFQ|sourcing|direct/i.test(event.reason ?? '')).map((event) => <li key={event.id}>{event.at} · {event.actor} · {event.reason}</li>)}</ul></section>}
  </>
}
