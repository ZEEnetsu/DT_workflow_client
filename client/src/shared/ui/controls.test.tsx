// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Checklist } from '../components/Dropdown'
import { Bar, Ring } from './Progress'
import { Button } from './Button'
import { DateInput } from './DateInput'
import { Field, PasswordInput, Quantity } from './Field'
import { FileField } from './File'
import { Select } from './Select'
import { Toast } from './Toast'
import { Window } from './Window'

let host: HTMLElement, root: Root
const render = (node: ReactNode) => act(async () => root.render(node))
const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
const byName = (name: string) => all('button').find((item) => item.getAttribute('aria-label') === name || item.textContent?.trim() === name) as HTMLButtonElement
const press = (element: Element, key: string, init: KeyboardEventInit = {}) => act(async () => { element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })) })
/** A real press: mouse down, then the click. */
const tap = (element: Element) => act(async () => { element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); (element as HTMLElement).click() })

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value() { /* jsdom */ } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers() })

describe('Select', () => {
  const options = (count: number) => Array.from({ length: count }, (_, index) => <option key={index} value={`v${index}`} data-note={`CODE-${index}`}>Vendor {index}</option>)
  function Picker({ count = 3, onChange = () => {} }: { count?: number; onChange?: (value: string) => void }) {
    const [value, setValue] = useState('v0')
    return <label><span>Vendor</span><Select value={value} onChange={(event) => { setValue(event.target.value); onChange(event.target.value) }}>{options(count)}<option value="off" disabled title="No email address">Beta</option></Select></label>
  }

  it('opens our own list, chooses with the keyboard and changes the real field', async () => {
    const onChange = vi.fn()
    await render(<Picker onChange={onChange} />)
    const select = find<HTMLSelectElement>('select')!
    select.focus()
    await press(select, 'ArrowDown')
    const list = find('[role="listbox"]')!
    expect(list.getAttribute('aria-label')).toBe('Vendor')
    await press(list, 'ArrowDown')
    await press(list, 'Enter')
    expect(onChange).toHaveBeenCalledWith('v1')
    expect(select.value).toBe('v1')
    expect(find('[role="listbox"]')).toBeNull()
    expect(document.activeElement).toBe(select)
  })

  it('closes on a second press and on Escape, without choosing', async () => {
    const onChange = vi.fn()
    await render(<Picker onChange={onChange} />)
    const box = find('.ui-select')!
    await tap(box)
    expect(find('[role="listbox"]')).not.toBeNull()
    await tap(box)
    expect(find('[role="listbox"]')).toBeNull()
    await tap(box)
    await press(find('[role="listbox"]')!, 'Escape')
    expect(find('[role="listbox"]')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('says why a choice is off and does not choose it', async () => {
    const onChange = vi.fn()
    await render(<Picker onChange={onChange} />)
    await tap(find('.ui-select')!)
    const off = all('[role="option"]').find((item) => item.textContent?.startsWith('Beta'))!
    expect(off.getAttribute('aria-disabled')).toBe('true')
    expect(off.textContent).toContain('No email address')
    await act(async () => off.click())
    expect(onChange).not.toHaveBeenCalled()
  })

  it('searches a long list by name and by the second line', async () => {
    await render(<Picker count={12} />)
    await tap(find('.ui-select')!)
    const search = find<HTMLInputElement>('input[role="combobox"]')!
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'code-11'); search.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(all('[role="option"]').map((item) => item.querySelector('span > span')?.textContent)).toEqual(['Vendor 11'])
    await press(search, 'Enter')
    expect(find<HTMLSelectElement>('select')!.value).toBe('v11')
  })
})

describe('DateInput', () => {
  function Day({ onChange }: { onChange: (value: string) => void }) {
    const [value, setValue] = useState('2026-12-20')
    return <DateInput aria-label="Due" min="2026-12-18" max="2027-01-31" value={value} onChange={(event) => { setValue(event.target.value); onChange(event.target.value) }} />
  }

  it('chooses a day in the calendar and leaves out days that are not allowed', async () => {
    const onChange = vi.fn()
    await render(<Day onChange={onChange} />)
    await tap(byName('Open calendar'))
    expect(find('[role="dialog"]')?.textContent).toContain('December 2026')
    const day = (number: string) => all('.ui-cal-grid button').find((item) => item.textContent === number) as HTMLButtonElement
    expect(day('17').disabled).toBe(true)
    expect(day('20').getAttribute('aria-pressed')).toBe('true')
    await press(day('20'), 'ArrowRight')
    expect(document.activeElement).toBe(day('21'))
    await act(async () => day('21').click())
    expect(onChange).toHaveBeenLastCalledWith('2026-12-21')
    expect(find('[role="dialog"]')).toBeNull()
  })
})

describe('Window', () => {
  it('names itself, sends with the form and closes on Escape only while nothing is being saved', async () => {
    const onClose = vi.fn(), onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
    const shown = (busy: boolean) => <Window id="add" title="Add part" line="Model MD-01" busy={busy} onClose={onClose} onSubmit={onSubmit} actions={<Button type="submit" kind="main">Add</Button>}><input aria-label="Part number" /></Window>
    await render(shown(false))
    const dialog = find<HTMLDialogElement>('dialog')!
    expect(dialog.open).toBe(true)
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Add part')
    await act(async () => byName('Add').click())
    expect(onSubmit).toHaveBeenCalledOnce()
    const escape = () => act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })) })
    await render(shown(true))
    await escape()
    expect(onClose).not.toHaveBeenCalled()
    await render(shown(false))
    await escape()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('gives the focus back to the button that opened it', async () => {
    function Page() {
      const [open, setOpen] = useState(false)
      return <><button type="button" onClick={() => setOpen(true)}>Open it</button>{open && <Window title="Sure?" question="todo" onClose={() => setOpen(false)} actions={<Button onClick={() => setOpen(false)}>No</Button>} />}</>
    }
    await render(<Page />)
    byName('Open it').focus()
    await act(async () => byName('Open it').click())
    byName('No').focus()
    await act(async () => byName('No').click())
    expect(find('dialog')).toBeNull()
    expect(document.activeElement).toBe(byName('Open it'))
  })

  it('keeps an open list on top: Escape closes the list, not the window', async () => {
    const onClose = vi.fn()
    await render(<Window title="Order" onClose={onClose}><Select aria-label="Vendor" defaultValue="a"><option value="a">A</option><option value="b">B</option></Select></Window>)
    await tap(find('.ui-select')!)
    const list = find('[role="listbox"]')!
    expect(list.closest('dialog')).toBe(find('dialog'))
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await act(async () => { list.dispatchEvent(escape) })
    expect(escape.defaultPrevented).toBe(true)
    expect(find('[role="listbox"]')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('Field', () => {
  it('links its hint and then its error to the control', async () => {
    await render(<Field label="Email" hint="For reminders" error={false}><input /></Field>)
    const line = () => document.getElementById(find('input')!.getAttribute('aria-describedby')!)
    expect(line()?.textContent).toBe('For reminders')
    expect(find('input')!.getAttribute('aria-invalid')).toBe('false')
    await render(<Field label="Email" hint="For reminders" error="Enter a valid address."><input /></Field>)
    expect(line()?.textContent).toBe('Enter a valid address.')
    expect(find('input')!.getAttribute('aria-invalid')).toBe('true')
  })

  it('steps a quantity within its limits', async () => {
    function Count() { const [value, setValue] = useState('1'); return <Quantity aria-label="Pieces" min={1} max={2} step={1} value={value} onChange={(event) => setValue(event.target.value)} /> }
    await render(<Count />)
    expect(byName('One less').disabled).toBe(true)
    await act(async () => byName('One more').click())
    expect(find<HTMLInputElement>('input')!.value).toBe('2')
    expect(byName('One more').disabled).toBe(true)
  })

  it('shows a password on request and never spell-checks it', async () => {
    await render(<PasswordInput aria-label="Password" />)
    const input = find<HTMLInputElement>('input')!
    expect([input.type, input.getAttribute('spellcheck')]).toEqual(['password', 'false'])
    await act(async () => byName('Show password').click())
    expect([input.type, byName('Hide password') !== undefined]).toEqual(['text', true])
  })
})

describe('Toast', () => {
  it('takes good news away after six seconds, but not under the mouse, and keeps a problem', async () => {
    vi.useFakeTimers()
    const gone = vi.fn()
    await render(<Toast signal="done" onClose={gone}>Saved</Toast>)
    const toast = find('.ui-toast')!
    await act(async () => { toast.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); vi.advanceTimersByTime(20_000) })
    expect(gone).not.toHaveBeenCalled()
    await act(async () => { toast.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); vi.advanceTimersByTime(6000) })
    expect(gone).toHaveBeenCalledOnce()
    const problem = vi.fn()
    await render(<Toast key="problem" signal="problem" onClose={problem}>Not saved</Toast>)
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(problem).not.toHaveBeenCalled()
    expect(find('.ui-toast')?.getAttribute('role')).toBe('alert')
  })
})

describe('File and progress', () => {
  it('takes a dropped file and names the chosen one', async () => {
    const onPick = vi.fn(), onClear = vi.fn(), file = new File(['x'], 'plate.pdf')
    await render(<FileField label="Drawing" type="PDF" accept=".pdf" onPick={onPick} onClear={onClear} error="Choose the drawing." />)
    expect(find('[role="alert"]')?.textContent).toBe('Choose the drawing.')
    const drop = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: { files: [file] } })
    await act(async () => { find('.ui-file')!.dispatchEvent(drop) })
    expect(onPick).toHaveBeenCalledWith(file)
    await render(<FileField label="Drawing" type="PDF" accept=".pdf" file={file} onPick={onPick} onClear={onClear} />)
    expect(find('.ui-file')?.textContent).toContain('plate.pdf')
    await act(async () => byName('Remove PDF file').click())
    expect(onClear).toHaveBeenCalledOnce()
  })

  it('says in words what a bar and a ring show', async () => {
    await render(<><Bar label="5069" total={10} legend parts={[{ key: 'ok', label: 'OK', count: 6, signal: 'done' }, { key: 'rework', label: 'Rework', count: 0, signal: 'rework' }]} /><Ring share={.6} label="6 of 10 pieces OK">60%</Ring></>)
    expect(all('[role="img"]').map((item) => item.getAttribute('aria-label'))).toEqual(['5069: OK 6', '6 of 10 pieces OK'])
    expect(all('.ui-bar i').map((item) => item.style.flexGrow)).toEqual(['6', '4'])
    expect(all('.ui-legend li').map((item) => item.textContent)).toEqual(['6OK'])
  })
})

