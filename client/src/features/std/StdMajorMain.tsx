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
import { Note, Status, TONE_SIGNAL, type Signal } from '../../shared/ui/Status'
import { getStdMajorOverview, type StdMajorOverview, type StdOverviewLine } from './std-api'
import { StdDelayBadge } from './StdDelayBadge'
import { byModelNo, STD_STATUSES, StdPartCell, StdPartHead, stdPartLines, stdPartSorts } from './StdPartCell'
import { stdComplete, stdDay, stdDelay, stdDueDay, stdStatus } from './std-flow'
import { DISPATCH_SIGNAL, dispatchDueDay, dispatchState, shippedQty } from './std-lead'
import { poQtyRest, stdSplitNote } from './std-quotes'
import { todayIndia } from './StdOfflineEdit'

const routeOf = (line: StdOverviewLine) => !line.assigneeId ? 'Unrouted' : line.purchaseRoute === 'minor' ? 'Purchase Minor' : 'Purchase Major'
const statusOf = (line: StdOverviewLine) => line.purchaseRoute === 'minor' && line.assigneeId && !stdComplete(line) ? 'Awaiting Minor receipt' : line.chosenVendorCode && !line.readyForPo && !line.poSentAt ? line.needs === 'price' ? 'Unit price needed' : 'Lead time needed' : stdStatus(line)
const nextOf = (line: StdOverviewLine): { label: string; path?: string } => {
  if (line.orderQty === 0) return { label: 'In stock' }
  if (!line.approvedAt) return { label: 'Awaiting approval' }
  if (!line.assigneeId) return { label: 'Awaiting routing' }
  if (line.purchaseRoute === 'minor') return { label: stdComplete(line) ? 'Received by Minor' : 'Purchase Minor receipt' }
  if (stdComplete(line)) return { label: 'Received', path: '/purchase/receiving' }
  if (line.poSentAt) return { label: 'Track receipt', path: '/purchase/receiving' }
  if (line.chosenVendorCode) return line.readyForPo ? { label: 'Purchase orders', path: '/purchase/orders' } : { label: line.needs === 'price' ? 'Add unit price' : 'Add lead time', path: '/purchase/quotations' }
  return { label: 'Get quotation', path: '/purchase/quotations' }
}
const toneOf = (line: StdOverviewLine) => {
  const status = statusOf(line)
  return status === 'Received' || status === 'In stock' ? 'green' : status === 'Delayed' ? 'red' : status === 'Ordered' ? 'blue' : status === 'Awaiting approval' ? 'amber' : 'purple'
}
const dateOfLastReceipt = (line: StdOverviewLine) => (line.receipts ?? []).map((receipt) => stdDay(receipt.receivedAt)).filter((day): day is string => !!day).sort().at(-1)
const quantity = (value: number) => value.toLocaleString('en-IN')
/** A part ordered in portions sits on one line per PO, and one for what is still to order. */
const splitLines = (lines: readonly StdOverviewLine[]) => lines.map((line) => ({ ...line, catalogId: line.part.id, orderCode: '' }))
/** While the next PO orders part of a line, "3 now · 2 stay to order"; then where the rest of a split part is. */
function qtyNotes(line: StdOverviewLine, lines: readonly StdOverviewLine[]) {
  const rest = !line.poSentAt && line.poQty !== undefined ? poQtyRest(line.orderQty, String(line.poQty)) : ''
  return { now: rest ? `${quantity(line.poQty!)} now · ${rest}` : undefined, elsewhere: stdSplitNote({ id: line.id, catalogId: line.part.id, orderCode: '' }, splitLines(lines)) }
}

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
  const today = todayIndia()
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
  const sort = useSheetSort<StdOverviewLine>({
    ...stdPartSorts<StdOverviewLine>(),
    req: { value: (line) => line.reqQtyPerMachine },
    stock: { value: (line) => line.inStock },
    orderQty: { value: (line) => line.orderQty },
    approvedBy: { value: (line) => line.approvedBy },
    person: { value: (line) => line.assigneeName },
    route: { value: routeOf, order: ['Purchase Major', 'Purchase Minor', 'Unrouted'] },
    vendor: { value: (line) => line.vendorName },
    next: { value: (line) => nextOf(line).label },
    status: { value: statusOf, order: [...STD_STATUSES.slice(0, 3), 'Lead time needed', 'Unit price needed', ...STD_STATUSES.slice(3), 'Awaiting Minor receipt'] },
    dispatch: { value: (line) => line.poSentAt ? dispatchDueDay(line) : undefined },
    due: { value: (line) => line.poSentAt ? stdDueDay(line) : undefined },
    receivedOn: { value: dateOfLastReceipt },
    received: { value: (line) => line.receivedQty || undefined },
    delay: { value: (line) => stdDelay(line) },
  })
  const query = search.trim().toLowerCase()
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.shortForm ?? ''} ${line.part.description} ${line.part.modelNo} ${line.part.make} ${line.part.assemblyName} ${line.assigneeName ?? ''} ${line.vendorName ?? ''}`.toLowerCase().includes(query))
  const filters = useListFilters(fields, searched)
  const base = filters.apply(searched)
  const counts = Object.fromEntries(TABS.map((key) => [key, base.filter((line) => inTab(line, key)).length])) as Record<Tab, number>
  const visible = sort.apply(byModelNo(base.filter((line) => inTab(line, tab))))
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
      search={{ value: search, onChange: setSearch, placeholder: 'Search model no., part, vendor or Purchase Person' }}
      filters={filters}
      download={{ name: `STD Purchase main ${code}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      downloadIn="more"
    >
      <SheetTable aria-label="Purchase Major main sheet" width={2550} state={(error || !data || !visible.length) && <SheetState loading={!data && !error} error={error || null} onRetry={() => { setError(''); setAttempt((value) => value + 1) }} noun="parts" filtered={lines.length > 0} onShowAll={showAll} title="No STD parts on this machine order yet">
        Approved STD parts appear here once the Electrical Head publishes them.
      </SheetState>}>
        <thead><tr>
          <StdPartHead sort={sort} />
          <SortHead sort={sort} name="label" label="Label No." />
          <SortHead sort={sort} name="make" label="Make" />
          <SortHead sort={sort} name="category" label="Category" />
          <SortHead sort={sort} name="assembly" label="Assembly" />
          <SortHead sort={sort} name="remarks" label="Remarks" />
          <SortHead sort={sort} name="req" label="REQ QTY/MC" className="ui-num" />
          <SortHead sort={sort} name="stock" label="IN STOCK" className="ui-num" />
          <SortHead sort={sort} name="orderQty" label="ORDER QTY" className="ui-num" />
          <SortHead sort={sort} name="approvedBy" label="Approved by" />
          <SortHead sort={sort} name="person" label="Purchase Person" />
          <SortHead sort={sort} name="route" label="Route" />
          <SortHead sort={sort} name="vendor" label="Vendor" />
          <SortHead sort={sort} name="next" label="Next step" />
          <SortHead sort={sort} name="status" label="Current status" className="min-w-[180px]" />
          <SortHead sort={sort} name="dispatch" label="Vendor dispatch" className="min-w-[150px]" />
          <SortHead sort={sort} name="due" label="Delivery due" />
          <SortHead sort={sort} name="receivedOn" label="Received on" />
          <SortHead sort={sort} name="received" label="Received qty" className="ui-num" />
          <SortHead sort={sort} name="delay" label="Delay" />
        </tr></thead>
        <tbody>{paging.rows.map((line) => {
          const next = nextOf(line)
          const received = dateOfLastReceipt(line), shipState = dispatchState(line, today), shipped = shippedQty(line)
          const marked = line.id === openLine
          return <tr key={line.id} className={tw(`part-row ${marked ? 'selected-row' : ''}`)} data-selected={marked ? 'true' : 'false'} onClick={() => follow(line.id)}>
            <StdPartCell part={line.part} onOpen={() => setOpenLine(line.id)} />
            <td>{line.part.shortForm || '—'}</td>
            <td>{line.part.make || '—'}</td>
            <td>{line.part.category || '—'}</td>
            <td>{line.part.assemblyName || '—'}</td>
            <td className="max-w-[260px] truncate" title={line.part.remarks || undefined}>{line.part.remarks || '—'}</td>
            <td className="ui-num">{quantity(line.reqQtyPerMachine)}</td>
            <td className="ui-num">{quantity(line.inStock)}</td>
            <td className="ui-num">{quantity(line.orderQty)}{Object.values(qtyNotes(line, lines)).filter(Boolean).map((note) => <small key={note} className="block text-small text-muted">{note}</small>)}</td>
            <td>{line.approvedBy || '—'}</td>
            <td>{line.assigneeName || '—'}</td>
            <td>{routeOf(line)}</td>
            <td>{line.vendorName || '—'}</td>
            <td>{line.canAct && next.path ? <Link className="ui-link" to={next.path} onClick={(event) => event.stopPropagation()}>{next.label}</Link> : <span className="text-muted">{next.label}</span>}</td>
            <td><Status signal={TONE_SIGNAL[toneOf(line)]}>{statusOf(line)}</Status></td>
            <td className="tabular-nums">{line.poSentAt ? dispatchDueDay(line) ?? '—' : '—'}
              {shipState ? <small className="block"><Status signal={DISPATCH_SIGNAL[shipState]}>{shipState === 'In transit' ? `${shipped} of ${line.orderQty} dispatched` : shipState}</Status></small>
                : shipped > 0 && !stdComplete(line) && <small className="block text-muted">{shipped} of {line.orderQty} dispatched</small>}</td>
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
      <PanelHead title={stdPartLines(selected.part).main} line={stdPartLines(selected.part).rest} closeLabel="Close part details" onClose={() => setOpenLine(null)} />
      <div className="pn-body">
        <Section title="Where it stands" aside={<Status signal={TONE_SIGNAL[toneOf(selected)]}>{statusOf(selected)}</Status>}>
          {!selected.canAct && major(selected) && <Note signal="idle">Another Purchase Person handles this part.</Note>}
          <Facts items={[
            ['Next step', nextOf(selected).label],
            ['Route', routeOf(selected)],
            ['Purchase Person', selected.assigneeName],
            ['Vendor', selected.vendorName],
            ['Vendor dispatch', selected.poSentAt ? [dispatchDueDay(selected), dispatchState(selected, today)].filter(Boolean).join(' · ') || undefined : undefined],
            ['Dispatched', shippedQty(selected) ? `${quantity(shippedQty(selected))} of ${quantity(selected.orderQty)}` : undefined],
            ['Delivery due', selected.poSentAt ? stdDueDay(selected) : undefined],
            ['Delay', stdDelay(selected) ? <StdDelayBadge days={stdDelay(selected)} /> : undefined],
          ]} />
        </Section>
        <Section title="Quantities">
          <Facts items={[
            ['Required / machine', quantity(selected.reqQtyPerMachine)],
            ['In stock', quantity(selected.inStock)],
            ['Order qty', quantity(selected.orderQty)],
            !!qtyNotes(selected, lines).now && ['Order now', qtyNotes(selected, lines).now],
            !!qtyNotes(selected, lines).elsewhere && ['Rest of this part', qtyNotes(selected, lines).elsewhere],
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
