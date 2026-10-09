import { tw } from '../styles/classes'
import { useRef, useState, type ReactNode } from 'react'
import { Check, Lock } from 'lucide-react'
import { acceptsFile } from '../../lib/storage'
import { attachmentSizeError } from '../../lib/attachment-upload'
import { useDemo } from '../../state/store'
import type { Part } from '../../domain/types'
import { DropdownMenu } from '../components/Dropdown'
import { cellKey, type SheetColumn, type SheetController } from './useSheet'

const dropHints = { PDF: 'Drop a PDF file for the drawing.', STEP: 'Drop a .step or .stp file.', IMAGE: 'Drop a PNG or JPEG picture.' } as const

/**
 * One sheet cell. Click, Shift/Ctrl+click and drag select; double-click, Enter or typing edits,
 * and the committed value fills every selected cell.
 */
export function SheetCell({ sheet, part, column, className = '', prefix, suffix, children }: {
  sheet: SheetController
  part: Part
  column: SheetColumn
  /** Extra class recipe names, e.g. the sticky first column. */
  className?: string
  prefix?: ReactNode
  suffix?: ReactNode
  /** Content for file cells. */
  children?: ReactNode
}) {
  const { notify } = useDemo()
  const cell = useRef<HTMLTableCellElement>(null)
  const key = cellKey(part.id, column.key)
  const candidate = sheet.candidateOf(part)
  const applies = column.applies?.(candidate) ?? true
  const lock = applies ? column.lockReason?.(candidate) ?? null : null
  const pending = sheet.isPending(part.id, column.key)
  const issue = sheet.issueAt(key)
  // Only cells this role can edit take focus or show the active ring.
  const editable = applies && !lock
  const active = editable && sheet.active === key
  const editing = sheet.editing?.key === key ? sheet.editing : null
  const value = column.get(candidate)
  const display = column.display?.(candidate) ?? (value || <span className={tw('muted-cell')}>—</span>)
  const title = issue ?? lock ?? (pending ? `Was: ${column.get(part) || '—'}` : undefined)
  const tint = sheet.flash === key ? 'cell-flash' : issue ? 'cell-invalid' : sheet.isSelected(key) && sheet.selectionCount > 1 ? 'cell-selected' : pending ? 'cell-pending' : ''

  let content: ReactNode
  if (!applies) content = <span className={tw('muted-cell')}>—</span>
  else if (editing?.mode === 'input') content = <input
    autoFocus
    className={tw('cell-editor')}
    type={column.kind === 'text' ? 'text' : column.kind}
    value={editing.value}
    aria-label={`${column.label} for ${part.partNo}`}
    onFocus={(event) => {
      const input = event.currentTarget
      if (column.kind === 'date') return
      if (!editing.typed) input.select()
      else if (input.type === 'text') input.setSelectionRange(input.value.length, input.value.length)
    }}
    onChange={(event) => sheet.setEditValue(event.target.value)}
    onMouseDown={(event) => event.stopPropagation()}
    onDoubleClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      event.stopPropagation()
      if (event.key === 'Enter') { event.preventDefault(); sheet.commitEdit(event.shiftKey ? -1 : 1, 0) }
      if (event.key === 'Tab') { event.preventDefault(); sheet.commitEdit(0, event.shiftKey ? -1 : 1) }
      if (event.key === 'Escape') { event.preventDefault(); sheet.cancelEdit() }
    }}
    onBlur={() => sheet.commitEdit()}
  />
  else if (lock) content = <span className={tw('cell-locked')}><Lock size={12} aria-hidden="true" />{display}</span>
  else if (column.kind === 'file') content = children
  else content = display

  const acceptsDrop = column.kind === 'file' && applies && !lock
  return <td
    ref={cell}
    className={tw(`sheet-cell ${className} ${column.className ?? ''} ${tint} ${active ? 'cell-active' : ''}`)}
    data-cell={key}
    tabIndex={active ? 0 : -1}
    title={title}
    aria-selected={editable && sheet.isSelected(key)}
    onMouseDown={(event) => sheet.cellMouseDown(key, event)}
    onMouseEnter={() => sheet.cellMouseEnter(key)}
    onDoubleClick={(event) => sheet.cellDoubleClick(key, event)}
    onDragOver={acceptsDrop ? (event) => event.preventDefault() : undefined}
    onDrop={acceptsDrop ? (event) => {
      event.preventDefault()
      const file = event.dataTransfer.files[0]
      if (!file || !column.fileType) return
      const sizeError = attachmentSizeError(column.fileType, file)
      if (sizeError) { notify('error', sizeError); return }
      if (acceptsFile(column.fileType, file)) sheet.setCell(part.id, column.key, file)
      else notify('error', dropHints[column.fileType])
    } : undefined}
  >
    {prefix}{content}{suffix}
    {issue && <span className={tw('cell-error')}>{issue}</span>}
    {editing?.mode === 'select' && <DropdownMenu
      anchor={cell.current}
      label={`${column.label} for ${part.partNo}`}
      value={value}
      options={[...new Set([value, ...(column.options?.(candidate) ?? [])])].map((option) => ({ value: option, label: column.optionLabel?.(option) ?? option }))}
      renderOption={column.renderOption}
      onSelect={sheet.chooseOption}
      onClose={sheet.cancelEdit}
    />}
  </td>
}

