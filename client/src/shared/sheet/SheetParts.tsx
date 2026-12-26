import { tw } from '../styles/classes'
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { I } from '../ui/icons'
import { uploadFileIssue } from '../../lib/attachment-upload'
import { acceptsFile } from '../../lib/storage'
import { useDemo } from '../../state/store'
import type { Part } from '../../domain/types'
import { Checklist, DropdownMenu } from '../components/Dropdown'
import { SortHead, type HeadSort, type SortColumn } from './sort'
import { Nil } from '../ui/Status'
import { canEdit, cellKey, joinChoices, maxChoices, splitChoices, type SheetColumn, type SheetController } from './useSheet'

/**
 * How an editable column sorts, by the saved value its cells show: a number as a number, a list choice by its label,
 * several choices by their labels in turn. A row the column does not apply to has no value and comes last.
 */
export function columnSort(column: SheetColumn, order?: readonly string[]): SortColumn<Part> {
  return {
    order,
    value: (part) => {
      if (column.applies && !column.applies(part)) return undefined
      const raw = column.get(part)
      if (!raw || raw === column.ask?.value) return undefined
      if (column.kind === 'number') return Number.isFinite(Number(raw)) ? Number(raw) : raw
      const label = column.optionLabel ?? ((value: string) => value)
      return column.multiple ? splitChoices(raw).map(label).join(', ') : label(raw)
    },
  }
}

const DROP_NAME = { PDF: 'PDF', STEP: 'STEP', DXF: 'DXF', IMAGE: 'picture' } as const
const carriesFiles = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes('Files')

