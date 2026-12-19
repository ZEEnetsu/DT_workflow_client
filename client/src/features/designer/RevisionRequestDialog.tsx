import { useId, useRef, useState, type FormEvent } from 'react'
import { CircleAlert, FileText, RefreshCw, Send, Upload, X } from 'lucide-react'
import { LIMITS, reasonIssue } from '../../domain/input-rules'
import { orderLabel } from '../../domain/orders'
import type { Attachment, Part, RevisionStage } from '../../domain/types'
import { uploadFileIssue } from '../../lib/attachment-upload'
import { requestRevision } from '../../lib/revisions-api'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { REVISION_STAGE_TONE } from '../../shared/components/Revision'
import { AttachmentButton, BusyIcon, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'

type Slot = 'drawing' | 'step' | 'dxf'
const SLOTS: { key: Slot; type: 'PDF' | 'STEP' | 'DXF'; label: string; accept: string }[] = [
  { key: 'drawing', type: 'PDF', label: 'Revised PDF', accept: '.pdf,application/pdf' },
  { key: 'step', type: 'STEP', label: 'STEP (optional)', accept: '.step,.stp' },
  { key: 'dxf', type: 'DXF', label: 'DXF (optional)', accept: '.dxf' },
]
/** A vendor holds the order's files, so it needs any file that changes. */
const WITH_VENDOR: readonly (RevisionStage | undefined)[] = ['PO sent', 'Partially received']

/** One file of the request: choose it or drop it on the row. */
function FileSlot({ slot, file, current, error, note, busy, onPick, onClear }: { slot: typeof SLOTS[number]; file?: File; current?: Attachment; error?: string; note?: string; busy: boolean; onPick: (file: File) => void; onClear: () => void }) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  return <div className="grid gap-1.5">
    <span id={`${id}-label`} className="text-[11px] font-extrabold text-ink-soft">{slot.label}</span>
    <div data-slot={slot.key} className={`flex min-h-12 min-w-0 items-center gap-2.5 rounded-xl border border-dashed px-3 py-2 transition-colors ${error ? 'border-danger-ink bg-danger-soft/40' : over ? 'border-accent bg-accent-soft' : file ? 'border-solid border-line bg-surface-soft' : 'border-line bg-input'}`}
      onDragOver={(event) => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); const dropped = event.dataTransfer.files[0]; if (dropped && !busy) onPick(dropped) }}>
      <FileText size={17} className={file ? 'shrink-0 text-accent' : 'shrink-0 text-muted'} aria-hidden="true" />
      <span className={`min-w-0 flex-1 truncate text-[12.5px] ${file ? 'font-bold text-ink' : 'text-muted'}`} title={file?.name}>{file?.name ?? 'Drop the file here · 1 MB max'}</span>
      <button type="button" className={tw('file-upload-button')} disabled={busy} aria-label={`${file ? 'Change' : 'Choose'} ${slot.type} file`} aria-describedby={error ? `${id}-error` : note ? `${id}-note` : undefined} onClick={() => input.current?.click()}>
        {file ? <RefreshCw size={13} aria-hidden="true" /> : <Upload size={13} aria-hidden="true" />}{file ? 'Change' : 'Choose'}
      </button>
      {file && <button type="button" className={tw('icon-button')} disabled={busy} aria-label={`Remove ${slot.type} file`} onClick={onClear}><X size={15} /></button>}
      <input ref={input} type="file" className={tw('sr-only')} tabIndex={-1} accept={slot.accept} aria-labelledby={`${id}-label`} disabled={busy} onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ''; if (picked) onPick(picked) }} />
    </div>
    {error ? <small id={`${id}-error`} role="alert" className="text-[11.5px] font-semibold text-danger-ink">{error}</small>
      : note && current && <small id={`${id}-note`} className="flex items-start gap-1.5 text-[11.5px] font-semibold text-warning-ink"><CircleAlert size={13} className="mt-px shrink-0" aria-hidden="true" />{note}</small>}
  </div>
}

/**
 * The Designer asks for a revised drawing on a part whose drawing is locked. Nothing changes until the Director
 * approves; the current STEP and DXF then go, so the dialog says what a missing one means.
 */
