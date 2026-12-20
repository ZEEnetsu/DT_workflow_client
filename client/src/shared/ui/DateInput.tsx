import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Clock } from 'lucide-react'
import { istToday } from '../../domain/days'
import { tw } from '../styles/classes'
import { Popup } from './Popup'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const utc = (day: string) => new Date(`${day}T00:00:00Z`)
const iso = (date: Date) => date.toISOString().slice(0, 10)
const addDays = (day: string, count: number) => iso(new Date(utc(day).getTime() + count * 86_400_000))
const addMonths = (month: string, count: number) => { const date = utc(`${month}-01`); date.setUTCMonth(date.getUTCMonth() + count); return iso(date).slice(0, 7) }
const isDay = (value: string) => /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(utc(value).getTime())
const longDay = (day: string) => utc(day).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const QUICK = [['Tomorrow', 1], ['In 3 days', 3], ['In a week', 7]] as const

/** Writes into the field as if it was typed, so its own change event and checks run. */
function fill(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

/** One month with quick choices. Arrows move by day and week, PageUp and PageDown by month, Enter chooses. */
function Calendar({ value, min, max, onPick }: { value: string; min?: string; max?: string; onPick: (day: string) => void }) {
  const today = istToday()
  const allowed = (day: string) => (!min || day >= min) && (!max || day <= max)
  const inside = (day: string) => min && day < min ? min : max && day > max ? max : day
  const [day, setDay] = useState(() => inside(isDay(value) ? value : today))
  const grid = useRef<HTMLDivElement>(null)
  const month = day.slice(0, 7), [year, at] = month.split('-').map(Number)
  const lead = (utc(`${month}-01`).getUTCDay() + 6) % 7
  const count = new Date(Date.UTC(year, at, 0)).getUTCDate()
  // The day in use keeps the focus while months change; the arrows beside the month keep theirs.
  const moved = useRef(true)
  useEffect(() => { if (moved.current) grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true }) }, [day])
  const go = (next: string, focus = true) => { moved.current = focus; setDay(inside(next)) }
  const turn = (by: number, focus = false) => { const next = addMonths(month, by); go(`${next}-${String(Math.min(utc(day).getUTCDate(), new Date(Date.UTC(Number(next.slice(0, 4)), Number(next.slice(5)), 0)).getUTCDate())).padStart(2, '0')}`, focus) }
  const onKey = (event: KeyboardEvent) => {
    const by: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    if (event.key in by) { event.preventDefault(); go(addDays(day, by[event.key])) }
    else if (event.key === 'PageUp' || event.key === 'PageDown') { event.preventDefault(); turn(event.key === 'PageUp' ? -1 : 1, true) }
  }
  const quick = QUICK.filter(([, days]) => allowed(addDays(today, days)))
  const before = !min || `${month}-01` > min, after = !max || `${month}-${count}` < max
  return <div className="ui-cal">
    <div className="ui-cal-head"><b aria-live="polite">{MONTHS[at - 1]} {year}</b>
      <button type="button" className={tw('page-menu')} aria-label="Month before" disabled={!before} onClick={() => turn(-1)}><ChevronLeft size={17} aria-hidden="true" /></button>
      <button type="button" className={tw('page-menu')} aria-label="Month after" disabled={!after} onClick={() => turn(1)}><ChevronRight size={17} aria-hidden="true" /></button>
    </div>
    <div ref={grid} className="ui-cal-grid" role="group" aria-label={`${MONTHS[at - 1]} ${year}`} onKeyDown={onKey}>
      {WEEK.map((name) => <span key={name} aria-hidden="true">{name}</span>)}
      {Array.from({ length: count }, (_, index) => {
        const item = `${month}-${String(index + 1).padStart(2, '0')}`
        return <button key={item} type="button" style={index ? undefined : { gridColumnStart: lead + 1 }} aria-label={longDay(item)} aria-pressed={item === value} data-today={item === today || undefined}
          tabIndex={item === day ? 0 : -1} disabled={!allowed(item)} onClick={() => onPick(item)}>{index + 1}</button>
      })}
    </div>
    {quick.length > 0 && <div className="ui-cal-quick">{quick.map(([label, days]) => <button key={label} type="button" className={tw('button button-secondary')} onClick={() => onPick(addDays(today, days))}>{label}</button>)}</div>}
  </div>
}

