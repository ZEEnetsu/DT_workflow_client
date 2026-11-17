import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Check, ClipboardCheck, FileDown, History, MoreHorizontal, PackageCheck, Pencil, Plus, Save, ShoppingCart, Trash2, UploadCloud, X } from 'lucide-react'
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

type Account = { id: string; name: string; loginId: string }
type EditKey = 'category' | 'description' | 'modelNo' | 'make' | 'reqQtyPerMachine' | 'inStock' | 'purchaseUserId'
type Drafts = Record<string, Partial<Record<EditKey, string>>>
const editable: { key: EditKey; label: string; kind: 'text' | 'number' | 'select' }[] = [
  { key: 'category', label: 'MECH/ELEC/PNEU', kind: 'select' },
  { key: 'description', label: 'Description', kind: 'text' },
  { key: 'modelNo', label: 'Model no.', kind: 'text' },
  { key: 'make', label: 'Make', kind: 'text' },
  { key: 'reqQtyPerMachine', label: 'REQ QTY/MC', kind: 'number' },
  { key: 'inStock', label: 'IN STOCK', kind: 'number' },
  { key: 'purchaseUserId', label: 'RESPONSIBLE PERSON', kind: 'select' },
]
const fields: FilterField<StdLine>[] = [
  { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
  { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
  { key: 'status', label: 'Status', values: (line) => status(line) },
  { key: 'person', label: 'Purchase person', values: (line) => line.assigneeName ?? '' },
]
const fieldClass = 'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink'
const number = (value: number) => value.toLocaleString('en-IN')
const status = (line: StdLine) => line.poSentAt ? line.receivedQty >= line.orderQty ? 'Received' : 'Ordered' : line.orderQty === 0 ? 'In stock' : line.chosenVendorCode ? 'Ready for PO' : line.approvedAt ? line.assigneeId ? 'Assigned' : 'Awaiting routing' : 'Awaiting approval'
const tone = (line: StdLine) => line.receivedQty >= line.orderQty && line.poSentAt || line.orderQty === 0 ? 'green' : line.poSentAt ? 'blue' : !line.approvedAt ? 'amber' : 'purple'
const savedValue = (line: StdLine, key: EditKey) => key === 'purchaseUserId' ? line.assigneeId ?? '' : key === 'reqQtyPerMachine' || key === 'inStock' ? String(line[key]) : line.part[key]
const fieldValue = (line: StdLine, key: EditKey, drafts: Drafts) => drafts[line.id]?.[key] ?? savedValue(line, key)

export function StdSheet({ data, head, accounts, selectedId, onOpen, onUpload, busy, onAction }: {
  data: StdView; head: boolean; accounts: Account[]; selectedId: string | null; onOpen: (id: string | null) => void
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
  const [approve, setApprove] = useState(false)
  const [adding, setAdding] = useState(false)
  const [editingPart, setEditingPart] = useState<StdLine | null>(null)
  const [deleting, setDeleting] = useState<StdLine | null>(null)
  const [history, setHistory] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const searched = data.lines.filter((line) => `${line.part.partNo} ${line.part.assemblyName} ${line.part.category} ${line.part.description} ${line.part.modelNo} ${line.part.make} ${line.assigneeName ?? ''}`.toLowerCase().includes(search.toLowerCase().trim()))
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
  const active = data.order.status === 'Active'
  const canEdit = (line: StdLine, key: EditKey) => head && active && (!line.poSentAt || key === 'purchaseUserId' && !accounts.some((account) => account.id === line.assigneeId)) && (key !== 'purchaseUserId' || (!!line.approvedAt || !!line.poSentAt) && !Object.keys(drafts[line.id] ?? {}).some((field) => field !== 'purchaseUserId'))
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
    const corrected = pending.some((row) => Object.keys(row.changes).some((key) => key !== 'purchaseUserId'))
    if (corrected && !reason.trim()) { setError('Enter one reason for the corrected values.'); return }
    if (pending.some((row) => Object.entries(row.changes).some(([key, value]) => (key === 'inStock' || key === 'reqQtyPerMachine') && !String(value).trim()))) { setError('Enter a whole number for every quantity and stock correction.'); return }
    const rows = pending.map(({ line, changes }) => ({
      id: line.id, revision: line.revision,
      changes: Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, key === 'inStock' || key === 'reqQtyPerMachine' ? Number(value) : value])),
    }))
    if (rows.some((row) => Object.entries(row.changes).some(([key, value]) => key === 'inStock' || key === 'reqQtyPerMachine' ? !Number.isSafeInteger(value) || Number(value) < (key === 'inStock' ? 0 : 1) : !String(value).trim()))) { setError('Check required text and whole-number quantities before saving.'); return }
    const okay = await onAction(() => stdAction(`orders/${code}/lines/batch`, 'POST', { rows, reason: reason.trim() }), 'STD sheet changes saved.')
    if (okay) { setDrafts({}); setUndo([]); setSelected([]); setReview(false); setReason('') }
  }
  const approveRows = visible.filter((line) => !line.approvedAt && !line.poSentAt && !drafts[line.id])
  const approveSelected = selected.length ? approveRows.filter((line) => selected.some((key) => key.startsWith(`${line.id}::`))) : approveRows
  const doApprove = async () => {
    const okay = await onAction(() => stdAction(`orders/${code}/lines/approve-batch`, 'POST', { rows: approveSelected.map((line) => ({ id: line.id, revision: line.revision })) }), 'STD order quantities approved.')
    if (okay) { setApprove(false); setSelected([]) }
  }
  const displayed = (line: StdLine, key: EditKey) => key === 'purchaseUserId' ? accounts.find((account) => account.id === fieldValue(line, key, drafts))?.name ?? line.assigneeName ?? '—' : fieldValue(line, key, drafts)
  const editHead = (key: EditKey, label: string) => <th className={tw(`sheet-head ${key === 'inStock' || key === 'reqQtyPerMachine' ? 'number-col' : ''}`)} title={head ? `Select this page's ${label} cells` : undefined} onClick={head ? () => selectColumn(key) : undefined}>{label}</th>
  const toolbar = head ? <div className="flex flex-wrap items-center gap-2">
    {!!cells && <><span className="text-xs font-semibold text-accent">{cells} unsaved</span><button type="button" className={tw('button button-secondary toolbar-button')} disabled={!undo.length} onClick={() => { setDrafts(undo.at(-1) ?? {}); setUndo(undo.slice(0, -1)) }}>Undo</button><button type="button" className={tw('button button-secondary toolbar-button')} onClick={() => { setDrafts({}); setUndo([]) }}>Discard</button><button type="button" className={tw('button button-primary toolbar-button')} onClick={() => setReview(true)}><Save size={15} /> Save ({cells})</button></>}
    <button type="button" className={tw('button button-secondary toolbar-button')} disabled={!active || !approveSelected.length || !!cells} onClick={() => setApprove(true)}><Check size={15} /> Approve {approveSelected.length || ''}</button>
    <button type="button" className={tw('button button-secondary toolbar-button')} onClick={() => setHistory(!history)} aria-pressed={history}><History size={15} /> History</button>
    <button type="button" className={tw('button button-secondary toolbar-button')} disabled={!active || !!cells} onClick={() => setAdding(true)}><Plus size={15} /> Add part</button>
    <label className={`${tw('button button-primary toolbar-button')} cursor-pointer`}><UploadCloud size={15} /> Upload BOP LIST<input type="file" accept=".xlsx" className={tw('sr-only')} disabled={busy || !active || !!cells} onChange={(event) => { onUpload(event.target.files?.[0]); event.target.value = '' }} /></label>
    <a className={tw('button button-secondary toolbar-button')} href={`/api/std/orders/${encodeURIComponent(code)}/template`}><FileDown size={15} /> Numbered list</a>
  </div> : null
  return <>
    <div className={tw('stat-grid')}>
      <StatCard icon={<UploadCloud size={19} />} label={head ? 'STD list' : 'Assigned parts'} value={head ? data.order.imported ? 'Uploaded' : 'Needed' : data.lines.length} detail={head ? data.order.imported ? 'BOP import completed' : 'Upload the BOP LIST' : 'Routed to your account'} tone={data.order.imported ? 'green' : 'amber'} />
      <StatCard icon={<ClipboardCheck size={19} />} label={head ? 'Awaiting approval' : 'Ready to source'} value={head ? data.lines.filter((line) => !line.approvedAt).length : data.lines.filter((line) => !!line.approvedAt && !line.poSentAt && line.orderQty > 0).length} detail="Calculated order quantities" tone="amber" />
      <StatCard icon={<ShoppingCart size={19} />} label={head ? 'Awaiting routing' : 'Ordered'} value={head ? data.lines.filter((line) => !!line.approvedAt && !line.assigneeId && line.orderQty > 0).length : data.lines.filter((line) => !!line.poSentAt).length} detail={head ? 'Assign a Purchase person' : 'Purchase orders sent'} tone="purple" />
      <StatCard icon={<PackageCheck size={19} />} label="Received" value={data.lines.filter((line) => !!line.poSentAt && line.receivedQty >= line.orderQty).length} detail="Full quantity arrived" tone="green" />
    </div>
    <section className={tw('surface table-surface')} aria-label="STD main sheet">
      <ListHeader title="STD main sheet" count={data.lines.length} search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, assembly or person" />} filters={filters}
        download={{ name: `STD parts ${code}`, blocked: cells ? 'Save or discard your changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        actions={toolbar} meta={<span><b>{visible.length}</b> of {data.lines.length} parts · {data.order.status}{selected.length ? ` · ${selected.length} cells selected` : ''}</span>} />
      {error && <p className="px-4 pb-2 text-sm text-danger-ink" role="alert">{error}</p>}
      <ScrollableTable><table className={`${tw('data-table')} min-w-[1740px] [&_td]:!h-[44px] [&_td]:!px-2.5 [&_th]:!h-[34px] [&_th]:!px-2.5`}>
        <thead><tr><th className={tw('sticky-col sticky-head')}>Part no.</th>{editHead('modelNo', 'Model no.')}<th>Assembly name</th>{editHead('category', 'MECH/ELEC/PNEU')}{editHead('description', 'Description')}{editHead('make', 'Make')}{editHead('reqQtyPerMachine', 'REQ QTY/MC')}{editHead('inStock', 'IN STOCK')}<th className={tw('number-col')}>ORDER QTY</th><th>APPROVED BY</th><th>ORDER</th><th>ORDER DATE</th><th>EXPECTED DATE</th><th>RECEIVED DATE / INSTOCK CHECK DATE</th>{editHead('purchaseUserId', 'RESPONSIBLE PERSON')}<th>PRICE PER UNIT(RS.)</th><th data-export="skip">Action</th></tr></thead>
        <tbody>{paging.rows.map((line, index) => {
          const completed = line.orderQty > 0 && line.receivedQty >= line.orderQty ? [...line.receipts ?? []].map((receipt) => receipt.receivedAt).sort().at(-1) : undefined
          const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
          const orderQty = Math.max(Number(fieldValue(line, 'reqQtyPerMachine', drafts)) * data.order.machineCount - Number(fieldValue(line, 'inStock', drafts)), 0)
          const cell = (key: EditKey) => <StdCell key={key} line={line} keyName={key} value={displayed(line, key)} raw={fieldValue(line, key, drafts)} pending={drafts[line.id]?.[key] !== undefined && drafts[line.id]?.[key] !== savedValue(line, key)} selected={selected.includes(`${line.id}::${key}`)} allowed={canEdit(line, key)} editing={editing === `${line.id}::${key}`} editValue={editValue} setEditValue={setEditValue} begin={() => begin(line, key)} mark={(event) => mark(line.id, key, event)} extend={() => extend(line.id, key)} commit={(value) => apply(line.id, key, value)} cancel={() => setEditing(null)} accounts={accounts} />
          return <Fragment key={line.id}>
            {(index === 0 || paging.rows[index - 1].part.assemblyName !== line.part.assemblyName) && <tr className={tw('assembly-group-row')}><td colSpan={17}><span className={tw('group-row-label')}><strong>{line.part.assemblyName}</strong><span>{paging.rows.filter((item) => item.part.assemblyName === line.part.assemblyName).length} parts on this page</span></span></td></tr>}
            <tr className={tw(`part-row ${selectedId === line.id ? 'selected-row' : ''}`)}>
            <td className={tw('sticky-col sticky-body')}><span className={tw('part-code')}>{line.part.partNo}</span></td>
            {cell('modelNo')}<td>{line.part.assemblyName}</td>{cell('category')}{cell('description')}{cell('make')}{cell('reqQtyPerMachine')}{cell('inStock')}
            <td className={tw('number-col')} title="Required per machine × machines − in stock">{Number.isFinite(orderQty) ? number(orderQty) : '—'}</td><td>{drafts[line.id]?.reqQtyPerMachine || drafts[line.id]?.inStock ? 'Approval resets on save' : line.approvedBy ?? '—'}</td>
            <td><StatusBadge tone={tone(line)}>{line.poNumber ? `${line.poNumber} · ` : ''}{status(line)}</StatusBadge></td><td>{showDateTime(line.poSentAt)}</td><td>{showDateTime(line.revisedExpectedAt ?? line.expectedAt)}</td>
            <td>{line.orderQty === 0 ? showDateTime(line.approvedAt) : completed ? showDateTime(completed) : line.receivedQty ? `${line.receivedQty}/${line.orderQty} received` : '—'}</td>
            {cell('purchaseUserId')}<td>{quote?.price || '—'}</td>
            <td data-export="skip"><div className="flex items-center gap-1"><button type="button" className={tw('table-action')} aria-label={`Open ${line.part.partNo}`} title="Open part" onClick={() => onOpen(selectedId === line.id ? null : line.id)}><MoreHorizontal size={16} /></button>{head && <><button type="button" className={tw('table-action')} disabled={!canEdit(line, 'description') || !!cells} aria-label={`Edit ${line.part.partNo}`} title="Edit part" onClick={() => setEditingPart(line)}><Pencil size={14} /></button><button type="button" className={tw('table-action')} disabled={!active || !!line.poSentAt || !!cells} aria-label={`Delete ${line.part.partNo}`} title="Delete from this order" onClick={() => setDeleting(line)}><Trash2 size={14} /></button></>}</div></td>
          </tr></Fragment>
        })}</tbody>
      </table>{!visible.length && <div className={tw('empty-table')}>No STD parts match.</div>}</ScrollableTable>
      <Pagination {...paging} />
    </section>
    {history && <section className={`${tw('surface')} mt-4 p-4`} aria-label="STD sheet history"><div className="flex justify-between"><h2 className="font-bold">Sheet history</h2><button type="button" className={tw('icon-button')} aria-label="Close history" onClick={() => setHistory(false)}><X size={17} /></button></div><ul className="mt-3 max-h-72 space-y-2 overflow-y-auto text-xs text-muted">{data.events.slice(0, 100).map((event) => <li key={event.id}>{showDateTime(event.at)} · {event.actor} · {event.reason ?? event.changes.map((change) => change.field).join(', ')}</li>)}</ul></section>}
    {review && <StdDialog title="Review STD changes" onClose={() => setReview(false)} busy={busy}><p className="text-sm text-muted">{cells} cells in {pending.length} parts will be saved together.</p><ul className="my-3 max-h-60 overflow-y-auto text-xs">{pending.map(({ line, changes }) => <li key={line.id} className="border-b border-line py-2"><b>{line.part.partNo}</b> · {Object.entries(changes).map(([key, value]) => `${editable.find((item) => item.key === key)?.label}: ${key === 'purchaseUserId' ? accounts.find((account) => account.id === value)?.name ?? value : value}`).join(' · ')}</li>)}</ul>{pending.some((row) => Object.keys(row.changes).some((key) => key !== 'purchaseUserId')) && <label className="grid gap-1 text-sm">Reason for corrections<textarea className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} rows={2} /></label>}<div className="mt-4 flex justify-end gap-2"><button type="button" className={tw('button button-secondary')} onClick={() => setReview(false)}>Keep editing</button><button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => void save()}>Save changes</button></div></StdDialog>}
    {approve && <StdDialog title="Approve calculated quantities" onClose={() => setApprove(false)} busy={busy}><p className="text-sm text-muted">Verify the shortage for each part before routing it to Purchase.</p><ul className="my-3 max-h-60 overflow-y-auto text-xs">{approveSelected.map((line) => <li key={line.id} className="border-b border-line py-1">{line.part.partNo} · {line.reqQtyPerMachine} × {data.order.machineCount} − {line.inStock} = <b>{line.orderQty} to order</b></li>)}</ul><div className="flex justify-end gap-2"><button type="button" className={tw('button button-secondary')} onClick={() => setApprove(false)}>Cancel</button><button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => void doApprove()}>Approve {approveSelected.length}</button></div></StdDialog>}
    {adding && <AddStdPart code={code} busy={busy} onClose={() => setAdding(false)} onCreated={(description) => setSearch(description)} onAction={onAction} />}
    {editingPart && <EditStdPart code={code} line={editingPart} busy={busy} onClose={() => setEditingPart(null)} onAction={onAction} />}
    {deleting && <DeleteStdPart line={deleting} busy={busy} onClose={() => setDeleting(null)} onAction={onAction} />}
  </>
}

