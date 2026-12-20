import { tw } from '../../shared/styles/classes'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { FileCheck2, FilePenLine, FilePlus2, History, Info, Layers3, Pencil, Plus, Trash2, Undo2, UploadCloud, X } from 'lucide-react'
import { demoUsers } from '../../data/demo'
import { designerFilterFields, selectDesignerParts, type ListView } from './designer-list'
import { groupPartsByAssembly } from '../../domain/grouping'
import { assemblyLabel, modelCodeOf, orderLabel } from '../../domain/orders'
import { InlineFileCell } from './InlineFileCell'
import { designerColumns, drawingLockReason, stdColumns } from './columns'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { SelectionHint, SheetCell, SheetHeader } from '../../shared/sheet/SheetParts'
import { SheetSaveActions } from '../../shared/sheet/SheetSave'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { useSheet } from '../../shared/sheet/useSheet'
import { useDemo } from '../../state/store'
import { commitImport, previewImport, type ImportPreview } from '../../lib/workflow-api'
import type { Part } from '../../domain/types'
import { AttachmentButton, BusyIcon, PageHeading, SearchBox, shortDate, StatCard, StatusBadge } from '../../shared/components/ui'
import { PartHistory } from '../../shared/components/HistoryChange'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { useListFilters } from '../../shared/components/Filters'
import { ImportReview, type ImportPhase } from './ImportReview'
import { AddPartDialog } from './AddPartDialog'
import { DeletePartDialog } from './DeletePartDialog'
import { designSheetIssues } from './design-sheet-rules'
import { RevisionRequestDialog } from './RevisionRequestDialog'
import { withdrawRevision } from '../../lib/revisions-api'
import { DrawingVersions, REVISION_STAGE_TONE } from '../../shared/components/Revision'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { CountTabs } from '../../shared/ui/CountTabs'

type Panel = { kind: 'part'; id: string } | { kind: 'history' } | null

