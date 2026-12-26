import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { I } from '../../shared/ui/icons'
import { ActionMenu, type ActionItem } from '../../shared/components/ActionMenu'
import { DropdownMenu } from '../../shared/components/Dropdown'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { HistoryTimeline, type TimelineEntry } from '../../shared/components/HistoryChange'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { StatusLine } from '../../shared/frame/page-frame'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { CountTabs } from '../../shared/ui/CountTabs'
import { Facts, Section } from '../../shared/ui/Details'
import { Field, Quantity } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Select } from '../../shared/ui/Select'
import { SheetPage } from '../../shared/ui/SheetPage'
import { GroupRow, SheetState, SheetTable, useFolds } from '../../shared/ui/SheetTable'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { PanelHead, SidePanel, useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Nil, Note, Status, TONE_SIGNAL, type Signal } from '../../shared/ui/Status'
import { Changes, Group, Window } from '../../shared/ui/Window'
import { stdAction, showDateTime, type StdLine, type StdView } from './std-api'
import { useStdOrder, useStdDirty } from './StdOrderScope'
import { StdDelayBadge } from './StdDelayBadge'
import { stdDelay, stdPending, stdStatus } from './std-flow'
import { STD_CATEGORIES, STD_STATUSES } from './StdPartCell'

type Account = { id: string; name: string; loginId: string; purchaseRoute: 'major' | 'minor' }
const accountValue = (account: Pick<Account, 'id' | 'purchaseRoute'>) => `${account.purchaseRoute}:${account.id}`
type EditKey = 'category' | 'description' | 'modelNo' | 'make' | 'shortForm' | 'remarks' | 'reqQtyPerMachine' | 'inStock' | 'purchaseUserId'
const isLabelKey = (key: string) => key === 'shortForm' || key === 'remarks'
const isCount = (key: string) => key === 'reqQtyPerMachine' || key === 'inStock'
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
const number = (value: number) => value.toLocaleString('en-IN')
const tone = (line: StdLine) => line.orderQty === 0 || stdStatus(line) === 'Received' ? 'green' : stdStatus(line) === 'Delayed' ? 'red' : line.poSentAt ? 'blue' : !line.approvedAt ? 'amber' : 'purple'
const savedValue = (line: StdLine, key: EditKey) => key === 'purchaseUserId' ? line.assigneeId ? `${line.purchaseRoute ?? 'major'}:${line.assigneeId}` : '' : isCount(key) ? String(line[key as 'inStock']) : line.part[key as 'make'] ?? ''
const fieldValue = (line: StdLine, key: EditKey, drafts: Drafts) => drafts[line.id]?.[key] ?? savedValue(line, key)
/** Long free text wraps in its cell instead of being cut. */
const WRAP: Partial<Record<EditKey, string>> = { description: 'std-wrap', remarks: 'std-wrap', modelNo: 'std-wrap-short' }
/** After a PO or a Minor receipt only Label No. and Remarks change, and the part stays on the order. */
const settled = (line: StdLine) => !!line.poSentAt || (line.purchaseRoute === 'minor' && !!line.receipts?.length)

/** Where a part stands for the Electrical Head: what is theirs to do, what Purchase has, and what is done. */
type Tab = 'all' | 'approve' | 'route' | 'purchase' | 'late' | 'done'
const TABS: readonly Tab[] = ['all', 'approve', 'route', 'purchase', 'late', 'done']
const TAB_LABEL: Record<Tab, string> = { all: 'All', approve: 'To approve', route: 'To route', purchase: 'With Purchase', late: 'Delayed', done: 'Done' }
const TAB_SIGNAL: Partial<Record<Tab, Signal>> = { approve: 'todo', route: 'todo', late: 'problem' }
const inTab = (line: StdLine, tab: Tab) => {
  const status = stdStatus(line)
  switch (tab) {
    case 'all': return true
    case 'approve': return status === 'Awaiting approval'
    case 'route': return status === 'Awaiting routing'
    case 'purchase': return status === 'Assigned' || status === 'Ready for PO' || status === 'Ordered' || status === 'Delayed'
    case 'late': return status === 'Delayed'
    case 'done': return status === 'Received' || status === 'In stock'
  }
}