describe('Checklist', () => {
  const options = [
    { value: 'A', label: 'Acme', locked: 'RFQ sent 22 Oct' },
    { value: 'B', label: 'Blueforge' },
    { value: 'C', label: 'Castor' },
    { value: 'D', label: 'Delta' },
  ]
  const options_ = () => all('[role="option"]')
  it('keeps locked choices, stops at the limit and applies the ticks in list order with Done', async () => {
    const done = vi.fn(), close = vi.fn()
    const anchor = document.createElement('button'); host.append(anchor)
    await render(<Checklist anchor={anchor} label="Vendors" noun="vendors" max={2} value={['A']} options={options} onDone={done} onClose={close} />)
    expect(find('[role="listbox"]')!.getAttribute('aria-multiselectable')).toBe('true')
    expect(options_()[0].getAttribute('aria-selected')).toBe('true')
    expect(options_()[0].getAttribute('aria-disabled')).toBe('true')
    expect(options_()[0].textContent).toContain('RFQ sent 22 Oct')
    await tap(options_()[0])
    expect(options_()[0].getAttribute('aria-selected')).toBe('true')
    await tap(options_()[2])
    expect(find('.ui-pop-foot')!.textContent).toContain('2 of 2 chosen')
    expect(options_()[1].getAttribute('aria-disabled')).toBe('true')
    expect(options_()[1].textContent).toContain('Up to 2 vendors')
    await tap(byName('Done'))
    expect(done).toHaveBeenCalledWith(['A', 'C'])
    expect(close).not.toHaveBeenCalled()
  })
  it('ticks with Space, applies with Enter and cancels with Escape', async () => {
    const done = vi.fn(), close = vi.fn()
    const anchor = document.createElement('button'); host.append(anchor)
    await render(<Checklist anchor={anchor} label="Vendors" max={5} value={[]} options={options.slice(1)} onDone={done} onClose={close} />)
    const list = find('[role="listbox"]')!
    await press(list, 'ArrowDown')
    await press(list, ' ')
    expect(options_()[1].getAttribute('aria-selected')).toBe('true')
    await press(list, 'Enter')
    expect(done).toHaveBeenCalledWith(['C'])
    await press(list, 'Escape')
    expect(close).toHaveBeenCalledOnce()
  })
})
