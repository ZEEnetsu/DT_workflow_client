import { Fragment, useMemo, useState } from 'react'
import { Clock, PackageCheck, TriangleAlert, Truck } from 'lucide-react'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { SearchBox, StatCard, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { stdAction, type StdLine } from './std-api'
import { StdDelayBadge } from './StdDelayBadge'
import { stdComplete, stdDay, stdDelay, stdDueDay, stdStatus } from './std-flow'
import { useStdOrder, useStdDirty } from './StdOrderScope'
import { StdIdentityCells, StdIdentityHead, type PurchaseProps } from './StdPurchase'
import { CategorySort, sortByCategory, type CategoryOrder } from './StdCategory'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { DateInput } from '../../shared/ui/DateInput'
import { CountTabs } from '../../shared/ui/CountTabs'

type Queue = 'all' | 'open' | 'late' | 'received'
const queues: { key: Queue; label: string }[] = [{ key: 'all', label: 'All' }, { key: 'open', label: 'Open' }, { key: 'late', label: 'Delayed' }, { key: 'received', label: 'Received' }]
const editCue = 'rounded border border-accent-ink/40 bg-accent-soft/40 px-1 text-small hover:border-accent-ink focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]'
const poGroupKey = (line: StdLine) => line.poSource === 'manual' ? line.manualPoId ?? line.id : line.poNumber ?? line.id

export function StdReceiving({ data, busy, act }: PurchaseProps) {
  const { code } = useStdOrder()
  const [queue, setQueue] = useState<Queue>('open')
  const [search, setSearch] = useState('')
  const [categoryOrder, setCategoryOrder] = useState<CategoryOrder>('original')
  const [receipt, setReceipt] = useState<Record<string, { quantity: string; date: string }>>({})
  const [due, setDue] = useState<Record<string, { date: string; reason: string }>>({})
  const today = stdDay(new Date().toISOString())!
  const lines = data.lines.filter((line) => !!line.poSentAt)
  const vendorName = (vendorCode?: string) => data.vendors.find((vendor) => vendor.code === vendorCode)?.name ?? vendorCode ?? '—'
  const fields = useMemo<FilterField<StdLine>[]>(() => [
    { key: 'vendor', label: 'Vendor', values: (line) => line.chosenVendorCode, format: vendorName },
    { key: 'status', label: 'Status', values: stdStatus, order: ['Ordered', 'Delayed', 'Received'] },
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
  ], [data.vendors])
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.modelNo} ${line.part.description} ${line.part.assemblyName} ${line.poNumber ?? ''} ${vendorName(line.chosenVendorCode)}`.toLowerCase().includes(search.trim().toLowerCase()))
  const filters = useListFilters(fields, searched)
  const base = filters.apply(searched)
  const inQueue = (line: StdLine) => queue === 'all' || queue === 'received' && stdComplete(line) || queue === 'late' && stdStatus(line) === 'Delayed' || queue === 'open' && !stdComplete(line)
  const queueLines = base.filter(inQueue)
  const lateOrders = new Set(queueLines.filter((line) => stdStatus(line) === 'Delayed').map((line) => poGroupKey(line)))
  const visible = sortByCategory(queueLines.sort((a, b) => Number(lateOrders.has(poGroupKey(b))) - Number(lateOrders.has(poGroupKey(a))) || (poGroupKey(a)).localeCompare(poGroupKey(b)) || a.part.partNo.localeCompare(b.part.partNo)), categoryOrder)
  const paging = usePagination(visible, `${code}|${queue}|${search}|${categoryOrder}|${JSON.stringify(filters.selected)}`)
  const groups = [...new Map(paging.rows.map((line) => [`${categoryOrder === 'original' ? '' : line.part.category}:` + (poGroupKey(line)), true])).keys()]
  useStdDirty(Object.values(receipt).some((entry) => !!entry.quantity.trim()) || Object.values(due).some((entry) => !!entry.reason.trim()), () => { setReceipt({}); setDue({}) })
  useOnChange([code], () => { setQueue('open'); setSearch(''); setReceipt({}); setDue({}) })
  const saveDue = async (line: StdLine) => {
    const draft = due[line.id]
    await act(() => stdAction(`lines/${line.id}/expected`, 'PATCH', { revision: line.revision, revisedExpectedAt: draft.date, reason: draft.reason }), 'Expected delivery date revised.')
    setDue((before) => { const next = { ...before }; delete next[line.id]; return next })
  }
  const saveReceipt = async (line: StdLine) => {
    const draft = receipt[line.id]
    await act(() => stdAction(`lines/${line.id}/receipts`, 'POST', { revision: line.revision, quantity: Number(draft.quantity), receivedAt: draft.date, reason: '' }), 'STD receipt recorded.')
    setReceipt((before) => { const next = { ...before }; delete next[line.id]; return next })
  }
  const count = (key: Queue) => base.filter((line) => key === 'all' || key === 'received' && stdComplete(line) || key === 'late' && stdStatus(line) === 'Delayed' || key === 'open' && !stdComplete(line)).length

  return <>
    <div className={tw('stat-grid')}><StatCard icon={<Truck size={19} />} label="Open orders" value={lines.filter((line) => !stdComplete(line)).length} detail="Parts awaiting full receipt" /><StatCard icon={<TriangleAlert size={19} />} label="Delayed" value={lines.filter((line) => stdStatus(line) === 'Delayed').length} detail="Past the due date" tone="red" /><StatCard icon={<Clock size={19} />} label="Due in 3 days" value={lines.filter((line) => !stdComplete(line) && !!stdDueDay(line) && stdDueDay(line)! >= today && stdDueDay(line)! <= new Date(Date.parse(`${today}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10)).length} detail="Today included" tone="amber" /><StatCard icon={<PackageCheck size={19} />} label="Received" value={lines.filter(stdComplete).length} detail="Full quantity arrived" tone="green" /></div>
    <section className={tw('surface table-surface')} aria-label="STD Receiving sheet"><ListHeader title="Receipt tracking" count={lines.length} search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, PO or vendor" />} filters={filters}
      actions={<CategorySort value={categoryOrder} onChange={setCategoryOrder} />}
      tabs={<CountTabs label="STD receiving queues" value={queue} onChange={setQueue} tabs={queues.map(({ key, label }) => ({ key, label, count: count(key), signal: key === 'late' ? 'problem' as const : undefined }))} />}
      download={{ name: `STD receiving ${code}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }} meta={<span><b>{visible.length}</b> of {lines.length} parts · {groups.length} purchase orders on this page</span>} />
      <p className="px-5 py-2 text-small text-muted">Tinted fields can be edited. Record each arrival separately; save a reason when changing the due date.</p>
      <ScrollableTable><table className={`${tw('data-table')} min-w-[2060px]`}><thead><tr><StdIdentityHead /><th>Category</th><th>Assembly</th><th className={tw('number-col')}>Order qty</th><th className={tw('number-col')}>Received qty</th><th>Order date</th><th>Expected date</th><th>Revised date</th><th>Delay days</th><th>Received date</th><th>Status</th><th data-export="skip">Record receipt</th><th data-export="skip">Revise due date</th></tr></thead><tbody>{paging.rows.map((line, index) => {
        const previous = paging.rows[index - 1]
        const remaining = line.orderQty - line.receivedQty
        const received = (line.receipts ?? []).map((item) => stdDay(item.receivedAt)).filter((day): day is string => !!day).sort().at(-1)
        const receiptDraft = receipt[line.id] ?? { quantity: '', date: today }
        const dueDraft = due[line.id] ?? { date: '', reason: '' }
        return <Fragment key={line.id}>{categoryOrder !== 'original' && (!previous || previous.part.category !== line.part.category) && <tr className={tw('assembly-group-row')}><td colSpan={15}><strong>{line.part.category}</strong></td></tr>}{(!previous || (poGroupKey(previous)) !== (poGroupKey(line)) || categoryOrder !== 'original' && previous.part.category !== line.part.category) && <tr className={tw('po-group-row')} data-late={lateOrders.has(poGroupKey(line))}><td colSpan={15}><span className={tw('group-row-label')}><strong>{line.poNumber || (line.poSource === 'manual' ? 'Off-system · no reference' : '—')}</strong><span>{vendorName(line.chosenVendorCode)}</span></span></td></tr>}<tr className={tw('part-row')}><StdIdentityCells line={line} /><td>{line.part.category}</td><td>{line.part.assemblyName}</td><td className={tw('number-col')}>{line.orderQty}</td><td className={tw('number-col')}>{line.receivedQty}</td><td>{stdDay(line.poSentAt) ?? '—'}</td><td>{stdDay(line.expectedAt) ?? '—'}</td><td>{line.revisedExpectedAt ? stdDueDay(line) : '—'}</td><td><StdDelayBadge days={stdDelay(line)} /></td><td>{received ?? '—'}</td><td><StatusBadge tone={stdComplete(line) ? 'green' : stdStatus(line) === 'Delayed' ? 'red' : 'blue'}>{stdStatus(line)}</StatusBadge>{line.poSource === 'manual' && <small className="block text-muted">Off-system</small>}</td><td data-export="skip">{remaining > 0 ? <div className="flex min-w-[245px] flex-wrap gap-1"><input className={`w-16 ${editCue}`} type="number" min={1} max={remaining} placeholder="Qty" aria-label={`Receipt quantity for ${line.part.partNo}`} value={receiptDraft.quantity} onChange={(event) => setReceipt((before) => ({ ...before, [line.id]: { ...receiptDraft, quantity: event.target.value } }))} /><DateInput className={editCue} max={today} aria-label={`Receipt date for ${line.part.partNo}`} value={receiptDraft.date} onChange={(event) => setReceipt((before) => ({ ...before, [line.id]: { ...receiptDraft, date: event.target.value } }))} /><button className={tw('button button-secondary')} disabled={busy || !receiptDraft.date || !Number.isInteger(Number(receiptDraft.quantity)) || Number(receiptDraft.quantity) < 1 || Number(receiptDraft.quantity) > remaining} onClick={() => void saveReceipt(line).catch(() => undefined)}>Record</button></div> : 'Complete'}</td><td data-export="skip">{remaining > 0 ? <div className="grid min-w-[245px] gap-1"><DateInput className={editCue} aria-label={`Revised due date for ${line.part.partNo}`} value={dueDraft.date} onChange={(event) => setDue((before) => ({ ...before, [line.id]: { ...dueDraft, date: event.target.value } }))} /><input className={editCue} placeholder="Reason" aria-label={`Revision reason for ${line.part.partNo}`} value={dueDraft.reason} onChange={(event) => setDue((before) => ({ ...before, [line.id]: { ...dueDraft, reason: event.target.value } }))} /><button className={tw('button button-secondary')} disabled={busy || !dueDraft.date || !dueDraft.reason.trim() || dueDraft.date === stdDueDay(line)} onClick={() => void saveDue(line).catch(() => undefined)}>Save date</button></div> : '—'}</td></tr></Fragment>
      })}</tbody></table>{!visible.length && <div className={tw('empty-table')}>No STD receipts match.</div>}</ScrollableTable><Pagination {...paging} noun="parts" />
    </section>
  </>
}
