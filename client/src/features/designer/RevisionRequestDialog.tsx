import { useId, useRef, useState, type FormEvent } from 'react'
import { I } from '../../shared/ui/icons'
import { LIMITS, reasonIssue } from '../../domain/input-rules'
import { orderLabel } from '../../domain/orders'
import type { Attachment, Part, RevisionStage } from '../../domain/types'
import { uploadFileIssue } from '../../lib/attachment-upload'
import { requestRevision } from '../../lib/revisions-api'
import { REVISION_STAGE_TONE } from '../../shared/components/Revision'
import { AttachmentButton } from '../../shared/components/ui'
import { Group, Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { FileIcon } from '../../shared/ui/File'
import { Field, FieldError } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Status, TONE_SIGNAL } from '../../shared/ui/Status'
import { tw } from '../../shared/styles/classes'

type Slot = 'drawing' | 'step' | 'dxf'
const SLOTS: { key: Slot; type: 'PDF' | 'STEP' | 'DXF'; label: string; accept: string }[] = [
  { key: 'drawing', type: 'PDF', label: 'Drawing PDF', accept: '.pdf,application/pdf' },
  { key: 'step', type: 'STEP', label: 'STEP file', accept: '.step,.stp' },
  { key: 'dxf', type: 'DXF', label: 'DXF file', accept: '.dxf' },
]
/** A vendor holds the order's files, so it needs any file that changes. */
const WITH_VENDOR: readonly (RevisionStage | undefined)[] = ['PO sent', 'Partially received']

/**
 * The Designer asks for a revised drawing on a part whose drawing is locked. Nothing changes until the Director
 * approves; the current STEP and DXF then go, so the dialog says what a missing one means.
 */
export function RevisionRequestDialog({ part, onClose, onRequested }: { part: Part; onClose: () => void; onRequested: (rev: number) => void }) {
  const [files, setFiles] = useState<Partial<Record<Slot, File>>>({})
  const [fileErrors, setFileErrors] = useState<Partial<Record<Slot, string>>>({})
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState({ drawing: false, reason: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const latest = useRef<Partial<Record<Slot, number>>>({})
  const rev = (part.drawing?.rev ?? 0) + 1
  const stages = part.drawingStages ?? []
  const withVendor = stages.some((item) => WITH_VENDOR.includes(item.stage))
  const reasonProblem = reasonIssue(reason)

  const pick = async (slot: typeof SLOTS[number], file: File) => {
    const turn = (latest.current[slot.key] ?? 0) + 1
    latest.current[slot.key] = turn
    const issue = await uploadFileIssue(slot.type, file, part.partNo)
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

  const chosen = SLOTS.filter((slot) => files[slot.key]).length
  return <Window size="l" title="Request revision" line={`${part.partNo} · ${part.partName}`} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={<span className="rv-sum"><span><b>Rev {rev - 1} → Rev {rev}</b> · {chosen ? `${chosen} new ${chosen === 1 ? 'file' : 'files'}` : 'no files yet'}</span><small>The current drawing stays in use until the Director approves.</small></span>}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" icon={I.send} busy={busy} busyLabel="Sending…">Send to the Director</Button></>}>
    <Group title={`In use now · Rev ${rev - 1}`} label="Where the part is now">
      <ul className="rv-now" aria-label="Current files">{SLOTS.map((slot) => <li key={slot.key}>
        <span>{slot.type}</span>{part[slot.key] ? <AttachmentButton attachment={part[slot.key]} label={part[slot.key]!.name} /> : <i>None</i>}
      </li>)}</ul>
      {stages.length > 0 && <ul className="rv-orders" aria-label="Orders with this drawing">
        {stages.map((item) => <li key={item.orderCode}>
          <b>{orderLabel(item.orderCode)}</b>
          <span className="rv-detail">{item.detail}</span>
          {item.stage && <Status signal={TONE_SIGNAL[REVISION_STAGE_TONE[item.stage]]}>{item.stage}</Status>}
        </li>)}
      </ul>}
    </Group>
    <Group title={`Files for Rev ${rev}`} line="Drop a file on its row or choose it. Each file is 1 MB at most." label="Revised files" className="rv-files">
      {SLOTS.map((slot) => <RevisionFileRow key={slot.key} slot={slot} current={part[slot.key]} file={files[slot.key]} busy={busy} note={noteFor(slot)}
        error={fileErrors[slot.key] ?? (slot.key === 'drawing' && checked.drawing && !files.drawing ? 'Choose the revised PDF drawing.' : undefined)}
        onPick={(file) => void pick(slot, file)} onClear={() => clear(slot.key)} />)}
    </Group>
    <Group title="Reason for the Director">
      <Field label="Reason for the revision" hint="The Director reads this beside the files: say what changed and why." aside={`${reason.length} / ${LIMITS.reason}`} error={checked.reason && reasonProblem}>
        <textarea rows={3} maxLength={LIMITS.reason} value={reason} disabled={busy} onChange={(event) => { setReason(event.target.value); setError('') }} onBlur={() => { if (reason.trim()) setChecked((old) => ({ ...old, reason: true })) }} />
      </Field>
    </Group>
    {error && <Message>{error}</Message>}
  </Window>
}

/** One file of the revision: what is in use now, an arrow, and the new file chosen or dropped on the row. */
function RevisionFileRow({ slot, current, file, busy, note, error, onPick, onClear }: {
  slot: typeof SLOTS[number]; current?: Attachment; file?: File; busy: boolean; note?: string; error?: string
  onPick: (file: File) => void; onClear: () => void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const required = slot.key === 'drawing'
  return <div className="rv-row" data-slot={slot.key} data-over={over || undefined} data-bad={error ? '' : undefined} data-set={file ? '' : undefined}
    onDragOver={(event) => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
    onDrop={(event) => { event.preventDefault(); setOver(false); const dropped = event.dataTransfer.files[0]; if (dropped && !busy) onPick(dropped) }}>
    <FileIcon type={slot.type} />
    <div className="rv-main">
      <p className="rv-head"><b id={`${id}-label`}>{slot.label}</b><span data-required={required || undefined}>{required ? 'Required' : 'Optional'}</span></p>
      <div className="rv-swap">
        <span className="rv-old" title={current?.name}>{current ? current.name : 'none now'}</span>
        <I.move size={13} aria-label="replaced by" />
        {file ? <span className="rv-new"><b title={file.name}>{file.name}</b><small>{Math.max(1, Math.round(file.size / 1024))} KB</small></span>
          : <span className="rv-new" data-empty>{required ? 'Choose the new PDF' : current ? 'Removed on approval' : 'Stays empty'}</span>}
      </div>
      <FieldError id={`${id}-error`}>{error}</FieldError>
      {!error && note && <p id={`${id}-note`} className="rv-note">{note}</p>}
    </div>
    <div className="rv-act">
      <Button kind={file ? 'quiet' : 'plain'} disabled={busy} aria-label={`${file ? 'Change' : 'Choose'} ${slot.type} file`} aria-describedby={error ? `${id}-error` : note ? `${id}-note` : undefined} onClick={() => input.current?.click()}>{file ? 'Change' : 'Choose'}</Button>
      {file && <button type="button" className={tw('icon-button')} disabled={busy} aria-label={`Remove ${slot.type} file`} onClick={onClear}><I.x size={16} aria-hidden="true" /></button>}
    </div>
    <input ref={input} type="file" className="sr-only" tabIndex={-1} accept={slot.accept} aria-labelledby={`${id}-label`} disabled={busy} onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ''; if (picked) onPick(picked) }} />
  </div>
}
