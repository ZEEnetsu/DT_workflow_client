// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultVendorFlow, seedParts, vendors } from '../../data/demo'
import type { Part } from '../../domain/types'
import { VendorSendReview, attachedLine, sendGroups, type SendTerms } from './VendorSendReview'

let host: HTMLDivElement
let root: Root
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal)
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
})

async function change(control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    if (control instanceof HTMLSelectElement) { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })) }
    else { Object.getOwnPropertyDescriptor(control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(control, value); control.dispatchEvent(new Event('input', { bubbles: true })) }
  })
}

async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!
  await act(async () => button.click())
}

async function render(parts: Part[]) {
  const confirm = vi.fn(async (_terms: SendTerms) => {})
  await act(async () => root.render(<VendorSendReview kind="rfq" groups={sendGroups('rfq', parts)} vendors={vendors} onClose={() => {}} onConfirm={confirm} />))
  return confirm
}

async function instructions() {
  for (const input of host.querySelectorAll<HTMLTextAreaElement>('textarea')) await change(input, 'Please quote against the attached drawing.')
}

describe('RFQ terms review', () => {
  it('shows one instruction and material choice for two vendors and sends identical terms to both', async () => {
    const part = seedParts().find((item) => item.id === 'mfg-03')!
    const confirm = await render([part])
    const material = host.querySelector('[aria-label="Raw material for RFQ parts"]')!
    expect(material.querySelectorAll('select')).toHaveLength(1)
    expect(host.querySelectorAll('textarea')).toHaveLength(1)
    expect(material.querySelector<HTMLSelectElement>('select')?.value).toBe('vendor')
    await change(material.querySelector('select')!, 'house')
    await change(material.querySelector<HTMLInputElement>('input[type="number"]')!, '10')
    await change(material.querySelectorAll('select')[1], 'kg')
    await change(material.querySelectorAll<HTMLInputElement>('input[type="number"]')[1], '0')
    await instructions()
    await click('Review email')
    expect(host.querySelector('h2')?.textContent).toBe('Review RFQ')
    expect(material.querySelectorAll('select')).toHaveLength(2)
    await click('Send RFQ')
    const terms = confirm.mock.calls[0][0]
    expect(terms['VEN-001'].instruction).toBe('Please quote against the attached drawing.')
    expect(terms['VEN-002'].instruction).toBe(terms['VEN-001'].instruction)
    expect(terms['VEN-001'].materials[part.id]).toEqual({ source: 'house', specification: part.material, quantity: 10, unit: 'kg', expectedReturn: 0 })
    expect(terms['VEN-002'].materials[part.id]).toEqual(terms['VEN-001'].materials[part.id])
  })

  it('keeps bulk choices independent and validates Denso Tech material once per part', async () => {
    const first = seedParts().find((item) => item.id === 'mfg-03')!
    const base = seedParts().find((item) => item.id === 'mfg-07')!
    const second: Part = { ...base, ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001', 'VEN-003'] } } }
    const confirm = await render([first, second])
    const material = host.querySelector('[aria-label="Raw material for RFQ parts"]')!
    expect(material.querySelectorAll('select')).toHaveLength(2)
    expect(host.querySelectorAll('textarea')).toHaveLength(1)
    const cards = material.querySelectorAll('section')
    await change(cards[0].querySelector('select')!, 'house')
    await click('Review email')
    expect(host.querySelector('textarea')?.getAttribute('aria-invalid')).toBe('true')
    expect(confirm).not.toHaveBeenCalled()
    await change(host.querySelector('textarea')!, Array(251).fill('word').join(' '))
    await click('Review email')
    expect(host.textContent).toContain('1 to 250 words for every vendor email')
    expect(confirm).not.toHaveBeenCalled()
    await instructions()
    await click('Review email')
    expect(host.textContent).toContain('enter material, quantity and unit')
    expect(confirm).not.toHaveBeenCalled()
    await change(cards[0].querySelector<HTMLInputElement>('input[type="number"]')!, '5')
    await change(cards[0].querySelectorAll('select')[1], 'pcs')
    await click('Review email')
    expect(host.textContent).toContain('enter an expected return from 0 to 5 pcs')
    await change(cards[0].querySelectorAll<HTMLInputElement>('input[type="number"]')[1], '0')
    await click('Review email')
    await click('Send RFQ')
    const terms = confirm.mock.calls[0][0]
    expect(Object.values(terms).map((value) => value.instruction)).toEqual(Array(3).fill('Please quote against the attached drawing.'))
    expect(terms['VEN-001'].materials[first.id]).toEqual(terms['VEN-002'].materials[first.id])
    expect(terms['VEN-001'].materials[second.id]).toEqual({ source: 'vendor' })
    expect(terms['VEN-003'].materials[second.id]).toEqual({ source: 'vendor' })
  })
})

describe('attached files line', () => {
  it('counts each drawing, STEP and DXF file once across a vendor\'s parts', () => {
    const [first, second] = seedParts()
    const file = (id: string, type: 'PDF' | 'STEP' | 'DXF') => ({ id, name: `${id}.${type.toLowerCase()}`, type, attachedAt: '' })
    expect(attachedLine([{ ...first, drawing: file('a', 'PDF'), step: file('b', 'STEP'), dxf: undefined }, { ...second, drawing: file('a', 'PDF'), step: undefined, dxf: file('c', 'DXF') }])).toBe('Attached: 3 files (PDF, STEP, DXF)')
    expect(attachedLine([{ ...first, drawing: file('a', 'PDF'), step: undefined, dxf: undefined }])).toBe('Attached: 1 file (PDF)')
    expect(attachedLine([{ ...first, drawing: undefined, step: undefined, dxf: undefined }])).toBe('No files attached')
  })
})