export function StdSheet({ data, accounts, accountsLoaded = true, onUpload, busy, onAction, notices }: {
  data: StdView; accounts: Account[]; accountsLoaded?: boolean
  onUpload: (file?: File) => void; busy: boolean; onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean>
  /** The page's own messages, above the sheet. */
  notices?: ReactNode
}) {
  const { code, discardNonce } = useStdOrder()
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<Tab>('all')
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
  const [openLine, setOpenLine] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState(false)
  const [error, setError] = useState('')
  const upload = useRef<HTMLInputElement>(null)
  const beside = useDetailsBeside()
  const searched = data.lines.filter((line) => `${line.part.partNo} ${line.part.shortForm ?? ''} ${line.part.assemblyName} ${line.part.remarks ?? ''} ${line.part.category} ${line.part.description} ${line.part.modelNo} ${line.part.make} ${line.assigneeName ?? ''}`.toLowerCase().includes(search.toLowerCase().trim()))
  const filters = useListFilters(fields, searched)
  const base = filters.apply(searched)
  const counts = Object.fromEntries(TABS.map((key) => [key, base.filter((line) => inTab(line, key)).length])) as Record<Tab, number>
  // Every column sorts by what is saved. Sorted, the sheet is one list: the assembly headings come back unsorted.
  const sort = useSheetSort<StdLine>({
    partNo: { value: (line) => line.part.partNo },
    shortForm: { value: (line) => line.part.shortForm?.trim() },
    description: { value: (line) => line.part.description?.trim() },
    modelNo: { value: (line) => line.part.modelNo?.trim() },
    reqQtyPerMachine: { value: (line) => line.reqQtyPerMachine },
    make: { value: (line) => line.part.make?.trim() },
    inStock: { value: (line) => line.inStock },
    // The cell shows the whole need (per machine × machines − in stock), which a split line shares with its siblings.
    orderQty: { value: (line) => Math.max(line.reqQtyPerMachine * data.order.machineCount - line.inStock, 0) },
    assembly: { value: (line) => line.part.assemblyName },
    remarks: { value: (line) => line.part.remarks?.trim() },
    category: { value: (line) => line.part.category, order: STD_CATEGORIES },
    purchaseUserId: { value: (line) => line.assigneeName },
    approvedBy: { value: (line) => line.approvedBy },
    status: { value: (line) => stdStatus(line), order: STD_STATUSES },
    orderDate: { value: (line) => line.poSentAt },
    expected: { value: (line) => line.revisedExpectedAt ?? line.expectedAt },
    received: { value: (line) => line.orderQty === 0 ? line.approvedAt : line.receivedQty >= line.orderQty ? (line.receipts ?? []).map((receipt) => receipt.receivedAt).sort().at(-1) : undefined },
    delay: { value: (line) => stdDelay(line) },
    price: { value: (line) => { const value = Number(line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)?.price); return value > 0 ? value : undefined } },
  })
  const sorted = !!sort.by
  const visible = sort.apply(base.filter((line) => inTab(line, tab)))
  const paging = usePagination(visible, `${code}|${tab}|${search}|${JSON.stringify(filters.selected)}|${JSON.stringify(sort.by)}`)
  const folds = useFolds(paging.exporting || sorted)
  // Rows of a folded assembly are not on screen, so a selection never reaches them.
  const shown = paging.rows.filter((line) => folds.isOpen(line.part.assemblyName))
  const pageIds = shown.map((line) => line.id)
  const pending = useMemo(() => Object.entries(drafts).flatMap(([id, changes]) => {
    const line = data.lines.find((item) => item.id === id)
    if (!line) return []
    const changed = Object.fromEntries(Object.entries(changes).filter(([key, value]) => value !== savedValue(line, key as EditKey)))
    return Object.keys(changed).length ? [{ line, changes: changed }] : []
  }), [data, drafts])
  const cells = pending.reduce((total, row) => total + Object.keys(row.changes).length, 0)
  const reasonRequired = pending.some((row) => Object.keys(row.changes).some((key) => key !== 'inStock' && key !== 'purchaseUserId' && !isLabelKey(key)))
  const undoLast = () => { setDrafts(undo.at(-1) ?? {}); setUndo(undo.slice(0, -1)) }
  useStdDirty(cells > 0, () => { setDrafts({}); setUndo([]); setReason('') })
  useEffect(() => {
    if (!cells) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    const shortcuts = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]') || !(event.ctrlKey || event.metaKey)) return
      if (event.key.toLowerCase() === 's') { event.preventDefault(); setReview(true) }
      if (event.key.toLowerCase() === 'z' && undo.length) { event.preventDefault(); undoLast() }
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('keydown', shortcuts)
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('keydown', shortcuts) }
  }, [cells, undo])
  useOnChange([code, discardNonce], () => { setDrafts({}); setUndo([]); setSelected([]); setEditing(null); setReason(''); setSearch(''); setTab('all'); setOpenLine(null); setHistory(false); filters.clear() })
  useOnChange([paging.page, paging.size, tab], () => { setSelected([]); setAnchor(null); setEditing(null) })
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
    : active && (isLabelKey(key) || !settled(line))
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
    const keys = shown.filter((line) => canEdit(line, key)).map((line) => `${line.id}::${key}`)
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
    setError(''); setChecked(true)
    if (reasonRequired && !reason.trim()) return
    if (pending.some((row) => Object.entries(row.changes).some(([key, value]) => isCount(key) && !String(value).trim()))) { setError('Enter a whole number for every quantity and stock correction.'); return }
    const rows = pending.map(({ line, changes }) => ({
      id: line.id, revision: line.revision,
      changes: Object.fromEntries(Object.entries(changes).flatMap(([key, value]) => key === 'purchaseUserId' ? [['purchaseUserId', String(value).split(':')[1]], ['purchaseRoute', String(value).split(':')[0]]] : [[key, isCount(key) ? Number(value) : value]])),
    }))
    if (rows.some((row) => Object.entries(row.changes).some(([key, value]) => isCount(key) ? !Number.isSafeInteger(value) || Number(value) < 0 : key !== 'description' && !isLabelKey(key) && !String(value).trim()))) { setError('Check required text and nonnegative whole-number quantities before saving.'); return }
    const okay = await onAction(() => stdAction(`orders/${code}/lines/batch`, 'POST', { rows, reason: reason.trim() }), 'STD sheet changes saved.')
    if (okay) { setDrafts({}); setUndo([]); setSelected([]); setReview(false); setReason(''); setChecked(false) }
  }
  const doApprove = async () => {
    if (!approving) return
    const okay = await onAction(() => stdAction(`lines/${approving.id}/approve`, 'POST', { revision: approving.revision }), 'STD order quantity approved.')
    if (okay) setApproving(null)
  }
  const purchaseLabel = (value: string) => { const account = accounts.find((item) => accountValue(item) === value); return account && `${account.name} · ${account.purchaseRoute === 'major' ? 'Major' : 'Minor'}` }
  const displayed = (line: StdLine, key: EditKey) => key === 'purchaseUserId' ? (() => { const label = purchaseLabel(fieldValue(line, key, drafts)); return label ? label : line.assigneeName ? `${line.assigneeName} · ${line.purchaseRoute === 'minor' ? 'Minor' : 'Major'}` : '' })() : fieldValue(line, key, drafts)
  // An editable column's heading sorts on a press; its menu also selects the page's cells of the column.
  const head = (key: EditKey, label: string) => <SortHead sort={sort} name={key} label={label} className={isCount(key) ? 'ui-num' : ''} onSelectColumn={() => selectColumn(key)} />

  // What can be done with a part, here and in its details: each says why when it can't be done now.
  const blocked = !active ? 'This order is not active.' : cells ? 'Save or discard sheet changes first.' : undefined
  const editLabel = (line: StdLine) => settled(line) ? 'Edit Label No. and Remarks…' : 'Edit part…'
  const deleteBlocked = (line: StdLine) => blocked ?? (settled(line) ? 'Received or PO sent: this part cannot be deleted.' : undefined)
  const approveBlocked = blocked ?? (busy ? 'Working…' : undefined)
  const awaiting = (line: StdLine) => !line.approvedAt && !line.poSentAt
  const rowActions = (line: StdLine): ActionItem[] => [
    { label: 'Open details', icon: I.open, onSelect: () => { setHistory(false); setOpenLine(line.id) } },
    ...(awaiting(line) ? [{ label: 'Approve quantity…', icon: I.check, disabled: !!approveBlocked, reason: approveBlocked, onSelect: () => setApproving(line) }] : []),
    { label: editLabel(line), icon: I.edit, disabled: !!blocked, reason: blocked, onSelect: () => setEditingPart(line) },
    { label: 'Delete from this order…', icon: I.trash, danger: true, disabled: !!deleteBlocked(line), reason: deleteBlocked(line), onSelect: () => setDeleting(line) },
  ]

  // A press on Part no. opens the details; beside the sheet they follow the row in use.
  const open = data.lines.find((line) => line.id === openLine)
  const lastOpen = useRef(openLine)
  if (openLine) lastOpen.current = openLine
  const follow = (id: string) => { if (beside && openLine && openLine !== id) setOpenLine(id) }
  useSideButton('part details', visible.length ? () => { setHistory(false); setOpenLine((visible.find((line) => line.id === lastOpen.current) ?? visible[0]).id) } : undefined)
  const showAll = () => { setSearch(''); filters.clear(); setTab('all') }
  const machines = `${data.order.machineCount} ${data.order.machineCount === 1 ? 'machine' : 'machines'}`
  const uploadBlocked = !active ? 'This order is not active.' : cells ? 'Save or discard sheet changes first.' : undefined

  return <>
    <SheetPage
      title="STD sheet"
      line={`${data.order.status} order · ${machines}${selected.length ? ` · ${selected.length} ${selected.length === 1 ? 'cell' : 'cells'} selected` : ''}`}
      notices={<>
        {notices}
        {accountsLoaded && !accounts.length && <Message signal="todo" live={false}>No active Purchase account is available. Ask a Developer to create one before assigning STD parts.</Message>}
      </>}
      tabs={<CountTabs label="Where the STD parts stand" value={tab} onChange={setTab} tabs={TABS.map((key) => ({ key, label: TAB_LABEL[key], count: counts[key], signal: TAB_SIGNAL[key] }))} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search part, assembly or person' }}
      filters={filters}
      download={{ name: `STD parts ${code}`, blocked: cells ? 'Save or discard your changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      downloadIn="more"
      more={[
        { group: 'Workbook', label: busy ? 'Working…' : 'Upload STD list…', icon: I.up, disabled: busy || !!uploadBlocked, reason: uploadBlocked, onSelect: () => upload.current?.click() },
        { group: 'Download', label: 'Numbered list', icon: I.sheet, onSelect: () => download(`/api/std/orders/${encodeURIComponent(code)}/template`) },
        { label: 'Sheet history', icon: I.history, onSelect: () => { setOpenLine(null); setHistory(true) } },
      ]}
      actions={<Button kind="main" icon={I.plus} disabled={!!blocked} title={blocked} onClick={() => setAdding(true)}>Add part</Button>}
    >
      <SheetTable aria-label="STD main sheet" className="std-sheet" state={!visible.length && <SheetState noun="parts" filtered={data.lines.length > 0} onShowAll={showAll} title="No STD parts on this order yet">Upload the STD list from ⋯, or add a part.</SheetState>}>
        <thead><tr>
          <SortHead sort={sort} name="partNo" label="Part no." className="ui-name-col" />
          {head('shortForm', 'Label No.')}
          {head('description', 'Description')}
          {head('modelNo', 'Model no.')}
          {head('reqQtyPerMachine', 'REQ QTY/MC')}
          {head('make', 'Make')}
          {head('inStock', 'IN STOCK')}
          <SortHead sort={sort} name="orderQty" label="ORDER QTY" className="ui-num" />
          <SortHead sort={sort} name="assembly" label="Assembly name" />
          {head('remarks', 'Remarks')}
          {head('category', 'Category')}
          {head('purchaseUserId', 'Purchase Person')}
          <SortHead sort={sort} name="approvedBy" label={<span data-export-value="APPROVED BY">Approved by</span>} />
          <SortHead sort={sort} name="status" label={<span data-export-value="ORDER">Order status</span>} />
          <SortHead sort={sort} name="orderDate" label={<span data-export-value="ORDER DATE">Order date</span>} />
          <SortHead sort={sort} name="expected" label={<span data-export-value="EXPECTED DATE">Expected date</span>} />
          <SortHead sort={sort} name="received" label={<span data-export-value="RECEIVED DATE / INSTOCK CHECK DATE">Received / stock checked</span>} />
          <SortHead sort={sort} name="delay" label={<span data-export-value="DELAY DAYS">Delay</span>} />
          <SortHead sort={sort} name="price" label={<span data-export-value="PRICE PER UNIT(RS.)">Price / unit ₹</span>} className="ui-num" />
          <th className="ui-go" data-export="skip"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>{paging.rows.map((line, index) => {
          const assembly = line.part.assemblyName
          const starts = !sorted && (index === 0 || paging.rows[index - 1].part.assemblyName !== assembly)
          const count = starts ? paging.rows.filter((item) => item.part.assemblyName === assembly).length : 0
          const completed = line.orderQty > 0 && line.receivedQty >= line.orderQty ? [...line.receipts ?? []].map((receipt) => receipt.receivedAt).sort().at(-1) : undefined
          const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
          const orderQty = Math.max(Number(fieldValue(line, 'reqQtyPerMachine', drafts)) * data.order.machineCount - Number(fieldValue(line, 'inStock', drafts)), 0)
          const status = `${line.poNumber ? `${line.poNumber} · ` : ''}${stdStatus(line)}`
          const marked = line.id === openLine
          const cell = (key: EditKey) => <StdCell key={key} line={line} keyName={key} value={displayed(line, key)} raw={fieldValue(line, key, drafts)} pending={drafts[line.id]?.[key] !== undefined && drafts[line.id]?.[key] !== savedValue(line, key)} selected={selected.includes(`${line.id}::${key}`)} allowed={canEdit(line, key)} unavailableReason={key === 'purchaseUserId' ? purchaseLockReason(line) : undefined} editing={editing === `${line.id}::${key}`} editValue={editValue} setEditValue={setEditValue} begin={() => begin(line, key)} mark={(event) => mark(line.id, key, event)} extend={() => extend(line.id, key)} commit={(value) => apply(line.id, key, value)} cancel={() => setEditing(null)} accounts={accounts} />
          return <Fragment key={line.id}>
            {starts && <GroupRow name={assembly || 'No assembly'} note={`${count} ${count === 1 ? 'part' : 'parts'}`} columns={20} open={folds.isOpen(assembly)} onToggle={() => folds.toggle(assembly)} exportAs={`${assembly} · ${count} parts on this page`} />}
            {folds.isOpen(assembly) && <tr className={tw(`part-row ${marked ? 'selected-row' : ''}`)} data-selected={marked ? 'true' : 'false'} onClick={() => follow(line.id)}>
              <td className="ui-name-col"><span className="std-code"><b className={tw('part-code')}>{line.part.partNo}</b><button type="button" className="dz-open" data-export="skip" aria-label={`Open ${line.part.partNo} details`} title="Details and history" aria-haspopup="dialog" aria-expanded={marked}
                onMouseDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); setHistory(false); setOpenLine(line.id) }}><I.open size={14} aria-hidden="true" /></button></span></td>
              {cell('shortForm')}{cell('description')}{cell('modelNo')}{cell('reqQtyPerMachine')}{cell('make')}{cell('inStock')}
              <td className="ui-num" title="Required per machine × machines − in stock">{Number.isFinite(orderQty) ? number(orderQty) : <Nil />}</td>
              <td>{assembly}</td>
              {cell('remarks')}{cell('category')}{cell('purchaseUserId')}
              <td>{drafts[line.id]?.reqQtyPerMachine || drafts[line.id]?.inStock ? <span className="text-muted">Approval resets on save</span>
                : line.approvedBy ? <span title={line.approvalSource === 'workbook' ? 'Approved in uploaded BOP LIST' : undefined}>{line.approvedBy}</span>
                : awaiting(line) ? <button type="button" className="ui-link" disabled={!!approveBlocked} title={approveBlocked} onClick={(event) => { event.stopPropagation(); setApproving(line) }} aria-label={`Approve ${line.part.partNo}`} data-export="skip"><I.check size={14} aria-hidden="true" />Approve</button>
                : <Nil />}</td>
              <td><span data-export-value={status}><Status signal={TONE_SIGNAL[tone(line)]}>{status}</Status></span></td>
              <td className="tabular-nums">{showDateTime(line.poSentAt)}</td>
              <td className="tabular-nums">{showDateTime(line.revisedExpectedAt ?? line.expectedAt)}</td>
              <td className="tabular-nums">{line.orderQty === 0 ? showDateTime(line.approvedAt) : completed ? showDateTime(completed) : line.receivedQty ? `${line.receivedQty}/${line.orderQty} received` : <Nil />}</td>
              <td><StdDelayBadge days={stdDelay(line)} /></td>
              <td className="ui-num">{quote?.price || <Nil />}</td>
              <td className="ui-go" data-export="skip"><ActionMenu label={`Actions for ${line.part.partNo}`} items={rowActions(line)} /></td>
            </tr>}
          </Fragment>
        })}</tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" />
    <input ref={upload} type="file" accept=".xlsx" hidden aria-label="STD list file" onChange={(event) => { onUpload(event.target.files?.[0]); event.target.value = '' }} />
    {cells > 0 && <StatusLine side="end"><div className={tw('sheet-save')} role="group" aria-label="Unsaved sheet changes">
      <span className={tw('sheet-save-count')}><i aria-hidden="true" />{cells} unsaved</span>
      <button className={tw('sheet-save-ghost')} type="button" disabled={!undo.length} title="Undo last edit (Ctrl+Z)" onClick={undoLast}><I.back size={15} aria-hidden="true" /><span>Undo</span></button>
      <button className={tw('sheet-save-ghost')} type="button" onClick={() => { setDrafts({}); setUndo([]) }}><I.x size={15} aria-hidden="true" /><span>Discard</span></button>
      <Button kind="main" icon={I.save} disabled={busy} title="Review and save (Ctrl+S)" onClick={() => setReview(true)}>Save ({cells})</Button>
    </div></StatusLine>}
    {review && <Window title="Review STD changes" line={`${cells} ${cells === 1 ? 'cell' : 'cells'} in ${pending.length} ${pending.length === 1 ? 'part' : 'parts'}, saved together`} busy={busy} onClose={() => { setReview(false); setChecked(false); setError('') }}
      onSubmit={(event) => { event.preventDefault(); if (!busy) void save() }}
      actions={<><Button disabled={busy} onClick={() => { setReview(false); setChecked(false); setError('') }}>Keep editing</Button><Button type="submit" kind="main" busy={busy} busyLabel="Saving…">Save changes</Button></>}>
      <ol className="ui-review" aria-label="Changes to save">{pending.map(({ line, changes }) => <li key={line.id}>
        <strong>{line.part.partNo}<small>{line.part.description || line.part.modelNo}</small></strong>
        <Changes label={`Changes to ${line.part.partNo}`} items={Object.entries(changes).map(([key, value]) => ({
          name: editable.find((item) => item.key === key)?.label,
          before: (key === 'purchaseUserId' ? purchaseLabel(savedValue(line, key)) ?? line.assigneeName : savedValue(line, key as EditKey)) || '',
          after: (key === 'purchaseUserId' ? purchaseLabel(value) ?? value : value) || '',
        }))} />
      </li>)}</ol>
      {pending.some((row) => Object.keys(row.changes).some((key) => key !== 'purchaseUserId' && !isLabelKey(key))) && <Field label={reasonRequired ? 'Reason for corrections' : 'Reason for stock correction (optional)'} hint={reasonRequired ? 'Saved with every corrected value in the history.' : undefined} error={checked && reasonRequired && !reason.trim() ? 'Enter one reason for the corrected values.' : undefined}>
        <textarea value={reason} rows={2} disabled={busy} onChange={(event) => setReason(event.target.value)} />
      </Field>}
      {error && <Message>{error}</Message>}
    </Window>}
    {approving && <Window size="s" title={`Approve ${approving.part.partNo}`} line={approving.part.description || approving.part.modelNo || approving.part.partNo} busy={busy} onClose={() => setApproving(null)}
      actions={<><Button onClick={() => setApproving(null)}>Cancel</Button><Button kind="approve" icon={I.check} busy={busy} onClick={() => void doApprove()}>Approve part</Button></>}>
      <p>{approving.reqQtyPerMachine} required per machine × {data.order.machineCount} machines − {approving.inStock} in stock = <strong className="text-ink">{approving.orderQty} to order</strong></p>
      <p className="text-muted">Check the quantity before the part is routed to Purchase.</p>
    </Window>}
    {open && <StdLineDetails line={open} order={data.order} events={data.events.filter((event) => event.partId === open.id)} blocked={blocked} deleteBlocked={deleteBlocked(open)} approveBlocked={awaiting(open) ? approveBlocked ?? null : undefined} editLabel={editLabel(open)}
      onApprove={() => setApproving(open)} onEdit={() => setEditingPart(open)} onDelete={() => setDeleting(open)} onClose={() => setOpenLine(null)} />}
    {history && <SidePanel label="STD sheet history" onClose={() => setHistory(false)}><div className="pn">
      <PanelHead title="Sheet history" line={`Last ${Math.min(data.events.length, 100)} of ${data.events.length} changes on this order`} closeLabel="Close sheet history" onClose={() => setHistory(false)} />
      <div className="pn-body">{data.events.length ? <HistoryTimeline scroll={false} entries={timeline(data.events.slice(0, 100), (id) => data.lines.find((line) => line.id === id)?.part.partNo)} /> : <p className="text-muted">No changes on this order yet.</p>}</div>
    </div></SidePanel>}
    {adding && <AddStdPart code={code} busy={busy} onClose={() => setAdding(false)} onCreated={(description) => setSearch(description)} onAction={onAction} />}
    {editingPart && <EditStdPart code={code} line={editingPart} busy={busy} onClose={() => setEditingPart(null)} onAction={onAction} />}
    {deleting && <DeleteStdPart line={deleting} busy={busy} onClose={() => setDeleting(null)} onAction={onAction} />}
  </>
}

