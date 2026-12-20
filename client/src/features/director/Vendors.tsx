import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { Link, useParams } from 'react-router'
import { ArrowUpRight, Check, Plus, Trash2, X } from 'lucide-react'
import type { Vendor } from '../../domain/types'
import { LIMITS } from '../../domain/input-rules'
import { byPreference, VENDOR_CATEGORIES, VENDOR_MACHINES, vendorFilterFields, vendorIssues, type VendorCategory, type VendorIssues } from '../../domain/vendor-fields'
import { BusyIcon, Field, PageHeading, SearchBox, shortDate, StatusBadge, VendorTypes } from '../../shared/components/ui'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { ListHeader } from '../../shared/components/ListHeader'
import { useListFilters } from '../../shared/components/Filters'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'
import { createVendor, deleteVendor, listVendors, saveVendor, trimmed, type NewVendor, type VendorDirectory } from './vendors-api'
import { VendorProfile } from '../vendors/VendorProfile'
import { PurchaseVendorProfile } from '../vendors/PurchaseVendorProfile'

const emptyForm: NewVendor = { name: '', email: '', phone: '', gstNumber: '', city: '', address: '', categories: [], contactPerson: '', alternatePhone: '', preferenceRank: null, machines: {}, qualityRating: null, deliveryRating: null, areaOfWork: '', remarks: '' }
export const fieldLabels: Record<string, string> = {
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
// Typing stops at the stored limit; phone and GST numbers leave room for spaces, which are cleaned away.
const limits: Record<string, number> = { name: LIMITS.name, email: LIMITS.email, phone: 30, alternatePhone: 30, city: LIMITS.shortText, contactPerson: LIMITS.shortText, gstNumber: 20 }
/** The alert under the form: the one thing to fix, or a pointer to the highlighted fields. */
const summaryOf = (issues: VendorIssues) => { const messages = Object.values(issues); return messages.length === 1 ? messages[0]! : messages.length ? 'Correct the highlighted fields.' : '' }

/**
 * The form's checks: the server's rules and messages, shown beside each field once someone tries to save,
 * then updated as they type. A refused save focuses the first field to fix.
 */
function useVendorChecks(fields: NewVendor, options: Parameters<typeof vendorIssues>[1]) {
  const [tried, setTried] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const issues = vendorIssues(fields, options)
  const shown = tried ? issues : {}
  /** True when the form may be sent. */
  const check = () => {
    setTried(true)
    if (!Object.keys(issues).length) return true
    window.setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0)
    return false
  }
  return { form, shown, summary: summaryOf(shown), check, reset: () => setTried(false) }
}

