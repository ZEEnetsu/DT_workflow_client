import { tw } from '../../shared/styles/classes'
import { useRef, useState } from 'react'
import { RefreshCw, Upload } from 'lucide-react'
import { acceptsFile } from '../../lib/storage'
import { attachmentSizeError } from '../../lib/attachment-upload'
import type { Attachment, Part } from '../../domain/types'
import { AttachmentButton, PartPreview } from '../../shared/components/ui'

const fileKinds = {
  PDF: { field: 'drawing', short: 'PDF', accept: '.pdf,application/pdf', error: 'Choose a PDF file.' },
  STEP: { field: 'step', short: 'STEP', accept: '.step,.stp', error: 'Choose a STEP or STP file.' },
  IMAGE: { field: 'preview', short: 'PNG', accept: '.png,.jpg,.jpeg,image/png,image/jpeg', error: 'Choose a PNG or JPEG picture.' },
} as const

/** File column content. A chosen file stays pending in the sheet until Save all. */
export function InlineFileCell({ part, type, pending, onPick }: { part: Part; type: Attachment['type']; pending?: File; onPick: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const kind = fileKinds[type]
  const attachment = part[kind.field]
  const hasFile = !!attachment || !!pending
  // The picture itself fills the preview cell, so its replace control is icon-only.
  const compact = type === 'IMAGE' && hasFile

  return <div className={tw("inline-file-cell")}>
    <div className={tw("inline-file-actions")}>
      {type === 'IMAGE'
        ? hasFile && <PartPreview part={part} pending={pending} />
        : pending
          ? <span className={tw("pending-file")} title={pending.name}>{pending.name}</span>
          : attachment && <AttachmentButton attachment={attachment} label={type === 'PDF' ? 'View PDF' : 'View STEP'} />}
      <button className={tw(`file-upload-button ${hasFile ? 'replace' : ''}`)} type="button" onClick={() => input.current?.click()} aria-label={hasFile ? `Replace ${kind.short} for ${part.partNo}` : `Upload ${kind.short} for ${part.partNo}`} title={`${hasFile ? `Replace ${kind.short}` : `Upload ${kind.short} or drop it here`}${type !== 'IMAGE' ? ' · Max 50 KB' : ''}`}>
        {hasFile ? <RefreshCw size={14} /> : <Upload size={15} />}{compact ? null : hasFile ? 'Replace' : `Upload ${kind.short}`}
      </button>
      <input ref={input} className={tw("sr-only")} type="file" tabIndex={-1} accept={kind.accept} aria-label={`Choose ${kind.short} for ${part.partNo}`} onChange={(event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        if (!acceptsFile(type, file)) { setError(kind.error); return }
        const sizeError = attachmentSizeError(type, file)
        if (sizeError) { setError(sizeError); return }
        setError('')
        onPick(file)
      }} />
    </div>
    {error && <span role="alert" className={tw("file-cell-error")}>{error}</span>}
  </div>
}
