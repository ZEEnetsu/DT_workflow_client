import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, ArrowUpRight, Building2, Check, Plus, X } from 'lucide-react'
import type { Vendor } from '../../domain/types'
import { Field, PageHeading, SearchBox } from '../../shared/components/ui'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { tw } from '../../shared/styles/classes'
import { createVendor, listVendors, saveVendorContact, type NewVendor, type VendorDirectory } from './vendors-api'

const emptyForm: NewVendor = { name: '', email: '', phone: '', gstNumber: '', city: '', address: '' }
const fieldClass = 'w-full rounded-xl bg-input px-3 py-2.5 text-sm text-ink outline outline-1 outline-line focus:outline-accent'

export function VendorCreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (vendor: Vendor) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [fields, setFields] = useState(emptyForm)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])
  const input = (key: keyof NewVendor, label: string, required = false, type = 'text') => <Field label={label}><input className={fieldClass} type={type} required={required} value={fields[key]} maxLength={key === 'name' ? 160 : key === 'email' ? 254 : key === 'phone' ? 80 : key === 'city' ? 120 : 40} onChange={(event) => setFields((current) => ({ ...current, [key]: event.target.value }))} /></Field>
  return <dialog ref={dialog} aria-labelledby="new-vendor-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }} className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-[640px] overflow-auto rounded-2xl bg-surface p-5 text-ink shadow-xl backdrop:bg-black/55 md:p-6">
    <div className="mb-6 flex items-start justify-between gap-4"><div><span className="text-xs font-bold uppercase tracking-widest text-accent">Supplier directory</span><h2 id="new-vendor-title" className="mt-2 text-xl font-bold">Add vendor</h2><p className="mt-2 text-sm text-muted">A vendor code is assigned when you save.</p></div><button type="button" className={tw('icon-button')} aria-label="Close add vendor" disabled={busy} onClick={onClose}><X size={18} /></button></div>
    <form onSubmit={async (event) => { event.preventDefault(); if (busy) return; setBusy(true); setError(''); try { onCreated(await createVendor(fields)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not add vendor.') } finally { setBusy(false) } }}>
      <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2"><div className="sm:col-span-2">{input('name', 'Vendor name', true)}</div>{input('email', 'Email for RFQs and orders', true, 'email')}{input('phone', 'Phone', true, 'tel')}{input('gstNumber', 'GST · optional')}{input('city', 'City · optional')}<div className="sm:col-span-2"><Field label="Address · optional"><textarea className={fieldClass} rows={3} maxLength={500} value={fields.address} onChange={(event) => setFields((current) => ({ ...current, address: event.target.value }))} /></Field></div></fieldset>
      {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
      <div className="mt-6 flex justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={tw('button button-primary')} disabled={busy}><Plus size={16} />{busy ? 'Adding…' : 'Add vendor'}</button></div>
    </form>
  </dialog>
}

function DirectorVendorContact({ vendor, onSaved }: { vendor: Vendor; onSaved: (vendor: Vendor) => void }) {
  const [email, setEmail] = useState(vendor.email)
  const [phone, setPhone] = useState(vendor.phone)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const changedEmail = email.trim() !== vendor.email, changedPhone = phone.trim() !== vendor.phone
  const dirty = changedEmail || changedPhone
  const needsReason = changedEmail && !!vendor.email.trim() || changedPhone && !!vendor.phone.trim()
  return <form className={`${tw('surface')} p-5 md:p-6`} aria-label="Vendor contact editor" onSubmit={async (event) => { event.preventDefault(); if (busy || !dirty) return; setBusy(true); setError(''); try { onSaved(await saveVendorContact(vendor, email, phone, needsReason ? reason : '')) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update vendor.') } finally { setBusy(false) } }}>
    <h2 className="mb-5 font-bold">Email and phone</h2><fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2"><Field label="Email for RFQs and orders"><input className={fieldClass} type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></Field><Field label="Phone"><input className={fieldClass} type="tel" maxLength={80} value={phone} onChange={(event) => setPhone(event.target.value)} /></Field></fieldset>
    {needsReason && <label className="mt-4 block text-sm text-ink-soft">Reason for contact corrections<input className={`${fieldClass} mt-2`} required maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
    {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <div className="mt-5 flex justify-end gap-3"><button className={tw('button button-secondary')} type="button" disabled={!dirty || busy} onClick={() => { setEmail(vendor.email); setPhone(vendor.phone); setReason(''); setError('') }}>Reset</button><button className={tw('button button-primary')} disabled={!dirty || busy || needsReason && !reason.trim()}><Check size={16} />{busy ? 'Saving…' : 'Save contact'}</button></div>
  </form>
}

export function DirectorVendorsPage() {
  const { code } = useParams()
  const [data, setData] = useState<VendorDirectory>({ vendors: [], history: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const reload = async () => { setData(await listVendors()) }
  useEffect(() => { let live = true; listVendors().then((value) => { if (live) setData(value) }).catch((failure) => { if (live) setError(failure.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [])
  const saved = (vendor: Vendor) => { setData((current) => ({ ...current, vendors: [...current.vendors.filter((item) => item.code !== vendor.code), vendor].sort((a, b) => a.code.localeCompare(b.code)) })); setCreating(false); setNotice(`${vendor.name} saved. Available to PPC when its workspace refreshes.`); void reload().catch((failure) => setError(failure.message)) }
  const selected = data.vendors.find((vendor) => vendor.code === code)
  const visible = data.vendors.filter((vendor) => `${vendor.code} ${vendor.name} ${vendor.city} ${vendor.email}`.toLowerCase().includes(search.toLowerCase()))
  return <>
    <PageHeading eyebrow="DIRECTOR / VENDORS" title={selected?.name ?? 'Vendor directory'} description="Maintain suppliers and the contacts used for RFQs and orders." aside={<button type="button" className={tw('button button-primary')} onClick={() => setCreating(true)}><Plus size={16} />Add vendor</button>} />
    {error && <div role="alert" className="mb-4 rounded-xl bg-danger-soft p-4 text-sm text-danger-ink">{error}<button type="button" className={`${tw('button button-ghost')} ml-3`} onClick={() => { setError(''); void reload().catch((failure) => setError(failure.message)) }}>Refresh directory</button></div>}
    {notice && <p role="status" className="mb-4 rounded-xl bg-positive-soft p-4 text-sm text-positive-ink">{notice}</p>}
    {loading ? <p role="status" className="p-6 text-muted">Loading vendors…</p> : selected ? <>
      <Link to="/director/vendors" className={`${tw('button button-secondary')} mb-5`}><ArrowLeft size={16} />All vendors</Link>
      <section className={`${tw('surface')} mb-5 grid gap-4 p-5 sm:grid-cols-2 md:p-6`}><div><span className="text-xs font-bold text-accent">{selected.code}</span><h2 className="mt-2 text-lg font-bold">{selected.name}</h2></div><dl className="grid gap-3 text-sm"><div><dt className="text-muted">City</dt><dd>{selected.city || '—'}</dd></div><div><dt className="text-muted">GST</dt><dd>{selected.gstNumber || '—'}</dd></div><div><dt className="text-muted">Address</dt><dd className="break-words">{selected.address || '—'}</dd></div></dl></section>
      <DirectorVendorContact key={`${selected.code}:${selected.revision ?? 0}`} vendor={selected} onSaved={saved} />
      <section className={`${tw('surface')} mt-5 p-5 md:p-6`}><h2 className="mb-4 font-bold">Vendor history</h2><div className="space-y-4">{data.history.filter((event) => event.vendorCode === selected.code).map((event) => <div className="border-b border-line-soft pb-4 last:border-0" key={event.id}><p className="text-sm font-semibold">{event.reason || 'Initial vendor details'} <span className="font-normal text-muted">· {event.actor}</span></p><p className="mt-1 text-xs text-muted">{new Date(event.at).toLocaleString()}</p><dl className="mt-3 space-y-2 text-sm">{event.changes.map((change) => <div key={change.field}><dt className="font-semibold">{change.field}</dt><dd className="break-words text-muted">{String(change.before ?? '—')} → {String(change.after || '—')}</dd></div>)}</dl></div>)}</div>{!data.history.some((event) => event.vendorCode === selected.code) && <p className="text-sm text-muted">New contact changes will appear here.</p>}</section>
    </> : code ? <p className={`${tw('surface')} p-6`}>Vendor not found. <Link className="text-accent" to="/director/vendors">All vendors</Link></p> : <section className={`${tw('surface')} overflow-hidden`}><div className="flex flex-wrap items-center justify-between gap-4 p-5"><h2 className="flex items-center gap-2 font-bold"><Building2 size={18} />{data.vendors.length} suppliers</h2><SearchBox value={search} onChange={setSearch} placeholder="Search vendor, city, or email" /></div><ScrollableTable><table className={tw('data-table vendor-table')}><thead><tr><th className={tw('sticky-col sticky-head')}>Vendor code</th><th>Vendor name</th><th>City</th><th>Email</th><th>Phone</th><th className={tw('action-col')}>Action</th></tr></thead><tbody>{visible.map((vendor) => <tr key={vendor.code}><td className={tw('sticky-col sticky-body')}><span className={tw('part-code')}>{vendor.code}</span></td><td><strong>{vendor.name}</strong></td><td>{vendor.city || '—'}</td><td>{vendor.email}</td><td>{vendor.phone || '—'}</td><td className={tw('action-col')}><Link className={tw('table-action')} aria-label={`Open vendor ${vendor.name}`} to={`/director/vendors/${encodeURIComponent(vendor.code)}`}><ArrowUpRight size={15} /></Link></td></tr>)}</tbody></table></ScrollableTable>{!visible.length && <p className="p-8 text-center text-sm text-muted">{data.vendors.length ? 'No matching vendors.' : 'Add your first vendor to make it available for PPC.'}</p>}</section>}
    {creating && <VendorCreateDialog onClose={() => setCreating(false)} onCreated={saved} />}
  </>
}
