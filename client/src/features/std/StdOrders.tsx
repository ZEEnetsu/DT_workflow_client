import { useEffect, useMemo, useState } from 'react'
import { Award, PackageCheck, Send, Truck, Zap } from 'lucide-react'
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
import { moneyIssue } from '../../domain/input-rules'
import { StdDirectDialog } from './StdDirectDialog'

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
    <div className={tw('stat-grid')}><StatCard icon={<Award size={19} />} label="Vendor parts" value={lines.length} detail="Assigned STD parts" /><StatCard icon={<Send size={19} />} label="Ready to send" value={lines.filter(ready).length} detail="Winner and delivery date saved" tone="amber" /><StatCard icon={<Truck size={19} />} label="Orders sent" value={lines.filter((line) => !!line.poSentAt && stdStatus(line) !== 'Received').length} detail="Awaiting receipt" tone="purple" /><StatCard icon={<PackageCheck size={19} />} label="Received" value={lines.filter((line) => stdStatus(line) === 'Received').length} detail="Full quantity arrived" tone="green" /></div>
    <section className={tw('surface table-surface')} aria-label="STD Purchase orders sheet"><ListHeader title="Purchase orders" count={lines.length} search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, PO or vendor" />} filters={filters}
      download={{ name: `STD purchase orders ${code}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      actions={<div className="flex flex-wrap gap-2"><button className={tw('button button-secondary toolbar-button')} disabled={!picked.length || busy || data.order.status !== 'Active'} onClick={() => setDirect(picked)}><Zap size={15} /> Direct order ({picked.length})</button><button className={tw('button button-primary toolbar-button')} disabled={!lines.some(ready) || busy || data.order.status !== 'Active'} onClick={() => void mail('ORDER', lines.filter(ready)).catch(() => undefined)}><Send size={15} /> Send all pending orders ({lines.filter(ready).length})</button></div>}
      meta={<span><b>{visible.length}</b> of {lines.length} parts · {picked.length} selected</span>} />
      <ScrollableTable><table className={`${tw('data-table')} min-w-[1740px]`}><thead><tr><StdIdentityHead first={<><input type="checkbox" data-export="skip" aria-label="Select all direct-order parts" checked={allPicked} disabled={!eligible.length} onChange={() => setSelected(allPicked ? [] : eligible.map((line) => line.id))} /> Part no.</>} /><th>Assembly</th><th className={tw('number-col')}>Order qty</th><th>Sourcing</th><th>Vendor</th><th className={tw('number-col')}>Unit price ₹</th><th>Expected date</th><th>Delay days</th><th>Order status</th><th>PO no.</th><th data-export="skip">Order</th></tr></thead><tbody>{paging.rows.map((line) => {
        const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
        const needsPrice = !!line.poSentAt && line.sourcing === 'Direct' && !quote?.price
        return <tr key={line.id} className={tw('part-row')}><StdIdentityCells line={line} first={canDirect(line) && <input type="checkbox" data-export="skip" aria-label={`Select direct order ${line.part.partNo}`} checked={selected.includes(line.id)} onChange={() => setSelected((before) => before.includes(line.id) ? before.filter((id) => id !== line.id) : [...before, line.id])} />} /><td>{line.part.assemblyName}</td><td className={tw('number-col')}>{line.orderQty}</td><td><StatusBadge tone={line.sourcing === 'Direct' ? 'purple' : 'blue'}>{line.sourcing === 'Direct' ? 'Direct order' : 'RFQ'}</StatusBadge></td><td>{vendorName(line.chosenVendorCode)}</td><td className={tw('number-col')}>{pricing === line.id ? <span className="inline-flex gap-1"><input className="w-24 rounded border border-accent/40 bg-accent-soft/40 px-1 text-xs focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]" aria-label={`Price for ${line.part.partNo}`} inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} /><button className={tw('text-link')} disabled={busy || !!moneyIssue(price, { label: 'Unit price' })} onClick={() => void recordPrice(line).catch(() => undefined)}>Save</button><button className={tw('text-link')} onClick={() => setPricing(null)}>Cancel</button></span> : quote?.price ? <span title={line.poSentAt && line.sentUnitPrice === '' ? 'Price recorded after quantities-only PO; sent email was unchanged.' : undefined}>₹{quote.price}{line.poSentAt && line.sentUnitPrice === '' && <small className="block text-muted">Recorded later</small>}</span> : needsPrice ? <button className={tw('text-link')} onClick={() => { setPricing(line.id); setPrice('') }}>Record price</button> : '—'}</td><td>{line.poSentAt ? stdDueDay(line) ?? '—' : stdDay(quote?.expectedAt) ?? '—'}</td><td><StdDelayBadge days={stdDelay(line)} /></td><td><StatusBadge tone={orderTone(line)}>{line.chosenVendorCode && !ready(line) && !line.poSentAt && !quote?.expectedAt ? 'Delivery date needed' : stdStatus(line)}</StatusBadge></td><td>{line.poNumber ?? '—'}</td><td data-export="skip">{canDirect(line) ? <button className={tw('button button-secondary')} disabled={busy || data.order.status !== 'Active'} onClick={() => setDirect([line])}><Zap size={14} /> Direct order</button> : ready(line) ? <button className={tw('button button-secondary')} disabled={busy || data.order.status !== 'Active'} onClick={() => void mail('ORDER', [line]).catch(() => undefined)}><Send size={14} /> Send PO</button> : line.poSentAt ? <span className="text-xs text-muted">Sent</span> : <span className="text-xs text-muted">{line.chosenVendorCode ? 'Add delivery date on Get quotation' : 'Choose vendor on Get quotation'}</span>}</td></tr>
      })}</tbody></table>{!visible.length && <div className={tw('empty-table')}>No STD purchase orders match.</div>}</ScrollableTable><Pagination {...paging} />
    </section>
    {direct && <StdDirectDialog lines={direct} data={data} act={act} onClose={() => { setDirect(null); setSelected([]) }} />}
  </>
}