/** The server answers a download link with the file itself, so the page stays where it is. */
function download(href: string) {
  const link = document.createElement('a')
  link.href = href
  link.download = ''
  document.body.append(link)
  link.click()
  link.remove()
}

/** One STD part's details: where it stands, its quantities, the part and its own history, and what can be done with it. */
function StdLineDetails({ line, order, events, blocked, deleteBlocked, approveBlocked, editLabel, onApprove, onEdit, onDelete, onClose }: {
  line: StdLine; order: StdView['order']; events: StdView['events']
  blocked?: string; deleteBlocked?: string
  /** Undefined: nothing to approve; null: Approve can be pressed. */
  approveBlocked?: string | null
  editLabel: string
  onApprove: () => void; onEdit: () => void; onDelete: () => void; onClose: () => void
}) {
  const status = stdStatus(line)
  const minor = line.purchaseRoute === 'minor'
  return <SidePanel label={`${line.part.partNo} details`} onClose={onClose}><div className="pn" data-row-editor>
    <PanelHead title={line.part.description || line.part.modelNo || line.part.partNo} line={[line.part.partNo, line.part.modelNo].filter(Boolean).join(' · ')} closeLabel="Close part details" onClose={onClose} />
    <div className="pn-body">
      <Section title="Where it stands" aside={<Status signal={TONE_SIGNAL[tone(line)]}>{status}</Status>}>
        {status === 'Awaiting approval' && <Note signal="todo">Check the order quantity below, then approve it. Purchase gets the part once it has a Purchase Person.</Note>}
        {status === 'Awaiting routing' && <Note signal="todo">Choose a Purchase Person in the sheet, then save.</Note>}
        <Facts items={[
          ['Purchase Person', line.assigneeName ? `${line.assigneeName} · ${minor ? 'Minor' : 'Major'}` : <Nil />],
          line.poNumber && ['PO', line.poNumber],
          line.poSentAt && ['Order date', showDateTime(line.poSentAt)],
          (line.revisedExpectedAt ?? line.expectedAt) && ['Expected', showDateTime(line.revisedExpectedAt ?? line.expectedAt)],
          !!line.receivedQty && ['Received', `${number(line.receivedQty)} of ${number(line.orderQty)}`],
          !!stdDelay(line) && ['Delay', <StdDelayBadge days={stdDelay(line)} />],
        ]} />
      </Section>
      <Section title="Quantities">
        <Facts items={[
          ['Required / machine', number(line.reqQtyPerMachine)],
          ['Machines', number(order.machineCount)],
          ['In stock', number(line.inStock)],
          ['Order qty', <b>{number(line.orderQty)}</b>],
          ['Approved by', line.approvedBy ? `${line.approvedBy}${line.approvalSource === 'workbook' ? ' (in the uploaded list)' : ''}` : line.approvedAt ? showDateTime(line.approvedAt) : <Nil />],
        ]} />
      </Section>
      <Section title="Part">
        <Facts items={[
          ['Label No.', line.part.shortForm || <Nil />],
          ['Make', line.part.make || <Nil />],
          ['Category', line.part.category],
          ['Assembly', line.part.assemblyName],
          ['Remarks', line.part.remarks || <Nil />],
        ]} />
      </Section>
      <Section title="History">{events.length ? <HistoryTimeline scroll={false} entries={timeline(events)} /> : <p className="text-muted">No changes to this part yet.</p>}</Section>
    </div>
    <footer className="pn-foot">
      <Button kind="reject" icon={I.trash} disabled={!!deleteBlocked} title={deleteBlocked} onClick={onDelete}>Delete…</Button>
      <Button icon={I.edit} disabled={!!blocked} title={blocked} onClick={onEdit}>{editLabel}</Button>
      {approveBlocked !== undefined && <Button kind="approve" icon={I.check} disabled={!!approveBlocked} title={approveBlocked ?? undefined} onClick={onApprove}>Approve…</Button>}
    </footer>
  </div></SidePanel>
}

