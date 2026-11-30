import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Check, ClipboardCheck, FileDown, History, PackageCheck, Pencil, Plus, Save, ShoppingCart, Trash2, UploadCloud, X } from 'lucide-react'
import { DropdownMenu } from '../../shared/components/Dropdown'
import { ListHeader } from '../../shared/components/ListHeader'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { SearchBox, StatCard, StatusBadge } from '../../shared/components/ui'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'
import { stdAction, showDateTime, type StdLine, type StdView } from './std-api'
import { useStdOrder } from './StdOrderScope'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { StdDelayBadge } from './StdDelayBadge'
import { StdTruncatedText } from './StdTruncatedText'
import { stdDelay, stdPending, stdStatus } from './std-flow'

type Account = { id: string; name: string; loginId: string; purchaseRoute: 'major' | 'minor' }
const accountValue = (account: Pick<Account, 'id' | 'purchaseRoute'>) => `${account.purchaseRoute}:${account.id}`
type EditKey = 'category' | 'description' | 'modelNo' | 'make' | 'shortForm' | 'remarks' | 'reqQtyPerMachine' | 'inStock' | 'purchaseUserId'
const isLabelKey = (key: string) => key === 'shortForm' || key === 'remarks'
type Drafts = Record<string, Partial<Record<EditKey, string>>>
const editable: { key: EditKey; label: string; kind: 'text' | 'number' | 'select' }[] = [
  { key: 'category', label: 'Category', kind: 'select' },
  { key: 'description', label: 'Description', kind: 'text' },
  { key: 'modelNo', label: 'Model no.', kind: 'text' },
  { key: 'shortForm', label: 'Label No.', kind: 'text' },
  { key: 'remarks', label: 'Remarks', kind: 'text' },
  { key: 'make', label: 'Make', kind: 'text' },
  { key: 'reqQtyPerMachine', label: 'REQ QTY/MC', kind: 'number' },
  { key: 'inStock', label: 'IN STOCK', kind: 'number' },
  { key: 'purchaseUserId', label: 'Purchase Person', kind: 'select' },
]
const fields: FilterField<StdLine>[] = [
  { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
  { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
  { key: 'status', label: 'Status', values: (line) => stdPending(line) ? [stdStatus(line), 'Pending orders', 'Not received'] : stdStatus(line), order: ['Pending orders', 'Not received', 'Awaiting approval', 'Awaiting routing', 'Assigned', 'Ready for PO', 'Ordered', 'Delayed', 'Received', 'In stock'] },
  { key: 'person', label: 'Purchase Person', values: (line) => line.assigneeName ?? '' },
]
const fieldClass = 'min-h-11 w-full rounded-xl border border-line bg-input px-3 py-2.5 text-sm text-ink outline-none transition-[border-color,box-shadow] focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)]'
const number = (value: number) => value.toLocaleString('en-IN')
const tone = (line: StdLine) => line.orderQty === 0 || stdStatus(line) === 'Received' ? 'green' : stdStatus(line) === 'Delayed' ? 'red' : line.poSentAt ? 'blue' : !line.approvedAt ? 'amber' : 'purple'
const categoryTone = (category: string) => category === 'ELEC' ? 'blue' : category === 'PNEU' ? 'purple' : 'amber'
const savedValue = (line: StdLine, key: EditKey) => key === 'purchaseUserId' ? line.assigneeId ? `${line.purchaseRoute ?? 'major'}:${line.assigneeId}` : '' : key === 'reqQtyPerMachine' || key === 'inStock' ? String(line[key]) : line.part[key] ?? ''
const fieldValue = (line: StdLine, key: EditKey, drafts: Drafts) => drafts[line.id]?.[key] ?? savedValue(line, key)

export function StdSheet({ data, accounts, accountsLoaded = true, onUpload, busy, onAction }: {
  data: StdView; accounts: Account[]; accountsLoaded?: boolean
  onUpload: (file?: File) => void; busy: boolean; onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean>
}) {
  const { code, setDirty, discardNonce } = useStdOrder()
  const [search, setSearch] = useState('')
  const [drafts, setDrafts] = useState<Drafts>({})
  const [undo, setUndo] = useState<Drafts[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [anchor, setAnchor] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [review, setReview] = useState(false)
  const [approving, setApproving] = useState<StdLine | null>(null)
  const [adding, setAdding] = useState(false)
  const [editingPart, setEditingPart] = useState<StdLine | null>(null)
  const [deleting, setDeleting] = useState<StdLine | null>(null)
  const [history, setHistory] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const searched = data.lines.filter((line) => `${line.part.partNo} ${line.part.shortForm ?? ''} ${line.part.assemblyName} ${line.part.remarks ?? ''} ${line.part.category} ${line.part.description} ${line.part.modelNo} ${line.part.make} ${line.assigneeName ?? ''}`.toLowerCase().includes(search.toLowerCase().trim()))
  const filters = useListFilters(fields, searched)
  const visible = filters.apply(searched)
  const paging = usePagination(visible, `${code}|${search}|${JSON.stringify(filters.selected)}`)
  const pageIds = paging.rows.map((line) => line.id)
  const pending = useMemo(() => Object.entries(drafts).flatMap(([id, changes]) => {
    const line = data.lines.find((item) => item.id === id)
    if (!line) return []
    const changed = Object.fromEntries(Object.entries(changes).filter(([key, value]) => value !== savedValue(line, key as EditKey)))
    return Object.keys(changed).length ? [{ line, changes: changed }] : []
  }), [data, drafts])
  const cells = pending.reduce((total, row) => total + Object.keys(row.changes).length, 0)
  const reasonRequired = pending.some((row) => Object.keys(row.changes).some((key) => key !== 'inStock' && key !== 'purchaseUserId' && !isLabelKey(key)))
  useEffect(() => setDirty(cells > 0), [cells, setDirty])
  useEffect(() => {
    if (!cells) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    const shortcuts = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]') || !(event.ctrlKey || event.metaKey)) return
      if (event.key.toLowerCase() === 's') { event.preventDefault(); setReview(true) }
      if (event.key.toLowerCase() === 'z' && undo.length) { event.preventDefault(); setDrafts(undo.at(-1) ?? {}); setUndo(undo.slice(0, -1)) }
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('keydown', shortcuts)
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('keydown', shortcuts) }
  }, [cells, undo])
  useEffect(() => { setDrafts({}); setUndo([]); setSelected([]); setEditing(null); setReason(''); setSearch(''); filters.clear() }, [code, discardNonce])
  useEffect(() => { setSelected([]); setAnchor(null); setEditing(null) }, [paging.page, paging.size])
  useEffect(() => {
    if (!dragging) return
    const done = () => setDragging(false)
    document.addEventListener('mouseup', done)
    return () => document.removeEventListener('mouseup', done)
  }, [dragging])
  useEffect(() => {
    if (!selected.length || editing) return
    const clear = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return
      event.preventDefault()
      setSelected([])
      setAnchor(null)
      setDragging(false)
    }
    document.addEventListener('keydown', clear)
    return () => document.removeEventListener('keydown', clear)
  }, [selected.length, editing])
  const active = data.order.status === 'Active'
  const purchaseLockReason = (line: StdLine) => {
    if (!active) return 'This order is not active.'
    if (line.orderQty === 0) return 'No quantity needs purchasing.'
    if (line.purchaseRoute === 'minor' && line.receipts?.length) return 'A received Minor part cannot be reassigned.'
    if (line.poSentAt && accounts.some((account) => account.id === line.assigneeId)) return 'A sent PO can be reassigned only if its Purchase account is disabled.'
    if (!line.approvedAt && !line.poSentAt) return 'Approve the calculated order quantity before assigning a Purchase Person.'
    if (Object.keys(drafts[line.id] ?? {}).some((field) => field !== 'purchaseUserId')) return 'Save or discard other changes to this part before assigning a Purchase Person.'
    if (!accountsLoaded) return 'Loading Purchase accounts.'
    if (!accounts.length) return 'No active Purchase account is available. Ask a Developer to create one.'
    return null
  }
  const canEdit = (line: StdLine, key: EditKey) => key === 'purchaseUserId'
    ? !purchaseLockReason(line)
    : active && (isLabelKey(key) || (!line.poSentAt && !(line.purchaseRoute === 'minor' && line.receipts?.length)))
  const mark = (id: string, key: EditKey, event?: MouseEvent) => {
    if (!canEdit(data.lines.find((line) => line.id === id)!, key)) return
    const current = `${id}::${key}`
    if (event?.shiftKey && anchor?.endsWith(`::${key}`)) {
      const start = pageIds.indexOf(anchor.split('::')[0]), end = pageIds.indexOf(id)
      if (start >= 0 && end >= 0) setSelected(pageIds.slice(Math.min(start, end), Math.max(start, end) + 1).filter((lineId) => canEdit(data.lines.find((line) => line.id === lineId)!, key)).map((lineId) => `${lineId}::${key}`))
    } else if (event?.ctrlKey || event?.metaKey) { setSelected((before) => before.includes(current) ? before.filter((item) => item !== current) : [...before, current]); setAnchor(current) }
    else if (!selected.includes(current)) { setSelected([current]); setAnchor(current) }
    setDragging(true)
  }
  const selectColumn = (key: EditKey) => {
    const keys = paging.rows.filter((line) => canEdit(line, key)).map((line) => `${line.id}::${key}`)
    setSelected(keys); setAnchor(keys[0] ?? null); setEditing(null)
  }
  const extend = (id: string, key: EditKey) => {
    if (!dragging || !anchor?.endsWith(`::${key}`)) return
    const start = pageIds.indexOf(anchor.split('::')[0]), end = pageIds.indexOf(id)
    if (start < 0 || end < 0) return
    setSelected(pageIds.slice(Math.min(start, end), Math.max(start, end) + 1).filter((lineId) => canEdit(data.lines.find((line) => line.id === lineId)!, key)).map((lineId) => `${lineId}::${key}`))
  }
  const apply = (id: string, key: EditKey, value: string) => {
    const current = `${id}::${key}`
    const targets = selected.includes(current) ? selected.filter((item) => item.endsWith(`::${key}`)).map((item) => item.split('::')[0]) : [id]
    const valid = targets.filter((lineId) => canEdit(data.lines.find((line) => line.id === lineId)!, key))
    if (!valid.length) return
    setUndo((before) => [...before, drafts].slice(-100))
    setDrafts((before) => {
      const next = { ...before }
      for (const lineId of valid) next[lineId] = { ...next[lineId], [key]: value }
      return next
    })
    setEditing(null)
  }
  const begin = (line: StdLine, key: EditKey, typed = '') => {
    if (!canEdit(line, key)) return
    setEditing(`${line.id}::${key}`)
    setEditValue(typed || fieldValue(line, key, drafts))
  }
  const save = async () => {
    setError('')
    if (reasonRequired && !reason.trim()) { setError('Enter one reason for the corrected values.'); return }
    if (pending.some((row) => Object.entries(row.changes).some(([key, value]) => (key === 'inStock' || key === 'reqQtyPerMachine') && !String(value).trim()))) { setError('Enter a whole number for every quantity and stock correction.'); return }
    const rows = pending.map(({ line, changes }) => ({
      id: line.id, revision: line.revision,
      changes: Object.fromEntries(Object.entries(changes).flatMap(([key, value]) => key === 'purchaseUserId' ? [['purchaseUserId', String(value).split(':')[1]], ['purchaseRoute', String(value).split(':')[0]]] : [[key, key === 'inStock' || key === 'reqQtyPerMachine' ? Number(value) : value]])),
    }))
    if (rows.some((row) => Object.entries(row.changes).some(([key, value]) => key === 'inStock' || key === 'reqQtyPerMachine' ? !Number.isSafeInteger(value) || Number(value) < 0 : key !== 'description' && !isLabelKey(key) && !String(value).trim()))) { setError('Check required text and nonnegative whole-number quantities before saving.'); return }
    const okay = await onAction(() => stdAction(`orders/${code}/lines/batch`, 'POST', { rows, reason: reason.trim() }), 'STD sheet changes saved.')
    if (okay) { setDrafts({}); setUndo([]); setSelected([]); setReview(false); setReason('') }
  }
  const doApprove = async () => {
    if (!approving) return
    const okay = await onAction(() => stdAction(`lines/${approving.id}/approve`, 'POST', { revision: approving.revision }), 'STD order quantity approved.')
    if (okay) setApproving(null)
  }
  const displayed = (line: StdLine, key: EditKey) => key === 'purchaseUserId' ? (() => { const account = accounts.find((item) => accountValue(item) === fieldValue(line, key, drafts)); return account ? `${account.name} · ${account.purchaseRoute === 'major' ? 'Major' : 'Minor'}` : line.assigneeName ? `${line.assigneeName} · ${line.purchaseRoute === 'minor' ? 'Minor' : 'Major'}` : '—' })() : fieldValue(line, key, drafts)
  const editHead = (key: EditKey, label: string, pin?: 'short' | 'model' | 'description') => <th className={`${tw(`sheet-head ${key === 'inStock' || key === 'reqQtyPerMachine' ? 'number-col' : ''}`)} ${pin ? tw(`std-main-pin-${pin} sticky-head`) : ''}`} title={`Select this page's ${label} cells`} onClick={() => selectColumn(key)}>{label}</th>
  const toolbar = <div className="flex flex-wrap items-center gap-2">
    {!!cells && <><span className="text-xs font-semibold text-accent">{cells} unsaved</span><button type="button" className={tw('button button-secondary toolbar-button')} disabled={!undo.length} onClick={() => { setDrafts(undo.at(-1) ?? {}); setUndo(undo.slice(0, -1)) }}>Undo</button><button type="button" className={tw('button button-secondary toolbar-button')} onClick={() => { setDrafts({}); setUndo([]) }}>Discard</button><button type="button" className={tw('button button-primary toolbar-button')} onClick={() => setReview(true)}><Save size={15} /> Save ({cells})</button></>}
    <button type="button" className={tw('button button-secondary toolbar-button')} onClick={() => setHistory(!history)} aria-pressed={history}><History size={15} /> History</button>
    <button type="button" className={tw('button button-secondary toolbar-button')} disabled={!active || !!cells} onClick={() => setAdding(true)}><Plus size={15} /> Add part</button>
    <label className={`${tw('button button-primary toolbar-button')} cursor-pointer`}><UploadCloud size={15} /> Upload BOP LIST<input type="file" accept=".xlsx" className={tw('sr-only')} disabled={busy || !active || !!cells} onChange={(event) => { onUpload(event.target.files?.[0]); event.target.value = '' }} /></label>
    <a className={tw('button button-secondary toolbar-button')} href={`/api/std/orders/${encodeURIComponent(code)}/template`}><FileDown size={15} /> Numbered list</a>
  </div>
  return <>
    <div className={tw('stat-grid')}>
      <StatCard icon={<ShoppingCart size={19} />} label="Pending orders" value={data.lines.filter(stdPending).length} detail={`${data.lines.filter((line) => stdStatus(line) === 'Awaiting approval').length} awaiting approval · ${data.lines.filter((line) => stdStatus(line) === 'Awaiting routing').length} awaiting routing`} tone="amber" />
      <StatCard icon={<ClipboardCheck size={19} />} label="Awaiting approval" value={data.lines.filter((line) => stdStatus(line) === 'Awaiting approval').length} detail="Calculated order quantities" tone="amber" />
      <StatCard icon={<ShoppingCart size={19} />} label="Awaiting routing" value={data.lines.filter((line) => stdStatus(line) === 'Awaiting routing').length} detail="Assign a Purchase Person" tone="purple" />
      <StatCard icon={<PackageCheck size={19} />} label="Received" value={data.lines.filter((line) => line.orderQty > 0 && line.receivedQty >= line.orderQty).length} detail="Full quantity arrived" tone="green" />
    </div>
    <section className={tw('surface table-surface')} aria-label="STD main sheet">
      {accountsLoaded && !accounts.length && <p role="status" className="m-0 border-b border-line bg-warning-soft px-4 py-3 text-sm text-warning-ink">No active Purchase account is available. Ask a Developer to create one before assigning STD parts.</p>}
      <ListHeader title="STD main sheet" count={data.lines.length} search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, assembly or person" />} filters={filters}
        download={{ name: `STD parts ${code}`, blocked: cells ? 'Save or discard your changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        actions={toolbar} meta={<span><b>{visible.length}</b> of {data.lines.length} parts · {data.order.status}{selected.length ? ` · ${selected.length} cell${selected.length === 1 ? '' : 's'} selected` : ''}</span>} />
      <PersistentMessage scope={`std-${code}-sheet-error`} text={error} onDismiss={() => setError('')} className="px-4 pb-2 text-sm text-danger-ink" />
      <ScrollableTable><table className={`${tw('data-table')} min-w-[2070px] [&_td]:!h-[44px] [&_td]:!px-2.5 [&_th]:!h-[34px] [&_th]:!px-2.5`}>
        <thead><tr><th className={tw('std-pin-part')}>Part no.</th>{editHead('shortForm', 'Label No.', 'short')}{editHead('description', 'Description', 'description')}{editHead('modelNo', 'Model no.', 'model')}{editHead('reqQtyPerMachine', 'REQ QTY/MC')}{editHead('make', 'Make')}{editHead('inStock', 'IN STOCK')}<th className={tw('number-col')}>ORDER QTY</th><th>Assembly name</th>{editHead('remarks', 'Remarks')}{editHead('category', 'Category')}{editHead('purchaseUserId', 'Purchase Person')}<th>APPROVED BY</th><th>ORDER</th><th>ORDER DATE</th><th>EXPECTED DATE</th><th>RECEIVED DATE / INSTOCK CHECK DATE</th><th>DELAY DAYS</th><th>PRICE PER UNIT(RS.)</th><th data-export="skip">Action</th></tr></thead>
        <tbody>{paging.rows.map((line, index) => {
          const completed = line.orderQty > 0 && line.receivedQty >= line.orderQty ? [...line.receipts ?? []].map((receipt) => receipt.receivedAt).sort().at(-1) : undefined
          const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
          const orderQty = Math.max(Number(fieldValue(line, 'reqQtyPerMachine', drafts)) * data.order.machineCount - Number(fieldValue(line, 'inStock', drafts)), 0)
          const cell = (key: EditKey) => <StdCell key={key} line={line} keyName={key} value={displayed(line, key)} mobileDescription={key === 'modelNo' ? fieldValue(line, 'description', drafts) : undefined} raw={fieldValue(line, key, drafts)} pending={drafts[line.id]?.[key] !== undefined && drafts[line.id]?.[key] !== savedValue(line, key)} selected={selected.includes(`${line.id}::${key}`)} allowed={canEdit(line, key)} unavailableReason={key === 'purchaseUserId' ? purchaseLockReason(line) : undefined} editing={editing === `${line.id}::${key}`} editValue={editValue} setEditValue={setEditValue} begin={() => begin(line, key)} mark={(event) => mark(line.id, key, event)} extend={() => extend(line.id, key)} commit={(value) => apply(line.id, key, value)} cancel={() => setEditing(null)} accounts={accounts} />
          return <Fragment key={line.id}>
            {(index === 0 || paging.rows[index - 1].part.assemblyName !== line.part.assemblyName) && <tr className={tw('assembly-group-row')}><td colSpan={20}><span className={tw('group-row-label')}><strong>{line.part.assemblyName}</strong><span>{paging.rows.filter((item) => item.part.assemblyName === line.part.assemblyName).length} parts on this page</span></span></td></tr>}
            <tr className={tw('part-row')}>
            <td className={tw('std-pin-part')}><span className={tw('part-code')}>{line.part.partNo}</span></td>
            {cell('shortForm')}{cell('description')}{cell('modelNo')}{cell('reqQtyPerMachine')}{cell('make')}{cell('inStock')}
            <td className={tw('number-col')} title="Required per machine × machines − in stock">{Number.isFinite(orderQty) ? number(orderQty) : '—'}</td><td>{line.part.assemblyName}</td>{cell('remarks')}{cell('category')}{cell('purchaseUserId')}<td>{drafts[line.id]?.reqQtyPerMachine || drafts[line.id]?.inStock ? 'Approval resets on save' : line.approvedBy ? <span title={line.approvalSource === 'workbook' ? 'Approved in uploaded BOP LIST' : undefined}>{line.approvedBy}</span> : !line.approvedAt && !line.poSentAt ? <button type="button" className={tw('button button-secondary toolbar-button')} disabled={!active || busy || !!cells} onClick={() => setApproving(line)} aria-label={`Approve ${line.part.partNo}`} data-export="skip"><Check size={14} /> Approve</button> : '—'}</td>
            <td><StatusBadge tone={tone(line)}>{line.poNumber ? `${line.poNumber} · ` : ''}{stdStatus(line)}</StatusBadge></td><td>{showDateTime(line.poSentAt)}</td><td>{showDateTime(line.revisedExpectedAt ?? line.expectedAt)}</td>
            <td>{line.orderQty === 0 ? showDateTime(line.approvedAt) : completed ? showDateTime(completed) : line.receivedQty ? `${line.receivedQty}/${line.orderQty} received` : '—'}</td>
            <td><StdDelayBadge days={stdDelay(line)} /></td><td>{quote?.price || '—'}</td>
            <td data-export="skip"><div className="flex items-center gap-1"><span><button type="button" className={tw('table-action')} disabled={!active || !!cells} aria-label={`Edit ${line.part.partNo}`} title={line.poSentAt || line.purchaseRoute === 'minor' && line.receipts?.length ? 'Edit Label No. and Remarks' : 'Edit part'} onClick={() => setEditingPart(line)}><Pencil size={14} /></button></span><span title={line.poSentAt || line.purchaseRoute === 'minor' && line.receipts?.length ? 'Received or PO sent: this part cannot be deleted' : undefined}><button type="button" className={tw('table-action')} disabled={!active || !!line.poSentAt || line.purchaseRoute === 'minor' && !!line.receipts?.length || !!cells} aria-label={`Delete ${line.part.partNo}`} title={line.poSentAt || line.purchaseRoute === 'minor' && line.receipts?.length ? undefined : 'Delete from this order'} onClick={() => setDeleting(line)}><Trash2 size={14} /></button></span></div></td>
          </tr></Fragment>
        })}</tbody>
      </table>{!visible.length && <div className={tw('empty-table')}>No STD parts match.</div>}</ScrollableTable>
      <Pagination {...paging} />
    </section>
    {history && <section className={`${tw('surface')} mt-4 p-4`} aria-label="STD sheet history"><div className="flex justify-between"><h2 className="font-bold">Sheet history</h2><button type="button" className={tw('icon-button')} aria-label="Close history" onClick={() => setHistory(false)}><X size={17} /></button></div><ul className="mt-3 max-h-72 space-y-2 overflow-y-auto text-xs text-muted">{data.events.slice(0, 100).map((event) => <li key={event.id}>{showDateTime(event.at)} · {event.actor} · {event.reason ?? event.changes.map((change) => change.field).join(', ')}</li>)}</ul></section>}
    {review && <StdDialog title="Review STD changes" onClose={() => setReview(false)} busy={busy}><p className="text-sm text-muted">{cells} cells in {pending.length} parts will be saved together.</p><ul className="my-3 max-h-60 overflow-y-auto text-xs">{pending.map(({ line, changes }) => <li key={line.id} className="border-b border-line py-2"><b>{line.part.partNo}</b> · {Object.entries(changes).map(([key, value]) => `${editable.find((item) => item.key === key)?.label}: ${key === 'purchaseUserId' ? (() => { const account = accounts.find((item) => accountValue(item) === value); return account ? `${account.name} · ${account.purchaseRoute === 'major' ? 'Major' : 'Minor'}` : value })() : value}`).join(' · ')}</li>)}</ul>{pending.some((row) => Object.keys(row.changes).some((key) => key !== 'purchaseUserId' && !isLabelKey(key))) && <label className="grid gap-1 text-sm">{reasonRequired ? 'Reason for corrections' : 'Reason for stock correction (optional)'}<textarea className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} rows={2} /></label>}<div className="mt-4 flex justify-end gap-2"><button type="button" className={tw('button button-secondary')} onClick={() => setReview(false)}>Keep editing</button><button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => void save()}>Save changes</button></div></StdDialog>}
    {approving && <StdDialog title={`Approve ${approving.part.partNo}`} description="Verify this part's calculated order quantity before routing it to Purchase." onClose={() => setApproving(null)} busy={busy}><div className="grid gap-3 text-sm"><p className="m-0 font-semibold">{approving.part.description || approving.part.modelNo || approving.part.partNo}</p><p className="m-0 rounded-xl bg-surface-soft p-4">{approving.reqQtyPerMachine} required per machine × {data.order.machineCount} machines − {approving.inStock} in stock = <strong>{approving.orderQty} to order</strong></p></div><div className="flex justify-end gap-2"><button type="button" className={tw('button button-secondary')} onClick={() => setApproving(null)}>Cancel</button><button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => void doApprove()}>Approve part</button></div></StdDialog>}
    {adding && <AddStdPart code={code} busy={busy} onClose={() => setAdding(false)} onCreated={(description) => setSearch(description)} onAction={onAction} />}
    {editingPart && <EditStdPart code={code} line={editingPart} busy={busy} onClose={() => setEditingPart(null)} onAction={onAction} />}
    {deleting && <DeleteStdPart line={deleting} busy={busy} onClose={() => setDeleting(null)} onAction={onAction} />}
  </>
}

