import { useEffect, useRef, useState } from 'react'
import { dayIssue, moneyIssue } from '../../domain/input-rules'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'

export interface OfflineRfqSlot { vendorCode?: string; name: string; requestedDate: string; price: string; expectedAt: string }
export interface OfflineRfqDraft { slots: OfflineRfqSlot[]; winnerSlot?: number; winnerCode?: string }
export interface OfflinePoDraft { vendorCode?: string; vendorName: string; placedDate: string; deliveryDate: string; price: string; reference: string }

export const todayIndia = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
export const priceIssue = (value: string) => value ? moneyIssue(value, { label: 'Unit price' }) : undefined
export const actualDateIssue = (value: string, label: string) => dayIssue(value, label) || (value > todayIndia() ? `${label} cannot be in the future.` : undefined)

export function OfflineField({ label, value, onChange, onStart, kind = 'text', disabled = false, issue, placeholder, autoStart = false }: {
  label: string; value: string; onChange: (value: string) => void; onStart: () => void
  kind?: 'text' | 'price' | 'date'; disabled?: boolean; issue?: string; placeholder?: string; autoStart?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (editing) input.current?.focus() }, [editing])
  useEffect(() => { if (autoStart && !disabled) setEditing(true) }, [autoStart, disabled])
  const begin = () => { if (!disabled && !editing) { onStart(); setEditing(true) } }
  return <div className={`min-w-[130px] ${disabled ? 'text-muted' : 'cursor-text rounded border border-accent-ink/30 bg-accent-soft/30 px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]'}`} role={disabled ? undefined : 'button'} tabIndex={disabled ? undefined : 0} aria-label={disabled ? undefined : `Edit ${label}`} onDoubleClick={begin} onKeyDown={(event) => { if (!editing && (event.key === 'Enter' || event.key === 'F2')) { event.preventDefault(); begin() } }}>
    {editing ? <input ref={input} className="w-full min-w-0 rounded bg-input px-1 text-body text-ink outline outline-1 outline-accent-ink" aria-label={label} aria-invalid={!!issue} type={kind === 'date' ? 'date' : 'text'} inputMode={kind === 'price' ? 'decimal' : undefined} maxLength={kind === 'text' ? 250 : undefined} placeholder={placeholder} value={value} onChange={(event) => { const next = event.target.value; if (kind !== 'price' || /^\d*(?:\.\d{0,2})?$/.test(next)) onChange(next) }} onBlur={() => setEditing(false)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); setEditing(false) } }} /> : <span className="block min-h-5 truncate text-body" title={value || placeholder}>{value || placeholder || 'Double-click to edit'}</span>}
    {issue && <small className="block text-danger-ink" role="alert">{issue}</small>}
  </div>
}

export function StdOfflineReview({ title, rows, requiresReason, busy, onClose, onConfirm }: {
  title: string; rows: { partNo: string; summary: string; correction: boolean }[]; requiresReason: boolean; busy: boolean
  onClose: () => void; onConfirm: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const save = async () => { try { setError(''); await onConfirm(reason.trim()) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save these records.') } }
  return <Window id="offline-review" title={title} line={`${rows.length} part${rows.length === 1 ? '' : 's'} · No email will be sent`} busy={busy} onClose={onClose}
    summary="Record only"
    actions={<><Button disabled={busy} onClick={onClose}>Back</Button><Button kind="main" disabled={requiresReason && !reason.trim()} busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save all</Button></>}>
    <ul className="ui-review" aria-label="Parts and changes">{rows.map((row) => <li key={row.partNo}><strong>{row.partNo}<small>{row.correction ? 'Correction' : 'New record'}</small></strong><span className="break-words">{row.summary}</span></li>)}</ul>
    {requiresReason && <Field label="Reason for delivery-date correction" hint="One reason covers this save batch."><textarea rows={3} maxLength={1000} required disabled={busy} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>}
    {error && <Message>{error}</Message>}
  </Window>
}