export function RevisionRequestDialog({ part, onClose, onRequested }: { part: Part; onClose: () => void; onRequested: (rev: number) => void }) {
  const id = useId()
  const [files, setFiles] = useState<Partial<Record<Slot, File>>>({})
  const [fileErrors, setFileErrors] = useState<Partial<Record<Slot, string>>>({})
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState({ drawing: false, reason: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  const latest = useRef<Partial<Record<Slot, number>>>({})
  const rev = (part.drawing?.rev ?? 0) + 1
  const stages = part.drawingStages ?? []
  const withVendor = stages.some((item) => WITH_VENDOR.includes(item.stage))
  const reasonProblem = reasonIssue(reason)

  const pick = async (slot: typeof SLOTS[number], file: File) => {
    const turn = (latest.current[slot.key] ?? 0) + 1
    latest.current[slot.key] = turn
    const issue = await uploadFileIssue(slot.type, file)
    // Another file was chosen, or the slot cleared, while this one was read.
    if (latest.current[slot.key] !== turn) return
    setError('')
    setFileErrors((old) => ({ ...old, [slot.key]: issue }))
    if (!issue) setFiles((old) => ({ ...old, [slot.key]: file }))
  }
  const clear = (slot: Slot) => {
    latest.current[slot] = (latest.current[slot] ?? 0) + 1
    setFiles((old) => ({ ...old, [slot]: undefined }))
    setFileErrors((old) => ({ ...old, [slot]: undefined }))
  }
  const noteFor = (slot: typeof SLOTS[number]) => {
    const current = part[slot.key]
    if (slot.key === 'drawing' || !current || files[slot.key]) return undefined
    return withVendor
      ? `${current.name} is removed on approval. Attach the new ${slot.type} here: one uploaded later is not emailed to the vendor.`
      : `${current.name} is removed on approval. You can also upload the new one afterwards.`
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked({ drawing: true, reason: true })
    if (busy || !files.drawing || reasonProblem) return
    setBusy(true); setError('')
    try {
      const { pendingRevision } = await requestRevision(part, { drawing: files.drawing, step: files.step, dxf: files.dxf }, reason.trim())
      onRequested(pendingRevision.rev)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not send the request.')
      setBusy(false)
    }
  }

  return <dialog {...modal} aria-modal="true" aria-labelledby={`${id}-title`} className={`${dialogClass} max-w-[600px]`}>
    <div className={tw('qr-dialog-head')}>
      <div className="min-w-0"><small>REV {rev}</small><h2 id={`${id}-title`}>Request revision</h2><p>{part.partNo} · {part.partName}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} noValidate onSubmit={(event) => void submit(event)}>
      <section className="grid gap-2 rounded-xl bg-surface-soft p-3.5" aria-label="Where the part is now">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12.5px]"><strong className="text-ink">Current drawing · Rev {rev - 1}</strong><AttachmentButton attachment={part.drawing} /></div>
        {stages.length > 0 && <ul className="m-0 grid list-none gap-1.5 border-t border-line-soft p-0 pt-2">
          {stages.map((item) => <li key={item.orderCode} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-ink-soft">
            <b className="text-ink">{orderLabel(item.orderCode)}</b>
            {item.stage && <StatusBadge tone={REVISION_STAGE_TONE[item.stage]}>{item.stage}</StatusBadge>}
            <span className="min-w-0 break-words">{item.detail}</span>
          </li>)}
        </ul>}
      </section>
      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" aria-label="Revised files">
        {SLOTS.map((slot) => <FileSlot key={slot.key} slot={slot} file={files[slot.key]} current={part[slot.key]} busy={busy} note={noteFor(slot)}
          error={fileErrors[slot.key] ?? (slot.key === 'drawing' && checked.drawing && !files.drawing ? 'Choose the revised PDF drawing.' : undefined)}
          onPick={(file) => void pick(slot, file)} onClear={() => clear(slot.key)} />)}
      </fieldset>
      <label className={tw('q-field')}><span>Reason for the revision</span>
        <textarea className={tw('q-textarea')} rows={3} maxLength={LIMITS.reason} value={reason} disabled={busy} aria-invalid={checked.reason && !!reasonProblem} aria-describedby={checked.reason && reasonProblem ? `${id}-reason-error` : undefined}
          onChange={(event) => { setReason(event.target.value); setError('') }} onBlur={() => { if (reason.trim()) setChecked((old) => ({ ...old, reason: true })) }} />
        {checked.reason && reasonProblem && <small id={`${id}-reason-error`} className="text-[11.5px] font-semibold text-danger-ink">{reasonProblem}</small>}
      </label>
      {error && <p role="alert" className={tw('q-error')}>{error}</p>}
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost q-touch')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw('button button-primary q-touch')} disabled={busy}><BusyIcon busy={busy} icon={Send} />{busy ? 'Sending…' : 'Send to the Director'}</button>
      </div>
    </form>
  </dialog>
}
