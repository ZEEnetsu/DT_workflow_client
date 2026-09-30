import { tw } from '../../shared/styles/classes'
import { useRef, useState } from 'react'
import { RefreshCw, Upload, X } from 'lucide-react'
import { demoUsers } from '../../data/demo'
import { saveAttachment } from '../../lib/storage'
import { useDemo } from '../../state/store'
import type { Attachment, Part } from '../../domain/types'
import { AttachmentButton } from '../../shared/components/ui'

export function InlineFileCell({ part, type }: { part: Part; type: Attachment['type'] }) {
  const { savePart } = useDemo()
  const input = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<File | null>(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const attachment = type === 'PDF' ? part.drawing : part.step

  const save = async () => {
    if (!pending || !reason.trim()) return
    if (type === 'PDF' ? !/\.pdf$/i.test(pending.name) : !/\.(step|stp)$/i.test(pending.name)) {
      setError(type === 'PDF' ? 'Choose a PDF file.' : 'Choose a STEP or STP file.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const file = await saveAttachment(pending, type)
      const changed = type === 'PDF' ? { ...part, drawing: file } : { ...part, step: file }
      if (savePart(changed, reason, demoUsers.designer)) {
        setPending(null)
        setReason('')
        if (input.current) input.current.value = ''
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The file could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  return <div className={tw("inline-file-cell")}>
    <div className={tw("inline-file-actions")}>
      {attachment && <AttachmentButton attachment={attachment} label={type === 'PDF' ? 'View PDF' : 'View STEP'} />}
      <button className={tw(`file-upload-button ${attachment ? 'replace' : ''}`)} type="button" onClick={() => input.current?.click()} aria-label={attachment ? `Replace ${type} for ${part.partNo}` : `Upload ${type} for ${part.partNo}`} title={attachment ? `Replace ${type}` : `Upload ${type}`}>
        {attachment ? <RefreshCw size={13} /> : <Upload size={14} />}{attachment ? 'Replace' : `Upload ${type}`}
      </button>
      <input ref={input} className={tw("sr-only")} type="file" accept={type === 'PDF' ? '.pdf,application/pdf' : '.step,.stp'} aria-label={`Choose ${type} for ${part.partNo}`} onChange={(event) => { setPending(event.target.files?.[0] ?? null); setError('') }} />
    </div>
    {pending && <div className={tw("inline-upload-confirm")}>
      <strong title={pending.name}>{pending.name}</strong>
      <input aria-label={`Reason for ${type} upload on ${part.partNo}`} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason for upload" />
      <div><button type="button" disabled={saving || !reason.trim()} onClick={save}>{saving ? 'Saving…' : 'Save file'}</button><button type="button" aria-label={`Cancel ${type} upload`} onClick={() => { setPending(null); setReason(''); if (input.current) input.current.value = '' }}><X size={13} /></button></div>
    </div>}
    {error && <span className={tw("file-cell-error")}>{error}</span>}
  </div>
}
