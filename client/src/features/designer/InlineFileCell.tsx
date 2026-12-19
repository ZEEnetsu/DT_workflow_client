import { tw } from '../../shared/styles/classes'
import { useRef, useState } from 'react'
import { FilePenLine, RefreshCw, Trash2, Upload } from 'lucide-react'
import { uploadFileIssue } from '../../lib/attachment-upload'
import type { Attachment, Part } from '../../domain/types'
import { AttachmentButton, PartPreview } from '../../shared/components/ui'
import { RevBadge, RevisionPendingTag } from '../../shared/components/Revision'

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
  /** Drawings only: asks the Director to approve a new one while this one is locked. */
  onRequestRevision?: () => void
}

/** File column content. A chosen file, or a deletion, stays pending in the sheet until Save all. */
export function InlineFileCell({ part, type, pending, removed = false, onPick, onRemove, removeBlocked, uploadBlocked, onRequestRevision }: InlineFileCellProps) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const kind = fileKinds[type]
  const attachment = removed ? undefined : part[kind.field]
  const hasFile = !!attachment || !!pending
  // `part` is the row as saved. Deleting always removes its saved file, so the block applies whenever there is one;
  // a file picked into an empty cell can always be dropped.
  const blocked = part[kind.field] ? removeBlocked : null

  return <div className={tw("inline-file-cell")} data-file-field={kind.field}>
    <div className={tw("inline-file-actions")}>
      {type === 'IMAGE'
        ? hasFile && <PartPreview part={part} pending={pending} />
        : pending
          ? <span className={tw("pending-file")} title={pending.name}>{pending.name}</span>
          : attachment && <span className={tw("file-name")}><AttachmentButton attachment={attachment} label={attachment.name} /></span>}
      {!uploadBlocked && <button className={tw(`file-upload-button ${hasFile ? 'replace' : ''}`)} type="button" data-export="skip" onClick={() => input.current?.click()} aria-label={hasFile ? `Replace ${kind.short} for ${part.partNo}` : `Upload ${kind.short} for ${part.partNo}`} title={`${hasFile ? `Replace ${kind.short}` : `Upload ${kind.short} or drop it here`}${type !== 'IMAGE' ? ' · Max 1 MB' : ''}`}>
        {hasFile ? <RefreshCw size={14} /> : <><Upload size={15} />{`Upload ${kind.short}`}</>}
      </button>}
      {uploadBlocked && !hasFile && <span className={`${tw('muted-cell')} py-1.5`} title={uploadBlocked}>No {kind.short}</span>}
      {hasFile && onRemove && type !== 'IMAGE' && (!uploadBlocked || pending) && <button className={tw('file-upload-button replace file-delete')} type="button" data-export="skip" disabled={!!blocked} onClick={onRemove} aria-label={`Delete ${kind.short} for ${part.partNo}`} title={blocked ?? `Delete ${kind.short} (on Save all)`}>
        <Trash2 size={14} />
      </button>}
      {!uploadBlocked && <input ref={input} className={tw("sr-only")} type="file" tabIndex={-1} accept={kind.accept} aria-label={`Choose ${kind.short} for ${part.partNo}`} onChange={async (event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        // The same name, size and content checks the server runs, so a bad file never waits in the sheet.
        const issue = await uploadFileIssue(type, file)
        setError(issue ?? '')
        if (!issue) onPick(file)
      }} />}
    </div>
    {type === 'PDF' && attachment && !pending && (!!attachment.rev || uploadBlocked) && <div data-export="skip" className="mt-1 flex flex-wrap items-center gap-1.5">
      <RevBadge rev={attachment.rev} />
      {part.pendingRevision ? <RevisionPendingTag pending={part.pendingRevision} />
        : uploadBlocked && onRequestRevision && <button type="button" className={tw('file-upload-button')} title={uploadBlocked} aria-label={`Request revision of ${part.partNo}`} onClick={onRequestRevision}><FilePenLine size={13} aria-hidden="true" />Request revision</button>}
    </div>}
    {type !== 'IMAGE' && !hasFile && !uploadBlocked && <span data-export="skip" className="mt-1 block max-w-[240px] whitespace-normal text-[10px] leading-tight text-muted">{type === 'DXF' ? 'Optional · ' : ''}1 MB max</span>}
    {error && <span role="alert" data-export="skip" className={tw("file-cell-error")}>{error}</span>}
  </div>
}
