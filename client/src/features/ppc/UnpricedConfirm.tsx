import { useState } from 'react'
import { PackageOpen, Send, X } from 'lucide-react'
import type { Part, Vendor } from '../../domain/types'
import { unpricedGroups, type UnpricedGroup } from '../../domain/model'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'

const parts = (count: number) => `${count} ${count === 1 ? 'part' : 'parts'}`

function UnpricedDialog({ groups, vendors, onCancel, onConfirm }: { groups: UnpricedGroup[]; vendors: Vendor[]; onCancel: () => void; onConfirm: () => void }) {
  const modal = useModal(onCancel, false)
  const vendorName = (code: string) => vendors.find((vendor) => vendor.code === code)?.name ?? code
  const single = groups.length === 1
  // Escape, clicks and keys stay here: the confirm can open inside the direct-order dialog, which would close too.
  const stop = (event: React.SyntheticEvent) => event.stopPropagation()
  return <dialog {...modal} onCancel={(event) => { stop(event); modal.onCancel(event) }} onClick={stop} onMouseDown={stop} onKeyDown={stop} aria-labelledby="unpriced-po-title" className={`${dialogClass} max-w-[520px]`}>
    <div className="mb-4 flex items-start justify-between gap-4"><div><span className="text-xs font-bold uppercase tracking-widest text-warning-ink">Quantities only</span><h2 id="unpriced-po-title" className="mt-2 text-xl font-bold">Send without prices?</h2></div><button type="button" className={tw('icon-button')} aria-label="Close" onClick={onCancel}><X size={18} /></button></div>
    <ul className="m-0 grid list-none gap-2 p-0">{groups.map((group) => <li key={group.vendorCode} className="flex items-start gap-3 rounded-xl bg-warning-soft p-3 text-sm text-warning-ink">
      <PackageOpen size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span><strong className="block text-ink">{single ? `PO to ${vendorName(group.vendorCode)}` : vendorName(group.vendorCode)}</strong>{group.unpriced.length} of {parts(group.parts.length)} {group.unpriced.length === 1 ? 'has' : 'have'} no price — this PO will be sent without any prices (quantities only).</span>
    </li>)}</ul>
    <p className="mt-4 text-sm text-muted">Continue?</p>
    <div className="mt-6 flex justify-end gap-3"><button type="button" className={tw('button button-secondary')} onClick={onCancel}>Cancel</button><button type="button" className={tw('button button-primary')} onClick={onConfirm}><Send size={16} />Send without prices</button></div>
  </dialog>
}

/**
 * The one check before purchase orders go out: `confirm(parts, send)` sends at once when every line has
 * a unit price, and otherwise first asks PPC, naming each PO that would list quantities only.
 * Render `dialog` next to the page (or inside the dialog that asks).
 */
export function useUnpricedConfirm(vendors: Vendor[]) {
  const [pending, setPending] = useState<{ groups: UnpricedGroup[]; send: () => void } | null>(null)
  const confirm = (orderParts: Part[], send: () => void) => {
    const groups = unpricedGroups(orderParts)
    if (groups.length) setPending({ groups, send })
    else send()
  }
  const dialog = pending && <UnpricedDialog groups={pending.groups} vendors={vendors} onCancel={() => setPending(null)} onConfirm={() => { setPending(null); pending.send() }} />
  return { confirm, dialog }
}