/**
 * One sheet cell. Click, Shift/Ctrl+click and drag select. A press opens a list; text needs a double-click, Enter or
 * typing. The committed value fills every selected cell.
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
  // A file dragged over the cell lights it up; entering and leaving its children must not make it blink.
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const key = cellKey(part.id, column.key)
  const candidate = sheet.candidateOf(part)
  const applies = column.applies?.(candidate) ?? true
  const fileColumns = column.fileColumns ?? [column]
  const lock = applies ? fileColumns.every((item) => !canEdit(item, candidate, part)) ? column.lockReason?.(candidate, part) ?? null : null : null
  const pendingColumns = fileColumns.filter((item) => sheet.isPending(part.id, item.key))
  const pending = pendingColumns.length > 0
  const issue = sheet.issueAt(key)
  // Only cells this role can edit take focus or show the active ring.
  const editable = applies && !lock
  const active = editable && sheet.active === key
  const editing = sheet.editing?.key === key ? sheet.editing : null
  const value = column.get(candidate)
  // A multiple-choice cell that takes one choice on this row (e.g. a direct order's vendor) is a plain list.
  const many = !!column.multiple && maxChoices(column, candidate) > 1
  const display = column.ask?.value === value && !lock ? <span className="ui-ask" data-export-value={value}>{column.ask.label}</span> : column.display?.(candidate) ?? (value || <Nil />)
  const title = issue ?? lock ?? (pending ? pendingColumns.map((item) => `${item.label} was: ${item.get(part) || '—'}`).join('\n') : undefined)
  const tint = sheet.flash === key ? 'cell-flash' : issue ? 'cell-invalid' : sheet.isSelected(key) && sheet.selectionCount > 1 ? 'cell-selected' : pending ? 'cell-pending' : ''

  let content: ReactNode
  if (!applies) content = <Nil />
  else if (editing?.mode === 'input') content = <input
    autoFocus
    className={tw('cell-editor')}
    type={column.kind === 'text' ? 'text' : column.kind}
    inputMode={column.editorInputMode ?? (column.kind === 'number' ? 'decimal' : undefined)}
    placeholder={column.editorPlaceholder}
    step={column.kind === 'number' ? 'any' : undefined}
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
  // A locked file cell says so itself: its file still opens, and it may offer a revision.
  else if (lock && column.kind !== 'file') content = <span className={tw('cell-locked')}>{display}<I.lock size={12} aria-hidden="true" /></span>
  else if (column.kind === 'file') content = children
  else if (column.kind === 'select') content = <span className="ui-pick">{display}<I.down size={13} aria-hidden="true" /></span>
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
    data-drop={over || undefined}
    onDragEnter={acceptsDrop ? (event) => { if (!carriesFiles(event)) return; depth.current += 1; setOver(true) } : undefined}
    onDragLeave={acceptsDrop ? () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false) } : undefined}
    onDragOver={acceptsDrop ? (event) => event.preventDefault() : undefined}
    onDrop={acceptsDrop ? async (event) => {
      event.preventDefault()
      depth.current = 0
      setOver(false)
      const file = event.dataTransfer.files[0]
      if (!file) return
      const target = column.fileColumns ? fileColumns.find((item) => item.fileType && acceptsFile(item.fileType, file)) : column
      if (!target?.fileType) { notify('error', `${part.partNo} · ${column.label}: Choose a .step, .stp or .dxf file.`); return }
      if (!canEdit(target, sheet.candidateOf(part), part)) { notify('error', `${part.partNo} · ${target.label}: This file is locked.`); return }
      // A dropped file passes the same name, size and content checks as an uploaded one.
      const issue = await uploadFileIssue(target.fileType, file, part.partNo)
      if (issue) notify('error', `${part.partNo} · ${target.label}: ${issue}`)
      else sheet.setCell(part.id, target.key, file)
    } : undefined}
  >
    {prefix}{content}{suffix}
    {over && <span className="ui-drop" aria-hidden="true" data-export="skip"><I.up size={15} />Drop to attach {column.fileColumns ? 'STEP or DXF' : DROP_NAME[column.fileType ?? 'PDF']}</span>}
    {issue && <span className={tw('cell-error')} data-export="skip">{issue}</span>}
    {editing?.mode === 'select' && many && <Checklist
      anchor={cell.current}
      label={`${column.label} for ${part.partNo}`}
      note={sheet.selectionCount > 1 ? `Sets ${sheet.selectionCount} selected parts` : undefined}
      noun={column.multiple?.noun}
      max={maxChoices(column, candidate)}
      value={splitChoices(value)}
      options={[...new Set([...splitChoices(value), ...(column.options?.(candidate) ?? [])])].filter(Boolean).map((option) => ({ value: option, label: column.optionLabel?.(option) ?? option, locked: splitChoices(value).includes(option) ? column.multiple?.locked?.(candidate, option) ?? undefined : undefined }))}
      renderOption={column.renderOption && ((option) => column.renderOption!(option, candidate))}
      onDone={(values) => sheet.chooseOption(joinChoices(values))}
      onClose={sheet.cancelEdit}
    />}
    {editing?.mode === 'select' && !many && <DropdownMenu
      anchor={cell.current}
      label={`${column.label} for ${part.partNo}`}
      note={sheet.selectionCount > 1 ? `Sets ${sheet.selectionCount} selected parts` : undefined}
      value={value}
      options={[...new Set([...(column.multiple ? [''] : []), value, ...(column.options?.(candidate) ?? [])])].map((option) => ({ value: option, label: column.optionLabel?.(option) ?? option }))}
      renderOption={column.renderOption && ((option) => column.renderOption!(option, candidate))}
      onSelect={sheet.chooseOption}
      onClose={sheet.cancelEdit}
    />}
  </td>
}

/** Heading of a column that can be edited: a press sorts, and its menu also selects the whole column. */
export function SheetHeader({ sheet, column, label = column.label, exportAs, className = '', sort, ...cell }: {
  sheet: SheetController
  column: SheetColumn
  label?: string
  /** The column's name in Excel when the heading on screen is shorter. */
  exportAs?: string
  sort?: HeadSort
  className?: string
  rowSpan?: number
  colSpan?: number
}) {
  const numeric = column.className?.split(' ').includes('number-col')
  if (sort) return <SortHead {...cell} sort={sort} name={column.key} label={label} className={`${numeric ? tw('number-col') : ''} ${className && tw(className)}`} onSelectColumn={() => sheet.selectColumn(column.key)} />
  return <th {...cell} className={tw(`sheet-head ${numeric ? 'number-col' : ''} ${className}`)} title={`Select every ${column.label} cell`} onClick={() => sheet.selectColumn(column.key)}>{exportAs ? <span data-export-value={exportAs}>{label}</span> : label}</th>
}

/** List-meta text while several cells are selected. */
export function SelectionHint({ sheet, children }: { sheet: SheetController; children: ReactNode }) {
  if (sheet.selectionCount < 2) return <>{children}</>
  return <span><b>{sheet.selectionCount}</b> cells selected</span>
}
