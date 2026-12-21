import { useEffect, useMemo, useRef, useState } from 'react'
import { I } from '../../shared/ui/icons'
import { demoUsers } from '../../data/demo'
import { designerFilterFields, selectDesignerParts } from './designer-list'
import { groupPartsByAssembly } from '../../domain/grouping'
import { assemblyLabel, modelCodeOf } from '../../domain/orders'
import { InlineFileCell } from './InlineFileCell'
import { designerColumns } from './columns'
import { SheetCell, SheetHeader } from '../../shared/sheet/SheetParts'
import { SheetSaveActions } from '../../shared/sheet/SheetSave'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { splitKey, useSheet, type SheetColumn, type SheetController } from '../../shared/sheet/useSheet'
import { useDemo } from '../../state/store'
import { commitImport, previewImport, type ImportPreview } from '../../lib/workflow-api'
import type { Part } from '../../domain/types'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { useListFilters } from '../../shared/components/Filters'
import { ImportReview, type ImportPhase } from './ImportReview'
import { AddPartDialog } from './AddPartDialog'
import { DeletePartDialog } from './DeletePartDialog'
import { designSheetIssues } from './design-sheet-rules'
import { RevisionRequestDialog } from './RevisionRequestDialog'
import { DesignerPartPanel } from './DesignerPartPanel'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { CountTabs } from '../../shared/ui/CountTabs'
import { SheetPage } from '../../shared/ui/SheetPage'
import { GroupRow, SheetState, SheetTable, useFolds } from '../../shared/ui/SheetTable'
import { useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Button } from '../../shared/ui/Button'
import { Note } from '../../shared/ui/Status'
import { tw } from '../../shared/styles/classes'

type DesignTab = 'all' | 'todo' | 'attached' | 'revision'
const inTab: Record<DesignTab, (part: Part) => boolean> = {
  all: () => true,
  todo: (part) => !part.drawing,
  attached: (part) => !!part.drawing,
  revision: (part) => !!part.pendingRevision,
}
const SAMPLES = [['5069', 'Bolt Press Machine'], ['5070', 'Rotary Indexing Station']] as const
/** The server answers a download link with the file itself, so the page stays where it is. */
function download(href: string) {
  const link = document.createElement('a')
  link.href = href
  link.download = ''
  document.body.append(link)
  link.click()
  link.remove()
}
/** Part no., Preview and Part name stay in view when the sheet scrolls sideways; on phones only Part no. */
const PIN: Record<string, string> = { partNo: 'mfg-pin-no', preview: 'mfg-pin-preview designer-mobile-unpin', partName: 'mfg-pin-name designer-mobile-unpin' }
const fileValue = (value: unknown) => value instanceof File ? value : undefined

