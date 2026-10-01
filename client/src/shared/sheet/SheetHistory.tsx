import { tw } from '../styles/classes'
import { useState } from 'react'
import { Clock3, History, X } from 'lucide-react'
import { sheetHistory } from '../../domain/model'
import { useDemo } from '../../state/store'
import type { Role } from '../../domain/types'
import { historyReason, initials, SearchBox, shortDateTime } from '../components/ui'

const localDay = (iso: string) => {
  const date = new Date(iso)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Every Save all on this sheet for the current machine. Selecting a change finds the cell. */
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
  const batches = sheetHistory(state, machineCode, sheet)
    .map((batch) => ({ ...batch, events: batch.events.map((event) => ({ ...event, changes: event.changes.filter((change) => showField(change.field)) })) }))
    .filter((batch) => batch.events.some((event) => event.changes.length))
  const people = [...new Set(batches.map((batch) => batch.actor))]
  const fields = [...new Set(batches.flatMap((batch) => batch.events.flatMap((event) => event.changes.map((change) => change.field))))]
  const filtering = !!part || person !== 'All people' || field !== 'All columns' || !!day
  const visible = batches
    .filter((batch) => (person === 'All people' || batch.actor === person) && (!day || localDay(batch.at) === day))
    .map((batch) => ({
      ...batch,
      cells: batch.events.flatMap((event) => event.changes
        .filter((change) => (field === 'All columns' || change.field === field) && partNo(event.partId).toLowerCase().includes(part.trim().toLowerCase()))
        .map((change) => ({ partId: event.partId, change }))),
    }))
    .filter((batch) => batch.cells.length)

  return <section className={tw("surface editor-surface")} data-row-editor aria-label="Sheet history">
    <div className={tw("editor-header")}>
      <div><div className={tw("section-kicker")}>{sheet.toUpperCase()} / SHEET HISTORY</div><h2>Sheet updates <span>· {machineCode}</span></h2><p>Each Save all is one entry. Select a cell change to find it in the sheet.</p></div>
      <button className={tw("icon-button")} type="button" onClick={onClose} aria-label="Close sheet history"><X size={18} /></button>
    </div>
    <div className={tw("history-block")}>
      <div className={tw("history-filters")}>
        <SearchBox value={part} onChange={setPart} placeholder="Filter by part number" />
        <select className={tw("toolbar-select")} aria-label="Filter by person" value={person} onChange={(event) => setPerson(event.target.value)}><option>All people</option>{people.map((name) => <option key={name}>{name}</option>)}</select>
        <select className={tw("toolbar-select")} aria-label="Filter by column" value={field} onChange={(event) => setField(event.target.value)}><option>All columns</option>{fields.map((name) => <option key={name}>{name}</option>)}</select>
        <input className={tw("toolbar-select")} type="date" aria-label="Filter by date" value={day} onChange={(event) => setDay(event.target.value)} />
        {filtering && <button className={tw("text-link")} type="button" onClick={() => { setPart(''); setPerson('All people'); setField('All columns'); setDay('') }}>Clear filters</button>}
      </div>
      <div className={tw("section-label")}><History size={15} /> Sheet updates <span className={tw("count-chip")}>{visible.length}</span></div>
      {visible.length ? <div className={tw("history-list")}>{visible.map((batch) => <div className={tw("history-item")} key={batch.id}>
        <div className={tw("history-avatar")}>{initials(batch.actor)}</div>
        <div className={tw("history-content")}>
          <div className={tw("history-top")}><strong>{batch.actor}</strong><span>{batch.role}</span><span>· {batch.cells.length} {batch.cells.length === 1 ? 'field change' : 'field changes'}</span><time>{shortDateTime(batch.at)}</time></div>
          <p>{historyReason(batch.reason, batch.cells.map((cell) => cell.change))}</p>
          <div className={tw("history-changes")}>{batch.cells.map(({ partId, change }) => <button className={tw("history-jump")} type="button" key={`${partId}-${change.field}`} onClick={() => onJump(partId, change.field)} title="Show this cell in the sheet">
            <b>{partNo(partId)} · {change.field}</b><span>{change.before}</span><span className={tw("history-arrow")}>→</span><strong>{change.after}</strong>{change.note && <span>· “{change.note}”</span>}
          </button>)}</div>
        </div>
      </div>)}</div> : <div className={tw("empty-history")}><Clock3 size={18} /> {filtering ? 'No sheet updates match these filters.' : 'No sheet updates yet. The first Save all will appear here.'}</div>}
    </div>
  </section>
}
