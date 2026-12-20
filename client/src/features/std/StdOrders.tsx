import { useEffect, useMemo, useState } from 'react'
import { Award, PackageCheck, Save, Send, Truck, Zap } from 'lucide-react'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { SearchBox, StatCard, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { stdAction, type StdLine } from './std-api'
import { StdDelayBadge } from './StdDelayBadge'
import { stdDay, stdDelay, stdDueDay, stdStatus } from './std-flow'
import { useStdOrder } from './StdOrderScope'
import { StdIdentityCells, StdIdentityHead, type PurchaseProps } from './StdPurchase'
import { dayIssue, moneyIssue } from '../../domain/input-rules'
import { StdDirectDialog } from './StdDirectDialog'
import { CategorySort, sortByCategory, type CategoryOrder } from './StdCategory'
import { OfflineField, StdOfflineReview, actualDateIssue, priceIssue, type OfflinePoDraft } from './StdOfflineEdit'

const canDirect = (line: StdLine) => line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt && !line.chosenVendorCode
const ready = (line: StdLine) => {
  const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
  return line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt && !!line.chosenVendorCode && !!quote?.expectedAt && (line.sourcing === 'Direct' || !!quote.price && !!line.rfqSentTo?.[line.chosenVendorCode])
}
const orderTone = (line: StdLine) => stdStatus(line) === 'Received' ? 'green' : stdStatus(line) === 'Delayed' ? 'red' : line.poSentAt ? 'blue' : 'amber'

export function StdOrders({ data, busy, act, mail }: PurchaseProps) {
  const { code, setDirty } = useStdOrder()
  const [search, setSearch] = useState('')
  const [categoryOrder, setCategoryOrder] = useState<CategoryOrder>('original')
  const [selected, setSelected] = useState<string[]>([])
  const [direct, setDirect] = useState<StdLine[] | null>(null)
  const [offline, setOffline] = useState<Record<string, OfflinePoDraft>>({})
  const [offlineReview, setOfflineReview] = useState(false)
  const [pricing, setPricing] = useState<string | null>(null)
  const [price, setPrice] = useState('')
  const lines = data.lines.filter((line) => line.orderQty > 0)
  const vendorName = (code?: string) => data.vendors.find((vendor) => vendor.code === code)?.name ?? code ?? '—'
  const fields = useMemo<FilterField<StdLine>[]>(() => [
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
    { key: 'sourcing', label: 'Sourcing', values: (line) => line.sourcing === 'Direct' ? 'Direct order' : 'RFQ' },
    { key: 'status', label: 'Order status', values: stdStatus, order: ['Awaiting approval', 'Awaiting routing', 'Assigned', 'Ready for PO', 'Ordered', 'Delayed', 'Received'] },
    { key: 'vendor', label: 'Vendor', values: (line) => line.chosenVendorCode, format: vendorName },
  ], [data.vendors])
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.modelNo} ${line.part.description} ${line.part.shortForm ?? ''} ${line.part.make} ${line.part.assemblyName} ${line.poNumber ?? ''} ${vendorName(line.chosenVendorCode)}`.toLowerCase().includes(search.trim().toLowerCase()))
  const filters = useListFilters(fields, searched), visible = sortByCategory(filters.apply(searched), categoryOrder)
  const paging = usePagination(visible, `${code}|${search}|${categoryOrder}|${JSON.stringify(filters.selected)}`)
  const eligible = visible.filter(canDirect)
  const picked = eligible.filter((line) => selected.includes(line.id))
  const manualEligible = visible.filter((line) => line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt)
  const manualPicked = manualEligible.filter((line) => selected.includes(line.id))
  const allPicked = manualEligible.length > 0 && manualPicked.length === manualEligible.length
  const offlineRows = lines.filter((line) => !!offline[line.id])
  useEffect(() => setDirty(offlineRows.length > 0), [offlineRows.length, setDirty])
  useEffect(() => () => setDirty(false), [setDirty])
  useEffect(() => { setSelected([]); setDirect(null); setOffline({}); setOfflineReview(false); setSearch('') }, [code])
  const fromLine = (line: StdLine): OfflinePoDraft => {
    const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
    return { vendorCode: line.chosenVendorCode, vendorName: line.chosenVendorCode ? vendorName(line.chosenVendorCode) : '', placedDate: line.poSource === 'manual' ? stdDay(line.poSentAt) ?? '' : '', deliveryDate: line.poSource === 'manual' ? stdDueDay(line) ?? '' : stdDay(quote?.expectedAt) ?? '', price: quote?.price ?? '', reference: line.poSource === 'manual' ? line.poNumber ?? '' : '' }
  }
  const startOffline = (line: StdLine) => { if (data.order.status === 'Active' && !!line.approvedAt && !line.cancelledAt && (!line.poSentAt || line.poSource === 'manual')) setOffline((before) => before[line.id] ? before : { ...before, [line.id]: fromLine(line) }) }
  const patchOffline = (line: StdLine, change: Partial<OfflinePoDraft>) => setOffline((before) => ({ ...before, [line.id]: { ...(before[line.id] ?? fromLine(line)), ...change } }))
  const offlineIssue = (draft: OfflinePoDraft) => !draft.vendorName.trim() || !!actualDateIssue(draft.placedDate, 'Placed date') || !!dayIssue(draft.deliveryDate, 'Delivery date') || draft.deliveryDate < draft.placedDate || !!priceIssue(draft.price)
  const offlineInvalid = offlineRows.some((line) => offlineIssue(offline[line.id]))
  const dueCorrection = offlineRows.some((line) => line.poSource === 'manual' && offline[line.id].deliveryDate !== stdDueDay(line))
  const saveOffline = async (reason: string) => {
    const rows = offlineRows.map((line) => ({ id: line.id, revision: line.revision, ...offline[line.id] }))
    await act(() => stdAction(`orders/${encodeURIComponent(code)}/off-system/pos/save`, 'POST', { rows, reason }), `Saved ${rows.length} off-system PO record${rows.length === 1 ? '' : 's'}.`)
    setOffline({}); setOfflineReview(false); setSelected([])
  }
  const recordPrice = async (line: StdLine) => {
    await act(() => stdAction(`lines/${line.id}/direct-price`, 'PATCH', { revision: line.revision, price }), 'Unit price recorded without resending the PO.')
    setPricing(null); setPrice('')
  }

  return <>
    <div className={tw('stat-grid')}><StatCard icon={<Award size={19} />} label="Vendor parts" value={lines.length} detail="Assigned STD parts" /><StatCard icon={<Send size={19} />} label="Ready to send" value={lines.filter(ready).length} detail="Winner and delivery date saved" tone="amber" /><StatCard icon={<Truck size={19} />} label="Orders placed" value={lines.filter((line) => !!line.poSentAt && stdStatus(line) !== 'Received').length} detail="Awaiting receipt" tone="purple" /><StatCard icon={<PackageCheck size={19} />} label="Received" value={lines.filter((line) => stdStatus(line) === 'Received').length} detail="Full quantity arrived" tone="green" /></div>
    <section className={tw('surface table-surface')} aria-label="STD Purchase orders sheet"><ListHeader title="Purchase orders" count={lines.length} search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, PO or vendor" />} filters={filters}
      download={{ name: `STD purchase orders ${code}`, blocked: offlineRows.length ? 'Save or discard off-system changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      actions={<div className="flex flex-wrap items-center gap-2"><CategorySort value={categoryOrder} onChange={setCategoryOrder} />{offlineRows.length > 0 && <><button className={tw('button button-secondary toolbar-button')} disabled={busy} onClick={() => setOffline({})}>Discard</button><button className={tw('button button-primary toolbar-button')} disabled={busy || offlineInvalid} onClick={() => setOfflineReview(true)}><Save size={15} /> Save all ({offlineRows.length})</button></>}<button className={tw('button button-secondary toolbar-button')} disabled={!picked.length || busy || !!offlineRows.length || data.order.status !== 'Active'} onClick={() => setDirect(picked)}><Zap size={15} /> Direct order ({picked.length})</button><button className={tw('button button-secondary toolbar-button')} disabled={!manualPicked.length || busy || data.order.status !== 'Active'} onClick={() => { manualPicked.forEach(startOffline); setSelected([]) }}>Record off-system PO ({manualPicked.length})</button><button className={tw('button button-primary toolbar-button')} disabled={!lines.some(ready) || busy || !!offlineRows.length || data.order.status !== 'Active'} onClick={() => void mail('ORDER', lines.filter(ready)).catch(() => undefined)}><Send size={15} /> Send all pending orders ({lines.filter(ready).length})</button></div>}
      meta={<span><b>{visible.length}</b> of {lines.length} parts · {manualPicked.length} selected</span>} />
      <p className="px-5 py-2 text-small text-muted">Double-click Vendor, Unit price, Placed date or Expected date to record or correct an off-system PO. Save all reviews the changes without sending email.</p>
      <ScrollableTable><table className={`${tw('data-table')} min-w-[2300px]`}><thead><tr><StdIdentityHead scrollDescription first={<><input type="checkbox" data-export="skip" aria-label="Select all available PO parts" checked={allPicked} disabled={!manualEligible.length} onChange={() => setSelected(allPicked ? [] : manualEligible.map((line) => line.id))} /> Part no.</>} /><th>Label No.</th><th>Make</th><th>Category</th><th>Assembly</th><th className={tw('number-col')}>Order qty</th><th>Sourcing</th><th>Vendor</th><th className={tw('number-col')}>Unit price ₹</th><th>Placed date</th><th>Expected date</th><th>Delay days</th><th>Order status</th><th>PO no.</th><th data-export="skip">Order</th></tr></thead><tbody>{paging.rows.map((line) => {
        const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
        const needsPrice = !!line.poSentAt && line.sourcing === 'Direct' && !quote?.price
        const editable = data.order.status === 'Active' && !!line.approvedAt && !line.cancelledAt && (!line.poSentAt || line.poSource === 'manual')
        const off = offline[line.id] ?? fromLine(line)
        const dueIssue = off.deliveryDate && off.placedDate && off.deliveryDate < off.placedDate ? 'Expected date cannot be before placed date.' : undefined
        return <tr key={line.id} className={tw('part-row')}>
          <StdIdentityCells scrollDescription line={line} first={manualEligible.includes(line) && <input type="checkbox" data-export="skip" aria-label={`Select PO ${line.part.partNo}`} checked={selected.includes(line.id)} onChange={() => setSelected((before) => before.includes(line.id) ? before.filter((id) => id !== line.id) : [...before, line.id])} />} />
          <td>{line.part.shortForm || '—'}</td><td>{line.part.make || '—'}</td><td>{line.part.category}</td><td>{line.part.assemblyName}</td><td className={tw('number-col')}>{line.orderQty}</td>
          <td><StatusBadge tone={line.sourcing === 'Direct' ? 'purple' : 'blue'}>{line.sourcing === 'Direct' ? 'Direct order' : 'RFQ'}</StatusBadge></td>
          <td>{editable ? <OfflineField label={`Vendor for ${line.part.partNo}`} value={off.vendorName} onStart={() => startOffline(line)} onChange={(value) => patchOffline(line, { vendorName: value })} issue={offline[line.id] && !off.vendorName.trim() ? 'Vendor is required.' : undefined} placeholder="Vendor name" /> : vendorName(line.chosenVendorCode)}</td>
          <td className={tw('number-col')}>{editable ? <OfflineField label={`Unit price for ${line.part.partNo}`} value={off.price} kind="price" onStart={() => startOffline(line)} onChange={(value) => patchOffline(line, { price: value })} issue={priceIssue(off.price)} placeholder="Optional" /> : pricing === line.id ? <span className="inline-flex gap-1"><input className="w-24 rounded border border-accent-ink/40 bg-accent-soft/40 px-1 text-small focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]" aria-label={`Price for ${line.part.partNo}`} inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} /><button className={tw('text-link')} disabled={busy || !!moneyIssue(price, { label: 'Unit price' })} onClick={() => void recordPrice(line).catch(() => undefined)}>Save</button><button className={tw('text-link')} onClick={() => setPricing(null)}>Cancel</button></span> : quote?.price ? <span title={line.poSentAt && line.sentUnitPrice === '' && line.poSource !== 'manual' ? 'Price recorded after quantities-only PO; sent email was unchanged.' : undefined}>₹{quote.price}{line.poSentAt && line.sentUnitPrice === '' && line.poSource !== 'manual' && <small className="block text-muted">Recorded later</small>}</span> : needsPrice ? <button className={tw('text-link')} onClick={() => { setPricing(line.id); setPrice('') }}>Record price</button> : '—'}</td>
          <td>{editable ? <OfflineField label={`Placed date for ${line.part.partNo}`} value={off.placedDate} kind="date" onStart={() => startOffline(line)} onChange={(value) => patchOffline(line, { placedDate: value })} issue={offline[line.id] ? actualDateIssue(off.placedDate, 'Placed date') : undefined} /> : stdDay(line.poSentAt) ?? '—'}</td>
          <td>{editable ? <OfflineField label={`Expected date for ${line.part.partNo}`} value={off.deliveryDate} kind="date" onStart={() => startOffline(line)} onChange={(value) => patchOffline(line, { deliveryDate: value })} issue={offline[line.id] ? dayIssue(off.deliveryDate, 'Expected date') || dueIssue : undefined} /> : line.poSentAt ? stdDueDay(line) ?? '—' : stdDay(quote?.expectedAt) ?? '—'}</td>
          <td><StdDelayBadge days={stdDelay(line)} /></td><td><StatusBadge tone={orderTone(line)}>{line.chosenVendorCode && !ready(line) && !line.poSentAt && !quote?.expectedAt ? 'Delivery date needed' : stdStatus(line)}</StatusBadge>{line.poSource === 'manual' && <small className="block text-muted">Off-system</small>}</td>
          <td>{editable ? <OfflineField label={`PO reference for ${line.part.partNo}`} value={off.reference} onStart={() => startOffline(line)} onChange={(value) => patchOffline(line, { reference: value })} placeholder="Optional" /> : line.poNumber ?? (line.poSource === 'manual' ? 'No external ref.' : '—')}</td>
          <td data-export="skip">{line.poSource === 'manual' ? <button className={tw('button button-secondary')} disabled={busy || data.order.status !== 'Active'} onClick={() => startOffline(line)}>Correct record</button> : canDirect(line) ? <button className={tw('button button-secondary')} disabled={busy || !!offlineRows.length || data.order.status !== 'Active'} onClick={() => setDirect([line])}><Zap size={14} /> Direct order</button> : ready(line) ? <button className={tw('button button-secondary')} disabled={busy || !!offlineRows.length || data.order.status !== 'Active'} onClick={() => void mail('ORDER', [line]).catch(() => undefined)}><Send size={14} /> Send PO</button> : line.poSentAt ? <span className="text-small text-muted">Sent</span> : <span className="text-small text-muted">{line.chosenVendorCode ? 'Add delivery date on Get quotation' : 'Choose vendor on Get quotation'}</span>}</td>
        </tr>
      })}</tbody></table>{!visible.length && <div className={tw('empty-table')}>No STD purchase orders match.</div>}</ScrollableTable><Pagination {...paging} />
    </section>
    {direct && <StdDirectDialog lines={direct} data={data} act={act} onClose={() => { setDirect(null); setSelected([]) }} />}
    {offlineReview && <StdOfflineReview title="Review off-system purchase orders" rows={offlineRows.map((line) => ({ partNo: line.part.partNo, correction: line.poSource === 'manual', summary: `${offline[line.id].vendorName} · placed ${offline[line.id].placedDate} · expected ${offline[line.id].deliveryDate} · ${offline[line.id].price ? `₹${offline[line.id].price}` : 'Price not recorded'}${offline[line.id].reference ? ` · ${offline[line.id].reference}` : ''}` }))} requiresReason={dueCorrection} busy={busy} onClose={() => setOfflineReview(false)} onConfirm={saveOffline} />}
  </>
}
