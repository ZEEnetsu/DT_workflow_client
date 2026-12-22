import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { changesBetween, chosenVendor, reasonOwner, requiresReason, validatePart, type FieldIssue } from '../../domain/model'
import { reasonIssue } from '../../domain/input-rules'
import { removeServerAttachment, uploadServerAttachment } from '../../lib/workflow-api'
import { firstUploadIssue, pendingUploads, savedSummary, uploadAll, withoutSaved, type PendingUpload, type UploadState } from './upload-sequence'
import { countCells, useDemo, type CellValue, type PatchMap, type SheetId } from '../../state/store'
import type { Attachment, Change, DemoUser, Part } from '../../domain/types'
import { useOnChange } from '../hooks/useOnChange'
import type { ColumnWidth } from '../ui/SheetTable'

export type CellKind = 'text' | 'number' | 'date' | 'select' | 'file'

export interface SheetColumn {
  key: string
  /** Tracked field name used by validation and history; may depend on the row (e.g. a vendor's quote). */
  field: string | ((part: Part) => string)
  label: string
  kind: CellKind
  editorPlaceholder?: string
  editorInputMode?: 'text' | 'decimal' | 'numeric'
  get: (part: Part) => string
  set: (part: Part, value: CellValue) => Part
  options?: (part: Part) => string[]
  optionLabel?: (value: string) => string
  /**
   * Several choices in one cell (a select column only): ticked in a checklist and kept as the values joined with ", ".
   * `locked` says why a value on the row can't be taken away; `noun` names the choices ("vendors").
   */
  multiple?: { max: number | ((part: Part) => number); locked?: (part: Part, value: string) => string | null; noun?: string }
  /** Rich option content in the dropdown for this row, matching how the cell displays the value. */
  renderOption?: (value: string, part: Part) => ReactNode
  /** False renders a muted dash: the column does not apply to this row. */
  applies?: (part: Part) => boolean
  /** A message renders the cell locked with that tooltip; `saved` is the row as stored, without pending edits. */
  lockReason?: (part: Part, saved: Part) => string | null
  display?: (part: Part) => ReactNode
  /** This value means that nobody has chosen yet: the cell asks for it. Excel keeps the value. */
  ask?: { value: string; label: string }
  /** Class recipe names for the cell. */
  className?: string
  /** How wide the column is, by what it holds; numbers and money also stand on the right. */
  width?: ColumnWidth
  fileType?: Attachment['type']
  attach?: (part: Part, attachment: Attachment) => Part
  /** File columns that can be deleted: why this row's file can't be (a message), or null. */
  removeBlocked?: (part: Part) => string | null
  /** Logical file fields rendered together in this cell, still saved and audited independently. */
  fileColumns?: SheetColumn[]
  /** DOM cell to reveal for a logical field sharing another column. */
  visibleColumnKey?: string
}

export interface ReasonItem {
  key: string
  partNo: string
  field: string
  before: string
  after: string
}

/**
 * One row's pending changes as the save dialog lists them: `edited` marks a cell the user changed (the rest follow
 * from it), `needsReason` an overwrite the batch reason must cover.
 */
export interface PendingChange { partId: string; partNo: string; changes: (Change & { needsReason: boolean; edited: boolean })[] }

interface Editing {
  key: string
  mode: 'input' | 'select'
  value: string
  initial: string
  /** The edit began with a keystroke, so the editor keeps that character instead of selecting all. */
  typed?: boolean
}

/** The values of a multiple-choice cell, and the cell value they make. */
export const splitChoices = (value: string) => value.split(',').map((item) => item.trim()).filter(Boolean)
export const joinChoices = (values: string[]) => values.join(', ')
export const maxChoices = (column: SheetColumn, part: Part) => typeof column.multiple?.max === 'function' ? column.multiple.max(part) : column.multiple?.max ?? 1

/**
 * Whether a multiple-choice cell of this row may take `value`: known, distinct choices within the limit, and every
 * locked choice still there.
 */
export function acceptsChoices(column: SheetColumn, part: Part, value: string) {
  const next = splitChoices(value), now = splitChoices(column.get(part))
  const known = new Set([...(column.options?.(part) ?? []), ...now])
  if (new Set(next).size !== next.length || next.length > maxChoices(column, part) || next.some((item) => !known.has(item))) return false
  return now.every((item) => next.includes(item) || !column.multiple?.locked?.(part, item))
}

