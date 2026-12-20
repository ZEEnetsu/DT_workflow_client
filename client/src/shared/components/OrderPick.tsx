import { useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { DropdownMenu } from './Dropdown'

/**
 * The order or model a page works on, and the list to choose another one. In the header it is a number and a name;
 * `bar` is the larger one on a page, with a quiet line below the name.
 */
export function OrderPick({ code, name, line, says, title, look = 'top', foot, onSelect, ...list }: {
  code: string
  name?: string
  line?: string
  /** What a screen reader hears for the button. */
  says: string
  title?: string
  look?: 'top' | 'bar'
  foot?: (text: string, close: () => void) => ReactNode
  onSelect: (value: string) => void
} & Pick<ComponentProps<typeof DropdownMenu>, 'options' | 'find' | 'value' | 'label' | 'placeholder'>) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const close = () => { setOpen(false); button.current?.focus() }
  return <div className={look === 'top' ? 'fr-pick' : 'ui-order'}>
    <button ref={button} type="button" className={look === 'top' ? 'fr-pick-btn' : 'ui-order-btn'} title={title} aria-haspopup="listbox" aria-expanded={open} aria-label={says} onClick={() => open ? close() : setOpen(true)}>
      {look === 'top' ? <><b>{code}</b>{name && <span>{name}</span>}</> : <span><span><b>{code}</b>{name}</span>{line && <small>{line}</small>}</span>}
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <DropdownMenu {...list} anchor={button.current} search width={360} anchorCloses={false} foot={foot && ((text) => foot(text, () => setOpen(false)))} onClose={close} onSelect={(value) => { close(); onSelect(value) }} />}
  </div>
}
