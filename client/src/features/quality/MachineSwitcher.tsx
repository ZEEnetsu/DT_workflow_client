import { CircleCheck, Play } from 'lucide-react'
import type { MachineSummary } from '../../domain/quality'
import type { QualityBoardPart } from '../../domain/types'
import { BatchPicker } from '../../shared/components/BatchPicker'
import { tw } from '../../shared/styles/classes'
import { PieceBar } from './PieceBar'

/**
 * The one bar above the sheet: the batch dropdown ("All orders" pinned on top, then the newest batches, each
 * with its parts to inspect; while the sheet is narrowed every batch shows how many parts match), the batch's
 * pieces with its OK share, and the way into the inspect queue.
 */
export function MachineSwitcher({ all, machines, selected, matches, next, waiting, onSelect, onStart }: {
  all: MachineSummary
  machines: MachineSummary[]
  selected: string
  /** Matching parts per machine while searching, filtering or on a queue tab. */
  matches?: Map<string, number>
  /** The first part of the inspect queue, and how many parts are in it. */
  next?: QualityBoardPart
  waiting: number
  onSelect: (code: string) => void
  onStart: () => void
}) {
  const current = machines.find((machine) => machine.code === selected) ?? all
  const summaries = new Map(machines.map((machine) => [machine.code, machine]))
  const matchOf = (code: string) => matches ? code === 'all' ? [...matches.values()].reduce((sum, count) => sum + count, 0) : matches.get(code) ?? 0 : undefined
  const badge = (code: string, toInspect: number) => {
    const match = matchOf(code)
    if (match !== undefined) return <span className={tw('q-mswitch-match')} aria-label={`${match} matching ${match === 1 ? 'part' : 'parts'}`}>{match}</span>
    return toInspect > 0 ? <span className={tw('q-mswitch-hot')} aria-label={`${toInspect} to inspect`}><span className={tw('q-pulse')} aria-hidden="true" />{toInspect}</span> : undefined
  }

  return <section className={tw('q-mbar')} aria-label="Order and inspection progress">
    <BatchPicker variant="bar" batches={machines} selected={selected} onSelect={onSelect}
      pinned={{ code: 'all', label: 'All orders', detail: `${machines.length} active ${machines.length === 1 ? 'batch' : 'batches'}`, badge: badge('all', all.toInspect) }}
      badge={(batch) => badge(batch.code, summaries.get(batch.code)?.toInspect ?? 0)} dim={(batch) => matchOf(batch.code) === 0} />
    <div className={tw('q-mbar-progress')}>
      <PieceBar totals={current.totals} size="group" label={current.name} />
      <span className={tw('q-mbar-pct')}><b>{current.percent}%</b>OK</span>
    </div>
    <button type="button" className={tw('q-start')} disabled={!next} title={next ? `Next: ${next.partNo} · ${next.partName}` : undefined} onClick={onStart}>
      {next ? <Play size={17} aria-hidden="true" /> : <CircleCheck size={17} aria-hidden="true" />}{next ? 'Start inspecting' : 'Nothing to inspect'}{waiting > 0 && <span>{waiting}</span>}
    </button>
  </section>
}