export function DesignerPage() {
  const { state, refresh, notify, loadedAt } = useDemo()
  const [tab, setTab] = useState<DesignTab>('all')
  const [search, setSearch] = useState('')
  // What stands beside the sheet: one part's details or the sheet history.
  const [openPart, setOpenPart] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [jump, setJump] = useState<{ id: string; field: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Part | null>(null)
  const [revising, setRevising] = useState<Part | null>(null)
  const uploadInput = useRef<HTMLInputElement>(null)
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null)
  const [importFile, setImportFile] = useState('')
  const [importReason, setImportReason] = useState('')
  const [importPhase, setImportPhase] = useState<ImportPhase>('idle')
  const beside = useDetailsBeside()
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
  const { list, visible: found } = selectDesignerParts(state.parts, machineCode, 'MFG', search)
  const searched = found.filter(inTab[tab])
  const filterFields = useMemo(() => designerFilterFields('MFG'), [])
  const filters = useListFilters(filterFields, searched)
  const visible = filters.apply(searched)
  const paging = usePagination(visible, `${machineCode}|${tab}|${search}|${JSON.stringify(filters.selected)}`)
  const folds = useFolds(paging.exporting)
  const groups = groupPartsByAssembly(paging.rows)
  // The heading counts the whole assembly, also the parts on the next page.
  const sizeOf = useMemo(() => new Map(groupPartsByAssembly(visible).map((group) => [group.key, group.parts.length])), [visible])
  const selected = list.find((part) => part.id === openPart)
  const columns = useMemo(() => designerColumns.filter((column) => !column.visibleColumnKey).map((column) =>
    column.fileType ? column : { ...column, lockReason: (_candidate: Part, saved: Part) => saved.dataLockReason ?? null }), [])
  const sheet = useSheet({ sheet: 'Designer', user: demoUsers.designer, rows: groups.flatMap((group) => folds.isOpen(group.key) ? group.parts : []), columns, allColumns: designerColumns, validate: designSheetIssues })

  useEffect(() => {
    if (!jump) return
    const index = visible.findIndex((part) => part.id === jump.id)
    if (index < 0) return
    const targetPage = Math.floor(index / paging.size) + 1
    if (paging.page !== targetPage) { paging.setPage(targetPage); return }
    folds.open(groupPartsByAssembly([visible[index]])[0].key)
    sheet.revealCell(jump.id, jump.field)
    setJump(null)
  }, [jump, visible])
  // Assemblies and materials differ per model, so the view starts over.
  useOnChange([machineCode], () => { setOpenPart(null); setShowHistory(false); setTab('all'); filters.clear() })

  const lastOpen = useRef(openPart)
  const openDetails = (id: string) => { setShowHistory(false); setOpenPart(id) }
  /** Details that stand beside the sheet follow the row the user works in. */
  const follow = (id: string) => { if (beside && openPart && openPart !== id) setOpenPart(id) }
  const activePart = sheet.active ? splitKey(sheet.active).partId : null
  useOnChange([activePart], () => { if (activePart) follow(activePart) })
  if (openPart) lastOpen.current = openPart
  useSideButton('part details', visible.length ? () => openDetails((visible.find((part) => part.id === activePart) ?? visible.find((part) => part.id === lastOpen.current) ?? visible[0]).id) : undefined)

  const showAll = () => { setTab('all'); setSearch(''); filters.clear() }
  const jumpToCell = (partId: string, field: string) => {
    const part = state.parts.find((item) => item.id === partId)
    if (part?.kind !== 'MFG') return
    showAll()
    setJump({ id: partId, field })
  }
  const countOf = (key: DesignTab) => list.filter(inTab[key]).length
  const source = state.importedFiles[machineCode]?.MFG
  const busy = importPhase !== 'idle' && importPhase !== 'review'

  return <>
    <SheetPage
      title="Design control"
      line={<>Source: <b>{source ?? 'Not imported'}</b></>}
      notices={model && !model.openOrders.length && <Note signal="idle">No open orders on this model: changes apply to future orders only.</Note>}
      tabs={<CountTabs<DesignTab> label="Parts" value={tab} onChange={setTab} tabs={[
        { key: 'all', label: 'All parts', count: list.length },
        { key: 'todo', label: 'Needs drawing', count: countOf('todo'), signal: 'todo' },
        { key: 'attached', label: 'Has drawing', count: countOf('attached') },
        { key: 'revision', label: 'At Director', count: countOf('revision'), signal: 'hold' },
      ]} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search parts' }}
      filters={filters}
      loadedAt={loadedAt}
      download={{ name: `${modelCodeOf(machineCode)} MFG list`, blocked: sheet.summary.cells ? 'Save or discard your changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      downloadIn="more"
      moreWidth={272}
      more={[
        { group: 'Workbook', label: busy ? 'Checking the workbook…' : 'Upload MFG list…', icon: I.up, disabled: busy, onSelect: () => uploadInput.current?.click() },
        { group: 'Download', label: 'MFG template', icon: I.sheet, onSelect: () => download('/api/imports/templates/MFG') },
        ...SAMPLES.map(([code, name]) => ({ group: 'Download', label: `Sample · ${code} ${name}`, icon: I.sheet, onSelect: () => download(`/api/imports/samples/${code}/MFG`) })),
        { label: 'Sheet history', icon: I.history, onSelect: () => { setOpenPart(null); setShowHistory(true) } },
      ]}
      actions={<>
        <Button kind="main" icon={I.partAdd} onClick={() => setAdding(true)}>Add part</Button>
        <input ref={uploadInput} className="sr-only" type="file" accept=".xlsx,.xls" tabIndex={-1} aria-label="Select MFG Excel list" onChange={async (event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          setImportPhase('checking'); setImportPreview(null); setImportReason(''); setImportFile(file.name)
          try { setImportPreview(await previewImport(machineCode, 'MFG', file)); setImportPhase('review') }
          catch (error) { notify('error', error instanceof Error ? error.message : 'Could not preview workbook.'); setImportPhase('idle') }
        }} />
      </>}
    >
      <SheetTable width={1690} className="dz-sheet" {...sheet.tableProps} state={!visible.length && <SheetState noun="parts" filtered={!!list.length} onShowAll={showAll} title="No MFG parts yet">
        Upload the MFG list, or add parts one by one.
      </SheetState>}>
        <thead><tr>{columns.map((column) => <SheetHeader key={column.key} sheet={sheet} column={column} className={column.key in PIN ? `${PIN[column.key]} sticky-head` : column.fileColumns ? 'other-files-col' : undefined} />)}</tr></thead>
        <tbody>
          {groups.flatMap((group) => {
            const size = sizeOf.get(group.key) ?? group.parts.length
            const count = `${size} ${size === 1 ? 'part' : 'parts'}`
            return [
              <GroupRow key={`assembly-${group.key}`} columns={columns.length} name={group.name} open={folds.isOpen(group.key)} onToggle={() => folds.toggle(group.key)}
                note={`${assemblyLabel(machineCode, group.code)}, ${count}`} exportAs={`${assemblyLabel(machineCode, group.code)} · ${group.name} · ${count}`} />,
              ...(folds.isOpen(group.key) ? group.parts : []).map((part) => <PartRow key={part.id} {...{ part, sheet, columns }} open={openPart === part.id} onOpen={openDetails} onFollow={follow} />),
            ]
          })}
        </tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" selection={{
      count: sheet.selectionCount, onClear: sheet.clearSelection,
      choose: sheet.selectionColumn && { label: `Choose a ${sheet.selectionColumn.label.toLowerCase()}`, onSelect: sheet.chooseForSelection },
    }} />
    <SheetSaveActions sheet={sheet} />
    <ImportReview kind="MFG" file={importFile} phase={importPhase} preview={importPreview} reason={importReason} onReason={setImportReason} onCommit={() => void commitReviewed()} onClose={() => { setImportPhase('idle'); setImportPreview(null) }} />
    {showHistory && <SheetHistoryPanel sheet="Designer" onJump={jumpToCell} onClose={() => setShowHistory(false)} />}
    {selected && <DesignerPartPanel key={selected.id} part={selected} unsaved={sheet.summary.cells > 0} onClose={() => setOpenPart(null)}
      onDelete={() => setDeleting(selected)} onRevise={() => setRevising(selected)} />}
    {deleting && <DeletePartDialog part={deleting} modelCode={machineCode} onClose={() => setDeleting(null)} onDeleted={(orderCode) => {
      setDeleting(null); setOpenPart(null); notify('success', `${deleting.partNo} removed from order ${orderCode}.`); void refresh()
    }} />}
    {revising && <RevisionRequestDialog part={revising} onClose={() => setRevising(null)} onRequested={(rev) => {
      setRevising(null); notify('success', `Rev ${rev} of ${revising.partNo} sent to the Director. The current drawing stays in use until it is approved.`); void refresh()
    }} />}
    {adding && <AddPartDialog machineCode={machineCode} kind="MFG" onClose={() => setAdding(false)} onCreated={(part) => {
      setAdding(false)
      notify('success', part.kind === 'MFG' ? `${part.partNo} added. Attach its PDF drawing to send it to PPC.` : `${part.partNo} added.`)
      // The sheet reveals the row once the refreshed list contains it.
      showAll()
      setJump({ id: part.id, field: 'Part number' })
      void refresh()
    }} />}
  </>
}

function PartRow({ part, sheet, columns, open, onOpen, onFollow }: {
  part: Part; sheet: SheetController; columns: SheetColumn[]; open: boolean; onOpen: (id: string) => void; onFollow: (id: string) => void
}) {
  return <tr className={tw(`part-row ${open ? 'selected-row' : ''}`)} data-selected={open ? 'true' : 'false'} onClick={() => onFollow(part.id)}>
    {columns.map((column) => <SheetCell key={column.key} sheet={sheet} part={part} column={column}
      className={column.key in PIN ? `${PIN[column.key]} sticky-body` : column.fileColumns ? 'other-files-col' : undefined}
      suffix={column.key === 'partNo' && <button type="button" className="dz-open" data-export="skip" aria-label={`Open ${part.partNo} details`} title="Details, revisions and history" aria-haspopup="dialog" aria-expanded={open}
        onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onOpen(part.id) }}><I.open size={14} aria-hidden="true" /></button>}>
      {column.fileType && <div className={column.fileColumns ? tw('other-files-stack') : undefined}>{(column.fileColumns ?? [column]).map((fileColumn) => {
        const pending = sheet.pendingValue(part.id, fileColumn.key)
        return <InlineFileCell key={fileColumn.key} part={part} type={fileColumn.fileType!} pending={fileValue(pending)} removed={pending === ''}
          onPick={(file) => sheet.setCell(part.id, fileColumn.key, file)} onRemove={fileColumn.removeBlocked ? () => sheet.setCell(part.id, fileColumn.key, '') : undefined}
          removeBlocked={fileColumn.removeBlocked?.(part)} uploadBlocked={fileColumn.lockReason?.(sheet.candidateOf(part), part)} upload={sheet.uploadOf(part.id, fileColumn.key)} onDetails={() => onOpen(part.id)} />
      })}</div>}
    </SheetCell>)}
  </tr>
}
