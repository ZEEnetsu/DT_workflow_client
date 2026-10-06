import { tw } from '../../shared/styles/classes'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, ArrowUpRight, Building2, Check, Mail, MapPin, Phone, Search, Truck, X } from 'lucide-react'
import { useDemo } from '../../state/store'
import { emailPartIds } from '../../domain/mail'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import type { Vendor } from '../../domain/types'
import { EmailRecordDetail, Field, PageHeading, PartPreview, shortDate, StatCard, StatusBadge } from '../../shared/components/ui'

export function VendorListPage() {
  const { state } = useDemo()
  const vendors = state.vendors
  const [search, setSearch] = useState('')
  const visible = vendors.filter((vendor) => `${vendor.code} ${vendor.name} ${vendor.city}`.toLowerCase().includes(search.toLowerCase()))
  const machinePartIds = new Set(state.parts.filter((part) => part.machineCode === state.selectedMachineCode).map((part) => part.id))
  const rfqs = state.emails.filter((email) => email.kind === 'RFQ' && emailPartIds(email).some((id) => machinePartIds.has(id)))
  const orders = state.emails.filter((email) => email.kind === 'ORDER' && emailPartIds(email).some((id) => machinePartIds.has(id)))

  return <>
    <PageHeading eyebrow={`PPC / SOURCING / ${state.selectedMachineCode}`} title="Vendor directory" description="Suppliers with quotation and order activity for the selected machine." aside={<Link className={tw("button button-secondary")} to="/ppc"><ArrowLeft size={16} /> Back to PPC</Link>} />
    <div className={tw("stat-grid stat-grid-three")}><StatCard icon={<Building2 size={19} />} label="Vendor records" value={vendors.length} detail="Supplier directory" /><StatCard icon={<Mail size={19} />} label="RFQ emails" value={rfqs.length} detail="Quotation request messages" tone="purple" /><StatCard icon={<Truck size={19} />} label="Order emails" value={orders.length} detail="Purchase order messages" tone="green" /></div>
    <section className={tw("surface table-surface")}><div className={tw("surface-topline")}><div><span className={tw("section-kicker")}>SUPPLIER MASTER</span><h2>All vendors</h2><p>Open a vendor to update the email RFQs and orders go to, and to see the parts quoted and ordered.</p></div><span className={tw("count-chip")}>{vendors.length} SUPPLIERS</span></div><div className={tw("list-toolbar")}><label className={tw("search-box")}><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search vendor, code, or city" aria-label="Search vendors" /></label></div><ScrollableTable><table className={tw("data-table vendor-table")}><thead><tr><th className={tw("sticky-col sticky-head")}>Vendor code</th><th>Vendor name</th><th>City</th><th>Email</th><th>Phone</th><th className={tw("number-col")}>RFQ parts</th><th className={tw("number-col")}>Orders</th><th className={tw("action-col")}>Action</th></tr></thead><tbody>{visible.map((vendor) => {
      const vendorRfqs = new Set(rfqs.filter((email) => email.vendorCode === vendor.code).flatMap(emailPartIds).filter((id) => machinePartIds.has(id))).size
      const vendorOrders = new Set(orders.filter((email) => email.vendorCode === vendor.code).flatMap(emailPartIds).filter((id) => machinePartIds.has(id))).size
      return <tr className={tw("part-row")} key={vendor.code}><td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{vendor.code}</span></td><td><strong>{vendor.name}</strong></td><td>{vendor.city}</td><td>{vendor.email}</td><td>{vendor.phone}</td><td className={tw("number-col")}>{vendorRfqs}</td><td className={tw("number-col")}>{vendorOrders}</td><td className={tw("action-col")}><Link className={tw("table-action")} aria-label={'Open vendor ' + vendor.name} title={'Open ' + vendor.name} to={`/ppc/vendors/${vendor.code}`}><ArrowUpRight size={15} /></Link></td></tr>
    })}</tbody></table>{!visible.length && <div className={tw("empty-table")}>No vendors match your search.</div>}</ScrollableTable></section>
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
    <PageHeading eyebrow={`PPC / ${state.selectedMachineCode} / ${vendor.code}`} title={vendor.name} description="Parts on the selected machine sent to this vendor for quotation or ordering." aside={<Link className={tw("button button-secondary")} to="/ppc/vendors"><ArrowLeft size={16} /> All vendors</Link>} />
    <div className={tw("vendor-profile")}><div className={tw("vendor-monogram")}>{vendor.name.split(' ').slice(0, 2).map((word) => word[0]).join('')}</div><div><div className={tw("section-kicker")}>VENDOR PROFILE</div><strong>{vendor.name}</strong><span>{vendor.code}</span></div><div className={tw("vendor-contact")}><div><MapPin size={15} /> {vendor.address}</div><div><Mail size={15} /> {vendor.email}</div><div><Phone size={15} /> {vendor.phone}</div><div>GST: {vendor.gstNumber || 'Not provided'}</div></div></div>
    <VendorContact key={`${vendor.code}-${vendor.email}-${vendor.phone}`} vendor={vendor} />
    <section className={tw("surface table-surface")}><div className={tw("surface-topline")}><div><span className={tw("section-kicker")}>SOURCING HISTORY</span><h2>Parts sent to this vendor</h2><p>RFQ and order outcomes are recorded from sent emails.</p></div><span className={tw("count-chip")}>{records.length} parts</span></div><ScrollableTable><table className={tw("data-table vendor-parts-table")}><thead><tr><th className={tw("sticky-col sticky-head")}>Part no.</th><th>Preview</th><th>Part name</th><th>Assembly</th><th className={tw("number-col")}>Requested</th><th>Outcome</th><th>Last activity</th><th className={tw("action-col")}>Action</th></tr></thead><tbody>{records.map(({ part, messages: partMessages }) => {
      if (!part) return null
      const ordered = partMessages.some((email) => email.kind === 'ORDER')
      const won = part.ppc.vendor?.winningVendorCode === vendor.code
      const latest = [...partMessages].sort((a, b) => b.at.localeCompare(a.at))[0]
      return <tr className={tw("part-row")} key={part.id}><td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{part.partNo}</span></td><td><PartPreview part={part} /></td><td><strong className={tw("part-name")}>{part.partName}</strong></td><td>{part.assemblyName}</td><td className={tw("number-col")}>{part.quantity}</td><td><StatusBadge tone={ordered ? 'green' : won ? 'purple' : 'amber'}>{ordered ? 'Ordered' : won ? 'Selected winner' : 'RFQ sent'}</StatusBadge></td><td>{shortDate(latest?.at)}</td><td className={tw("action-col")}><Link className={tw("table-action")} aria-label={'Open PPC row ' + part.partNo} title={'Open ' + part.partNo} to={`/ppc?part=${part.id}`}><ArrowUpRight size={15} /></Link></td></tr>
    })}</tbody></table>{!records.length && <div className={tw("empty-table")}>No part has been sent to this vendor yet. Choose this vendor on a PPC row and send an RFQ to see it here.</div>}</ScrollableTable></section>
    {!!messages.length && <section className={tw("surface vendor-mail")}><div className={tw("surface-topline")}><div><span className={tw("section-kicker")}>EMAIL ACTIVITY</span><h2>Email records</h2><p>RFQ and order emails sent to this vendor, with the drawing links they received.</p></div></div><div className={tw("sent-list")}>{messages.map((email) => <details key={email.id}><summary><span className={tw(`email-kind kind-${email.kind.toLowerCase()}`)}>{email.kind}</span><strong>{email.subject}</strong><span>{shortDate(email.at)}</span></summary><EmailRecordDetail email={email} /></details>)}</div></section>}
  </>
}

