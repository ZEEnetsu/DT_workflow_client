import { CheckCircle2, FileCheck2, FileSpreadsheet, X } from 'lucide-react'
import { reasonIssue } from '../../domain/input-rules'
import { tw } from '../../shared/styles/classes'
import { BusyIcon, ProgressRail } from '../../shared/components/ui'
import type { ImportPreview } from '../../lib/workflow-api'

/** checking → review → committing → done → closing (collapses) → idle */
export type ImportPhase = 'idle' | 'checking' | 'review' | 'committing' | 'done' | 'closing'

export function ImportReview({ kind, file, phase, preview, reason, onReason, onCommit, onClose }: {
  kind: string
  file: string
  phase: ImportPhase
  preview: ImportPreview | null
  reason: string
  onReason: (value: string) => void
  onCommit: () => void
  onClose: () => void
}) {
  if (phase === 'idle') return null
  const working = phase === 'checking' || phase === 'committing'
  const finished = phase === 'done' || phase === 'closing'
  // The server's reason rule; the message shows once something is typed, and the commit waits for a valid reason.
  const reasonProblem = preview?.requiresReason ? reasonIssue(reason) : undefined
  // Collapses with the same grid-rows technique as the sidebar groups.
  return <div className="grid grid-rows-[1fr] transition-[grid-template-rows] duration-300 ease-out data-[open=false]:grid-rows-[0fr] motion-reduce:transition-none" data-open={phase !== 'closing'}>
    <div className="min-h-0 overflow-hidden">
      <section className={`mt-5 rounded-2xl bg-surface p-6 shadow-sm ${tw('enter-up')}`} aria-label="Import review" aria-busy={working}>
        <div className="flex items-start justify-between gap-4"><div><p className="text-small font-semibold text-muted">{kind} workbook review</p><h2 className="mt-1 text-head font-semibold text-ink">{file}</h2></div><button type="button" aria-label="Close import review" disabled={working} className="disabled:opacity-45" onClick={onClose}><X size={18} /></button></div>
        {phase === 'committing' && <div className="mt-4"><ProgressRail label="Committing workbook" /></div>}
        {phase === 'checking' ? <Checking /> : preview && <>
          <div className={`transition-opacity duration-300 ${phase === 'committing' ? 'pointer-events-none opacity-60' : ''}`}>
          <p className="mt-4 text-body text-ink-soft">{preview.summary.add} new · {preview.summary.update} changed · {preview.summary.unchanged} unchanged{preview.summary.previews !== undefined && <> · {preview.summary.previews} with preview pictures</>}</p>
          {!!preview.issues.length && <div className="mt-4 max-h-56 overflow-auto rounded-xl bg-danger-soft p-4 text-body text-danger-ink" role="alert">{preview.issues.map((issue, index) => <p key={index}>Row {issue.row}, {issue.column}: {issue.message}</p>)}</div>}
          {!preview.issues.length && <div className="mt-4 max-h-64 overflow-auto text-body text-ink-soft">{preview.preview.map((row, index) => <div key={row.row} className={`flex gap-4 border-b border-line-soft py-2 ${tw('enter-up')}`} style={{ animationDelay: `${Math.min(index, 10) * 28}ms` }}><strong className="min-w-40 text-ink">{row.partNo}</strong><span>{row.action === 'add' ? (row.picture ? 'New part with preview' : 'New part') : row.changes.length ? row.changes.map((change) => `${change.field}: ${String(change.before || '—')} → ${String(change.after || '—')}`).join(' · ') : 'Unchanged'}</span></div>)}</div>}
          </div>
          {!!preview.id && <div className="mt-5 flex flex-wrap items-end gap-3">
            {preview.requiresReason ? <label className="min-w-64 flex-1 text-body text-ink">Reason for corrections<input className="mt-2 w-full rounded-xl bg-input px-3 py-2 outline outline-1 outline-line focus:outline-accent-ink aria-invalid:outline-danger" value={reason} disabled={working || finished} aria-invalid={!!reason && !!reasonProblem} aria-describedby={reason && reasonProblem ? 'import-reason-error' : undefined} onChange={(event) => onReason(event.target.value)} />{!!reason && reasonProblem && <span id="import-reason-error" role="alert" className="mt-1.5 block text-small font-medium text-danger-ink">{reasonProblem}</span>}</label> : <p className="mr-auto text-body text-muted">No correction reason needed. Changes will still be recorded.</p>}
            <button type="button" className={finished ? `${tw('button status-green')} cursor-default border-transparent` : `${tw('button button-primary')} ${phase === 'committing' ? 'cursor-wait' : ''}`} disabled={!working && !finished && !!reasonProblem} aria-disabled={working || finished} aria-live="polite" onClick={() => { if (!working && !finished) onCommit() }}>
              {finished ? <CheckCircle2 size={16} aria-hidden="true" className={`shrink-0 ${tw('success-pop')}`} /> : <BusyIcon busy={phase === 'committing'} icon={FileCheck2} />}
              {finished ? importedLabel(preview) : phase === 'committing' ? 'Committing…' : 'Commit reviewed import'}
            </button>
          </div>}
        </>}
      </section>
    </div>
  </div>
}

const importedLabel = ({ summary }: ImportPreview) => {
  const count = summary.add + summary.update
  return count ? `Imported ${count} ${count === 1 ? 'part' : 'parts'}` : 'Import recorded'
}

/** While the server reads the workbook: what it is doing, an indeterminate rail, and rows shaped like the result. */
function Checking() {
  return <div className="mt-5 flex items-start gap-4" role="status" aria-live="polite">
    <span className="relative grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink">
      <FileSpreadsheet size={20} aria-hidden="true" />
      <span aria-hidden="true" className="absolute inset-0 rounded-xl ring-2 ring-accent-ink/25 motion-safe:animate-ping" />
    </span>
    <div className="min-w-0 flex-1">
      <p className="text-body font-semibold text-ink">Checking workbook</p>
      <p className="mt-0.5 text-small text-muted">Reading rows, part numbers and preview pictures…</p>
      <div className="mt-4"><ProgressRail label="Checking workbook" /></div>
      <div className="mt-5" aria-hidden="true">{[72, 56, 64].map((width) => <div key={width} className="flex items-center gap-4 border-b border-line-soft py-3"><span className={`${tw('skeleton-line')} w-36 shrink-0`} /><span className={tw('skeleton-line')} style={{ width: `${width}%` }} /></div>)}</div>
    </div>
  </div>
}
