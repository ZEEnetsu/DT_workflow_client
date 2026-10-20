import { useEffect, useRef } from 'react'
import { RefreshCw, TriangleAlert } from 'lucide-react'
import { ASSEMBLY_STATUSES, readinessSegments, SHORT_STATUS, STATUS_TONE } from '../../domain/assembly'
import type { ProjectAssembly } from '../../domain/types'
import { assemblyLabel, orderLabel } from '../../domain/orders'
import { StatusBadge } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { KitStack, SEGMENT_CLASS } from '../assembly/kit'
import { OkRing } from '../quality/PieceBar'
import { projectAssemblies } from './api'

const LEGEND = readinessSegments({ ok: 0, awaiting: 0, rework: 0, rejected: 0, reordered: 0, notDelivered: 0 })

function ReadinessRow({ machineCode, row }: { machineCode: string; row: ProjectAssembly }) {
  const segments = readinessSegments(row).filter((segment) => segment.count > 0)
  return <li className={tw('dir-readiness-row')} data-issue={row.issue}>
    <div className={tw('dir-readiness-name')}><small>{assemblyLabel(machineCode, row.code)}</small><strong>{row.name}</strong><span>{row.parts} {row.parts === 1 ? 'part' : 'parts'} · {row.pieces} pcs</span></div>
    <div className={tw('dir-readiness-bar')}>
      <KitStack segments={readinessSegments(row)} total={row.pieces} />
      <p>{segments.map((segment) => <span key={segment.key}><b>{segment.count}</b> {segment.label}</span>)}</p>
    </div>
    <div className={tw('dir-readiness-status')}>
      {row.issue && <span className={tw('asm-flag')}><TriangleAlert size={12} aria-hidden="true" />Issue</span>}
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

  return <section className={tw('dir-readiness')} aria-labelledby="dir-readiness-title">
    <div className={tw('dir-readiness-hero')}>
      <div className={tw('dir-readiness-title')}><small>{orderLabel(machineCode)}</small><h2 id="dir-readiness-title">Assembly readiness</h2></div>
      <OkRing ok={ok} total={pieces} tone="hero" />
      <ul className={tw('dir-readiness-counts')} aria-label="Assemblies by status">
        <li className={tw('q-band-hot')}><b>{ok}/{pieces}</b>pcs OK</li>
        {ASSEMBLY_STATUSES.map((status) => <li key={status} className={tw('q-band-chip')}><b>{rows.filter((row) => row.status === status).length}</b>{SHORT_STATUS[status]}</li>)}
        {flagged > 0 && <li className={tw('asm-band-issue')}><TriangleAlert size={13} aria-hidden="true" /><b>{flagged}</b>with issue</li>}
      </ul>
    </div>
    <div className={tw('dir-readiness-main')}>
      <div className={tw('dir-readiness-head')}>
        <h3>Assemblies<span className={tw('count-chip')}>{rows.length}</span></h3>
        <ul className={tw('q-legend')} aria-label="Piece colours">{LEGEND.map((item) => <li key={item.key}><i className={tw(`q-dot ${SEGMENT_CLASS[item.key]}`)} aria-hidden="true" />{item.label}</li>)}</ul>
      </div>
      {readiness.data
        ? rows.length
          ? <ol className={tw('dir-readiness-rows')}>{rows.map((row) => <ReadinessRow key={row.code} machineCode={machineCode} row={row} />)}</ol>
          : <div className="p-5"><p className={tw('q-empty')}>No MFG parts on this machine yet.</p></div>
        : readiness.error
          ? <div className="grid justify-items-start gap-3 p-5"><p role="alert" className={tw('q-error')}>{readiness.error}</p><button type="button" className={tw('button button-secondary q-touch')} onClick={() => void readiness.refresh()}><RefreshCw size={15} aria-hidden="true" />Try again</button></div>
          : <div className="grid gap-4 p-5" role="status" aria-label="Loading assembly readiness">{Array.from({ length: 3 }, (_, index) => <span key={index} className="block h-9 animate-pulse rounded-xl bg-surface-soft motion-reduce:animate-none" />)}</div>}
    </div>
  </section>
}
