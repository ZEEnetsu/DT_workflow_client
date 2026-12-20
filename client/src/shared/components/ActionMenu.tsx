import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { MoreVertical, type LucideIcon } from 'lucide-react'
import { tw } from '../styles/classes'

export interface ActionItem {
  label: string
  icon?: LucideIcon
  onSelect: () => void
  /** Destructive actions (Delete) are set apart and coloured. */
  danger?: boolean
  disabled?: boolean
}

const MENU_WIDTH = 216

/**
 * A row's actions behind one ⋮ button. The menu opens in a fixed layer so a table's scroll box never clips it,
 * below the button (above it when there is no room). ↑ ↓ Home End move between items, Enter chooses, Escape closes
 * and returns focus to the button; a click outside, a scroll or a resize closes it.
 */
export function ActionMenu({ label, items, icon: TriggerIcon = MoreVertical, look = 'table-action' }: { label: string; items: ActionItem[]; icon?: LucideIcon; /** Recipe of the button. */ look?: string }) {
  const [open, setOpen] = useState<false | 'first' | 'last'>(false)
  const [place, setPlace] = useState<{ top: number; left: number; up: boolean } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  const enabled = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])]
  const close = (focus = true) => { setOpen(false); setPlace(null); if (focus) button.current?.focus() }

  useLayoutEffect(() => {
    if (!open || !button.current) return
    const rect = button.current.getBoundingClientRect()
    const height = menu.current?.offsetHeight ?? items.length * 40 + 12
    const up = rect.bottom + 6 + height > window.innerHeight && rect.top - 6 - height > 0
    const left = Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8))
    setPlace({ top: up ? rect.top - 6 - height : rect.bottom + 6, left, up })
  }, [open, items.length])
  useEffect(() => {
    if (!open || !place) return
    const list = enabled()
    ;(open === 'last' ? list.at(-1) : list[0])?.focus()
  }, [open, place])
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => { const target = event.target as Node; if (!menu.current?.contains(target) && !button.current?.contains(target)) close(false) }
    // A scroll inside the menu keeps it open; any other scroll, or a resize (whose target is the window), closes it.
    const away = (event: Event) => { if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) close(false) }
    document.addEventListener('mousedown', outside)
    document.addEventListener('touchstart', outside)
    window.addEventListener('scroll', away, true)
    window.addEventListener('resize', away)
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('touchstart', outside); window.removeEventListener('scroll', away, true); window.removeEventListener('resize', away) }
  }, [open])

  const onTriggerKey = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(event.key === 'ArrowUp' ? 'last' : 'first') }
  }
  const onMenuKey = (event: ReactKeyboardEvent) => {
    const list = enabled(), index = list.indexOf(document.activeElement as HTMLButtonElement)
    const go = (next: number) => { event.preventDefault(); list[(next + list.length) % list.length]?.focus() }
    if (event.key === 'ArrowDown') go(index + 1)
    else if (event.key === 'ArrowUp') go(index - 1)
    else if (event.key === 'Home') go(0)
    else if (event.key === 'End') go(list.length - 1)
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
    else if (event.key === 'Tab') close(false)
  }
  const choose = (item: ActionItem) => { close(); item.onSelect() }
  const firstDanger = items.findIndex((item) => item.danger)

  return <>
    <button ref={button} type="button" className={tw(look)} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!open} aria-controls={open ? id : undefined}
      onClick={() => open ? close() : setOpen('first')} onKeyDown={onTriggerKey}><TriggerIcon size={look === 'head-menu' ? 14 : 16} aria-hidden="true" /></button>
    {open && createPortal(<div ref={menu} id={id} role="menu" aria-label={label} tabIndex={-1} onKeyDown={onMenuKey} data-up={place?.up ? '' : undefined}
      className={tw('action-menu')} style={{ top: place?.top ?? -9999, left: place?.left ?? -9999, width: MENU_WIDTH, visibility: place ? 'visible' : 'hidden' }}>
      {items.map((item, index) => {
        const Icon = item.icon
        return <div key={item.label} role="none">
          {index === firstDanger && index > 0 && <div role="separator" className="my-1 h-px bg-line" />}
          <button type="button" role="menuitem" tabIndex={-1} disabled={item.disabled} className={tw('action-menu-item')} data-danger={item.danger ? '' : undefined} onClick={() => choose(item)}>
            {Icon && <Icon size={15} aria-hidden="true" />}<span>{item.label}</span>
          </button>
        </div>
      })}
    </div>, document.body)}
  </>
}
