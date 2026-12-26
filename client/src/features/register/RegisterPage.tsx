import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { shortDate } from '../../shared/components/ui'
import { StatusLine } from '../../shared/frame/page-frame'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { CountTabs, type CountTab } from '../../shared/ui/CountTabs'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { useSideButton } from '../../shared/ui/SidePanel'
import { Nil, Status } from '../../shared/ui/Status'
import { useAuth } from '../../state/auth'
import { useNotify, useOptionalDemo } from '../../state/store'
import { pcs, stageSignal } from './look'
import { loadRegister, OPEN_PO, OPEN_RFQ, type RegisterDoc, type RegisterKind } from './register-api'
import { docName, lineTitle, RegisterDrawer, requestsOf, type RegisterRole } from './RegisterDrawer'

type Tab = 'open' | 'requested' | 'delayed' | 'received' | 'closed' | 'cancelled' | 'all'
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** Which tab a document belongs to, beside All (and Requested, for MFG documents PPC asked about). */
function inTab(doc: RegisterDoc, tab: Tab) {
  if (tab === 'all') return true
  if (tab === 'requested') return requestsOf(doc).length > 0
  if (doc.kind === 'PO') {
    if (tab === 'open') return OPEN_PO.includes(doc.status)
    if (tab === 'delayed') return doc.status === 'Delayed'
    // A PO that is no longer open but not cancelled is done: received, or closed without every piece.
    if (tab === 'received') return doc.status === 'Received' || doc.status === 'Closed'
    return tab === 'cancelled' && doc.status === 'Cancelled'
  }
  if (tab === 'open') return OPEN_RFQ.includes(doc.status)
  if (tab === 'closed') return doc.status === 'Closed'
  return tab === 'cancelled' && doc.status === 'Withdrawn'
}

const PO_ORDER = ['Delayed', 'Partially received', 'Ordered', 'Received', 'Closed', 'Cancelled']
const RFQ_ORDER = ['Awaiting quote', 'Quoted', 'Chosen', 'Closed', 'Withdrawn']
const fields: FilterField<RegisterDoc>[] = [
  { key: 'vendor', label: 'Vendor', values: (doc) => doc.vendorName },
  { key: 'batch', label: 'Order', values: (doc) => doc.batch.name },
  { key: 'status', label: 'Status', values: (doc) => doc.status, order: [...PO_ORDER, ...RFQ_ORDER] },
  { key: 'source', label: 'Sent', values: (doc) => doc.offSystem ? 'Off-system' : 'Emailed', order: ['Emailed', 'Off-system'] },
]
/** Delayed and asked-about documents first, then the newest. */
const rank = (doc: RegisterDoc) => (requestsOf(doc).length ? 0 : 2) + (doc.status === 'Delayed' ? 0 : 1)
const byUrgency = (a: RegisterDoc, b: RegisterDoc) => rank(a) - rank(b) || (b.date ?? '').localeCompare(a.date ?? '') || a.vendorName.localeCompare(b.vendorName)
const pieces = (doc: RegisterDoc) => doc.lines.reduce((sum, item) => sum + item.quantity, 0)
const priced = (doc: RegisterDoc) => doc.lines.filter((item) => item.price).length

/** The parts of a document in one cell: how many, and the first few by name. */
function PartsCell({ doc }: { doc: RegisterDoc }) {
  const names = doc.lines.map(lineTitle)
  const shown = names.slice(0, 3).join(', ')
  return <span data-export-value={names.join(' · ')}><b className="font-semibold text-ink">{plural(doc.lines.length, 'part')}</b><small className="block text-muted" title={names.join(', ')}>{shown}{names.length > 3 ? ` +${names.length - 3}` : ''}</small></span>
}

function BatchCell({ doc }: { doc: RegisterDoc }) {
  return <span data-export-value={doc.batch.name}>{doc.batch.name}<small className="block text-muted tabular-nums">{[doc.batch.code, doc.batch.status !== 'Active' ? doc.batch.status : ''].filter(Boolean).join(' · ')}</small></span>
}

/** Flags under the document's name: off-system, PPC's request, an email waiting for the mailbox check. */
function Flags({ doc }: { doc: RegisterDoc }) {
  const asked = requestsOf(doc).length > 0
  if (!doc.offSystem && !asked && !doc.pendingEmail) return null
  return <small className="ui-flags" data-export="skip">
    {doc.offSystem && <span>Off-system</span>}
    {asked && <span data-s="todo">{doc.kind === 'PO' ? 'Cancellation requested' : 'Withdrawal requested'}</span>}
    {doc.pendingEmail && <span data-s="todo">Email to check</span>}
  </small>
}

