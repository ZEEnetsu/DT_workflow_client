import { tw } from '../styles/classes'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'

export interface DropdownOption {
  value: string
  label: string
}

const GAP = 4
const EDGE = 8
const MAX_HEIGHT = 256

/**
 * Floating option list anchored to an element (a sheet cell or a button).
 * Keyboard: arrows, Home/End, Enter/Space to pick, Esc/Tab to close, letters jump to a match.
 */
export function DropdownMenu({ anchor, options, value, label, note, onSelect, onClose, renderOption }: {
  anchor: HTMLElement | null
  options: DropdownOption[]
  value: string
  label: string
  /** A short line above the options, e.g. how many cells the choice fills. */
  note?: string
  onSelect: (value: string) => void
  onClose: () => void
  renderOption?: (value: string) => ReactNode
}) {
  const menu = useRef<HTMLDivElement>(null)
  const [highlight, setHighlight] = useState(() => Math.max(0, options.findIndex((option) => option.value === value)))
  const [place, setPlace] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null)

  // Open below the anchor, or above it when there is more room there. Returns false once the anchor is off screen.
  const measure = () => {
    if (!anchor) return false
    const rect = anchor.getBoundingClientRect()
    if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) return false
    const width = Math.max(rect.width, 190)
    const left = Math.min(Math.max(EDGE, rect.left), window.innerWidth - width - EDGE)
    const below = window.innerHeight - rect.bottom - EDGE
    const needed = Math.min(MAX_HEIGHT, options.length * 34 + 10)
    setPlace(below >= needed || below >= rect.top - EDGE
      ? { left, width, top: rect.bottom + GAP }
      : { left, width, bottom: window.innerHeight - rect.top + GAP })
    return true
  }
  const opened = place !== null
  useLayoutEffect(() => { measure() }, [anchor, options.length])
  // Options never wrap, so a menu with long lines can be wider than its cell; keep it inside the window.
  useLayoutEffect(() => {
    const node = menu.current
    if (!node || !place) return
    const overflow = node.getBoundingClientRect().right - (window.innerWidth - EDGE)
    if (overflow > 0.5 && place.left > EDGE) setPlace({ ...place, left: Math.max(EDGE, place.left - overflow) })
  }, [place])

  useEffect(() => { if (opened) menu.current?.focus({ preventScroll: true }) }, [opened])

  // Scrolling the page or table moves the menu with its cell; it closes once the cell leaves the screen.
  useEffect(() => {
    const outside = (event: MouseEvent) => { if (!menu.current?.contains(event.target as Node)) onClose() }
    const follow = (event: Event) => { if (!menu.current?.contains(event.target as Node) && !measure()) onClose() }
    document.addEventListener('mousedown', outside)
    window.addEventListener('scroll', follow, true)
    window.addEventListener('resize', follow)
    return () => {
      document.removeEventListener('mousedown', outside)
      window.removeEventListener('scroll', follow, true)
      window.removeEventListener('resize', follow)
    }
  })

  useEffect(() => {
    menu.current?.querySelector<HTMLElement>(`[data-index="${highlight}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlight])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation()
    const last = options.length - 1
    const moves: Record<string, number> = { ArrowDown: Math.min(last, highlight + 1), ArrowUp: Math.max(0, highlight - 1), Home: 0, End: last }
    if (event.key in moves) { event.preventDefault(); setHighlight(moves[event.key]); return }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (options[highlight]) onSelect(options[highlight].value); return }
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose(); return }
    if (event.key.length === 1) {
      const letter = event.key.toLowerCase()
      const order = [...options.slice(highlight + 1), ...options.slice(0, highlight + 1)]
      const match = order.find((option) => option.label.toLowerCase().startsWith(letter))
      if (match) setHighlight(options.indexOf(match))
    }
  }

  if (!anchor || !place) return null
  // Portal events still bubble through React to the anchor's handlers, so mouse events stop at the menu.
  return createPortal(<div
    ref={menu}
    className={tw('dropdown-menu')}
    role="listbox"
    aria-label={label}
    tabIndex={-1}
    style={{ left: place.left, minWidth: place.width, top: place.top, bottom: place.bottom }}
    onKeyDown={onKeyDown}
    onMouseDown={(event) => event.stopPropagation()}
    onDoubleClick={(event) => event.stopPropagation()}
  >
    {note && <p className="px-2.5 pt-1 pb-1.5 text-small text-muted">{note}</p>}
    {options.map((option, index) => {
      const selected = option.value === value
      return <div
        key={option.value}
        data-index={index}
        role="option"
        aria-selected={selected}
        className={tw(`dropdown-option ${index === highlight ? 'dropdown-option-active' : ''} ${selected ? 'dropdown-option-selected' : ''}`)}
        onMouseEnter={() => setHighlight(index)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onSelect(option.value)}
      >
        <span>{renderOption ? renderOption(option.value) : option.label}</span>
        {selected && <Check size={14} aria-hidden="true" />}
      </div>
    })}
  </div>, document.body)
}
