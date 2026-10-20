import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, CircleCheck, Play, Search } from 'lucide-react'
import type { MachineSummary } from '../../domain/quality'
import type { QualityBoardPart } from '../../domain/types'
import { compareOrderKeys, modelCodeOf, orderLabel, orderNoLabel } from '../../domain/orders'
import { tw } from '../../shared/styles/classes'
import { PieceBar } from './PieceBar'

function Mark({ item, size }: { item: MachineSummary; size: 'sm' | 'lg' }) {
  const all = item.code === 'all'
  return <span className={tw(`q-mswitch-mark q-mswitch-mark-${size}`)} data-all={all}>{all ? 'ALL' : modelCodeOf(item.code)}</span>
}

function Option({ item, selected, match, onPick }: { item: MachineSummary; selected: boolean; match?: number; onPick: (code: string) => void }) {
  return <button type="button" data-option className={tw('q-mswitch-option')} aria-current={selected ? 'true' : undefined} data-dim={match === 0}
    title={item.code === 'all' ? undefined : `${orderLabel(item.code)} · ${item.name}`} onClick={() => onPick(item.code)}>
    <Mark item={item} size="sm" />
    <strong className={tw('q-mswitch-name')}>{item.name}{item.code !== 'all' && <span className="ml-1.5 font-bold text-muted">{orderNoLabel(item.code)}{item.company ? ` · ${item.company}` : ''}</span>}</strong>
    {match !== undefined
      ? <span className={tw('q-mswitch-match')} aria-label={`${match} matching ${match === 1 ? 'part' : 'parts'}`}>{match}</span>
      : item.toInspect > 0 ? <span className={tw('q-mswitch-hot')} aria-label={`${item.toInspect} to inspect`}><span className={tw('q-pulse')} aria-hidden="true" />{item.toInspect}</span> : <span aria-hidden="true" />}
    {selected ? <Check size={16} aria-hidden="true" /> : <span aria-hidden="true" />}
  </button>
}

/**
 * The one bar above the sheet: a searchable machine dropdown (machines with parts to inspect first, most
 * first; while the sheet is narrowed every machine shows how many parts match), the machine's pieces with
 * its OK share, and the way into the inspect queue.
 */
export function MachineSwitcher({ all, machines, selected, matches, next, waiting, onSelect, onStart }: {
  all: MachineSummary
  machines: MachineSummary[]
  selected: string
  /** Matching parts per machine while searching, filtering or on a queue tab. */
  matches?: Map<string, number>
  /** The first part of the inspect queue, and how many parts are in it. */
  next?: QualityBoardPart
  waiting: number
  onSelect: (code: string) => void
  onStart: () => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const current = machines.find((machine) => machine.code === selected) ?? all
  const text = query.trim().toLowerCase()
  const shown = machines.filter((machine) => !text || `${machine.code} ${orderLabel(machine.code)} ${machine.name} ${machine.company ?? ''}`.toLowerCase().includes(text))
  const busy = shown.filter((machine) => machine.toInspect > 0).sort((a, b) => b.toInspect - a.toInspect || compareOrderKeys(a.code, b.code))
  const rest = shown.filter((machine) => machine.toInspect === 0)
  const showAll = !text || 'all orders'.includes(text)
  const matchOf = (code: string) => matches ? code === 'all' ? [...matches.values()].reduce((sum, count) => sum + count, 0) : matches.get(code) ?? 0 : undefined

  const close = (focusTrigger: boolean) => { setOpen(false); setQuery(''); if (focusTrigger) trigger.current?.focus() }
  const pick = (code: string) => { onSelect(code); close(true) }

  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) close(false) }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])

  // ↓ from the search goes into the list, ↑/↓ move through it, Enter in the search takes the first machine.
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-option]')]
    const index = options.indexOf(event.target as HTMLButtonElement)
    const focus = (next: number) => { event.preventDefault(); if (next < 0) search.current?.focus(); else options[Math.min(next, options.length - 1)]?.focus() }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true) }
    else if (event.key === 'ArrowDown') focus(index + 1)
    else if (event.key === 'ArrowUp') focus(index - 1)
    else if (event.key === 'Enter' && event.target === search.current && options[0]) { event.preventDefault(); options[0].click() }
  }

  return <section className={tw('q-mbar')} aria-label="Order and inspection progress">
    <div className={tw('q-mswitch')} ref={root}>
      <button ref={trigger} type="button" className={tw('q-mswitch-trigger')} aria-haspopup="dialog" aria-expanded={open}
        aria-label={`Order: ${current.code === 'all' ? 'All orders' : `${orderLabel(current.code)} · ${current.name}`}. Change order`} onClick={() => open ? close(false) : setOpen(true)}>
        <Mark item={current} size="lg" />
        <span className={tw('q-mswitch-title')}><small>{current.code === 'all' ? 'ORDER' : `MODEL ${modelCodeOf(current.code)} · ORDER ${orderNoLabel(current.code)}`}</small><strong>{current.name}</strong></span>
        <ChevronDown size={18} aria-hidden="true" className={tw('q-mswitch-chevron')} />
      </button>
      {open && <div className={tw('q-mswitch-menu')} role="dialog" aria-label="Choose an order" onKeyDown={onMenuKey}>
        <label className={tw('machine-search')}><Search size={15} aria-hidden="true" /><input ref={search} autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search model, order or name" aria-label="Search orders" /></label>
        <div className={tw('q-mswitch-list')}>
          {showAll && <Option item={all} selected={selected === 'all'} match={matchOf('all')} onPick={pick} />}
          {busy.length > 0 && <><p className={tw('q-mswitch-section')}>Needs inspection</p>{busy.map((machine) => <Option key={machine.code} item={machine} selected={selected === machine.code} match={matchOf(machine.code)} onPick={pick} />)}</>}
          {rest.length > 0 && <><p className={tw('q-mswitch-section')}>{busy.length ? 'Other orders' : 'Orders'}</p>{rest.map((machine) => <Option key={machine.code} item={machine} selected={selected === machine.code} match={matchOf(machine.code)} onPick={pick} />)}</>}
          {!shown.length && !showAll && <p className={tw('machine-empty')}>No order matches “{query.trim()}”.</p>}
        </div>
      </div>}
    </div>
    <div className={tw('q-mbar-progress')}>
      <PieceBar totals={current.totals} size="group" label={current.name} />
      <span className={tw('q-mbar-pct')}><b>{current.percent}%</b>OK</span>
    </div>
    <button type="button" className={tw('q-start')} disabled={!next} title={next ? `Next: ${next.partNo} · ${next.partName}` : undefined} onClick={onStart}>
      {next ? <Play size={17} aria-hidden="true" /> : <CircleCheck size={17} aria-hidden="true" />}{next ? 'Start inspecting' : 'Nothing to inspect'}{waiting > 0 && <span>{waiting}</span>}
    </button>
  </section>
}
