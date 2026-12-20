import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useState, type FormEvent } from 'react'
import { wholeIssue } from '../../domain/input-rules'
import { orderLabel } from '../../domain/orders'
import { fieldClass } from '../../shared/components/Dialog'
import { MAX_PHASE_DAYS, PLAN_PHASES, savePhasePlan, type PartJourney, type PhasePlan, type PlanPhase } from './api'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { FieldError, Affix } from '../../shared/ui/Field'
import { Check } from '../../shared/ui/Choice'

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

  return <Window id="phase-plan" title="Days for each phase" line={`${orderLabel(journey.code)}. Counted from the day a part joins the parts list.`} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={<><b>{complete ? dayCount(running) : '—'}</b>Upload to assembled</>}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" busy={busy} busyLabel="Saving…">Save plan</Button></>}>
    <div className="ui-plan">
      {PLAN_PHASES.map((phase, index) => <div key={phase}>
        <label htmlFor={`plan-${phase}`}>{PHASE_LABEL[phase]}</label>
        <Affix after="days"><input id={`plan-${phase}`} className={fieldClass} type="number" inputMode="numeric" min={0} max={MAX_PHASE_DAYS} step={1} value={draft[phase]} disabled={busy}
          aria-invalid={!!shown[phase]} aria-describedby={shown[phase] ? `plan-${phase}-error` : `plan-${phase}-by`}
          onChange={(event) => setDraft((current) => ({ ...current, [phase]: event.target.value }))} /></Affix>
        <small id={`plan-${phase}-by`}>{runningDays[index] === undefined ? '—' : `by day ${runningDays[index]}`}</small>
        <FieldError id={`plan-${phase}-error`}>{shown[phase]}</FieldError>
      </div>)}
    </div>
    <Check checked={makeDefault} disabled={busy} onChange={(event) => setMakeDefault(event.target.checked)}>Also use as the default for new batches</Check>
    <PersistentMessage scope="director-phase-plan-error" text={error} onDismiss={() => setError('')} />
  </Window>
}
