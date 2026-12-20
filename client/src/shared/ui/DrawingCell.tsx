import type { Attachment, PendingRevision } from '../../domain/types'
import { AttachmentButton, shortDate } from '../components/ui'

/**
 * A part's drawing in one cell of a sheet: its revision, a dot while this role has not opened it since it changed, and
 * one quiet line for what is waiting or how often it was replaced. Excel gets the file name with all of it, or with
 * `nameOnly` just the file name, as pages that never showed the revision always gave it.
 */
export function DrawingCell({ drawing, pending, replaced = 0, isNew = false, nameOnly = false, onViewed }: {
  drawing?: Attachment
  /** A revision that waits for the Director; the current drawing stays in use. */
  pending?: Pick<PendingRevision, 'rev'> & Partial<PendingRevision>
  replaced?: number
  isNew?: boolean
  nameOnly?: boolean
  onViewed?: () => void
}) {
  const rev = drawing?.rev ? `Rev ${drawing.rev}` : ''
  const waits = pending ? `Rev ${pending.rev} pending` : ''
  const times = replaced > 0 ? `Replaced ${replaced === 1 ? 'once' : `${replaced} times`}` : ''
  const why = pending && (pending.requestedBy ? `${pending.requestedBy} · ${shortDate(pending.requestedAt!)}: ${pending.reason}` : 'Waiting for the Director. The current drawing stays in use.')
  return <span className="ui-draw" data-export-value={(nameOnly ? [drawing?.name ?? 'Not attached'] : [drawing?.name ?? 'Not attached', rev, waits, times]).filter(Boolean).join(' · ')}>
    <AttachmentButton attachment={drawing} label={rev || 'View PDF'} isNew={isNew} onViewed={onViewed} />
    {isNew && <i className="ui-new" role="img" aria-label="Not viewed since the last change" title="Not viewed since the last change" />}
    {(waits || times) && <small title={[why, waits && times].filter(Boolean).join(' · ') || undefined}>{waits || times}</small>}
  </span>
}
