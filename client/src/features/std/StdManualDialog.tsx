import { useState } from 'react'
import { ClipboardCheck, X } from 'lucide-react'
import { emailIssue, moneyIssue } from '../../domain/input-rules'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'
import { stdAction, type StdLine, type StdView } from './std-api'
import type { PurchaseAction } from './StdPurchase'
import { stdDay } from './std-flow'
import { Select } from '../../shared/ui/Select'
import { DateInput } from '../../shared/ui/DateInput'

type Kind = 'RFQ' | 'ORDER'
export function StdManualDialog({ kind, lines, data, act, onClose, correcting }: { kind: Kind; lines: StdLine[]; data: StdView; act: PurchaseAction; onClose: () => void; correcting?: string }) {
  const line = lines[0]
  const quote = line?.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
  const [vendorCode, setVendorCode] = useState(correcting ?? (kind === 'ORDER' && lines.length === 1 ? line?.chosenVendorCode ?? '' : ''))
  const [newVendor, setNewVendor] = useState({ name: '', email: '', phone: '', note: '' })
  const [date, setDate] = useState(correcting ? kind === 'RFQ' ? stdDay(line.rfqSentTo?.[correcting]) ?? '' : stdDay(line.poSentAt) ?? '' : '')
  const [deliveryDate, setDeliveryDate] = useState(correcting && kind === 'ORDER' ? stdDay(line.expectedAt) ?? '' : '')
  const [reference, setReference] = useState(correcting && kind === 'ORDER' ? line.poNumber ?? '' : '')
  const [prices, setPrices] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((item) => [item.id, correcting && kind === 'ORDER' ? quote?.price ?? '' : ''])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [touched, setTouched] = useState({ vendor: false, date: false, delivery: false })
  const modal = useModal(onClose, busy)
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const vendor = data.vendors.find((item) => item.code === vendorCode)
  const vendorName = vendorCode ? vendor?.name : newVendor.name.trim()
  const vendorIssue = vendorCode ? !vendor : !newVendor.name.trim() || !!newVendor.email.trim() && !!emailIssue(newVendor.email.trim())
  const vendorChoice = vendorCode ? { vendorCode } : { vendor: { name: newVendor.name.trim(), email: newVendor.email.trim(), phone: newVendor.phone.trim(), note: newVendor.note.trim() } }
  const valid = !vendorIssue && !!date && date <= today && (kind === 'RFQ' || !!deliveryDate && deliveryDate >= date && lines.every((item) => !prices[item.id] || !moneyIssue(prices[item.id], { label: 'Unit price' })))
  const save = async () => {
    if (!valid || busy) return
    setBusy(true); setError('')
    try {
      if (correcting) {
        const path = kind === 'RFQ' ? `lines/${line.id}/manual-rfq/${encodeURIComponent(correcting)}` : `lines/${line.id}/manual-order`
        await act(() => stdAction(path, 'PATCH', kind === 'RFQ' ? { revision: line.revision, ...vendorChoice, requestedDate: date } : { revision: line.revision, ...vendorChoice, placedDate: date, deliveryDate, reference, price: prices[line.id] ?? '' }), `Off-system ${kind} corrected.`)
      } else {
        const path = `orders/${encodeURIComponent(data.order.code)}/${kind === 'RFQ' ? 'rfqs' : 'orders'}/record`
        const rows = lines.map((item) => ({ id: item.id, revision: item.revision, ...(kind === 'ORDER' ? { price: prices[item.id] ?? '' } : {}) }))
        await act(() => stdAction(path, 'POST', kind === 'RFQ' ? { ...vendorChoice, requestedDate: date, rows } : { ...vendorChoice, placedDate: date, deliveryDate, reference, rows }), `Off-system ${kind} recorded for ${lines.length} part${lines.length === 1 ? '' : 's'}.`)
      }
      onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not record event.') }
    finally { setBusy(false) }
  }
  return <dialog {...modal} aria-labelledby="manual-event-title" className={`${dialogClass} flex max-w-[760px] flex-col !overflow-hidden !p-0`}>
    <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line-soft bg-surface-soft px-5 py-5 sm:px-7"><div><p className="text-small font-bold text-accent-ink">Purchase / off-system record</p><h2 id="manual-event-title" className="mt-1 text-head font-bold">{correcting ? 'Correct' : 'Record'} {kind === 'RFQ' ? 'RFQ' : 'purchase order'}</h2><p className="mt-1 text-body text-muted">{lines.length} {lines.length === 1 ? 'part' : 'parts'} · No email will be sent</p></div><button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-7">
      <section className="grid gap-4 sm:grid-cols-2" aria-label="Event details">
        <div className="grid gap-3 sm:col-span-2">
          <label className="grid gap-1.5 text-small font-bold text-ink-soft">Vendor
            <Select className={fieldClass} value={vendorCode} onChange={(event) => { setVendorCode(event.target.value); setTouched((before) => ({ ...before, vendor: false })) }}>
              <option value="">Enter a vendor name</option>
              {data.vendors.map((item) => <option key={item.code} value={item.code}>{item.name}{item.external ? ' · external' : ''}</option>)}
            </Select>
          </label>
          {!vendorCode && <div className="grid gap-3 rounded-xl border border-line bg-surface-soft p-3 sm:grid-cols-2" aria-label="New vendor details">
            <label className="grid gap-1.5 text-small font-bold text-ink-soft sm:col-span-2">Vendor name *
              <input className={fieldClass} value={newVendor.name} maxLength={250} onBlur={() => setTouched((before) => ({ ...before, vendor: true }))} onChange={(event) => setNewVendor((before) => ({ ...before, name: event.target.value }))} aria-invalid={touched.vendor && !newVendor.name.trim()} />
              {touched.vendor && !newVendor.name.trim() && <small className="font-normal text-danger-ink">Enter the vendor name to keep with this order.</small>}
            </label>
            <label className="grid gap-1.5 text-small font-bold text-ink-soft">Email <span className="font-normal text-muted">Optional</span>
              <input className={fieldClass} type="email" value={newVendor.email} onChange={(event) => setNewVendor((before) => ({ ...before, email: event.target.value }))} aria-invalid={!!newVendor.email.trim() && !!emailIssue(newVendor.email.trim())} />
              {!!newVendor.email.trim() && !!emailIssue(newVendor.email.trim()) && <small className="font-normal text-danger-ink">{emailIssue(newVendor.email.trim())}</small>}
            </label>
            <label className="grid gap-1.5 text-small font-bold text-ink-soft">Phone <span className="font-normal text-muted">Optional</span>
              <input className={fieldClass} type="tel" value={newVendor.phone} maxLength={80} onChange={(event) => setNewVendor((before) => ({ ...before, phone: event.target.value }))} />
            </label>
            <label className="grid gap-1.5 text-small font-bold text-ink-soft sm:col-span-2">Note or reference <span className="font-normal text-muted">Optional</span>
              <textarea className={fieldClass} rows={2} value={newVendor.note} maxLength={1000} onChange={(event) => setNewVendor((before) => ({ ...before, note: event.target.value }))} />
            </label>
          </div>}
        </div>
        <label className="grid gap-1.5 text-small font-bold text-ink-soft">{kind === 'RFQ' ? 'Actual request date' : 'Actual placed date'} *<DateInput className={fieldClass} max={today} value={date} aria-invalid={touched.date && (!date || date > today)} onBlur={() => setTouched((before) => ({ ...before, date: true }))} onChange={(event) => setDate(event.target.value)} />{touched.date && (!date || date > today) && <small className="font-normal text-danger-ink">Enter the actual date, no later than today.</small>}</label>
        {kind === 'ORDER' && <><label className="grid gap-1.5 text-small font-bold text-ink-soft">Delivery date *<DateInput className={fieldClass} min={date} value={deliveryDate} aria-invalid={touched.delivery && (!deliveryDate || deliveryDate < date)} onBlur={() => setTouched((before) => ({ ...before, delivery: true }))} onChange={(event) => setDeliveryDate(event.target.value)} />{touched.delivery && (!deliveryDate || deliveryDate < date) && <small className="font-normal text-danger-ink">Enter a delivery date on or after the order date.</small>}</label><label className="grid gap-1.5 text-small font-bold text-ink-soft sm:col-span-2">External PO reference <span className="font-normal text-muted">Optional</span><input className={fieldClass} value={reference} maxLength={100} onChange={(event) => setReference(event.target.value)} /></label></>}
      </section>
      <section aria-label="Parts to record"><h3 className="text-body font-bold">Review parts and quantities</h3><div className="mt-2 max-h-56 space-y-2 overflow-y-auto">{lines.map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-soft p-3 text-body"><span><strong>{item.part.partNo}</strong><span className="ml-2 text-muted">{item.part.description || item.part.modelNo}</span><small className="block text-muted">Qty {item.orderQty}</small></span>{kind === 'ORDER' && <label className="grid gap-1 text-small font-bold text-ink-soft">Unit price ₹ <span className="font-normal text-muted">Optional</span><input className={`${fieldClass} w-32`} inputMode="decimal" value={prices[item.id] ?? ''} onChange={(event) => setPrices((before) => ({ ...before, [item.id]: event.target.value }))} aria-invalid={!!prices[item.id] && !!moneyIssue(prices[item.id], { label: 'Unit price' })} />{!!prices[item.id] && !!moneyIssue(prices[item.id], { label: 'Unit price' }) && <small className="font-normal text-danger-ink">{moneyIssue(prices[item.id], { label: 'Unit price' })}</small>}</label>}</div>)}</div></section>
      <section className="rounded-xl border border-accent-ink/30 bg-accent-soft/40 p-4 text-body" aria-label="Record review"><h3 className="font-bold text-ink">Record review</h3><p className="mt-1 text-ink-soft">{vendorName || 'Enter vendor name'} · {date || 'Choose actual date'}{kind === 'ORDER' ? ` · Delivery ${deliveryDate || 'not set'}${reference ? ` · Ref ${reference}` : ''}` : ''}</p><p className="mt-1 text-small text-muted">{lines.length} part{lines.length === 1 ? '' : 's'} · No system email will be sent.</p></section>
      {error && <p role="alert" className="text-body text-danger-ink">{error}</p>}
    </div>
    <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line-soft bg-surface-soft px-5 py-4 sm:px-7"><span className="flex items-center gap-2 text-small text-muted"><ClipboardCheck size={15} />Record only · {vendorName || 'Enter vendor name'}</span><div className="flex gap-2"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Back</button><button type="button" className={tw('button button-primary')} disabled={!valid || busy} onClick={() => void save()}>{busy ? 'Saving…' : correcting ? 'Save correction' : `Record ${kind === 'RFQ' ? 'RFQ' : 'PO'}`}</button></div></footer>
  </dialog>
}
