import { tw } from '../../shared/styles/classes'
import { useRef, useState } from 'react'
import { I } from '../../shared/ui/icons'
import { uploadFileIssue } from '../../lib/attachment-upload'
import type { Attachment, Part } from '../../domain/types'
import { AttachmentButton, PartPreview } from '../../shared/components/ui'
import { RevBadge } from '../../shared/components/Revision'
import type { UploadState } from '../../shared/sheet/upload-sequence'

const fileKinds = {
  PDF: { field: 'drawing', short: 'PDF', accept: '.pdf,application/pdf' },
  STEP: { field: 'step', short: 'STEP', accept: '.step,.stp' },
  DXF: { field: 'dxf', short: 'DXF', accept: '.dxf' },
  IMAGE: { field: 'preview', short: 'PNG', accept: '.png,.jpg,.jpeg,image/png,image/jpeg' },
} as const

interface InlineFileCellProps {
  part: Part
  type: Attachment['type']
  /** A picked file waiting for Save all. */
  pending?: File
  /** The saved file is deleted on Save all. */
  removed?: boolean
  onPick: (file: File) => void
  /** Drawings and CAD files only: deletes the file on Save all (or drops a picked one). */
  onRemove?: () => void
  /** Why this file can't be deleted, shown on the disabled delete icon. */
  removeBlocked?: string | null
  /** A locked file can still be viewed, but its upload control stays hidden. */
  uploadBlocked?: string | null
  /** Where this file is while the sheet saves. */
  upload?: UploadState
  /** Opens the part's details, where a locked drawing's revision is asked for. */
  onDetails?: () => void
}

/** File column content. A chosen file, or a deletion, stays pending in the sheet until Save all. */
export function InlineFileCell({ part, type, pending, removed = false, onPick, onRemove, removeBlocked, uploadBlocked, upload, onDetails }: InlineFileCellProps) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const kind = fileKinds[type]
  const attachment = removed ? undefined : part[kind.field]
  const hasFile = !!attachment || !!pending
  // `part` is the row as saved. Deleting always removes its saved file, so the block applies whenever there is one;
  // a file picked into an empty cell can always be dropped.
  const blocked = part[kind.field] ? removeBlocked : null

  return <div className={tw(type === 'IMAGE' ? 'inline-file-cell-picture' : 'inline-file-cell')} data-file-field={kind.field}>
    <div className={tw("inline-file-actions")}>
      {type === 'IMAGE'
        ? hasFile && <PartPreview part={part} pending={pending} />
        : pending
          ? <span className="dz-chip" data-up={upload ?? 'chosen'}>{upload === 'done' ? <I.check size={13} aria-hidden="true" /> : <I.file size={13} aria-hidden="true" />}<span className={tw("pending-file")} title={pending.name}>{pending.name}</span>{upload === 'uploading' && <i className="dz-sweep" aria-hidden="true" />}</span>
          : attachment && <span className={tw("file-name")}><AttachmentButton attachment={attachment} label={attachment.name} /></span>}
      {upload === 'done' && !pending && attachment && <span className="dz-stored" role="status"><I.check size={13} aria-hidden="true" /><span className="sr-only">{kind.short} stored</span></span>}
      {!uploadBlocked && <button className={tw(hasFile || type === 'IMAGE' ? 'file-icon-button' : 'file-upload-button')} type="button" data-export="skip" onClick={() => input.current?.click()} aria-label={hasFile ? `Replace ${kind.short} for ${part.partNo}` : `Upload ${kind.short} for ${part.partNo}`} title={`${hasFile ? `Replace ${kind.short}` : `Upload ${kind.short} or drop it here`}${type !== 'IMAGE' ? ` · Name starts with ${part.partNo} · Max 1 MB` : ''}`}>
        {hasFile ? <I.turn size={14} className={pending ? 'dz-turn' : undefined} /> : type === 'IMAGE' ? <I.photo size={15} /> : <><I.up size={15} />{`Upload ${kind.short}`}</>}
      </button>}
      {uploadBlocked && !hasFile && <span className={`${tw('muted-cell')} py-1.5`} title={uploadBlocked}>No {kind.short}</span>}
      {hasFile && onRemove && type !== 'IMAGE' && (!uploadBlocked || pending) && <button className={tw('file-delete')} type="button" data-export="skip" disabled={!!blocked} onClick={onRemove} aria-label={`Delete ${kind.short} for ${part.partNo}`} title={blocked ?? `Delete ${kind.short} (on Save all)`}>
        <I.trash size={14} />
      </button>}
      {!uploadBlocked && <input ref={input} className={tw("sr-only")} type="file" tabIndex={-1} accept={kind.accept} aria-label={`Choose ${kind.short} for ${part.partNo}`} onChange={async (event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        // The same name, size and content checks the server runs, so a bad file never waits in the sheet.
        const issue = await uploadFileIssue(type, file, part.partNo)
        setError(issue ?? '')
        if (!issue) onPick(file)
      }} />}
    </div>
    {type === 'PDF' && attachment && !pending && (!!attachment.rev || uploadBlocked) && <div data-export="skip" className="dz-lock">
      <RevBadge rev={attachment.rev} />
      {uploadBlocked && onDetails && <button type="button" className="dz-lock-link" title={uploadBlocked} aria-label={`${part.pendingRevision ? `Rev ${part.pendingRevision.rev} of ${part.partNo} is at the Director` : `${part.partNo} drawing is locked`}: open details`}
        onMouseDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onDetails() }}>
        {part.pendingRevision ? <><I.clock size={12} aria-hidden="true" />Rev {part.pendingRevision.rev} at Director</> : <><I.lock size={12} aria-hidden="true" />Locked · details</>}
      </button>}
    </div>}
    {type !== 'IMAGE' && !hasFile && !uploadBlocked && <span data-export="skip" className="mt-1 block max-w-[240px] whitespace-normal text-small leading-tight text-muted">{type === 'DXF' ? 'Optional · ' : ''}1 MB max</span>}
    {pending && type !== 'IMAGE' && <small className="dz-up" data-export="skip" data-up={upload ?? 'chosen'} aria-live="polite">{UP_WORD[upload ?? 'chosen']}</small>}
    {error && <span role="alert" data-export="skip" className={tw("file-cell-error")}>{error}</span>}
  </div>
}

/** What a chosen file waits for, said under it. */
const UP_WORD = { chosen: <><i aria-hidden="true" />Uploads on Save</>, queued: 'Waiting to upload', uploading: <><I.spin size={12} aria-hidden="true" />Uploading…</>, done: 'Stored', failed: 'Not stored · Save again' } as const
