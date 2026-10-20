import { useId, useRef, useState, type FormEvent } from 'react'
import { Hammer, Minus, Plus, TriangleAlert, Undo2, X } from 'lucide-react'
import { issueSources, okOf } from '../../domain/assembly'
import { MAX_REMARK, pieces } from '../../domain/quality'
import type { AssemblyBoardAssembly, AssemblyBoardPart } from '../../domain/types'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'

/** What still stops the issue from being sent (the server checks the same), or null. */
function issueProblem(count: number, remark: string, max: number) {
  if (!Number.isInteger(count) || count < 1) return 'Send back at least 1 piece.'
  if (count > max) return `Only ${pieces(max)} can go back from here.`
  if (!remark.trim()) return 'Describe the issue.'
  if (remark.trim().length > MAX_REMARK) return `Shorten the remark to ${MAX_REMARK} characters.`
  return null
}

/**
 * Assembly sends approved pieces of a part back: from which machine (one building the assembly, or the
 * kit pool not yet built), how many, and what is wrong. The pieces leave OK and return to Quality as a
 * new lot; a machine in build stays in build, flagged, until its pieces are OK again.
 */
export function RaiseIssueDialog({ assembly, part, onClose, onSubmit }: {
  assembly: AssemblyBoardAssembly
  part: AssemblyBoardPart
  onClose: () => void
  onSubmit: (input: { pieces: number; remark: string; serial?: number }) => Promise<void>
}) {
  const sources = issueSources(assembly, part)
  const [sourceIndex, setSourceIndex] = useState(0)
  const [count, setCount] = useState(1)
  const [remark, setRemark] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const modal = useModal(onClose, busy, field)
  const countId = useId()
  const source = sources[Math.min(sourceIndex, sources.length - 1)]
  const max = source?.max ?? 0
  const problem = source ? issueProblem(count, remark, max) : 'Nothing can be sent back from this assembly.'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || problem) return
    setBusy(true); setError('')
    try {
      await onSubmit({ pieces: count, remark: remark.trim(), ...(source.serial !== undefined ? { serial: source.serial } : {}) })
      onClose()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not raise the issue.')
    } finally { setBusy(false) }
  }

  return <dialog {...modal} aria-modal="true" aria-labelledby="raise-issue-title" className={`${dialogClass} max-w-[520px]`}>
    <div className={tw('qr-dialog-head')}>
      <div><small>RAISE ISSUE</small><h2 id="raise-issue-title">{part.partNo}</h2><p>{part.partName} · {okOf(part)} of {part.required} OK</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} onSubmit={(event) => void submit(event)}>
      {sources.length > 1 && <fieldset className={tw('asm-source')}>
        <legend>Pieces from</legend>
        <div role="radiogroup" aria-label="Pieces from">{sources.map((item, index) => <label key={item.label} data-checked={index === sourceIndex}>
          <input type="radio" name="issue-source" checked={index === sourceIndex} disabled={busy} onChange={() => { setSourceIndex(index); setCount(1) }} />
          <span>{item.label}</span><small>up to {item.max}</small>
        </label>)}</div>
      </fieldset>}
      <div className={tw('asm-pieces')}>
        <label htmlFor={countId}>Pieces to send back{sources.length === 1 && source ? ` from ${source.label}` : ''}<small>1 – {max}</small></label>
        <div className={tw('q-stepper-row')}>
          <button type="button" className={tw('q-step-btn')} aria-label="One piece less" disabled={busy || count <= 1} onClick={() => setCount((value) => Math.max(1, Math.min(max, value - 1)))}><Minus size={20} /></button>
          <input id={countId} className={tw('q-step-input')} type="number" inputMode="numeric" min={1} max={max} step={1} value={count} disabled={busy}
            onChange={(event) => { const next = Number(event.target.value); setCount(Number.isFinite(next) ? Math.max(0, Math.floor(next)) : 0) }} />
          <button type="button" className={tw('q-step-btn')} aria-label="One piece more" disabled={busy || count >= max} onClick={() => setCount((value) => Math.max(1, Math.min(max, value + 1)))}><Plus size={20} /></button>
        </div>
      </div>
      <label className={tw('q-field')}>
        <span>Remark</span>
        <textarea ref={field} className={tw('q-textarea')} rows={3} maxLength={MAX_REMARK} required disabled={busy} value={remark} onChange={(event) => setRemark(event.target.value)} />
      </label>
      <ul className={tw('qr-outcomes')} aria-label="What happens">
        <li className={tw('qr-outcome')}><span className={tw('status-red')} aria-hidden="true"><Undo2 size={16} /></span><p>These pieces go back to Quality for re-inspection.</p></li>
        {source?.serial !== undefined && <li className={tw('qr-outcome')}><span className={tw('status-amber')} aria-hidden="true"><Hammer size={16} /></span><p>{source.label} stays In build with an issue flag until it has OK pieces again.</p></li>}
      </ul>
      {(error || problem) && <p role={error ? 'alert' : undefined} className={tw(error ? 'q-error' : 'q-problem')}>{error || problem}</p>}
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost q-touch')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw('asm-danger')} disabled={busy || !!problem}><BusyIcon busy={busy} icon={TriangleAlert} />{busy ? 'Sending…' : 'Raise issue'}</button>
      </div>
    </form>
  </dialog>
}
