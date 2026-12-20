import { useMemo, useRef, useState, type FormEvent } from 'react'
import { isQuickType, OPERATION_TYPES } from '../../domain/operations'
import type { ShopMachine } from '../../domain/types'
import { addShopMachine, editShopMachine, machineIssues, type ShopMachineEntry } from './machines-api'
import { Select } from '../../shared/ui/Select'
import { Window, Group, Changes } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field, Affix } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'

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
  const codeRef = useRef<HTMLInputElement>(null), form = useRef<HTMLFieldSetElement>(null)
  const issues = machineIssues({ code, setup }), shown = tried ? issues : {}
  const changes = useMemo(() => machine ? [
    ['Code', machine.code, code.trim()], ['Type', machine.type, type], ['Setup time', `${machine.setupMinutes} min`, `${Number(setup)} min`],
  ].filter(([, before, after]) => before !== after) : [], [machine, code, type, setup])
  const typeChanged = !!machine && machine.type !== type
  const typeNote = typeChanged && machine.openOperations ? `${machine.code} has ${machine.openOperations} open ${machine.openOperations === 1 ? 'operation' : 'operations'}. PPC must move ${machine.openOperations === 1 ? 'it' : 'them'} to another machine before the type can change.`
    : typeChanged && machine.machinist ? `${machine.machinist.name} stays on it only if they have the ${type} skill; otherwise PPC picks a new machinist.` : ''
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
  return <Window title={title} line={machine ? 'Changes are saved to the history with your name and the time.' : 'The machine gets its own queue on Machine planning. PPC then picks who runs it.'} closeLabel={`Close ${title.toLowerCase()}`} busy={busy} initialFocus={codeRef} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={machine && (changes.length ? <Changes count items={changes.map(([name, before, after]) => ({ name, before, after }))} /> : 'No changes yet.')}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" disabled={!!machine && !changes.length} busy={busy} busyLabel="Saving…">{machine ? 'Save changes' : 'Add machine'}</Button></>}>
    <fieldset ref={form} disabled={busy}>
      <Group columns={2}>
        <Field label="Machine code" error={shown.code} hint="Shown on every plan and on the shop-floor screen."><input ref={codeRef} value={code} maxLength={30} autoComplete="off" placeholder="CNC-1" aria-required onChange={(event) => setCode(event.target.value)} /></Field>
        <Field label="Machine type" hint={isQuickType(type) ? 'Quick machine: no fixed machinist; the shop floor marks jobs done.' : 'Planned machine: PPC sets its machinist in Machine settings.'}>
          <Select value={type} onChange={(event) => setType(event.target.value as ShopMachine['type'])}>
            <optgroup label="Planned · one machinist">{PLANNED.map((item) => <option key={item}>{item}</option>)}</optgroup>
            <optgroup label="Quick · whoever is free">{QUICK.map((item) => <option key={item}>{item}</option>)}</optgroup>
          </Select>
        </Field>
        <Field label="Setup time per job" error={shown.setup} hint="Added before each waiting job on this machine. PPC can adjust it later."><Affix after="min"><input type="number" min={0} max={600} step={1} inputMode="numeric" value={setup} onChange={(event) => setSetup(event.target.value)} /></Affix></Field>
      </Group>
      {typeNote && <Message signal="todo" live={false}>{typeNote}</Message>}
    </fieldset>
    {error && <Message>{error}</Message>}
  </Window>
}
