import { tw } from '../../shared/styles/classes'
import { useRef, useState } from 'react'
import { RefreshCw, Upload } from 'lucide-react'
import { acceptsFile } from '../../lib/storage'
import type { Attachment, Part } from '../../domain/types'
import { AttachmentButton } from '../../shared/components/ui'

/** File column content. A chosen file stays pending in the sheet until Save all. */
export function InlineFileCell({ part, type, pending, onPick }: { part: Part; type: Attachment['type']; pending?: File; onPick: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const attachment = type === 'PDF' ? part.drawing : part.step
  const hasFile = !!attachment || !!pending

  return <div className={tw("inline-file-cell")}>
    <div className={tw("inline-file-actions")}>
      {pending
        ? <span className={tw("pending-file")} title={pending.name}>{pending.name}</span>
        : attachment && <AttachmentButton attachment={attachment} label={type === 'PDF' ? 'View PDF' : 'View STEP'} />}
      <button className={tw(`file-upload-button ${hasFile ? 'replace' : ''}`)} type="button" onClick={() => input.current?.click()} aria-label={hasFile ? `Replace ${type} for ${part.partNo}` : `Upload ${type} for ${part.partNo}`} title={hasFile ? `Replace ${type}` : `Upload ${type} or drop it here`}>
        {hasFile ? <RefreshCw size={13} /> : <Upload size={14} />}{hasFile ? 'Replace' : `Upload ${type}`}
      </button>
      <input ref={input} className={tw("sr-only")} type="file" tabIndex={-1} accept={type === 'PDF' ? '.pdf,application/pdf' : '.step,.stp'} aria-label={`Choose ${type} for ${part.partNo}`} onChange={(event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        if (!acceptsFile(type, file)) { setError(type === 'PDF' ? 'Choose a PDF file.' : 'Choose a STEP or STP file.'); return }
        setError('')
        onPick(file)
      }} />
    </div>
    {error && <span className={tw("file-cell-error")}>{error}</span>}
  </div>
}