function StdCell({ line, keyName, value, raw, pending, selected, allowed, editing, editValue, setEditValue, begin, mark, extend, commit, cancel, accounts }: {
  line: StdLine; keyName: EditKey; value: string; raw: string; pending: boolean; selected: boolean; allowed: boolean; editing: boolean
  editValue: string; setEditValue: (value: string) => void; begin: () => void; mark: (event: MouseEvent) => void; extend: () => void; commit: (value: string) => void; cancel: () => void; accounts: Account[]
}) {
  const cell = useRef<HTMLTableCellElement>(null)
  const options = keyName === 'category' ? ['MECH', 'ELEC', 'PNEU'].map((value) => ({ value, label: value })) : keyName === 'purchaseUserId' ? accounts.map((account) => ({ value: account.id, label: `${account.name} · ${account.loginId}` })) : []
  return <td ref={cell} className={`${allowed ? tw('sheet-cell') : ''} ${pending ? tw('cell-pending') : ''} ${selected ? tw('cell-selected') : ''} ${keyName === 'reqQtyPerMachine' || keyName === 'inStock' ? tw('number-col') : ''}`} title={allowed ? 'Double-click to edit' : undefined}
    tabIndex={allowed ? 0 : undefined} onMouseDown={(event) => { if (allowed) { event.preventDefault(); mark(event) } }} onMouseEnter={extend} onDoubleClick={() => begin()} onKeyDown={(event) => { if (!allowed || editing) return; if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); begin() } }}>
    {editing && keyName !== 'category' && keyName !== 'purchaseUserId'
      ? <input autoFocus className={tw('cell-editor')} type={keyName === 'inStock' || keyName === 'reqQtyPerMachine' ? 'number' : 'text'} min={keyName === 'reqQtyPerMachine' ? 1 : 0} value={editValue} aria-label={`${keyName} for ${line.part.partNo}`} onChange={(event) => setEditValue(event.target.value)} onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onBlur={() => commit(editValue)} onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); cancel() } else if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); commit(editValue) } }} />
      : value || '—'}
    {editing && options.length > 0 && <DropdownMenu anchor={cell.current} label={`${keyName} for ${line.part.partNo}`} value={raw} options={options} onSelect={commit} onClose={cancel} />}
  </td>
}

