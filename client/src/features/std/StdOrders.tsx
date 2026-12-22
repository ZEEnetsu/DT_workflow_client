import { useMemo, useState } from 'react'
import { I } from '../../shared/ui/icons'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { DirectOrderBadge, StatusBadge } from '../../shared/components/ui'
import { StatusLine } from '../../shared/frame/page-frame'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { CountTabs } from '../../shared/ui/CountTabs'
import { SheetPage } from '../../shared/ui/SheetPage'
import { SheetState, SheetTable } from '../../shared/ui/SheetTable'
import { Note, Status, TONE_SIGNAL, type Signal } from '../../shared/ui/Status'
import { stdAction, type StdLine } from './std-api'
import { StdDelayBadge } from './StdDelayBadge'
import { stdComplete, stdDay, stdDelay, stdDueDay, stdStatus } from './std-flow'
import { useStdOrder, useStdDirty } from './StdOrderScope'
import type { PurchaseProps } from './StdPurchase'
import { dayIssue, moneyIssue } from '../../domain/input-rules'
import { StdDirectDialog } from './StdDirectDialog'
import { OfflineField, StdOfflineReview, actualDateIssue, priceIssue, type OfflinePoDraft } from './StdOfflineEdit'
import { useOnChange } from '../../shared/hooks/useOnChange'

const canDirect = (line: StdLine) => line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt && !line.chosenVendorCode
const ready = (line: StdLine) => {
  const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
  return line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt && !!line.chosenVendorCode && !!quote?.expectedAt && (line.sourcing === 'Direct' || !!quote.price && !!line.rfqSentTo?.[line.chosenVendorCode])
}
const orderTone = (line: StdLine) => stdStatus(line) === 'Received' ? 'green' : stdStatus(line) === 'Delayed' ? 'red' : line.poSentAt ? 'blue' : 'amber'

/** The sheet's lists: what can go out now, what still waits on its quotation, and what is out. */
type Tab = 'send' | 'waiting' | 'ordered' | 'received' | 'all'
const TABS: readonly Tab[] = ['send', 'waiting', 'ordered', 'received', 'all']
const TAB_LABEL: Record<Tab, string> = { send: 'To send', waiting: 'Not ready', ordered: 'Ordered', received: 'Received', all: 'All' }
const inTab = (line: StdLine, tab: Tab) => tab === 'all'
  || tab === 'send' && ready(line)
  || tab === 'waiting' && !!line.approvedAt && !line.cancelledAt && !line.poSentAt && !ready(line)
  || tab === 'ordered' && !!line.poSentAt && !stdComplete(line)
  || tab === 'received' && stdComplete(line)

