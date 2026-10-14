import { tw } from '../../shared/styles/classes'
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, ArrowUpRight, Building2, Mail, MapPin, Phone, Truck, UserRound } from 'lucide-react'
import { useDemo } from '../../state/store'
import { emailPartIds } from '../../domain/mail'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { EmailRecordDetail, PageHeading, PartPreview, SearchBox, shortDate, StatCard, StatusBadge, VendorTypes } from '../../shared/components/ui'
import { ListHeader } from '../../shared/components/ListHeader'
import { useListFilters } from '../../shared/components/Filters'
import { byPreference, ratingLabel, vendorFilterFields } from '../../domain/vendor-fields'
import { VendorDetailsDialog, VendorMachines } from './VendorDetails'

export function VendorListPage() {
  const { state } = useDemo()
  // Deleted vendors leave the directory list but keep their detail page and sourcing history.
  const vendors = state.vendors.filter((vendor) => !vendor.deletedAt)
  const [search, setSearch] = useState('')
  const [opened, setOpened] = useState<string>()
  const openedVendor = vendors.find((vendor) => vendor.code === opened)
  const searched = vendors.filter((vendor) => [vendor.code, vendor.name, vendor.city, vendor.contactPerson, vendor.areaOfWork, ...(vendor.categories ?? [])].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const filterFields = useMemo(() => vendorFilterFields(false), [])
  const filters = useListFilters(filterFields, searched)
  const visible = filters.apply(searched).sort(byPreference)
  const machinePartIds = new Set(state.parts.filter((part) => part.machineCode === state.selectedMachineCode).map((part) => part.id))
  const rfqs = state.emails.filter((email) => email.kind === 'RFQ' && emailPartIds(email).some((id) => machinePartIds.has(id)))
  const orders = state.emails.filter((email) => email.kind === 'ORDER' && emailPartIds(email).some((id) => machinePartIds.has(id)))

  return <>
    <PageHeading eyebrow={`PPC / SOURCING / ${state.selectedMachineCode}`} title="Vendor directory" aside={<Link className={tw("button button-secondary")} to="/ppc"><ArrowLeft size={16} /> Back to PPC</Link>} />
    <div className={tw("stat-grid stat-grid-three")}><StatCard icon={<Building2 size={19} />} label="Vendor records" value={vendors.length} detail="Supplier directory" /><StatCard icon={<Mail size={19} />} label="RFQ emails" value={rfqs.length} detail="Quotation request messages" tone="purple" /><StatCard icon={<Truck size={19} />} label="Order emails" value={orders.length} detail="Purchase order messages" tone="green" /></div>
    <section className={tw("surface table-surface")}><ListHeader title="Vendors" count={vendors.length} search={<SearchBox value={search} onChange={setSearch} placeholder="Search vendor, code, city, type, or work" />} filters={filters} meta={<span><b>{visible.length}</b> of {vendors.length} vendors</span>} /><ScrollableTable><table className={tw("data-table vendor-table")}><thead><tr><th className={tw("sticky-col sticky-head")}>Vendor code</th><th>Vendor name</th><th>Type</th><th className={tw("number-col")}>Rank</th><th>City</th><th>Email</th><th>Phone</th><th className={tw("number-col")}>RFQ parts</th><th className={tw("number-col")}>Orders</th><th className={tw("action-col")}>Action</th></tr></thead><tbody>{visible.map((vendor) => {
      const vendorRfqs = new Set(rfqs.filter((email) => email.vendorCode === vendor.code).flatMap(emailPartIds).filter((id) => machinePartIds.has(id))).size
      const vendorOrders = new Set(orders.filter((email) => email.vendorCode === vendor.code).flatMap(emailPartIds).filter((id) => machinePartIds.has(id))).size
      // Clicking a row shows the vendor's details; the name is the keyboard way in, the arrow opens the full page.
      return <tr className={`${tw("part-row")} cursor-pointer`} key={vendor.code} onClick={() => setOpened(vendor.code)}><td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{vendor.code}</span></td><td><button type="button" className={`${tw("text-link")} !text-[13px] !text-ink`} aria-label={`View details of ${vendor.name}`} onClick={(event) => { event.stopPropagation(); setOpened(vendor.code) }}>{vendor.name}</button></td><td><VendorTypes vendor={vendor} /></td><td className={tw("number-col")}>{vendor.preferenceRank ?? '—'}</td><td>{vendor.city}</td><td>{vendor.email}</td><td>{vendor.phone}</td><td className={tw("number-col")}>{vendorRfqs}</td><td className={tw("number-col")}>{vendorOrders}</td><td className={tw("action-col")}><Link className={tw("table-action")} onClick={(event) => event.stopPropagation()} aria-label={'Open vendor ' + vendor.name} title={'Open ' + vendor.name} to={`/ppc/vendors/${vendor.code}`}><ArrowUpRight size={15} /></Link></td></tr>
    })}</tbody></table>{!visible.length && <div className={tw("empty-table")}>No vendors match. <button type="button" className={tw("text-link")} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></div>}</ScrollableTable></section>
    {openedVendor && <VendorDetailsDialog vendor={openedVendor} onClose={() => setOpened(undefined)} />}
  </>
}

export function VendorDetailPage() {
  const { code } = useParams()
  const { state } = useDemo()
  const vendor = state.vendors.find((item) => item.code === code)
  if (!vendor) return <section className={tw("surface not-found")}><h1>Vendor not found</h1><p>This code is not in the supplier directory.</p><Link className={tw("button button-primary")} to="/ppc/vendors">Back to vendors</Link></section>
  const machinePartIds = new Set(state.parts.filter((part) => part.machineCode === state.selectedMachineCode).map((part) => part.id))
  const messages = state.emails.filter((email) => email.vendorCode === vendor.code && emailPartIds(email).some((id) => machinePartIds.has(id)))
  const partIds = [...new Set(messages.flatMap(emailPartIds).filter((id) => machinePartIds.has(id)))]
  const records = partIds.map((partId) => ({
    part: state.parts.find((part) => part.id === partId),
    messages: messages.filter((email) => emailPartIds(email).includes(partId)),
  })).filter((item) => item.part)

  return <>
    <PageHeading eyebrow={`PPC / ${state.selectedMachineCode} / ${vendor.code}`} title={vendor.name} aside={<Link className={tw("button button-secondary")} to="/ppc/vendors"><ArrowLeft size={16} /> All vendors</Link>} />
    <div className={tw("vendor-profile")}><div className={tw("vendor-monogram")}>{vendor.name.split(' ').slice(0, 2).map((word) => word[0]).join('')}</div><div><div className={tw("section-kicker")}>VENDOR PROFILE</div><strong>{vendor.name}</strong><span>{vendor.code}</span>{vendor.deletedAt && <span className="mt-2 block"><StatusBadge tone="red">Deleted {shortDate(vendor.deletedAt)}</StatusBadge></span>}</div><div className={tw("vendor-contact")}>{vendor.contactPerson && <div><UserRound size={15} /> {vendor.contactPerson}</div>}<div><Mail size={15} /> {vendor.email}</div><div><Phone size={15} /> {[vendor.phone, vendor.alternatePhone].filter(Boolean).join(' / ') || 'Not provided'}</div><div><MapPin size={15} /> {[vendor.address, vendor.city].filter(Boolean).join(', ') || 'Not provided'}</div><div>GST: {vendor.gstNumber || 'Not provided'}</div></div></div>
    <section className={`${tw("surface")} mb-5`}><div className={tw("surface-topline")}><div><h2>Capabilities</h2></div></div>
      <dl className="grid gap-x-6 gap-y-4 px-5 pb-5 text-xs sm:grid-cols-2 lg:grid-cols-4">{[
        ['Vendor type', <VendorTypes vendor={vendor} />],
        ['Preference rank', vendor.preferenceRank ? `${vendor.preferenceRank} (1 = most preferred)` : 'Not ranked'],
        ['Area of work', vendor.areaOfWork || '—'],
        ['Quality rating', vendor.qualityRating ? ratingLabel(vendor.qualityRating) : 'Not rated'],
        ['On-time delivery', vendor.deliveryRating ? ratingLabel(vendor.deliveryRating) : 'Not rated'],
        ['Remarks', vendor.remarks || '—'],
      ].map(([label, value]) => <div key={String(label)}><dt className={tw("field-label")}>{label}</dt><dd className="mt-1 break-words text-ink">{value}</dd></div>)}</dl>
    </section>
    <section className={`${tw("surface")} mb-5`}><div className={tw("surface-topline")}><div><h2>Machines</h2></div></div><div className="px-5 pb-5"><VendorMachines vendor={vendor} /></div></section>
    <section className={tw("surface table-surface")}><div className={tw("surface-topline")}><div><h2>Parts sent to this vendor</h2></div><span className={tw("count-chip")}>{records.length} parts</span></div><ScrollableTable><table className={tw("data-table vendor-parts-table")}><thead><tr><th className={tw("sticky-col sticky-head")}>Part no.</th><th>Preview</th><th>Part name</th><th>Assembly</th><th className={tw("number-col")}>Requested</th><th>Outcome</th><th>Last activity</th><th className={tw("action-col")}>Action</th></tr></thead><tbody>{records.map(({ part, messages: partMessages }) => {
      if (!part) return null
      const ordered = partMessages.some((email) => email.kind === 'ORDER')
      const won = part.ppc.vendor?.winningVendorCode === vendor.code
      const latest = [...partMessages].sort((a, b) => b.at.localeCompare(a.at))[0]
      return <tr className={tw("part-row")} key={part.id}><td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{part.partNo}</span></td><td><PartPreview part={part} /></td><td><strong className={tw("part-name")}>{part.partName}</strong></td><td>{part.assemblyName}</td><td className={tw("number-col")}>{part.quantity}</td><td><StatusBadge tone={ordered ? 'green' : won ? 'purple' : 'amber'}>{ordered ? 'Ordered' : won ? 'Selected winner' : 'RFQ sent'}</StatusBadge></td><td>{shortDate(latest?.at)}</td><td className={tw("action-col")}><Link className={tw("table-action")} aria-label={'Open PPC row ' + part.partNo} title={'Open ' + part.partNo} to={`/ppc?part=${part.id}`}><ArrowUpRight size={15} /></Link></td></tr>
    })}</tbody></table>{!records.length && <div className={tw("empty-table")}>No part has been sent to this vendor yet. Choose this vendor on a PPC row and send an RFQ to see it here.</div>}</ScrollableTable></section>
    {!!messages.length && <section className={tw("surface vendor-mail")}><div className={tw("surface-topline")}><div><h2>Email records</h2></div></div><div className={tw("sent-list")}>{messages.map((email) => <details key={email.id}><summary><span className={tw(`email-kind kind-${email.kind.toLowerCase()}`)}>{email.kind}</span><strong>{email.subject}</strong><span>{shortDate(email.at)}</span></summary><EmailRecordDetail email={email} /></details>)}</div></section>}
  </>
}

/** Where RFQ and order emails for this vendor go. */
