import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { SearchBox, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { getStdMajorOverview, type StdMajorOverview, type StdOverviewLine } from './std-api'
import { StdDelayBadge } from './StdDelayBadge'
import { stdComplete, stdDay, stdDelay, stdDueDay, stdStatus } from './std-flow'
import { StdIdentityCells, StdIdentityHead } from './StdPurchase'
import { CategorySort, sortByCategory, type CategoryOrder } from './StdCategory'
import { useOnChange } from '../../shared/hooks/useOnChange'

const routeOf = (line: StdOverviewLine) => !line.assigneeId ? 'Unrouted' : line.purchaseRoute === 'minor' ? 'Purchase Minor' : 'Purchase Major'
const statusOf = (line: StdOverviewLine) => line.purchaseRoute === 'minor' && line.assigneeId && !stdComplete(line) ? 'Awaiting Minor receipt' : line.chosenVendorCode && !line.readyForPo && !line.poSentAt ? 'Delivery date needed' : stdStatus(line)
const nextOf = (line: StdOverviewLine): { label: string; path?: string } => {
  if (line.orderQty === 0) return { label: 'In stock' }
  if (!line.approvedAt) return { label: 'Awaiting approval' }
  if (!line.assigneeId) return { label: 'Awaiting routing' }
  if (line.purchaseRoute === 'minor') return { label: stdComplete(line) ? 'Received by Minor' : 'Purchase Minor receipt' }
  if (stdComplete(line)) return { label: 'Received', path: '/purchase/receiving' }
  if (line.poSentAt) return { label: 'Track receipt', path: '/purchase/receiving' }
  if (line.chosenVendorCode) return line.readyForPo ? { label: 'Purchase orders', path: '/purchase/orders' } : { label: 'Add delivery date', path: '/purchase/quotations' }
  return { label: 'Get quotation', path: '/purchase/quotations' }
}
const toneOf = (line: StdOverviewLine) => {
  const status = statusOf(line)
  return status === 'Received' || status === 'In stock' ? 'green' : status === 'Delayed' ? 'red' : status === 'Ordered' ? 'blue' : status === 'Awaiting approval' ? 'amber' : 'purple'
}
const dateOfLastReceipt = (line: StdOverviewLine) => (line.receipts ?? []).map((receipt) => stdDay(receipt.receivedAt)).filter((day): day is string => !!day).sort().at(-1)
const quantity = (value: number) => value.toLocaleString('en-IN')

export function StdMajorMain({ code }: { code: string }) {
  const [data, setData] = useState<StdMajorOverview | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [categoryOrder, setCategoryOrder] = useState<CategoryOrder>('original')
  useOnChange([code], () => { setData(null); setError(''); setSearch('') })
  useEffect(() => {
    let current = true
    void getStdMajorOverview(code).then((view) => { if (current) setData(view) }).catch((cause) => { if (current) setError(cause instanceof Error ? cause.message : 'Could not load STD main sheet.') })
    return () => { current = false }
  }, [code])
  const lines = data?.lines ?? []
  const fields = useMemo<FilterField<StdOverviewLine>[]>(() => [
    { key: 'route', label: 'Route', values: routeOf, order: ['Unrouted', 'Purchase Major', 'Purchase Minor'] },
    { key: 'status', label: 'Current status', values: statusOf },
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
    { key: 'vendor', label: 'Vendor', values: (line) => line.vendorName },
    { key: 'person', label: 'Purchase Person', values: (line) => line.assigneeName },
  ], [])
  const query = search.trim().toLowerCase()
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.shortForm ?? ''} ${line.part.description} ${line.part.modelNo} ${line.part.make} ${line.part.assemblyName} ${line.assigneeName ?? ''} ${line.vendorName ?? ''}`.toLowerCase().includes(query))
  const filters = useListFilters(fields, searched)
  const visible = sortByCategory(filters.apply(searched), categoryOrder)
  const paging = usePagination(visible, `${code}|${search}|${categoryOrder}|${JSON.stringify(filters.selected)}`)

  if (error) return <p role="alert" className={`${tw('mail-banner')} p-4 text-body text-danger-ink`}>{error}</p>
  if (!data) return <p role="status" className="text-body text-muted">Loading STD main sheet…</p>
  return <section className={tw('surface table-surface')} aria-label="Purchase Major main sheet">
    <ListHeader title="STD main sheet" count={lines.length} search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, vendor or Purchase Person" />} filters={filters}
      actions={<CategorySort value={categoryOrder} onChange={setCategoryOrder} />}
      download={{ name: `STD Purchase main ${code}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      meta={<span><b>{visible.length}</b> of {lines.length} parts · {data.order.status} · Minor rows are view only</span>} />
    <ScrollableTable><table className={`${tw('data-table')} min-w-[2780px] [&_td]:!px-2.5 [&_th]:!px-2.5`}>
      <thead><tr><StdIdentityHead /><th>Label No.</th><th>Make</th><th>Category</th><th>Assembly</th><th>Remarks</th><th className={tw('number-col')}>REQ QTY/MC</th><th className={tw('number-col')}>IN STOCK</th><th className={tw('number-col')}>ORDER QTY</th><th>Approved by</th><th>Purchase Person</th><th>Route</th><th>Vendor</th><th>Next step</th><th>Current status</th><th>Delivery due</th><th>Received on</th><th className={tw('number-col')}>Received qty</th><th>Delay</th></tr></thead>
      <tbody>{paging.rows.map((line) => {
        const next = nextOf(line)
        const received = dateOfLastReceipt(line)
        return <tr key={line.id} className={tw('part-row')}><StdIdentityCells line={line} /><td>{line.part.shortForm || '—'}</td><td>{line.part.make || '—'}</td><td>{line.part.category || '—'}</td><td>{line.part.assemblyName || '—'}</td><td>{line.part.remarks || '—'}</td><td className={tw('number-col')}>{quantity(line.reqQtyPerMachine)}</td><td className={tw('number-col')}>{quantity(line.inStock)}</td><td className={tw('number-col')}>{quantity(line.orderQty)}</td><td>{line.approvedBy || '—'}</td><td>{line.assigneeName || '—'}</td><td><StatusBadge tone={line.purchaseRoute === 'minor' ? 'purple' : line.assigneeId ? 'blue' : 'neutral'}>{routeOf(line)}</StatusBadge></td><td>{line.vendorName || '—'}</td><td>{line.canAct && next.path ? <Link className={tw('next-step-link')} to={next.path}>{next.label}</Link> : next.label}</td><td><StatusBadge tone={toneOf(line)}>{statusOf(line)}</StatusBadge></td><td>{line.poSentAt ? stdDueDay(line) ?? '—' : '—'}</td><td>{received ?? '—'}</td><td className={tw('number-col')}>{line.receivedQty ? `${quantity(line.receivedQty)} / ${quantity(line.orderQty)}` : '—'}</td><td><StdDelayBadge days={stdDelay(line)} /></td></tr>
      })}</tbody>
    </table>{!visible.length && <div className={tw('empty-table')}>{lines.length ? 'No STD parts match.' : 'No STD parts on this machine order yet.'}</div>}</ScrollableTable>
    <Pagination {...paging} />
  </section>
}
