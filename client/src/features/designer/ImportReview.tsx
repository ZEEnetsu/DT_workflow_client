import { I } from '../../shared/ui/icons'
import { reasonIssue } from '../../domain/input-rules'
import { tw } from '../../shared/styles/classes'
import { ProgressRail } from '../../shared/components/ui'
import type { ImportPreview } from '../../lib/workflow-api'
import { Group, Window } from '../../shared/ui/Window'
import { Field } from '../../shared/ui/Field'
import { Button } from '../../shared/ui/Button'
import { Figures } from '../../shared/ui/Details'

/** checking → review → committing → done → closing → idle */
export type ImportPhase = 'idle' | 'checking' | 'review' | 'committing' | 'done' | 'closing'

/** The workbook as the server read it: what it adds and changes, its problems, and the commit with a reason when needed. */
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
  const commit = !!preview?.id
  return <Window id="import-review" size="l" title={file} line={`${kind} workbook review`} busy={working} closeLabel="Close import review" onClose={onClose}
    onSubmit={(event) => { event.preventDefault(); if (!working && !finished && !reasonProblem) onCommit() }}
    summary={commit && phase !== 'checking' && `${preview!.summary.add} new · ${preview!.summary.update} changed`}
    actions={phase !== 'checking' && <>
      {!finished && <Button kind="quiet" disabled={working} onClick={onClose}>{commit ? 'Cancel' : 'Close'}</Button>}
      {commit && (finished
        ? <span className="dz-imported" role="status"><I.okCircle size={16} aria-hidden="true" />{importedLabel(preview!)}</span>
        : <Button kind="main" type="submit" icon={I.file} busy={phase === 'committing'} busyLabel="Committing…" disabled={!!reasonProblem}>Commit reviewed import</Button>)}
    </>}>
    {phase === 'checking' ? <Checking /> : preview && <div className="dz-review" data-busy={phase === 'committing' || undefined} aria-busy={working}>
      {phase === 'committing' && <ProgressRail label="Committing workbook" />}
      <Figures label="Workbook" items={[
        ['New', preview.summary.add],
        ['Changed', preview.summary.update],
        ['Unchanged', preview.summary.unchanged],
        ...(preview.summary.previews !== undefined ? [['With pictures', preview.summary.previews] as const] : []),
      ]} />
      {preview.issues.length > 0
        ? <Group title="Fix these in the workbook" aside={preview.issues.length} line="Nothing is imported while a row has a problem.">
          <ul className="dz-issues" role="alert">{preview.issues.map((issue, index) => <li key={index}><b>Row {issue.row}</b><span>{issue.column}: {issue.message}</span></li>)}</ul>
        </Group>
        : <Group title="Rows" aside={preview.preview.length}>
          <ul className="dz-rows">{preview.preview.map((row, index) => <li key={row.row} className={tw('enter-up')} style={{ animationDelay: `${Math.min(index, 10) * 28}ms` }}>
            <b>{row.partNo}</b>
            <span>{row.action === 'add' ? (row.picture ? 'New part with preview' : 'New part') : row.changes.length ? row.changes.map((change) => `${change.field}: ${String(change.before || '—')} → ${String(change.after || '—')}`).join(' · ') : 'Unchanged'}</span>
          </li>)}</ul>
        </Group>}
      {commit && (preview.requiresReason
        ? <Field label="Reason for corrections" hint="Saved with every corrected value in the history." error={reason ? reasonProblem : undefined}>
          <input value={reason} disabled={working || finished} onChange={(event) => onReason(event.target.value)} />
        </Field>
        : <p className="dz-quiet">No correction reason needed. Changes will still be recorded.</p>)}
    </div>}
  </Window>
}

const importedLabel = ({ summary }: ImportPreview) => {
  const count = summary.add + summary.update
  return count ? `Imported ${count} ${count === 1 ? 'part' : 'parts'}` : 'Import recorded'
}

/** While the server reads the workbook: what it is doing, an indeterminate rail, and rows shaped like the result. */
function Checking() {
  return <div className="flex items-start gap-4" role="status" aria-live="polite">
    <span className="relative grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink">
      <I.sheet size={20} aria-hidden="true" />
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
