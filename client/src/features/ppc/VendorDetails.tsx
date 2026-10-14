import { useState } from 'react'
import { Link } from 'react-router'
import { Info, Mail, MapPin, Phone, UserRound, X } from 'lucide-react'
import type { Vendor } from '../../domain/types'
import { ratingLabel, VENDOR_MACHINES } from '../../domain/vendor-fields'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { shortDate, StatusBadge, VendorTypes } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'

const Detail = ({ label, children }: { label: string; children: React.ReactNode }) =>
  <div><dt className={tw('field-label')}>{label}</dt><dd className="mt-1 break-words text-ink">{children}</dd></div>

/** Every machine of the register, so PPC sees what a vendor lacks as well as what it has. */
export function VendorMachines({ vendor }: { vendor: Pick<Vendor, 'machines'> }) {
  return <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-xs sm:grid-cols-3">
    {VENDOR_MACHINES.map((machine) => <Detail key={machine} label={machine}>{vendor.machines?.[machine] || <span className={tw('muted-cell')}>—</span>}</Detail>)}
  </dl>
}

const Section = ({ title, children }: { title: string; children: React.ReactNode }) =>
  <section className="border-t border-line pt-4"><h3 className={`${tw('section-kicker')} mb-3`}>{title}</h3>{children}</section>

/** A vendor's contact, machines and ratings, opened from the vendor list and the vendor pickers. */
export function VendorDetailsDialog({ vendor, onClose }: { vendor: Vendor; onClose: () => void }) {
  const modal = useModal(onClose, false)
  const missing = <span className={tw('muted-cell')}>Not provided</span>
  // Clicks, keys and Escape stay inside the dialog: it can sit in a sheet cell, a table row or another dialog, which react to them.
  const stop = (event: React.SyntheticEvent) => event.stopPropagation()
  return <dialog {...modal} onCancel={(event) => { stop(event); modal.onCancel(event) }} aria-labelledby={`vendor-details-${vendor.code}`} className={`${dialogClass} max-w-[720px] text-left`}
    onClick={stop} onMouseDown={stop} onDoubleClick={stop} onKeyDown={stop}>
    <div className="mb-5 flex items-start justify-between gap-4">
      <div><span className={tw('section-kicker')}>VENDOR PROFILE</span><h2 id={`vendor-details-${vendor.code}`} className="mt-2 text-xl font-bold">{vendor.name}</h2>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted"><span>{vendor.code}</span><VendorTypes vendor={vendor} />{vendor.deletedAt && <StatusBadge tone="red">Deleted {shortDate(vendor.deletedAt)}</StatusBadge>}</div></div>
      <button type="button" className={tw('icon-button')} aria-label="Close vendor details" onClick={onClose}><X size={18} /></button>
    </div>
    <div className="grid gap-5">
      <Section title="CONTACT"><dl className="grid gap-x-6 gap-y-4 text-xs sm:grid-cols-2">
        <Detail label="Contact person"><span className="inline-flex items-center gap-1.5"><UserRound size={14} className="text-muted" />{vendor.contactPerson || missing}</span></Detail>
        <Detail label="Email"><span className="inline-flex items-center gap-1.5"><Mail size={14} className="text-muted" />{vendor.email ? <a className={tw('text-link')} href={`mailto:${vendor.email}`}>{vendor.email}</a> : missing}</span></Detail>
        <Detail label="Phone"><span className="inline-flex items-center gap-1.5"><Phone size={14} className="text-muted" />{vendor.phone || missing}</span></Detail>
        <Detail label="Alternate phone"><span className="inline-flex items-center gap-1.5"><Phone size={14} className="text-muted" />{vendor.alternatePhone || missing}</span></Detail>
        <Detail label="Address"><span className="inline-flex items-center gap-1.5"><MapPin size={14} className="shrink-0 text-muted" />{[vendor.address, vendor.city].filter(Boolean).join(', ') || missing}</span></Detail>
        <Detail label="GST number">{vendor.gstNumber || missing}</Detail>
      </dl></Section>
      <Section title="MACHINES"><VendorMachines vendor={vendor} /></Section>
      <Section title="WORK & RATING"><dl className="grid gap-x-6 gap-y-4 text-xs sm:grid-cols-2">
        <Detail label="Area of work">{vendor.areaOfWork || '—'}</Detail>
        <Detail label="Preference rank">{vendor.preferenceRank ? `${vendor.preferenceRank} (1 = most preferred)` : 'Not ranked'}</Detail>
        <Detail label="Quality rating">{vendor.qualityRating ? ratingLabel(vendor.qualityRating) : 'Not rated'}</Detail>
        <Detail label="On-time delivery">{vendor.deliveryRating ? ratingLabel(vendor.deliveryRating) : 'Not rated'}</Detail>
        <div className="sm:col-span-2"><Detail label="Remarks">{vendor.remarks || '—'}</Detail></div>
      </dl></Section>
    </div>
    <div className="mt-6 flex justify-end gap-3"><Link className={tw('button button-secondary')} to={`/ppc/vendors/${vendor.code}`}>Open vendor page</Link><button type="button" className={tw('button button-primary')} onClick={onClose}>Close</button></div>
  </dialog>
}

/**
 * Opens a vendor's details from inside a sheet cell, table or form. Its events stay here, so the
 * sheet neither selects nor edits the cell, and a surrounding form is not submitted.
 */
export function VendorInfoButton({ vendor, text }: { vendor: Vendor; text?: string }) {
  const [open, setOpen] = useState(false)
  const stop = (event: React.SyntheticEvent) => event.stopPropagation()
  return <span className="inline-flex" onClick={stop} onMouseDown={stop} onDoubleClick={stop} onKeyDown={stop}>
    {text
      ? <button type="button" className={tw('text-link')} aria-label={`View details of ${vendor.name}`} onClick={() => setOpen(true)}>{text}</button>
      : <button type="button" className={`${tw('icon-button')} !size-6`} aria-label={`View details of ${vendor.name}`} title="Vendor details" onClick={() => setOpen(true)}><Info size={14} /></button>}
    {open && <VendorDetailsDialog vendor={vendor} onClose={() => setOpen(false)} />}
  </span>
}