export function DesignerPage() {
  const { state, refresh, notify } = useDemo()
  const [kind] = useState<ListView>('MFG')
  const [search, setSearch] = useState('')
  const [panel, setPanel] = useState<Panel>(null)
  const [jump, setJump] = useState<{ id: string; field: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Part | null>(null)
  const [revising, setRevising] = useState<Part | null>(null)
  // The sample menu opens to the right of its button when there is no room to its left (narrow windows).
  const [samplesLeft, setSamplesLeft] = useState(false)
  const uploadInput = useRef<HTMLInputElement>(null)
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null)
  const [importFile, setImportFile] = useState('')
  const [importReason, setImportReason] = useState('')
  const [importPhase, setImportPhase] = useState<ImportPhase>('idle')
  const machineCode = state.selectedMachineCode
  const model = state.models?.find((item) => item.code === machineCode)
  // Commit, hold the success state briefly, then collapse the review (instantly with reduced motion).
  const commitReviewed = async () => {
    if (!importPreview?.id) return
    setImportPhase('committing')
    try {
      await commitImport(importPreview.id, importPreview.requiresReason ? importReason : '')
      await refresh()
      setImportPhase('done')
      notify('success', 'Workbook imported with history.')
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      window.setTimeout(() => setImportPhase('closing'), still ? 0 : 1100)
      window.setTimeout(() => { setImportPhase('idle'); setImportPreview(null); setImportReason('') }, still ? 0 : 1450)
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Import failed.')
      setImportPhase('review')
    }
  }
  const { list, visible: searched } = selectDesignerParts(state.parts, machineCode, kind, search)
  const filterFields = useMemo(() => designerFilterFields(kind), [kind])
  const filters = useListFilters(filterFields, searched)
  const visible = filters.apply(searched)
  const paging = usePagination(visible, `${machineCode}|${kind}|${search}|${JSON.stringify(filters.selected)}`)
  const selectedId = panel?.kind === 'part' ? panel.id : null
  const selected = state.parts.find((part) => part.id === selectedId && part.machineCode === machineCode)
  const mfg = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG')
  const groups = groupPartsByAssembly(paging.rows)
  const columns = (kind === 'STD' ? stdColumns : designerColumns).filter((column) => !column.visibleColumnKey).map((column) =>
    column.fileType ? column : { ...column, lockReason: (_candidate: Part, saved: Part) => saved.dataLockReason ?? null })
  const sheet = useSheet({ sheet: 'Designer', user: demoUsers.designer, rows: groups.flatMap((group) => group.parts), columns, allColumns: designerColumns, validate: designSheetIssues })
  useEffect(() => {
    if (!jump) return
    const index = visible.findIndex((part) => part.id === jump.id)
    if (index < 0) return
    const targetPage = Math.floor(index / paging.size) + 1
    if (paging.page !== targetPage) { paging.setPage(targetPage); return }
    sheet.revealCell(jump.id, jump.field)
    setJump(null)
  }, [jump, visible])
  const [partNoColumn, previewColumn, ...dataColumns] = columns
  // Part no., Preview, the merged list's Type, the data columns, then Action.
  const columnCount = columns.length + (kind === 'MERGED' ? 1 : 0) + 1
  const toggleRow = (id: string) => setPanel(selectedId === id ? null : { kind: 'part', id })
  // Assemblies and materials differ per machine, so filters start over.
  useOnChange([machineCode], () => { setPanel(null); filters.clear() })
  useEffect(() => {
    if (!panel) return
    const frame = requestAnimationFrame(() => document.querySelector('[data-row-editor]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [panel])

  const jumpToCell = (partId: string, field: string) => {
    const part = state.parts.find((item) => item.id === partId)
    if (!part) return
    if (part.kind !== 'MFG') return
    setSearch('')
    filters.clear()
    setJump({ id: partId, field })
  }

  return <>
    <PageHeading eyebrow={`ENGINEERING / MODEL ${modelCodeOf(machineCode)}`} title="Design control" />
    {model && !model.openOrders.length && <p className={`${tw('mail-banner')} mb-4`} role="status"><Info size={14} aria-hidden="true" /> No open orders on this model: changes apply to future orders only.</p>}
    <div className={tw("stat-grid")}>
      <StatCard icon={<Layers3 size={19} />} label="MFG parts" value={mfg.length} detail="Manufacturing list" />
      <StatCard icon={<FileCheck2 size={19} />} label="Drawings attached" value={mfg.filter((part) => !!part.drawing).length} detail="Available to PPC" tone="green" />
      <StatCard icon={<FilePlus2 size={19} />} label="Pending drawings" value={mfg.filter((part) => !part.drawing).length} detail="Designer action needed" tone="amber" animatedPending />
    </div>

    <section className={tw("surface table-surface")}>
      <ListHeader
        title="Design lists"
        count={list.length}
        download={{ name: `${modelCodeOf(machineCode)} ${kind === 'MERGED' ? 'merged' : kind} list`, blocked: sheet.summary.cells ? 'Save or discard your changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        tabs={<CountTabs label="Design lists" tabs={[{ key: 'MFG', label: 'MFG list', count: mfg.length }]} value="MFG" onChange={() => undefined} />}
        search={<SearchBox value={search} onChange={setSearch} />}
        filters={filters}
        actions={<>
          <SheetSaveActions sheet={sheet} />
          <button className={tw("button button-secondary toolbar-button")} type="button" aria-pressed={panel?.kind === 'history'} onClick={() => setPanel(panel?.kind === 'history' ? null : { kind: 'history' })}><History size={16} /> Sheet history</button>
          {kind !== 'MERGED' && <a className={tw("button button-secondary toolbar-button")} href={`/api/imports/templates/${kind}`}>Download {kind} template</a>}
          {kind !== 'MERGED' && <details className="relative z-20" onToggle={(event) => {
            const box = event.currentTarget
            if (!box.open) return
            const edge = box.closest('section')?.getBoundingClientRect().left ?? 0
            setSamplesLeft(box.getBoundingClientRect().right - 240 < edge + 8)
          }}>
            <summary className={`${tw('button button-secondary')} list-none select-none [&::-webkit-details-marker]:hidden`}>Sample workbooks <span aria-hidden="true">⌄</span></summary>
            <div className={`absolute z-30 mt-2 min-w-60 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl bg-surface p-1.5 text-ink shadow-[var(--shadow-panel)] ring-1 ring-line-soft ${samplesLeft ? 'left-0' : 'right-0'}`}>
              {([['5069', 'Bolt Press Machine'], ['5070', 'Rotary Indexing Station']] as const).map(([code, name]) => <a key={code} className="block rounded-lg px-3 py-2.5 text-small font-semibold text-ink-soft transition-colors hover:bg-accent-soft hover:text-accent-ink focus-visible:bg-accent-soft focus-visible:text-accent-ink focus-visible:outline-none" href={`/api/imports/samples/${code}/${kind}`} onClick={(event) => event.currentTarget.closest('details')?.removeAttribute('open')}>Download {code} {kind} · {name}</a>)}
            </div>
          </details>}
          <button className={tw("button button-secondary toolbar-button")} type="button" onClick={() => setAdding(true)}><Plus size={16} /> Add part</button>
          {kind !== 'MERGED' && <button className={tw("button button-primary toolbar-button")} type="button" disabled={importPhase !== 'idle' && importPhase !== 'review'} onClick={() => uploadInput.current?.click()}><BusyIcon busy={importPhase === 'checking'} icon={UploadCloud} /> {importPhase === 'checking' ? 'Checking…' : `Upload ${kind} list`}</button>}
          {kind !== 'MERGED' && <input ref={uploadInput} className={tw("sr-only")} type="file" accept=".xlsx,.xls" aria-label={`Select ${kind} Excel list`} onChange={async (event) => {
            const file = event.target.files?.[0]
            if (file) {
              setImportPhase('checking'); setImportPreview(null); setImportReason(''); setImportFile(file.name)
              try { setImportPreview(await previewImport(machineCode, kind, file)); setImportPhase('review') }
              catch (error) { notify('error', error instanceof Error ? error.message : 'Could not preview workbook.'); setImportPhase('idle') }
            }
            event.target.value = ''
          }} />}
        </>}
        meta={<><SelectionHint sheet={sheet}><span><b>{visible.length}</b> of {list.length} rows · {groups.length} assemblies</span></SelectionHint>{kind === 'MERGED' ? <span className={tw("source-files")}>MFG: <b>{state.importedFiles[machineCode]?.MFG ?? 'Not imported'}</b> · STD: <b>{state.importedFiles[machineCode]?.STD ?? 'Not imported'}</b></span> : <span>Source: <b>{state.importedFiles[machineCode]?.[kind] ?? 'Not imported'}</b></span>}</>}
      />
      <ScrollableTable>
        <table className={tw(`data-table designer-table ${kind === 'MERGED' ? 'designer-table-merged' : kind === 'STD' ? 'designer-table-std' : ''}`)} {...sheet.tableProps}>
          <thead><tr><SheetHeader sheet={sheet} column={partNoColumn} className="mfg-pin-no sticky-head" /><SheetHeader sheet={sheet} column={previewColumn} className="mfg-pin-preview designer-mobile-unpin sticky-head" />{dataColumns.map((column) => <Fragment key={column.key}><SheetHeader sheet={sheet} column={column} className={column.key === 'partName' ? 'mfg-pin-name designer-mobile-unpin sticky-head' : column.fileColumns ? 'other-files-col' : undefined} />{kind === 'MERGED' && column.key === 'partName' && <th>Type</th>}</Fragment>)}<th className={tw("action-col")} data-export="skip">Action</th></tr></thead>
          <tbody>{groups.flatMap((group) => [<tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}><td colSpan={columnCount}><span className={tw("group-row-label")}><span className={tw("assembly-group-code")}>{assemblyLabel(machineCode, group.code)}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? 'part' : 'parts'}</span></span></td></tr>, ...group.parts.map((part) => <tr className={tw(`part-row ${selectedId === part.id ? 'selected-row' : ''}`)} data-selected={selectedId === part.id ? 'true' : 'false'} key={part.id}>
            <SheetCell sheet={sheet} part={part} column={partNoColumn} className="mfg-pin-no sticky-body" suffix={<RowButton part={part} open={selectedId === part.id} onToggle={toggleRow} mobile />} />
            {[previewColumn, ...dataColumns].map((column, index) => <Fragment key={column.key}>
              <SheetCell sheet={sheet} part={part} column={column} className={column.key === 'preview' ? 'mfg-pin-preview designer-mobile-unpin sticky-body' : column.key === 'partName' ? 'mfg-pin-name designer-mobile-unpin sticky-body' : column.fileColumns ? 'other-files-col' : undefined}>
                {column.fileType && <div className={column.fileColumns ? tw('other-files-stack') : undefined}>{(column.fileColumns ?? [column]).map((fileColumn) => <InlineFileCell key={fileColumn.key} part={part} type={fileColumn.fileType!} pending={fileValue(sheet.pendingValue(part.id, fileColumn.key))} removed={sheet.pendingValue(part.id, fileColumn.key) === ''} onPick={(file) => sheet.setCell(part.id, fileColumn.key, file)} onRemove={fileColumn.removeBlocked ? () => sheet.setCell(part.id, fileColumn.key, '') : undefined} removeBlocked={fileColumn.removeBlocked?.(part)} uploadBlocked={fileColumn.lockReason?.(sheet.candidateOf(part), part)} onRequestRevision={() => setRevising(part)} />)}</div>}
              </SheetCell>
              {index === 1 && kind === 'MERGED' && <td><span className={tw(`type-badge type-${part.kind.toLowerCase()}`)}>{part.kind}</span></td>}
            </Fragment>)}
            <td className={tw("action-col")}><RowButton part={part} open={selectedId === part.id} onToggle={toggleRow} /></td>
          </tr>)])}</tbody>
        </table>
        {!visible.length && <div className={tw("empty-table")}>{list.length ? <>No parts match. <button type="button" className={tw("text-link")} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></> : `No ${kind === 'MERGED' ? '' : `${kind} `}parts yet.`}</div>}
      </ScrollableTable>
      <Pagination {...paging} noun="parts" />
    </section>
    <ImportReview kind={kind} file={importFile} phase={importPhase} preview={importPreview} reason={importReason} onReason={setImportReason} onCommit={() => void commitReviewed()} onClose={() => { setImportPhase('idle'); setImportPreview(null) }} />
    {panel?.kind === 'history' && <SheetHistoryPanel sheet="Designer" onJump={jumpToCell} onClose={() => setPanel(null)} />}
    {selected && <PartPanel key={selected.id} part={selected} onClose={() => setPanel(null)} onDelete={() => setDeleting(selected)} onRevise={() => setRevising(selected)} deleteBlocked={sheet.summary.cells > 0} />}
    {deleting && <DeletePartDialog part={deleting} modelCode={machineCode} onClose={() => setDeleting(null)} onDeleted={(orderCode) => {
      setDeleting(null); setPanel(null); notify('success', `${deleting.partNo} removed from order ${orderCode}.`); void refresh()
    }} />}
    {revising && <RevisionRequestDialog part={revising} onClose={() => setRevising(null)} onRequested={(rev) => {
      setRevising(null); notify('success', `Rev ${rev} of ${revising.partNo} sent to the Director. The current drawing stays in use until it is approved.`); void refresh()
    }} />}
    {adding && <AddPartDialog machineCode={machineCode} kind="MFG" onClose={() => setAdding(false)} onCreated={(part) => {
      setAdding(false)
      notify('success', part.kind === 'MFG' ? `${part.partNo} added. Attach its PDF drawing to send it to PPC.` : `${part.partNo} added.`)
      // The sheet reveals the row once the refreshed list contains it.
      setSearch('')
      filters.clear()
      setJump({ id: part.id, field: 'Part number' })
      void refresh()
    }} />}
  </>
}

const fileValue = (value: unknown) => value instanceof File ? value : undefined

function RowButton({ part, open, onToggle, mobile = false }: { part: Part; open: boolean; onToggle: (id: string) => void; mobile?: boolean }) {
  return <button className={tw(mobile ? 'mobile-row-action' : 'table-action')} type="button" data-export="skip" aria-label={`${open ? 'Close' : 'Open'} ${part.partNo} row`} title={open ? 'Close part history' : 'Open part history'} aria-expanded={open} onMouseDown={(event) => event.stopPropagation()} onClick={() => onToggle(part.id)}>{open ? <X size={mobile ? 14 : 15} /> : <Pencil size={mobile ? 14 : 15} />}</button>
}

/** The drawing while it is locked: what locks it, the request waiting for the Director, and the earlier drawings. */
function DrawingPanel({ part, onRevise }: { part: Part; onRevise: () => void }) {
  const { refresh, notify } = useDemo()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = part.pendingRevision
  if (!part.drawing || (!pending && !drawingLockReason(part) && !part.revisions?.length)) return null
  const withdraw = async () => {
    setBusy(true); setError('')
    try {
      await withdrawRevision(pending!.id)
      notify('success', `Rev ${pending!.rev} of ${part.partNo} withdrawn.`)
      await refresh()
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not withdraw the request.') }
    finally { setBusy(false); setAsking(false) }
  }
  return <div className="my-4 grid gap-4 rounded-2xl border border-line p-4">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <h3 className="m-0 text-body font-extrabold text-ink">Drawing · Rev {part.drawing.rev ?? 0}</h3>
      <AttachmentButton attachment={part.drawing} />
      {!pending && !!part.drawingLock && <button type="button" className={`${tw('button button-secondary')} ml-auto`} onClick={onRevise}><FilePenLine size={15} aria-hidden="true" />Request revision</button>}
    </div>
    {!!part.drawingStages?.length && <ul className="m-0 grid list-none gap-1.5 p-0" aria-label="Orders with this drawing">{part.drawingStages.map((item) => <li key={item.orderCode} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-small text-ink-soft"><b className="text-ink">{orderLabel(item.orderCode)}</b>{item.stage && <StatusBadge tone={REVISION_STAGE_TONE[item.stage]}>{item.stage}</StatusBadge>}<span className="min-w-0 break-words">{item.detail}</span></li>)}</ul>}
    {pending && <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-warning-soft px-3.5 py-3 text-body text-warning-ink" role="group" aria-label={`Rev ${pending.rev} request`}>
      <p className="m-0 min-w-[200px] flex-1 break-words"><b>Rev {pending.rev} is waiting for the Director</b> · {pending.reason}<span className="block text-small">{pending.requestedBy}, {shortDate(pending.requestedAt)}</span></p>
      {asking ? <span className="ml-auto flex flex-wrap items-center gap-2"><button type="button" className={tw('button button-ghost')} disabled={busy} onClick={() => setAsking(false)}>Keep it</button><button type="button" className={`${tw('button')} border border-line bg-danger-soft text-danger-ink`} disabled={busy} onClick={() => void withdraw()}><BusyIcon busy={busy} icon={Trash2} size={14} />Withdraw and delete its files</button></span>
        : <button type="button" className={`${tw('button button-secondary')} ml-auto`} onClick={() => setAsking(true)}><Undo2 size={15} aria-hidden="true" />Withdraw request</button>}
    </div>}
    {error && <p role="alert" className={tw('q-error')}>{error}</p>}
    <DrawingVersions versions={part.revisions} />
  </div>
}

function PartPanel({ part, onClose, onDelete, onRevise, deleteBlocked }: { part: Part; onClose: () => void; onDelete: () => void; onRevise: () => void; deleteBlocked: boolean }) {
  const { state } = useDemo()
  return <section className={tw("surface editor-surface")} data-row-editor aria-label={`Part ${part.partNo}`}>
    <div className={tw("editor-header")}><div><div className={tw("section-kicker")}>DESIGNER / PART HISTORY</div><h2>{part.partNo} <span>· {part.partName}</span></h2><p>{part.assemblyName} · {part.quantity} required · {part.material}</p></div><button className={tw("icon-button")} type="button" onClick={onClose} aria-label="Close part history"><X size={18} /></button></div>
    <DrawingPanel part={part} onRevise={onRevise} />
    <PartHistory state={state} part={part} />
    <div className="mt-4 flex justify-end border-t border-line pt-4"><button className={`${tw('button')} border border-line bg-danger-soft text-danger-ink`} type="button" disabled={deleteBlocked} title={deleteBlocked ? 'Save or discard sheet changes first.' : undefined} onClick={onDelete}><Trash2 size={16} />Delete from an order…</button></div>
  </section>
}