export const cellKey = (partId: string, columnKey: string) => `${partId}::${columnKey}`
export const splitKey = (key: string) => {
  const [partId, column] = key.split('::')
  return { partId, column }
}
export const fieldOf = (column: SheetColumn, part: Part) => typeof column.field === 'function' ? column.field(part) : column.field
const signature = (patches: PatchMap) => JSON.stringify(patches, (_, value) => value instanceof File ? `file:${value.name}:${value.size}:${value.lastModified}` : value)
const isTyped = (kind: CellKind) => kind === 'text' || kind === 'number' || kind === 'date'
export const canEdit = (column: SheetColumn, part: Part, saved: Part) => (column.applies?.(part) ?? true) && !column.lockReason?.(part, saved)
const hadDownstreamWork = (part: Part) => !!(part.ppc.vendor?.rfqSentAt || part.ppc.vendor?.winningVendorCode || part.ppc.vendor?.orderSentAt || part.ppc.material?.assignedMachinist || part.ppc.material?.status === 'Ordered' || part.ppc.material?.status === 'Received' || part.ppc.operations?.length)
const onControl = (target: EventTarget) => target instanceof HTMLElement && !!target.closest('button, input, a, label')
export interface GridPoint { row: number; column: number }

/** Next cell from `start` in the direction of `step` that `editable` accepts, or null when the edge comes first. */
export function stepToEditable(start: GridPoint, step: GridPoint, size: { rows: number; columns: number }, editable: (point: GridPoint) => boolean): GridPoint | null {
  let row = start.row + step.row
  let column = start.column + step.column
  while ((step.row || step.column) && row >= 0 && row < size.rows && column >= 0 && column < size.columns) {
    if (editable({ row, column })) return { row, column }
    row += step.row
    column += step.column
  }
  return null
}

/** Longest pause between the two clicks of a double-click (the Windows default). */
const DOUBLE_CLICK_MS = 500

interface SheetOptions {
  sheet: SheetId
  user: DemoUser
  /** Visible rows in display order. */
  rows: Part[]
  /** Optional displayed cell order when one logical part spans several table rows. */
  visualRows?: string[][]
  /** Visible, navigable columns in display order. */
  columns: SheetColumn[]
  /** Every column the sheet can hold a pending value for, in apply order. */
  allColumns?: SheetColumn[]
  /**
   * The sheet's own rules for a pending row, checked before the shared ones: `saved` is the row as stored and
   * `parts` every row with its pending edits.
   */
  validate?: (candidate: Part, saved: Part, parts: Part[]) => FieldIssue[]
}

