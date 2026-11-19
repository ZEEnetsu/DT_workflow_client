import { useEffect, useMemo, useState } from 'react'
import { Award, PackageCheck, Send, Truck, Zap } from 'lucide-react'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { SearchBox, StatCard, StatusBadge } from '../../shared/components/ui'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'
import { sendStdMail, stdAction, type StdLine, type StdView } from './std-api'
import { StdDelayBadge } from './StdDelayBadge'
import { stdDay, stdDelay, stdDueDay, stdStatus } from './std-flow'
import { useStdOrder } from './StdOrderScope'
import { StdIdentityCells, StdIdentityHead, type PurchaseProps, type PurchaseAction } from './StdPurchase'
import { dueDayIssue, moneyIssue } from '../../domain/input-rules'

const canDirect = (line: StdLine) => line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt && !line.chosenVendorCode
const ready = (line: StdLine) => {
  const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
  return line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt && !!line.chosenVendorCode && !!quote?.expectedAt && (line.sourcing === 'Direct' || !!quote.price && !!line.rfqSentTo?.[line.chosenVendorCode])
}
const orderTone = (line: StdLine) => stdStatus(line) === 'Received' ? 'green' : stdStatus(line) === 'Delayed' ? 'red' : line.poSentAt ? 'blue' : 'amber'

