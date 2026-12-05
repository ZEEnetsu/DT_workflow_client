import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useSensor, useSensors, type DragStartEvent } from '@dnd-kit/core'
import { ArrowDownToLine, ArrowUpToLine, GripVertical, Hash, Lock, MoreHorizontal, Pin, PinOff } from 'lucide-react'
import { partPriority } from '../../domain/model'
import { allowedRange, moveIssue, moveTo, pinIssue, type QueuePin } from '../../domain/operation-queue-rules'
import { rowLabel, skilledFor, type PlanRow, type PlanStatus } from '../../domain/operation-queue'
import { durationHours, formatDuration, hoursIssue } from '../../domain/operations'
import type { Machinist } from '../../domain/types'
import { PriorityBadge, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { PartOpenButton } from './PartOpenButton'

/** Fixed column widths: cells keep their size while a row is lifted out. */
const COLUMNS = { handle: 48, position: 64, operation: 340, machinist: 250, status: 176, priority: 112, actions: 96 }
const TABLE_WIDTH = Object.values(COLUMNS).reduce((sum, width) => sum + width, 0)
const STATUS_TONE: Record<PlanStatus, 'red' | 'amber' | 'blue' | 'green'> = { 'Check machinist': 'red', Unassigned: 'amber', 'Material pending': 'blue', Ready: 'green' }
/** Scroll only near the very top or bottom (the top bar covers the first rows); never sideways, where the handle sits at the edge. */
const AUTO_SCROLL = { threshold: { x: 0, y: 0.1 }, acceleration: 8 }
const HELP ='To move this operation, press Space, then the up and down arrows. Press Space again to drop it, or Escape to cancel.'

export interface QueueTableProps {
  /** This page's rows, in list order. */
  rows: PlanRow[]
  /** The batch's whole list: numbers, limits and moves are worked out on it. */
  all: PlanRow[]
  machinists: Machinist[]
  /** Operations each machinist holds in this batch. */
  load: Map<string, number>
  /** Why the plan is read-only (the order is not Active), if it is. */
  locked: string | null
  /** A change is being saved: nothing else moves until it lands. */
  busy: boolean
  /** After every drop or move: the whole list in its new order, ready for the server. Indexes are 0-based. */
  onReorder: (updatedMasterRows: PlanRow[], movedRowId: string, oldGlobalIndex: number, newGlobalIndex: number) => void
  onPin: (row: PlanRow, pin: QueuePin | null) => void
  onAssign: (row: PlanRow, machinistId: string | null) => void
  onMoveTo: (row: PlanRow) => void
  /** Rows to mark: a whole part's operations, or one row. */
  highlight?: { partId?: string; key?: string } | null
}

type Drag = { key: string; slot: number; via: 'pointer' | 'keyboard' }
type Target = { position: number; own: boolean; issue?: string; at: { key: string; edge: 'before' | 'after' } }

/**
 * Where a lifted row would land for a slot between this page's rows (slot n = above the page's row n, the last
 * slot below its last row), worked out on the whole list: a page can be narrowed by search and filters.
 */
function targetFor(all: PlanRow[], rows: PlanRow[], key: string, slot: number): Target | null {
  const moving = all.find((row) => row.key === key)
  if (!moving || !rows.length) return null
  const own = moving.position
  const shown = rows.findIndex((row) => row.key === key)
  const below = slot >= rows.length
  const anchor = below ? rows[rows.length - 1] : rows[slot]
  const at = { key: anchor.key, edge: below ? 'after' as const : 'before' as const }
  // Right above or below itself is where it already is, even when filtered-out rows sit in between.
  if (shown >= 0 && (slot === shown || slot === shown + 1)) return { position: own, own: true, at }
  const rest = all.filter((row) => row.key !== key)
  const position = rest.findIndex((row) => row.key === anchor.key) + (below ? 2 : 1)
  if (position === own) return { position, own: true, at }
  return { position, own: false, issue: moveIssue(all, key, position), at }
}

export function QueueTable({ rows, all, machinists, load, locked, busy, onReorder, onPin, onAssign, onMoveTo, highlight }: QueueTableProps) {
  const [drag, setDrag] = useState<Drag | null>(null)
  const [said, setSaid] = useState('')
  const [refusal, setRefusal] = useState('')
  const rowEls = useRef(new Map<string, HTMLTableRowElement>())
  const pointerY = useRef<number | null>(null)
  const latest = useRef({ drag, rows, all })
  latest.current = { drag, rows, all }
  const frozen = !!locked || busy
  const target = drag ? targetFor(all, rows, drag.key, drag.slot) : null
  const showLine = !!target && !target.own && !target.issue
  const lifted = drag ? all.find((row) => row.key === drag.key) : undefined
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
  )

  // The slot under the pointer: above the first row whose middle is below it.
  const slotAt = (y: number) => {
    const shown = latest.current.rows
    for (let index = 0; index < shown.length; index++) {
      const rect = rowEls.current.get(shown[index].key)?.getBoundingClientRect()
      if (rect && y < rect.top + rect.height / 2) return index
    }
    return shown.length
  }

  // While dragging, follow the pointer (and the page as it scrolls under it).
  useEffect(() => {
    if (drag?.via !== 'pointer') return
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (pointerY.current === null) return
        const slot = slotAt(pointerY.current)
        setDrag((current) => current && current.slot !== slot ? { ...current, slot } : current)
      })
    }
    const mouse = (event: MouseEvent) => { pointerY.current = event.clientY; update() }
    const touch = (event: TouchEvent) => { if (event.touches[0]) { pointerY.current = event.touches[0].clientY; update() } }
    window.addEventListener('mousemove', mouse)
    window.addEventListener('touchmove', touch, { passive: true })
    window.addEventListener('scroll', update, true)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('mousemove', mouse); window.removeEventListener('touchmove', touch); window.removeEventListener('scroll', update, true) }
  }, [drag?.key, drag?.via])

  // The pointer says whether the row may land here.
  useEffect(() => {
    if (drag?.via !== 'pointer') return
    document.body.style.cursor = target?.issue ? 'not-allowed' : 'grabbing'
    return () => { document.body.style.cursor = '' }
  }, [drag?.via, target?.issue])

  // A save or a lock ends any keyboard lift.
  useEffect(() => { if (frozen && drag?.via === 'keyboard') setDrag(null) }, [frozen])

  /** Drops the lifted row where its target says, or tells why it went back. */
  const finish = (current: Drag | null) => {
    setDrag(null)
    pointerY.current = null
    if (!current) return
    const { all: list, rows: shown } = latest.current
    const moving = list.find((row) => row.key === current.key)
    const landing = targetFor(list, shown, current.key, current.slot)
    if (!moving || !landing) return
    if (landing.own) { setSaid(`${rowLabel(moving)} stays at #${moving.position}.`); return }
    if (landing.issue) {
      setRefusal(`${rowLabel(moving)} went back to #${moving.position}: ${landing.issue}`)
      setSaid(`Cannot drop there. ${landing.issue} It went back to #${moving.position}.`)
      return
    }
    const moved = moveTo(list, current.key, landing.position)
    if (!moved.entries) return
    setRefusal('')
    setSaid(`${rowLabel(moving)} moved to #${landing.position}.`)
    onReorder(moved.entries.map((row, index) => ({ ...row, position: index + 1 })), current.key, moving.position - 1, landing.position - 1)
  }

  const onDragStart = (event: DragStartEvent) => {
    const activator = event.activatorEvent as MouseEvent | TouchEvent
    const y = 'touches' in activator ? activator.touches[0]?.clientY : activator.clientY
    pointerY.current = y ?? null
    setRefusal('')
    setDrag({ key: String(event.active.id), slot: y === undefined ? 0 : slotAt(y), via: 'pointer' })
  }

  /** Space lifts and drops, the arrows step to the next slot this row may take on this page, Escape puts it back. */
  const onHandleKey = (row: PlanRow, event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (frozen) return
    const current = latest.current.drag
    if (!current || current.key !== row.key) {
      if (event.key !== ' ' && event.key !== 'Enter') return
      event.preventDefault()
      const index = rows.findIndex((item) => item.key === row.key)
      const range = allowedRange(all, row.key)
      setRefusal('')
      setDrag({ key: row.key, slot: index, via: 'keyboard' })
      setSaid(`Picked up ${rowLabel(row)}, #${row.position} of ${all.length}.${range ? ` It can go to #${range.min}–${range.max}.` : ''} Use the arrow keys, then Space to drop or Escape to cancel.`)
      return
    }
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault()
      setDrag(null)
      setSaid(`Cancelled. ${rowLabel(row)} stays at #${row.position}.`)
      return
    }
    if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); finish(current); return }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const step = event.key === 'ArrowUp' ? -1 : 1
    const here = targetFor(all, rows, row.key, current.slot)
    // The next slot that lands somewhere new and allowed, or back home.
    for (let slot = current.slot + step; slot >= 0 && slot <= rows.length; slot += step) {
      const next = targetFor(all, rows, row.key, slot)
      if (!next || next.position === here?.position) continue
      if (next.own || !next.issue) {
        setDrag({ ...current, slot })
        setSaid(next.own ? `Back at #${row.position}.` : `#${next.position}. Press Space to drop.`)
        return
      }
      setSaid(`Cannot go ${step < 0 ? 'higher' : 'lower'}: ${next.issue}`)
      return
    }
    setSaid(step < 0 ? 'This is the top of the page. Use Move to # for other pages.' : 'This is the bottom of the page. Use Move to # for other pages.')
  }

  return <DndContext sensors={sensors} autoScroll={AUTO_SCROLL} onDragStart={onDragStart} onDragEnd={() => finish(latest.current.drag)} onDragCancel={() => { setDrag(null); pointerY.current = null }}
    accessibility={{ screenReaderInstructions: { draggable: HELP }, announcements: { onDragStart: () => undefined, onDragOver: () => undefined, onDragMove: () => undefined, onDragEnd: () => undefined, onDragCancel: () => undefined } }}>
    <p className="sr-only" aria-live="assertive" aria-atomic="true">{said}</p>
    {refusal && <p role="status" className="flex items-center gap-2 border-b border-line bg-warning-soft px-5 py-2 text-xs font-semibold text-warning-ink max-[640px]:px-3">{refusal}</p>}
    <table className={`${tw('data-table')} table-fixed`} style={{ minWidth: TABLE_WIDTH, width: '100%' }} data-dragging={drag ? 'true' : undefined}>
      <Columns />
      <thead><tr>
        <th className="!sticky left-0 !z-[4] !px-0 text-center" data-export="skip"><span className="sr-only">Move</span></th>
        <th className="!sticky left-12 !z-[4] text-right shadow-[1px_0_var(--table-grid)]">#</th>
        <th>Operation</th><th>Machinist</th><th>Status</th><th>Priority</th>
        <th className={tw('action-col')} data-export="skip">Actions</th>
      </tr></thead>
      <tbody>{rows.map((row) => <QueueRow key={row.key} row={row} all={all} machinists={machinists} load={load} frozen={frozen} locked={locked}
        drop={showLine && target!.at.key === row.key ? target!.at.edge : undefined} marked={!!highlight && (highlight.key ? highlight.key === row.key : highlight.partId === row.partId)} dragging={drag?.key === row.key} keyboard={drag?.via === 'keyboard' && drag.key === row.key}
        register={(node) => { if (node) rowEls.current.set(row.key, node); else rowEls.current.delete(row.key) }}
        onHandleKey={onHandleKey} onPin={onPin} onAssign={onAssign} onMoveTo={onMoveTo}
        onMove={(position) => { const moved = moveTo(all, row.key, position); if (moved.entries) { setRefusal(''); onReorder(moved.entries.map((item, index) => ({ ...item, position: index + 1 })), row.key, row.position - 1, position - 1) } }} />)}</tbody>
    </table>
    {typeof document !== 'undefined' && createPortal(<DragOverlay zIndex={80} dropAnimation={{ duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' }}>
      {lifted && drag?.via === 'pointer' ? <OverlayRow row={lifted} issue={target?.issue} /> : null}
    </DragOverlay>, document.body)}
  </DndContext>
}

function Columns() {
  return <colgroup>{Object.entries(COLUMNS).map(([key, width]) => <col key={key} style={{ width }} />)}</colgroup>
}

/** Part, operation and time: "DT-5069-002 Guide rail" over "Op 2 of 4 · Lathe · 1 hr 30 min/pc · 6 hr batch". */
function OperationCell({ row }: { row: PlanRow }) {
  const hours = row.hoursPerPiece && !hoursIssue(row.hoursPerPiece) ? durationHours(row.hoursPerPiece)! : 0
  return <div className="min-w-0">
    <div className="flex min-w-0 items-baseline gap-2"><span className={tw('part-code')}>{row.part.partNo}</span><strong className={`${tw('part-name')} truncate`} title={row.part.partName}>{row.part.partName}</strong></div>
    <div className="mt-1 flex min-w-0 items-center gap-2 text-[11px] text-muted">
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-accent-soft px-2 py-0.5 font-bold text-accent"><span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />Op {row.index + 1} of {row.steps} · {row.type}</span>
      <span className="truncate tabular-nums">{hours ? `${formatDuration(hours)}/pc · ${formatDuration(hours * row.pieces)} batch` : 'Time not set'}</span>
    </div>
  </div>
}

function QueueRow({ row, all, machinists, load, frozen, locked, drop, marked, dragging, keyboard, register, onHandleKey, onPin, onAssign, onMoveTo, onMove }: {
  row: PlanRow; all: PlanRow[]; machinists: Machinist[]; load: Map<string, number>; frozen: boolean; locked: string | null
  drop?: 'before' | 'after'; marked: boolean; dragging: boolean; keyboard: boolean
  register: (node: HTMLTableRowElement | null) => void
  onHandleKey: (row: PlanRow, event: ReactKeyboardEvent<HTMLButtonElement>) => void
  onPin: QueueTableProps['onPin']; onAssign: QueueTableProps['onAssign']; onMoveTo: QueueTableProps['onMoveTo']; onMove: (position: number) => void
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef } = useDraggable({ id: row.key, disabled: frozen || !!row.pin })
  const label = rowLabel(row)
  const tint = row.pin ? '!bg-surface-soft' : keyboard ? '!bg-accent-soft' : ''
  const line = drop === 'before' ? 'shadow-[inset_0_2px_0_var(--accent)]' : drop === 'after' ? 'shadow-[inset_0_-2px_0_var(--accent)]' : ''
  const stickyLine = drop === 'before' ? 'shadow-[inset_0_2px_0_var(--accent),1px_0_var(--table-grid)]' : drop === 'after' ? 'shadow-[inset_0_-2px_0_var(--accent),1px_0_var(--table-grid)]' : 'shadow-[1px_0_var(--table-grid)]'
  const cell = `${tint} ${line}`
  return <tr ref={register} className={`${tw(`part-row ${marked ? 'selected-row' : ''}`)} ${dragging && !keyboard ? '[&>td]:opacity-40' : ''}`} data-selected={marked || undefined} data-plan-row={row.key} data-pinned={row.pin} data-drop={drop}>
    <td ref={setNodeRef} className={`sticky left-0 z-[3] !px-0 text-center ${cell}`} data-export="skip">
      {row.pin
        ? <span className="inline-grid size-9 place-items-center text-muted" title={`Pinned to the ${row.pin}`}><Lock size={15} aria-hidden="true" /><span className="sr-only">Pinned to the {row.pin}</span></span>
        : <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-roledescription="draggable row" aria-label={`Move ${label}, #${row.position}`} aria-pressed={keyboard || undefined} disabled={frozen}
          title={locked ?? 'Drag to move, or press Space'} className="inline-grid size-9 cursor-grab touch-none place-items-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-ink active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-line)] aria-pressed:bg-accent aria-pressed:text-white"
          onKeyDown={(event) => onHandleKey(row, event)}><GripVertical size={17} aria-hidden="true" /></button>}
    </td>
    <td className={`sticky left-12 z-[3] text-right ${tint} ${stickyLine}`} data-export-value={String(row.position)}><strong className="tabular-nums text-ink">#{row.position}</strong>{row.pin && <small className="block text-[10px] font-bold uppercase tracking-wide text-muted">{row.pin}</small>}</td>
    <td className={cell} data-export-value={`${row.part.partNo} ${row.part.partName} · Op ${row.index + 1} of ${row.steps} · ${row.type}`}><OperationCell row={row} /></td>
    <td className={cell} data-export-value={row.machinist ? `${row.machinist.name} (${row.machinist.code})` : 'Unassigned'}><MachinistPicker row={row} machinists={machinists} load={load} disabled={frozen} onAssign={onAssign} /></td>
    <td className={cell} data-export-value={row.status}><StatusBadge tone={STATUS_TONE[row.status]}>{row.status}</StatusBadge>{row.check && <small className="mt-1 block truncate text-[10px] font-semibold text-danger-ink">{row.check}</small>}</td>
    <td className={cell}><PriorityBadge priority={partPriority(row.part)} /></td>
    <td className={`${tw('action-col')} ${cell}`} data-export="skip"><span className="inline-flex items-center gap-1"><RowMenu row={row} all={all} disabled={frozen} reason={locked} onPin={onPin} onMoveTo={onMoveTo} onMove={onMove} /><PartOpenButton part={row.part} /></span></td>
  </tr>
}

/** "Unassigned" plus the active machinists with this machine; a flagged choice stays visible so PPC can see what to fix. */
function MachinistPicker({ row, machinists, load, disabled, onAssign }: { row: PlanRow; machinists: Machinist[]; load: Map<string, number>; disabled: boolean; onAssign: QueueTableProps['onAssign'] }) {
  const options = skilledFor(machinists, row.type)
  const flagged = row.machinistId && !options.some((person) => person.id === row.machinistId)
  if (!options.length && !row.machinistId) return <span className="text-xs text-muted">No {row.type} machinist · <Link className={tw('text-link')} to="/ppc/machinists">Add one</Link></span>
  const count = (id: string) => { const value = load.get(id) ?? 0; return `${value} ${value === 1 ? 'op' : 'ops'}` }
  return <select className={`${tw('toolbar-select')} w-full max-w-full ${row.check ? '!border-danger-ink' : ''}`} aria-label={`Machinist for ${rowLabel(row)}`} value={row.machinistId ?? ''} disabled={disabled}
    onChange={(event) => onAssign(row, event.target.value || null)}>
    <option value="">Unassigned</option>
    {flagged && <option value={row.machinistId} disabled>{row.machinist ? `${row.machinist.name} · ${row.check}` : 'Unknown machinist'}</option>}
    {options.map((person) => <option key={person.id} value={person.id}>{person.name} · {person.code} · {count(person.id)}</option>)}
  </select>
}

type MenuItem = { key: string; label: string; icon: typeof Pin; hint?: string; disabled?: string; run: () => void }

/** Move to top, bottom or a number, and pin or unpin; an item that can't be used says why. */
function RowMenu({ row, all, disabled, reason, onPin, onMoveTo, onMove }: { row: PlanRow; all: PlanRow[]; disabled: boolean; reason: string | null; onPin: QueueTableProps['onPin']; onMoveTo: QueueTableProps['onMoveTo']; onMove: (position: number) => void }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const range = allowedRange(all, row.key)
  const pinned = row.pin ? `Unpin it to move it.` : undefined
  const items: MenuItem[] = [
    { key: 'top', label: 'Move to top', icon: ArrowUpToLine, hint: range ? `#${range.min}` : undefined, disabled: pinned ?? (range && range.min === row.position ? 'Already as high as it can go.' : undefined), run: () => range && onMove(range.min) },
    { key: 'bottom', label: 'Move to bottom', icon: ArrowDownToLine, hint: range ? `#${range.max}` : undefined, disabled: pinned ?? (range && range.max === row.position ? 'Already as low as it can go.' : undefined), run: () => range && onMove(range.max) },
    { key: 'number', label: 'Move to #…', icon: Hash, disabled: pinned, run: () => onMoveTo(row) },
    ...(row.pin
      ? [{ key: 'unpin', label: 'Unpin', icon: PinOff, disabled: pinIssue(all, row.key, null), run: () => onPin(row, null) }]
      : (['top', 'bottom'] as const).map((pin) => ({ key: `pin-${pin}`, label: `Pin to ${pin}`, icon: Pin, disabled: pinIssue(all, row.key, pin), run: () => onPin(row, pin) }))),
  ]
  return <>
    <button ref={button} type="button" className={tw('table-action')} aria-label={`Actions for ${rowLabel(row)}`} aria-haspopup="menu" aria-expanded={open} disabled={disabled} title={reason ?? 'Move or pin'} onClick={() => setOpen((value) => !value)}><MoreHorizontal size={16} /></button>
    {open && <Menu anchor={button.current} items={items} label={`Actions for ${rowLabel(row)}`} onClose={() => { setOpen(false); button.current?.focus() }} />}
  </>
}

function Menu({ anchor, items, label, onClose }: { anchor: HTMLElement | null; items: MenuItem[]; label: string; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const [active, setActive] = useState(() => Math.max(0, items.findIndex((item) => !item.disabled)))
  useLayoutEffect(() => {
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const width = 248
    const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8)
    const below = window.innerHeight - rect.bottom
    setPlace(below > 300 || below > rect.top ? { left, top: rect.bottom + 4 } : { left, bottom: window.innerHeight - rect.top + 4 })
  }, [anchor])
  useEffect(() => { menu.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.focus() }, [active, place])
  useEffect(() => {
    const outside = (event: MouseEvent) => { if (!menu.current?.contains(event.target as Node) && !anchor?.contains(event.target as Node)) onClose() }
    const scrolled = (event: Event) => { if (!menu.current?.contains(event.target as Node)) onClose() }
    document.addEventListener('mousedown', outside)
    window.addEventListener('scroll', scrolled, true)
    window.addEventListener('resize', onClose)
    return () => { document.removeEventListener('mousedown', outside); window.removeEventListener('scroll', scrolled, true); window.removeEventListener('resize', onClose) }
  })
  if (!place) return null
  const onKeyDown = (event: ReactKeyboardEvent) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step) { event.preventDefault(); setActive((index) => (index + step + items.length) % items.length); return }
    if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); setActive(event.key === 'Home' ? 0 : items.length - 1); return }
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose() }
  }
  return createPortal(<div ref={menu} role="menu" aria-label={label} className={`${tw('dropdown-menu')} !max-h-none w-[248px]`} style={place} onKeyDown={onKeyDown}>
    {items.map((item, index) => <button key={item.key} type="button" role="menuitem" data-index={index} tabIndex={index === active ? 0 : -1} aria-disabled={!!item.disabled || undefined}
      className={`${tw('dropdown-option')} w-full !items-start !justify-start !whitespace-normal border-0 bg-transparent text-left focus:bg-surface-hover focus:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60 ${index === 3 ? 'mt-1 border-t border-line pt-2' : ''}`}
      onMouseEnter={() => setActive(index)} onClick={() => { if (item.disabled) return; onClose(); item.run() }}>
      <item.icon size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1"><span className="flex items-center justify-between gap-2 font-semibold text-ink">{item.label}{item.hint && <span className="tabular-nums text-[11px] font-bold text-muted">{item.hint}</span>}</span>
        {item.disabled && <small className="block text-[11px] leading-snug text-muted">{item.disabled}</small>}</span>
    </button>)}
  </div>, document.body)
}