function StdDialog({ title, children, onClose, busy }: { title: string; children: React.ReactNode; onClose: () => void; busy: boolean }) {
  const modal = useModal(onClose, busy)
  return <dialog {...modal} aria-label={title} className={`${dialogClass} max-w-[620px]`}><div className={tw('qr-dialog-head')}><h2>{title}</h2><button type="button" className={tw('icon-button')} aria-label="Close" onClick={onClose}><X size={18} /></button></div><div className={tw('qr-dialog-body')}>{children}</div></dialog>
}

function AddStdPart({ code, busy, onClose, onCreated, onAction }: { code: string; busy: boolean; onClose: () => void; onCreated: (description: string) => void; onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [values, setValues] = useState({ assemblyName: '', category: 'ELEC', description: '', modelNo: '', make: '', reqQtyPerMachine: '1', inStock: '0' })
  const [error, setError] = useState('')
  const set = (key: keyof typeof values, value: string) => setValues((before) => ({ ...before, [key]: value }))
  const submit = async () => {
    if (!values.assemblyName.trim() || !values.description.trim() || !values.modelNo.trim() || !values.make.trim() || !values.reqQtyPerMachine.trim() || !values.inStock.trim() || !Number.isSafeInteger(Number(values.reqQtyPerMachine)) || Number(values.reqQtyPerMachine) < 1 || !Number.isSafeInteger(Number(values.inStock)) || Number(values.inStock) < 0) { setError('Complete each field with valid whole-number quantities.'); return }
    const okay = await onAction(() => stdAction(`orders/${code}/lines`, 'POST', { ...values, reqQtyPerMachine: Number(values.reqQtyPerMachine), inStock: Number(values.inStock) }), 'STD part added.')
    if (okay) { onCreated(values.description); onClose() }
  }
  return <StdDialog title="Add STD part" onClose={onClose} busy={busy}><div className="grid gap-3 sm:grid-cols-2">{(['assemblyName', 'category', 'description', 'modelNo', 'make', 'reqQtyPerMachine', 'inStock'] as const).map((key) => <label key={key} className="grid gap-1 text-xs font-semibold text-muted">{({ assemblyName: 'Assembly name', category: 'MECH/ELEC/PNEU', description: 'Description', modelNo: 'Model no.', make: 'Make', reqQtyPerMachine: 'REQ QTY/MC', inStock: 'IN STOCK' })[key]}{key === 'category' ? <select className={fieldClass} value={values[key]} onChange={(event) => set(key, event.target.value)}><option>MECH</option><option>ELEC</option><option>PNEU</option></select> : <input className={fieldClass} type={key === 'reqQtyPerMachine' || key === 'inStock' ? 'number' : 'text'} value={values[key]} onChange={(event) => set(key, event.target.value)} />}</label>)}</div>{error && <p role="alert" className="mt-3 text-sm text-danger-ink">{error}</p>}<div className="mt-4 flex justify-end gap-2"><button type="button" className={tw('button button-secondary')} onClick={onClose}>Cancel</button><button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => void submit()}>Add part</button></div></StdDialog>
}

