import { useEffect, useRef, useState } from 'react'
import { ClipboardCheck, X } from 'lucide-react'
import { dayIssue, moneyIssue } from '../../domain/input-rules'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'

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
  const modal = useModal(onClose, busy)
  const save = async () => { try { setError(''); await onConfirm(reason.trim()) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save these records.') } }
  return <dialog {...modal} aria-labelledby="offline-review-title" className={`${dialogClass} flex max-w-[760px] flex-col !overflow-hidden !p-0`}>
    <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line-soft bg-surface-soft px-5 py-5 sm:px-7"><div><p className="text-small font-bold text-accent-ink">Purchase / off-system sheet</p><h2 id="offline-review-title" className="mt-1 text-head font-bold">{title}</h2><p className="mt-1 text-body text-muted">{rows.length} part{rows.length === 1 ? '' : 's'} · No email will be sent</p></div><button className={tw('icon-button')} type="button" aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-7"><section aria-label="Parts and changes"><h3 className="text-body font-bold">Review records</h3><div className="mt-2 space-y-2">{rows.map((row) => <div key={row.partNo} className="rounded-xl border border-line bg-surface-soft p-3 text-body"><strong>{row.partNo}</strong><small className="ml-2 text-muted">{row.correction ? 'Correction' : 'New record'}</small><p className="mt-1 break-words text-ink-soft">{row.summary}</p></div>)}</div></section>{requiresReason && <label className="grid gap-1.5 text-small font-bold text-ink-soft">Reason for delivery-date correction *<textarea className={fieldClass} rows={3} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} /><small className="font-normal text-muted">One reason covers this save batch.</small></label>}<p className="rounded-xl border border-accent-ink/30 bg-accent-soft/40 p-3 text-small text-ink-soft">This saves the off-system record and its current values. It does not send an RFQ or PO email.</p>{error && <p role="alert" className="text-body text-danger-ink">{error}</p>}</div>
    <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line-soft bg-surface-soft px-5 py-4 sm:px-7"><span className="flex items-center gap-2 text-small text-muted"><ClipboardCheck size={15} />Record only</span><div className="flex gap-2"><button className={tw('button button-secondary')} type="button" disabled={busy} onClick={onClose}>Back</button><button className={tw('button button-primary')} type="button" disabled={busy || requiresReason && !reason.trim()} onClick={() => void save()}>{busy ? 'Saving…' : 'Save all'}</button></div></footer>
  </dialog>
}