/** Names for the values the server keeps on an STD part and its order line. */
const FIELD: Record<string, string> = {
  shortForm: 'Label No.', description: 'Description', modelNo: 'Model no.', make: 'Make', category: 'Category', assemblyName: 'Assembly name', remarks: 'Remarks', partNo: 'Part no.',
  reqQtyPerMachine: 'REQ QTY/MC', inStock: 'IN STOCK', orderQty: 'ORDER QTY', approvedBy: 'Approved by', approvedAt: 'Approved', assigneeName: 'Purchase Person', purchaseRoute: 'Purchase route',
  sourcing: 'Sourcing', rfqVendorCodes: 'RFQ vendors', quotes: 'Quotes', chosenVendorCode: 'Vendor', poNumber: 'PO', poSentAt: 'Order date', expectedAt: 'Expected date', revisedExpectedAt: 'Revised date',
  receivedQty: 'Received qty', receipts: 'Receipts', cancelledAt: 'Cancelled', sentUnitPrice: 'Unit price',
  /** Deliveries are logged under the Excel column's name, but the values are quantities. */
  'RECEIVED DATE / INSTOCK CHECK DATE': 'Received qty',
}
/** Ids and counters say nothing to a reader. */
const QUIET = new Set(['id', 'revision', 'catalogId', 'orderCode', 'modelCode', 'routedAt', 'assigneeId', 'purchaseUserId', 'manualPoId', 'approvalSource', 'poSource', 'rfqSentTo', 'rfqSource'])
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
/** A snapshot of a line, with its part, as one level of named values. */
const flatten = (value: unknown, into: Record<string, unknown> = {}) => {
  if (plain(value)) for (const [key, item] of Object.entries(value)) { if (plain(item)) flatten(item, into); else into[key] = item }
  return into
}
const words = (key: string, value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—'
  if (Array.isArray(value)) return value.length ? value.every((item) => typeof item !== 'object') ? value.join(', ') : `${value.length} ${FIELD[key]?.toLowerCase() ?? 'items'}` : '—'
  if (typeof value === 'string' && /At$/.test(key)) return showDateTime(value) || value
  return String(value)
}

