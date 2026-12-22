import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { CountTabs } from '../../shared/ui/CountTabs'
import { Facts, Section } from '../../shared/ui/Details'
import { I } from '../../shared/ui/icons'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { PanelHead, SidePanel, useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Nil, Note, Status, TONE_SIGNAL, type Signal } from '../../shared/ui/Status'
import { getStdMajorOverview, type StdMajorOverview, type StdOverviewLine } from './std-api'
import { StdDelayBadge } from './StdDelayBadge'
import { stdComplete, stdDay, stdDelay, stdDueDay, stdStatus } from './std-flow'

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

/** Where a part stands for Purchase Major: what to do next, or what it waits on. Minor and unrouted parts show only under All. */
type Tab = 'all' | 'quote' | 'order' | 'ordered' | 'late' | 'received'
const TABS: readonly Tab[] = ['all', 'quote', 'order', 'ordered', 'late', 'received']
const TAB_LABEL: Record<Tab, string> = { all: 'All', quote: 'To quote', order: 'To order', ordered: 'On order', late: 'Delayed', received: 'Received' }
const TAB_SIGNAL: Partial<Record<Tab, Signal>> = { quote: 'todo', order: 'todo', late: 'problem' }
const major = (line: StdOverviewLine) => !!line.assigneeId && line.purchaseRoute !== 'minor'
const open = (line: StdOverviewLine) => major(line) && !!line.approvedAt && line.orderQty > 0 && !line.poSentAt
const inTab = (line: StdOverviewLine, tab: Tab) => {
  switch (tab) {
    case 'all': return true
    case 'quote': return open(line) && !line.chosenVendorCode
    case 'order': return open(line) && !!line.chosenVendorCode
    case 'ordered': return major(line) && !!line.poSentAt && stdStatus(line) === 'Ordered'
    case 'late': return major(line) && stdStatus(line) === 'Delayed'
    case 'received': return major(line) && stdComplete(line)
  }
}

/**
 * Purchase Major's view of the whole machine order: every STD part, the route it took, where it stands and the page
 * that takes it on. Read only; Minor and unrouted rows are shown for the full picture.
 */