const inDays = (day: string) => {
  const count = Math.round((utc(day).getTime() - utc(istToday()).getTime()) / 86_400_000)
  return count === 0 ? 'today' : count === 1 ? 'tomorrow' : count === -1 ? 'yesterday' : count > 0 ? `in ${count} days` : `${-count} days ago`
}

/** A date: typed as in any date field, or chosen in our calendar. It says how far away the day is. */
export function DateInput({ className, ref, onKeyDown, away = true, ...props }: Omit<ComponentProps<'input'>, 'type'> & { /** Shows "in 5 days". */ away?: boolean }) {
  const box = useRef<HTMLSpanElement>(null)
  const input = useRef<HTMLInputElement | null>(null)
  const [open, setOpen] = useState(false)
  const value = typeof props.value === 'string' ? props.value : ''
  const text = (edge: unknown) => edge === undefined ? undefined : String(edge)
  const start = () => { if (input.current && !input.current.matches(':disabled') && !input.current.readOnly) setOpen(true) }
  const close = () => { setOpen(false); input.current?.focus() }
  return <span ref={box} className="ui-date" data-open={open || undefined}>
    <input {...props} type="date" className={className} ref={(node) => { input.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node }}
      onKeyDown={(event) => { onKeyDown?.(event); if (!event.defaultPrevented && (event.key === ' ' || event.key === 'F4' || (event.altKey && event.key === 'ArrowDown'))) { event.preventDefault(); start() } }} />
    {away && isDay(value) && <small aria-hidden="true">{inDays(value)}</small>}
    <button type="button" aria-label="Open calendar" title="Open calendar" aria-expanded={open} disabled={props.disabled || props.readOnly} onClick={(event) => { event.preventDefault(); open ? close() : start() }}><CalendarDays size={16} aria-hidden="true" /></button>
    {open && <Popup anchor={box.current} width="fit" role="dialog" aria-label="Choose a date" onClose={() => setOpen(false)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); close() } }}>
      <Calendar value={value} min={text(props.min)} max={text(props.max)} onPick={(day) => { fill(input.current!, day); close() }} />
    </Popup>}
  </span>
}

const TIMES = Array.from({ length: 48 }, (_, index) => `${String(Math.floor(index / 2)).padStart(2, '0')}:${index % 2 ? '30' : '00'}`)

/** A time of day: typed, or chosen from the half hours. */
export function TimeInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type' | 'ref'>) {
  const box = useRef<HTMLSpanElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const value = typeof props.value === 'string' ? props.value : ''
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const near = list.current?.querySelector<HTMLElement>(`[data-time="${value.slice(0, 2) || '09'}:${Number(value.slice(3, 5)) >= 30 ? '30' : '00'}"]`)
    near?.scrollIntoView?.({ block: 'center' }); near?.focus({ preventScroll: true })
  }, [open])
  const close = () => { setOpen(false); input.current?.focus() }
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return }
    const by: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }
    if (!(event.key in by)) return
    event.preventDefault()
    const times = [...list.current!.querySelectorAll<HTMLElement>('button')]
    times[Math.max(0, Math.min(times.length - 1, times.indexOf(document.activeElement as HTMLElement) + by[event.key]))]?.focus()
  }
  return <span ref={box} className="ui-date">
    <input {...props} type="time" className={className} ref={input} />
    <button type="button" aria-label="Choose a time" title="Choose a time" aria-expanded={open} disabled={props.disabled} onClick={(event) => { event.preventDefault(); setOpen(!open) }}><Clock size={16} aria-hidden="true" /></button>
    {open && <Popup anchor={box.current} width="fit" role="dialog" aria-label="Choose a time" onClose={() => setOpen(false)} onKeyDown={onKey}>
      <div ref={list} className="ui-times">{TIMES.map((time) => <button key={time} type="button" data-time={time} aria-pressed={time === value} onClick={() => { fill(input.current!, time); close() }}>{time}</button>)}</div>
    </Popup>}
  </span>
}
