import { tw } from '../styles/classes'
import { useMemo, useState } from 'react'
import { Clock3 } from 'lucide-react'
import { sheetHistory } from '../../domain/model'
import { readableChanges } from '../../domain/history'
import { orderLabel } from '../../domain/orders'
import { useDemo } from '../../state/store'
import type { Role } from '../../domain/types'
import { SearchBox } from '../components/ui'
import { HistoryTimeline } from '../components/HistoryChange'
import { PanelHead, SidePanel, useDetailsBeside } from '../ui/SidePanel'
import { Select } from '../ui/Select'
import { DateInput } from '../ui/DateInput'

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
  const beside = useDetailsBeside()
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

  // Over the page it would cover the cell it jumps to.
  const jumpTo = (partId: string, name: string) => { onJump(partId, name); if (!beside) onClose() }

  return <SidePanel label="Sheet history" onClose={onClose}><div className="pn" data-row-editor>
    <PanelHead title="Sheet history" line={orderLabel(machineCode)} closeLabel="Close sheet history" onClose={onClose} />
    <div className="pn-body">
      <div className="hs-filters">
        <SearchBox value={part} onChange={setPart} placeholder="Filter by part number" />
        <Select className={tw("toolbar-select")} aria-label="Filter by person" value={person} onChange={(event) => setPerson(event.target.value)}><option>All people</option>{people.map((name) => <option key={name}>{name}</option>)}</Select>
        <Select className={tw("toolbar-select")} aria-label="Filter by column" value={field} onChange={(event) => setField(event.target.value)}><option value="All columns">All columns</option>{columns.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>
        <DateInput className={tw("toolbar-select")} aria-label="Filter by date" value={day} onChange={(event) => setDay(event.target.value)} />
        {filtering && <button className={tw("text-link")} type="button" onClick={() => { setPart(''); setPerson('All people'); setField('All columns'); setDay('') }}>Clear filters</button>}
      </div>
      {!!visible.length && <p className="hs-sum">{visible.length} {visible.length === 1 ? 'save' : 'saves'}, {changeCount} {changeCount === 1 ? 'change' : 'changes'}. Press a change to find its cell.</p>}
      {visible.length ? <HistoryTimeline entries={visible.map((batch) => {
        const parts = new Set(batch.cells.map((cell) => cell.partId)).size
        return { id: batch.id, actor: batch.actor, role: batch.role, at: batch.at, reason: batch.reason, context: parts > 1 ? `on ${parts} parts` : undefined,
          rows: batch.cells.map(({ partId, change }) => ({ key: `${partId}-${change.field}`, change, part: partNo(partId), onJump: () => jumpTo(partId, change.field) })) }
      })} scroll={false} /> : <div className={tw("empty-history")}><Clock3 size={18} /> {filtering ? 'No sheet updates match these filters.' : 'No sheet updates yet. The first Save all will appear here.'}</div>}
    </div>
  </div></SidePanel>
}
