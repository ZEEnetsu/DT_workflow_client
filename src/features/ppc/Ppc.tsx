import { tw } from '../../shared/styles/classes'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowUpRight, Check, ClipboardList, Factory, FileText, Mail, Pencil, Send, Truck, Users, X } from 'lucide-react'
import { defaultMaterialFlow, defaultVendorFlow, demoUsers, machinists, vendors } from '../../data/demo'
import { groupPartsByAssembly } from '../../domain/grouping'
import { partStatus, winningQuote } from '../../domain/model'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { useDemo } from '../../state/store'
import type { DeliveryStatus, MaterialStatus, Part, PpcFlow, Quote, Route, VendorFlow } from '../../domain/types'
import { AttachmentButton, DemoHint, Field, money, PageHeading, PartHistory, PriorityBadge, SearchBox, shortDate, StatCard, StatusBadge } from '../../shared/components/ui'

const materialStatuses: MaterialStatus[] = ['Needed', 'Ordered', 'Received']
const deliveryStatuses: DeliveryStatus[] = ['Not ordered', 'Ordered', 'In transit', 'Delayed', 'Delivered']
const routeOptions: Route[] = ['Unassigned', 'In-house', 'Vendor']

function statusTone(part: Part): 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple' {
  const status = partStatus(part)
  if (status.includes('pending') || status === 'Needs route' || status === 'Material needed') return 'amber'
  if (status === 'Delayed') return 'red'
  if (status === 'Delivered' || status === 'Mechanist assigned') return 'green'
  if (part.ppc.route === 'Vendor') return 'purple'
  return 'blue'
}

