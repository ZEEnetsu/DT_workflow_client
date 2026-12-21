import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { I } from '../ui/icons'
import { Hit } from '../ui/Hit'
import { Popup } from '../ui/Popup'

export interface DropdownOption {
  value: string
  label: string
  /** A quiet second line, or the reason when the option can't be chosen. */
  note?: string
  group?: string
  disabled?: boolean
  /** A number in front of the name, as orders and models have one. */
  code?: string
  /** On the right: work waiting there, or a state worth knowing. */
  extra?: ReactNode
  /** Without a match for what the page is narrowed to. */
  dim?: boolean
}

/** Longer lists get a search line. */
const SEARCH_FROM = 9

/**
 * The list of every picker: below a field, a button or a sheet cell.
 * Keyboard: arrows, Home/End, Enter/Space to pick, Esc/Tab to close. Letters search a long list and jump in a short one.
 */
export function DropdownMenu({ anchor, options, find, value, label, note, search = options.length >= SEARCH_FROM, placeholder = 'Search', foot, width = 190, anchorCloses = true, onSelect, onClose, renderOption }: {
  anchor: HTMLElement | null
  options: DropdownOption[]
  /** The list's own search, e.g. also by what an option doesn't show. Default: name, number and note. */
  find?: (text: string) => DropdownOption[]
  value: string
  label: string
  /** A short line above the options, e.g. how many cells the choice fills. */
  note?: string
  search?: boolean
  placeholder?: string
  /** Below the list: how much of it there is, and where the rest stands. */
  foot?: (text: string) => ReactNode
  width?: number
  /** False when the anchor opens and closes the list itself. */
  anchorCloses?: boolean
  onSelect: (value: string) => void
  onClose: () => void
  renderOption?: (value: string) => ReactNode
}) {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const foots = useRef<HTMLElement>(null)
  const [query, setQuery] = useState('')
  const text = query.trim()
  const shown = useMemo(() => !text ? options : find ? find(text) : options.filter((option) => `${option.code ?? ''} ${option.label} ${option.note ?? ''}`.toLowerCase().includes(text.toLowerCase())), [options, text])
  const [highlight, setHighlight] = useState(() => Math.max(0, options.findIndex((option) => option.value === value)))

  useEffect(() => { (search ? input : list).current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${highlight}"]`)?.scrollIntoView?.({ block: 'nearest' }) }, [highlight, shown])

  const pick = (option?: DropdownOption) => { if (option && !option.disabled) onSelect(option.value) }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = shown.length - 1, typing = event.target === input.current
    const below = foots.current?.contains(event.target as Node)
    // Tab goes from the search to the line below the list, and from there it closes.
    if (foots.current && event.key === 'Tab' && !below && !event.shiftKey) { event.preventDefault(); foots.current.querySelector<HTMLElement>('a, button')?.focus(); return }
    if (below && event.key !== 'Escape' && event.key !== 'Tab') return
    const moves: Record<string, number> = { ArrowDown: Math.min(last, highlight + 1), ArrowUp: Math.max(0, highlight - 1), ...(typing ? {} : { Home: 0, End: last }) }
    if (event.key in moves) { event.preventDefault(); setHighlight(moves[event.key]); return }
    if (event.key === 'Enter' || (event.key === ' ' && !typing)) { event.preventDefault(); pick(shown[highlight]); return }
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose(); return }
    if (!typing && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
      const letter = event.key.toLowerCase()
      const order = [...shown.slice(highlight + 1), ...shown.slice(0, highlight + 1)]
      const match = order.find((option) => option.label.toLowerCase().startsWith(letter))
      if (match) setHighlight(shown.indexOf(match))
    }
  }

  const active = shown[highlight] ? `${id}-${highlight}` : undefined
  return <Popup anchor={anchor} width={width} anchorCloses={anchorCloses} onClose={onClose} onKeyDown={onKeyDown}>
    {search && <label className="ui-pop-search"><I.search size={15} aria-hidden="true" />
      <input ref={input} role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={active} aria-label={`Search ${label.toLowerCase()}`} placeholder={placeholder} autoComplete="off" value={query}
        onChange={(event) => { setQuery(event.target.value); setHighlight(0) }} /></label>}
    <div ref={list} id={`${id}-list`} className="ui-pop-list" role="listbox" aria-label={label} tabIndex={-1} aria-activedescendant={search ? undefined : active}>
      {note && <p className="ui-pop-note">{note}</p>}
      {shown.map((option, index) => {
        const selected = option.value === value
        return <div key={option.value} role="none">
          {option.group && option.group !== shown[index - 1]?.group && <p className="ui-pop-group">{option.group}</p>}
          <div id={`${id}-${index}`} data-index={index} role="option" aria-selected={selected} aria-disabled={option.disabled || undefined} data-on={index === highlight || undefined} data-dim={option.dim || undefined} className="ui-opt"
            onMouseEnter={() => setHighlight(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}>
            <span className="ui-opt-text"><span>{option.code && <b><Hit text={option.code} query={text} /></b>}{renderOption ? renderOption(option.value) : <Hit text={option.label} query={text} />}</span>{option.note && <small>{option.note}</small>}</span>{option.extra}
            {selected && <I.check size={15} aria-hidden="true" />}
          </div>
        </div>
      })}
      {!shown.length && <p className="ui-pop-none">Nothing matches “{text}”.</p>}
    </div>
    {foot && <footer ref={foots} className="ui-pop-foot">{foot(text)}</footer>}
  </Popup>
}

export interface ChecklistOption extends DropdownOption {
  /** Why this choice stays ticked: it can't be taken away here (e.g. "RFQ sent 22 Oct"). */
  locked?: string
}

/**
 * A list of several choices, ticked one by one and applied with Done: below a field, a button or a sheet cell, and
 * from the bottom on a phone. Locked choices stay ticked with their reason; past `max`, the rest wait.
 * Keyboard: arrows, Home/End, Space ticks, Enter applies, Esc cancels. Letters search a long list.
 */
export function Checklist({ anchor, options, value, max, label, note, noun = 'choices', search = options.length >= SEARCH_FROM, placeholder = 'Search', width = 260, anchorCloses = true, onDone, onClose, renderOption }: {
  anchor: HTMLElement | null
  options: ChecklistOption[]
  value: string[]
  max: number
  label: string
  /** A short line above the options, e.g. how many cells the choice fills. */
  note?: string
  /** What is chosen, for the limit line: "Up to 5 vendors". */
  noun?: string
  search?: boolean
  placeholder?: string
  width?: number
  anchorCloses?: boolean
  onDone: (values: string[]) => void
  onClose: () => void
  renderOption?: (value: string) => ReactNode
}) {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState(() => [...new Set([...value, ...options.filter((option) => option.locked).map((option) => option.value)])])
  const text = query.trim()
  const shown = useMemo(() => !text ? options : options.filter((option) => `${option.code ?? ''} ${option.label} ${option.note ?? ''}`.toLowerCase().includes(text.toLowerCase())), [options, text])
  const [highlight, setHighlight] = useState(0)
  const full = chosen.length >= max
  const blocked = (option: ChecklistOption) => !!option.locked || option.disabled || (full && !chosen.includes(option.value))

  useEffect(() => { (search ? input : list).current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${highlight}"]`)?.scrollIntoView?.({ block: 'nearest' }) }, [highlight, shown])

  const toggle = (option?: ChecklistOption) => {
    if (!option || blocked(option)) return
    setChosen((before) => before.includes(option.value) ? before.filter((item) => item !== option.value) : [...before, option.value])
  }
  // Applied in the list's order, so the same choice always reads the same.
  const done = () => onDone([...options.map((option) => option.value).filter((item) => chosen.includes(item)), ...chosen.filter((item) => !options.some((option) => option.value === item))])
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = shown.length - 1, typing = event.target === input.current
    if ((event.target as HTMLElement).closest?.('footer') && event.key !== 'Escape') return
    const moves: Record<string, number> = { ArrowDown: Math.min(last, highlight + 1), ArrowUp: Math.max(0, highlight - 1), ...(typing ? {} : { Home: 0, End: last }) }
    if (event.key in moves) { event.preventDefault(); setHighlight(moves[event.key]); return }
    if (event.key === ' ' && !typing) { event.preventDefault(); toggle(shown[highlight]); return }
    if (event.key === 'Enter') { event.preventDefault(); done(); return }
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
    if (!typing && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
      const letter = event.key.toLowerCase()
      const order = [...shown.slice(highlight + 1), ...shown.slice(0, highlight + 1)]
      const match = order.find((option) => option.label.toLowerCase().startsWith(letter))
      if (match) setHighlight(shown.indexOf(match))
    }
  }

  const active = shown[highlight] ? `${id}-${highlight}` : undefined
  return <Popup anchor={anchor} width={width} anchorCloses={anchorCloses} onClose={onClose} onKeyDown={onKeyDown} className="ui-checklist">
    {search && <label className="ui-pop-search"><I.search size={15} aria-hidden="true" />
      <input ref={input} role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={active} aria-label={`Search ${label.toLowerCase()}`} placeholder={placeholder} autoComplete="off" value={query}
        onChange={(event) => { setQuery(event.target.value); setHighlight(0) }} /></label>}
    <div ref={list} id={`${id}-list`} className="ui-pop-list" role="listbox" aria-multiselectable="true" aria-label={label} tabIndex={-1} aria-activedescendant={search ? undefined : active}>
      {note && <p className="ui-pop-note">{note}</p>}
      {shown.map((option, index) => {
        const ticked = chosen.includes(option.value)
        const off = blocked(option)
        const line = option.locked ?? (off && !option.disabled ? `Up to ${max} ${noun}` : option.note)
        return <div key={option.value} role="none">
          {option.group && option.group !== shown[index - 1]?.group && <p className="ui-pop-group">{option.group}</p>}
          <div id={`${id}-${index}`} data-index={index} role="option" aria-selected={ticked} aria-disabled={off || undefined} data-on={index === highlight || undefined} className="ui-opt"
            onMouseEnter={() => setHighlight(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => toggle(option)}>
            <input type="checkbox" tabIndex={-1} aria-hidden="true" readOnly checked={ticked} disabled={off} />
            <span className="ui-opt-text"><span>{option.code && <b><Hit text={option.code} query={text} /></b>}{renderOption ? renderOption(option.value) : <Hit text={option.label} query={text} />}</span>{line && <small>{line}</small>}</span>{option.extra}
          </div>
        </div>
      })}
      {!shown.length && <p className="ui-pop-none">Nothing matches “{text}”.</p>}
    </div>
    <footer className="ui-pop-foot">
      <span aria-live="polite">{chosen.length} of {max} chosen</span>
      <span className="ui-pop-acts">
        <button type="button" className="ui-btn-text" onClick={onClose}>Cancel</button>
        <button type="button" className="ui-btn-text" data-main onClick={done}>Done</button>
      </span>
    </footer>
  </Popup>
}