export function StdOrders({ data, busy, act, mail }: PurchaseProps) {
  const { code } = useStdOrder()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [direct, setDirect] = useState<StdLine[] | null>(null)
  const [pricing, setPricing] = useState<string | null>(null)
  const [price, setPrice] = useState('')
  const lines = data.lines.filter((line) => line.orderQty > 0)
  const vendorName = (code?: string) => data.vendors.find((vendor) => vendor.code === code)?.name ?? code ?? '—'
  const fields = useMemo<FilterField<StdLine>[]>(() => [
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'sourcing', label: 'Sourcing', values: (line) => line.sourcing === 'Direct' ? 'Direct order' : 'RFQ' },
    { key: 'status', label: 'Order status', values: stdStatus, order: ['Awaiting approval', 'Awaiting routing', 'Assigned', 'Ready for PO', 'Ordered', 'Delayed', 'Received'] },
    { key: 'vendor', label: 'Vendor', values: (line) => line.chosenVendorCode, format: vendorName },
  ], [data.vendors])
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.modelNo} ${line.part.description} ${line.part.assemblyName} ${line.poNumber ?? ''} ${vendorName(line.chosenVendorCode)}`.toLowerCase().includes(search.trim().toLowerCase()))
  const filters = useListFilters(fields, searched), visible = filters.apply(searched)
  const paging = usePagination(visible, `${code}|${search}|${JSON.stringify(filters.selected)}`)
  const eligible = visible.filter(canDirect)
  const picked = eligible.filter((line) => selected.includes(line.id))
  const allPicked = eligible.length > 0 && picked.length === eligible.length
  useEffect(() => { setSelected([]); setDirect(null); setSearch('') }, [code])
  const recordPrice = async (line: StdLine) => {
    await act(() => stdAction(`lines/${line.id}/direct-price`, 'PATCH', { revision: line.revision, price }), 'Unit price recorded without resending the PO.')
    setPricing(null); setPrice('')
  }

  return <>
    <div className={tw('stat-grid')}><StatCard icon={<Award size={19} />} label="Vendor parts" value={lines.length} detail="Assigned STD parts" /><StatCard icon={<Send size={19} />} label="Orders to send" value={lines.filter((line) => !line.poSentAt).length} detail="Purchase order not sent" tone="amber" /><StatCard icon={<Truck size={19} />} label="Orders sent" value={lines.filter((line) => !!line.poSentAt && stdStatus(line) !== 'Received').length} detail="Awaiting receipt" tone="purple" /><StatCard icon={<PackageCheck size={19} />} label="Received" value={lines.filter((line) => stdStatus(line) === 'Received').length} detail="Full quantity arrived" tone="green" /></div>
    <section className={tw('surface table-surface')} aria-label="STD Purchase orders sheet"><ListHeader title="Purchase orders" count={lines.length} search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, PO or vendor" />} filters={filters}
      download={{ name: `STD purchase orders ${code}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      actions={<div className="flex flex-wrap gap-2"><button className={tw('button button-secondary toolbar-button')} disabled={!picked.length || busy || data.order.status !== 'Active'} onClick={() => setDirect(picked)}><Zap size={15} /> Direct order ({picked.length})</button><button className={tw('button button-primary toolbar-button')} disabled={!lines.some(ready) || busy || data.order.status !== 'Active'} onClick={() => void mail('ORDER', lines.filter(ready)).catch(() => undefined)}><Send size={15} /> Send all pending orders ({lines.filter(ready).length})</button></div>}
      meta={<span><b>{visible.length}</b> of {lines.length} parts · {picked.length} selected</span>} />
      <ScrollableTable><table className={`${tw('data-table')} min-w-[1740px]`}><thead><tr><StdIdentityHead first={<><input type="checkbox" data-export="skip" aria-label="Select all direct-order parts" checked={allPicked} disabled={!eligible.length} onChange={() => setSelected(allPicked ? [] : eligible.map((line) => line.id))} /> Part no.</>} /><th>Assembly</th><th className={tw('number-col')}>Order qty</th><th>Sourcing</th><th>Vendor</th><th className={tw('number-col')}>Unit price ₹</th><th>Expected date</th><th>Delay days</th><th>Order status</th><th>PO no.</th><th data-export="skip">Order</th></tr></thead><tbody>{paging.rows.map((line) => {
        const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
        const needsPrice = !!line.poSentAt && line.sourcing === 'Direct' && !quote?.price
        return <tr key={line.id} className={tw('part-row')}><StdIdentityCells line={line} first={canDirect(line) && <input type="checkbox" data-export="skip" aria-label={`Select direct order ${line.part.partNo}`} checked={selected.includes(line.id)} onChange={() => setSelected((before) => before.includes(line.id) ? before.filter((id) => id !== line.id) : [...before, line.id])} />} /><td>{line.part.assemblyName}</td><td className={tw('number-col')}>{line.orderQty}</td><td><StatusBadge tone={line.sourcing === 'Direct' ? 'purple' : 'blue'}>{line.sourcing === 'Direct' ? 'Direct order' : 'RFQ'}</StatusBadge></td><td>{vendorName(line.chosenVendorCode)}</td><td className={tw('number-col')}>{pricing === line.id ? <span className="inline-flex gap-1"><input className="w-24 rounded border border-line bg-input px-1 text-xs" aria-label={`Price for ${line.part.partNo}`} inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} /><button className={tw('text-link')} disabled={busy || !!moneyIssue(price, { label: 'Unit price' })} onClick={() => void recordPrice(line).catch(() => undefined)}>Save</button><button className={tw('text-link')} onClick={() => setPricing(null)}>Cancel</button></span> : quote?.price ? <span title={line.poSentAt && line.sentUnitPrice === '' ? 'Price recorded after quantities-only PO; sent email was unchanged.' : undefined}>₹{quote.price}{line.poSentAt && line.sentUnitPrice === '' && <small className="block text-muted">Recorded later</small>}</span> : needsPrice ? <button className={tw('text-link')} onClick={() => { setPricing(line.id); setPrice('') }}>Record price</button> : '—'}</td><td>{stdDueDay(line) ?? '—'}</td><td><StdDelayBadge days={stdDelay(line)} /></td><td><StatusBadge tone={orderTone(line)}>{stdStatus(line)}</StatusBadge></td><td>{line.poNumber ?? '—'}</td><td data-export="skip">{canDirect(line) ? <button className={tw('button button-secondary')} disabled={busy || data.order.status !== 'Active'} onClick={() => setDirect([line])}><Zap size={14} /> Direct order</button> : ready(line) ? <button className={tw('button button-secondary')} disabled={busy || data.order.status !== 'Active'} onClick={() => void mail('ORDER', [line]).catch(() => undefined)}><Send size={14} /> Send PO</button> : line.poSentAt ? <span className="text-xs text-muted">Sent</span> : <span className="text-xs text-muted">Choose vendor on Get quotation</span>}</td></tr>
      })}</tbody></table>{!visible.length && <div className={tw('empty-table')}>No STD purchase orders match.</div>}</ScrollableTable><Pagination {...paging} />
    </section>
    {direct && <StdDirectDialog lines={direct} data={data} act={act} onClose={() => { setDirect(null); setSelected([]) }} />}
  </>
}