export function PpcPage() {
  const { state } = useDemo()
  const [searchParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [routeFilter, setRouteFilter] = useState<Route | 'All routes'>('All routes')
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('part'))
  const machineCode = state.selectedMachineCode
  const ready = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && !!part.drawing)
  const pending = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && !part.drawing)
  const visible = ready.filter((part) => {
    const text = `${part.partNo} ${part.partName} ${part.assemblyName} ${part.material}`.toLowerCase()
    return text.includes(search.toLowerCase()) && (routeFilter === 'All routes' || part.ppc.route === routeFilter)
  })
  const selected = ready.find((part) => part.id === selectedId)
  const groups = groupPartsByAssembly(visible)
  useEffect(() => setSelectedId(null), [machineCode])
  useEffect(() => {
    if (!selectedId) return
    const frame = requestAnimationFrame(() => document.querySelector('[data-row-editor]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [selectedId])

  return <>
    <PageHeading eyebrow={`OPERATIONS / ${machineCode}`} title="Production planning" description="Route drawing-ready MFG parts by assembly, manage quotations, and prepare in-house work." aside={<Link className={tw("button button-secondary")} to="/ppc/vendors"><Users size={16} /> Vendor directory <ArrowUpRight size={15} /></Link>} />
    <div className={tw("stat-grid")}>
      <StatCard icon={<ClipboardList size={19} />} label="Ready for PPC" value={ready.length} detail="MFG parts with drawings" />
      <StatCard icon={<Factory size={19} />} label="In-house" value={ready.filter((part) => part.ppc.route === 'In-house').length} detail="Raw material & assignment" tone="green" />
      <StatCard icon={<Truck size={19} />} label="Vendor route" value={ready.filter((part) => part.ppc.route === 'Vendor').length} detail="RFQ & delivery" tone="purple" />
      <StatCard icon={<FileText size={19} />} label="Awaiting drawing" value={pending.length} detail="Still with Designer" tone="amber" animatedPending />
    </div>

    <section className={tw("surface table-surface")}>
      <div className={tw("surface-topline")}><div><span className={tw("section-kicker")}>PRODUCTION QUEUE / {machineCode}</span><h2>MFG part routing</h2><p>Parts are grouped by assembly; PPC sees the information needed to plan each part.</p></div></div>
      <div className={tw("list-toolbar")}><div className={tw("toolbar-title")}><span className={tw("active-dot")} /> Drawing-ready parts <span className={tw("count-chip")}>{ready.length}</span></div><div className={tw("toolbar-right")}><SearchBox value={search} onChange={setSearch} /><select className={tw("toolbar-select")} value={routeFilter} onChange={(event) => setRouteFilter(event.target.value as Route | 'All routes')} aria-label="Filter by route"><option>All routes</option>{routeOptions.map((route) => <option key={route}>{route}</option>)}</select></div></div>
      <div className={tw("list-meta")}><span><b>{visible.length}</b> of {ready.length} available rows across {groups.length} assemblies</span><span>{pending.length} parts are waiting for a Designer PDF</span></div>
      <ScrollableTable><table className={tw("data-table ppc-table")}><thead><tr><th className={tw("sticky-col sticky-head")}>Part no.</th><th>Part name</th><th>Assembly</th><th>Priority</th><th className={tw("number-col")}>Qty</th><th>Material</th><th>Drawing</th><th>Route</th><th className={tw("number-col")}>Vendor price</th><th>Order date</th><th>Delivery status</th><th>Current status</th><th className={tw("action-col")}>Action</th></tr></thead><tbody>{groups.flatMap((group) => [<tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}><td colSpan={13}><span className={tw("assembly-group-code")}>{machineCode}-{group.code}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? 'part' : 'parts'}</span></td></tr>, ...group.parts.map((part) => <tr className={tw(`part-row ${selectedId === part.id ? 'selected-row' : ''}`)} data-selected={selectedId === part.id ? 'true' : 'false'} key={part.id}>
        <td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{part.partNo}</span><button className={tw("mobile-row-action")} type="button" aria-label={(selectedId === part.id ? 'Close ' : 'Open ') + part.partNo + ' row'} title={selectedId === part.id ? 'Close row' : 'Open row'} aria-expanded={selectedId === part.id} onClick={() => setSelectedId(selectedId === part.id ? null : part.id)}>{selectedId === part.id ? <X size={14} /> : <Pencil size={14} />}</button></td><td><strong className={tw("part-name")}>{part.partName}</strong></td><td>{part.assemblyName}</td><td><PriorityBadge priority={part.priority} /></td><td className={tw("number-col quantity-cell")}>{part.quantity}</td><td>{part.material}</td><td><AttachmentButton attachment={part.drawing} label="View PDF" /></td><td><span className={tw(`route-chip route-${part.ppc.route.toLowerCase().replaceAll(' ', '-')}`)}>{part.ppc.route}</span></td><td className={tw("number-col")}>{part.ppc.route === 'Vendor' && part.ppc.vendor?.orderSentAt ? money(winningQuote(part.ppc.vendor)?.price) : <span className={tw("muted-cell")}>—</span>}</td><td>{part.ppc.route === 'Vendor' && part.ppc.vendor?.orderDate ? shortDate(part.ppc.vendor.orderDate) : <span className={tw("muted-cell")}>—</span>}</td><td>{part.ppc.route === 'Vendor' && part.ppc.vendor?.orderSentAt ? <StatusBadge tone={part.ppc.vendor.deliveryStatus === 'Delayed' ? 'red' : part.ppc.vendor.deliveryStatus === 'Delivered' ? 'green' : 'blue'}>{part.ppc.vendor.deliveryStatus}</StatusBadge> : <span className={tw("muted-cell")}>—</span>}</td><td><StatusBadge tone={statusTone(part)}>{partStatus(part)}</StatusBadge></td><td className={tw("action-col")}><button className={tw("table-action")} type="button" aria-label={(selectedId === part.id ? 'Close ' : 'Open ') + part.partNo + ' row'} title={selectedId === part.id ? 'Close row' : 'Open row'} aria-expanded={selectedId === part.id} onClick={() => setSelectedId(selectedId === part.id ? null : part.id)}>{selectedId === part.id ? <X size={15} /> : <Pencil size={15} />}</button></td>
      </tr>)])}</tbody></table>{!visible.length && <div className={tw("empty-table")}>No drawing-ready parts match this filter.</div>}</ScrollableTable>
      <div className={tw("surface-foot")}><DemoHint>Only MFG rows with a PDF drawing appear here. PPC can view PDFs but cannot upload or replace them.</DemoHint><span>Scroll sideways to see every column →</span></div>
    </section>
    {selected && <PpcEditor key={selected.id} part={selected} onClose={() => setSelectedId(null)} />}
  </>
}

function PpcEditor({ part, onClose }: { part: Part; onClose: () => void }) {
  const { state, savePart, sendRfqForPart, sendOrderForPart } = useDemo()
  const [draft, setDraft] = useState<Part>(part)
  const [reason, setReason] = useState('')
  useEffect(() => { setDraft(part); setReason('') }, [part])

  const routeChanged = draft.ppc.route !== part.ppc.route
  const dirty = JSON.stringify(draft.ppc) !== JSON.stringify(part.ppc)
  const flow = draft.ppc.vendor
  const material = draft.ppc.material
  const emailLog = state.emails.filter((email) => email.partId === part.id)
  const hadDownstreamWork = !!(part.ppc.vendor?.rfqSentAt || part.ppc.material?.assignedMachinist || part.ppc.material?.status === 'Ordered' || part.ppc.material?.status === 'Received')

  const setPpc = (ppc: PpcFlow) => setDraft((current) => ({ ...current, ppc }))
  const setVendor = (patch: Partial<VendorFlow>) => {
    if (!flow) return
    setPpc({ ...draft.ppc, vendor: { ...flow, ...patch } })
  }
  const setMaterial = (patch: Partial<NonNullable<PpcFlow['material']>>) => {
    if (!material) return
    setPpc({ ...draft.ppc, material: { ...material, ...patch } })
  }
  const setQuote = (vendorCode: string, patch: Partial<Quote>) => {
    if (!flow) return
    const old = flow.quotes.find((quote) => quote.vendorCode === vendorCode) ?? { vendorCode, price: '', expectedDate: '' }
    const quotes = [...flow.quotes.filter((quote) => quote.vendorCode !== vendorCode), { ...old, ...patch }]
    setVendor({ quotes })
  }
  const save = () => {
    if (routeChanged && hadDownstreamWork && !window.confirm('Changing the route clears its current quotation, order, material, or assignment details. The old actions remain in history. Continue?')) return
    if (savePart(draft, reason, demoUsers.ppc)) setReason('')
  }

  return <section className={tw("surface editor-surface")} data-row-editor aria-label={`PPC row ${part.partNo}`}>
    <div className={tw("editor-header")}><div><div className={tw("section-kicker")}>PPC / ROW WORKSPACE</div><h2>{part.partNo} <span>· {part.partName}</span></h2><p>{part.assemblyName} · {part.quantity} required · {part.material}</p></div><button className={tw("icon-button")} type="button" aria-label="Close row" onClick={onClose}><X size={18} /></button></div>
    <div className={tw("route-strip")}><div><span className={tw("field-label")}>Production route</span><p>Choose the path this MFG part follows. Only that path's controls are available.</p></div><select value={draft.ppc.route} onChange={(event) => {
      const route = event.target.value as Route
      setPpc(route === 'Vendor' ? { route, vendor: defaultVendorFlow() } : route === 'In-house' ? { route, material: defaultMaterialFlow() } : { route })
    }}>{routeOptions.map((route) => <option key={route}>{route}</option>)}</select></div>
    {routeChanged && <div className={tw("attention-line")}>Save this route choice with a reason before entering its details. Current route data will be reset if you switch paths.</div>}

    {!routeChanged && draft.ppc.route === 'In-house' && material && <div className={tw("flow-section")}>
      <div className={tw("flow-heading")}><div className={tw("flow-icon green")}><Factory size={19} /></div><div><h3>In-house production</h3><p>Order and track raw material, then assign the part after it is received.</p></div><StatusBadge tone={material.status === 'Received' ? 'green' : 'amber'}>{material.status}</StatusBadge></div>
      <div className={tw("editor-grid")}>
        <Field label="Raw material supplier"><input value={material.supplier} onChange={(event) => setMaterial({ supplier: event.target.value })} placeholder="Supplier name" /></Field>
        <Field label="Raw material price"><input type="number" min="0" value={material.price} onChange={(event) => setMaterial({ price: event.target.value })} placeholder="₹ 0" /></Field>
        <Field label="Order date"><input type="date" value={material.orderDate} onChange={(event) => setMaterial({ orderDate: event.target.value })} /></Field>
        <Field label="Expected receipt"><input type="date" value={material.expectedDate} onChange={(event) => setMaterial({ expectedDate: event.target.value })} /></Field>
        <Field label="Material status"><select value={material.status} onChange={(event) => {
          const status = event.target.value as MaterialStatus
          setMaterial({ status, assignedMachinist: status === 'Received' ? material.assignedMachinist : '' })
        }}>{materialStatuses.map((status) => <option key={status}>{status}</option>)}</select></Field>
        <Field label="Assign Mechanist" hint={material.status !== 'Received' ? 'Available after raw material is marked Received.' : 'Select the person who will make this part.'}><select value={material.assignedMachinist} disabled={material.status !== 'Received'} onChange={(event) => setMaterial({ assignedMachinist: event.target.value })}><option value="">Not assigned</option>{machinists.map((name) => <option key={name}>{name}</option>)}</select></Field>
      </div>
    </div>}

    {!routeChanged && draft.ppc.route === 'Vendor' && flow && <div className={tw("flow-section")}>
      <div className={tw("flow-heading")}><div className={tw("flow-icon purple")}><Truck size={19} /></div><div><h3>Vendor sourcing</h3><p>Request up to five quotations, compare responses, and send the winning order.</p></div><StatusBadge tone={part.ppc.vendor?.orderSentAt ? 'green' : flow.rfqSentAt ? 'purple' : 'amber'}>{part.ppc.vendor?.orderSentAt ? 'Order sent' : flow.rfqSentAt ? 'RFQ sent' : 'RFQ draft'}</StatusBadge></div>
      <div className={tw("subsection-title")}><span>01</span><div><h4>Select vendors</h4><p>{flow.selectedVendorCodes.length} of 5 selected for this part</p></div></div>
      <div className={tw("vendor-choice-grid")}>{vendors.map((vendor) => {
        const checked = flow.selectedVendorCodes.includes(vendor.code)
        return <label className={tw(`vendor-choice ${checked ? 'checked' : ''} ${flow.rfqSentAt ? 'locked' : ''}`)} key={vendor.code}>
          <input type="checkbox" checked={checked} disabled={!!flow.rfqSentAt || (!checked && flow.selectedVendorCodes.length >= 5)} onChange={() => setVendor({ selectedVendorCodes: checked ? flow.selectedVendorCodes.filter((code) => code !== vendor.code) : [...flow.selectedVendorCodes, vendor.code] })} />
          <span className={tw("choice-check")}><Check size={12} /></span><span><b>{vendor.name}</b><small>{vendor.code} · {vendor.city}</small></span>
        </label>
      })}</div>
      <div className={tw("subsection-title")}><span>02</span><div><h4>Quotation email</h4><p>One action creates a separate message for each selected vendor.</p></div></div>
      <div className={tw("email-compose")}><Field label="Subject"><input value={flow.rfqSubject} disabled={!!flow.rfqSentAt} onChange={(event) => setVendor({ rfqSubject: event.target.value })} /></Field><Field label="Message"><textarea rows={5} value={flow.rfqBody} disabled={!!flow.rfqSentAt} onChange={(event) => setVendor({ rfqBody: event.target.value })} /></Field><div className={tw("email-compose-foot")}><span><FileText size={14} /> {part.drawing?.name}{part.step ? ` + ${part.step.name}` : ' · STEP not attached'}</span><button className={tw("button button-secondary")} type="button" disabled={!!flow.rfqSentAt || !flow.selectedVendorCodes.length || dirty} onClick={() => sendRfqForPart(part.id, demoUsers.ppc)}><Send size={15} /> Simulate RFQ</button></div>{dirty && !flow.rfqSentAt && <small className={tw("save-first")}>Save row changes to enable the RFQ action.</small>}</div>
      {flow.rfqSentAt && <><div className={tw("subsection-title")}><span>03</span><div><h4>Record quotations</h4><p>Enter vendor responses, then manually select the winning quote.</p></div></div><div className={tw("quote-list")}>{flow.selectedVendorCodes.map((code) => {
        const quote = flow.quotes.find((item) => item.vendorCode === code) ?? { vendorCode: code, price: '', expectedDate: '' }
        const vendor = vendors.find((item) => item.code === code)!
        return <div className={tw(`quote-row ${flow.winningVendorCode === code ? 'winner' : ''}`)} key={code}>
          <label className={tw("winner-radio")}><input type="radio" name={`winner-${part.id}`} checked={flow.winningVendorCode === code} disabled={!quote.price || !quote.expectedDate} onChange={() => setVendor({ winningVendorCode: code })} /><span>Winner</span></label>
          <div className={tw("quote-vendor")}><strong>{vendor.name}</strong><small>{vendor.code}</small></div>
          <Field label="Quoted price"><input type="number" min="0" value={quote.price} onChange={(event) => setQuote(code, { price: event.target.value })} placeholder="₹ 0" /></Field>
          <Field label="Expected delivery"><input type="date" value={quote.expectedDate} onChange={(event) => setQuote(code, { expectedDate: event.target.value })} /></Field>
        </div>
      })}</div>
      <div className={tw("order-strip")}><div><strong>{flow.winningVendorCode ? `Selected: ${vendors.find((vendor) => vendor.code === flow.winningVendorCode)?.name}` : 'No winning quotation selected'}</strong><span>{flow.winningVendorCode ? `${money(winningQuote(flow)?.price)} · expected ${shortDate(winningQuote(flow)?.expectedDate)}` : 'Save a complete quote and select its vendor to prepare the order email.'}</span></div><button className={tw("button button-primary")} type="button" disabled={!flow.winningVendorCode || !!flow.orderSentAt || dirty || !winningQuote(flow)?.price || !winningQuote(flow)?.expectedDate} onClick={() => sendOrderForPart(part.id, demoUsers.ppc)}><Mail size={15} /> {flow.orderSentAt ? 'Order email recorded' : 'Simulate order email'}</button></div>
      </>}
      {flow.orderSentAt && <div className={tw("editor-grid order-details")}><Field label="Order date"><input type="date" value={flow.orderDate} onChange={(event) => setVendor({ orderDate: event.target.value })} /></Field><Field label="Delivery status"><select value={flow.deliveryStatus} onChange={(event) => setVendor({ deliveryStatus: event.target.value as DeliveryStatus })}>{deliveryStatuses.filter((status) => status !== 'Not ordered').map((status) => <option key={status}>{status}</option>)}</select></Field></div>}
    </div>}

    <div className={tw("editor-actions")}><Field label="Reason for change"><input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="What changed, and why?" /></Field><button className={tw("button button-ghost")} type="button" onClick={onClose}>Close</button><button className={tw("button button-primary")} type="button" disabled={!dirty || !reason.trim()} onClick={save}><Check size={16} /> Save row changes</button></div>
    {!!emailLog.length && <div className={tw("sent-block")}><div className={tw("section-label")}><Mail size={15} /> Simulated email history <span className={tw("count-chip")}>{emailLog.length}</span></div><div className={tw("sent-list")}>{emailLog.map((email) => <details key={email.id}><summary><span className={tw(`email-kind kind-${email.kind.toLowerCase()}`)}>{email.kind}</span><strong>{vendors.find((vendor) => vendor.code === email.vendorCode)?.name}</strong><span>{shortDate(email.at)}</span></summary><div className={tw("email-detail")}><b>{email.subject}</b><pre>{email.body}</pre><small>Attachments: {email.attachmentNames.join(', ')}</small><small>No email was sent</small></div></details>)}</div></div>}
    <PartHistory state={state} part={part} />
  </section>
}