/** STD history as the shared timeline: a saved snapshot shows only the values that changed. */
function timeline(events: StdView['events'], partNo?: (id: string) => string | undefined): TimelineEntry[] {
  return events.map((event) => ({
    id: event.id, actor: event.actor, at: event.at, reason: event.reason ?? 'STD sheet changed',
    rows: event.changes.flatMap((change, index) => {
      const part = partNo?.(event.partId)
      if (!plain(change.before) && !plain(change.after)) return [{ key: `${index}`, part, change: { field: change.field, label: FIELD[change.field] ?? change.field, kind: 'text' as const, before: words(change.field, change.before), after: words(change.field, change.after) } }]
      const before = flatten(change.before), after = flatten(change.after)
      return [...new Set([...Object.keys(before), ...Object.keys(after)])]
        .filter((key) => !QUIET.has(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key]))
        .map((key) => ({ key: `${index}-${key}`, part, change: { field: key, label: FIELD[key] ?? key, kind: 'text' as const, before: words(key, before[key]), after: words(key, after[key]) } }))
    }),
  }))
}

function StdCell({ line, keyName, value, raw, pending, selected, allowed, unavailableReason, editing, editValue, setEditValue, begin, mark, extend, commit, cancel, accounts }: {
  line: StdLine; keyName: EditKey; value: string; raw: string; pending: boolean; selected: boolean; allowed: boolean; unavailableReason?: string | null; editing: boolean
  editValue: string; setEditValue: (value: string) => void; begin: () => void; mark: (event: MouseEvent) => void; extend: () => void; commit: (value: string) => void; cancel: () => void; accounts: Account[]
}) {
  const cell = useRef<HTMLTableCellElement>(null)
  const list = keyName === 'category' || keyName === 'purchaseUserId'
  const options = keyName === 'category' ? ['MECH', 'ELEC', 'PNEU'].map((option) => ({ value: option, label: option })) : keyName === 'purchaseUserId' ? accounts.filter((account) => !line.poSentAt || account.purchaseRoute === 'major').map((account) => ({ value: accountValue(account), label: `${account.purchaseRoute === 'major' ? 'Major' : 'Minor'} · ${account.name} · ${account.loginId}` })) : []
  const shown = !value ? <Nil /> : WRAP[keyName] ? <span className="std-text">{value}</span> : value
  return <td ref={cell} className={tw(`${allowed ? 'sheet-cell' : ''} ${pending ? 'cell-pending' : ''} ${selected ? 'cell-selected' : ''}`) + `${isCount(keyName) ? ' ui-num' : ''}${WRAP[keyName] ? ` ${WRAP[keyName]}` : ''}`} title={allowed ? 'Double-click to edit' : unavailableReason ?? undefined}
    tabIndex={allowed ? 0 : undefined} onMouseDown={(event) => { if (allowed && event.button === 0) { event.preventDefault(); mark(event) } }} onMouseEnter={extend} onDoubleClick={() => begin()} onKeyDown={(event) => { if (!allowed || editing) return; if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); begin() } }}>
    {editing && !list
      ? <input autoFocus className={tw('cell-editor')} type={isCount(keyName) ? 'number' : 'text'} inputMode={isCount(keyName) ? 'numeric' : undefined} min={0} step={1} value={editValue} aria-label={`${editable.find((item) => item.key === keyName)?.label} for ${line.part.partNo}`} onChange={(event) => setEditValue(event.target.value)} onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onBlur={() => commit(editValue)} onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); cancel() } else if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); commit(editValue) } }} />
      : list && allowed ? <span className="ui-pick">{shown}<I.down size={13} aria-hidden="true" /></span> : shown}
    {editing && options.length > 0 && <DropdownMenu anchor={cell.current} label={`${editable.find((item) => item.key === keyName)?.label} for ${line.part.partNo}`} value={raw} options={options} onSelect={commit} onClose={cancel} />}
  </td>
}

