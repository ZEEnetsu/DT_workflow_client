import { useState } from 'react'
import { I } from '../../shared/ui/icons'
import type { Part, Vendor } from '../../domain/types'
import { unpricedGroups, type UnpricedGroup } from '../../domain/model'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'

const parts = (count: number) => `${count} ${count === 1 ? 'part' : 'parts'}`

function UnpricedDialog({ groups, vendors, onCancel, onConfirm }: { groups: UnpricedGroup[]; vendors: Vendor[]; onCancel: () => void; onConfirm: () => void }) {
  const vendorName = (code: string) => vendors.find((vendor) => vendor.code === code)?.name ?? code
  const single = groups.length === 1
  // It can open inside the direct-order window or a sheet cell, so its clicks, keys and Escape stay here.
  return <Window id="unpriced-po" contained question="todo" title="Send without prices?" onClose={onCancel}
    actions={<><Button onClick={onCancel}>Cancel</Button><Button kind="main" icon={I.send} onClick={onConfirm}>Send without prices</Button></>}>
    <ul className="pn-rows">{groups.map((group) => <li key={group.vendorCode}>
      <div><b>{single ? `PO to ${vendorName(group.vendorCode)}` : vendorName(group.vendorCode)}</b><small>{group.unpriced.length} of {parts(group.parts.length)} {group.unpriced.length === 1 ? 'has' : 'have'} no price — this PO will be sent without any prices (quantities only).</small></div>
    </li>)}</ul>
  </Window>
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