export function StdOrders({ data, busy, act, mail, addVendor }: PurchaseProps) {
  const { code } = useStdOrder()
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<Tab>('all')
  const [selected, setSelected] = useState<string[]>([])
  const [direct, setDirect] = useState<StdLine[] | null>(null)
  const [offline, setOffline] = useState<Record<string, OfflinePoDraft>>({})
  const [offlineReview, setOfflineReview] = useState(false)
  const [pricing, setPricing] = useState<string | null>(null)
  const [price, setPrice] = useState('')
  const lines = data.lines.filter((line) => line.orderQty > 0)
  const vendorName = (code?: string) => data.vendors.find((vendor) => vendor.code === code)?.name ?? code ?? '—'
  const fields = useMemo<FilterField<StdLine>[]>(() => [
    { key: 'assembly', label: 'Assembly', values: (line) => line.part.assemblyName },
    { key: 'category', label: 'Category', values: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] },
    { key: 'sourcing', label: 'Sourcing', values: (line) => line.sourcing === 'Direct' ? 'Direct order' : 'RFQ' },
    { key: 'status', label: 'Order status', values: stdStatus, order: ['Awaiting approval', 'Awaiting routing', 'Assigned', 'Ready for PO', 'Ordered', 'Delayed', 'Received'] },
    { key: 'vendor', label: 'Vendor', values: (line) => line.chosenVendorCode, format: vendorName },
  ], [data.vendors])
  const searched = lines.filter((line) => `${line.part.partNo} ${line.part.modelNo} ${line.part.description} ${line.part.shortForm ?? ''} ${line.part.make} ${line.part.assemblyName} ${line.poNumber ?? ''} ${vendorName(line.chosenVendorCode)}`.toLowerCase().includes(search.trim().toLowerCase()))
  const sort = useSheetSort<StdLine>({ category: { value: (line) => line.part.category, order: ['MECH', 'ELEC', 'PNEU'] } })
  const filters = useListFilters(fields, searched), base = filters.apply(searched)
  const counts = Object.fromEntries(TABS.map((key) => [key, base.filter((line) => inTab(line, key)).length])) as Record<Tab, number>
  const visible = sort.apply(base.filter((line) => inTab(line, tab)))
  const paging = usePagination(visible, `${code}|${tab}|${search}|${JSON.stringify(sort.by)}|${JSON.stringify(filters.selected)}`)
  const eligible = visible.filter(canDirect)
  const picked = eligible.filter((line) => selected.includes(line.id))
  const manualEligible = visible.filter((line) => line.orderQty > 0 && !!line.approvedAt && !line.cancelledAt && !line.poSentAt)
  const manualPicked = manualEligible.filter((line) => selected.includes(line.id))
  const allPicked = manualEligible.length > 0 && manualPicked.length === manualEligible.length
  const offlineRows = lines.filter((line) => !!offline[line.id])
  useStdDirty(offlineRows.length > 0, () => setOffline({}))
  useOnChange([code], () => { setSelected([]); setDirect(null); setOffline({}); setOfflineReview(false); setSearch(''); setTab('all') })
  const fromLine = (line: StdLine): OfflinePoDraft => {
    const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
    return { vendorCode: line.chosenVendorCode, vendorName: line.chosenVendorCode ? vendorName(line.chosenVendorCode) : '', placedDate: line.poSource === 'manual' ? stdDay(line.poSentAt) ?? '' : '', deliveryDate: line.poSource === 'manual' ? stdDueDay(line) ?? '' : stdDay(quote?.expectedAt) ?? '', price: quote?.price ?? '', reference: line.poSource === 'manual' ? line.poNumber ?? '' : '' }
  }
  const startOffline = (line: StdLine) => { if (data.order.status === 'Active' && !!line.approvedAt && !line.cancelledAt && (!line.poSentAt || line.poSource === 'manual')) setOffline((before) => before[line.id] ? before : { ...before, [line.id]: fromLine(line) }) }
  const patchOffline = (line: StdLine, change: Partial<OfflinePoDraft>) => setOffline((before) => ({ ...before, [line.id]: { ...(before[line.id] ?? fromLine(line)), ...change } }))
  const offlineIssue = (draft: OfflinePoDraft) => !draft.vendorName.trim() || !!actualDateIssue(draft.placedDate, 'Placed date') || !!dayIssue(draft.deliveryDate, 'Delivery date') || draft.deliveryDate < draft.placedDate || !!priceIssue(draft.price)
  const offlineInvalid = offlineRows.some((line) => offlineIssue(offline[line.id]))
  const dueCorrection = offlineRows.some((line) => line.poSource === 'manual' && offline[line.id].deliveryDate !== stdDueDay(line))
  const saveOffline = async (reason: string) => {
    const rows = offlineRows.map((line) => ({ id: line.id, revision: line.revision, ...offline[line.id] }))
    await act(() => stdAction(`orders/${encodeURIComponent(code)}/off-system/pos/save`, 'POST', { rows, reason }), `Saved ${rows.length} off-system PO record${rows.length === 1 ? '' : 's'}.`)
    setOffline({}); setOfflineReview(false); setSelected([])
  }
  const recordPrice = async (line: StdLine) => {
    await act(() => stdAction(`lines/${line.id}/direct-price`, 'PATCH', { revision: line.revision, price }), 'Unit price recorded without resending the PO.')
    setPricing(null); setPrice('')
  }

  const active = data.order.status === 'Active'
  const toSend = lines.filter(ready)
  const sendBlocker = !active ? `This order is ${data.order.status.toLowerCase()}` : busy ? 'Working…' : offlineRows.length ? 'Save or discard off-system changes first' : !toSend.length ? 'No purchase order is ready: choose the winner and its delivery date on Get quotation' : undefined
  const showAll = () => { setSearch(''); filters.clear(); setTab('all') }
  const toggle = (id: string) => setSelected((before) => before.includes(id) ? before.filter((item) => item !== id) : [...before, id])
  const signals: Partial<Record<Tab, Signal>> = active ? { send: 'todo' } : {}

  return <>
    <SheetPage
      title="Purchase orders"
      line={toSend.length > 0 && `${toSend.length} ${toSend.length === 1 ? 'part' : 'parts'} ready to send`}
      notices={<>
        {!active && <Note signal="hold">This order is {data.order.status.toLowerCase()}: nothing can be sent or recorded.</Note>}
        <Note signal="idle">Double-click Vendor, Unit price, Placed date or Expected date to record or correct an off-system PO. Save all reviews the changes without sending email.</Note>
      </>}
      tabs={<CountTabs label="Purchase order lists" value={tab} onChange={setTab} tabs={TABS.map((key) => ({ key, label: TAB_LABEL[key], count: counts[key], signal: signals[key] }))} />}
      picked={{ count: manualPicked.length, onClear: () => setSelected([]), actions: <>
        <Button icon={I.zap} disabled={!picked.length || busy || !!offlineRows.length || !active} title={picked.length < manualPicked.length ? 'Only parts without a winner can be ordered directly' : 'Order the ticked parts from one vendor, without quotations'} onClick={() => setDirect(picked)}>Direct order ({picked.length})</Button>
        <Button icon={I.clipboard} disabled={busy || !active} title="Record purchase orders placed outside the app; no email is sent" onClick={() => { manualPicked.forEach(startOffline); setSelected([]) }}>Record off-system PO ({manualPicked.length})</Button>
      </> }}
      search={{ value: search, onChange: setSearch, placeholder: 'Search part, PO or vendor' }}
      filters={filters}
      download={{ name: `STD purchase orders ${code}`, blocked: offlineRows.length ? 'Save or discard off-system changes first' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      downloadIn="more"
      more={[{ label: 'Add external vendor…', icon: I.shop, onSelect: addVendor }]}
      actions={active && <Button kind="main" icon={I.send} disabled={!!sendBlocker} title={sendBlocker ?? 'One combined purchase order per vendor, reviewed before it is sent'} onClick={() => void mail('ORDER', toSend).catch(() => undefined)}>Send all pending orders ({toSend.length})</Button>}
    >
      <SheetTable aria-label="STD Purchase orders sheet" width={2200} state={!visible.length && <SheetState noun="parts" filtered={lines.length > 0} onShowAll={showAll} title="No STD parts to order yet">
        Approved STD parts routed to you appear here; choose the winner on Get quotation first.
      </SheetState>}>
        <thead><tr>
          <th className="ui-tick-col" data-export="skip"><input type="checkbox" aria-label="Select all available PO parts" title="Tick every part without a purchase order" checked={allPicked} disabled={!manualEligible.length}
            ref={(box) => { if (box) box.indeterminate = manualPicked.length > 0 && !allPicked }}
            onChange={() => setSelected(allPicked ? [] : manualEligible.map((line) => line.id))} /></th>
          <th className="ui-part-col" data-export-columns="Part no.|Model no.|Description">Part</th>
          <th>Label No.</th>
          <th>Make</th>
          <SortHead sort={sort} name="category" label="Category" />
          <th>Assembly</th>
          <th className="ui-num">Order qty</th>
          <th>Sourcing</th>
          <th className="min-w-[170px]">Vendor</th>
          <th className="ui-num min-w-[130px]">Unit price ₹</th>
          <th className="min-w-[150px]">Placed date</th>
          <th className="min-w-[150px]">Expected date</th>
          <th>Delay days</th>
          <th className="min-w-[180px]">Order status</th>
          <th className="min-w-[150px]">PO no.</th>
          <th className="ui-go" data-export="skip">Order</th>
        </tr></thead>
        <tbody>{paging.rows.map((line) => {
          const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
          const needsPrice = !!line.poSentAt && line.sourcing === 'Direct' && !quote?.price
          const editable = active && !!line.approvedAt && !line.cancelledAt && (!line.poSentAt || line.poSource === 'manual')
          const off = offline[line.id] ?? fromLine(line)
          const dueIssue = off.deliveryDate && off.placedDate && off.deliveryDate < off.placedDate ? 'Expected date cannot be before placed date.' : undefined
          const ticked = selected.includes(line.id)
          return <tr key={line.id} className={tw(`part-row ${ticked ? 'selected-row' : ''}`)} data-selected={ticked ? 'true' : 'false'}>
            <td className="ui-tick-col">{manualEligible.includes(line) && <input type="checkbox" data-export="skip" aria-label={`Select PO ${line.part.partNo}`} checked={ticked} onChange={() => toggle(line.id)} />}</td>
            <td className="ui-part-col"><div className="ui-part"><span className="ui-part-text">
              <strong title={line.part.description || line.part.modelNo}><span data-export-part="Description" data-export-value={line.part.description}>{line.part.description || line.part.modelNo || line.part.partNo}</span></strong>
              <small title={`${line.part.partNo} · ${line.part.modelNo}`}><span data-export-part="Part no.">{line.part.partNo}</span>{line.part.modelNo && <> · <span data-export-part="Model no.">{line.part.modelNo}</span></>}</small>
            </span></div></td>
            <td>{line.part.shortForm || '—'}</td>
            <td>{line.part.make || '—'}</td>
            <td>{line.part.category}</td>
            <td>{line.part.assemblyName}</td>
            <td className="ui-num">{line.orderQty}</td>
            <td>{line.sourcing === 'Direct' ? <DirectOrderBadge /> : 'RFQ'}</td>
            <td>{editable ? <OfflineField label={`Vendor for ${line.part.partNo}`} value={off.vendorName} onStart={() => startOffline(line)} onChange={(value) => patchOffline(line, { vendorName: value })} issue={offline[line.id] && !off.vendorName.trim() ? 'Vendor is required.' : undefined} placeholder="Vendor name" /> : vendorName(line.chosenVendorCode)}</td>
            <td className="ui-num">{editable ? <OfflineField label={`Unit price for ${line.part.partNo}`} value={off.price} kind="price" onStart={() => startOffline(line)} onChange={(value) => patchOffline(line, { price: value })} issue={priceIssue(off.price)} placeholder="Optional" />
              : pricing === line.id ? <span className="inline-flex items-center gap-2"><input className={`${tw('field-control')} w-24`} aria-label={`Price for ${line.part.partNo}`} inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} /><button type="button" className="ui-link" disabled={busy || !!moneyIssue(price, { label: 'Unit price' })} onClick={() => void recordPrice(line).catch(() => undefined)}>Save</button><button type="button" className="ui-link" onClick={() => setPricing(null)}>Cancel</button></span>
              : quote?.price ? <span title={line.poSentAt && line.sentUnitPrice === '' && line.poSource !== 'manual' ? 'Price recorded after quantities-only PO; sent email was unchanged.' : undefined}>₹{quote.price}{line.poSentAt && line.sentUnitPrice === '' && line.poSource !== 'manual' && <small className="block text-muted">Recorded later</small>}</span>
              : needsPrice ? <button type="button" className="ui-link" onClick={() => { setPricing(line.id); setPrice('') }}>Record price</button> : '—'}</td>
            <td className="tabular-nums">{editable ? <OfflineField label={`Placed date for ${line.part.partNo}`} value={off.placedDate} kind="date" onStart={() => startOffline(line)} onChange={(value) => patchOffline(line, { placedDate: value })} issue={offline[line.id] ? actualDateIssue(off.placedDate, 'Placed date') : undefined} /> : stdDay(line.poSentAt) ?? '—'}</td>
            <td className="tabular-nums">{editable ? <OfflineField label={`Expected date for ${line.part.partNo}`} value={off.deliveryDate} kind="date" onStart={() => startOffline(line)} onChange={(value) => patchOffline(line, { deliveryDate: value })} issue={offline[line.id] ? dayIssue(off.deliveryDate, 'Expected date') || dueIssue : undefined} /> : line.poSentAt ? stdDueDay(line) ?? '—' : stdDay(quote?.expectedAt) ?? '—'}</td>
            <td><StdDelayBadge days={stdDelay(line)} /></td>
            <td><Status signal={TONE_SIGNAL[orderTone(line)]}>{line.chosenVendorCode && !ready(line) && !line.poSentAt && !quote?.expectedAt ? 'Delivery date needed' : stdStatus(line)}</Status>{line.poSource === 'manual' && <small className="block text-muted">Off-system</small>}</td>
            <td>{editable ? <OfflineField label={`PO reference for ${line.part.partNo}`} value={off.reference} onStart={() => startOffline(line)} onChange={(value) => patchOffline(line, { reference: value })} placeholder="Optional" /> : line.poNumber ?? (line.poSource === 'manual' ? 'No external ref.' : '—')}</td>
            <td className="ui-go" data-export="skip">{line.poSource === 'manual' ? <button type="button" className="ui-link" disabled={busy || !active} onClick={() => startOffline(line)}>Correct record</button>
              : canDirect(line) ? <button type="button" className="ui-link" disabled={busy || !!offlineRows.length || !active} onClick={() => setDirect([line])}><I.zap size={14} aria-hidden="true" /> Direct order</button>
              : ready(line) ? <button type="button" className="ui-link" disabled={busy || !!offlineRows.length || !active} onClick={() => void mail('ORDER', [line]).catch(() => undefined)}><I.send size={14} aria-hidden="true" /> Send PO</button>
              : line.poSentAt ? <span className="text-muted">Sent</span>
              : <span className="text-muted">{line.chosenVendorCode ? 'Add delivery date on Get quotation' : 'Choose vendor on Get quotation'}</span>}</td>
          </tr>
        })}</tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" />
    {offlineRows.length > 0 && <StatusLine side="end"><div className={tw('sheet-save')} role="group" aria-label="Unsaved off-system records">
      <span className={tw('sheet-save-count')}><i aria-hidden="true" />{offlineRows.length} unsaved</span>
      {offlineInvalid && <StatusBadge tone="red">Fix the marked fields</StatusBadge>}
      <button className={tw('sheet-save-ghost')} type="button" disabled={busy} onClick={() => setOffline({})}><I.back size={15} aria-hidden="true" /><span>Discard</span></button>
      <Button kind="main" icon={I.save} disabled={busy || offlineInvalid} title={offlineInvalid ? 'Fix the marked fields first' : 'Review and save, without email'} onClick={() => setOfflineReview(true)}>Save all ({offlineRows.length})</Button>
    </div></StatusLine>}
    {direct && <StdDirectDialog lines={direct} data={data} act={act} onClose={() => { setDirect(null); setSelected([]) }} />}
    {offlineReview && <StdOfflineReview title="Review off-system purchase orders" rows={offlineRows.map((line) => ({ partNo: line.part.partNo, correction: line.poSource === 'manual', summary: `${offline[line.id].vendorName} · placed ${offline[line.id].placedDate} · expected ${offline[line.id].deliveryDate} · ${offline[line.id].price ? `₹${offline[line.id].price}` : 'Price not recorded'}${offline[line.id].reference ? ` · ${offline[line.id].reference}` : ''}` }))} requiresReason={dueCorrection} busy={busy} onClose={() => setOfflineReview(false)} onConfirm={saveOffline} />}
  </>
}