/** Column header: a click selects the whole column so one double-click edits every row. */
export function SheetHeader({ sheet, column, label = column.label, className = '', ...cell }: {
  sheet: SheetController
  column: SheetColumn
  label?: string
  className?: string
  rowSpan?: number
  colSpan?: number
}) {
  const numeric = column.className?.split(' ').includes('number-col')
  return <th {...cell} className={tw(`sheet-head ${numeric ? 'number-col' : ''} ${className}`)} title={`Select every ${column.label} cell`} onClick={() => sheet.selectColumn(column.key)}>{label}</th>
}

/** Sticky save bar shown at the foot of the table while edits are pending; otherwise the normal foot. */
export function SheetFooter({ sheet, children }: { sheet: SheetController; children: ReactNode }) {
  const [showNotes, setShowNotes] = useState(false)
  const { cells, rows, reasonItems, issueCount } = sheet.summary
  if (!cells) return <>{children}</>
  const blocked = sheet.saving || issueCount > 0 || (reasonItems.length > 0 && !sheet.reason.trim())
  return <div className={tw('sheet-footer')} role="region" aria-label="Unsaved sheet changes">
    {showNotes && reasonItems.length > 0 && <div className={tw('savebar-notes')}>
      {reasonItems.map((item) => <label key={item.key}>
        <span><strong>{item.partNo}</strong> · <b>{item.field}</b> {item.before} → {item.after}</span>
        {item.owned
          ? <input className={tw('note-input')} value={sheet.notes[item.key] ?? ''} placeholder="Note for this cell (optional)" aria-label={`Note for ${item.field} on ${item.partNo}`} onChange={(event) => sheet.setNote(item.key, event.target.value)} />
          : <span>Covered by the batch reason</span>}
      </label>)}
    </div>}
    <div className={tw('savebar')}>
      <div>
        <b>{cells} {cells === 1 ? 'cell' : 'cells'} edited</b> in {rows} {rows === 1 ? 'row' : 'rows'}
        {reasonItems.length ? <> · <b>{reasonItems.length}</b> overwritten · reason required</> : <> · initial entry or workflow progress</>}
        {issueCount > 0 && <> · <b>{issueCount}</b> to fix</>}
      </div>
      {reasonItems.length > 0 && <>
        <input
          className={tw('reason-input')}
          value={sheet.reason}
          aria-label="Reason for changes"
          placeholder="Reason for changes"
          onChange={(event) => sheet.setReason(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !blocked) sheet.saveAll() }}
        />
        {reasonItems.length > 0 && <button className={tw('text-link')} type="button" aria-expanded={showNotes} onClick={() => setShowNotes((value) => !value)}>{showNotes ? 'Hide cell notes' : 'Per-cell notes'}</button>}
      </>}
      <button className={tw('button button-ghost')} type="button" disabled={!sheet.canUndo} onClick={sheet.undo} title="Undo last edit (Ctrl+Z)">Undo</button>
      <button className={tw('button button-ghost')} type="button" onClick={sheet.discard}>Discard</button>
      <button className={tw('button button-primary')} type="button" disabled={blocked} onClick={sheet.saveAll}><Check size={16} /> {sheet.saving ? 'Saving…' : 'Save all'}</button>
    </div>
  </div>
}

/** List-meta text while several cells are selected. */
export function SelectionHint({ sheet, children }: { sheet: SheetController; children: ReactNode }) {
  if (sheet.selectionCount < 2) return <>{children}</>
  return <span><b>{sheet.selectionCount}</b> cells selected · double-click one to edit them all · Esc to clear</span>
}