function EditStdPart({ code, line, busy, onClose, onAction }: { code: string; line: StdLine; busy: boolean; onClose: () => void; onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [values, setValues] = useState({ category: line.part.category, description: line.part.description, modelNo: line.part.modelNo, make: line.part.make, reqQtyPerMachine: String(line.reqQtyPerMachine), inStock: String(line.inStock) })
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const set = (key: keyof typeof values, value: string) => setValues((before) => ({ ...before, [key]: value }))
  const submit = async () => {
    const changes = Object.fromEntries((Object.keys(values) as (keyof typeof values)[]).filter((key) => values[key] !== savedValue(line, key)).map((key) => [key, key === 'reqQtyPerMachine' || key === 'inStock' ? Number(values[key]) : values[key]]))
    if (!Object.keys(changes).length) { setError('No part details changed.'); return }
    if (!reason.trim() || !values.description.trim() || !values.modelNo.trim() || !values.make.trim() || !values.reqQtyPerMachine.trim() || !values.inStock.trim() || !Number.isSafeInteger(Number(values.reqQtyPerMachine)) || Number(values.reqQtyPerMachine) < 1 || !Number.isSafeInteger(Number(values.inStock)) || Number(values.inStock) < 0) { setError('Enter a reason and check the required fields and quantities.'); return }
    const okay = await onAction(() => stdAction(`orders/${code}/lines/batch`, 'POST', { rows: [{ id: line.id, revision: line.revision, changes }], reason }), 'STD part updated.')
    if (okay) onClose()
  }
  return <StdDialog title={`Edit ${line.part.partNo}`} onClose={onClose} busy={busy}><p className="mb-3 text-xs text-muted">Assembly and part number stay fixed. Catalogue details are shared by orders of this model.</p><div className="grid gap-3 sm:grid-cols-2">{(['category', 'description', 'modelNo', 'make', 'reqQtyPerMachine', 'inStock'] as const).map((key) => <label key={key} className="grid gap-1 text-xs font-semibold text-muted">{({ category: 'MECH/ELEC/PNEU', description: 'Description', modelNo: 'Model no.', make: 'Make', reqQtyPerMachine: 'REQ QTY/MC', inStock: 'IN STOCK' })[key]}{key === 'category' ? <select className={fieldClass} value={values[key]} onChange={(event) => set(key, event.target.value)}><option>MECH</option><option>ELEC</option><option>PNEU</option></select> : <input className={fieldClass} type={key === 'reqQtyPerMachine' || key === 'inStock' ? 'number' : 'text'} value={values[key]} onChange={(event) => set(key, event.target.value)} />}</label>)}</div><label className="mt-3 grid gap-1 text-xs font-semibold text-muted">Reason for correction<input className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} /></label>{error && <p role="alert" className="mt-3 text-sm text-danger-ink">{error}</p>}<div className="mt-4 flex justify-end gap-2"><button type="button" className={tw('button button-secondary')} onClick={onClose}>Cancel</button><button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => void submit()}>Save part</button></div></StdDialog>
}

function DeleteStdPart({ line, busy, onClose, onAction }: { line: StdLine; busy: boolean; onClose: () => void; onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [reason, setReason] = useState('')
  return <StdDialog title={`Delete ${line.part.partNo} from this order`} onClose={onClose} busy={busy}><p className="text-sm text-muted">The part number and audit history remain available. A later numbered import can restore this order row.</p><label className="mt-3 grid gap-1 text-xs font-semibold text-muted">Reason<input className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} /></label><div className="mt-4 flex justify-end gap-2"><button type="button" className={tw('button button-secondary')} onClick={onClose}>Cancel</button><button type="button" className={tw('button button-primary')} disabled={busy || !reason.trim()} onClick={() => void onAction(() => stdAction(`lines/${line.id}`, 'DELETE', { revision: line.revision, reason }), 'STD part deleted from this order.').then((okay) => { if (okay) onClose() })}>Delete part</button></div></StdDialog>
}