export function StdMajorMain({ code }: { code: string }) {
  const navigate = useNavigate()
  const [data, setData] = useState<StdMajorOverview | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<Tab>('all')
  const [openLine, setOpenLine] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const beside = useDetailsBeside()
  useOnChange([code], () => { setData(null); setError(''); setSearch(''); setTab('all'); setOpenLine(null) })
  useEffect(() => {
    let current = true
    void getStdMajorOverview(code).then((view) => { if (current) setData(view) }).catch((cause) => { if (current) setError(cause instanceof Error ? cause.message : 'Could not load STD main sheet.') })
    return () => { current = false }
  }, [code, attempt])
  const lines = data?.lines ?? []
  const fields = useMemo<FilterField<StdOverviewLine>[]>(() => [
    { key: 'route', label: 'Route', values: routeOf, order: ['Unrouted', 'Purchase Major', 'Purchase Minor'] },
    { key: 'status', label: 'Current status', values: statusOf },
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
    { key: 'vendor', label: 'Vendor', values: (line) => line.vendorName },
    { key: 'person', label: 'Purchase Person', values: (line) => line.assigneeName },
  ], [])
  const sort = useSheetSort<StdOverviewLine>({ category: { value: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] } })
  const query = search.trim().toLowerCase()
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.shortForm ?? ''} ${line.part.description} ${line.part.modelNo} ${line.part.make} ${line.part.assemblyName} ${line.assigneeName ?? ''} ${line.vendorName ?? ''}`.toLowerCase().includes(query))
  const filters = useListFilters(fields, searched)
  const base = filters.apply(searched)
  const counts = Object.fromEntries(TABS.map((key) => [key, base.filter((line) => inTab(line, key)).length])) as Record<Tab, number>
  const visible = sort.apply(base.filter((line) => inTab(line, tab)))
  const paging = usePagination(visible, `${code}|${tab}|${search}|${JSON.stringify(sort.by)}|${JSON.stringify(filters.selected)}`)

  // A press on the part opens its details; beside the sheet they follow the row in use.
  const selected = lines.find((line) => line.id === openLine)
  const lastOpen = useRef(openLine)
  if (openLine) lastOpen.current = openLine
  const follow = (id: string) => { if (beside && openLine && openLine !== id) setOpenLine(id) }
  useSideButton('part details', visible.length ? () => setOpenLine((visible.find((line) => line.id === lastOpen.current) ?? visible[0]).id) : undefined)
  const showAll = () => { setSearch(''); filters.clear(); setTab('all') }

  return <>
    <SheetPage
      title="Main sheet"
      line={data && `${data.order.status} order · Minor rows are view only`}
      tabs={<CountTabs label="Where the parts stand" value={tab} onChange={setTab} tabs={TABS.map((key) => ({ key, label: TAB_LABEL[key], count: counts[key], signal: TAB_SIGNAL[key] }))} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search part, vendor or Purchase Person' }}
      filters={filters}
      download={{ name: `STD Purchase main ${code}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      downloadIn="more"
    >
      <SheetTable aria-label="Purchase Major main sheet" width={2400} state={(error || !data || !visible.length) && <SheetState loading={!data && !error} error={error || null} onRetry={() => { setError(''); setAttempt((value) => value + 1) }} noun="parts" filtered={lines.length > 0} onShowAll={showAll} title="No STD parts on this machine order yet">
        Approved STD parts appear here once the Electrical Head publishes them.
      </SheetState>}>
        <thead><tr>
          <th className="ui-part-col" data-export-columns="Part no.|Model no.|Description">Part</th>
          <th>Label No.</th>
          <th>Make</th>
          <SortHead sort={sort} name="category" label="Category" />
          <th>Assembly</th>
          <th>Remarks</th>
          <th className="ui-num">REQ QTY/MC</th>
          <th className="ui-num">IN STOCK</th>
          <th className="ui-num">ORDER QTY</th>
          <th>Approved by</th>
          <th>Purchase Person</th>
          <th>Route</th>
          <th>Vendor</th>
          <th>Next step</th>
          <th className="min-w-[180px]">Current status</th>
          <th>Delivery due</th>
          <th>Received on</th>
          <th className="ui-num">Received qty</th>
          <th>Delay</th>
        </tr></thead>
        <tbody>{paging.rows.map((line) => {
          const next = nextOf(line)
          const received = dateOfLastReceipt(line)
          const marked = line.id === openLine
          return <tr key={line.id} className={tw(`part-row ${marked ? 'selected-row' : ''}`)} data-selected={marked ? 'true' : 'false'} onClick={() => follow(line.id)}>
            <td className="ui-part-col"><div className="ui-part"><span className="ui-part-text">
              <button type="button" title={line.part.description || line.part.modelNo} aria-label={`Open ${line.part.partNo} details`} aria-haspopup="dialog" onClick={(event) => { event.stopPropagation(); setOpenLine(line.id) }}>
                <span data-export-part="Description" data-export-value={line.part.description}>{line.part.description || line.part.modelNo || line.part.partNo}</span>
              </button>
              <small title={`${line.part.partNo} · ${line.part.modelNo}`}><span data-export-part="Part no.">{line.part.partNo}</span>{line.part.modelNo && <> · <span data-export-part="Model no.">{line.part.modelNo}</span></>}</small>
            </span></div></td>
            <td>{line.part.shortForm || '—'}</td>
            <td>{line.part.make || '—'}</td>
            <td>{line.part.category || '—'}</td>
            <td>{line.part.assemblyName || '—'}</td>
            <td className="max-w-[260px] truncate" title={line.part.remarks || undefined}>{line.part.remarks || '—'}</td>
            <td className="ui-num">{quantity(line.reqQtyPerMachine)}</td>
            <td className="ui-num">{quantity(line.inStock)}</td>
            <td className="ui-num">{quantity(line.orderQty)}</td>
            <td>{line.approvedBy || '—'}</td>
            <td>{line.assigneeName || '—'}</td>
            <td>{routeOf(line)}</td>
            <td>{line.vendorName || '—'}</td>
            <td>{line.canAct && next.path ? <Link className="ui-link" to={next.path} onClick={(event) => event.stopPropagation()}>{next.label}</Link> : <span className="text-muted">{next.label}</span>}</td>
            <td><Status signal={TONE_SIGNAL[toneOf(line)]}>{statusOf(line)}</Status></td>
            <td className="tabular-nums">{line.poSentAt ? stdDueDay(line) ?? '—' : '—'}</td>
            <td className="tabular-nums">{received ?? '—'}</td>
            <td className="ui-num">{line.receivedQty ? `${quantity(line.receivedQty)} / ${quantity(line.orderQty)}` : '—'}</td>
            <td><StdDelayBadge days={stdDelay(line)} /></td>
          </tr>
        })}</tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" />
    {selected && <SidePanel label={`${selected.part.partNo} details`} onClose={() => setOpenLine(null)}><div className="pn">
      <PanelHead title={selected.part.description || selected.part.partNo} line={[selected.part.partNo, selected.part.modelNo].filter(Boolean).join(' · ')} closeLabel="Close part details" onClose={() => setOpenLine(null)} />
      <div className="pn-body">
        <Section title="Where it stands" aside={<Status signal={TONE_SIGNAL[toneOf(selected)]}>{statusOf(selected)}</Status>}>
          {!selected.canAct && major(selected) && <Note signal="idle">Another Purchase Person handles this part.</Note>}
          <Facts items={[
            ['Next step', nextOf(selected).label],
            ['Route', routeOf(selected)],
            ['Purchase Person', selected.assigneeName],
            ['Vendor', selected.vendorName],
            ['Delivery due', selected.poSentAt ? stdDueDay(selected) : undefined],
            ['Delay', stdDelay(selected) ? <StdDelayBadge days={stdDelay(selected)} /> : undefined],
          ]} />
        </Section>
        <Section title="Quantities">
          <Facts items={[
            ['Required / machine', quantity(selected.reqQtyPerMachine)],
            ['In stock', quantity(selected.inStock)],
            ['Order qty', quantity(selected.orderQty)],
            ['Received', selected.receivedQty ? `${quantity(selected.receivedQty)} of ${quantity(selected.orderQty)}${dateOfLastReceipt(selected) ? ` · last on ${dateOfLastReceipt(selected)}` : ''}` : undefined],
          ]} />
        </Section>
        <Section title="Part">
          <Facts items={[
            ['Label No.', selected.part.shortForm],
            ['Make', selected.part.make],
            ['Category', selected.part.category],
            ['Assembly', selected.part.assemblyName],
            ['Approved by', selected.approvedBy],
            selected.part.remarks && ['Remarks', selected.part.remarks],
          ]} />
        </Section>
      </div>
      {selected.canAct && nextOf(selected).path && <footer className="pn-foot"><Button kind="main" icon={I.right} onClick={() => navigate(nextOf(selected).path!)}>Open {nextOf(selected).label}</Button></footer>}
    </div></SidePanel>}
  </>
}
