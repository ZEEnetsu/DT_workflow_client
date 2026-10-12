import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, ArrowUpRight, Building2, Check, Plus, Trash2, X } from 'lucide-react'
import type { Vendor } from '../../domain/types'
import { byPreference, machineSummary, ratingLabel, VENDOR_CATEGORIES, VENDOR_MACHINES, type VendorCategory } from '../../domain/vendor-fields'
import { BusyIcon, Field, PageHeading, RecordHistory, SearchBox, shortDate, StatusBadge, VendorTypes } from '../../shared/components/ui'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { tw } from '../../shared/styles/classes'
import { createVendor, deleteVendor, listVendors, saveVendor, trimmed, type NewVendor, type VendorDirectory } from './vendors-api'

const emptyForm: NewVendor = { name: '', email: '', phone: '', gstNumber: '', city: '', address: '', categories: [], contactPerson: '', alternatePhone: '', preferenceRank: null, machines: {}, qualityRating: null, deliveryRating: null, areaOfWork: '', remarks: '' }
const fieldClass = 'w-full rounded-xl bg-input px-3 py-2.5 text-sm text-ink outline outline-1 outline-line focus:outline-accent'
const dialogClass = 'fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] overflow-auto rounded-2xl bg-surface p-5 text-ink shadow-xl backdrop:bg-black/55 md:p-6'
const fieldLabels: Record<string, string> = {
  name: 'Company name', email: 'Email', phone: 'Phone', gstNumber: 'GST number', city: 'City', address: 'Address', status: 'Status',
  categories: 'Vendor type', contactPerson: 'Contact person', alternatePhone: 'Alternate phone', preferenceRank: 'Preference rank', machines: 'Machines',
  qualityRating: 'Quality rating', deliveryRating: 'On-time delivery rating', areaOfWork: 'Area of work', remarks: 'Remarks',
}
const detailsOf = (vendor: Vendor): NewVendor => ({
  name: vendor.name, email: vendor.email, phone: vendor.phone ?? '', gstNumber: vendor.gstNumber ?? '', city: vendor.city ?? '', address: vendor.address ?? '',
  categories: vendor.categories ?? [], contactPerson: vendor.contactPerson ?? '', alternatePhone: vendor.alternatePhone ?? '', preferenceRank: vendor.preferenceRank ?? null,
  machines: vendor.machines ?? {}, qualityRating: vendor.qualityRating ?? null, deliveryRating: vendor.deliveryRating ?? null, areaOfWork: vendor.areaOfWork ?? '', remarks: vendor.remarks ?? '',
})
// Compares forms independent of typing order: types and machines follow the register's order.
const formKey = (fields: NewVendor) => {
  const clean = trimmed(fields)
  return JSON.stringify({ ...clean, categories: VENDOR_CATEGORIES.filter((category) => clean.categories.includes(category)), machines: VENDOR_MACHINES.map((machine) => clean.machines[machine] ?? 0) })
}
const missingType = (fields: NewVendor) => fields.categories.length ? '' : 'Choose at least one vendor type.'
/** Read-only text for a detail, as shown for deleted vendors. */
const shownValue = (vendor: Vendor, key: string) => {
  if (key === 'categories') return vendor.categories?.join(', ')
  if (key === 'machines') return machineSummary(vendor)
  if (key === 'qualityRating' || key === 'deliveryRating') return vendor[key] ? ratingLabel(vendor[key]) : ''
  return String(vendor[key as keyof Vendor] ?? '')
}
const limits: Record<string, number> = { name: 160, email: 254, phone: 80, alternatePhone: 80, city: 120, contactPerson: 120, gstNumber: 40 }