function StdCell({ line, keyName, value, mobileDescription, raw, pending, selected, allowed, unavailableReason, editing, editValue, setEditValue, begin, mark, extend, commit, cancel, accounts }: {
  line: StdLine; keyName: EditKey; value: string; raw: string; pending: boolean; selected: boolean; allowed: boolean; unavailableReason?: string | null; editing: boolean
  mobileDescription?: string
  editValue: string; setEditValue: (value: string) => void; begin: () => void; mark: (event: MouseEvent) => void; extend: () => void; commit: (value: string) => void; cancel: () => void; accounts: Account[]
}) {
  const cell = useRef<HTMLTableCellElement>(null)
  const options = keyName === 'category' ? ['MECH', 'ELEC', 'PNEU'].map((value) => ({ value, label: value })) : keyName === 'purchaseUserId' ? accounts.filter((account) => !line.poSentAt || account.purchaseRoute === 'major').map((account) => ({ value: accountValue(account), label: `${account.purchaseRoute === 'major' ? 'Major' : 'Minor'} · ${account.name} · ${account.loginId}` })) : []
  return <td ref={cell} className={`${allowed ? tw('sheet-cell') : ''} ${pending ? tw('cell-pending') : ''} ${selected ? tw('cell-selected') : ''} ${keyName === 'reqQtyPerMachine' || keyName === 'inStock' ? tw('number-col') : ''} ${keyName === 'shortForm' ? tw('std-main-pin-short sticky-body') : keyName === 'modelNo' ? tw('std-main-pin-model sticky-body') : keyName === 'description' ? tw('std-main-pin-description sticky-body') : ''}`} title={allowed ? 'Double-click to edit' : unavailableReason ?? undefined}
    tabIndex={allowed ? 0 : undefined} onMouseDown={(event) => { if (allowed && event.button === 0) { event.preventDefault(); mark(event) } }} onMouseEnter={extend} onDoubleClick={() => begin()} onKeyDown={(event) => { if (!allowed || editing) return; if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); begin() } }}>
    {editing && keyName !== 'category' && keyName !== 'purchaseUserId'
      ? <input autoFocus className={tw('cell-editor')} type={keyName === 'inStock' || keyName === 'reqQtyPerMachine' ? 'number' : 'text'} min={0} step={1} value={editValue} aria-label={`${keyName} for ${line.part.partNo}`} onChange={(event) => setEditValue(event.target.value)} onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onBlur={() => commit(editValue)} onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); cancel() } else if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); commit(editValue) } }} />
      : keyName === 'category' ? <StatusBadge tone={categoryTone(value)}>{value || '—'}</StatusBadge> : keyName === 'modelNo' || keyName === 'description' || isLabelKey(keyName) ? <StdTruncatedText text={value} kind={keyName === 'shortForm' ? 'short' : keyName === 'remarks' ? 'remarks' : keyName === 'modelNo' ? 'model' : 'description'} /> : value || '—'}
    {keyName === 'modelNo' && mobileDescription !== undefined && <span data-export="skip" className="hidden max-[900px]:block"><StdTruncatedText text={mobileDescription} kind="description-compact" /></span>}
    {editing && options.length > 0 && <DropdownMenu anchor={cell.current} label={`${keyName} for ${line.part.partNo}`} value={raw} options={options} onSelect={commit} onClose={cancel} />}
  </td>
}