/** Where RFQ and order emails for this vendor go. */
function VendorContact({ vendor }: { vendor: Vendor }) {
  const { updateVendor } = useDemo()
  const [email, setEmail] = useState(vendor.email)
  const [phone, setPhone] = useState(vendor.phone)
  const [reason, setReason] = useState('')
  const dirty = email.trim() !== vendor.email || phone.trim() !== vendor.phone
  return <section className={tw("surface editor-surface")} aria-label={`Contact for ${vendor.name}`}>
    <div className={tw("editor-header")}><div><div className={tw("section-kicker")}>VENDOR CONTACT</div><h2>Email and phone <span>· {vendor.code}</span></h2><p>RFQ and purchase-order emails go to this address, and Google Drive shares the drawings with it.</p></div></div>
    <div className={tw("editor-grid")}>
      <Field label="Email for RFQs and orders"><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="sales@vendor.com" /></Field>
      <Field label="Phone"><input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+91" /></Field>
    </div>
    <div className={tw("editor-actions")}><label className={tw("field-hint")}>Reason <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why is this contact changing?" /></label><button className={tw("button button-ghost")} type="button" disabled={!dirty} onClick={() => { setEmail(vendor.email); setPhone(vendor.phone) }}><X size={16} /> Reset</button><button className={tw("button button-primary")} type="button" disabled={!dirty || !reason.trim()} onClick={() => void updateVendor(vendor.code, { email, phone }, reason)}><Check size={16} /> Save contact</button></div>
  </section>
}