/** Every editable detail, in the register's groups; shared by the add dialog and the edit form. */
function VendorFields({ fields, onChange, phoneRequired }: { fields: NewVendor; onChange: (fields: NewVendor) => void; phoneRequired: boolean }) {
  const text = (key: 'name' | 'email' | 'phone' | 'gstNumber' | 'city' | 'contactPerson' | 'alternatePhone', label: string, required = false, type = 'text') => <Field label={label}><input className={fieldClass} type={type} required={required} value={fields[key]} maxLength={limits[key]} onChange={(event) => onChange({ ...fields, [key]: event.target.value })} /></Field>
  const area = (key: 'address' | 'areaOfWork' | 'remarks', label: string, hint?: string) => <div className="sm:col-span-2"><Field label={label} hint={hint}><textarea className={fieldClass} rows={key === 'address' ? 3 : 2} maxLength={500} value={fields[key]} onChange={(event) => onChange({ ...fields, [key]: event.target.value })} /></Field></div>
  const rating = (key: 'qualityRating' | 'deliveryRating', label: string) => <Field label={label}><select className={fieldClass} value={fields[key] ?? ''} onChange={(event) => onChange({ ...fields, [key]: event.target.value ? Number(event.target.value) : null })}><option value="">Not rated</option>{Array.from({ length: 10 }, (_, index) => index + 1).map((score) => <option key={score} value={score}>{score} / 10</option>)}</select></Field>
  const heading = (title: string) => <h3 className={`${tw('section-kicker')} mt-2 sm:col-span-2`}>{title}</h3>
  const toggle = (category: VendorCategory) => onChange({ ...fields, categories: fields.categories.includes(category) ? fields.categories.filter((item) => item !== category) : [...fields.categories, category] })
  const count = (value: string) => Math.max(0, Math.min(99, Math.trunc(Number(value) || 0)))
  return <>
    <h3 className={`${tw('section-kicker')} sm:col-span-2`}>COMPANY & CONTACT</h3>
    <div className="sm:col-span-2">{text('name', 'Company name', true)}</div>
    {text('contactPerson', 'Contact person · optional')}
    {text('email', 'Email for RFQs and orders', true, 'email')}
    {text('phone', phoneRequired ? 'Phone' : 'Phone · optional', phoneRequired, 'tel')}
    {text('alternatePhone', 'Alternate phone · optional', false, 'tel')}
    {text('gstNumber', 'GST · optional')}
    {text('city', 'City · optional')}
    {area('address', 'Address · optional')}
    {heading('WORK')}
    <fieldset className="sm:col-span-2"><legend className={tw('field-label')}>Vendor type</legend><div className="mt-2 flex flex-wrap gap-x-6 gap-y-2 text-sm">{VENDOR_CATEGORIES.map((category) => <label key={category} className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="accent-accent" checked={fields.categories.includes(category)} onChange={() => toggle(category)} />{category}</label>)}</div><p className={`${tw('field-hint')} mt-1.5`}>Choose every type that applies.</p></fieldset>
    {area('areaOfWork', 'Area of work · optional', 'For example: plating, powder coating, SS sheets and rods.')}
    <fieldset className="sm:col-span-2"><legend className={tw('field-label')}>Machines · optional</legend><div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">{VENDOR_MACHINES.map((machine) => <Field key={machine} label={machine}><input className={fieldClass} type="number" inputMode="numeric" min={0} max={99} step={1} placeholder="0" value={fields.machines[machine] || ''} onChange={(event) => onChange({ ...fields, machines: { ...fields.machines, [machine]: count(event.target.value) } })} /></Field>)}</div><p className={`${tw('field-hint')} mt-1.5`}>How many of each machine the vendor runs. Leave blank for none.</p></fieldset>
    {heading('RATING & NOTES')}
    <Field label="Preference rank · optional" hint="1 = most preferred"><input className={fieldClass} type="number" inputMode="numeric" min={1} max={999} step={1} value={fields.preferenceRank ?? ''} onChange={(event) => onChange({ ...fields, preferenceRank: event.target.value ? Math.max(1, Math.min(999, Math.trunc(Number(event.target.value)) || 1)) : null })} /></Field>
    <div className="hidden sm:block" />
    {rating('qualityRating', 'Quality rating')}
    {rating('deliveryRating', 'On-time delivery rating')}
    {area('remarks', 'Remarks · optional')}
  </>
}

function useModal(onClose: () => void, busy: boolean) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return { ref: dialog, onCancel: (event: React.SyntheticEvent) => { event.preventDefault(); if (!busy) onClose() } }
}