export function useSheet({ sheet, user, rows, visualRows, columns, allColumns = columns, validate }: SheetOptions) {
  const { state, drafts, setPatches, undoPatches, clearPatches, saveParts, notify, refresh } = useDemo()
  const { patches, undo } = drafts[sheet]
  const tableRef = useRef<HTMLTableElement>(null)
  // Selection: a rectangle from anchor to active, plus cells added with Ctrl/Cmd+click.
  const [anchor, setAnchor] = useState<string | null>(null)
  const [active, setActive] = useState<string | null>(null)
  const [extra, setExtra] = useState<string[]>([])
  const [editing, setEditingState] = useState<Editing | null>(null)
  const editingRef = useRef(editing)
  const dragging = useRef(false)
  const pendingCollapse = useRef<string | null>(null)
  // A plain press that opens the cell's list once the mouse is released.
  const listPress = useRef(false)
  const openList = useRef(() => {})
  const listTimer = useRef<number | undefined>(undefined)
  const collapseTimer = useRef<number | undefined>(undefined)
  const [flash, setFlash] = useState<string | null>(null)
  const [reveal, setReveal] = useState<{ partId: string; field: string } | null>(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  // The files of the save under way, each with where it is; stored ones stay a moment so the cell can show the check.
  const [uploadSteps, setUploadSteps] = useState<{ item: PendingUpload; state: UploadState }[]>([])
  const settle = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(settle.current), [])
  const visualGrid = visualRows ?? rows.map((part) => columns.map((column) => cellKey(part.id, column.key)))
  const rowSignature = visualGrid.map((row) => row.join('|')).join(';')
  useOnChange([rowSignature], () => {
    setAnchor(null); setActive(null); setExtra([]); editingRef.current = null; setEditingState(null)
  })
  const setEditing = (value: Editing | null) => { editingRef.current = value; setEditingState(value) }
  const columnByKey = (key: string) => allColumns.find((column) => column.key === key)
  const visibleKey = (partId: string, column: SheetColumn) => cellKey(partId, column.visibleColumnKey ?? column.key)
  const partById = (id: string) => state.parts.find((part) => part.id === id)

  const candidateOf = (part: Part, source: PatchMap = patches): Part => {
    const row = source[part.id]
    return row ? allColumns.reduce((next, column) => column.key in row ? column.set(next, row[column.key]) : next, part) : part
  }

  // Drops values that no longer apply or equal the saved value, so only real edits stay pending.
  const prune = (original: Part, row: Record<string, CellValue>) => {
    const kept: Record<string, CellValue> = {}
    let part = original
    for (const column of allColumns) {
      if (!(column.key in row) || !(column.applies?.(part) ?? true)) continue
      const next = column.set(part, row[column.key])
      if (row[column.key] instanceof File || column.get(next) !== column.get(original) || sheet === 'Operations' && JSON.stringify(next) !== JSON.stringify(part)) {
        kept[column.key] = row[column.key]
        part = next
      }
    }
    return sheet === 'Operations' && JSON.stringify(part) === JSON.stringify(original) ? {} : kept
  }

  const applyEdits = (edits: { partId: string; key: string; value: CellValue }[]) => {
    const next: PatchMap = { ...patches }
    let applied = 0
    for (const edit of edits) {
      const original = partById(edit.partId)
      const column = columnByKey(edit.key)
      if (!original || !column || !canEdit(column, candidateOf(original, next), original)) continue
      if (column.multiple && !acceptsChoices(column, candidateOf(original, next), String(edit.value ?? ''))) continue
      const row = sheet === 'Operations'
        ? (() => {
          const target = column.set(candidateOf(original, next), edit.value)
          const rebased = Object.fromEntries(allColumns.flatMap((item) => item.get(target) === item.get(original) ? [] : [[item.key, item.get(target)]]))
          return prune(original, rebased)
        })()
        : prune(original, { ...next[edit.partId], [edit.key]: edit.value })
      if (Object.keys(row).length) next[edit.partId] = row
      else delete next[edit.partId]
      applied++
    }
    // Only a real difference becomes an undo step.
    if (applied && signature(next) !== signature(patches)) setPatches(sheet, next)
    return applied
  }
  const setCell = (partId: string, key: string, value: CellValue) => applyEdits([{ partId, key, value }])

  // Pending rows with their changes, cell-level issues and the cells that need a reason.
  const withEdits = validate ? state.parts.map((part) => patches[part.id] ? candidateOf(part) : part) : []
  const pendingRows = Object.entries(patches).flatMap(([partId, row]) => {
    const original = partById(partId)
    if (!original) return []
    const candidate = candidateOf(original)
    return [{ original, candidate, row, changes: changesBetween(original, candidate), issues: [...(validate?.(candidate, original, withEdits) ?? []), ...validatePart(state, candidate)] }]
  })
  const issueByCell: Record<string, string> = {}
  const reasonByCell = new Map<string, ReasonItem>()
  for (const { original, candidate, row, changes, issues } of pendingRows) {
    const pendingColumns = allColumns.filter((column) => column.key in row)
    const firstKey = pendingColumns[0] ? visibleKey(original.id, pendingColumns[0]) : cellKey(original.id, Object.keys(row)[0])
    for (const issue of issues) {
      const column = pendingColumns.find((item) => fieldOf(item, candidate) === issue.field) ?? allColumns.find((item) => fieldOf(item, candidate) === issue.field)
      const key = column ? visibleKey(original.id, column) : firstKey
      issueByCell[key] ??= issue.message
    }
    const pendingFields = pendingColumns.map((column) => fieldOf(column, candidate))
    for (const change of changes.filter(requiresReason)) {
      const owner = reasonOwner(change.field, pendingFields)
      const column = pendingColumns.find((item) => fieldOf(item, candidate) === owner)
      const key = column ? cellKey(original.id, column.key) : firstKey
      // A cell shows its own change; the side effects it covers fold into it.
      if (!reasonByCell.has(key) || change.field === owner) reasonByCell.set(key, { key, partNo: original.partNo, field: change.field, before: change.before, after: change.after })
    }
  }
  const reasonItems = [...reasonByCell.values()]
  const summary = {
    cells: countCells(patches),
    rows: pendingRows.length,
    reasonItems,
    issueCount: Object.keys(issueByCell).length,
    changes: pendingRows.map(({ original, candidate, row, changes }): PendingChange => {
      const edited = new Set(allColumns.filter((column) => column.key in row).map((column) => fieldOf(column, candidate)))
      return { partId: original.id, partNo: original.partNo, changes: changes.map((change) => ({ ...change, needsReason: requiresReason(change), edited: edited.has(change.field) })) }
    }),
    // What the save dialog asks the user to accept: a route change clearing earlier work, a vendor choice that locks.
    resets: pendingRows.filter(({ original, candidate }) => candidate.ppc.route !== original.ppc.route && hadDownstreamWork(original)).map(({ original }) => original.partNo),
    // A chosen vendor stays until the Director cancels it.
    choices: pendingRows.flatMap(({ original, candidate }) => {
      const code = chosenVendor(candidate)
      return code && code !== chosenVendor(original) ? [`${state.vendors.find((vendor) => vendor.code === code)?.name ?? code} for ${original.partNo}`] : []
    }),
  }

  // ---- Selection ----
  // Cells this role can't edit (locked, or not applicable to the row) never take focus or selection.
  const editableAt = (key: string) => {
    const { partId, column: columnKey } = splitKey(key)
    const part = partById(partId)
    const column = columnByKey(columnKey)
    return !!part && !!column && canEdit(column, candidateOf(part), part)
  }
  const editablePoint = ({ row, column }: GridPoint) => !!visualGrid[row]?.[column] && editableAt(visualGrid[row][column])
  const position = (key: string | null) => {
    if (!key) return { row: -1, column: -1 }
    const row = visualGrid.findIndex((items) => items.includes(key))
    return { row, column: row < 0 ? -1 : visualGrid[row].indexOf(key) }
  }
  const rectangle = () => {
    const from = position(anchor ?? active)
    const to = position(active)
    if (from.row < 0 || from.column < 0 || to.row < 0 || to.column < 0) return null
    return { top: Math.min(from.row, to.row), bottom: Math.max(from.row, to.row), left: Math.min(from.column, to.column), right: Math.max(from.column, to.column) }
  }
  const selectedKeys = (() => {
    const keys = new Set(extra)
    const rect = rectangle()
    if (rect) {
      for (let row = rect.top; row <= rect.bottom; row++) {
        for (let column = rect.left; column <= rect.right; column++) if (visualGrid[row]?.[column]) keys.add(visualGrid[row][column])
      }
    } else if (active) keys.add(active)
    return [...keys].filter(editableAt)
  })()
  const selectedSet = new Set(selectedKeys)

  const collapse = (key: string) => {
    setAnchor(key)
    setActive(key)
    setExtra([])
  }
  const clearSelection = () => {
    setAnchor(null)
    setActive(null)
    setExtra([])
  }

  // Arrow keys and Tab jump over cells this role can't edit; at the edge the selection stays put.
  const move = (rowStep: number, columnStep: number, extend = false, from = active) => {
    const at = position(from)
    if (at.row < 0 || at.column < 0) return
    let next = stepToEditable(at, { row: rowStep, column: columnStep }, { rows: visualGrid.length, columns: visualGrid[0]?.length ?? 0 }, editablePoint)
    if (!next && visualRows && columnStep) {
      const flat = visualGrid.flat()
      const start = flat.indexOf(from ?? '')
      for (let index = start + columnStep; index >= 0 && index < flat.length; index += columnStep) if (editableAt(flat[index])) { next = { row: Math.floor(index / visualGrid[0].length), column: index % visualGrid[0].length }; break }
    }
    if (!next) return
    const key = visualGrid[next.row][next.column]
    if (extend) {
      setAnchor((current) => current ?? from)
      setActive(key)
    } else collapse(key)
  }

  const selectColumn = (columnKey: string) => {
    commitEdit()
    const keys = visualGrid.flat().filter((key) => splitKey(key).column === columnKey && editableAt(key))
    if (!keys.length) return clearSelection()
    setAnchor(keys[0]); setActive(keys[0]); setExtra(keys)
  }

  const selectAll = () => {
    const keys = visualGrid.flat().filter(editableAt)
    if (!keys.length) return
    setExtra(keys)
    setAnchor(keys[0])
    setActive(keys[0])
  }

  const cellElement = (key: string) => tableRef.current?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(key)}"]`)

  // ---- Editing ----
  const startEdit = (key: string, initial?: string) => {
    const { partId, column: columnKey } = splitKey(key)
    const original = partById(partId)
    const column = columnByKey(columnKey)
    if (!original || !column) return
    const candidate = candidateOf(original)
    // Locked cells explain themselves in their tooltip; editing them is simply unavailable.
    if (!canEdit(column, candidate, original)) return
    setActive(key)
    if (column.kind === 'file') {
      cellElement(key)?.querySelector<HTMLInputElement>('input[type=file]')?.click()
      return
    }
    const current = column.get(candidate)
    setEditing(column.kind === 'select'
      ? { key, mode: 'select', value: current, initial: current }
      : { key, mode: 'input', value: initial ?? current, initial: current, typed: initial !== undefined })
  }

  /** Puts one value into every selected cell that can take it (or just the source cell). */
  const fill = (sourceKey: string, value: string) => {
    const source = columnByKey(splitKey(sourceKey).column)
    if (!source) return
    const targets = selectedSet.has(sourceKey) ? selectedKeys : [sourceKey]
    const edits = targets.flatMap((key) => {
      const { partId, column: columnKey } = splitKey(key)
      const column = columnByKey(columnKey)
      const part = partById(partId)
      if (!column || !part || column.kind !== source.kind || column.kind === 'file') return []
      if (column.kind === 'select' && !column.multiple && !(column.options?.(candidateOf(part)) ?? []).includes(value)) return []
      return [{ partId, key: columnKey, value }]
    })
    const applied = applyEdits(edits)
    if (targets.length > 1 && applied < targets.length) notify('error', `Applied to ${applied} of ${targets.length} selected cells. Locked or different cells were skipped.`)
  }

  const commitEdit = (rowStep = 0, columnStep = 0) => {
    const current = editingRef.current
    if (!current || current.mode !== 'input') return
    setEditing(null)
    if (current.value !== current.initial) fill(current.key, current.value)
    if (rowStep || columnStep) move(rowStep, columnStep, false, current.key)
  }
  const chooseOption = (value: string) => {
    const current = editingRef.current
    if (!current || current.mode !== 'select') return
    setEditing(null)
    fill(current.key, value)
    // The list filled every selected cell; the next press is about one cell again.
    if (selectedKeys.length > 1) collapse(current.key)
  }
  const cancelEdit = () => setEditing(null)

  const clearSelected = () => {
    const edits = selectedKeys.flatMap((key) => {
      const { partId, column: columnKey } = splitKey(key)
      const column = columnByKey(columnKey)
      const part = partById(partId)
      if (!column || !part) return []
      const clearable = isTyped(column.kind) || !!column.multiple || (column.kind === 'select' && (column.options?.(candidateOf(part)) ?? []).includes(''))
      return clearable ? [{ partId, key: columnKey, value: '' }] : []
    })
    applyEdits(edits)
  }

  const fillDown = () => {
    const rect = rectangle()
    if (visualRows) {
      const at = position(active)
      const top = rect?.top ?? at.row - 1
      const bottom = rect?.bottom ?? at.row
      const left = rect?.left ?? at.column
      const right = rect?.right ?? at.column
      const edits: { partId: string; key: string; value: CellValue }[] = []
      for (let column = left; column <= right; column++) {
        const source = visualGrid[top]?.[column]
        if (!source) continue
        const sourceColumn = columnByKey(splitKey(source).column), sourcePart = partById(splitKey(source).partId)
        if (!sourceColumn || !sourcePart || sourceColumn.kind === 'file') continue
        const value = sourceColumn.get(candidateOf(sourcePart))
        for (let row = top + 1; row <= bottom; row++) {
          const target = visualGrid[row]?.[column]
          if (target) { const point = splitKey(target); edits.push({ partId: point.partId, key: point.column, value }) }
        }
      }
      applyEdits(edits)
      return
    }
    if (rect && rect.bottom > rect.top) {
      const edits = []
      for (let column = rect.left; column <= rect.right; column++) {
        const item = columns[column]
        if (item.kind === 'file') continue
        const value = item.get(candidateOf(rows[rect.top]))
        for (let row = rect.top + 1; row <= rect.bottom; row++) edits.push({ partId: rows[row].id, key: item.key, value })
      }
      applyEdits(edits)
      return
    }
    const at = position(active)
    const column = columns[at.column]
    const above = rows[at.row - 1]
    if (!column || !above || column.kind === 'file') return
    setCell(rows[at.row].id, column.key, column.get(candidateOf(above)))
  }

  // Maps pasted text onto a column: select cells accept an option value or its label.
  const coerce = (column: SheetColumn, part: Part, raw: string) => {
    const value = raw.trim()
    if (column.kind === 'file') return undefined
    if (column.kind !== 'select') return value
    if (column.multiple) {
      // Pasted as codes or names, separated by commas or semicolons.
      const options = column.options?.(candidateOf(part)) ?? []
      const items = value.split(/[;,]/).map((item) => item.trim()).filter(Boolean)
      const found = items.map((item) => options.find((option) => [option, column.optionLabel?.(option) ?? option].some((label) => label.toLowerCase() === item.toLowerCase())))
      return found.every(Boolean) ? joinChoices(found as string[]) : undefined
    }
    return column.options?.(candidateOf(part)).find((option) => [option, column.optionLabel?.(option) ?? option].some((label) => label.toLowerCase() === value.toLowerCase()))
  }

  // ---- Mouse: click, Shift/Ctrl+click and drag select. A press on a list opens it, for all selected cells when a
  // drag ends; text needs a double-click ----
  const isList = (key: string) => columnByKey(splitKey(key).column)?.kind === 'select'
  const oneColumn = (keys: string[]) => new Set(keys.map((key) => splitKey(key).column)).size === 1
  openList.current = () => { if (active && !editingRef.current && isList(active) && oneColumn(selectedKeys)) startEdit(active) }
  const cellMouseDown = (key: string, event: MouseEvent) => {
    if (event.button !== 0) return
    if (editingRef.current && editingRef.current.key !== key) commitEdit()
    if (onControl(event.target)) { if (!selectedSet.has(key)) collapse(key); return }
    // No native text selection while dragging; focus the cell ourselves so the keyboard follows the click.
    event.preventDefault()
    if (!editableAt(key)) {
      // Like clicking empty space: no focus ring on a cell this role can't edit.
      window.clearTimeout(collapseTimer.current)
      pendingCollapse.current = null
      clearSelection()
      return
    }
    const cell = event.currentTarget as HTMLElement
    cell.focus({ preventScroll: true })
    window.clearTimeout(collapseTimer.current)
    if (event.shiftKey) {
      setAnchor((current) => current ?? active ?? key)
      setActive(key)
      return
    }
    if (event.ctrlKey || event.metaKey) {
      const next = new Set(selectedKeys)
      if (next.has(key)) {
        next.delete(key)
        const rest = [...next]
        setExtra(rest)
        setAnchor(rest[0] ?? null)
        setActive(rest[0] ?? null)
      } else {
        setExtra([...next])
        setAnchor(key)
        setActive(key)
      }
      return
    }
    dragging.current = true
    // A second press on an open list only closes it.
    listPress.current = editingRef.current?.key !== key
    // The second press of a double-click keeps the selection so the edit can fill all of it.
    if (event.detail >= 2 && selectedSet.has(key)) return
    if (selectedKeys.length > 1 && selectedSet.has(key)) {
      setExtra(selectedKeys)
      setAnchor(key)
      setActive(key)
      // A press inside several selected lists of one column opens the list for all of them.
      if (!isList(key) || !oneColumn(selectedKeys)) pendingCollapse.current = key
      return
    }
    collapse(key)
  }
  const cellMouseEnter = (key: string) => {
    if (!dragging.current) return
    if (pendingCollapse.current) {
      setAnchor(pendingCollapse.current)
      setExtra([])
      pendingCollapse.current = null
    }
    setActive(key)
  }
  const cellDoubleClick = (key: string, event: MouseEvent) => {
    if (onControl(event.target) || editingRef.current) return
    window.clearTimeout(collapseTimer.current)
    pendingCollapse.current = null
    startEdit(key)
  }

  useEffect(() => {
    const release = () => {
      dragging.current = false
      if (listPress.current) listTimer.current = window.setTimeout(() => openList.current(), 0)
      listPress.current = false
      const key = pendingCollapse.current
      if (!key) return
      pendingCollapse.current = null
      // A single click inside a multi-cell selection selects just that cell, unless a double-click follows.
      collapseTimer.current = window.setTimeout(() => { setAnchor(key); setActive(key); setExtra([]) }, DOUBLE_CLICK_MS)
    }
    window.addEventListener('mouseup', release)
    return () => { window.removeEventListener('mouseup', release); window.clearTimeout(collapseTimer.current); window.clearTimeout(listTimer.current) }
  }, [])

  // ---- Keyboard, paste and copy ----
  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    const target = event.target as HTMLElement
    if (editingRef.current || !active || !target.dataset.cell) return
    const column = columnByKey(splitKey(active).column)
    if (!column) return
    const key = event.key
    if (event.ctrlKey || event.metaKey) {
      const letter = key.toLowerCase()
      if (letter === 'z') { event.preventDefault(); undoPatches(sheet) }
      if (letter === 'd') { event.preventDefault(); fillDown() }
      if (letter === 'a') { event.preventDefault(); selectAll() }
      return
    }
    if (event.altKey) return
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    if (arrows[key]) { event.preventDefault(); move(...arrows[key], event.shiftKey); return }
    if (key === 'Tab') { event.preventDefault(); move(0, event.shiftKey ? -1 : 1); return }
    if (key === 'Escape' && selectedKeys.length > 1) { event.preventDefault(); collapse(active); return }
    if (key === 'Enter' || key === 'F2' || (key === ' ' && column.kind === 'select')) { event.preventDefault(); startEdit(active); return }
    if (key === 'Delete' || key === 'Backspace') { event.preventDefault(); clearSelected(); return }
    if (key.length === 1 && (column.kind === 'text' || column.kind === 'number')) { event.preventDefault(); startEdit(active, key) }
  }

  // One copied value fills the whole selection; a block pastes from the selection's top-left cell.
  const onPaste = (event: ClipboardEvent<HTMLTableElement>) => {
    if (editingRef.current || !active) return
    const text = event.clipboardData.getData('text/plain')
    if (!text) return
    event.preventDefault()
    const grid = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((line) => line.split('\t'))
    const edits: { partId: string; key: string; value: CellValue }[] = []
    let total = 0
    if (grid.length === 1 && grid[0].length === 1 && selectedKeys.length > 1) {
      for (const key of selectedKeys) {
        total++
        const { partId, column: columnKey } = splitKey(key)
        const column = columnByKey(columnKey)
        const part = partById(partId)
        const value = column && part ? coerce(column, part, grid[0][0]) : undefined
        if (value !== undefined) edits.push({ partId, key: columnKey, value })
      }
    } else {
      const rect = rectangle()
      const top = rect?.top ?? position(active).row
      const left = rect?.left ?? position(active).column
      grid.forEach((line, rowOffset) => line.forEach((raw, columnOffset) => {
        total++
        const target = visualGrid[top + rowOffset]?.[left + columnOffset]
        const point = target ? splitKey(target) : null
        const part = point && partById(point.partId)
        const column = point && columnByKey(point.column)
        const value = part && column ? coerce(column, part, raw) : undefined
        if (part && column && value !== undefined) edits.push({ partId: part.id, key: column.key, value })
      }))
    }
    const applied = applyEdits(edits)
    if (applied < total) notify('error', `${applied} of ${total} pasted cells applied. Locked, file and unlisted values were skipped.`)
  }

  // Copies the selected rectangle as tab-separated text, which Excel pastes as cells.
  const onCopy = (event: ClipboardEvent<HTMLTableElement>) => {
    if (editingRef.current || !active) return
    const rect = rectangle()
    if (!rect) return
    event.preventDefault()
    const lines = []
    for (let row = rect.top; row <= rect.bottom; row++) {
      lines.push(visualGrid[row].slice(rect.left, rect.right + 1).map((key) => {
        const point = splitKey(key), part = partById(point.partId), column = columnByKey(point.column)
        return part && column ? column.get(candidateOf(part)) : ''
      }).join('\t'))
    }
    event.clipboardData.setData('text/plain', lines.join('\n'))
  }

  // ---- Save ----
  const discard = () => {
    if (!window.confirm(`Discard ${summary.cells} unsaved ${summary.cells === 1 ? 'cell edit' : 'cell edits'}?`)) return
    clearPatches(sheet)
    setReason('')
    setEditing(null)
  }

  /**
   * Saves every pending edit as one sheet update. The save dialog has shown the changes, the reason and what the
   * save clears or locks, so pressing Save there is the confirmation. True once saved.
   */
  const saveAll = async (): Promise<boolean> => {
    if (!pendingRows.length || saving) return false
    if (summary.issueCount) { notify('error', 'Fix the highlighted cells before saving.'); return false }
    if (summary.reasonItems.length && !reason.trim()) { notify('error', 'Enter a reason for these corrections.'); return false }
    setSaving(true)
    try {
      const saveReason = reasonItems.length ? reason.trim() : ''
      // The Designer's files upload one by one before the text save. Everything is checked first, so a bad file
      // or reason never leaves a save half done; every sheet's reason follows the same rule as the server's.
      const uploads = pendingUploads(pendingRows, allColumns)
      const problem = (saveReason ? reasonIssue(saveReason) : undefined) ?? await firstUploadIssue(uploads)
      if (problem) { notify('error', problem); return false }
      window.clearTimeout(settle.current)
      setUploadSteps(uploads.map((item) => ({ item, state: 'queued' })))
      const { parts: candidates, saved, error } = await uploadAll(pendingRows.map((item) => item.candidate), uploads, allColumns,
        (item, part) => uploadServerAttachment(part.id, item.type, item.file, saveReason, part.revision ?? 0),
        (item, part) => removeServerAttachment(part.id, item.type, saveReason, part.revision ?? 0),
        (item, state) => setUploadSteps((steps) => steps.map((step) => step.item === item ? { item, state } : step)))
      if (error) {
        // Files stored before the failure stay stored: drop them from the draft and reload so revisions match.
        if (saved.length) { setPatches(sheet, withoutSaved(patches, saved), saved); await refresh().catch(() => undefined) }
        notify('error', `${error instanceof Error ? error.message : 'The selected file could not be saved.'}${saved.length ? ` Saved: ${savedSummary(saved)}. Your other edits are still pending.` : ''}`)
        return false
      }
      if (await saveParts(candidates, saveReason, user, savedSummary(saved))) {
        notify('success', `${summary.cells} edited ${summary.cells === 1 ? 'cell' : 'cells'} saved as one sheet update.`)
        clearPatches(sheet)
        setReason('')
        return true
      }
      if (saved.length) setPatches(sheet, withoutSaved(patches, saved), saved)
      return false
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'The selected file could not be saved.')
      return false
    } finally {
      setSaving(false)
      // Stored files show their check briefly; a failed one keeps its mark until the next save.
      settle.current = window.setTimeout(() => setUploadSteps((steps) => steps.filter((step) => step.state === 'failed')), 1600)
    }
  }

  const revealCell = (partId: string, field: string) => setReveal({ partId, field })

  // Keep keyboard focus on the active cell unless something inside it (an editor or picker) has focus.
  useEffect(() => {
    if (!active || editing) return
    const element = cellElement(active)
    if (element && !element.contains(document.activeElement)) element.focus({ preventScroll: dragging.current })
  }, [active, editing])

  useEffect(() => {
    const part = reveal && rows.find((item) => item.id === reveal.partId)
    if (!reveal || !part) return
    const logical = allColumns.find((item) => item.key === reveal.field || fieldOf(item, candidateOf(part)) === reveal.field)
    const column = columns.find((item) => item.key === (logical?.visibleColumnKey ?? logical?.key)) ?? columns[0]
    if (!column) return
    const key = cellKey(reveal.partId, column.key)
    setReveal(null)
    collapse(key)
    setFlash(key)
    requestAnimationFrame(() => {
      const element = cellElement(key)
      element?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
      if (logical?.visibleColumnKey) element?.querySelector<HTMLElement>(`[data-file-field="${CSS.escape(logical.key)}"] button`)?.focus()
      // The cell may have been the active one already; the keyboard still has to come back from the history.
      else element?.focus({ preventScroll: true })
    })
  }, [reveal, rows, columns])

  useEffect(() => {
    if (!flash) return
    const timeout = window.setTimeout(() => setFlash(null), 1800)
    return () => window.clearTimeout(timeout)
  }, [flash])

  return {
    sheet, rows, columns, tableProps: { ref: tableRef, onKeyDown, onPaste, onCopy },
    candidateOf, isPending: (partId: string, key: string) => key in (patches[partId] ?? {}),
    rowPending: (partId: string) => !!patches[partId],
    pendingValue: (partId: string, key: string) => patches[partId]?.[key],
    issueAt: (key: string) => issueByCell[key], active, editing, flash,
    isSelected: (key: string) => selectedSet.has(key), selectionCount: selectedKeys.length,
    cellMouseDown, cellMouseEnter, cellDoubleClick, selectColumn,
    /** One list for all chosen cells, when they stand in one column; and back to a single cell. */
    chooseForSelection: () => openList.current(),
    selectionColumn: selectedKeys.length > 1 && oneColumn(selectedKeys) && isList(selectedKeys[0]) ? columnByKey(splitKey(selectedKeys[0]).column) : undefined,
    clearSelection: () => { if (active) collapse(active) },
    startEdit, setEditValue: (value: string) => { if (editingRef.current) setEditing({ ...editingRef.current, value }) },
    commitEdit, chooseOption, cancelEdit, setCell,
    summary, reason, setReason,
    saving, saveAll, discard,
    /** The files of the last save and where each is; `uploadOf` gives one cell's. */
    uploadSteps, uploadOf: (partId: string, key: string) => uploadSteps.find((step) => step.item.partId === partId && step.item.key === key)?.state, undo: () => undoPatches(sheet), canUndo: undo.length > 0, revealCell,
  }
}

export type SheetController = ReturnType<typeof useSheet>
