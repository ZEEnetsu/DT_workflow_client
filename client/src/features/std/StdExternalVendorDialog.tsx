import { useState } from 'react'
import { emailIssue } from '../../domain/input-rules'
import { stdAction, type StdExternalVendor, type StdView } from './std-api'
import type { PurchaseAction } from './StdPurchase'
import { Select } from '../../shared/ui/Select'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Affix, Field } from '../../shared/ui/Field'
import { daysIssue, daysTyping, MAX_TRANSIT_DAYS } from './std-lead'
import { Message } from '../../shared/ui/Message'

export function StdExternalVendorDialog({ data, act, onClose }: { data: StdView; act: PurchaseAction; onClose: () => void }) {
  const external = data.vendors.filter((vendor): vendor is StdExternalVendor => vendor.external === true)
  const [code, setCode] = useState('')
  const current = external.find((vendor) => vendor.code === code)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')
  const [transit, setTransit] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const choose = (value: string) => {
    const vendor = external.find((item) => item.code === value)
    setCode(value); setName(vendor?.name ?? ''); setEmail(vendor?.email ?? ''); setPhone(vendor?.phone ?? ''); setNote(vendor?.note ?? ''); setTransit(vendor?.transitDays === undefined ? '' : String(vendor.transitDays)); setError(''); setNameTouched(false)
  }
  const transitProblem = daysIssue(transit, 'Transit days', MAX_TRANSIT_DAYS)
  const valid = !!name.trim() && (!email.trim() || !emailIssue(email.trim())) && !transitProblem
  const save = async () => {
    if (!valid || busy) return
    setBusy(true); setError('')
    try {
      const fields = { name: name.trim(), email: email.trim(), phone: phone.trim(), note: note.trim(), ...(transit.trim() ? { transitDays: Number(transit) } : {}) }
      await act(() => current ? stdAction(`orders/${encodeURIComponent(data.order.code)}/external-vendors/${encodeURIComponent(code)}`, 'PATCH', { ...fields, revision: current.revision }) : stdAction(`orders/${encodeURIComponent(data.order.code)}/external-vendors`, 'POST', fields), current ? 'External vendor updated.' : 'External vendor added.')
      onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save vendor.') }
    finally { setBusy(false) }
  }
  return <Window id="external-vendor" title="External vendor" line="For this order only, not added to the vendor directory." busy={busy} onClose={onClose}
    summary={current && `Correcting ${current.name}`}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="main" disabled={!valid} busy={busy} busyLabel="Saving…" onClick={() => void save()}>{current ? 'Save correction' : 'Add vendor'}</Button></>}>
    <fieldset disabled={busy}>
      <Field label="Record"><Select value={code} onChange={(event) => choose(event.target.value)}><option value="">New external vendor</option>{external.map((vendor) => <option key={vendor.code} value={vendor.code}>{vendor.name}</option>)}</Select></Field>
      <Group label="Vendor details" columns={2}>
        <Field className="ui-wide" label="Vendor name" error={nameTouched && !name.trim() && 'Enter the vendor name.'}><input required value={name} maxLength={250} onBlur={() => setNameTouched(true)} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="Email" optional hint="Required only to send mail" error={!!email && !!emailIssue(email) && 'Enter a valid email address or leave it blank.'}><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
        <Field label="Phone" optional><input type="tel" value={phone} maxLength={80} onChange={(event) => setPhone(event.target.value)} /></Field>
        <Field label="Transit days to our plant" optional hint={transitProblem ? undefined : 'e.g. 4 from Pune. Fills each new quote from this vendor; any quote can change it.'} error={transitProblem}>
          <Affix after="days"><input inputMode="numeric" autoComplete="off" placeholder="e.g. 4" value={transit} aria-invalid={!!transitProblem} onChange={(event) => { if (daysTyping(event.target.value)) setTransit(event.target.value) }} /></Affix>
        </Field>
        <Field className="ui-wide" label="Note or reference" optional><textarea rows={3} value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} /></Field>
      </Group>
    </fieldset>
    {error && <Message>{error}</Message>}
  </Window>
}
