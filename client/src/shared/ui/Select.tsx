import { useRef, useState, type ComponentProps, type KeyboardEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import { DropdownMenu, type DropdownOption } from '../components/Dropdown'

const OPENS = new Set(['ArrowDown', 'ArrowUp', 'Enter', ' ', 'F4'])

/** The options as the list shows them. `data-note` is a second line; a disabled option's `title` says why. */
function readOptions(select: HTMLSelectElement): DropdownOption[] {
  return [...select.options].filter((option) => !option.hidden).map((option) => ({
    value: option.value, label: option.text, disabled: option.disabled,
    note: option.disabled && option.title ? option.title : option.dataset.note,
    group: option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.label : undefined,
  }))
}

/**
 * A choice from a list. It is written like a plain `select` with `option`s and keeps its labels, checks and change event;
 * only the list that opens is ours, with a search line when it is long.
 */
export function Select({ className, children, onKeyDown, ref, ...props }: ComponentProps<'select'>) {
  const box = useRef<HTMLSpanElement>(null)
  const select = useRef<HTMLSelectElement | null>(null)
  const [options, setOptions] = useState<DropdownOption[] | null>(null)
  const open = () => { const node = select.current; if (node && !node.matches(':disabled') && !options) setOptions(readOptions(node)) }
  const close = () => { setOptions(null); select.current?.focus() }
  const choose = (value: string) => {
    const node = select.current!
    close()
    if (node.value === value) return
    node.value = value
    node.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const onKey = (event: KeyboardEvent<HTMLSelectElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented || !OPENS.has(event.key) || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    open()
  }
  const label = () => props['aria-label'] ?? [...select.current?.labels ?? []].map((item) => item.querySelector('span')?.textContent ?? item.firstChild?.textContent ?? item.textContent)[0]?.trim() ?? 'Choices'
  // The press lands on the wrapper, so no browser opens its own list. A label around it would press the field again.
  return <span ref={box} className="ui-select" data-open={options ? '' : undefined} onClick={(event) => { event.preventDefault(); select.current?.focus(); if (options) close(); else open() }}>
    <select {...props} ref={(node) => { select.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node }} className={className} onKeyDown={onKey}>{children}</select>
    <ChevronDown size={16} aria-hidden="true" />
    {options && <DropdownMenu anchor={box.current} options={options} value={select.current?.value ?? ''} label={label()} anchorCloses={false} onSelect={choose} onClose={close} />}
  </span>
}
