import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { I } from '../../shared/ui/icons'
import type { Vendor } from '../../domain/types'
import { VENDOR_MACHINES } from '../../domain/vendor-fields'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { PageHeading, shortDate, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { isHardwareVendor, VendorEditor } from '../director/Vendors'
import { getVendorProfile } from '../director/vendors-api'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { Tag } from '../../shared/ui/Status'

function Detail({ label, value }: { label: string; value?: string | number | null }) {
  return <div className="min-w-0"><dt className={tw('field-label')}>{label}</dt><dd className="mt-1 break-words text-body font-semibold text-ink">{value || <span className="font-normal text-muted">Not provided</span>}</dd></div>
}

/** `hardwareOnly`: Purchase Major's view, which shows only Hardware vendors and keeps Hardware ticked when editing. */
export function PurchaseVendorProfile({ code, backTo, vendors, hardwareOnly = false }: { code: string; backTo: string; vendors: Vendor[]; hardwareOnly?: boolean }) {
  const [vendor, setVendor] = useState<Vendor | null>(null)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useOnChange([code], () => { setVendor(null); setEditing(false); setError(''); setNotice('') })
  useEffect(() => {
    let live = true
    void getVendorProfile(code).then((profile) => { if (!live) return; if (hardwareOnly && !isHardwareVendor(profile.vendor)) setError(`${profile.vendor.name} is not a Hardware vendor, so it isn't used for STD purchasing.`); else setVendor(profile.vendor) }).catch((cause: Error) => { if (live) setError(cause.message) })
    return () => { live = false }
  }, [code])
  const back = <Link to={backTo} className={tw('button button-secondary')}><I.moveLeft size={16} />All vendors</Link>
  if (!vendor) return <><PageHeading eyebrow="PURCHASE / VENDORS" title="Vendor details" aside={back} /><p role={error ? 'alert' : 'status'} className={`${tw('surface')} p-6 text-body ${error ? 'text-danger-ink' : 'text-muted'}`}>{error || 'Loading vendor…'}</p></>
  const machines = VENDOR_MACHINES.filter((machine) => vendor.machines?.[machine]).map((machine) => `${machine} × ${vendor.machines?.[machine]}`)
  return <>
    <PageHeading eyebrow={`PURCHASE / VENDORS / ${vendor.code}`} title={vendor.name} aside={back} />
    <div className="mb-4 flex flex-wrap items-center gap-2"><StatusBadge tone={vendor.deletedAt ? 'red' : 'green'}>{vendor.deletedAt ? `Deleted ${shortDate(vendor.deletedAt)}` : 'Active vendor'}</StatusBadge>{vendor.canEdit && <Tag>Purchase Major can edit</Tag>}</div>
    <PersistentMessage scope={`purchase-vendor-${code}-notice`} text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-body text-positive-ink" />
    <div className="grid gap-4 lg:grid-cols-2">
      <section className={`${tw('surface')} p-5`} aria-label="Company and contact"><h2 className="mb-4 font-bold">Company and contact</h2><dl className="grid gap-4 sm:grid-cols-2">
        <Detail label="Vendor code" value={vendor.code} /><Detail label="Company name" value={vendor.name} />
        <Detail label="Contact person" value={vendor.contactPerson} /><Detail label="Email" value={vendor.email} />
        <Detail label="Phone" value={vendor.phone} /><Detail label="Alternate phone" value={vendor.alternatePhone} />
        <Detail label="GST number" value={vendor.gstNumber} /><Detail label="City" value={vendor.city} />
        <div className="sm:col-span-2"><Detail label="Address" value={vendor.address} /></div>
      </dl></section>
      <section className={`${tw('surface')} p-5`} aria-label="Work and ratings"><h2 className="mb-4 font-bold">Work and ratings</h2><dl className="grid gap-4 sm:grid-cols-2">
        <Detail label="Vendor type" value={vendor.categories?.join(', ')} /><Detail label="Area of work" value={vendor.areaOfWork} />
        <div className="sm:col-span-2"><Detail label="Machines" value={machines.join(', ')} /></div>
        <Detail label="Preference rank" value={vendor.preferenceRank ? `#${vendor.preferenceRank}` : undefined} />
        <Detail label="Quality rating" value={vendor.qualityRating ? `${vendor.qualityRating} / 10` : undefined} />
        <Detail label="On-time delivery rating" value={vendor.deliveryRating ? `${vendor.deliveryRating} / 10` : undefined} />
        <div className="sm:col-span-2"><Detail label="Remarks" value={vendor.remarks} /></div>
      </dl></section>
    </div>
    {vendor.canEdit && !vendor.deletedAt ? <section className="mt-5" aria-label="Edit vendor details">
      {editing ? <VendorEditor key={`${vendor.code}:${vendor.revision ?? 0}`} vendor={vendor} vendors={vendors} hardwareOnly={hardwareOnly} onSaved={(saved) => { setVendor(saved); setEditing(false); setNotice(`${saved.name} updated.`) }} />
        : <button type="button" className={tw('button button-primary')} onClick={() => setEditing(true)}><I.edit size={16} />Edit vendor details</button>}
    </section> : <p className="mt-5 text-body text-muted">Purchase Major can edit only active vendors added by Purchase Major.</p>}
  </>
}