function StdDirectDialog({ lines, data, act, onClose }: { lines: StdLine[]; data: StdView; act: PurchaseAction; onClose: () => void }) {
  const { code } = useStdOrder()
  const [vendorCode, setVendorCode] = useState('')
  const [deliveryDate, setDeliveryDate] = useState('')
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [confirming, setConfirming] = useState(false)
  const [savedRows, setSavedRows] = useState<{ id: string; revision: number }[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const modal = useModal(onClose, busy)
  const today = stdDay(new Date().toISOString())!
  const valid = !!vendorCode && !!deliveryDate && !dueDayIssue(deliveryDate) && lines.every((line) => !prices[line.id] || !moneyIssue(prices[line.id], { label: 'Unit price' }))
  const send = async (rows: { id: string; revision: number }[]) => {
    await act(async () => {
      const result = await sendStdMail(code, 'ORDER', rows)
      const failed = result.results.filter((item) => item.status !== 'sent')
      if (failed.length) throw new Error(failed.map((item) => `${item.vendorCode}: ${item.error ?? item.status}`).join(' · '))
    }, 'Direct purchase order sent.')
    onClose()
  }
  const submit = async () => {
    if (!valid && !savedRows) return
    setBusy(true); setError('')
    try {
      let rows = savedRows
      if (!rows) {
        const result = await act(() => stdAction(`orders/${encodeURIComponent(code)}/direct-orders`, 'POST', { vendorCode, deliveryDate, requestId: crypto.randomUUID(), rows: lines.map((line) => ({ id: line.id, revision: line.revision, price: prices[line.id] ?? '' })) }), 'Direct order terms saved.')
        rows = result.rows
        setSavedRows(rows)
      }
      await send(rows!)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not send direct order.') }
    finally { setBusy(false) }
  }
  return <dialog {...modal} aria-label={`Direct order · ${lines.length} parts`} className={`${dialogClass} max-w-[760px]`}><div className="flex items-start justify-between gap-3"><div><span className="text-xs font-bold uppercase text-accent">Without quotation</span><h2 className="text-xl font-bold">Direct order · {lines.length} part{lines.length === 1 ? '' : 's'}</h2></div><button className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Close</button></div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-sm">Vendor<select className="rounded border border-line bg-input p-2" value={vendorCode} disabled={busy || !!savedRows} onChange={(event) => { setVendorCode(event.target.value); setConfirming(false) }}><option value="">Choose vendor</option>{data.vendors.map((vendor) => <option key={vendor.code} value={vendor.code}>{vendor.name}</option>)}</select></label><label className="grid gap-1 text-sm">Delivery date<input className="rounded border border-line bg-input p-2" type="date" min={today} value={deliveryDate} disabled={busy || !!savedRows} onChange={(event) => { setDeliveryDate(event.target.value); setConfirming(false) }} /></label></div>
    <div className="mt-4 max-h-72 overflow-auto"><table className="w-full text-sm"><thead><tr><th className="text-left">Part no.</th><th className="text-left">Description</th><th>Qty</th><th className="text-left">Unit price ₹ (optional)</th></tr></thead><tbody>{lines.map((line) => <tr key={line.id} className="border-t border-line"><td>{line.part.partNo}</td><td>{line.part.description}</td><td>{line.orderQty}</td><td><input aria-label={`Unit price for ${line.part.partNo}`} className="w-32 rounded border border-line bg-input p-1" inputMode="decimal" value={prices[line.id] ?? ''} disabled={busy || !!savedRows} onChange={(event) => { setPrices((before) => ({ ...before, [line.id]: event.target.value })); setConfirming(false) }} /></td></tr>)}</tbody></table></div>
    {confirming && <p className="mt-4 rounded-lg bg-warning-soft p-3 text-sm">One combined PO will go to the selected vendor. Blank prices produce a quantities-only PO. Sending locks the vendor and terms until Director cancellation.</p>}
    {error && <p role="alert" className="mt-3 text-sm text-danger-ink">{error}{savedRows ? ' The order is saved; retry the email after checking any uncertain dispatch above.' : ''}</p>}
    <div className="mt-5 flex justify-end gap-2"><button className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Close</button><button className={tw('button button-primary')} disabled={busy || (!savedRows && !valid)} onClick={() => { if (!confirming && !savedRows) setConfirming(true); else void submit() }}><Send size={15} /> {savedRows ? 'Retry sending' : confirming ? 'Send PO' : 'Review direct order'}</button></div>
  </dialog>
}