export function VendorCreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (vendor: Vendor) => void }) {
  const [fields, setFields] = useState(emptyForm)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  return <dialog {...modal} aria-labelledby="new-vendor-title" className={`${dialogClass} max-w-[640px]`}>
    <div className="mb-6 flex items-start justify-between gap-4"><div><span className="text-xs font-bold uppercase tracking-widest text-accent">Supplier directory</span><h2 id="new-vendor-title" className="mt-2 text-xl font-bold">Add vendor</h2><p className="mt-2 text-sm text-muted">A vendor code is assigned when you save.</p></div><button type="button" className={tw('icon-button')} aria-label="Close add vendor" disabled={busy} onClick={onClose}><X size={18} /></button></div>
    <form onSubmit={async (event) => { event.preventDefault(); if (busy) return; if (missingType(fields)) { setError(missingType(fields)); return } setBusy(true); setError(''); try { onCreated(await createVendor(fields)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not add vendor.') } finally { setBusy(false) } }}>
      <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2"><VendorFields fields={fields} onChange={setFields} phoneRequired /></fieldset>
      {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
      <div className="mt-6 flex justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={tw('button button-primary')} disabled={busy}><BusyIcon busy={busy} icon={Plus} />{busy ? 'Adding…' : 'Add vendor'}</button></div>
    </form>
  </dialog>
}

/** Every detail is editable without a reason; the server logs each change with the Director's name and time. */
function VendorEditor({ vendor, onSaved, onDelete }: { vendor: Vendor; onSaved: (vendor: Vendor) => void; onDelete: () => void }) {
  const original = detailsOf(vendor)
  const [fields, setFields] = useState(original)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = formKey(fields) !== formKey(original)
  return <form className={`${tw('surface')} p-5 md:p-6`} aria-label="Vendor details editor" onSubmit={async (event) => { event.preventDefault(); if (busy || !dirty) return; if (missingType(fields)) { setError(missingType(fields)); return } setBusy(true); setError(''); try { onSaved(await saveVendor(vendor, fields)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update vendor.') } finally { setBusy(false) } }}>
    <h2 className="mb-1 font-bold">Vendor details</h2>
    <p className="mb-5 text-sm text-muted">Changes are saved to the vendor history with your name and the time.</p>
    <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2"><VendorFields fields={fields} onChange={setFields} phoneRequired={false} /></fieldset>
    {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
      <button type="button" className={`${tw('button status-red')} border-transparent`} disabled={busy} onClick={onDelete}><Trash2 size={16} />Delete vendor</button>
      <div className="flex gap-3"><button className={tw('button button-secondary')} type="button" disabled={!dirty || busy} onClick={() => { setFields(original); setError('') }}>Reset</button><button className={tw('button button-primary')} disabled={!dirty || busy}><BusyIcon busy={busy} icon={Check} />{busy ? 'Saving…' : 'Save details'}</button></div>
    </div>
  </form>
}

function DeleteVendorDialog({ vendor, onClose, onDeleted }: { vendor: Vendor; onClose: () => void; onDeleted: (vendor: Vendor) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  return <dialog {...modal} aria-labelledby="delete-vendor-title" className={`${dialogClass} max-w-[480px]`}>
    <h2 id="delete-vendor-title" className="text-xl font-bold">Delete {vendor.name}?</h2>
    <p className="mt-3 text-sm leading-relaxed text-muted">{vendor.code} can no longer be chosen for RFQs or orders. Its details, emails and history are kept, and it stays visible under <b className="text-ink-soft">Deleted</b>.</p>
    {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <div className="mt-6 flex justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="button" className={`${tw('button status-red')} border-transparent`} disabled={busy} onClick={async () => { setBusy(true); setError(''); try { onDeleted(await deleteVendor(vendor)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not delete vendor.') } finally { setBusy(false) } }}><BusyIcon busy={busy} icon={Trash2} />{busy ? 'Deleting…' : 'Delete vendor'}</button></div>
  </dialog>
}

export function DirectorVendorsPage() {
  const { code } = useParams()
  const [data, setData] = useState<VendorDirectory>({ vendors: [], history: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'active' | 'deleted'>('active')
  const [type, setType] = useState<'' | VendorCategory>('')
  const reload = async () => { setData(await listVendors()) }
  useEffect(() => { let live = true; listVendors().then((value) => { if (live) setData(value) }).catch((failure) => { if (live) setError(failure.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [])
  const saved = (vendor: Vendor, message = `${vendor.name} saved. Available to PPC when its workspace refreshes.`) => { setData((current) => ({ ...current, vendors: [...current.vendors.filter((item) => item.code !== vendor.code), vendor].sort((a, b) => a.code.localeCompare(b.code)) })); setCreating(false); setDeleting(false); setNotice(message); void reload().catch((failure) => setError(failure.message)) }
  const selected = data.vendors.find((vendor) => vendor.code === code)
  const counts = { active: data.vendors.filter((vendor) => !vendor.deletedAt).length, deleted: data.vendors.filter((vendor) => vendor.deletedAt).length }
  const visible = data.vendors.filter((vendor) => (view === 'deleted') === !!vendor.deletedAt && (!type || !!vendor.categories?.includes(type))
    && [vendor.code, vendor.name, vendor.city, vendor.email, vendor.contactPerson, vendor.areaOfWork, ...(vendor.categories ?? [])].join(' ').toLowerCase().includes(search.toLowerCase())).sort(byPreference)
  const history = selected ? data.history.filter((event) => event.vendorCode === selected.code) : []
  return <>
    <PageHeading eyebrow="DIRECTOR / VENDORS" title={selected?.name ?? 'Vendor directory'} description="Maintain suppliers and the contacts used for RFQs and orders." aside={<button type="button" className={tw('button button-primary')} onClick={() => setCreating(true)}><Plus size={16} />Add vendor</button>} />
    {error && <div role="alert" className="mb-4 rounded-xl bg-danger-soft p-4 text-sm text-danger-ink">{error}<button type="button" className={`${tw('button button-ghost')} ml-3`} onClick={() => { setError(''); void reload().catch((failure) => setError(failure.message)) }}>Refresh directory</button></div>}
    {notice && <p role="status" className="mb-4 rounded-xl bg-positive-soft p-4 text-sm text-positive-ink">{notice}</p>}
    {loading ? <p role="status" className="p-6 text-muted">Loading vendors…</p> : selected ? <>
      <Link to="/director/vendors" className={`${tw('button button-secondary')} mb-5`}><ArrowLeft size={16} />All vendors</Link>
      <section className={`${tw('surface')} mb-5 flex flex-wrap items-start justify-between gap-4 p-5 md:p-6`}>
        <div><span className="text-xs font-bold text-accent">{selected.code}</span><h2 className="mt-2 text-lg font-bold">{selected.name}</h2></div>
        {selected.deletedAt && <StatusBadge tone="red">Deleted {shortDate(selected.deletedAt)}{selected.deletedBy ? ` · ${selected.deletedBy}` : ''}</StatusBadge>}
        {selected.deletedAt && <dl className="grid w-full gap-3 text-sm sm:grid-cols-2">{['categories', 'contactPerson', 'email', 'phone', 'alternatePhone', 'gstNumber', 'city', 'address', 'areaOfWork', 'machines', 'preferenceRank', 'qualityRating', 'deliveryRating', 'remarks'].map((key) => <div key={key}><dt className="text-muted">{fieldLabels[key]}</dt><dd className="break-words">{shownValue(selected, key) || '—'}</dd></div>)}</dl>}
      </section>
      {!selected.deletedAt && <VendorEditor key={`${selected.code}:${selected.revision ?? 0}`} vendor={selected} onSaved={(vendor) => saved(vendor)} onDelete={() => { setNotice(''); setDeleting(true) }} />}
      <section className={`${tw('surface')} mt-5 p-5 md:p-6`}><h2 className="mb-4 font-bold">Vendor history</h2><RecordHistory events={history} labels={fieldLabels} empty="Changes to this vendor will appear here." /></section>
      {deleting && <DeleteVendorDialog vendor={selected} onClose={() => setDeleting(false)} onDeleted={(vendor) => { setView('deleted'); saved(vendor, `${vendor.name} deleted. Its history is kept under Deleted.`) }} />}
    </> : code ? <p className={`${tw('surface')} p-6`}>Vendor not found. <Link className="text-accent" to="/director/vendors">All vendors</Link></p> : <section className={`${tw('surface')} overflow-hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-4 p-5">
        <h2 className="flex items-center gap-2 font-bold"><Building2 size={18} />{counts.active} suppliers</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className={tw('segmented')} role="tablist" aria-label="Vendor status">{(['active', 'deleted'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={view === item} onClick={() => setView(item)}>{item === 'active' ? 'Active' : 'Deleted'} <span>{counts[item]}</span></button>)}</div>
          <select aria-label="Filter vendor type" className={tw('toolbar-select')} value={type} onChange={(event) => setType(event.target.value as '' | VendorCategory)}><option value="">All types</option>{VENDOR_CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select>
          <SearchBox value={search} onChange={setSearch} placeholder="Search vendor, contact, city, or work" />
        </div>
      </div>
      <ScrollableTable><table className={tw('data-table vendor-table')}><thead><tr><th className={tw('sticky-col sticky-head')}>Vendor code</th><th>Vendor name</th><th>Type</th><th>Contact person</th><th className={tw('number-col')}>Rank</th><th>City</th><th>Email</th><th>{view === 'deleted' ? 'Deleted' : 'Phone'}</th><th className={tw('action-col')}>Action</th></tr></thead><tbody>{visible.map((vendor) => <tr key={vendor.code}><td className={tw('sticky-col sticky-body')}><span className={tw('part-code')}>{vendor.code}</span></td><td><strong>{vendor.name}</strong></td><td><VendorTypes vendor={vendor} /></td><td>{vendor.contactPerson || '—'}</td><td className={tw('number-col')}>{vendor.preferenceRank ?? '—'}</td><td>{vendor.city || '—'}</td><td>{vendor.email}</td><td>{vendor.deletedAt ? <StatusBadge tone="red">{shortDate(vendor.deletedAt)}</StatusBadge> : vendor.phone || '—'}</td><td className={tw('action-col')}><Link className={tw('table-action')} aria-label={`Open vendor ${vendor.name}`} to={`/director/vendors/${encodeURIComponent(vendor.code)}`}><ArrowUpRight size={15} /></Link></td></tr>)}</tbody></table></ScrollableTable>
      {!visible.length && <p className="p-8 text-center text-sm text-muted">{search || type ? 'No matching vendors.' : view === 'deleted' ? 'No deleted vendors.' : 'Add your first vendor to make it available for PPC.'}</p>}
    </section>}
    {creating && <VendorCreateDialog onClose={() => setCreating(false)} onCreated={(vendor) => saved(vendor)} />}
  </>
}