function StdDialog({ title, description, children, onClose, busy }: { title: string; description?: string; children: React.ReactNode; onClose: () => void; busy: boolean }) {
  const modal = useModal(onClose, busy)
  return <dialog {...modal} aria-label={title} className={`${dialogClass} max-w-[680px] !p-0`}>
    <header className="flex items-start justify-between gap-4 border-b border-line-soft bg-surface-soft px-5 py-5 sm:px-7 sm:py-6"><div><p className="m-0 text-[11px] font-bold uppercase tracking-[.14em] text-accent">Electrical Head / STD</p><h2 className="mt-1.5 text-xl font-bold tracking-tight sm:text-2xl">{title}</h2>{description && <p className="mt-2 max-w-prose text-sm leading-relaxed text-muted">{description}</p>}</div><button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <div className="grid gap-5 px-5 py-6 sm:px-7 sm:py-7 [&>div:last-child]:border-t [&>div:last-child]:border-line-soft [&>div:last-child]:pt-5">{children}</div>
  </dialog>
}

function AddStdPart({ code, busy, onClose, onCreated, onAction }: { code: string; busy: boolean; onClose: () => void; onCreated: (description: string) => void; onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [values, setValues] = useState({ assemblyName: '', category: 'ELEC', description: '', modelNo: '', make: '', shortForm: '', remarks: '', reqQtyPerMachine: '1', inStock: '0' })
  const [error, setError] = useState('')
  const set = (key: keyof typeof values, value: string) => setValues((before) => ({ ...before, [key]: value }))
  const submit = async () => {
    if (!values.assemblyName.trim() || !values.modelNo.trim() || !values.make.trim() || !values.reqQtyPerMachine.trim() || !values.inStock.trim() || !Number.isSafeInteger(Number(values.reqQtyPerMachine)) || Number(values.reqQtyPerMachine) < 0 || !Number.isSafeInteger(Number(values.inStock)) || Number(values.inStock) < 0) { setError('Complete required fields with nonnegative whole-number quantities.'); return }
    const okay = await onAction(() => stdAction(`orders/${code}/lines`, 'POST', { ...values, reqQtyPerMachine: Number(values.reqQtyPerMachine), inStock: Number(values.inStock) }), 'STD part added.')
    if (okay) { onCreated(values.description); onClose() }
  }
  return <StdDialog title="Add STD part" description="Create a new standard part on this machine order." onClose={onClose} busy={busy}>
    <div className="grid gap-4 sm:grid-cols-2">{(['assemblyName', 'category', 'description', 'modelNo', 'make', 'reqQtyPerMachine', 'inStock'] as const).map((key) => <label key={key} className="grid gap-1.5 text-xs font-bold text-ink-soft">{({ assemblyName: 'Assembly name', category: 'Category', description: 'Description', modelNo: 'Model no.', make: 'Make', reqQtyPerMachine: 'REQ QTY/MC', inStock: 'IN STOCK' })[key]}{key === 'description' && <span className="font-normal text-muted">Optional</span>}{key === 'reqQtyPerMachine' && <span className="font-normal text-muted">0 allowed</span>}{key === 'category' ? <select className={fieldClass} value={values[key]} onChange={(event) => set(key, event.target.value)}><option>MECH</option><option>ELEC</option><option>PNEU</option></select> : <input className={fieldClass} type={key === 'reqQtyPerMachine' || key === 'inStock' ? 'number' : 'text'} min={key === 'reqQtyPerMachine' || key === 'inStock' ? 0 : undefined} step={key === 'reqQtyPerMachine' || key === 'inStock' ? 1 : undefined} value={values[key]} onChange={(event) => set(key, event.target.value)} />}</label>)}</div>
    <div className="grid gap-4 sm:grid-cols-2"><label className="grid gap-1.5 text-xs font-bold text-ink-soft">Label No. <span className="font-normal text-muted">Optional label</span><input className={fieldClass} value={values.shortForm} onChange={(event) => set('shortForm', event.target.value)} /></label><label className="grid gap-1.5 text-xs font-bold text-ink-soft sm:col-span-2">Remarks <span className="font-normal text-muted">Optional note</span><textarea className={fieldClass} rows={3} value={values.remarks} onChange={(event) => set('remarks', event.target.value)} /></label></div>
    <PersistentMessage scope={`std-add-${code}-error`} text={error} onDismiss={() => setError('')} className="text-sm text-danger-ink" /><div className="flex justify-end gap-2 border-t border-line-soft pt-5"><button type="button" className={tw('button button-secondary')} onClick={onClose}>Cancel</button><button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => void submit()}>Add part</button></div>
  </StdDialog>
}

