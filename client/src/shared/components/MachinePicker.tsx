import { tw } from '../styles/classes'
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { useDemo } from '../../state/store'
import { modelCodeOf } from '../../domain/orders'
import type { MachineStatus } from '../../domain/types'
import { usePickedBatch } from '../hooks/usePickedBatch'
import { BatchPicker } from './BatchPicker'

/** The top bar's picker: a batch (order) on PPC pages, a model on the Designer's. */
export function MachinePicker() {
  const { state, selectMachine, scope } = useDemo()
  // A batch picked on "View all batches" comes back here.
  usePickedBatch((code) => { if (scope === 'order') selectMachine(code) })
  if (scope === 'model') return <ModelPicker />
  return <BatchPicker batches={state.machines} selected={state.selectedMachineCode} onSelect={(code) => { selectMachine(code) }} />
}

const STATUS_RECIPE: Record<MachineStatus, string> = { Active: 'machine-active', 'On hold': 'machine-on-hold', Completed: 'machine-completed' }

/** The Designer works on a model's one parts list, so its picker lists models. */
function ModelPicker() {
  const { state, selectMachine } = useDemo()
  const machines = state.machines
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const selected = machines.find((machine) => machine.code === state.selectedMachineCode) ?? machines[0] ?? { code: '—', name: 'No model', status: 'Active' as const }
  const matches = machines.filter((machine) => `${machine.code} ${machine.name} ${machine.status}`.toLowerCase().includes(search.toLowerCase()))

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', closeOutside)
    document.addEventListener('keydown', closeEscape)
    return () => { document.removeEventListener('mousedown', closeOutside); document.removeEventListener('keydown', closeEscape) }
  }, [open])

  return <div className={tw("machine-picker")} ref={root}>
    <button type="button" className={tw("machine-trigger")} aria-label="Select model" aria-expanded={open} onClick={() => { setOpen((value) => !value); setSearch('') }}>
      <span className={tw("machine-code-mark")}>{modelCodeOf(selected.code)}</span>
      <span className={tw("machine-current")}><small>{selected.code === '—' ? 'MODEL' : `MODEL ${selected.code}`}</small><strong>{selected.name}</strong></span>
      <span className={tw(`machine-status ${STATUS_RECIPE[selected.status]}`)}>{selected.status}</span>
      <ChevronDown size={16} className={tw(open ? 'chevron-up' : 'chevron-normal')} />
    </button>
    {open && <div className={tw("machine-menu")} role="dialog" aria-label="Choose a model">
      <label className={tw("machine-search")}><Search size={15} /><input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search model or name" aria-label="Search models" /></label>
      <div className={tw("machine-options")}>{matches.map((machine) => <button className={tw(`machine-option ${machine.code === selected.code ? 'selected' : ''}`)} type="button" key={machine.code} onClick={() => { selectMachine(machine.code); setOpen(false) }}>
        <span className={tw("machine-option-code")}>{modelCodeOf(machine.code)}</span>
        <span className={tw("machine-option-name")}><strong>{machine.name}</strong><small className={tw(`machine-status ${STATUS_RECIPE[machine.status]}`)}>{machine.status}</small></span>
        {machine.code === selected.code && <Check size={16} />}
      </button>)}</div>
      {!matches.length && <div className={tw("machine-empty")}>No models match that search.</div>}
    </div>}
  </div>
}