/**
 * Every purchase order (or RFQ) in one sheet, one row per document with its parts. A press opens its details, where
 * PPC asks for a cancellation, the Director decides it, and Purchase Major cancels STD work itself. `?doc=<id>` (a
 * notification) opens one.
 */
export function RegisterPage({ kind, role }: { kind: RegisterKind; role: RegisterRole }) {
  const { has } = useAuth()
  const scope = role === 'purchase' ? 'std' : 'mfg'
  const notify = useNotify()
  const workspace = useOptionalDemo()
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState<Tab>('open')
  const [search, setSearch] = useState('')
  const load = useCallback(() => loadRegister(scope), [scope])
  const register = useLiveQuery(load)
  const po = kind === 'PO'
  const docs = useMemo(() => (po ? register.data?.pos : register.data?.rfqs) ?? [], [po, register.data])
  const wanted = params.get('doc')
  const viewed = wanted ? docs.find((doc) => doc.id === wanted) : undefined
  const open = (doc: RegisterDoc) => setParams({ doc: doc.id }, { replace: true })
  const close = () => setParams({}, { replace: true })

  const query = search.trim().toLowerCase()
  const searched = docs.filter((doc) => !query || [doc.poNumber, doc.vendorName, doc.vendorCode, doc.batch.name, doc.batch.code, ...doc.lines.flatMap((line) => [line.partNo, line.partName, line.modelNo, line.description])].join(' ').toLowerCase().includes(query))
  const filters = useListFilters(fields, searched)
  const filtered = filters.apply(searched)
  const sort = useSheetSort<RegisterDoc>({
    po: { value: (doc) => doc.poNumber },
    vendor: { value: (doc) => doc.vendorName },
    order: { value: (doc) => doc.batch.name },
    parts: { value: (doc) => doc.lines.length },
    qty: { value: pieces },
    date: { value: (doc) => doc.date },
    due: { value: (doc) => doc.due },
    quotes: { value: priced },
    status: { value: (doc) => doc.status, order: [...PO_ORDER, ...RFQ_ORDER] },
  })
  // The PO and RFQ registers share this page: each starts in its own urgency order.
  useOnChange([kind], () => sort.set('', null))
  const visible = sort.apply(filtered.filter((doc) => inTab(doc, tab)).sort(byUrgency))
  const count = (key: Tab) => filtered.filter((doc) => inTab(doc, key)).length
  const asks = scope === 'mfg'
  const tabs: CountTab<Tab>[] = po
    ? [{ key: 'open', label: 'Open', count: count('open') }, ...asks ? [{ key: 'requested' as const, label: 'Requested', count: count('requested'), signal: 'todo' as const }] : [],
      { key: 'delayed', label: 'Delayed', count: count('delayed'), signal: 'problem' }, { key: 'received', label: 'Received', count: count('received') },
      { key: 'cancelled', label: 'Cancelled', count: count('cancelled') }, { key: 'all', label: 'All', count: filtered.length }]
    : [{ key: 'open', label: 'Open', count: count('open') }, ...asks ? [{ key: 'requested' as const, label: 'Requested', count: count('requested'), signal: 'todo' as const }] : [],
      { key: 'closed', label: 'Closed', count: count('closed') }, { key: 'cancelled', label: 'Withdrawn', count: count('cancelled') }, { key: 'all', label: 'All', count: filtered.length }]
  const title = po ? 'PO register' : 'RFQ register'
  const noun = po ? 'POs' : 'RFQs'
  useSideButton(po ? 'PO details' : 'RFQ details', visible.length ? () => open(visible[0]) : undefined)
  const changed = (text: string, tone: 'success' | 'error' = 'success') => {
    notify(tone, text)
    void register.refresh()
    if (scope === 'mfg') void workspace?.refresh()
  }
  const line = scope === 'std' ? (po ? 'Standard parts POs you buy. Cancel one here: no Director approval.' : 'Standard parts RFQs you sent. Withdraw one here.')
    : role === 'director' ? (po ? 'Manufactured parts POs. Decide PPC\'s cancellation requests here.' : 'Manufactured parts RFQs. Decide PPC\'s withdrawal requests here.')
      : po ? 'Manufactured parts POs. Ask the Director to cancel one from its details.' : 'Manufactured parts RFQs. Ask the Director to withdraw one from its details.'
  const delayed = docs.filter((doc) => doc.status === 'Delayed').length
  const requested = docs.filter((doc) => requestsOf(doc).length).length
  return <>
    <SheetPage title={title} line={line} loadedAt={register.loadedAt}
      tabs={<CountTabs label={title} value={tab} onChange={setTab} tabs={tabs} />}
      search={{ value: search, onChange: setSearch, placeholder: po ? 'Search PO no., vendor, order or part' : 'Search vendor, order or part' }}
      filters={filters}
      download={{ name: title }}>
      <SheetTable list width={po ? 1080 : 940} state={!visible.length && <SheetState noun={noun} loading={register.loading && !register.data} error={register.data ? null : register.error || null} onRetry={() => void register.refresh()}
        filtered={!!query || !!filters.active || (tab !== 'all' && docs.length > 0)} onShowAll={() => { setSearch(''); filters.clear(); setTab('all') }}
        title={po ? 'No purchase orders yet' : 'No RFQs yet'}>{po ? 'A PO shows here once it is sent to the vendor.' : 'An RFQ shows here once it is sent to a vendor.'}</SheetState>}>
        <thead><tr>
          {po ? <SortHead sort={sort} name="po" label="PO no." className="ui-name-col" /> : null}
          <SortHead sort={sort} name="vendor" label="Vendor" className={po ? undefined : 'ui-name-col'} />
          <SortHead sort={sort} name="order" label="Order" />
          <SortHead sort={sort} name="parts" label="Parts" title="By number of parts" />
          <SortHead sort={sort} name="qty" label="Qty" className="text-right" />
          <SortHead sort={sort} name="date" label={po ? 'Order date' : 'Sent on'} />
          {po ? <SortHead sort={sort} name="due" label="Due" /> : <SortHead sort={sort} name="quotes" label="Quotes" title="By number of priced parts" />}
          <SortHead sort={sort} name="status" label="Status" />
        </tr></thead>
        <tbody>{visible.map((doc) => {
          const received = doc.lines.reduce((sum, item) => sum + (item.received ?? 0), 0)
          const total = pieces(doc)
          const quoted = priced(doc)
          const name = <strong><button type="button" className="ui-link" data-quiet="" aria-label={`View details of ${docName(doc)}`} onClick={(event) => { event.stopPropagation(); open(doc) }}>{po ? doc.poNumber ?? 'Off-system' : doc.vendorName}</button></strong>
          return <tr key={doc.id} data-doc={doc.id} data-open="" data-selected={viewed?.id === doc.id || undefined} onClick={() => open(doc)}>
            {po
              ? <><td className="ui-name-col tabular-nums">{name}<Flags doc={doc} /></td><td>{doc.vendorName}<small className="block text-muted">{doc.vendorCode}</small></td></>
              : <td className="ui-name-col">{name}<small className="block text-muted">{doc.vendorCode}</small><Flags doc={doc} /></td>}
            <td><BatchCell doc={doc} /></td>
            <td><PartsCell doc={doc} /></td>
            <td className="whitespace-nowrap text-right tabular-nums" data-export-value={String(total)}>{pcs(total)}{po && received > 0 && <small className="block text-muted">{received} received</small>}</td>
            <td className="whitespace-nowrap">{doc.date ? shortDate(doc.date) : <Nil />}</td>
            {po ? <td className="whitespace-nowrap">{doc.due ? shortDate(doc.due) : <Nil />}</td>
              : <td className="whitespace-nowrap tabular-nums" data-export-value={`${quoted} of ${doc.lines.length}`}>{quoted} of {doc.lines.length} priced</td>}
            <td data-export-value={doc.status}><Status signal={stageSignal(doc.status)} note={doc.cancellation ? shortDate(doc.cancellation.at) : undefined}>{doc.status}</Status></td>
          </tr>
        })}</tbody>
      </SheetTable>
    </SheetPage>
    {!!register.data && <StatusLine><p className="ui-foot" role="status">{[
      `${visible.length === docs.length ? '' : `${visible.length} of `}${plural(docs.length, po ? 'PO' : 'RFQ')}`,
      po && delayed ? `${delayed} delayed` : '',
      asks && requested ? `${requested} with a request` : '',
    ].filter(Boolean).join(' · ')}</p></StatusLine>}
    {viewed && <RegisterDrawer key={viewed.id} doc={viewed} role={role} has={has} onClose={close} onChanged={changed} />}
  </>
}
