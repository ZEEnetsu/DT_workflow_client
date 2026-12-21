import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { I, type IconType } from '../ui/icons'
import { tw } from '../styles/classes'
import { Popup } from '../ui/Popup'

export interface ActionItem {
  label: string
  icon?: IconType
  onSelect: () => void
  /** Destructive actions (Delete) are set apart and coloured. */
  danger?: boolean
  disabled?: boolean
  /** Why it can't be chosen now, shown below the action. */
  reason?: string
  /** A small heading above the first item of each group, e.g. Download. */
  group?: string
}

/**
 * Actions behind one ⋮ button. ↑ ↓ Home End move between items, Enter chooses, Escape closes and returns focus to
 * the button; a click outside closes it. An action that isn't possible stays visible with its reason.
 */
export function ActionMenu({ label, items, icon: TriggerIcon = I.moreV, look = 'table-action', text, width = 208 }: { label: string; items: ActionItem[]; icon?: IconType; /** Recipe of the button. */ look?: string; /** A grey button with this word instead of the dots. */ text?: string; width?: number }) {
  const [open, setOpen] = useState<false | 'first' | 'last'>(false)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  const enabled = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])]
  const close = (focus = true) => { setOpen(false); if (focus) button.current?.focus() }
  useEffect(() => {
    if (!open) return
    const list = enabled()
    ;(open === 'last' ? list.at(-1) : list[0])?.focus({ preventScroll: true })
  }, [open])
  useEffect(() => {
    if (!open) return
    const away = () => close(false)
    window.addEventListener('resize', away)
    return () => window.removeEventListener('resize', away)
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
    else if (event.key === 'Escape') { event.preventDefault(); close() }
    else if (event.key === 'Tab') close(false)
  }
  const choose = (item: ActionItem) => { close(); item.onSelect() }
  const firstDanger = items.findIndex((item) => item.danger)

  return <>
    <button ref={button} type="button" className={text ? `${tw('button button-secondary')} ui-btn` : tw(look)} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!open} aria-controls={open ? id : undefined}
      onClick={() => open ? close() : setOpen('first')} onKeyDown={onTriggerKey}>{text ? <>{text}<I.down size={16} aria-hidden="true" className="ui-btn-more" /></> : <TriggerIcon size={look === 'head-menu' ? 14 : 16} aria-hidden="true" />}</button>
    {open && <Popup anchor={button.current} align={text ? 'start' : 'end'} width={width} ref={menu} id={id} role="menu" aria-label={label} tabIndex={-1} onClose={() => close(false)} onKeyDown={onMenuKey}>
      <div className="ui-pop-list">{items.map((item, index) => {
        const Icon = item.icon
        return <div key={item.label} role="none">
          {index === firstDanger && index > 0 && <hr role="separator" />}
          {item.group !== items[index - 1]?.group && <>{index > 0 && <hr role="separator" />}{item.group && <p className="ui-pop-head" role="presentation">{item.group}</p>}</>}
          <button type="button" role="menuitem" tabIndex={-1} disabled={item.disabled} className="ui-opt" data-s={item.danger && !item.disabled ? 'problem' : undefined} onClick={() => choose(item)}>
            {Icon && <Icon size={16} aria-hidden="true" />}<span className="ui-opt-text"><span>{item.label}</span>{item.disabled && item.reason && <small>{item.reason}</small>}</span>
          </button>
        </div>
      })}</div>
    </Popup>}
  </>
}
