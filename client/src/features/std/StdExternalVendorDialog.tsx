import { useState } from 'react'
import { Building2, X } from 'lucide-react'
import { emailIssue } from '../../domain/input-rules'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'
import { stdAction, type StdExternalVendor, type StdView } from './std-api'
import type { PurchaseAction } from './StdPurchase'

export function StdExternalVendorDialog({ data, act, onClose }: { data: StdView; act: PurchaseAction; onClose: () => void }) {
  const external = data.vendors.filter((vendor): vendor is StdExternalVendor => vendor.external === true)
  const [code, setCode] = useState('')
  const current = external.find((vendor) => vendor.code === code)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const modal = useModal(onClose, busy)
  const choose = (value: string) => {
    const vendor = external.find((item) => item.code === value)
    setCode(value); setName(vendor?.name ?? ''); setEmail(vendor?.email ?? ''); setPhone(vendor?.phone ?? ''); setNote(vendor?.note ?? ''); setError(''); setNameTouched(false)
  }
  const valid = !!name.trim() && (!email.trim() || !emailIssue(email.trim()))
  const save = async () => {
    if (!valid || busy) return
    setBusy(true); setError('')
    try {
      const fields = { name: name.trim(), email: email.trim(), phone: phone.trim(), note: note.trim() }
      await act(() => current ? stdAction(`orders/${encodeURIComponent(data.order.code)}/external-vendors/${encodeURIComponent(code)}`, 'PATCH', { ...fields, revision: current.revision }) : stdAction(`orders/${encodeURIComponent(data.order.code)}/external-vendors`, 'POST', fields), current ? 'External vendor updated.' : 'External vendor added.')
      onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save vendor.') }
    finally { setBusy(false) }
  }
  return <dialog {...modal} aria-labelledby="external-vendor-title" className={`${dialogClass} flex max-w-[620px] flex-col !overflow-hidden !p-0`}>
    <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line-soft bg-surface-soft px-5 py-5 sm:px-7"><div><p className="text-small font-bold text-accent-ink">Purchase / selected order</p><h2 id="external-vendor-title" className="mt-1 text-head font-bold">External vendor</h2><p className="mt-1 text-body text-muted">Keep this vendor on the current order without adding it to the directory.</p></div><button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-7">
      <label className="grid gap-1.5 text-small font-bold text-ink-soft">Record<select className={fieldClass} value={code} onChange={(event) => choose(event.target.value)}><option value="">New external vendor</option>{external.map((vendor) => <option key={vendor.code} value={vendor.code}>{vendor.name}</option>)}</select></label>
      <section className="grid gap-4 sm:grid-cols-2" aria-label="Vendor details"><label className="grid gap-1.5 text-small font-bold text-ink-soft sm:col-span-2">Vendor name *<input className={fieldClass} value={name} maxLength={250} onBlur={() => setNameTouched(true)} onChange={(event) => setName(event.target.value)} aria-invalid={nameTouched && !name.trim()} />{nameTouched && !name.trim() && <small className="font-normal text-danger-ink">Enter the vendor name.</small>}</label><label className="grid gap-1.5 text-small font-bold text-ink-soft">Email <span className="font-normal text-muted">Required only to send mail</span><input className={fieldClass} type="email" value={email} onChange={(event) => setEmail(event.target.value)} aria-invalid={!!email && !!emailIssue(email)} />{!!email && !!emailIssue(email) && <small className="font-normal text-danger-ink">Enter a valid email address or leave it blank.</small>}</label><label className="grid gap-1.5 text-small font-bold text-ink-soft">Phone <span className="font-normal text-muted">Optional</span><input className={fieldClass} type="tel" value={phone} maxLength={80} onChange={(event) => setPhone(event.target.value)} /></label><label className="grid gap-1.5 text-small font-bold text-ink-soft sm:col-span-2">Note or reference <span className="font-normal text-muted">Optional</span><textarea className={fieldClass} rows={3} value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} /></label></section>
      {error && <p role="alert" className="text-body text-danger-ink">{error}</p>}
    </div>
    <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line-soft bg-surface-soft px-5 py-4 sm:px-7"><span className="flex items-center gap-2 text-small text-muted"><Building2 size={15} />{current ? `Correcting ${current.name}` : 'Only the selected order can use this record'}</span><div className="flex gap-2"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="button" className={tw('button button-primary')} disabled={busy || !valid} onClick={() => void save()}>{busy ? 'Saving…' : current ? 'Save correction' : 'Add vendor'}</button></div></footer>
  </dialog>
}
