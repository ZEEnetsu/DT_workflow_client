import { tw } from '../../shared/styles/classes'
import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, FileCheck2, FilePlus2, Layers3, Pencil, Plus, UploadCloud, X } from 'lucide-react'
import { demoUsers } from '../../data/demo'
import { selectDesignerParts, type ListView } from './designer-list'
import { groupPartsByAssembly } from '../../domain/grouping'
import { InlineFileCell } from './InlineFileCell'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { useDemo } from '../../state/store'
import { saveAttachment } from '../../lib/storage'
import type { Part, Priority } from '../../domain/types'
import { DemoHint, Field, PageHeading, PartHistory, PriorityBadge, SearchBox, StatCard } from '../../shared/components/ui'

const priorities: Priority[] = ['Urgent', 'High', 'Normal']

export function DesignerPage() {
  const { state, importDemoList, savePart } = useDemo()
  const [kind, setKind] = useState<ListView>('MFG')
  const [search, setSearch] = useState('')
  const [priority, setPriority] = useState<Priority | 'All priorities'>('All priorities')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const uploadInput = useRef<HTMLInputElement>(null)
  const machineCode = state.selectedMachineCode
  const { list, visible } = selectDesignerParts(state.parts, machineCode, kind, search, priority)
  const selected = state.parts.find((part) => part.id === selectedId && part.machineCode === machineCode && (kind === 'MERGED' || part.kind === kind))
  const mfg = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG')
  const groups = groupPartsByAssembly(visible)
  useEffect(() => setSelectedId(null), [machineCode])
  useEffect(() => {
    if (!selectedId) return
    const frame = requestAnimationFrame(() => document.querySelector('[data-row-editor]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [selectedId])

  return <>
    <PageHeading eyebrow={`ENGINEERING / ${machineCode}`} title="Design control" description="Manage source lists by assembly, correct part details, and attach drawings for PPC." />
    <div className={tw("stat-grid")}>
      <StatCard icon={<Layers3 size={19} />} label="MFG parts" value={mfg.length} detail="Manufacturing list" />
      <StatCard icon={<FileCheck2 size={19} />} label="Drawings attached" value={mfg.filter((part) => !!part.drawing).length} detail="Available to PPC" tone="green" />
      <StatCard icon={<FilePlus2 size={19} />} label="Pending drawings" value={mfg.filter((part) => !part.drawing).length} detail="Designer action needed" tone="amber" animatedPending />
      <StatCard icon={<CheckCircle2 size={19} />} label="STD parts" value={state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'STD').length} detail="Standard items list" tone="purple" />
    </div>

    <section className={tw("surface table-surface")}>
      <div className={tw("surface-topline")}><div><span className={tw("section-kicker")}>PART REGISTER / {machineCode}</span><h2>Design lists</h2><p>Parts are grouped by assembly. Every saved correction keeps its previous value.</p></div></div>
      <div className={tw("list-toolbar")}>
        <div className={tw("segmented")} role="tablist" aria-label="Design lists">
          {(['MFG', 'STD', 'MERGED'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={kind === item} onClick={() => { setKind(item); setSelectedId(null) }}>{item === 'MERGED' ? 'Merged list' : `${item} list`} <span>{state.parts.filter((part) => part.machineCode === machineCode && (item === 'MERGED' || part.kind === item)).length}</span></button>)}
        </div>
        <div className={tw("toolbar-right")}>
          <SearchBox value={search} onChange={setSearch} />
          <select className={tw("toolbar-select")} aria-label="Filter by priority" value={priority} onChange={(event) => setPriority(event.target.value as Priority | 'All priorities')}><option>All priorities</option>{priorities.map((item) => <option key={item}>{item}</option>)}</select>
          {kind !== 'MERGED' && <button className={tw("button button-primary toolbar-button")} type="button" onClick={() => uploadInput.current?.click()}><UploadCloud size={16} /> Upload {kind} list</button>}
          {kind !== 'MERGED' && <input ref={uploadInput} className={tw("sr-only")} type="file" accept=".xlsx" aria-label={`Select ${kind} Excel list`} onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) importDemoList(kind, file.name, demoUsers.designer)
            event.target.value = ''
          }} />}
        </div>
      </div>
      <div className={tw("list-meta")}><span><b>{visible.length}</b> of {list.length} rows across {groups.length} assemblies</span>{kind === 'MERGED' ? <span className={tw("source-files")}>MFG source: <b>{state.importedFiles[machineCode]?.MFG ?? 'Not selected'}</b> · STD source: <b>{state.importedFiles[machineCode]?.STD ?? 'Not selected'}</b></span> : <span>Source file: <b>{state.importedFiles[machineCode]?.[kind] ?? 'Not selected'}</b></span>}</div>
      <ScrollableTable>
        <table className={tw(`data-table designer-table ${kind === 'MERGED' ? 'designer-table-merged' : kind === 'STD' ? 'designer-table-std' : ''}`)}>
          <thead><tr><th className={tw("sticky-col sticky-head")}>Part no.</th>{kind === 'MERGED' && <th>Type</th>}<th>Part name</th><th>Assembly name</th><th>Priority</th><th className={tw("number-col")}>Qty</th><th>Material</th>{kind !== 'STD' && <><th>Hardening</th><th>Surface treatment</th><th>Drawn by</th><th>Drawing PDF</th><th>STEP file</th></>}<th className={tw("action-col")}>Action</th></tr></thead>
          <tbody>{groups.flatMap((group) => [<tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}><td colSpan={kind === 'MERGED' ? 13 : kind === 'MFG' ? 12 : 7}><span className={tw("assembly-group-code")}>{machineCode}-{group.code}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? 'part' : 'parts'}</span></td></tr>, ...group.parts.map((part) => <tr className={tw(`part-row ${selectedId === part.id ? 'selected-row' : ''}`)} data-selected={selectedId === part.id ? 'true' : 'false'} key={part.id}>
            <td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{part.partNo}</span><button className={tw("mobile-row-action")} type="button" aria-label={`${selectedId === part.id ? 'Close' : 'Edit'} ${part.partNo} row`} title={selectedId === part.id ? 'Close row' : 'Edit row'} aria-expanded={selectedId === part.id} onClick={() => setSelectedId(selectedId === part.id ? null : part.id)}>{selectedId === part.id ? <X size={14} /> : <Pencil size={14} />}</button></td>
            {kind === 'MERGED' && <td><span className={tw(`type-badge type-${part.kind.toLowerCase()}`)}>{part.kind}</span></td>}
            <td><strong className={tw("part-name")}>{part.partName}</strong></td>
            <td>{part.assemblyName}</td>
            <td><PriorityBadge priority={part.priority} /></td>
            <td className={tw("number-col quantity-cell")}>{part.quantity}</td>
            <td>{part.material}</td>
            {kind !== 'STD' && (part.kind === 'MFG' ? <><td>{part.hardening || <span className={tw("muted-cell")}>—</span>}</td><td>{part.surfaceTreatment || <span className={tw("muted-cell")}>—</span>}</td><td>{part.drawnBy || <span className={tw("muted-cell")}>—</span>}</td><td><InlineFileCell part={part} type="PDF" /></td><td><InlineFileCell part={part} type="STEP" /></td></> : <><td className={tw("muted-cell")}>—</td><td className={tw("muted-cell")}>—</td><td className={tw("muted-cell")}>—</td><td className={tw("muted-cell")}>—</td><td className={tw("muted-cell")}>—</td></>)}
            <td className={tw("action-col")}><button className={tw("table-action")} type="button" aria-label={`${selectedId === part.id ? 'Close' : 'Edit'} ${part.partNo} row`} title={selectedId === part.id ? 'Close row' : 'Edit row'} aria-expanded={selectedId === part.id} onClick={() => setSelectedId(selectedId === part.id ? null : part.id)}>{selectedId === part.id ? <X size={15} /> : <Pencil size={15} />}</button></td>
          </tr>)])}</tbody>
        </table>
        {!visible.length && <div className={tw("empty-table")}>No parts match this search. Clear the filters to see the list again.</div>}
      </ScrollableTable>
      <div className={tw("surface-foot")}><DemoHint>Excel import adds three sample rows; workbook contents are not parsed.</DemoHint><span>Scroll sideways to see every column →</span></div>
    </section>
    {selected && <DesignerEditor key={selected.id} part={selected} onClose={() => setSelectedId(null)} onSave={(next, reason) => {
      const saved = savePart(next, reason, demoUsers.designer)
      if (saved) setSelectedId(null)
      return saved
    }} />}
  </>
}

