import { useEffect, useRef } from 'react'
import { ASSEMBLY_STATUSES, readinessSegments, SHORT_STATUS, STATUS_TONE } from '../../domain/assembly'
import type { ProjectAssembly } from '../../domain/types'
import { assemblyLabel } from '../../domain/orders'
import { StatusBadge } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { Figures } from '../../shared/ui/Details'
import { Loading, Message } from '../../shared/ui/Message'
import { Legend } from '../../shared/ui/Progress'
import { Status } from '../../shared/ui/Status'
import { kitParts, KitStack } from '../assembly/kit'
import { OkRing } from '../quality/PieceBar'
import { projectAssemblies } from './api'

const LEGEND = kitParts(readinessSegments({ ok: 0, awaiting: 0, rework: 0, rejected: 0, reordered: 0, notDelivered: 0 }))

function ReadinessRow({ machineCode, row }: { machineCode: string; row: ProjectAssembly }) {
  const segments = readinessSegments(row).filter((segment) => segment.count > 0)
  return <li className={tw('dir-readiness-row')} data-issue={row.issue}>
    <div className={tw('dir-readiness-name')}><small>{assemblyLabel(machineCode, row.code)}</small><strong>{row.name}</strong><span>{row.parts} {row.parts === 1 ? 'part' : 'parts'} · {row.pieces} pcs</span></div>
    <div className={tw('dir-readiness-bar')}>
      <KitStack segments={readinessSegments(row)} total={row.pieces} />
      <p>{segments.map((segment) => <span key={segment.key}><b>{segment.count}</b> {segment.label}</span>)}</p>
    </div>
    <div className={tw('dir-readiness-status')}>
      {row.issue && <Status signal="problem">Issue</Status>}
      <StatusBadge tone={STATUS_TONE[row.status]}>{SHORT_STATUS[row.status]}</StatusBadge>
      {row.units > 1 && <small className={tw('dir-readiness-built')}>{row.completed}/{row.units} built · {row.kits}/{row.units} kits</small>}
    </div>
  </li>
}

/**
 * The Director's view of a published machine's assemblies: overall OK pieces as a ring with the build
 * status counts, then one row per assembly with its piece mix, status and issue flag.
 * `partsAdded` counts the parts the Director added on the page; each new one reloads the counts at once.
 */
export function AssemblyReadiness({ machineCode, partsAdded = 0 }: { machineCode: string; partsAdded?: number }) {
  const readiness = useLiveQuery(() => projectAssemblies(machineCode))
  const { refresh } = readiness
  const seen = useRef(partsAdded)
  useEffect(() => {
    if (partsAdded === seen.current) return
    seen.current = partsAdded
    void refresh()
  }, [partsAdded, refresh])
  const rows = readiness.data?.assemblies ?? []
  const pieces = rows.reduce((sum, row) => sum + row.pieces, 0)
  const ok = rows.reduce((sum, row) => sum + Math.min(row.ok, row.pieces), 0)
  const flagged = rows.filter((row) => row.issue).length

  return <section className={`${tw('surface')} mt-6 p-5`} aria-labelledby="dir-readiness-title">
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <h2 id="dir-readiness-title" className="m-0 flex items-center gap-2 font-bold">Assembly readiness<span className={tw('count-chip')}>{rows.length}</span></h2>
      {rows.length > 0 && <Legend parts={LEGEND} label="Piece colours" />}
    </header>
    {rows.length > 0 && <div className="mt-4 mb-2 flex flex-wrap items-center gap-x-10 gap-y-4">
      <OkRing ok={ok} total={pieces} size={76} />
      <Figures label="Assemblies by status" items={[
        ['Pieces OK', `${ok} of ${pieces}`],
        ...ASSEMBLY_STATUSES.map((status) => [SHORT_STATUS[status], rows.filter((row) => row.status === status).length] as const),
        ...(flagged ? [['With an issue', <span key="issue" className="text-problem-ink">{flagged}</span>] as const] : []),
      ]} />
    </div>}
    {readiness.data
      ? rows.length
        ? <ol className={tw('dir-readiness-rows')}>{rows.map((row) => <ReadinessRow key={row.code} machineCode={machineCode} row={row} />)}</ol>
        : <p className="mt-3 text-muted">No MFG parts on this machine yet.</p>
      : readiness.error
        ? <Message className="mt-4" action={{ label: 'Try again', onSelect: () => void readiness.refresh() }}>{readiness.error}</Message>
        : <Loading label="Loading assembly readiness" rows={3} />}
  </section>
}