const partLabels = { assemblyName: 'Assembly name', category: 'Category', description: 'Description', modelNo: 'Model no.', make: 'Make', reqQtyPerMachine: 'REQ QTY/MC', inStock: 'IN STOCK' } as const

/** The catalogue facts of an STD part, the same in Add and Edit. */
function PartFields({ keys, values, set }: { keys: readonly (keyof typeof partLabels)[]; values: Partial<Record<keyof typeof partLabels, string>>; set: (key: keyof typeof partLabels, value: string) => void }) {
  return <Group columns={2}>{keys.map((key) => {
    const count = key === 'reqQtyPerMachine' || key === 'inStock'
    return <Field key={key} className={key === 'description' ? 'ui-wide' : ''} label={partLabels[key]} optional={key === 'description'} hint={key === 'reqQtyPerMachine' ? '0 allowed' : undefined}>
      {key === 'category' ? <Select value={values[key]} onChange={(event) => set(key, event.target.value)}><option>MECH</option><option>ELEC</option><option>PNEU</option></Select>
        : count ? <Quantity min={0} step={1} value={values[key]} onChange={(event) => set(key, event.target.value)} />
        : <input value={values[key]} onChange={(event) => set(key, event.target.value)} />}
    </Field>
  })}</Group>
}

function LabelFields({ values, set }: { values: { shortForm: string; remarks: string }; set: (key: 'shortForm' | 'remarks', value: string) => void }) {
  return <Group>
    <Field label="Label No." optional><input value={values.shortForm} onChange={(event) => set('shortForm', event.target.value)} /></Field>
    <Field label="Remarks" optional><textarea rows={3} value={values.remarks} onChange={(event) => set('remarks', event.target.value)} /></Field>
  </Group>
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
  return <Window size="l" title="Add STD part" line="A new standard part on this machine order." busy={busy} onClose={onClose} onSubmit={(event) => { event.preventDefault(); if (!busy) void submit() }}
    actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="main" busy={busy}>Add part</Button></>}>
    <PartFields keys={['assemblyName', 'category', 'description', 'modelNo', 'make', 'reqQtyPerMachine', 'inStock']} values={values} set={set} />
    <LabelFields values={values} set={set} />
    {error && <Message>{error}</Message>}
  </Window>
}