function DesignerEditor({ part, onClose, onSave }: { part: Part; onClose: () => void; onSave: (part: Part, reason: string) => boolean }) {
  const { state } = useDemo()
  const [draft, setDraft] = useState<Part>(part)
  const [reason, setReason] = useState('')
  const [pdf, setPdf] = useState<File | null>(null)
  const [step, setStep] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const [fileError, setFileError] = useState('')
  const setField = <K extends keyof Part>(field: K, value: Part[K]) => setDraft((current) => ({ ...current, [field]: value }))

  const save = async () => {
    if (!reason.trim()) { setFileError('Enter a reason before saving.'); return }
    setSaving(true)
    setFileError('')
    try {
      if (pdf && !/\.pdf$/i.test(pdf.name)) throw new Error('Choose a PDF file for the drawing.')
      if (step && !/\.(step|stp)$/i.test(step.name)) throw new Error('Choose a .step or .stp file.')
      const drawing = pdf ? await saveAttachment(pdf, 'PDF') : draft.drawing
      const stepAttachment = step ? await saveAttachment(step, 'STEP') : draft.step
      onSave({ ...draft, drawing, step: stepAttachment }, reason)
    } catch (error) {
      setFileError(error instanceof Error ? error.message : 'The selected file could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  return <section className={tw("surface editor-surface")} data-row-editor aria-label={`Edit ${part.partNo}`}>
    <div className={tw("editor-header")}><div><div className={tw("section-kicker")}>DESIGNER / ROW EDITOR</div><h2>{part.partNo} <span>· {part.partName}</span></h2><p>Correct part details and attach files here. A reason is required for every save.</p></div><button className={tw("icon-button")} type="button" onClick={onClose} aria-label="Close editor"><X size={18} /></button></div>
    <div className={tw("editor-grid")}>
      <Field label="Part number" hint={`Use ${part.machineCode}-001-001 (machine–assembly–part).`}><input value={draft.partNo} onChange={(event) => setField('partNo', event.target.value)} /></Field>
      <Field label="Part name"><input value={draft.partName} onChange={(event) => setField('partName', event.target.value)} /></Field>
      <Field label="Assembly name"><input value={draft.assemblyName} onChange={(event) => setField('assemblyName', event.target.value)} /></Field>
      <Field label="Priority"><select value={draft.priority} onChange={(event) => setField('priority', event.target.value as Priority)}>{priorities.map((item) => <option key={item}>{item}</option>)}</select></Field>
      <Field label="Required quantity"><input type="number" min="1" step="1" value={draft.quantity} onChange={(event) => setField('quantity', Number(event.target.value))} /></Field>
      <Field label="Material"><input value={draft.material} onChange={(event) => setField('material', event.target.value)} /></Field>
      {part.kind === 'MFG' && <>
        <Field label="Hardening"><input value={draft.hardening} onChange={(event) => setField('hardening', event.target.value)} /></Field>
        <Field label="Surface treatment"><input value={draft.surfaceTreatment} onChange={(event) => setField('surfaceTreatment', event.target.value)} /></Field>
        <Field label="Drawn by"><input value={draft.drawnBy} onChange={(event) => setField('drawnBy', event.target.value)} /></Field>
      </>}
    </div>
    {part.kind === 'MFG' && <div className={tw("attachment-grid")}>
      <label className={tw("file-drop")}><FilePlus2 size={19} /><strong>Drawing PDF</strong><span>{pdf?.name ?? part.drawing?.name ?? 'Choose a PDF to make this part available to PPC'}</span><input type="file" accept=".pdf,application/pdf" onChange={(event) => setPdf(event.target.files?.[0] ?? null)} /></label>
      <label className={tw("file-drop")}><Plus size={19} /><strong>STEP file <em>optional</em></strong><span>{step?.name ?? part.step?.name ?? 'Choose a .step or .stp file'}</span><input type="file" accept=".step,.stp" onChange={(event) => setStep(event.target.files?.[0] ?? null)} /></label>
    </div>}
    <div className={tw("editor-actions")}><Field label="Reason for change"><input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="What changed, and why?" /></Field><button className={tw("button button-ghost")} type="button" onClick={onClose}>Cancel</button><button className={tw("button button-primary")} type="button" disabled={saving || !reason.trim()} onClick={save}><CheckCircle2 size={16} /> {saving ? 'Saving…' : 'Save changes'}</button></div>
    {fileError && <div className={tw("inline-error")}>{fileError}</div>}
    <PartHistory state={state} part={part} />
  </section>
}
