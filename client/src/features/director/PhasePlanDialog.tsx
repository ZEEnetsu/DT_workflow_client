import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useState, type FormEvent } from 'react'
import { CalendarClock, X } from 'lucide-react'
import { wholeIssue } from '../../domain/input-rules'
import { orderLabel } from '../../domain/orders'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { MAX_PHASE_DAYS, PLAN_PHASES, savePhasePlan, type PartJourney, type PhasePlan, type PlanPhase } from './api'

export const PHASE_LABEL: Record<PlanPhase, string> = { drawing: 'Drawing', rfq: 'RFQ sent', vendor: 'Vendor chosen', po: 'PO sent', received: 'Received', quality: 'Quality OK', assembled: 'Assembled' }
export type PlanDraft = Record<PlanPhase, string>

/** Each phase's typed days, checked as the server checks them; an empty box is missing. */
export function planIssues(draft: PlanDraft): Partial<Record<PlanPhase, string>> {
  const issues: Partial<Record<PlanPhase, string>> = {}
  for (const phase of PLAN_PHASES) {
    const text = draft[phase].trim()
    const label = `${PHASE_LABEL[phase]} days`
    const message = !text ? `Enter the days for ${PHASE_LABEL[phase]}.` : wholeIssue(Number(text), { label, min: 0, max: MAX_PHASE_DAYS })
    if (message) issues[phase] = message
  }
  return issues
}
const draftOf = (plan?: PhasePlan): PlanDraft => Object.fromEntries(PLAN_PHASES.map((phase) => [phase, plan ? String(plan[phase]) : ''])) as PlanDraft
const dayCount = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`

/** The Director's days per phase for one batch, counted on from when a part joins the parts list. */
export function PhasePlanDialog({ journey, onClose, onSaved }: { journey: PartJourney; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState<PlanDraft>(() => draftOf(journey.plan?.days ?? journey.defaultDays))
  const [makeDefault, setMakeDefault] = useState(!journey.defaultDays)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  const issues = planIssues(draft)
  const shown = checked ? issues : {}
  let running = 0
  const runningDays = PLAN_PHASES.map((phase) => {
    const value = Number(draft[phase])
    running += issues[phase] ? 0 : value
    return issues[phase] ? undefined : running
  })
  const complete = !Object.keys(issues).length

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (busy || !complete) return
    setBusy(true); setError('')
    try {
      await savePhasePlan(journey.code, Object.fromEntries(PLAN_PHASES.map((phase) => [phase, Number(draft[phase])])) as PhasePlan, makeDefault)
      onSaved()
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save the phase plan.') } finally { setBusy(false) }
  }

  return <dialog {...modal} aria-modal="true" aria-labelledby="phase-plan-title" className={`${dialogClass} max-w-[560px]`}>
    <div className={tw('qr-dialog-head')}>
      <div><small>PHASE PLAN · {orderLabel(journey.code)}</small><h2 id="phase-plan-title">Days for each phase</h2><p>Counted from the day a part joins the parts list.</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} noValidate onSubmit={(event) => void submit(event)}>
      <div className={tw('journey-plan-form')}>
        {PLAN_PHASES.map((phase, index) => <div key={phase} className={tw('journey-plan-row')}>
          <i aria-hidden="true">{index + 1}</i>
          <label htmlFor={`plan-${phase}`}>{PHASE_LABEL[phase]}</label>
          <span className={tw('journey-plan-days')}>
            <input id={`plan-${phase}`} className={tw('q-input')} type="number" inputMode="numeric" min={0} max={MAX_PHASE_DAYS} step={1} value={draft[phase]} disabled={busy}
              aria-invalid={!!shown[phase]} aria-describedby={shown[phase] ? `plan-${phase}-error` : `plan-${phase}-by`}
              onChange={(event) => setDraft((current) => ({ ...current, [phase]: event.target.value }))} />
            <span aria-hidden="true">days</span>
          </span>
          <small id={`plan-${phase}-by`}>{runningDays[index] === undefined ? '—' : `by day ${runningDays[index]}`}</small>
          {shown[phase] && <p id={`plan-${phase}-error`}>{shown[phase]}</p>}
        </div>)}
      </div>
      <p className={tw('journey-plan-total')}><span>Upload to assembled</span><b>{complete ? dayCount(running) : '—'}</b></p>
      <label className={tw('vo-check')}>
        <input type="checkbox" checked={makeDefault} disabled={busy} onChange={(event) => setMakeDefault(event.target.checked)} />
        <span>Also use as the default for new batches</span>
      </label>
      <PersistentMessage scope="director-phase-plan-error" text={error} onDismiss={() => setError('')} className={tw('q-error')} />
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost q-touch')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw('button button-primary q-touch')} disabled={busy}><BusyIcon busy={busy} icon={CalendarClock} />{busy ? 'Saving…' : 'Save plan'}</button>
      </div>
    </form>
  </dialog>
}
