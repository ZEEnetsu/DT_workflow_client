import { useId, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Hash } from 'lucide-react'
import { allowedRange, moveIssue, moveTo } from '../../domain/operation-queue-rules'
import { rowLabel, type PlanRow } from '../../domain/operation-queue'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'

/** Moves one operation to any number in the batch's list, across pages; the number is checked as it is typed. */
export function MoveToDialog({ row, all, pageSize, onClose, onMove }: { row: PlanRow; all: PlanRow[]; pageSize: number; onClose: () => void; onMove: (position: number) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const modal = useModal(onClose, false, input)
  const id = useId()
  const [value, setValue] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const range = allowedRange(all, row.key)
  const text = value.trim().replace(/^#/, '')
  const position = Number(text)
  const issue = !text ? 'Enter the number it should have.' : !/^\d+$/.test(text) ? moveIssue(all, row.key, Number.NaN) : moveIssue(all, row.key, position)
  const shown = submitted || !!text ? issue : undefined
  const landed = !issue ? moveTo(all, row.key, position).entries : undefined
  const before = landed?.[position - 2]
  const after = landed?.[position]
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setSubmitted(true)
    if (issue) { input.current?.focus(); return }
    onMove(position)
  }
  return <dialog {...modal} aria-labelledby={`${id}-title`} aria-describedby={`${id}-what`} className={`${dialogClass} max-w-[520px] !p-0`}>
    <form onSubmit={submit} noValidate className="flex max-h-[90dvh] flex-col">
      <header className="border-b border-line px-5 pb-4 pt-5 md:px-6">
        <p className="text-[10px] font-extrabold uppercase tracking-[.18em] text-accent">Machinist plan</p>
        <h2 id={`${id}-title`} className="mt-1 text-xl font-bold">Move to a position</h2>
        <p id={`${id}-what`} className="mt-1.5 text-sm text-muted"><b className="text-ink-soft">{rowLabel(row)}</b> is at <b className="tabular-nums text-ink-soft">#{row.position}</b> of {all.length}.</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 md:px-6">
        <label htmlFor={`${id}-position`} className="text-[12px] font-bold text-ink-soft">New position</label>
        <div className="relative mt-1.5">
          <Hash size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input ref={input} id={`${id}-position`} className={`${fieldClass} !pl-9 tabular-nums aria-[invalid=true]:!outline-danger-ink aria-[invalid=true]:shadow-[0_0_0_3px_var(--danger-soft)]`} inputMode="numeric" autoComplete="off" enterKeyHint="done"
            placeholder={range ? `${range.min}–${range.max}` : ''} value={value} onChange={(event) => setValue(event.target.value)}
            aria-invalid={!!shown} aria-describedby={`${id}-hint${shown ? ` ${id}-error` : ''}`} />
        </div>
        {shown && <p id={`${id}-error`} className="mt-2 text-[12px] font-semibold text-danger-ink">{shown}</p>}
        <p id={`${id}-hint`} className="mt-2 text-[12px] text-muted">{range ? <>It can go from <b className="text-ink-soft">#{range.min}</b> to <b className="text-ink-soft">#{range.max}</b>: below the rows pinned to the top and this part's earlier operation, above the rows pinned to the bottom and its next one.</> : 'Unpin it before moving it.'}</p>
        {range && <div className="mt-3 flex flex-wrap gap-2">
          {[['Highest', range.min], ['Lowest', range.max]].map(([label, number]) => <button key={label} type="button" className={tw('button button-secondary')} disabled={number === row.position} onClick={() => { setValue(String(number)); input.current?.focus() }}>{label} · #{number}</button>)}
        </div>}
        {landed && <section className="mt-5 rounded-xl border border-line bg-surface-soft p-3.5 text-[12px]" aria-label="Where it lands">
          <p className="font-bold text-ink-soft">Lands at #{position}, on page {Math.ceil(position / pageSize)}</p>
          <ol className="mt-2 grid gap-1.5 text-muted">
            {before && <li className="truncate tabular-nums">#{position - 1} · {rowLabel(before)}</li>}
            <li className="flex items-center gap-1.5 truncate font-bold text-accent"><ArrowRight size={13} aria-hidden="true" />#{position} · {rowLabel(row)}</li>
            {after && <li className="truncate tabular-nums">#{position + 1} · {rowLabel(after)}</li>}
          </ol>
        </section>}
      </div>
      <footer className="flex flex-wrap justify-end gap-3 border-t border-line bg-surface px-5 py-4 md:px-6">
        <button type="button" className={tw('button button-secondary')} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw('button button-primary')}>Move to #{!issue ? position : '…'}</button>
      </footer>
    </form>
  </dialog>
}
