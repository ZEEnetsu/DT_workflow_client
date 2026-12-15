import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, Info, Plus, X } from 'lucide-react'
import { isQuickType, OPERATION_TYPES } from '../../domain/operations'
import type { ShopMachine } from '../../domain/types'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { addShopMachine, editShopMachine, machineIssues, type ShopMachineEntry } from './machines-api'

const invalidField = 'aria-[invalid=true]:!outline-danger-ink aria-[invalid=true]:shadow-[0_0_0_2px_var(--danger-soft)]'
const errorText = 'mt-1.5 block text-[11px] font-semibold leading-snug text-danger-ink'
const labelText = 'mb-1.5 block text-xs font-bold text-ink'
const kicker = `${tw('section-kicker')} mb-3`
const PLANNED = OPERATION_TYPES.filter((type) => !isQuickType(type)), QUICK = OPERATION_TYPES.filter(isQuickType)

/**
 * The Director adds a physical machine or changes its code, type or setup time. Who runs it, and whether it is
 * available, are PPC's (Machine settings). An edit lists what will change before it is saved.
 */
export function MachineDialog({ machine, onClose, onSaved }: { machine?: ShopMachineEntry; onClose: () => void; onSaved: (machines: ShopMachineEntry[], id: string) => void }) {
  const [code, setCode] = useState(machine?.code ?? '')
  const [type, setType] = useState<ShopMachine['type']>(machine?.type ?? 'CNC')
  const [setup, setSetup] = useState(String(machine?.setupMinutes ?? 0))
  const [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const codeRef = useRef<HTMLInputElement>(null), form = useRef<HTMLFormElement>(null)
  const id = useId(), modal = useModal(onClose, busy, codeRef)
  const issues = machineIssues({ code, setup }), shown = tried ? issues : {}
  const changes = useMemo(() => machine ? [
    ['Code', machine.code, code.trim()], ['Type', machine.type, type], ['Setup time', `${machine.setupMinutes} min`, `${Number(setup)} min`],
  ].filter(([, before, after]) => before !== after) : [], [machine, code, type, setup])
  const typeChanged = !!machine && machine.type !== type
  const typeNote = typeChanged && machine.openOperations ? `${machine.code} has ${machine.openOperations} open ${machine.openOperations === 1 ? 'operation' : 'operations'}. PPC must move ${machine.openOperations === 1 ? 'it' : 'them'} to another machine before the type can change.`
    : typeChanged && machine.machinist ? `${machine.machinist.name} stays on it only if they have the ${type} skill; otherwise PPC picks a new machinist.` : ''
  const invalid = (key: 'code' | 'setup') => shown[key] ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-${key}-error` } : { 'aria-describedby': `${id}-${key}-hint` }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || (machine && !changes.length)) return
    setTried(true); setError('')
    if (Object.keys(issues).length) { window.setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0); return }
    setBusy(true)
    const details = { code: code.trim(), type, setupMinutes: Number(setup) }
    try {
      if (machine) onSaved((await editShopMachine(machine, details)).machines, machine.id)
      else { const result = await addShopMachine(details); onSaved(result.machines, result.id) }
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save the machine.') } finally { setBusy(false) }
  }
  const title = machine ? `Edit ${machine.code}` : 'Add machine'
  return <dialog {...modal} aria-labelledby={`${id}-title`} className={`${dialogClass} max-w-[560px] !overflow-hidden`}>
    <div className="flex max-h-[calc(90dvh-2.5rem)] min-h-0 flex-col md:max-h-[calc(90dvh-3rem)]">
      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line pb-4">
        <div className="min-w-0">
          <span className="text-xs font-bold uppercase tracking-widest text-accent">Machine directory</span>
          <h2 id={`${id}-title`} className="mt-1.5 break-words text-xl font-bold">{title}</h2>
          <p className="mt-1.5 text-sm text-muted">{machine ? 'Changes are saved to the history with your name and the time.' : 'The machine gets its own queue on Machine planning. PPC then picks who runs it.'}</p>
        </div>
        <button type="button" className={tw('icon-button')} aria-label={`Close ${title.toLowerCase()}`} disabled={busy} onClick={onClose}><X size={18} /></button>
      </header>
      <form ref={form} noValidate onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-5 pr-1">
          <fieldset disabled={busy} className="grid min-w-0 gap-6">
            <section aria-labelledby={`${id}-identity`} className="grid gap-4 sm:grid-cols-2">
              <h3 id={`${id}-identity`} className={`${kicker} sm:col-span-2 !mb-0`}>MACHINE</h3>
              <div className="min-w-0">
                <label className={labelText} htmlFor={`${id}-code`}>Machine code</label>
                <input ref={codeRef} id={`${id}-code`} className={`${fieldClass} ${invalidField}`} value={code} maxLength={30} autoComplete="off" placeholder="CNC-1" aria-required {...invalid('code')} onChange={(event) => setCode(event.target.value)} />
                {shown.code ? <span id={`${id}-code-error`} className={errorText}>{shown.code}</span> : <span id={`${id}-code-hint`} className={`${tw('field-hint')} mt-1.5 block`}>Shown on every plan and on the shop-floor screen.</span>}
              </div>
              <div className="min-w-0">
                <label className={labelText} htmlFor={`${id}-type`}>Machine type</label>
                <select id={`${id}-type`} className={fieldClass} value={type} aria-describedby={`${id}-type-hint`} onChange={(event) => setType(event.target.value as ShopMachine['type'])}>
                  <optgroup label="Planned · one machinist">{PLANNED.map((item) => <option key={item}>{item}</option>)}</optgroup>
                  <optgroup label="Quick · whoever is free">{QUICK.map((item) => <option key={item}>{item}</option>)}</optgroup>
                </select>
                <span id={`${id}-type-hint`} className={`${tw('field-hint')} mt-1.5 block`}>{isQuickType(type) ? 'Quick machine: no fixed machinist; the shop floor marks jobs done.' : 'Planned machine: PPC sets its machinist in Machine settings.'}</span>
              </div>
            </section>
            <section aria-labelledby={`${id}-time`}>
              <h3 id={`${id}-time`} className={kicker}>CHANGEOVER</h3>
              <label className={labelText} htmlFor={`${id}-setup`}>Setup time per job</label>
              <div className="relative max-w-[240px]"><input id={`${id}-setup`} className={`${fieldClass} ${invalidField} pr-14`} type="number" min={0} max={600} step={1} inputMode="numeric" value={setup} {...invalid('setup')} onChange={(event) => setSetup(event.target.value)} /><span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-muted">min</span></div>
              {shown.setup ? <span id={`${id}-setup-error`} className={errorText}>{shown.setup}</span> : <span id={`${id}-setup-hint`} className={`${tw('field-hint')} mt-1.5 block`}>Added before each waiting job on this machine. PPC can adjust it later.</span>}
            </section>
            {typeNote && <p role="note" className="flex gap-2 rounded-xl bg-warning-soft p-3 text-xs font-semibold text-warning-ink"><Info size={14} className="mt-px shrink-0" aria-hidden="true" />{typeNote}</p>}
          </fieldset>
        </div>
        <footer className="shrink-0 border-t border-line pt-4">
          {machine && <div className="mb-3 rounded-xl bg-surface-soft p-3 text-sm" aria-live="polite">
            {changes.length ? <><p className="mb-1.5 text-xs font-bold text-ink-soft">{changes.length} {changes.length === 1 ? 'change' : 'changes'} to save</p>
              <ul className="grid gap-1">{changes.map(([field, before, after]) => <li key={field} className="flex min-w-0 flex-wrap items-center gap-x-2 text-[13px]"><b className="text-ink">{field}</b><span className="min-w-0 break-words text-muted line-through decoration-muted/60">{before}</span><ArrowRight size={13} className="shrink-0 text-muted" aria-label="to" /><span className="min-w-0 break-words font-semibold text-ink">{after}</span></li>)}</ul></>
              : <p className="text-muted">No changes yet.</p>}
          </div>}
          {error && <p role="alert" className="mb-3 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button>
            <button type="submit" className={tw('button button-primary')} disabled={busy || (!!machine && !changes.length)}><BusyIcon busy={busy} icon={machine ? Check : Plus} />{busy ? 'Saving…' : machine ? 'Save changes' : 'Add machine'}</button>
          </div>
        </footer>
      </form>
    </div>
  </dialog>
}