/** Every editable detail, in the register's groups; shared by the add dialog and the edit form. */
function VendorFields({ fields, onChange, phoneRequired, issues }: { fields: NewVendor; onChange: (fields: NewVendor) => void; phoneRequired: boolean; issues: VendorIssues }) {
  const id = useId()
  const message = (key: keyof VendorIssues) => issues[key] && <span id={`${id}-${key}`} className="mt-1.5 block text-small font-semibold leading-snug text-danger-ink">{issues[key]}</span>
  const invalid = (key: keyof VendorIssues) => issues[key] ? { 'aria-invalid': true, 'aria-describedby': `${id}-${key}` } : {}
  const text = (key: 'name' | 'email' | 'phone' | 'gstNumber' | 'city' | 'contactPerson' | 'alternatePhone', label: string, required = false, type = 'text') => <div className="min-w-0"><Field label={label}><input className={fieldClass} type={type} aria-required={required || undefined} {...invalid(key)} value={fields[key]} maxLength={limits[key]} onChange={(event) => onChange({ ...fields, [key]: event.target.value })} /></Field>{message(key)}</div>
  const area = (key: 'address' | 'areaOfWork' | 'remarks', label: string, hint?: string) => <div className="sm:col-span-2"><Field label={label} hint={hint}><textarea className={fieldClass} rows={key === 'address' ? 3 : 2} maxLength={LIMITS.longText} {...invalid(key)} value={fields[key]} onChange={(event) => onChange({ ...fields, [key]: event.target.value })} /></Field>{message(key)}</div>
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
    <fieldset className="sm:col-span-2"><legend className={tw('field-label')}>Vendor type</legend><div className="mt-2 flex flex-wrap gap-x-6 gap-y-2 text-body">{VENDOR_CATEGORIES.map((category) => <label key={category} className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="accent-accent" checked={fields.categories.includes(category)} onChange={() => toggle(category)} />{category}</label>)}</div>{issues.categories ? <p className="mt-1.5 text-small font-semibold leading-snug text-danger-ink">{issues.categories}</p> : <p className={`${tw('field-hint')} mt-1.5`}>Choose every type that applies.</p>}</fieldset>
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


/** `vendors` (the directory, when loaded) lets the form refuse an email another vendor already uses. */
export function VendorCreateDialog({ onClose, onCreated, vendors }: { onClose: () => void; onCreated: (vendor: Vendor) => void; vendors?: Vendor[] }) {
  const [fields, setFields] = useState(emptyForm)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const checks = useVendorChecks(fields, { phoneRequired: true, vendors })
  const modal = useModal(onClose, busy)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError('')
    if (!checks.check()) return
    setBusy(true)
    try { onCreated(await createVendor(fields)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not add vendor.') } finally { setBusy(false) }
  }
  return <dialog {...modal} aria-labelledby="new-vendor-title" className={`${dialogClass} h-[90dvh] max-w-[640px] !overflow-hidden`}>
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-4 flex shrink-0 items-start justify-between gap-4"><div><span className="text-small font-bold text-accent-ink">Supplier directory</span><h2 id="new-vendor-title" className="mt-2 text-head font-bold">Add vendor</h2><p className="mt-2 text-body text-muted">A vendor code is assigned when you save.</p></div><button type="button" className={tw('icon-button')} aria-label="Close add vendor" disabled={busy} onClick={onClose}><X size={18} /></button></div>
      <form ref={checks.form} noValidate onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto pr-1"><fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2"><VendorFields fields={fields} onChange={setFields} phoneRequired issues={checks.shown} /></fieldset></div>
        <div className="mt-4 shrink-0 border-t border-line pt-4">
          {(checks.summary || error) && <p role="alert" className="mb-3 rounded-xl bg-danger-soft p-3 text-body text-danger-ink">{checks.summary || error}</p>}
          <div className="flex flex-wrap justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={tw('button button-primary')} disabled={busy}><BusyIcon busy={busy} icon={Plus} />{busy ? 'Adding…' : 'Add vendor'}</button></div>
        </div>
      </form>
    </div>
  </dialog>
}

/**
 * Every detail is editable without a reason; the server logs each change with the acting person's name and time.
 * `vendors` (the directory, when loaded) lets the form refuse a changed email another vendor already uses.
 */
export function VendorEditor({ vendor, onSaved, onDelete, vendors }: { vendor: Vendor; onSaved: (vendor: Vendor) => void; onDelete?: () => void; vendors?: Vendor[] }) {
  const original = detailsOf(vendor)
  const [fields, setFields] = useState(original)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Older records may have no phone; the email is compared with others only once it changes, as on the server.
  const checks = useVendorChecks(fields, { phoneRequired: false, vendors, own: vendor.code, before: vendor.email })
  const dirty = formKey(fields) !== formKey(original)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !dirty) return
    setError('')
    if (!checks.check()) return
    setBusy(true)
    try { onSaved(await saveVendor(vendor, fields)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update vendor.') } finally { setBusy(false) }
  }
  return <form ref={checks.form} noValidate className={`${tw('surface')} p-5 md:p-6`} aria-label="Vendor details editor" onSubmit={(event) => void submit(event)}>
    <h2 className="mb-1 font-bold">Vendor details</h2>
    <p className="mb-5 text-body text-muted">Changes are saved to the vendor history with your name and the time.</p>
    <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2"><VendorFields fields={fields} onChange={setFields} phoneRequired={false} issues={checks.shown} /></fieldset>
    {(checks.summary || error) && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-body text-danger-ink">{checks.summary || error}</p>}
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
      {onDelete ? <button type="button" className={`${tw('button status-red')} border-transparent`} disabled={busy} onClick={onDelete}><Trash2 size={16} />Delete vendor</button> : <span />}
      <div className="flex gap-3"><button className={tw('button button-secondary')} type="button" disabled={!dirty || busy} onClick={() => { setFields(original); setError(''); checks.reset() }}>Reset</button><button className={tw('button button-primary')} disabled={!dirty || busy}><BusyIcon busy={busy} icon={Check} />{busy ? 'Saving…' : 'Save details'}</button></div>
    </div>
  </form>
}

export function DeleteVendorDialog({ vendor, onClose, onDeleted }: { vendor: Vendor; onClose: () => void; onDeleted: (vendor: Vendor) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  return <dialog {...modal} aria-labelledby="delete-vendor-title" className={`${dialogClass} max-w-[480px]`}>
    <h2 id="delete-vendor-title" className="text-head font-bold">Delete {vendor.name}?</h2>
    <p className="mt-3 text-body leading-relaxed text-muted">{vendor.code} can no longer be chosen for RFQs or orders. Its details, emails and history are kept, and it stays visible under <b className="text-ink-soft">Deleted</b>.</p>
    <PersistentMessage scope={`director-delete-vendor-${vendor.code}-error`} text={error} onDismiss={() => setError('')} className="mt-4 rounded-xl bg-danger-soft p-3 text-body text-danger-ink" />
    <div className="mt-6 flex justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="button" className={`${tw('button status-red')} border-transparent`} disabled={busy} onClick={async () => { setBusy(true); setError(''); try { onDeleted(await deleteVendor(vendor)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not delete vendor.') } finally { setBusy(false) } }}><BusyIcon busy={busy} icon={Trash2} />{busy ? 'Deleting…' : 'Delete vendor'}</button></div>
  </dialog>
}

export function DirectorVendorsPage({ mode = 'director' }: { mode?: 'director' | 'purchase' }) {
  const purchase = mode === 'purchase'
  const base = purchase ? '/purchase/vendors' : '/director/vendors'
  const { code } = useParams()
  const [data, setData] = useState<VendorDirectory>({ vendors: [], history: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'active' | 'deleted'>('active')
  const reload = async () => { setData(await listVendors()) }
  useEffect(() => { let live = true; listVendors().then((value) => { if (live) setData(value) }).catch((failure) => { if (live) setError(failure.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [])
  const saved = (vendor: Vendor, message = purchase ? `${vendor.name} added. Available for STD purchasing when you return to your sheet.` : `${vendor.name} saved. Available to PPC when its workspace refreshes.`) => { setData((current) => ({ ...current, vendors: [...current.vendors.filter((item) => item.code !== vendor.code), vendor].sort((a, b) => a.code.localeCompare(b.code)) })); setCreating(false); setNotice(message); void reload().catch((failure) => setError(failure.message)) }
  const counts = { active: data.vendors.filter((vendor) => !vendor.deletedAt).length, deleted: data.vendors.filter((vendor) => vendor.deletedAt).length }
  const searched = data.vendors.filter((vendor) => (view === 'deleted') === !!vendor.deletedAt
    && [vendor.code, vendor.name, vendor.city, vendor.email, vendor.contactPerson, vendor.areaOfWork, ...(vendor.categories ?? [])].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const filterFields = useMemo(() => vendorFilterFields(true), [])
  const filters = useListFilters(filterFields, searched)
  const visible = filters.apply(searched).sort(byPreference)
  // One vendor opens the shared profile page; saving or deleting there keeps this list current.
  if (code) return purchase ? <PurchaseVendorProfile code={code} backTo={base} vendors={data.vendors} /> : <VendorProfile code={code} mode="director" backTo={base} vendors={data.vendors} onChanged={(vendor) => setData((current) => ({ ...current, vendors: [...current.vendors.filter((item) => item.code !== vendor.code), vendor].sort((a, b) => a.code.localeCompare(b.code)) }))} />
  return <>
    <PageHeading eyebrow={purchase ? 'PURCHASE / VENDORS' : 'DIRECTOR / VENDORS'} title="Vendor directory" aside={<button type="button" className={tw('button button-primary')} onClick={() => setCreating(true)}><Plus size={16} />Add vendor</button>} />
    <PersistentMessage scope={`${mode}-vendors-error`} text={error} onDismiss={() => setError('')} actionLabel="Refresh directory" onAction={() => { setError(''); void reload().catch((failure) => setError(failure.message)) }} className="mb-4 rounded-xl bg-danger-soft p-4 text-body text-danger-ink" />
    <PersistentMessage scope={`${mode}-vendors-notice`} text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-body text-positive-ink" />
    {loading ? <p role="status" className="p-6 text-muted">Loading vendors…</p> : <section className={tw('surface table-surface')}>
      <ListHeader
        title="Suppliers"
        count={counts.active}
        download={{ name: view === 'deleted' ? 'Deleted vendors' : 'Vendors' }}
        tabs={<div className={tw('segmented')} role="tablist" aria-label="Vendor status">{(['active', 'deleted'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={view === item} onClick={() => setView(item)}>{item === 'active' ? 'Active' : 'Deleted'} <span>{counts[item]}</span></button>)}</div>}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search vendor, contact, city, or work" />}
        filters={filters}
        meta={<span><b>{visible.length}</b> of {view === 'deleted' ? counts.deleted : counts.active} vendors</span>}
      />
      <ScrollableTable><table className={tw('data-table vendor-table')}><thead><tr><th className={tw('sticky-col sticky-head')}>Vendor code</th><th>Vendor name</th><th>Type</th><th>Contact person</th><th className={tw('number-col')}>Rank</th><th>City</th><th>Email</th><th>{view === 'deleted' ? 'Deleted' : 'Phone'}</th><th className={tw('action-col')} data-export="skip">Action</th></tr></thead><tbody>{visible.map((vendor) => <tr key={vendor.code}><td className={tw('sticky-col sticky-body')}><span className={tw('part-code')}>{vendor.code}</span></td><td><strong>{vendor.name}</strong></td><td><VendorTypes vendor={vendor} /></td><td>{vendor.contactPerson || '—'}</td><td className={tw('number-col')}>{vendor.preferenceRank ?? '—'}</td><td>{vendor.city || '—'}</td><td>{vendor.email}</td><td>{vendor.deletedAt ? <StatusBadge tone="red">{shortDate(vendor.deletedAt)}</StatusBadge> : vendor.phone || '—'}</td><td className={tw('action-col')}><Link className={tw('table-action')} aria-label={`Open vendor ${vendor.name}`} to={`${base}/${encodeURIComponent(vendor.code)}`}><ArrowUpRight size={15} /></Link></td></tr>)}</tbody></table></ScrollableTable>
      {!visible.length && <p className="p-8 text-center text-body text-muted">{search || filters.active ? <>No matching vendors. <button type="button" className={tw('text-link')} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></> : view === 'deleted' ? 'No deleted vendors.' : 'No vendors yet.'}</p>}
    </section>}
    {creating && <VendorCreateDialog vendors={data.vendors} onClose={() => setCreating(false)} onCreated={(vendor) => saved(vendor)} />}
  </>
}
