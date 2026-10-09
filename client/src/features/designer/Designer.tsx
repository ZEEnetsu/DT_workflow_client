import { tw } from '../../shared/styles/classes'
import { Fragment, useEffect, useRef, useState } from 'react'
import { CheckCircle2, FileCheck2, FilePlus2, History, Layers3, Pencil, UploadCloud, X } from 'lucide-react'
import { demoUsers } from '../../data/demo'
import { selectDesignerParts, type ListView } from './designer-list'
import { groupPartsByAssembly } from '../../domain/grouping'
import { InlineFileCell } from './InlineFileCell'
import { designerColumns, priorities, stdColumns } from './columns'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { SelectionHint, SheetCell, SheetFooter, SheetHeader } from '../../shared/sheet/SheetParts'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { useSheet } from '../../shared/sheet/useSheet'
import { useDemo } from '../../state/store'
import { commitImport, previewImport, type ImportPreview } from '../../lib/workflow-api'
import type { Part, Priority } from '../../domain/types'
import { DemoHint, PageHeading, PartHistory, SearchBox, StatCard } from '../../shared/components/ui'

type Panel = { kind: 'part'; id: string } | { kind: 'history' } | null

export function DesignerPage() {
  const { state, refresh, notify } = useDemo()
  const [kind, setKind] = useState<ListView>('MFG')
  const [search, setSearch] = useState('')
  const [priority, setPriority] = useState<Priority | 'All priorities'>('All priorities')
  const [panel, setPanel] = useState<Panel>(null)
  const uploadInput = useRef<HTMLInputElement>(null)
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null)
  const [importFile, setImportFile] = useState('')
  const [importReason, setImportReason] = useState('')
  const [importBusy, setImportBusy] = useState(false)
  const machineCode = state.selectedMachineCode
  const { list, visible } = selectDesignerParts(state.parts, machineCode, kind, search, priority)
  const selectedId = panel?.kind === 'part' ? panel.id : null
  const selected = state.parts.find((part) => part.id === selectedId && part.machineCode === machineCode)
  const mfg = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG')
  const groups = groupPartsByAssembly(visible)
  const columns = kind === 'STD' ? stdColumns : designerColumns
  const sheet = useSheet({ sheet: 'Designer', user: demoUsers.designer, rows: groups.flatMap((group) => group.parts), columns, allColumns: designerColumns })
  const [partNoColumn, previewColumn, ...dataColumns] = columns
  // Part no., Preview, the merged list's Type, the data columns, then Action.
  const columnCount = columns.length + (kind === 'MERGED' ? 1 : 0) + 1
  const toggleRow = (id: string) => setPanel(selectedId === id ? null : { kind: 'part', id })
  useEffect(() => setPanel(null), [machineCode])
  useEffect(() => {
    if (!panel) return
    const frame = requestAnimationFrame(() => document.querySelector('[data-row-editor]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [panel])

  const jumpToCell = (partId: string, field: string) => {
    const part = state.parts.find((item) => item.id === partId)
    if (!part) return
    if (kind !== 'MERGED' && part.kind !== kind) setKind(part.kind)
    setSearch('')
    setPriority('All priorities')
    sheet.revealCell(partId, field)
  }

  return <>
    <PageHeading eyebrow={`ENGINEERING / ${machineCode}`} title="Design control" description="Manage source lists by assembly, correct part details, and attach drawings for PPC." />
    <div className={tw("stat-grid")}>
      <StatCard icon={<Layers3 size={19} />} label="MFG parts" value={mfg.length} detail="Manufacturing list" />
      <StatCard icon={<FileCheck2 size={19} />} label="Drawings attached" value={mfg.filter((part) => !!part.drawing).length} detail="Available to PPC" tone="green" />
      <StatCard icon={<FilePlus2 size={19} />} label="Pending drawings" value={mfg.filter((part) => !part.drawing).length} detail="Designer action needed" tone="amber" animatedPending />
      <StatCard icon={<CheckCircle2 size={19} />} label="STD parts" value={state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'STD').length} detail="Standard items list" tone="purple" />
    </div>

    <section className={tw("surface table-surface")}>
      <div className={tw("surface-topline")}><div><span className={tw("section-kicker")}>PART REGISTER / {machineCode}</span><h2>Design lists</h2><p>Parts are grouped by assembly. Edit cells in place and save them together; overwriting a saved value asks for a reason.</p></div></div>
      <div className={tw("list-toolbar")}>
        <div className={tw("segmented")} role="tablist" aria-label="Design lists">
          {(['MFG', 'STD', 'MERGED'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={kind === item} onClick={() => setKind(item)}>{item === 'MERGED' ? 'Merged list' : `${item} list`} <span>{state.parts.filter((part) => part.machineCode === machineCode && (item === 'MERGED' || part.kind === item)).length}</span></button>)}
        </div>
        <div className={tw("toolbar-right")}>
          <SearchBox value={search} onChange={setSearch} />
          <select className={tw("toolbar-select")} aria-label="Filter by priority" value={priority} onChange={(event) => setPriority(event.target.value as Priority | 'All priorities')}><option>All priorities</option>{priorities.map((item) => <option key={item}>{item}</option>)}</select>
          <button className={tw("button button-secondary toolbar-button")} type="button" aria-pressed={panel?.kind === 'history'} onClick={() => setPanel(panel?.kind === 'history' ? null : { kind: 'history' })}><History size={16} /> Sheet history</button>
          {kind !== 'MERGED' && <button className={tw("button button-primary toolbar-button")} type="button" onClick={() => uploadInput.current?.click()}><UploadCloud size={16} /> Upload {kind} list</button>}
          {kind !== 'MERGED' && <a className={tw("button button-secondary toolbar-button")} href={`/api/imports/templates/${kind}`}>Download {kind} template</a>}
          {kind !== 'MERGED' && <details className="relative z-20 max-[640px]:col-span-full">
            <summary className={`${tw('button button-secondary')} list-none select-none [&::-webkit-details-marker]:hidden max-[640px]:w-full`}>Sample workbooks <span aria-hidden="true">⌄</span></summary>
            <div className="absolute right-0 z-30 mt-2 min-w-60 overflow-hidden rounded-xl bg-surface p-1.5 text-ink shadow-[var(--shadow-panel)] ring-1 ring-line-soft max-[640px]:left-0">
              {([['5069', 'Bolt Press Machine'], ['5070', 'Rotary Indexing Station']] as const).map(([code, name]) => <a key={code} className="block rounded-lg px-3 py-2.5 text-xs font-semibold text-ink-soft transition-colors hover:bg-accent-soft hover:text-accent focus-visible:bg-accent-soft focus-visible:text-accent focus-visible:outline-none" href={`/api/imports/samples/${code}/${kind}`} onClick={(event) => event.currentTarget.closest('details')?.removeAttribute('open')}>Download {code} {kind} · {name}</a>)}
              <p className="px-3 py-2 text-[10px] leading-relaxed text-muted">Select the matching machine before importing.</p>
            </div>
          </details>}
          {kind !== 'MERGED' && <input ref={uploadInput} className={tw("sr-only")} type="file" accept=".xlsx,.xls" aria-label={`Select ${kind} Excel list`} onChange={async (event) => {
            const file = event.target.files?.[0]
            if (file) {
              setImportBusy(true); setImportPreview(null); setImportFile(file.name)
              try { setImportPreview(await previewImport(machineCode, kind, file)) }
              catch (error) { notify('error', error instanceof Error ? error.message : 'Could not preview workbook.') }
              finally { setImportBusy(false) }
            }
            event.target.value = ''
          }} />}
        </div>
      </div>
      <div className={tw("list-meta")}><SelectionHint sheet={sheet}><span><b>{visible.length}</b> of {list.length} rows across {groups.length} assemblies</span></SelectionHint>{kind === 'MERGED' ? <span className={tw("source-files")}>MFG source: <b>{state.importedFiles[machineCode]?.MFG ?? 'Not selected'}</b> · STD source: <b>{state.importedFiles[machineCode]?.STD ?? 'Not selected'}</b></span> : <span>Source file: <b>{state.importedFiles[machineCode]?.[kind] ?? 'Not selected'}</b></span>}</div>
      <ScrollableTable>
        <table className={tw(`data-table designer-table ${kind === 'MERGED' ? 'designer-table-merged' : kind === 'STD' ? 'designer-table-std' : ''}`)} {...sheet.tableProps}>
          <thead><tr><SheetHeader sheet={sheet} column={partNoColumn} className="sticky-col sticky-head" /><SheetHeader sheet={sheet} column={previewColumn} />{kind === 'MERGED' && <th>Type</th>}{dataColumns.map((column) => <SheetHeader key={column.key} sheet={sheet} column={column} />)}<th className={tw("action-col")}>Action</th></tr></thead>
          <tbody>{groups.flatMap((group) => [<tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}><td colSpan={columnCount}><span className={tw("assembly-group-code")}>{machineCode}-{group.code}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? 'part' : 'parts'}</span></td></tr>, ...group.parts.map((part) => <tr className={tw(`part-row ${selectedId === part.id ? 'selected-row' : ''}`)} data-selected={selectedId === part.id ? 'true' : 'false'} key={part.id}>
            <SheetCell sheet={sheet} part={part} column={partNoColumn} className="sticky-col sticky-body" suffix={<RowButton part={part} open={selectedId === part.id} onToggle={toggleRow} mobile />} />
            {[previewColumn, ...dataColumns].map((column, index) => <Fragment key={column.key}>
              {index === 1 && kind === 'MERGED' && <td><span className={tw(`type-badge type-${part.kind.toLowerCase()}`)}>{part.kind}</span></td>}
              <SheetCell sheet={sheet} part={part} column={column}>
                {column.fileType && <InlineFileCell part={part} type={column.fileType} pending={fileValue(sheet.pendingValue(part.id, column.key))} onPick={(file) => sheet.setCell(part.id, column.key, file)} />}
              </SheetCell>
            </Fragment>)}
            <td className={tw("action-col")}><RowButton part={part} open={selectedId === part.id} onToggle={toggleRow} /></td>
          </tr>)])}</tbody>
        </table>
        {!visible.length && <div className={tw("empty-table")}>No parts match this search. Clear the filters to see the list again.</div>}
      </ScrollableTable>
      <SheetFooter sheet={sheet}>
        <div className={tw("surface-foot")}><DemoHint>Click or drag to select cells, click a header for the whole column, double-click to edit every selected cell · Ctrl+V pastes from Excel · Ctrl+Z undoes.</DemoHint><span>Scroll sideways to see every column →</span></div>
      </SheetFooter>
    </section>
    {(importBusy || importPreview) && <section className="mt-5 rounded-2xl bg-surface p-6 shadow-sm" aria-label="Import review">
      <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted">{kind} workbook review</p><h2 className="mt-1 text-xl font-semibold text-ink">{importFile}</h2></div><button type="button" aria-label="Close import review" onClick={() => setImportPreview(null)}><X size={18} /></button></div>
      {importBusy ? <p className="mt-4 text-muted">Checking workbook…</p> : importPreview && <>
        <p className="mt-4 text-sm text-ink-soft">{importPreview.summary.add} new · {importPreview.summary.update} changed · {importPreview.summary.unchanged} unchanged{importPreview.summary.previews !== undefined && <> · {importPreview.summary.previews} with preview pictures</>}</p>
        {!!importPreview.issues.length && <div className="mt-4 max-h-56 overflow-auto rounded-xl bg-danger-soft p-4 text-sm text-danger-ink" role="alert">{importPreview.issues.map((issue, index) => <p key={index}>Row {issue.row}, {issue.column}: {issue.message}</p>)}</div>}
        {!importPreview.issues.length && <div className="mt-4 max-h-64 overflow-auto text-sm text-ink-soft">{importPreview.preview.map((row) => <div key={row.row} className="flex gap-4 border-b border-line-soft py-2"><strong className="min-w-40 text-ink">{row.partNo}</strong><span>{row.action === 'add' ? (row.picture ? 'New part with preview' : 'New part') : row.changes.length ? row.changes.map((change) => `${change.field}: ${String(change.before || '—')} → ${String(change.after || '—')}`).join(' · ') : 'Unchanged'}</span></div>)}</div>}
        {!!importPreview.id && <div className="mt-5 flex flex-wrap items-end gap-3">{importPreview.requiresReason ? <label className="min-w-64 flex-1 text-sm text-ink">Reason for corrections<input className="mt-2 w-full rounded-xl bg-input px-3 py-2 outline outline-1 outline-line focus:outline-accent" value={importReason} onChange={(event) => setImportReason(event.target.value)} /></label> : <p className="mr-auto text-sm text-muted">No correction reason needed. Changes will still be recorded.</p>}<button className={tw('button button-primary')} disabled={!!importPreview.requiresReason && !importReason.trim() || importBusy} onClick={async () => { if (!importPreview.id) return; setImportBusy(true); try { await commitImport(importPreview.id, importPreview.requiresReason ? importReason : ''); await refresh(); setImportPreview(null); setImportReason(''); notify('success', 'Workbook imported with history.') } catch (error) { notify('error', error instanceof Error ? error.message : 'Import failed.') } finally { setImportBusy(false) } }}>Commit reviewed import</button></div>}
      </>}
    </section>}
    {panel?.kind === 'history' && <SheetHistoryPanel sheet="Designer" onJump={jumpToCell} onClose={() => setPanel(null)} />}
    {selected && <PartPanel key={selected.id} part={selected} onClose={() => setPanel(null)} />}
  </>
}

const fileValue = (value: unknown) => value instanceof File ? value : undefined

function RowButton({ part, open, onToggle, mobile = false }: { part: Part; open: boolean; onToggle: (id: string) => void; mobile?: boolean }) {
  return <button className={tw(mobile ? 'mobile-row-action' : 'table-action')} type="button" aria-label={`${open ? 'Close' : 'Open'} ${part.partNo} row`} title={open ? 'Close part history' : 'Open part history'} aria-expanded={open} onMouseDown={(event) => event.stopPropagation()} onClick={() => onToggle(part.id)}>{open ? <X size={mobile ? 14 : 15} /> : <Pencil size={mobile ? 14 : 15} />}</button>
}

function PartPanel({ part, onClose }: { part: Part; onClose: () => void }) {
  const { state } = useDemo()
  return <section className={tw("surface editor-surface")} data-row-editor aria-label={`Part ${part.partNo}`}>
    <div className={tw("editor-header")}><div><div className={tw("section-kicker")}>DESIGNER / PART HISTORY</div><h2>{part.partNo} <span>· {part.partName}</span></h2><p>{part.assemblyName} · {part.quantity} required · {part.material}. Edit values directly in the sheet; every saved change is listed here.</p></div><button className={tw("icon-button")} type="button" onClick={onClose} aria-label="Close part history"><X size={18} /></button></div>
    <PartHistory state={state} part={part} />
  </section>
}
