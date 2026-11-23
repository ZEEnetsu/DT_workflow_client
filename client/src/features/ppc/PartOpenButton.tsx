import { useState } from 'react'
import { PanelRightOpen } from 'lucide-react'
import type { Part } from '../../domain/types'
import { tw } from '../../shared/styles/classes'
import { PartDrawer } from './PartDrawer'

/** Open PPC part details over the current sheet, preserving its filters, scroll and draft edits. */
export function PartOpenButton({ part }: { part: Part }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className={tw('table-action')} aria-label={`Open ${part.partNo} details`} aria-expanded={open} title="Open part details" onClick={() => setOpen(true)}><PanelRightOpen size={15} /></button>
    {open && <PartDrawer part={part} onClose={() => setOpen(false)} />}
  </>
}