/** The lifted row: same widths as the sheet, raised above it. A spot it can't take is named on the row itself. */
function OverlayRow({ row, issue }: { row: PlanRow; issue?: string }) {
  return <div className="relative" style={{ width: TABLE_WIDTH }}>
    {issue && <p className="absolute -top-9 left-12 max-w-[min(520px,calc(100vw-80px))] truncate rounded-lg border border-danger bg-danger-soft px-3 py-1.5 text-xs font-semibold text-danger-ink shadow-lg" role="presentation">{issue}</p>}
    <table className={`${tw('data-table')} table-fixed overflow-hidden rounded-xl opacity-90 shadow-[0_18px_44px_#06132c40] ring-1 ${issue ? 'ring-danger-ink' : 'ring-accent'}`} style={{ minWidth: 0, width: TABLE_WIDTH }}>
      <Columns />
      <tbody><tr>
        <td className="!px-0 text-center"><span className="inline-grid size-9 cursor-grabbing place-items-center text-accent"><GripVertical size={17} aria-hidden="true" /></span></td>
        <td className="text-right"><strong className="tabular-nums text-ink">#{row.position}</strong></td>
        <td><OperationCell row={row} /></td>
        <td><span className="truncate text-ink-soft">{row.machinist?.name ?? 'Unassigned'}</span></td>
        <td><StatusBadge tone={STATUS_TONE[row.status]}>{row.status}</StatusBadge></td>
        <td><PriorityBadge priority={partPriority(row.part)} /></td>
        <td />
      </tr></tbody>
    </table>
  </div>
}
