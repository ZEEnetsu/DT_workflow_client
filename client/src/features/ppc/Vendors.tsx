import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { useDemo } from '../../state/store'
import { VendorProfile } from '../vendors/VendorProfile'
import { emailPartIds } from '../../domain/mail'
import { VendorTypes } from '../../shared/components/ui'
import { useListFilters } from '../../shared/components/Filters'
import { byPreference, vendorFilterFields } from '../../domain/vendor-fields'
import { StatusLine } from '../../shared/frame/page-frame'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { Nil } from '../../shared/ui/Status'
import { VendorDetailsDialog } from './VendorDetails'

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** Everyone PPC buys from. A press on a row shows the vendor's details; Open goes to the vendor's own page. */
export function VendorListPage() {
  const { state, loadedAt } = useDemo()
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
  const showAll = () => { setSearch(''); filters.clear() }

  return <>
    <SheetPage
      title="Vendors"
      line="Everyone you buy from"
      search={{ value: search, onChange: setSearch, placeholder: 'Search vendor, code, city, type, or work' }}
      filters={filters}
      download={{ name: 'Vendors' }}
      loadedAt={loadedAt}
    >
      <SheetTable list width={1080} state={!visible.length && <SheetState noun="vendors" filtered={vendors.length > 0} onShowAll={showAll} title="No vendors yet">The Director adds vendors.</SheetState>}>
        <thead><tr>
          <th className="ui-name-col" data-export-columns="Vendor code|Vendor name">Vendor</th>
          <th>Type</th>
          <th className="ui-num">Rank</th>
          <th>City</th>
          <th>Email</th>
          <th>Phone</th>
          <th className="ui-num">RFQ parts</th>
          <th className="ui-num">Orders</th>
          <th className="ui-go" data-export="skip"><span className="sr-only">Open</span></th>
        </tr></thead>
        <tbody>{visible.map((vendor) => {
          const vendorRfqs = new Set(rfqs.filter((email) => email.vendorCode === vendor.code).flatMap(emailPartIds).filter((id) => machinePartIds.has(id))).size
          const vendorOrders = new Set(orders.filter((email) => email.vendorCode === vendor.code).flatMap(emailPartIds).filter((id) => machinePartIds.has(id))).size
          // A press on the row shows the vendor's details; the name is the keyboard way in, Open goes to the full page.
          return <tr key={vendor.code} data-open="" data-selected={opened === vendor.code || undefined} onClick={() => setOpened(vendor.code)}>
            <td className="ui-name-col">
              <strong><button type="button" className="ui-link" data-quiet="" data-export-part="Vendor name" aria-label={`View details of ${vendor.name}`} onClick={(event) => { event.stopPropagation(); setOpened(vendor.code) }}>{vendor.name}</button></strong>
              <small className="tabular-nums" data-export-part="Vendor code">{vendor.code}</small>
            </td>
            <td><VendorTypes vendor={vendor} /></td>
            <td className="ui-num">{vendor.preferenceRank ?? <Nil />}</td>
            <td>{vendor.city || <Nil />}</td>
            <td>{vendor.email || <Nil />}</td>
            <td className="whitespace-nowrap">{vendor.phone || <Nil />}</td>
            <td className="ui-num">{vendorRfqs}</td>
            <td className="ui-num">{vendorOrders}</td>
            <td className="ui-go" data-export="skip"><Link className="ui-link" onClick={(event) => event.stopPropagation()} aria-label={`Open vendor ${vendor.name}`} to={`/ppc/vendors/${vendor.code}`}>Open</Link></td>
          </tr>
        })}</tbody>
      </SheetTable>
    </SheetPage>
    <StatusLine><p className="ui-foot" role="status">{visible.length === vendors.length ? '' : `${visible.length} of `}{plural(vendors.length, 'vendor')} · {plural(rfqs.length, 'RFQ email')}, {plural(orders.length, 'order email')} for this order</p></StatusLine>
    {openedVendor && <VendorDetailsDialog vendor={openedVendor} onClose={() => setOpened(undefined)} />}
  </>
}

export function VendorDetailPage() {
  const { code = '' } = useParams()
  return <VendorProfile code={code} mode="ppc" backTo="/ppc/vendors" />
}
