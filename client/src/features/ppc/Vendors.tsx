import { tw } from '../../shared/styles/classes'
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, ArrowUpRight, Building2, Mail, Truck } from 'lucide-react'
import { useDemo } from '../../state/store'
import { VendorProfile } from '../vendors/VendorProfile'
import { emailPartIds } from '../../domain/mail'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { PageHeading, SearchBox, StatCard, VendorTypes } from '../../shared/components/ui'
import { ListHeader } from '../../shared/components/ListHeader'
import { useListFilters } from '../../shared/components/Filters'
import { byPreference, vendorFilterFields } from '../../domain/vendor-fields'
import { VendorDetailsDialog } from './VendorDetails'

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
    <PageHeading eyebrow="PPC / DIRECTORY" title="Vendor directory" aside={<Link className={tw("button button-secondary")} to="/ppc"><ArrowLeft size={16} /> Back to PPC</Link>} />
    <div className={tw("stat-grid stat-grid-three")}><StatCard icon={<Building2 size={19} />} label="Vendor records" value={vendors.length} detail="Supplier directory" /><StatCard icon={<Mail size={19} />} label="RFQ emails" value={rfqs.length} detail="Quotation request messages" tone="purple" /><StatCard icon={<Truck size={19} />} label="Order emails" value={orders.length} detail="Purchase order messages" tone="green" /></div>
    <section className={tw("surface table-surface")}><ListHeader title="Vendors" count={vendors.length} download={{ name: "Vendors" }} search={<SearchBox value={search} onChange={setSearch} placeholder="Search vendor, code, city, type, or work" />} filters={filters} meta={<span><b>{visible.length}</b> of {vendors.length} vendors</span>} /><ScrollableTable><table className={tw("data-table vendor-table")}><thead><tr><th className={tw("sticky-col sticky-head")}>Vendor code</th><th>Vendor name</th><th>Type</th><th className={tw("number-col")}>Rank</th><th>City</th><th>Email</th><th>Phone</th><th className={tw("number-col")}>RFQ parts</th><th className={tw("number-col")}>Orders</th><th className={tw("action-col")} data-export="skip">Action</th></tr></thead><tbody>{visible.map((vendor) => {
      const vendorRfqs = new Set(rfqs.filter((email) => email.vendorCode === vendor.code).flatMap(emailPartIds).filter((id) => machinePartIds.has(id))).size
      const vendorOrders = new Set(orders.filter((email) => email.vendorCode === vendor.code).flatMap(emailPartIds).filter((id) => machinePartIds.has(id))).size
      // Clicking a row shows the vendor's details; the name is the keyboard way in, the arrow opens the full page.
      return <tr className={`${tw("part-row")} cursor-pointer`} key={vendor.code} onClick={() => setOpened(vendor.code)}><td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{vendor.code}</span></td><td><button type="button" className={`${tw("text-link")} !text-[13px] !text-ink`} aria-label={`View details of ${vendor.name}`} onClick={(event) => { event.stopPropagation(); setOpened(vendor.code) }}>{vendor.name}</button></td><td><VendorTypes vendor={vendor} /></td><td className={tw("number-col")}>{vendor.preferenceRank ?? '—'}</td><td>{vendor.city}</td><td>{vendor.email}</td><td>{vendor.phone}</td><td className={tw("number-col")}>{vendorRfqs}</td><td className={tw("number-col")}>{vendorOrders}</td><td className={tw("action-col")}><Link className={tw("table-action")} onClick={(event) => event.stopPropagation()} aria-label={'Open vendor ' + vendor.name} title={'Open ' + vendor.name} to={`/ppc/vendors/${vendor.code}`}><ArrowUpRight size={15} /></Link></td></tr>
    })}</tbody></table>{!visible.length && <div className={tw("empty-table")}>No vendors match. <button type="button" className={tw("text-link")} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></div>}</ScrollableTable></section>
    {openedVendor && <VendorDetailsDialog vendor={openedVendor} onClose={() => setOpened(undefined)} />}
  </>
}

export function VendorDetailPage() {
  const { code = '' } = useParams()
  return <VendorProfile code={code} mode="ppc" backTo="/ppc/vendors" />
}
