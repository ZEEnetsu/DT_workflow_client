import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { CheckCircle2, ChevronRight, Clock, Lock, Truck } from 'lucide-react'
import { arrivalLabel, isLocked, lockLabel, STATUS_TONE, stampDay, sumSegments, type AssemblySection, type MachineSection } from '../../domain/quality'
import type { QualityBoardPart } from '../../domain/types'
import { assemblyLabel, orderLabel } from '../../domain/orders'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { PartPreview, PriorityBadge, StatusBadge } from '../../shared/components/ui'
import { RevisionPendingTag } from '../../shared/components/Revision'
import { tw } from '../../shared/styles/classes'
import { PieceBar } from './PieceBar'
import type { Density } from './useQualityView'

export const machineKey = (code: string) => `m:${code}`
export const assemblyKey = (key: string) => `a:${key}`
const stop = (event: MouseEvent) => event.stopPropagation()
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

type RowState = 'locked' | 'inspect' | 'done' | 'ready'
const rowState = (part: QualityBoardPart): RowState =>
  isLocked(part) ? 'locked' : part.status === 'To inspect' ? 'inspect' : part.ledger.ok >= part.ledger.required ? 'done' : 'ready'

/** Where the next pieces are, coloured by how late they are. */
function Arrival({ part, today }: { part: QualityBoardPart; today: string }) {
  if (!part.incoming) return <span className={tw('q-lock-chip')}><Lock size={12} aria-hidden="true" />{lockLabel(part)}</span>
  const { label, tone } = arrivalLabel(part.incoming, today)
  const Icon = part.incoming.stage === 'Ordered' || part.incoming.stage === 'Delayed' ? Truck : Clock
  return <span className={tw(`q-arrival status-${tone}`)}><Icon size={12} aria-hidden="true" />{label}</span>
}

const allDone = (parts: QualityBoardPart[]) => parts.every((part) => part.ledger.ok >= part.ledger.required)

/** A collapsible group heading: chevron, code, title with its part count, and the work waiting in it (or All OK). */
/** `inline` puts the title and its count on one line, for the shorter assembly rows. */
function GroupToggle({ groupKey, open, onToggle, mark, title, meta, parts, inline = false, badge }: {
  groupKey: string; open: boolean; onToggle: (key: string, open: boolean) => void
  mark: ReactNode; title: string; meta: string; parts: QualityBoardPart[]; inline?: boolean
  /** Shown instead of the waiting work, when set (null shows nothing): an order on hold has none to do now. */
  badge?: ReactNode
}) {
  const toInspect = parts.filter((part) => part.status === 'To inspect').length
  return <button type="button" data-row-nav data-group={groupKey} className={tw('q-group-toggle')} aria-expanded={open} onClick={() => onToggle(groupKey, !open)}>
    <ChevronRight size={17} aria-hidden="true" className={tw('q-group-chevron')} />
    {mark}
    <span className={tw('q-group-title')} data-inline={inline}><strong>{title}</strong><small>{meta}</small></span>
    {badge !== undefined ? badge
      : toInspect > 0 ? <span className={tw('q-hot-chip')}><span className={tw('q-pulse')} aria-hidden="true" />{toInspect} to inspect</span>
      : allDone(parts) && <span className={tw('q-ready-chip')}><CheckCircle2 size={13} aria-hidden="true" />All OK</span>}
  </button>
}

/** Who supplies the part and when its pieces last came in, or where the next ones are. */
function VendorLine({ part, state, today }: { part: QualityBoardPart; state: RowState; today: string }) {
  const name = part.vendorName ?? (part.incoming?.stage === 'In-house' ? 'In-house' : '')
  const latest = part.lots.at(-1)
  const next = state !== 'locked' && part.incoming ? arrivalLabel(part.incoming, today) : undefined
  const when = next ? <span className={tw(next.tone === 'red' ? 'q-late' : '')}>next {next.label.charAt(0).toLowerCase()}{next.label.slice(1)}</span> : latest && state !== 'locked' ? `received ${stampDay(latest.deliveredAt)}` : null
  if (!name && !when) return null
  return <small className={tw('q-vendor')} title={part.vendorName}>{name}{name && when && ' · '}{when}</small>
}

function PartRow({ part, compact, selected, today, onOpen }: { part: QualityBoardPart; compact: boolean; selected: boolean; today: string; onOpen: (id: string) => void }) {
  const state = rowState(part)
  const spec = [part.material, part.hardening, part.surfaceTreatment].filter(Boolean).join(' · ')
  return <tr className={tw('part-row q-row')} data-state={state} data-selected={selected} onClick={() => onOpen(part.id)}>
    <td className={tw('mfg-pin-no sticky-body')}>
      <button type="button" data-row-nav data-open-part={part.id} className={tw('q-open')} aria-label={`Open ${part.partNo} · ${part.partName}`} onClick={(event) => { event.stopPropagation(); onOpen(part.id) }}>
        <span className={tw('q-code')}>{part.partNo}</span>
      </button>
    </td>
    {!compact && <td className={tw('mfg-pin-preview sticky-body')} onClick={stop}><PartPreview part={part} downloadable={false} /></td>}
    <td className={tw(`${compact ? 'mfg-pin-name-compact' : 'mfg-pin-name'} sticky-body`)}><span className={tw('q-part')} data-compact={compact} title={spec ? `${part.partName} · ${spec}` : part.partName}>
      <span className={tw('q-part-top')}><strong className={tw('q-part-name')}>{part.partName}</strong>{part.priority !== 'Normal' && <PriorityBadge priority={part.priority} />}<RevisionPendingTag pending={part.revisionPending ? { rev: part.revisionPending } : undefined} /></span>
      {spec && <small>{spec}</small>}
    </span></td>
    <td className={tw('number-col quantity-cell')}>{part.quantity / part.units}</td>
    <td className={tw('number-col quantity-cell')}>{part.quantity}</td>
    <td><span className={tw('q-pieces')}><PieceBar totals={sumSegments([part])} size="row" label={part.partNo} /></span></td>
    <td><span className={tw('q-status')} data-compact={compact}>
      {state === 'locked' ? <Arrival part={part} today={today} /> : <StatusBadge tone={STATUS_TONE[part.status]}>{part.status}</StatusBadge>}
      {!compact && <VendorLine part={part} state={state} today={today} />}
    </span></td>
  </tr>
}

