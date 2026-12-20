import { useState } from 'react'
import { Link } from 'react-router'
import { I } from '../../shared/ui/icons'
import type { Vendor } from '../../domain/types'
import { MachineTiles, RatingGauge } from '../vendors/VendorVisuals'
import { shortDate, VendorTypes } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Status } from '../../shared/ui/Status'
import { Facts, Section } from '../../shared/ui/Details'

/** A vendor's contact, machines and ratings, opened from the vendor list and the vendor pickers. */
export function VendorDetailsDialog({ vendor, onClose }: { vendor: Vendor; onClose: () => void }) {
  const missing = <span className={tw('muted-cell')}>Not provided</span>
  return <Window id={`vendor-details-${vendor.code}`} size="l" contained title={vendor.name} line={<span className="inline-flex flex-wrap items-center gap-x-2">{vendor.code}<VendorTypes vendor={vendor} />{vendor.deletedAt && <Status signal="problem">Deleted {shortDate(vendor.deletedAt)}</Status>}</span>} closeLabel="Close vendor details" onClose={onClose}
    actions={<><Link className={tw('button button-secondary')} to={`/ppc/vendors/${vendor.code}`}>Open vendor page</Link><Button kind="main" onClick={onClose}>Close</Button></>}>
    <Section title="Contact"><Facts items={[
      ['Contact person', vendor.contactPerson || missing],
      ['Email', vendor.email ? <a className={tw('text-link')} href={`mailto:${vendor.email}`}>{vendor.email}</a> : missing],
      ['Phone', [vendor.phone, vendor.alternatePhone].filter(Boolean).join(', ') || missing],
      ['Address', [vendor.address, vendor.city].filter(Boolean).join(', ') || missing],
      ['GST number', vendor.gstNumber || missing],
    ]} /></Section>
    <Section title="Work and rating"><div className="grid items-center gap-6 sm:grid-cols-[auto_minmax(0,1fr)]">
      <div className="flex gap-5"><RatingGauge label="Quality" value={vendor.qualityRating} size={80} /><RatingGauge label="On-time delivery" value={vendor.deliveryRating} size={80} /></div>
      <Facts items={[
        ['Preference rank', vendor.preferenceRank ? `#${vendor.preferenceRank} (1 = most preferred)` : 'Not ranked'],
        ['Area of work', vendor.areaOfWork],
        ['Remarks', vendor.remarks],
      ]} />
    </div></Section>
    <Section title="Machines"><MachineTiles vendor={vendor} /></Section>
  </Window>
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
      : <button type="button" className={`${tw('icon-button')} !size-6`} aria-label={`View details of ${vendor.name}`} title="Vendor details" onClick={() => setOpen(true)}><I.info size={14} /></button>}
    {open && <VendorDetailsDialog vendor={vendor} onClose={() => setOpen(false)} />}
  </span>
}
