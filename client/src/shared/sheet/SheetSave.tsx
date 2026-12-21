import { useEffect, useRef, useState, type FormEvent } from 'react'
import { I } from '../ui/icons'
import { LIMITS, reasonIssue } from '../../domain/input-rules'
import { BusyIcon, StatusBadge } from '../components/ui'
import { StatusLine } from '../frame/page-frame'
import { tw } from '../styles/classes'
import type { SheetController } from './useSheet'
import { Window } from '../ui/Window'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Message } from '../ui/Message'
import { Status } from '../ui/Status'

/** "Uploading 2 of 5 files…" while the files of a save go up one by one, then plain "Saving…". */
export function savingLabel(sheet: Pick<SheetController, 'uploadSteps'>) {
  const steps = sheet.uploadSteps
  const left = steps.filter((step) => step.state === 'queued' || step.state === 'uploading').length
  if (!steps.length || !left) return 'Saving…'
  const at = steps.length - left + 1
  return steps.length === 1 ? 'Uploading the file…' : `Uploading ${at} of ${steps.length} files…`
}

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
    <button className={tw('sheet-save-ghost')} type="button" disabled={!sheet.canUndo} onClick={sheet.undo} title="Undo last edit (Ctrl+Z)"><I.back size={15} aria-hidden="true" /><span>Undo</span></button>
    <button className={tw('sheet-save-ghost')} type="button" onClick={sheet.discard}><I.back size={15} aria-hidden="true" /><span>Discard</span></button>
    <button className={tw('button button-primary')} type="button" disabled={issueCount > 0 || sheet.saving} title={issueCount ? 'Fix the highlighted cells first' : 'Review and save (Ctrl+S)'} onClick={() => setReviewing(true)}>
      <BusyIcon busy={sheet.saving} icon={I.save} /> <span aria-live="polite">{sheet.saving ? savingLabel(sheet) : `Save (${cells})`}</span>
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
  // The reason's own message shows once Save was pressed, then follows each change.
  const [checked, setChecked] = useState(false)
  const problem = needsReason ? (sheet.reason.trim() ? reasonIssue(sheet.reason) : 'Write why these values are being corrected.') : undefined

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (problem || sheet.saving) return
    if (await sheet.saveAll()) onClose()
  }

  return <Window id="save-sheet" title="Save changes" line={`${cells} ${cells === 1 ? 'cell' : 'cells'} in ${rows} ${rows === 1 ? 'row' : 'rows'}`} busy={sheet.saving} initialFocus={needsReason ? field : confirm} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={!needsReason && (sheet.sheet === 'Operations' ? 'No reason needed for operation planning edits.' : 'No reason needed: first entries and normal workflow steps.')}
    actions={<>
      <Button disabled={sheet.saving} onClick={onClose}>Keep editing</Button>
      <Button ref={confirm} type="submit" kind="main" busy={sheet.saving} busyLabel={savingLabel(sheet)}>Save changes</Button>
    </>}>
    <ol className="ui-review" aria-label="Changes to save">
      {changes.map((row) => {
        // The cells the user changed and every overwrite; defaults that follow from them are only counted.
        const listed = row.changes.filter((change) => change.edited || change.needsReason)
        const shown = listed.length ? listed : row.changes
        const followOn = row.changes.filter((change) => !shown.includes(change))
        return <li key={row.partId}>
          <strong>{row.partNo}</strong>
          <ul>{shown.map((change) => <li key={change.field}>
            <span>{change.field}</span>
            <span className="ui-change"><s>{change.before || '—'}</s><i role="img" aria-label="to" /><b>{change.after || '—'}</b></span>
            {change.needsReason && <Status signal="todo">Overwrite</Status>}
          </li>)}</ul>
          {followOn.length > 0 && <small>+ {followOn.length} automatic {followOn.length === 1 ? 'update' : 'updates'}: {followOn.map((change) => change.field).join(', ')}</small>}
        </li>
      })}
    </ol>
    {resets.length > 0 && <Message signal="todo" live={false}>Changing the route clears quotation, order, material, assignment or operation-plan details on <b>{resets.join(', ')}</b>. The old actions stay in history.</Message>}
    {choices.length > 0 && <Message signal="hold" live={false}>{choices.length === 1 ? <>Choosing <b>{choices[0]}</b> locks it; only the Director can cancel.</> : <>Choosing these vendors locks the parts; only the Director can cancel: <b>{choices.join(' · ')}</b></>}</Message>}
    {sheet.uploadSteps.length > 0 && (sheet.saving || sheet.uploadSteps.some((step) => step.state === 'failed')) && <UploadProgress steps={sheet.uploadSteps} />}
    {needsReason && <Field label="Reason for the overwritten values" error={checked && problem}>
      <textarea ref={field} rows={3} maxLength={LIMITS.reason} aria-label="Reason for changes" value={sheet.reason} onChange={(event) => sheet.setReason(event.target.value)} />
    </Field>}
  </Window>
}

const STEP_WORD = { queued: 'Waiting', uploading: 'Uploading', done: 'Stored', failed: 'Not stored' } as const

/** Each file of the save on its own line, as it goes up; the one on its way carries a moving bar. */
function UploadProgress({ steps }: { steps: SheetController['uploadSteps'] }) {
  const stored = steps.filter((step) => step.state === 'done').length
  return <section className="ui-ups" aria-label="Files">
    <header><b>Files</b><span aria-live="polite">{stored} of {steps.length} stored</span></header>
    <ol>{steps.map(({ item, state }) => <li key={`${item.partId}:${item.key}`} data-up={state}>
      <span className="ui-up-icon" aria-hidden="true">{state === 'done' ? <I.check size={14} /> : state === 'failed' ? <I.x size={14} /> : state === 'uploading' ? <I.spin size={14} /> : <I.up size={14} />}</span>
      <span className="ui-up-name"><b>{item.file?.name ?? `Delete ${item.label}`}</b><small>{item.label} · {item.partNo}</small></span>
      <span className="ui-up-word">{STEP_WORD[state]}</span>
      {state === 'uploading' && <i className="ui-up-bar" aria-hidden="true" />}
    </li>)}</ol>
  </section>
}
