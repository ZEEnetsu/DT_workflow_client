import { ArrowRight, History } from 'lucide-react'
import type { Attachment, DrawingVersion, PendingRevision, RevisionStage } from '../../domain/types'
import { AttachmentButton, shortDate, StatusBadge } from './ui'

export const REVISION_STAGE_TONE: Record<RevisionStage, 'blue' | 'green' | 'amber' | 'purple'> = {
  'RFQ sent': 'purple', 'Vendor chosen': 'purple', 'PO sent': 'blue', 'Partially received': 'amber', Received: 'green', 'Pieces received': 'green', 'In machining': 'amber', Machined: 'green',
}

/** The drawing's revision number, once it was revised. */
export function RevBadge({ rev }: { rev?: number }) {
  return rev ? <StatusBadge tone="blue">Rev {rev}</StatusBadge> : null
}

/** A revision waits for the Director. It only informs: the current drawing stays in use. */
export function RevisionPendingTag({ pending }: { pending?: Pick<PendingRevision, 'rev'> & Partial<PendingRevision> }) {
  if (!pending) return null
  const title = pending.requestedBy ? `${pending.requestedBy} · ${shortDate(pending.requestedAt!)}: ${pending.reason}` : 'Waiting for the Director. The current drawing stays in use.'
  return <span className="inline-flex" title={title}><StatusBadge tone="amber">Rev {pending.rev} pending</StatusBadge></span>
}

/** The files of one drawing version, each opening its own preview. */
export function RevisionFileLinks({ files }: { files: { drawing: Attachment; step?: Attachment; dxf?: Attachment } }) {
  return <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
    {[files.drawing, files.step, files.dxf].map((file) => file && <AttachmentButton key={file.id} attachment={file} label={file.type} />)}
  </span>
}

/** Drawings earlier revisions replaced, newest first: each opens as it was. `bare` leaves out the heading a tab already gives. */
export function DrawingVersions({ versions, bare = false }: { versions?: DrawingVersion[]; bare?: boolean }) {
  if (!versions?.length) return null
  return <section className="grid gap-2.5" aria-label="Earlier drawings">
    {!bare && <h3 className="m-0 flex items-center gap-2 text-[13px] font-extrabold text-ink"><History size={15} className="text-muted" aria-hidden="true" />Earlier drawings</h3>}
    <ol className="m-0 grid list-none gap-2 p-0">
      {[...versions].reverse().map((version) => <li key={version.rev} className="grid gap-1.5 rounded-xl bg-surface-soft px-3.5 py-2.5 text-[12px] text-ink-soft">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <strong className="inline-flex items-center gap-1.5 text-[12.5px] text-ink">Rev {version.rev}<ArrowRight size={12} className="text-muted" aria-label="replaced by" />Rev {version.rev + 1}</strong>
          <time className="text-muted" dateTime={version.replacedAt}>{shortDate(version.replacedAt)}</time>
          <RevisionFileLinks files={version} />
        </span>
        <span className="break-words">{version.reason} <span className="text-muted">· {version.requestedBy}, approved by {version.approvedBy}</span></span>
      </li>)}
    </ol>
  </section>
}
