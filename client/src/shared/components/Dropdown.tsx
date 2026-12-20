import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Check, Search } from 'lucide-react'
import { Popup } from '../ui/Popup'

export interface DropdownOption {
  value: string
  label: string
  /** A quiet second line, or the reason when the option can't be chosen. */
  note?: string
  group?: string
  disabled?: boolean
}

/** Longer lists get a search line. */
const SEARCH_FROM = 9

function Hit({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1
  return at < 0 ? <>{text}</> : <>{text.slice(0, at)}<mark>{text.slice(at, at + query.length)}</mark>{text.slice(at + query.length)}</>
}

/**
 * The list of every picker: below a field, a button or a sheet cell.
 * Keyboard: arrows, Home/End, Enter/Space to pick, Esc/Tab to close. Letters search a long list and jump in a short one.
 */
export function DropdownMenu({ anchor, options, value, label, note, search = options.length >= SEARCH_FROM, width = 190, anchorCloses = true, onSelect, onClose, renderOption }: {
  anchor: HTMLElement | null
  options: DropdownOption[]
  value: string
  label: string
  /** A short line above the options, e.g. how many cells the choice fills. */
  note?: string
  search?: boolean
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
  const [query, setQuery] = useState('')
  const text = query.trim()
  const shown = useMemo(() => text ? options.filter((option) => `${option.label} ${option.note ?? ''}`.toLowerCase().includes(text.toLowerCase())) : options, [options, text])
  const [highlight, setHighlight] = useState(() => Math.max(0, options.findIndex((option) => option.value === value)))

  useEffect(() => { (search ? input : list).current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${highlight}"]`)?.scrollIntoView?.({ block: 'nearest' }) }, [highlight, shown])

  const pick = (option?: DropdownOption) => { if (option && !option.disabled) onSelect(option.value) }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = shown.length - 1, typing = event.target === input.current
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
    {search && <label className="ui-pop-search"><Search size={15} aria-hidden="true" />
      <input ref={input} role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={active} aria-label={`Search ${label.toLowerCase()}`} placeholder="Search" autoComplete="off" value={query}
        onChange={(event) => { setQuery(event.target.value); setHighlight(0) }} /></label>}
    <div ref={list} id={`${id}-list`} className="ui-pop-list" role="listbox" aria-label={label} tabIndex={-1} aria-activedescendant={search ? undefined : active}>
      {note && <p className="ui-pop-note">{note}</p>}
      {shown.map((option, index) => {
        const selected = option.value === value
        return <div key={option.value} role="none">
          {option.group && option.group !== shown[index - 1]?.group && <p className="ui-pop-group">{option.group}</p>}
          <div id={`${id}-${index}`} data-index={index} role="option" aria-selected={selected} aria-disabled={option.disabled || undefined} data-on={index === highlight || undefined} className="ui-opt"
            onMouseEnter={() => setHighlight(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}>
            <span className="ui-opt-text"><span>{renderOption ? renderOption(option.value) : <Hit text={option.label} query={text} />}</span>{option.note && <small>{option.note}</small>}</span>
            {selected && <Check size={15} aria-hidden="true" />}
          </div>
        </div>
      })}
      {!shown.length && <p className="ui-pop-none">Nothing matches “{text}”.</p>}
    </div>
  </Popup>
}
