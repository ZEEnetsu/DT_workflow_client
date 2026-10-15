import { useState } from 'react'
import { ImageOff, Lock, ScanSearch } from 'lucide-react'
import { isLocked, lockLabel, STATUS_TONE } from '../../domain/quality'
import type { QualityBoardPart } from '../../domain/types'
import { attachmentUrl } from '../../lib/storage'
import { PriorityBadge, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'

/** A part as a big tile: picture first. Locked parts are dimmed and hatched; parts with a lot to inspect stand out. */
export function PartTile({ part, onOpen }: { part: QualityBoardPart; onOpen: () => void }) {
  const [failed, setFailed] = useState(false)
  const locked = isLocked(part)
  const inspect = part.status === 'To inspect'
  return <button type="button" className={tw('q-tile')} data-state={locked ? 'locked' : inspect ? 'inspect' : 'ready'} onClick={onOpen}>
    <span className={tw('q-tile-media')}>
      {part.preview && !failed
        ? <img src={attachmentUrl(part.preview)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />
        : <ImageOff size={28} aria-hidden="true" />}
      {locked && <span className={tw('q-tile-hatch')} aria-hidden="true"><span><Lock size={18} /></span></span>}
      {inspect && <span className={tw('q-tile-flag')}><ScanSearch size={13} aria-hidden="true" />Inspect</span>}
    </span>
    <span className={tw('q-tile-body')}>
      <span className={tw('q-tile-top')}><span className={tw('part-code')}>{part.partNo}</span><PriorityBadge priority={part.priority} /></span>
      <strong className={tw('q-tile-name')}>{part.partName}</strong>
      <span className={tw('q-tile-meta')}><span>Qty <b>{part.quantity}</b></span><span aria-hidden="true">·</span><span>OK <b>{Math.min(part.ledger.ok, part.ledger.required)}</b>/{part.ledger.required}</span></span>
      {locked
        ? <span className={tw('q-lock-chip')}><Lock size={12} aria-hidden="true" />{lockLabel(part)}</span>
        : <StatusBadge tone={STATUS_TONE[part.status]}>{part.status}</StatusBadge>}
    </span>
  </button>
}
