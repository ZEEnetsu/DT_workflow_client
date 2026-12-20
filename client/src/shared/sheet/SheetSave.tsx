import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Lock, RotateCcw, Save, TriangleAlert, Undo2, X } from 'lucide-react'
import { LIMITS, reasonIssue } from '../../domain/input-rules'
import { dialogClass, useModal } from '../components/Dialog'
import { BusyIcon, StatusBadge } from '../components/ui'
import { StatusLine } from '../frame/page-frame'
import { tw } from '../styles/classes'
import type { SheetController } from './useSheet'

/** What the server will say about the batch reason; nothing while no reason is needed or none is typed yet. */
export function sheetReasonProblem(sheet: Pick<SheetController, 'reason' | 'summary'>) {
  return sheet.summary.reasonItems.length > 0 && sheet.reason.trim() ? reasonIssue(sheet.reason) : undefined
}

/**
 * Unsaved edits, in the status line at the bottom: how many, Undo, Discard and Save. Save (or Ctrl+S) always opens the same
 * review dialog; it asks for a reason when a changed value requires one.
 */
export function SheetSaveActions({ sheet }: { sheet: SheetController }) {
  const [reviewing, setReviewing] = useState(false)
  const { cells, issueCount } = sheet.summary
  const review = useRef(() => {})
  review.current = () => { if (cells && !issueCount && !sheet.saving) setReviewing(true) }

  useEffect(() => {
    if (!cells) { setReviewing(false); return }
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); review.current() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [cells > 0])

  if (!cells) return null
  return <StatusLine side="end"><div className={tw('sheet-save')} role="group" aria-label="Unsaved sheet changes">
    <span className={tw('sheet-save-count')}><i aria-hidden="true" />{cells} unsaved</span>
    {issueCount > 0 && <StatusBadge tone="red">{issueCount} to fix</StatusBadge>}
    <button className={tw('sheet-save-ghost')} type="button" disabled={!sheet.canUndo} onClick={sheet.undo} title="Undo last edit (Ctrl+Z)"><Undo2 size={15} aria-hidden="true" /><span>Undo</span></button>
    <button className={tw('sheet-save-ghost')} type="button" onClick={sheet.discard}><RotateCcw size={15} aria-hidden="true" /><span>Discard</span></button>
    <button className={tw('button button-primary')} type="button" disabled={issueCount > 0 || sheet.saving} title={issueCount ? 'Fix the highlighted cells first' : 'Review and save (Ctrl+S)'} onClick={() => setReviewing(true)}>
      <BusyIcon busy={sheet.saving} icon={Save} /> {sheet.saving ? 'Saving…' : `Save (${cells})`}
    </button>
    {reviewing && <SaveSheetDialog sheet={sheet} onClose={() => setReviewing(false)} />}
  </div></StatusLine>
}

/** Every save's one review: what changes, what it clears or locks, and a reason when needed. */
export function SaveSheetDialog({ sheet, onClose }: { sheet: SheetController; onClose: () => void }) {
  const { cells, rows, reasonItems, changes, resets, choices } = sheet.summary
  const needsReason = reasonItems.length > 0
  const field = useRef<HTMLTextAreaElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)
  const modal = useModal(onClose, sheet.saving, needsReason ? field : confirm)
  // The reason's own message shows once Save was pressed, then follows each change.
  const [checked, setChecked] = useState(false)
  const problem = needsReason ? (sheet.reason.trim() ? reasonIssue(sheet.reason) : 'Write why these values are being corrected.') : undefined

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (problem || sheet.saving) return
    if (await sheet.saveAll()) onClose()
  }

  return <dialog {...modal} aria-labelledby="save-sheet-title" className={`${dialogClass} max-w-[620px]`}>
    <div className={tw('qr-dialog-head')}>
      <div><small>REVIEW BEFORE SAVING</small><h2 id="save-sheet-title">Save changes</h2><p>{cells} {cells === 1 ? 'cell' : 'cells'} in {rows} {rows === 1 ? 'row' : 'rows'}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={sheet.saving} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} onSubmit={(event) => void submit(event)}>
      <ol className={tw('save-changes')} aria-label="Changes to save">
        {changes.map((row) => {
          // The cells the user changed and every overwrite; defaults that follow from them are only counted.
          const listed = row.changes.filter((change) => change.edited || change.needsReason)
          const shown = listed.length ? listed : row.changes
          const followOn = row.changes.filter((change) => !shown.includes(change))
          return <li key={row.partId}>
            <strong>{row.partNo}</strong>
            <ul>{shown.map((change) => <li key={change.field}>
              <b>{change.field}</b>
              <span className={tw('save-change-values')}><s title={change.before}>{change.before || '—'}</s><span aria-hidden="true">→</span><span title={change.after}>{change.after || '—'}</span></span>
              {change.needsReason && <StatusBadge tone="amber">Overwrite</StatusBadge>}
            </li>)}</ul>
            {followOn.length > 0 && <small title={followOn.map((change) => change.field).join(', ')}>+ {followOn.length} automatic {followOn.length === 1 ? 'update' : 'updates'}: {followOn.map((change) => change.field).join(', ')}</small>}
          </li>
        })}
      </ol>
      {resets.length > 0 && <p className={tw('save-warning')}><TriangleAlert size={16} aria-hidden="true" /><span>Changing the route clears quotation, order, material, assignment or operation-plan details on <b>{resets.join(', ')}</b>. The old actions stay in history.</span></p>}
      {choices.length > 0 && <p className={tw('save-warning')}><Lock size={16} aria-hidden="true" /><span>{choices.length === 1 ? <>Choosing <b>{choices[0]}</b> locks it; only the Director can cancel.</> : <>Choosing these vendors locks the parts; only the Director can cancel: <b>{choices.join(' · ')}</b></>}</span></p>}
      {needsReason
        ? <label className={tw('q-field')}>
          <span>Reason for the overwritten values</span>
          <textarea ref={field} className={tw('q-textarea')} rows={3} maxLength={LIMITS.reason} aria-label="Reason for changes" aria-invalid={checked && !!problem} aria-describedby={checked && problem ? 'save-sheet-reason-error' : undefined} value={sheet.reason} onChange={(event) => sheet.setReason(event.target.value)} />
          {checked && problem && <span id="save-sheet-reason-error" role="alert" className="text-small leading-tight text-danger-ink">{problem}</span>}
        </label>
        : <p className={tw('save-note')}><Check size={15} aria-hidden="true" />{sheet.sheet === 'Operations' ? 'No reason needed for operation planning edits.' : 'No reason needed: first entries and normal workflow steps.'}</p>}
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost')} disabled={sheet.saving} onClick={onClose}>Keep editing</button>
        <button ref={confirm} type="submit" className={tw('button button-primary')} disabled={sheet.saving}><BusyIcon busy={sheet.saving} icon={Check} /> {sheet.saving ? 'Saving…' : 'Save changes'}</button>
      </div>
    </form>
  </dialog>
}
