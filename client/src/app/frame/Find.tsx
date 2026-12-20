import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { I, type IconType } from '../../shared/ui/icons'
import { useModal } from '../../shared/components/Dialog'
import { Hit } from '../../shared/ui/Hit'

export interface Finding {
  key: string
  label: string
  /** Quiet, below the name; the search reads it too. */
  line?: string
  icon: IconType
  /** Work waiting there, as in the menu. */
  count?: number
  go: () => void
}
export interface FindGroup {
  label: string
  items: readonly Finding[]
  /** How many are listed at once, and before anything is typed. */
  most?: number
  atFirst?: number
  /** The line shows only once something is typed. */
  brief?: boolean
}

/** What matches, in the order of the groups. Every word has to be in the name or the line. */
export function findIn(groups: readonly FindGroup[], query: string): FindGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return groups.map((group) => {
    const hits = group.items.filter((item) => { const text = `${item.label} ${item.line ?? ''}`.toLowerCase(); return words.every((word) => text.includes(word)) })
    const first = (item: Finding) => words.length && item.label.toLowerCase().startsWith(words[0]) ? 0 : 1
    return { ...group, items: [...hits].sort((a, b) => first(a) - first(b)).slice(0, words.length ? group.most ?? 6 : group.atFirst ?? group.items.length) }
  }).filter((group) => group.items.length)
}

/** Find a page, an order, a part or a vendor by typing. Arrow keys move, Enter opens, Escape closes. */
export function FindWindow({ groups, busy, missing, onClose }: {
  groups: readonly FindGroup[]
  /** More is still on its way. */
  busy?: boolean
  /** What could not be loaded, e.g. "vendors". */
  missing?: readonly string[]
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const modal = useModal(onClose, false, input)
  const typed = !!query.trim()
  const shown = findIn(groups, query)
  const items = shown.flatMap((group) => group.items)
  const current = Math.min(at, Math.max(0, items.length - 1))
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }) }, [current, query])
  const choose = (item?: Finding) => { if (!item) return; onClose(); item.go() }
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step && items.length) { event.preventDefault(); setAt((current + step + items.length) % items.length) }
    if (event.key === 'Enter') { event.preventDefault(); choose(items[current]) }
  }
  return <dialog {...modal} aria-modal="true" aria-label="Find" className="fr-find" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="fr-find-in">
      <label><I.search size={18} aria-hidden="true" /><input ref={input} role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={items.length ? `${id}-${current}` : undefined} autoComplete="off" spellCheck={false}
        placeholder="Find a page, part, order or vendor" aria-label="Find a page, part, order or vendor" value={query} onChange={(event) => { setQuery(event.target.value); setAt(0) }} onKeyDown={onKeyDown} /></label>
      <div ref={list} id={`${id}-list`} role="listbox" aria-label="Found" className="ui-pop-list">
        {shown.map((group) => <div key={group.label} role="group" aria-label={group.label}>
          <p className="ui-pop-group" aria-hidden="true">{group.label}</p>
          {group.items.map((item) => {
            const index = items.indexOf(item), Icon = item.icon
            return <div key={item.key} id={`${id}-${index}`} role="option" aria-selected={index === current} data-on={index === current || undefined} className="ui-opt" onPointerMove={() => { if (index !== current) setAt(index) }} onClick={() => choose(item)}>
              <Icon size={16} aria-hidden="true" /><span className="ui-opt-text"><span><Hit text={item.label} query={query.trim()} /></span>{item.line && (typed || !group.brief) && <small>{item.line}</small>}</span>{!!item.count && <b>{item.count}</b>}
            </div>
          })}
        </div>)}
        {!items.length && <p className="ui-pop-none" role="status">{busy ? 'Searching…' : `Nothing matches “${query.trim()}”.`}</p>}
      </div>
      {!!missing?.length && <p className="ui-pop-note" role="status">The {missing.join(' and ')} could not be loaded. Close this window and try again.</p>}
    </div>
  </dialog>
}