function EditStdPart({ code, line, busy, onClose, onAction }: { code: string; line: StdLine; busy: boolean; onClose: () => void; onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [values, setValues] = useState({ category: line.part.category, description: line.part.description, modelNo: line.part.modelNo, make: line.part.make, shortForm: line.part.shortForm ?? '', remarks: line.part.remarks ?? '', reqQtyPerMachine: String(line.reqQtyPerMachine), inStock: String(line.inStock) })
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const set = (key: keyof typeof values, value: string) => setValues((before) => ({ ...before, [key]: value }))
  const submit = async () => {
    const changes = Object.fromEntries((Object.keys(values) as (keyof typeof values)[]).filter((key) => values[key] !== savedValue(line, key)).map((key) => [key, isCount(key) ? Number(values[key]) : values[key]]))
    if (!Object.keys(changes).length) { setError('No part details changed.'); return }
    if ((Object.keys(changes).some((key) => key !== 'inStock' && !isLabelKey(key)) && !reason.trim()) || !values.modelNo.trim() || !values.make.trim() || !values.reqQtyPerMachine.trim() || !values.inStock.trim() || !Number.isSafeInteger(Number(values.reqQtyPerMachine)) || Number(values.reqQtyPerMachine) < 0 || !Number.isSafeInteger(Number(values.inStock)) || Number(values.inStock) < 0) { setError('Check the required reason, fields and nonnegative whole-number quantities.'); return }
    const okay = await onAction(() => stdAction(`orders/${code}/lines/batch`, 'POST', { rows: [{ id: line.id, revision: line.revision, changes }], reason }), 'STD part updated.')
    if (okay) onClose()
  }
  return <Window size="l" title={`Edit ${line.part.partNo}`} line={settled(line) ? 'Only Label No. and Remarks can change after a PO or Minor receipt.' : 'Assembly and part number stay fixed. Catalogue details are shared by orders of this model.'} busy={busy} onClose={onClose} onSubmit={(event) => { event.preventDefault(); if (!busy) void submit() }}
    actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="main" busy={busy}>Save part</Button></>}>
    {!settled(line) && <PartFields keys={['category', 'description', 'modelNo', 'make', 'reqQtyPerMachine', 'inStock']} values={values} set={(key, value) => { if (key !== 'assemblyName') set(key, value) }} />}
    <LabelFields values={values} set={set} />
    {!line.poSentAt && <Field label="Reason for correction" hint="Optional for stock, Label No. and Remarks only"><input value={reason} onChange={(event) => setReason(event.target.value)} /></Field>}
    {error && <Message>{error}</Message>}
  </Window>
}

function DeleteStdPart({ line, busy, onClose, onAction }: { line: StdLine; busy: boolean; onClose: () => void; onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [reason, setReason] = useState('')
  return <Window size="s" title={`Delete ${line.part.partNo} from this order`} busy={busy} onClose={onClose}
    actions={<><Button onClick={onClose}>Cancel</Button><Button kind="delete" disabled={!reason.trim()} busy={busy} onClick={() => void onAction(() => stdAction(`lines/${line.id}`, 'DELETE', { revision: line.revision, reason }), 'STD part deleted from this order.').then((okay) => { if (okay) onClose() })}>Delete part</Button></>}>
    <p>The part number and audit history remain available. A later numbered import can restore this order row.</p>
    <Field label="Reason"><input required value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
  </Window>
}