function EditStdPart({ code, line, busy, onClose, onAction }: { code: string; line: StdLine; busy: boolean; onClose: () => void; onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [values, setValues] = useState({ category: line.part.category, description: line.part.description, modelNo: line.part.modelNo, make: line.part.make, shortForm: line.part.shortForm ?? '', remarks: line.part.remarks ?? '', reqQtyPerMachine: String(line.reqQtyPerMachine), inStock: String(line.inStock) })
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const set = (key: keyof typeof values, value: string) => setValues((before) => ({ ...before, [key]: value }))
  const submit = async () => {
    const changes = Object.fromEntries((Object.keys(values) as (keyof typeof values)[]).filter((key) => values[key] !== savedValue(line, key)).map((key) => [key, key === 'reqQtyPerMachine' || key === 'inStock' ? Number(values[key]) : values[key]]))
    if (!Object.keys(changes).length) { setError('No part details changed.'); return }
    if ((Object.keys(changes).some((key) => key !== 'inStock' && !isLabelKey(key)) && !reason.trim()) || !values.modelNo.trim() || !values.make.trim() || !values.reqQtyPerMachine.trim() || !values.inStock.trim() || !Number.isSafeInteger(Number(values.reqQtyPerMachine)) || Number(values.reqQtyPerMachine) < 0 || !Number.isSafeInteger(Number(values.inStock)) || Number(values.inStock) < 0) { setError('Check the required reason, fields and nonnegative whole-number quantities.'); return }
    const okay = await onAction(() => stdAction(`orders/${code}/lines/batch`, 'POST', { rows: [{ id: line.id, revision: line.revision, changes }], reason }), 'STD part updated.')
    if (okay) onClose()
  }
  return <StdDialog title={`Edit ${line.part.partNo}`} description={line.poSentAt || line.purchaseRoute === 'minor' && line.receipts?.length ? 'Only Label No. and Remarks can change after a PO or Minor receipt.' : 'Assembly and part number stay fixed. Catalogue details are shared by orders of this model.'} onClose={onClose} busy={busy}>
    {!line.poSentAt && !(line.purchaseRoute === 'minor' && line.receipts?.length) && <div className="grid gap-4 sm:grid-cols-2">{(['category', 'description', 'modelNo', 'make', 'reqQtyPerMachine', 'inStock'] as const).map((key) => <label key={key} className="grid gap-1.5 text-xs font-bold text-ink-soft">{({ category: 'Category', description: 'Description', modelNo: 'Model no.', make: 'Make', reqQtyPerMachine: 'REQ QTY/MC', inStock: 'IN STOCK' })[key]}{key === 'description' && <span className="font-normal text-muted">Optional</span>}{key === 'reqQtyPerMachine' && <span className="font-normal text-muted">0 allowed</span>}{key === 'category' ? <select className={fieldClass} value={values[key]} onChange={(event) => set(key, event.target.value)}><option>MECH</option><option>ELEC</option><option>PNEU</option></select> : <input className={fieldClass} type={key === 'reqQtyPerMachine' || key === 'inStock' ? 'number' : 'text'} min={key === 'reqQtyPerMachine' || key === 'inStock' ? 0 : undefined} step={key === 'reqQtyPerMachine' || key === 'inStock' ? 1 : undefined} value={values[key]} onChange={(event) => set(key, event.target.value)} />}</label>)}</div>}
    <div className="grid gap-4 sm:grid-cols-2"><label className="grid gap-1.5 text-xs font-bold text-ink-soft">Label No. <span className="font-normal text-muted">Optional label</span><input className={fieldClass} value={values.shortForm} onChange={(event) => set('shortForm', event.target.value)} /></label><label className="grid gap-1.5 text-xs font-bold text-ink-soft sm:col-span-2">Remarks <span className="font-normal text-muted">Optional note</span><textarea className={fieldClass} rows={3} value={values.remarks} onChange={(event) => set('remarks', event.target.value)} /></label></div>
    {!line.poSentAt && <label className="grid gap-1.5 text-xs font-bold text-ink-soft">Reason for correction <span className="font-normal text-muted">(optional for stock, Label No. and Remarks only)</span><input className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
    <PersistentMessage scope={`std-edit-${line.id}-error`} text={error} onDismiss={() => setError('')} className="text-sm text-danger-ink" /><div className="flex justify-end gap-2 border-t border-line-soft pt-5"><button type="button" className={tw('button button-secondary')} onClick={onClose}>Cancel</button><button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => void submit()}>Save part</button></div>
  </StdDialog>
}

function DeleteStdPart({ line, busy, onClose, onAction }: { line: StdLine; busy: boolean; onClose: () => void; onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [reason, setReason] = useState('')
  return <StdDialog title={`Delete ${line.part.partNo} from this order`} onClose={onClose} busy={busy}><p className="text-sm text-muted">The part number and audit history remain available. A later numbered import can restore this order row.</p><label className="mt-3 grid gap-1 text-xs font-semibold text-muted">Reason<input className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} /></label><div className="mt-4 flex justify-end gap-2"><button type="button" className={tw('button button-secondary')} onClick={onClose}>Cancel</button><button type="button" className={tw('button button-primary')} disabled={busy || !reason.trim()} onClick={() => void onAction(() => stdAction(`lines/${line.id}`, 'DELETE', { revision: line.revision, reason }), 'STD part deleted from this order.').then((okay) => { if (okay) onClose() })}>Delete part</button></div></StdDialog>
}
