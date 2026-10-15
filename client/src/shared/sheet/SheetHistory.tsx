import { tw } from '../styles/classes'
import { useMemo, useState } from 'react'
import { Clock3, X } from 'lucide-react'
import { sheetHistory } from '../../domain/model'
import { readableChanges } from '../../domain/history'
import { useDemo } from '../../state/store'
import type { Role } from '../../domain/types'
import { SearchBox } from '../components/ui'
import { HistoryTimeline } from '../components/HistoryChange'

const localDay = (iso: string) => {
  const date = new Date(iso)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Every Save all on this sheet for the current machine, as a timeline. Selecting a change finds the cell. */
export function SheetHistoryPanel({ sheet, onJump, onClose, fields: showField = () => true }: {
  sheet: Role
  onJump: (partId: string, field: string) => void
  onClose: () => void
  /** Limits the panel to the fields a page edits, e.g. vendors and quotes. */
  fields?: (field: string) => boolean
}) {
  const { state } = useDemo()
  const machineCode = state.selectedMachineCode
  const [part, setPart] = useState('')
  const [person, setPerson] = useState('All people')
  const [field, setField] = useState('All columns')
  const [day, setDay] = useState('')
  const partNo = (id: string) => state.parts.find((item) => item.id === id)?.partNo ?? '—'
  // Stored entries are turned into words once: old ones held raw values or a whole planning object.
  const batches = useMemo(() => sheetHistory(state, machineCode, sheet)
    .map((batch) => ({ ...batch, cells: batch.events.flatMap((event) => readableChanges(event, state).filter((change) => showField(change.field)).map((change) => ({ partId: event.partId, change }))) }))
    .filter((batch) => batch.cells.length), [state, machineCode, sheet, showField])
  const people = [...new Set(batches.map((batch) => batch.actor))]
  const columns = [...new Map(batches.flatMap((batch) => batch.cells.map(({ change }) => [change.field, change.label] as const))).entries()]
  const filtering = !!part || person !== 'All people' || field !== 'All columns' || !!day
  const visible = batches
    .filter((batch) => (person === 'All people' || batch.actor === person) && (!day || localDay(batch.at) === day))
    .map((batch) => ({ ...batch, cells: batch.cells.filter(({ partId, change }) => (field === 'All columns' || change.field === field) && partNo(partId).toLowerCase().includes(part.trim().toLowerCase())) }))
    .filter((batch) => batch.cells.length)
  const changeCount = visible.reduce((sum, batch) => sum + batch.cells.length, 0)

  return <section className={tw("surface editor-surface")} data-row-editor aria-label="Sheet history">
    <div className={tw("editor-header")}>
      <div><div className={tw("section-kicker")}>{sheet.toUpperCase()} / SHEET HISTORY</div><h2>Sheet updates <span>· {machineCode}</span></h2></div>
      <button className={tw("icon-button")} type="button" onClick={onClose} aria-label="Close sheet history"><X size={18} /></button>
    </div>
    <div className="pt-4">
      <div className={tw("history-filters")}>
        <SearchBox value={part} onChange={setPart} placeholder="Filter by part number" />
        <select className={tw("toolbar-select")} aria-label="Filter by person" value={person} onChange={(event) => setPerson(event.target.value)}><option>All people</option>{people.map((name) => <option key={name}>{name}</option>)}</select>
        <select className={tw("toolbar-select")} aria-label="Filter by column" value={field} onChange={(event) => setField(event.target.value)}><option value="All columns">All columns</option>{columns.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <input className={tw("toolbar-select")} type="date" aria-label="Filter by date" value={day} onChange={(event) => setDay(event.target.value)} />
        {filtering && <button className={tw("text-link")} type="button" onClick={() => { setPart(''); setPerson('All people'); setField('All columns'); setDay('') }}>Clear filters</button>}
      </div>
      {!!visible.length && <div className={tw("tl-summary")}><span><b>{visible.length}</b> {visible.length === 1 ? 'save' : 'saves'}</span><span><b>{changeCount}</b> field {changeCount === 1 ? 'change' : 'changes'}</span><span><b>{new Set(visible.map((batch) => batch.actor)).size}</b> {new Set(visible.map((batch) => batch.actor)).size === 1 ? 'person' : 'people'}</span><small className="text-[11px] text-muted">Select a change to find its cell</small></div>}
      {visible.length ? <HistoryTimeline entries={visible.map((batch) => {
        const parts = new Set(batch.cells.map((cell) => cell.partId)).size
        return { id: batch.id, actor: batch.actor, role: batch.role, at: batch.at, reason: batch.reason, context: parts > 1 ? `on ${parts} parts` : undefined,
          rows: batch.cells.map(({ partId, change }) => ({ key: `${partId}-${change.field}`, change, part: partNo(partId), onJump: () => onJump(partId, change.field) })) }
      })} /> : <div className={tw("empty-history")}><Clock3 size={18} /> {filtering ? 'No sheet updates match these filters.' : 'No sheet updates yet. The first Save all will appear here.'}</div>}
    </div>
  </section>
}
