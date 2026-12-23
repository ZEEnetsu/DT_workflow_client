import { useRef, useState, type ReactNode } from 'react'
import { tw } from '../../shared/styles/classes'
import { DateInput } from '../../shared/ui/DateInput'
import { Affix } from '../../shared/ui/Field'
import { I } from '../../shared/ui/icons'
import { Nil } from '../../shared/ui/Status'

/**
 * The cells Purchase Major edits in its sheets, all alike: a list opens from a ▾ button, a date from its calendar,
 * a price or a reference is typed. A changed cell is marked until saved, a problem is said under the value, and a
 * locked cell shows its value with a lock and the reason as its title.
 */
const state = (pending: boolean, issue?: string) => tw(`${pending ? 'cell-pending' : ''} ${issue ? 'cell-invalid' : ''}`)
const Problem = ({ issue }: { issue?: string }) => issue ? <span className={tw('cell-error')} data-export="skip" role="alert">{issue}</span> : null

/** A cell that opens a list: what it holds, a lock with its reason, or a prompt while empty. */
export function EditCell({ label, lock, pending, issue, display, empty, popup, className }: {
  label: string; lock: string | null; pending: boolean; issue?: string
  display: ReactNode; empty: ReactNode
  popup: (anchor: HTMLElement, close: () => void) => ReactNode
  className?: string
}) {
  const cell = useRef<HTMLTableCellElement>(null)
  const [open, setOpen] = useState(false)
  if (lock) return <td title={lock} className={className}>{display ? <span className={tw('cell-locked')}>{display}<I.lock size={12} aria-hidden="true" /></span> : <Nil />}</td>
  return <td ref={cell} className={`${state(pending, issue)} ${className ?? ''}`}>
    <button type="button" className="ui-pick ui-cell-btn" aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen(!open) }}>
      {display ?? <span data-export-value="">{empty}</span>}<I.down size={13} aria-hidden="true" />
    </button>
    <Problem issue={issue} />
    {open && cell.current && popup(cell.current, () => setOpen(false))}
  </td>
}

/** A day chosen in the cell, with the shared calendar. `note` sits under it while there is no problem. */
export function DateCell({ label, value, onChange, pending, issue, min, max, note, className }: {
  label: string; value: string; onChange: (value: string) => void; pending: boolean; issue?: string
  min?: string; max?: string; note?: ReactNode; className?: string
}) {
  return <td className={`${state(pending, issue)} ${className ?? ''}`} onClick={(event) => event.stopPropagation()}>
    <DateInput away={false} className={`${tw('field-control')} ui-cell-date`} value={value} min={min} max={max} aria-label={label} aria-invalid={!!issue} onChange={(event) => onChange(event.target.value)} />
    {issue ? <Problem issue={issue} /> : note}
  </td>
}

/** A unit price typed in the cell: digits and up to two decimals. */
export function PriceCell({ label, value, onChange, pending, issue, placeholder = 'e.g. 1250.50' }: {
  label: string; value: string; onChange: (value: string) => void; pending: boolean; issue?: string; placeholder?: string
}) {
  return <td className={`ui-num ${state(pending, issue)}`} onClick={(event) => event.stopPropagation()}>
    <Affix before="₹"><input className={`${tw('field-control')} ui-cell-input`} inputMode="decimal" autoComplete="off" placeholder={placeholder} aria-label={label} aria-invalid={!!issue} value={value}
      onChange={(event) => { const next = event.target.value; if (/^\d*(?:\.\d{0,2})?$/.test(next)) onChange(next) }} /></Affix>
    <Problem issue={issue} />
  </td>
}

/** Short text typed in the cell, such as a PO reference. */
export function TextCell({ label, value, onChange, pending, issue, placeholder, maxLength = 100 }: {
  label: string; value: string; onChange: (value: string) => void; pending: boolean; issue?: string; placeholder?: string; maxLength?: number
}) {
  return <td className={state(pending, issue)} onClick={(event) => event.stopPropagation()}>
    <input className={`${tw('field-control')} ui-cell-input`} autoComplete="off" maxLength={maxLength} placeholder={placeholder} aria-label={label} aria-invalid={!!issue} value={value} onChange={(event) => onChange(event.target.value)} />
    <Problem issue={issue} />
  </td>
}
