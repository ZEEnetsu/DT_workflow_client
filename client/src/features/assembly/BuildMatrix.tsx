import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useState, type FormEvent } from 'react'
import { Boxes, CircleCheckBig, Flag, Hammer, PackageCheck, Play, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { cellBlock, COLUMN_KEY, kitSegments, SHORT_STATUS } from '../../domain/assembly'
import { stampDay } from '../../domain/quality'
import { assemblyLabel } from '../../domain/orders'
import type { AssemblyBoardAssembly, AssemblyCell, AssemblyStatus } from '../../domain/types'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { issueText, KitStack, kitsText } from './kit'

export type BuildAction = 'start' | 'complete'
const STATUS_ICON: Record<AssemblyStatus, LucideIcon> = { 'Collecting parts': Boxes, 'Ready to build': PackageCheck, 'In build': Hammer, Completed: CircleCheckBig }

/** One machine's build of one assembly: its status, and Start or Complete (or why not yet). */
function MatrixCell({ assembly, cell, canBuild, onBuild }: { assembly: AssemblyBoardAssembly; cell: AssemblyCell; canBuild: boolean; onBuild: (action: BuildAction) => void }) {
  const Icon = STATUS_ICON[cell.status]
  const block = cellBlock(assembly, cell)
  const label = `${cell.name} · ${assemblyLabel(assembly.machineCode, assembly.code)} ${assembly.name}`
  return <div className={tw('asm-cell')} data-status={COLUMN_KEY[cell.status]} data-issue={cell.issue}>
    <span className={tw('asm-cell-state')}><Icon size={14} aria-hidden="true" />{SHORT_STATUS[cell.status]}{cell.issue && <TriangleAlert size={14} className="ml-auto text-danger" aria-label="Flagged" />}</span>
    {cell.status === 'Ready to build' && canBuild && <button type="button" data-export="skip" className={tw('asm-cell-btn asm-cell-start')} aria-label={`Start ${label}`} onClick={() => onBuild('start')}><Play size={14} aria-hidden="true" />Start</button>}
    {cell.status === 'In build' && <>
      {canBuild && <button type="button" data-export="skip" className={tw('asm-cell-btn asm-cell-complete')} aria-label={`Complete ${label}`} disabled={!cell.canComplete} title={block ?? undefined} onClick={() => onBuild('complete')}><Flag size={14} aria-hidden="true" />Complete</button>}
      {block ? <small className={tw('asm-cell-why')}>{block}</small> : cell.build && <small className={tw('asm-cell-by')}>{cell.build.startedBy} · {stampDay(cell.build.startedAt)}</small>}
    </>}
    {cell.status === 'Completed' && cell.build && <small className={tw('asm-cell-by')}>{cell.build.completedBy ?? cell.build.startedBy} · {stampDay(cell.build.completedAt ?? cell.build.startedAt)}</small>}
  </div>
}

/**
 * The order's assemblies down the side, its machines across: every machine builds every assembly in
 * parallel from one pool of OK pieces. A row opens its kit; each cell starts or completes that machine's build.
 */
export function BuildMatrix({ assemblies, machines, canBuild, onOpen, onBuild }: {
  assemblies: AssemblyBoardAssembly[]
  machines: { serial: number; name: string }[]
  canBuild: boolean
  onOpen: (key: string) => void
  onBuild: (assembly: AssemblyBoardAssembly, cell: AssemblyCell, action: BuildAction) => void
}) {
  const built = (serial: number) => assemblies.filter((assembly) => assembly.serials.find((cell) => cell.serial === serial)?.status === 'Completed').length
  return <ScrollableTable>
    <table className={tw('data-table asm-matrix')} aria-label="Builds per machine">
      <thead><tr>
        <th className={tw('sticky-col sticky-head asm-mx-asm')}>Assembly</th>
        <th className={tw('asm-mx-kit')}>Kits</th>
        {machines.map((machine) => <th key={machine.serial} className={tw('asm-mx-machine')}>
          <span>{machine.name}</span><small>{built(machine.serial) === assemblies.length && assemblies.length ? 'Assembled' : `${built(machine.serial)}/${assemblies.length} built`}</small>
        </th>)}
      </tr></thead>
      <tbody>{assemblies.map((assembly) => <tr key={assembly.key} data-issue={assembly.issue}>
        <td className={tw('sticky-col asm-mx-asm')}>
          <button type="button" className={tw('asm-mx-open')} aria-label={`Open kit ${assemblyLabel(assembly.machineCode, assembly.code)} ${assembly.name}`} onClick={() => onOpen(assembly.key)}>
            <span className={tw('part-code')}>{assemblyLabel(assembly.machineCode, assembly.code)}</span>
            <strong>{assembly.name}</strong>
            <small>{assembly.kit.parts} {assembly.kit.parts === 1 ? 'part' : 'parts'} · {assembly.kit.ok}/{assembly.kit.pieces} pcs OK</small>
          </button>
          {assembly.issue && <span className={tw('asm-flag')}><TriangleAlert size={12} aria-hidden="true" />{issueText(assembly)}</span>}
        </td>
        <td className={tw('asm-mx-kit')}>
          <KitStack segments={kitSegments(assembly.parts)} total={assembly.kit.pieces} />
          <span>{kitsText(assembly)}</span>
        </td>
        {assembly.serials.map((cell) => <td key={cell.serial} className={tw('asm-mx-cell')}>
          <MatrixCell assembly={assembly} cell={cell} canBuild={canBuild} onBuild={(action) => onBuild(assembly, cell, action)} />
        </td>)}
      </tr>)}</tbody>
    </table>
  </ScrollableTable>
}

const OUTCOME: Record<BuildAction, (assembly: AssemblyBoardAssembly, cell: AssemblyCell) => string> = {
  start: (assembly, cell) => `${cell.name} starts building ${assembly.name} under your name, using one free kit.`,
  complete: (assembly, cell) => `${assembly.name} is marked built on ${cell.name}. Issues can no longer be raised from it.`,
}

/** A small confirm before Start build or Complete on one machine. A refused change shows here; the board reloads on a 409. */
export function BuildConfirmDialog({ assembly, cell, action, onClose, onConfirm }: { assembly: AssemblyBoardAssembly; cell: AssemblyCell; action: BuildAction; onClose: () => void; onConfirm: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  const start = action === 'start'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      await onConfirm()
      onClose()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not change the build.')
    } finally { setBusy(false) }
  }

  return <dialog {...modal} aria-modal="true" aria-labelledby="build-confirm-title" className={`${dialogClass} max-w-[440px]`}>
    <div className={tw('qr-dialog-head')}>
      <div><small>{start ? 'START BUILD' : 'COMPLETE ASSEMBLY'} · {cell.name}</small><h2 id="build-confirm-title">{assemblyLabel(assembly.machineCode, assembly.code)} · {assembly.name}</h2><p>{kitsText(assembly)} · {assembly.kit.ok}/{assembly.kit.pieces} pieces OK</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} onSubmit={(event) => void submit(event)}>
      <div className={tw('qr-outcome')}><span className={tw(start ? 'status-blue' : 'status-green')} aria-hidden="true">{start ? <Hammer size={16} /> : <Flag size={16} />}</span><p>{OUTCOME[action](assembly, cell)}</p></div>
      <PersistentMessage scope="assembly-build-error" text={error} onDismiss={() => setError('')} className={tw('q-error')} />
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost q-touch')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw(start ? 'asm-start' : 'asm-complete')} disabled={busy}><BusyIcon busy={busy} icon={start ? Play : Flag} />{busy ? 'Saving…' : start ? 'Start build' : 'Complete'}</button>
      </div>
    </form>
  </dialog>
}
