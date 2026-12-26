import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNotify } from '../../state/store'
import { Link, useParams } from 'react-router'
import { I } from '../../shared/ui/icons'
import type { Vendor } from '../../domain/types'
import { LIMITS } from '../../domain/input-rules'
import { byPreference, VENDOR_CATEGORIES, VENDOR_MACHINES, vendorFilterFields, vendorIssues, type VendorCategory, type VendorIssues } from '../../domain/vendor-fields'
import { PageHeading, SearchBox, shortDate, StatusBadge, VendorTypes } from '../../shared/components/ui'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { ListHeader } from '../../shared/components/ListHeader'
import { useListFilters } from '../../shared/components/Filters'
import { tw } from '../../shared/styles/classes'
import { createVendor, deleteVendor, listVendors, saveVendor, trimmed, type NewVendor, type VendorDirectory } from './vendors-api'
import { VendorProfile } from '../vendors/VendorProfile'
import { PurchaseVendorProfile } from '../vendors/PurchaseVendorProfile'
import { Select } from '../../shared/ui/Select'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Affix, Field, FieldError } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Check } from '../../shared/ui/Choice'
import { CountTabs } from '../../shared/ui/CountTabs'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'

const emptyForm: NewVendor = { name: '', email: '', phone: '', gstNumber: '', city: '', address: '', categories: [], contactPerson: '', alternatePhone: '', preferenceRank: null, machines: {}, qualityRating: null, deliveryRating: null, areaOfWork: '', remarks: '', transitDays: null }
export const fieldLabels: Record<string, string> = {
  name: 'Company name', email: 'Email', phone: 'Phone', gstNumber: 'GST number', city: 'City', address: 'Address', status: 'Status',
  categories: 'Vendor type', contactPerson: 'Contact person', alternatePhone: 'Alternate phone', preferenceRank: 'Preference rank', machines: 'Machines',
  qualityRating: 'Quality rating', deliveryRating: 'On-time delivery rating', areaOfWork: 'Area of work', remarks: 'Remarks', transitDays: 'Transit days',
}
const detailsOf = (vendor: Vendor): NewVendor => ({
  name: vendor.name, email: vendor.email, phone: vendor.phone ?? '', gstNumber: vendor.gstNumber ?? '', city: vendor.city ?? '', address: vendor.address ?? '',
  categories: vendor.categories ?? [], contactPerson: vendor.contactPerson ?? '', alternatePhone: vendor.alternatePhone ?? '', preferenceRank: vendor.preferenceRank ?? null,
  machines: vendor.machines ?? {}, qualityRating: vendor.qualityRating ?? null, deliveryRating: vendor.deliveryRating ?? null, areaOfWork: vendor.areaOfWork ?? '', remarks: vendor.remarks ?? '', transitDays: vendor.transitDays ?? null,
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
  const form = useRef<HTMLFieldSetElement>(null)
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
/** `locked`: a type that stays ticked (Purchase Major's vendors are always Hardware). */
function VendorFields({ fields, onChange, phoneRequired, issues, locked }: { fields: NewVendor; onChange: (fields: NewVendor) => void; phoneRequired: boolean; issues: VendorIssues; locked?: VendorCategory }) {
  const text = (key: 'name' | 'email' | 'phone' | 'gstNumber' | 'city' | 'contactPerson' | 'alternatePhone', label: string, required = false, type = 'text') => <Field label={label} optional={!required} error={issues[key]}><input type={type} aria-required={required || undefined} value={fields[key]} maxLength={limits[key]} onChange={(event) => onChange({ ...fields, [key]: event.target.value })} /></Field>
  const area = (key: 'address' | 'areaOfWork' | 'remarks', label: string, hint?: string) => <Field className="ui-wide" label={label} optional hint={hint} error={issues[key]}><textarea rows={key === 'address' ? 3 : 2} maxLength={LIMITS.longText} value={fields[key]} onChange={(event) => onChange({ ...fields, [key]: event.target.value })} /></Field>
  const rating = (key: 'qualityRating' | 'deliveryRating', label: string) => <Field label={label}><Select value={fields[key] ?? ''} onChange={(event) => onChange({ ...fields, [key]: event.target.value ? Number(event.target.value) : null })}><option value="">Not rated</option>{Array.from({ length: 10 }, (_, index) => index + 1).map((score) => <option key={score} value={score}>{score} / 10</option>)}</Select></Field>
  const toggle = (category: VendorCategory) => onChange({ ...fields, categories: fields.categories.includes(category) ? fields.categories.filter((item) => item !== category) : [...fields.categories, category] })
  const count = (value: string) => Math.max(0, Math.min(99, Math.trunc(Number(value) || 0)))
  return <>
    <Group title="Company and contact" columns={2}>
      <div className="ui-wide">{text('name', 'Company name', true)}</div>
      {text('contactPerson', 'Contact person')}
      {text('email', 'Email for RFQs and orders', true, 'email')}
      {text('phone', 'Phone', phoneRequired, 'tel')}
      {text('alternatePhone', 'Alternate phone', false, 'tel')}
      {text('gstNumber', 'GST')}
      {text('city', 'City')}
      <Field label="Transit days to our plant" optional hint="e.g. 4 from Pune. Fills each new STD quote from this vendor; any quote can change it.">
        <Affix after="days"><input type="number" inputMode="numeric" min={0} max={90} step={1} placeholder="e.g. 4" value={fields.transitDays ?? ''} onChange={(event) => onChange({ ...fields, transitDays: event.target.value === '' ? null : Math.max(0, Math.min(90, Math.trunc(Number(event.target.value)) || 0)) })} /></Affix>
      </Field>
      {area('address', 'Address')}
    </Group>
    <Group title="Work">
      <fieldset><legend className="mb-2 p-0 text-body font-semibold">Vendor type</legend><div className="flex flex-wrap gap-x-7 gap-y-2.5">{VENDOR_CATEGORIES.map((category) => <Check key={category} checked={fields.categories.includes(category)} disabled={category === locked} onChange={() => toggle(category)}>{category}</Check>)}</div>{issues.categories ? <FieldError>{issues.categories}</FieldError> : <div className="pt-2"><p className="ui-field-hint">{locked ? `Purchase adds ${locked} vendors. Tick any other type that also applies.` : 'Choose every type that applies.'}</p></div>}</fieldset>
      {area('areaOfWork', 'Area of work', 'For example: plating, powder coating, SS sheets and rods.')}
    </Group>
    <Group title="Machines" line="How many of each machine the vendor runs. Leave blank for none.">
      <div className="ui-counts">{VENDOR_MACHINES.map((machine) => <Field key={machine} label={machine}><input type="number" inputMode="numeric" min={0} max={99} step={1} placeholder="0" value={fields.machines[machine] || ''} onChange={(event) => onChange({ ...fields, machines: { ...fields.machines, [machine]: count(event.target.value) } })} /></Field>)}</div>
    </Group>
    <Group title="Rating and notes" columns={3}>
      <Field label="Preference rank" optional hint="1 = most preferred"><input type="number" inputMode="numeric" min={1} max={999} step={1} value={fields.preferenceRank ?? ''} onChange={(event) => onChange({ ...fields, preferenceRank: event.target.value ? Math.max(1, Math.min(999, Math.trunc(Number(event.target.value)) || 1)) : null })} /></Field>
      {rating('qualityRating', 'Quality rating')}
      {rating('deliveryRating', 'On-time delivery rating')}
      {area('remarks', 'Remarks')}
    </Group>
  </>
}

/** A vendor whose type includes Hardware: the only ones Purchase Major buys STD parts from. */
export const isHardwareVendor = (vendor: Pick<Vendor, 'categories'>) => !!vendor.categories?.includes('Hardware')

/** `vendors` (the directory, when loaded) lets the form refuse an email another vendor already uses. */
export function VendorCreateDialog({ onClose, onCreated, vendors, hardwareOnly = false }: { onClose: () => void; onCreated: (vendor: Vendor) => void; vendors?: Vendor[]; hardwareOnly?: boolean }) {
  const [fields, setFields] = useState<NewVendor>(() => hardwareOnly ? { ...emptyForm, categories: ['Hardware'] } : emptyForm)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const checks = useVendorChecks(fields, { phoneRequired: true, vendors })
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError('')
    if (!checks.check()) return
    setBusy(true)
    try { onCreated(await createVendor(fields)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not add vendor.') } finally { setBusy(false) }
  }
  return <Window id="new-vendor" size="l" title="Add vendor" line="A vendor code is assigned when you save." closeLabel="Close add vendor" busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" busy={busy} busyLabel="Adding…">Add vendor</Button></>}>
    <fieldset ref={checks.form} disabled={busy}><VendorFields fields={fields} onChange={setFields} phoneRequired issues={checks.shown} locked={hardwareOnly ? 'Hardware' : undefined} /></fieldset>
    {(checks.summary || error) && <Message>{checks.summary || error}</Message>}
  </Window>
}

/**
 * Every detail is editable without a reason; the server logs each change with the acting person's name and time.
 * `vendors` (the directory, when loaded) lets the form refuse a changed email another vendor already uses.
 */
export function VendorEditor({ vendor, onSaved, onDelete, vendors, hardwareOnly = false }: { vendor: Vendor; onSaved: (vendor: Vendor) => void; onDelete?: () => void; vendors?: Vendor[]; hardwareOnly?: boolean }) {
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
  return <form noValidate className={`${tw('surface')} max-w-[760px] p-5 md:p-6`} aria-label="Vendor details editor" onSubmit={(event) => void submit(event)}>
    <h2 className="mb-1 text-head font-semibold">Vendor details</h2>
    <p className="mb-5 text-body text-muted">Changes are saved to the vendor history with your name and the time.</p>
    <fieldset ref={checks.form} disabled={busy} className="grid min-w-0 gap-6"><VendorFields fields={fields} onChange={setFields} phoneRequired={false} issues={checks.shown} locked={hardwareOnly ? 'Hardware' : undefined} /></fieldset>
    {(checks.summary || error) && <Message className="mt-5">{checks.summary || error}</Message>}
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
      {onDelete ? <Button kind="reject" icon={I.trash} disabled={busy} onClick={onDelete}>Delete vendor</Button> : <span />}
      <div className="flex gap-3"><Button disabled={!dirty || busy} onClick={() => { setFields(original); setError(''); checks.reset() }}>Reset</Button><Button type="submit" kind="main" disabled={!dirty} busy={busy} busyLabel="Saving…">Save details</Button></div>
    </div>
  </form>
}

export function DeleteVendorDialog({ vendor, onClose, onDeleted }: { vendor: Vendor; onClose: () => void; onDeleted: (vendor: Vendor) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Window id="delete-vendor" question="problem" title={`Delete ${vendor.name}?`} busy={busy} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="delete" icon={I.trash} busy={busy} busyLabel="Deleting…" onClick={async () => { setBusy(true); setError(''); try { onDeleted(await deleteVendor(vendor)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not delete vendor.') } finally { setBusy(false) } }}>Delete vendor</Button></>}>
    <p>{vendor.code} can no longer be chosen for RFQs or orders. Its details, emails and history are kept, and it stays visible under <b className="text-ink">Deleted</b>.</p>
    {error && <Message onClose={() => setError('')}>{error}</Message>}
  </Window>
}

export function DirectorVendorsPage({ mode = 'director' }: { mode?: 'director' | 'purchase' }) {
  const purchase = mode === 'purchase'
  const base = purchase ? '/purchase/vendors' : '/director/vendors'
  const { code } = useParams()
  const [data, setData] = useState<VendorDirectory>({ vendors: [], history: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const notify = useNotify()
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'active' | 'deleted'>('active')
  const reload = async () => { setData(await listVendors()) }
  useEffect(() => { let live = true; listVendors().then((value) => { if (live) setData(value) }).catch((failure) => { if (live) setError(failure.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [])
  const saved = (vendor: Vendor, message = purchase ? `${vendor.name} added. Available for STD purchasing when you return to your sheet.` : `${vendor.name} saved. Available to PPC when its workspace refreshes.`) => { setData((current) => ({ ...current, vendors: [...current.vendors.filter((item) => item.code !== vendor.code), vendor].sort((a, b) => a.code.localeCompare(b.code)) })); setCreating(false); notify('success', message); void reload().catch((failure) => setError(failure.message)) }
  // Purchase Major buys STD parts from Hardware vendors only, so its directory lists only those.
  const listed = purchase ? data.vendors.filter(isHardwareVendor) : data.vendors
  const counts = { active: listed.filter((vendor) => !vendor.deletedAt).length, deleted: listed.filter((vendor) => vendor.deletedAt).length }
  const searched = listed.filter((vendor) => (view === 'deleted') === !!vendor.deletedAt
    && [vendor.code, vendor.name, vendor.city, vendor.email, vendor.contactPerson, vendor.areaOfWork, ...(vendor.categories ?? [])].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const filterFields = useMemo(() => vendorFilterFields(true), [])
  const filters = useListFilters(filterFields, searched)
  // Every column sorts; the normal order is by preference.
  const sort = useSheetSort<Vendor>({
    code: { value: (vendor) => vendor.code },
    name: { value: (vendor) => vendor.name },
    type: { value: (vendor) => (vendor.categories ?? []).join(', ') },
    contact: { value: (vendor) => vendor.contactPerson?.trim() },
    rank: { value: (vendor) => vendor.preferenceRank },
    city: { value: (vendor) => vendor.city?.trim() },
    email: { value: (vendor) => vendor.email?.trim() },
    phone: { value: (vendor) => view === 'deleted' ? vendor.deletedAt : vendor.phone?.trim() },
  })
  const visible = sort.apply(filters.apply(searched).sort(byPreference))
  // One vendor opens the shared profile page; saving or deleting there keeps this list current.
  if (code) return purchase ? <PurchaseVendorProfile code={code} backTo={base} vendors={data.vendors} hardwareOnly /> : <VendorProfile code={code} mode="director" backTo={base} vendors={data.vendors} onChanged={(vendor) => setData((current) => ({ ...current, vendors: [...current.vendors.filter((item) => item.code !== vendor.code), vendor].sort((a, b) => a.code.localeCompare(b.code)) }))} />
  return <>
    <PageHeading eyebrow={purchase ? 'PURCHASE / VENDORS' : 'DIRECTOR / VENDORS'} title="Vendor directory" aside={<button type="button" className={tw('button button-primary')} onClick={() => setCreating(true)}><I.plus size={16} />Add vendor</button>} />
    {error && <Message className="mb-4" onClose={() => setError('')} action={{ label: 'Refresh directory', onSelect: () => { setError(''); void reload().catch((failure) => setError(failure.message)) } }}>{error}</Message>}
    {loading ? <p role="status" className="p-6 text-muted">Loading vendors…</p> : <section className={tw('surface table-surface')}>
      <ListHeader
        title={purchase ? 'Hardware vendors' : 'Suppliers'}
        count={counts.active}
        download={{ name: view === 'deleted' ? 'Deleted vendors' : 'Vendors' }}
        tabs={<CountTabs label="Vendor status" value={view} onChange={setView} tabs={[{ key: 'active', label: 'Active', count: counts.active }, { key: 'deleted', label: 'Deleted', count: counts.deleted }]} />}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search vendor, contact, city, or work" />}
        filters={filters}
        meta={<span><b>{visible.length}</b> of {view === 'deleted' ? counts.deleted : counts.active} vendors</span>}
      />
      <ScrollableTable><table className={tw('data-table vendor-table')}><thead><tr><SortHead sort={sort} name="code" label="Vendor code" className={tw('sticky-col sticky-head')} /><SortHead sort={sort} name="name" label="Vendor name" /><SortHead sort={sort} name="type" label="Type" /><SortHead sort={sort} name="contact" label="Contact person" /><SortHead sort={sort} name="rank" label="Rank" className={tw('number-col')} /><SortHead sort={sort} name="city" label="City" /><SortHead sort={sort} name="email" label="Email" /><SortHead sort={sort} name="phone" label={view === 'deleted' ? 'Deleted' : 'Phone'} /><th className={tw('action-col')} data-export="skip">Action</th></tr></thead><tbody>{visible.map((vendor) => <tr key={vendor.code}><td className={tw('sticky-col sticky-body')}><span className={tw('part-code')}>{vendor.code}</span></td><td><strong>{vendor.name}</strong></td><td><VendorTypes vendor={vendor} /></td><td>{vendor.contactPerson || '—'}</td><td className={tw('number-col')}>{vendor.preferenceRank ?? '—'}</td><td>{vendor.city || '—'}</td><td>{vendor.email}</td><td>{vendor.deletedAt ? <StatusBadge tone="red">{shortDate(vendor.deletedAt)}</StatusBadge> : vendor.phone || '—'}</td><td className={tw('action-col')}><Link className={tw('table-action')} aria-label={`Open vendor ${vendor.name}`} to={`${base}/${encodeURIComponent(vendor.code)}`}><I.open size={15} /></Link></td></tr>)}</tbody></table></ScrollableTable>
      {!visible.length && <p className="p-8 text-center text-body text-muted">{search || filters.active ? <>No matching vendors. <button type="button" className={tw('text-link')} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></> : view === 'deleted' ? 'No deleted vendors.' : purchase ? 'No Hardware vendors yet. Add one, or ask the Director to mark a vendor\'s type as Hardware.' : 'No vendors yet.'}</p>}
    </section>}
    {creating && <VendorCreateDialog vendors={data.vendors} hardwareOnly={purchase} onClose={() => setCreating(false)} onCreated={(vendor) => saved(vendor)} />}
  </>
}