/**
 * The inspection sheet: machine and assembly heading rows that fold away, then a row per part. Parts
 * that have not arrived stay in part-number order, dimmed, with where their pieces are. ↑/↓ move between
 * rows, ←/→ fold a heading, Enter opens.
 */
export function QualitySheet({ sections, showMachines, density, openId, today, isOpen, onToggle, onOpen }: {
  sections: MachineSection[]
  showMachines: boolean
  density: Density
  openId: string | null
  today: string
  isOpen: (key: string, hot: boolean) => boolean
  onToggle: (key: string, open: boolean) => void
  onOpen: (partId: string) => void
}) {
  const compact = density === 'compact'
  const columns = compact ? 6 : 7
  const hot = (parts: QualityBoardPart[]) => parts.some((part) => part.status === 'To inspect')

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    const target = event.target as HTMLElement
    if (!target.matches('[data-row-nav]')) return
    const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-row-nav]')]
    const index = controls.indexOf(target)
    const go = (next: number) => {
      event.preventDefault()
      const control = controls[Math.max(0, Math.min(controls.length - 1, next))]
      control?.focus()
      control?.scrollIntoView?.({ block: 'nearest' })
    }
    if (event.key === 'ArrowDown') go(index + 1)
    else if (event.key === 'ArrowUp') go(index - 1)
    else if (event.key === 'Home') go(0)
    else if (event.key === 'End') go(controls.length - 1)
    else if (target.dataset.group && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault()
      onToggle(target.dataset.group, event.key === 'ArrowRight')
    }
  }

  const assemblyRows = (assembly: AssemblySection, nested: boolean, held = false) => {
    const key = assemblyKey(assembly.key)
    const open = isOpen(key, hot(assembly.parts))
    return [
      <tr key={key} className={tw('q-group-asm')} data-nested={nested}><td colSpan={columns}>
        <GroupToggle groupKey={key} open={open} onToggle={onToggle} parts={assembly.parts} title={assembly.name} inline badge={held ? null : undefined}
          mark={<span className={tw('q-asm-code')}>{assemblyLabel(assembly.machineCode, assembly.code)}</span>} meta={plural(assembly.parts.length, 'part')} />
      </td></tr>,
      ...(open ? assembly.parts.map((part) => <PartRow key={part.id} part={part} compact={compact} selected={openId === part.id} today={today} onOpen={onOpen} />) : []),
    ]
  }

  return <ScrollableTable>
    <table className={tw('data-table q-sheet')} data-density={density} onKeyDown={onKeyDown}>
      <thead><tr>
        <th className={tw('mfg-pin-no sticky-head')}>Part no.</th>
        {!compact && <th className={tw('mfg-pin-preview sticky-head')}>Preview</th>}
        <th className={tw(`${compact ? 'mfg-pin-name-compact' : 'mfg-pin-name'} sticky-head`)}>Part</th><th className={tw('number-col')}>Qty</th><th className={tw('number-col')}>Batch qty</th><th>Pieces</th><th>Status</th>
      </tr></thead>
      <tbody>{sections.flatMap((section) => {
        const held = section.status === 'On hold'
        if (!showMachines) return section.assemblies.flatMap((assembly) => assemblyRows(assembly, false, held))
        const key = machineKey(section.code)
        const mark = <span className={tw('q-machine-mark')}>{orderLabel(section.code)}</span>
        if (!section.parts.length) return [<tr key={key} className={tw('q-group-machine')}><td colSpan={columns}>
          <span className={tw('q-group-toggle q-group-static')}><span className="w-4.25" aria-hidden="true" />{mark}<span className={tw('q-group-title')}><strong>{section.name}</strong><small>No drawing-ready MFG parts yet</small></span></span>
        </td></tr>]
        const open = isOpen(key, hot(section.parts))
        return [
          <tr key={key} className={tw('q-group-machine')}><td colSpan={columns}>
            <GroupToggle groupKey={key} open={open} onToggle={onToggle} parts={section.parts} title={section.name} mark={mark} badge={held ? <StatusBadge tone="amber">On hold</StatusBadge> : undefined}
              meta={`${plural(section.parts.length, 'part')} · ${plural(section.assemblies.length, 'assembly', 'assemblies')}`} />
          </td></tr>,
          ...(open ? section.assemblies.flatMap((assembly) => assemblyRows(assembly, true, held)) : []),
        ]
      })}</tbody>
    </table>
  </ScrollableTable>
}
