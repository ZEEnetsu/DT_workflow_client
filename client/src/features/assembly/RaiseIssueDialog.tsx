import { useRef, useState, type FormEvent } from 'react'
import { TriangleAlert } from 'lucide-react'
import { issueSources, okOf } from '../../domain/assembly'
import { MAX_REMARK, pieces } from '../../domain/quality'
import type { AssemblyBoardAssembly, AssemblyBoardPart } from '../../domain/types'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field, Quantity } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { ChoiceCard } from '../../shared/ui/Choice'
import { Effects, Effect } from '../../shared/ui/Details'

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

  return <Window id="raise-issue" title={`Raise an issue with ${part.partNo}`} line={`${part.partName} · ${okOf(part)} of ${part.required} OK`} busy={busy} initialFocus={field} onClose={onClose} onSubmit={(event) => void submit(event)}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="rework" icon={TriangleAlert} disabled={!!problem} busy={busy} busyLabel="Sending…">Raise issue</Button></>}>
    {sources.length > 1 && <fieldset className="ui-group">
      <legend className="mb-2 p-0 text-body font-semibold">Pieces from</legend>
      <div role="radiogroup" aria-label="Pieces from" data-columns={2}>{sources.map((item, index) => <ChoiceCard key={item.label} name="issue-source" checked={index === sourceIndex} disabled={busy} onChange={() => { setSourceIndex(index); setCount(1) }} line={`up to ${item.max}`}>{item.label}</ChoiceCard>)}</div>
    </fieldset>}
    <Field label={`Pieces to send back${sources.length === 1 && source ? ` from ${source.label}` : ''}`} hint={`1 – ${max}`}>
      <Quantity min={1} max={max} step={1} value={count} disabled={busy} onChange={(event) => { const next = Number(event.target.value); setCount(Number.isFinite(next) ? Math.max(0, Math.floor(next)) : 0) }} />
    </Field>
    <Field label="Remark" aside={`${remark.trim().length} / ${MAX_REMARK}`}><textarea ref={field} rows={3} maxLength={MAX_REMARK} required disabled={busy} value={remark} onChange={(event) => setRemark(event.target.value)} /></Field>
    <Effects>
      <Effect signal="rework">These pieces go back to Quality for re-inspection.</Effect>
      {source?.serial !== undefined && <Effect signal="todo">{source.label} stays In build with an issue flag until it has OK pieces again.</Effect>}
    </Effects>
    {error ? <Message>{error}</Message> : problem && <p className="text-muted">{problem}</p>}
  </Window>
}
