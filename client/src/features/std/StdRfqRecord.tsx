import { useState, type FormEvent } from 'react'
import { dayLabel } from '../../domain/days'
import { emailIssue } from '../../domain/input-rules'
import { Button } from '../../shared/ui/Button'
import { Check } from '../../shared/ui/Choice'
import { DateInput } from '../../shared/ui/DateInput'
import { Field, FieldError } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Select } from '../../shared/ui/Select'
import { Group, Window } from '../../shared/ui/Window'
import { stdAction, type StdLine, type StdView } from './std-api'
import { actualDateIssue, todayIndia } from './StdOfflineEdit'
import type { PurchaseAction } from './StdPurchase'
import { NO_HARDWARE, hasHardware, stdPickable } from './std-quotes'
import { stdPartLines } from './StdPartCell'

const NEW = 'new'

/** Parts that can take an RFQ: approved, not cancelled and without a purchase order. */
export const recordable = (line: StdLine) => line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt

/**
 * One RFQ made off-system (by phone, in person or another mailbox) for several parts at once: the vendor, the day it
 * was asked and the parts. No email is sent; the prices then go in each part's details.
 */
export function StdRfqRecord({ data, lines, act, onClose }: { data: StdView; lines: StdLine[]; act: PurchaseAction; onClose: () => void }) {
  const [vendorCode, setVendorCode] = useState('')
  const [vendor, setVendor] = useState({ name: '', email: '', phone: '', note: '' })
  const [date, setDate] = useState(todayIndia())
  const [picked, setPicked] = useState<string[]>([])
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const fresh = vendorCode === NEW
  const vendorName = fresh ? vendor.name.trim() : data.vendors.find((item) => item.code === vendorCode)?.name ?? ''
  // Why a part can't take this vendor's RFQ, or null.
  const why = (line: StdLine) => {
    if (vendorCode && !fresh && line.rfqSentTo?.[vendorCode]) return 'This vendor already has the RFQ'
    const codes = line.rfqVendorCodes ?? []
    if (codes.length >= 5 && !(vendorCode && codes.includes(vendorCode))) return 'Already five vendors'
    return null
  }
  const open = lines.filter((line) => !why(line))
  const chosen = open.filter((line) => picked.includes(line.id))
  const issues = {
    vendor: !vendorCode ? 'Choose the vendor, or New vendor.' : fresh && !vendor.name.trim() ? 'Enter the vendor name.' : undefined,
    email: fresh && vendor.email.trim() ? emailIssue(vendor.email.trim()) : undefined,
    date: date ? actualDateIssue(date, 'Request date') : 'Enter the day the RFQ was made.',
    parts: chosen.length ? undefined : 'Choose at least one part.',
  }
  const invalid = Object.values(issues).some(Boolean)
  const all = open.length > 0 && chosen.length === open.length

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true); setError('')
    if (invalid || busy) return
    setBusy(true)
    try {
      const who = fresh ? { vendor: { name: vendor.name.trim(), email: vendor.email.trim(), phone: vendor.phone.trim(), note: vendor.note.trim() } } : { vendorCode }
      await act(() => stdAction(`orders/${encodeURIComponent(data.order.code)}/rfqs/record`, 'POST', { ...who, requestedDate: date, rows: chosen.map((line) => ({ id: line.id, revision: line.revision })) }),
        `Off-system RFQ recorded for ${chosen.length} part${chosen.length === 1 ? '' : 's'}.`)
      onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not record the RFQ.') }
    finally { setBusy(false) }
  }

  return <Window id="std-rfq-record" title="Record off-system RFQ" line="For RFQs made by phone, in person or from another mailbox. No email is sent." busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={<span>{vendorName || 'No vendor yet'} · {date && !issues.date ? dayLabel(date) : 'no date'} · {chosen.length} {chosen.length === 1 ? 'part' : 'parts'}</span>}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" busy={busy} busyLabel="Recording…" disabled={tried && invalid}>Record RFQ</Button></>}>
    <Group title="Vendor and day" columns={2}>
      <Field label="Vendor" hint={hasHardware(data.vendors) ? 'Hardware vendors, or a new one for this order' : NO_HARDWARE} error={tried ? issues.vendor : undefined}>
        <Select value={vendorCode} onChange={(event) => setVendorCode(event.target.value)}>
          <option value="">Choose vendor</option>
          {stdPickable(data.vendors, chosen).map((item) => <option key={item.code} value={item.code}>{item.name}{item.external ? ' · this order only' : ''}</option>)}
          <option value={NEW}>New vendor…</option>
        </Select>
      </Field>
      <Field label="Request date" hint="The day the vendor was asked; not in the future." error={tried || date ? issues.date : undefined}>
        <DateInput away={false} max={todayIndia()} value={date} onChange={(event) => setDate(event.target.value)} />
      </Field>
      {fresh && <>
        <Field label="Vendor name" className="ui-wide" hint="Kept as a vendor of this order." error={tried ? (vendor.name.trim() ? undefined : 'Enter the vendor name.') : undefined}>
          <input autoComplete="off" maxLength={250} value={vendor.name} onChange={(event) => setVendor((before) => ({ ...before, name: event.target.value }))} />
        </Field>
        <Field label="Email" optional error={issues.email}>
          <input type="email" inputMode="email" autoComplete="off" value={vendor.email} onChange={(event) => setVendor((before) => ({ ...before, email: event.target.value }))} />
        </Field>
        <Field label="Phone" optional>
          <input type="tel" inputMode="tel" autoComplete="off" maxLength={80} value={vendor.phone} onChange={(event) => setVendor((before) => ({ ...before, phone: event.target.value }))} />
        </Field>
        <Field label="Note or reference" optional className="ui-wide">
          <textarea rows={2} maxLength={1000} value={vendor.note} onChange={(event) => setVendor((before) => ({ ...before, note: event.target.value }))} />
        </Field>
      </>}
    </Group>
    <Group title="Parts" aside={`${chosen.length} of ${open.length} chosen`} line={lines.length ? undefined : 'No part can take an RFQ now: each one is ordered, cancelled or waiting for approval.'}>
      {open.length > 1 && <Check checked={all} onChange={() => setPicked(all ? [] : open.map((line) => line.id))}>Choose all {open.length} parts</Check>}
      <ul className="ui-pick-rows" aria-label="Parts for this RFQ">{lines.map((line) => {
        const reason = why(line)
        return <li key={line.id}><Check checked={!reason && picked.includes(line.id)} disabled={!!reason || busy}
          line={reason ?? [`Qty ${line.orderQty}`, stdPartLines(line.part).rest, line.sourcing === 'Direct' ? 'Direct order becomes RFQ' : `${(line.rfqVendorCodes ?? []).length} of 5 vendors`].filter(Boolean).join(' · ')}
          onChange={() => setPicked((before) => before.includes(line.id) ? before.filter((id) => id !== line.id) : [...before, line.id])}>
          <b>{stdPartLines(line.part).main}</b>
        </Check></li>
      })}</ul>
      {tried && lines.length > 0 && <FieldError>{issues.parts}</FieldError>}
    </Group>
    {error && <Message>{error}</Message>}
  </Window>
}
