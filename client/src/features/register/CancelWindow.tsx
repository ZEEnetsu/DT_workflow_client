import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { cleanText, LIMITS, reasonIssue, textIssue } from '../../domain/input-rules'
import type { EmailPreview } from '../../lib/vendor-orders-api'
import { Button } from '../../shared/ui/Button'
import { Check } from '../../shared/ui/Choice'
import { MailPreview } from '../../shared/ui/Details'
import { Field } from '../../shared/ui/Field'
import { I } from '../../shared/ui/icons'
import { Loading, Message } from '../../shared/ui/Message'
import { Status } from '../../shared/ui/Status'
import { Window } from '../../shared/ui/Window'
import { stageSignal } from './look'

/** One part of the document, as the window lists it. A line that is not open can't be ticked. */
export interface CancelWindowLine { id: string; title: string; line: string; stage: string; open: boolean }

/** The server's check of the note that goes into the vendor's email, with its message. */
const noteIssue = (note: string) => textIssue('Note to the vendor', note, { max: LIMITS.note })
const failure = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback

/**
 * Cancelling vendor work, or asking for it: the document's parts to tick (all open ones at first, or only `only`),
 * a reason, and when the vendor is emailed an optional note with the email previewed exactly as it will be sent.
 */
export function CancelWindow({ id, title, line, lines, only, confirm, busyLabel, reason: reasonRule, email, notes, main = false, onSubmit, onClose }: {
  id: string; title: string; line: string
  lines: CancelWindowLine[]
  /** Ticks only these lines at first (the ones PPC asked about). */
  only?: string | readonly string[]
  confirm: string; busyLabel: string
  reason: { required: boolean; hint: string }
  /** The vendor gets a notice: the note goes into it, and the window previews it. */
  email?: { vendorName: string; preview: (ids: string[], note?: string) => Promise<EmailPreview> }
  /** What else happens, said before the buttons. */
  notes?: ReactNode
  /** A request, not a cancellation: the main button look instead of the red one. */
  main?: boolean
  /** Throws to show the server's message here and keep the window open. */
  onSubmit: (input: { ids: string[]; reason: string; note?: string }) => Promise<void>
  onClose: () => void
}) {
  const [picked, setPicked] = useState(() => {
    const first = only === undefined ? undefined : new Set<string>(typeof only === 'string' ? [only] : only)
    return new Set(lines.filter((item) => item.open && (!first || first.has(item.id))).map((item) => item.id))
  })
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  // A field's message shows once it was left or a send was tried.
  const [checked, setChecked] = useState({ reason: false, note: false })
  const [preview, setPreview] = useState<EmailPreview | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const first = useRef<HTMLTextAreaElement>(null)
  const ids = useMemo(() => lines.filter((item) => picked.has(item.id)).map((item) => item.id), [lines, picked])
  // An optional reason that is written must still read as a reason.
  const reasonProblem = reasonRule.required || reason.trim() ? reasonIssue(reason) : undefined
  const noteProblem = email ? noteIssue(note) : undefined
  const previewer = useRef(email?.preview)
  previewer.current = email?.preview
  const emails = !!email
  useEffect(() => {
    // The preview shows the note as the vendor will read it, so it waits for a note the server accepts.
    if (!emails || !ids.length || noteIssue(note)) { setPreview(null); return }
    let live = true
    const timer = window.setTimeout(() => {
      previewer.current?.(ids, cleanText(note) ? note.trim() : undefined)
        .then((value) => { if (live) { setPreview(value); setPreviewError('') } })
        .catch((cause) => { if (live) setPreviewError(failure(cause, 'Could not prepare the email preview.')) })
    }, 350)
    return () => { live = false; window.clearTimeout(timer) }
  }, [emails, ids, note])

  const toggle = (key: string) => setPicked((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !ids.length) return
    setChecked({ reason: true, note: true })
    if (reasonProblem) { first.current?.focus(); return }
    if (noteProblem) return
    setBusy(true); setError('')
    try { await onSubmit({ ids, reason: reason.trim(), ...(email && cleanText(note) ? { note: note.trim() } : {}) }) }
    catch (cause) { setError(failure(cause, 'Could not cancel.')); setBusy(false) }
  }
  const noun = lines.length === 1 ? 'part' : 'parts'
  return <Window id={id} size={email ? 'l' : 'm'} title={title} line={line} busy={busy} initialFocus={reasonRule.required ? first : undefined} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={lines.length > 1 ? `${ids.length} of ${lines.length} ${noun} chosen` : undefined}
    actions={<><Button disabled={busy} onClick={onClose}>Keep it</Button><Button type="submit" kind={main ? 'main' : 'reject'} icon={main ? I.send : I.ban} disabled={!ids.length || (reasonRule.required && !reason.trim())} busy={busy} busyLabel={busyLabel}>{confirm}</Button></>}>
    {lines.length > 1
      ? <fieldset aria-label="Parts"><ul className="pn-rows">
        {lines.map((item) => <li key={item.id}>
          <Check checked={picked.has(item.id)} disabled={!item.open || busy} onChange={() => toggle(item.id)} line={item.line}><b>{item.title}</b></Check>
          <span className="ml-auto"><Status signal={stageSignal(item.stage)}>{item.stage}</Status></span>
        </li>)}
      </ul></fieldset>
      // One part needs no tick box: the window is about it.
      : lines[0] && <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><b>{lines[0].title}</b><small className="block text-muted">{lines[0].line}</small></div><Status signal={stageSignal(lines[0].stage)}>{lines[0].stage}</Status></div>}
    <Field label="Reason" optional={!reasonRule.required} hint={reasonRule.hint} error={checked.reason && reasonProblem}>
      <textarea ref={first} rows={3} maxLength={LIMITS.reason} required={reasonRule.required} value={reason} disabled={busy} onChange={(event) => { setReason(event.target.value); setError('') }} onBlur={() => { if (reason.trim()) setChecked((old) => ({ ...old, reason: true })) }} />
    </Field>
    {email && <Field label={`Note to ${email.vendorName}`} optional error={checked.note && noteProblem}>
      <textarea maxLength={LIMITS.note} value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} onBlur={() => setChecked((old) => ({ ...old, note: true }))} />
    </Field>}
    {email && ids.length > 0 && (noteProblem ? <p role="status" className="text-muted">The email preview follows once the note can be sent.</p>
      : preview ? <MailPreview subject={preview.subject} html={preview.html} /> : previewError ? <Message>{previewError}</Message> : <Loading label="Preparing the email preview…" rows={3} />)}
    {notes}
    {error && <Message onClose={() => setError('')}>{error}</Message>}
  </Window>
}
