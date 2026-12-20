import { useDemo } from '../../state/store'
import { modelCodeOf } from '../../domain/orders'
import { usePickedBatch } from '../hooks/usePickedBatch'
import { BatchPicker } from './BatchPicker'
import { OrderPick } from './OrderPick'

/** The header's picker: a batch (order) on PPC pages, a model on the Designer's. */
export function MachinePicker() {
  const { state, selectMachine, scope } = useDemo()
  // A batch picked on "View all batches" comes back here.
  usePickedBatch((code) => { if (scope === 'order') selectMachine(code) })
  if (scope === 'model') return <ModelPicker />
  return <BatchPicker batches={state.machines} selected={state.selectedMachineCode} onSelect={(code) => { selectMachine(code) }} />
}

/** The Designer works on a model's one parts list, so its picker lists models. */
function ModelPicker() {
  const { state, selectMachine } = useDemo()
  const selected = state.machines.find((machine) => machine.code === state.selectedMachineCode) ?? state.machines[0] ?? { code: '—', name: 'No model' }
  return <OrderPick code={modelCodeOf(selected.code)} name={selected.name} says={`Model ${selected.code}: ${selected.name}. Change model`} title={`Model ${selected.code}: ${selected.name}`}
    label="Models" placeholder="Search model or name" value={selected.code} onSelect={selectMachine}
    options={state.machines.map((machine) => ({ value: machine.code, code: modelCodeOf(machine.code), label: machine.name, note: machine.status }))} />
}
