import { useRef, useState, type FormEvent } from 'react'
import { Send } from 'lucide-react'
import { LIMITS, reasonIssue } from '../../domain/input-rules'
import { orderLabel } from '../../domain/orders'
import type { Part, RevisionStage } from '../../domain/types'
import { uploadFileIssue } from '../../lib/attachment-upload'
import { requestRevision } from '../../lib/revisions-api'
import { REVISION_STAGE_TONE } from '../../shared/components/Revision'
import { AttachmentButton } from '../../shared/components/ui'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { FileField } from '../../shared/ui/File'
import { Field } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Status, TONE_SIGNAL } from '../../shared/ui/Status'

type Slot = 'drawing' | 'step' | 'dxf'
const SLOTS: { key: Slot; type: 'PDF' | 'STEP' | 'DXF'; label: string; accept: string }[] = [
  { key: 'drawing', type: 'PDF', label: 'Revised PDF', accept: '.pdf,application/pdf' },
  { key: 'step', type: 'STEP', label: 'STEP', accept: '.step,.stp' },
  { key: 'dxf', type: 'DXF', label: 'DXF', accept: '.dxf' },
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

  return <Window title="Request revision" line={`${part.partNo} · ${part.partName} · Rev ${rev}`} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" icon={Send} busy={busy} busyLabel="Sending…">Send to the Director</Button></>}>
    <section className="grid gap-2" aria-label="Where the part is now">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><strong className="font-semibold text-ink">Current drawing · Rev {rev - 1}</strong><AttachmentButton attachment={part.drawing} /></div>
      {stages.length > 0 && <ul className="pn-rows">
        {stages.map((item) => <li key={item.orderCode}>
          <div><b>{orderLabel(item.orderCode)}</b><small>{item.detail}</small></div>
          {item.stage && <span><Status signal={TONE_SIGNAL[REVISION_STAGE_TONE[item.stage]]}>{item.stage}</Status></span>}
        </li>)}
      </ul>}
    </section>
    <fieldset className="!grid gap-4" aria-label="Revised files">
      {SLOTS.map((slot) => <FileField key={slot.key} slot={slot.key} label={slot.label} optional={slot.key !== 'drawing'} type={slot.type} accept={slot.accept} file={files[slot.key]} busy={busy} note={noteFor(slot)}
        error={fileErrors[slot.key] ?? (slot.key === 'drawing' && checked.drawing && !files.drawing ? 'Choose the revised PDF drawing.' : undefined)}
        onPick={(file) => void pick(slot, file)} onClear={() => clear(slot.key)} />)}
    </fieldset>
    <Field label="Reason for the revision" error={checked.reason && reasonProblem}>
      <textarea rows={3} maxLength={LIMITS.reason} value={reason} disabled={busy} onChange={(event) => { setReason(event.target.value); setError('') }} onBlur={() => { if (reason.trim()) setChecked((old) => ({ ...old, reason: true })) }} />
    </Field>
    {error && <Message>{error}</Message>}
  </Window>
}
