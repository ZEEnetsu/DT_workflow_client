import { tw } from '../../shared/styles/classes'
import { useRef, useState } from 'react'
import { RefreshCw, Upload } from 'lucide-react'
import { uploadFileIssue } from '../../lib/attachment-upload'
import type { Attachment, Part } from '../../domain/types'
import { AttachmentButton, PartPreview } from '../../shared/components/ui'

const fileKinds = {
  PDF: { field: 'drawing', short: 'PDF', accept: '.pdf,application/pdf' },
  STEP: { field: 'step', short: 'STEP', accept: '.step,.stp' },
  DXF: { field: 'dxf', short: 'DXF', accept: '.dxf' },
  IMAGE: { field: 'preview', short: 'PNG', accept: '.png,.jpg,.jpeg,image/png,image/jpeg' },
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

  const bytes = (value: number) => `${Number((value / 1024).toFixed(1))} KB`
  const pdfSize = type === 'PDF' && !pending && attachment?.originalBytes !== undefined && attachment.storedBytes !== undefined
    ? attachment.storedBytes < attachment.originalBytes ? `${bytes(attachment.originalBytes)} → ${bytes(attachment.storedBytes)}` : `${bytes(attachment.storedBytes)} · Original quality preserved`
    : null

  return <div className={tw("inline-file-cell")} data-file-field={kind.field}>
    <div className={tw("inline-file-actions")}>
      {type === 'IMAGE'
        ? hasFile && <PartPreview part={part} pending={pending} />
        : pending
          ? <span className={tw("pending-file")} title={pending.name}>{pending.name}</span>
          : attachment && <AttachmentButton attachment={attachment} label={`View ${kind.short}`} />}
      <button className={tw(`file-upload-button ${hasFile ? 'replace' : ''}`)} type="button" data-export="skip" onClick={() => input.current?.click()} aria-label={hasFile ? `Replace ${kind.short} for ${part.partNo}` : `Upload ${kind.short} for ${part.partNo}`} title={`${hasFile ? `Replace ${kind.short}` : `Upload ${kind.short} or drop it here`}${type !== 'IMAGE' ? ' · Max 1 MB' : ''}`}>
        {hasFile ? <RefreshCw size={14} /> : <Upload size={15} />}{compact ? null : hasFile ? 'Replace' : `Upload ${kind.short}`}
      </button>
      <input ref={input} className={tw("sr-only")} type="file" tabIndex={-1} accept={kind.accept} aria-label={`Choose ${kind.short} for ${part.partNo}`} onChange={async (event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        // The same name, size and content checks the server runs, so a bad file never waits in the sheet.
        const issue = await uploadFileIssue(type, file)
        setError(issue ?? '')
        if (!issue) onPick(file)
      }} />
    </div>
    {type !== 'IMAGE' && <span data-export="skip" className="mt-1 block max-w-[240px] whitespace-normal text-[10px] leading-tight text-muted">{type === 'DXF' ? 'Optional · ' : ''}1 MB max{type === 'PDF' ? ' · Optimized on save when safe' : ''}</span>}
    {pdfSize && <span data-export="skip" className="mt-1 block whitespace-normal text-[10px] leading-tight text-muted">{pdfSize}</span>}
    {error && <span role="alert" data-export="skip" className={tw("file-cell-error")}>{error}</span>}
  </div>
}
