import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { orderLabel } from '../../domain/orders'
import { Link, useSearchParams } from 'react-router'
import {
  ArrowLeft, ArrowUpRight, Award, Ban, Building2, Check, ClipboardList, Copy, Factory, FilePenLine, FileSignature, History, IndianRupee, Mail, MapPin, MessageSquareQuote,
  PackageCheck, Pencil, Phone, ReceiptText, Send, Smartphone, Trash2, Trophy, Truck, Undo2, UserRound,
} from 'lucide-react'
import type { EmailLog, Vendor } from '../../domain/types'
import { ratingLabel, VENDOR_MACHINES } from '../../domain/vendor-fields'
import { EmailHistory } from '../../shared/components/EmailRecordCard'
import { RecordHistory } from '../../shared/components/HistoryChange'
import { money, shortDate, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { DeleteVendorDialog, fieldLabels, VendorEditor } from '../director/Vendors'
import { getVendorProfile, type VendorPartActivity, type VendorProfileData } from '../director/vendors-api'
import { MachineTiles, OrderDay, PartPipeline, RatingGauge, STAGE_TONE, stageOf, type Stage } from './VendorVisuals'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { Select } from '../../shared/ui/Select'

type Tab = 'parts' | 'mail' | 'history' | 'edit'
const STAGES: Stage[] = ['Chosen', 'Asked', 'Quoted', 'Won', 'Not selected', 'Ordered', 'Delayed', 'Received', 'Cancelled']
const percent = (part: number, whole: number) => whole ? Math.round((part / whole) * 100) : 0
const monogram = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase() || '?'

function useCopy() {
  const [copied, setCopied] = useState('')
  const copy = (value: string, key: string) => { void navigator.clipboard?.writeText(value).then(() => { setCopied(key); setTimeout(() => setCopied(''), 1400) }) }
  return { copied, copy }
}

/** How the vendor reads in the history: ratings out of 10, machines as counts, the rank as a place. */
const historyValue = (field: string, value: unknown) => {
  if (value === null || value === undefined || value === '') return ''
  if ((field === 'qualityRating' || field === 'deliveryRating') && Number(value)) return ratingLabel(Number(value))
  if (field === 'preferenceRank') return `#${value}`
  if (field === 'machines') return String(value).replace(/([A-Za-z ]+?) (\d+)/g, '$1 × $2')
  return String(value)
}

/** A sent order that still counts: the Director's cancellations stay out of orders, value and delivery. */
const orderedLine = (part: VendorPartActivity) => part.winner && !!part.orderSentAt && !part.cancelled

/** Totals for the KPI strip, from this vendor's parts across all projects. */
function kpis(parts: VendorPartActivity[]) {
  const asked = parts.filter((part) => part.rfqSentAt)
  const quoted = asked.filter((part) => part.quote?.price)
  const decided = parts.filter((part) => part.winner || part.otherWinner)
  const won = parts.filter((part) => part.winner)
  const ordered = parts.filter(orderedLine)
  const value = ordered.reduce((sum, part) => sum + Number(part.quote?.price ?? 0) * part.quantity, 0)
  const delivery = { Received: 0, Ordered: 0, Delayed: 0 }
  for (const part of ordered) delivery[part.deliveryStage === 'Received' || part.deliveryStage === 'Delayed' ? part.deliveryStage : 'Ordered'] += 1
  return { asked: asked.length, quoted: quoted.length, decided: decided.length, won: won.length, orders: new Set(ordered.map((part) => part.poNumber ?? part.partId)).size, ordered: ordered.length, value, delivery }
}

/** Ordered lines with a unit price; a direct order sent as quantities only adds nothing to the order value. */
function pricedLines(parts: VendorPartActivity[]) {
  const ordered = parts.filter(orderedLine)
  return { priced: ordered.filter((part) => part.quote?.price).length, ordered: ordered.length }
}
/** A chosen direct order without a price: its PO lists quantities only. */
const priceNotSet = (part: VendorPartActivity) => part.sourcing === 'Direct' && !part.quote?.price && (part.winner || !!part.orderSentAt)

/** How an email to this vendor reads in Recent activity. */
function emailActivity(email: EmailLog) {
  if (email.kind === 'CANCEL') return { icon: Ban, text: `Order ${email.poNumber ? `${email.poNumber} ` : ''}cancelled`, tone: 'red' }
  if (email.kind === 'WITHDRAW') return { icon: Undo2, text: 'Quotation request withdrawn', tone: 'amber' }
  if (email.kind === 'REVISION') return { icon: FilePenLine, text: `Revised drawing${email.rev ? ` Rev ${email.rev}` : ''} sent${email.poNumber ? ` for ${email.poNumber}` : ''}`, tone: 'purple' }
  if (email.kind === 'ORDER') return { icon: ReceiptText, text: `Purchase order ${email.poNumber ?? ''} sent`, tone: 'green' }
  const parts = email.partIds?.length ?? 1
  return { icon: Send, text: `RFQ sent for ${parts} part${parts === 1 ? '' : 's'}`, tone: 'purple' }
}

/**
 * One vendor's page for PPC and the Director: who they are, what they can make, how they have
 * performed, and every part, quote and email. Only the Director can edit or delete.
 */
/** `vendors` is the Director's directory, which the edit form checks a changed email against. */
export function VendorProfile({ code, mode, backTo, onChanged, vendors }: { code: string; mode: 'ppc' | 'director'; backTo: string; onChanged?: (vendor: Vendor) => void; vendors?: Vendor[] }) {
  const director = mode === 'director'
  const [data, setData] = useState<VendorProfileData | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab') as Tab | null
  const tab: Tab = requested && (['parts', 'mail'].includes(requested) || (director && ['history', 'edit'].includes(requested))) ? requested : 'parts'
  const setTab = (next: Tab) => setParams((current) => { const copy = new URLSearchParams(current); copy.set('tab', next); return copy }, { replace: true })
  const [machine, setMachine] = useState('All')
  const [stage, setStage] = useState<Stage | 'All'>('All')
  const { copied, copy } = useCopy()

  const load = useCallback(() => getVendorProfile(code).then((profile) => { setData(profile); setError('') }).catch((failure: Error) => setError(failure.message)), [code])
  useOnChange([code], () => setData(null))
  useEffect(() => { void load() }, [load])

  const parts = useMemo(() => data?.parts ?? [], [data])
  const totals = useMemo(() => kpis(parts), [parts])
  const pricing = useMemo(() => pricedLines(parts), [parts])
  const machines = useMemo(() => [...new Map(parts.map((part) => [part.machineCode, part.machineName])).entries()], [parts])
  const visible = parts.filter((part) => (machine === 'All' || part.machineCode === machine) && (stage === 'All' || stageOf(part) === stage))
  const activity = useMemo(() => [
    ...(data?.emails ?? []).map((email) => ({ at: email.at, ...emailActivity(email) })),
    ...parts.filter((part) => part.winner && part.winnerChosenAt).map((part) => ({ at: part.winnerChosenAt!, icon: Trophy, text: `Chosen for ${part.partNo}`, tone: 'blue' })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6), [data, parts])

  if (error && !data) return <section className={`${tw('surface')} p-8 text-center`}><p className="text-body text-danger-ink">{error}</p><Link className={`${tw('button button-secondary')} mt-4`} to={backTo}><ArrowLeft size={16} /> All vendors</Link></section>
  if (!data) return <div className="grid gap-4" role="status" aria-label="Loading vendor"><div className="h-56 animate-pulse rounded-3xl bg-surface-soft motion-reduce:animate-none" /><div className="grid grid-cols-2 gap-3 md:grid-cols-6">{Array.from({ length: 6 }, (_, index) => <div key={index} className="h-24 animate-pulse rounded-2xl bg-surface-soft motion-reduce:animate-none" />)}</div></div>

  const vendor = data.vendor
  const machineTotal = VENDOR_MACHINES.reduce((sum, item) => sum + (vendor.machines?.[item] ?? 0), 0)
  const deliveryTotal = Object.values(totals.delivery).reduce((sum, count) => sum + count, 0)
  const contact: { icon: typeof Mail; label: string; value?: string; href?: string; copy?: boolean }[] = [
    { icon: UserRound, label: 'Contact person', value: vendor.contactPerson },
    { icon: Mail, label: 'Email', value: vendor.email, href: vendor.email ? `mailto:${vendor.email}` : undefined, copy: true },
    { icon: Phone, label: 'Phone', value: vendor.phone, href: vendor.phone ? `tel:${vendor.phone.replace(/\s/g, '')}` : undefined, copy: true },
    { icon: Smartphone, label: 'Alternate phone', value: vendor.alternatePhone, href: vendor.alternatePhone ? `tel:${vendor.alternatePhone.replace(/\s/g, '')}` : undefined, copy: true },
    { icon: MapPin, label: 'Address', value: [vendor.address, vendor.city].filter(Boolean).join(', ') },
    { icon: FileSignature, label: 'GST number', value: vendor.gstNumber, copy: true },
  ]
  const kpiCards = [
    { icon: Send, label: 'Parts asked', value: totals.asked, sub: 'RFQs received', tone: 'vp-kpi-purple' },
    { icon: MessageSquareQuote, label: 'Quotes returned', value: totals.quoted, sub: totals.asked ? `${percent(totals.quoted, totals.asked)}% response` : 'No RFQs yet', bar: percent(totals.quoted, totals.asked), tone: 'vp-kpi-blue' },
    { icon: Trophy, label: 'Won', value: totals.won, sub: totals.decided ? `${percent(totals.won, totals.decided)}% win rate` : 'Nothing decided yet', bar: percent(totals.won, totals.decided), tone: 'vp-kpi-amber' },
    { icon: ReceiptText, label: 'Purchase orders', value: totals.orders, sub: `${totals.ordered} part${totals.ordered === 1 ? '' : 's'} ordered`, tone: 'vp-kpi-green' },
    { icon: IndianRupee, label: 'Order value', value: pricing.ordered && !pricing.priced ? '—' : money(totals.value), sub: pricing.priced < pricing.ordered ? `${pricing.priced} of ${pricing.ordered} priced` : 'Sent purchase orders', tone: 'vp-kpi-blue' },
  ]

  return <div className="grid gap-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className={tw('eyebrow')}>{director ? 'DIRECTOR' : 'PPC'} / VENDORS / {vendor.code}</span>
      <Link className={tw('button button-secondary')} to={backTo}><ArrowLeft size={16} /> All vendors</Link>
    </div>
    <PersistentMessage scope={`vendor-${code}-notice`} text={notice} kind="success" onDismiss={() => setNotice('')} className="rounded-xl bg-positive-soft p-3.5 text-body text-positive-ink" />

    <section className={tw('vp-hero')} aria-label="Vendor profile">
      <div aria-hidden="true" className={tw('vp-hero-grid')} />
      <div aria-hidden="true" className="pointer-events-none absolute -top-24 right-10 size-72 rounded-full bg-[#9baeff]/25 blur-3xl" />
      <div className="relative z-[1] flex flex-wrap items-start gap-5">
        <div className={tw('vp-monogram')}>{monogram(vendor.name)}</div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={tw('vp-hero-chip')}>{vendor.code}</span>
            {vendor.deletedAt ? <span className={`${tw('vp-hero-chip')} !bg-[#ff8b9c]/25`}>Deleted {shortDate(vendor.deletedAt)}{vendor.deletedBy ? ` · ${vendor.deletedBy}` : ''}</span>
              : <span className={tw('vp-hero-chip')}><span className="size-1.5 rounded-full bg-[#5ee0a0]" /> Active supplier</span>}
            {vendor.preferenceRank ? <span className={`${tw('vp-hero-chip')} !bg-[#ffd27a]/25`}><Award size={13} /> Rank #{vendor.preferenceRank}{vendor.preferenceRank === 1 ? ' · most preferred' : ''}</span> : null}
          </div>
          <h1 className="mt-3 text-[clamp(26px,3.4vw,38px)] leading-tight font-extrabold tracking-tight break-words">{vendor.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-body text-white/75">
            {vendor.categories?.length ? <span className="flex flex-wrap gap-1.5">{vendor.categories.map((category) => <span key={category} className={tw('vp-hero-tag')}>{category}</span>)}</span> : null}
            {vendor.city && <span className="inline-flex items-center gap-1.5"><MapPin size={14} />{vendor.city}</span>}
            {vendor.contactPerson && <span className="inline-flex items-center gap-1.5"><UserRound size={14} />{vendor.contactPerson}</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 max-[640px]:w-full">
          {vendor.email && <a className={tw('vp-hero-action')} href={`mailto:${vendor.email}`}><Mail size={15} /> Email</a>}
          {vendor.phone && <a className={tw('vp-hero-action')} href={`tel:${vendor.phone.replace(/\s/g, '')}`}><Phone size={15} /> Call</a>}
          {director && !vendor.deletedAt && <button type="button" className={`${tw('vp-hero-action')} !bg-white !text-accent-ink`} onClick={() => setTab('edit')}><Pencil size={15} /> Edit details</button>}
          {director && !vendor.deletedAt && <button type="button" className={`${tw('vp-hero-action')} hover:!bg-[#ff8b9c]/30`} aria-label={`Delete ${vendor.name}`} onClick={() => { setNotice(''); setDeleting(true) }}><Trash2 size={15} /> Delete</button>}
        </div>
      </div>
    </section>

    <div className={tw('vp-kpis')}>
      {kpiCards.map((card) => <div key={card.label} className={`${tw('vp-kpi')} ${tw(card.tone)}`}>
        <span className={tw('vp-kpi-icon')}><card.icon size={17} /></span>
        <strong title={String(card.value)}>{card.value}</strong><span>{card.label}</span><small>{card.sub}</small>
        {card.bar !== undefined && <span className={tw('vp-kpi-bar')} aria-hidden="true"><span style={{ width: `${card.bar}%` }} /></span>}
      </div>)}
      <div className={`${tw('vp-kpi')} ${tw('vp-kpi-green')}`}>
        <span className={tw('vp-kpi-icon')}><Truck size={17} /></span>
        <strong>{totals.delivery.Received}<em className="text-body font-bold not-italic text-muted"> / {deliveryTotal}</em></strong><span>Received</span>
        <small>{deliveryTotal ? `${totals.delivery.Ordered} on order · ${totals.delivery.Delayed} delayed` : 'No orders yet'}</small>
        {deliveryTotal > 0 && <span className={tw('vp-stack')} aria-label="Receiving mix">{(['Received', 'Ordered', 'Delayed'] as const).map((key) => totals.delivery[key] ? <span key={key} title={`${key}: ${totals.delivery[key]}`} className={tw(`vp-stack-${key.toLowerCase()}`)} style={{ flexGrow: totals.delivery[key] }} /> : null)}</span>}
      </div>
    </div>

    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div className="grid gap-5">
        <section className={tw('vp-card')} aria-label="Contact">
          <h2 className={tw('vp-card-title')}><Building2 size={16} /> Contact</h2>
          <ul className="m-0 grid list-none gap-1 p-0">{contact.map((row) => <li key={row.label} className={tw('vp-contact-row')}>
            <span className={tw('vp-contact-icon')}><row.icon size={15} /></span>
            <span className="min-w-0 flex-1"><small>{row.label}</small>{row.value ? row.href ? <a href={row.href}>{row.value}</a> : <strong>{row.value}</strong> : <em>Not provided</em>}</span>
            {row.value && row.copy && <button type="button" className={tw('mail-copy')} aria-label={`Copy ${row.label.toLowerCase()}`} title={`Copy ${row.label.toLowerCase()}`} onClick={() => copy(row.value!, row.label)}>{copied === row.label ? <Check size={13} /> : <Copy size={13} />}</button>}
          </li>)}</ul>
        </section>
        <section className={tw('vp-card')} aria-label="Ratings">
          <h2 className={tw('vp-card-title')}><Award size={16} /> Ratings</h2>
          <div className="flex flex-wrap items-center justify-around gap-4">
            <RatingGauge label="Quality" value={vendor.qualityRating} />
            <RatingGauge label="On-time delivery" value={vendor.deliveryRating} />
            <div className="grid justify-items-center gap-1 text-center"><span className={tw('vp-rank')}>{vendor.preferenceRank ? `#${vendor.preferenceRank}` : '—'}</span><span className="text-small font-bold text-ink-soft">Preference rank</span><small className="text-small text-muted">1 = most preferred</small></div>
          </div>
        </section>
        <section className={tw('vp-card')} aria-label="Work">
          <h2 className={tw('vp-card-title')}><ClipboardList size={16} /> Work</h2>
          <dl className="m-0 grid gap-3 text-body">
            <div><dt className={tw('field-label')}>Vendor type</dt><dd className="m-0 mt-1.5 flex flex-wrap gap-1.5">{vendor.categories?.length ? vendor.categories.map((category) => <StatusBadge key={category} tone={category === 'Job work' ? 'blue' : category === 'Other job work' ? 'purple' : category === 'Hardware' ? 'green' : 'neutral'}>{category}</StatusBadge>) : <em className="text-muted">Not set</em>}</dd></div>
            <div><dt className={tw('field-label')}>Area of work</dt><dd className="m-0 mt-1 text-ink">{vendor.areaOfWork || <em className="text-muted">Not recorded</em>}</dd></div>
            {vendor.remarks && <div><dt className={tw('field-label')}>Remarks</dt><dd className={tw('vp-quote')}>{vendor.remarks}</dd></div>}
          </dl>
        </section>
      </div>
      <div className="grid gap-5">
        <section className={tw('vp-card')} aria-label="Machines">
          <h2 className={tw('vp-card-title')}><Factory size={16} /> Machines <span className="ml-auto text-small font-bold text-muted">{machineTotal ? `${machineTotal} in total · ${VENDOR_MACHINES.filter((item) => vendor.machines?.[item]).length} of ${VENDOR_MACHINES.length} kinds` : 'None recorded'}</span></h2>
          <MachineTiles vendor={vendor} />
        </section>
        <section className={tw('vp-card')} aria-label="Recent activity">
          <h2 className={tw('vp-card-title')}><History size={16} /> Recent activity</h2>
          {activity.length ? <ol className={tw('vp-activity')}>{activity.map((item, index) => <li key={`${item.at}-${index}`}>
            <span className={`${tw('vp-activity-icon')} ${tw(`vp-activity-${item.tone}`)}`}><item.icon size={14} /></span>
            <span className="min-w-0 flex-1 truncate font-semibold text-ink">{item.text}</span><time className="text-small text-muted">{shortDate(item.at)}</time>
          </li>)}</ol> : <p className="m-0 text-body text-muted">No RFQs or orders yet. They appear here as soon as one is sent.</p>}
        </section>
      </div>
    </div>

    <section className={`${tw('surface')} overflow-hidden`} aria-label="Vendor records">
      <div className={tw('vp-tabs')} role="tablist" aria-label="Vendor records">
        {([['parts', 'Parts & quotes', parts.length, PackageCheck], ['mail', 'Mail history', data.emails.length, Mail], ...(director ? [['history', 'Change history', data.history.length, History], ...(vendor.deletedAt ? [] : [['edit', 'Edit details', undefined, Pencil]])] : [])] as [Tab, string, number | undefined, typeof Mail][]).map(([key, label, count, Icon]) =>
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tw('vp-tab')} onClick={() => setTab(key)}><Icon size={15} />{label}{count !== undefined && <span className={tw('count-chip')}>{count}</span>}</button>)}
      </div>
      <div className="p-5 max-[640px]:p-3">
        {tab === 'parts' && <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className={tw('mail-label')}>Project</span>
            {[['All', 'All projects'] as const, ...machines].map(([value, name]) => <button key={value} type="button" aria-pressed={machine === value} className={tw('vp-filter')} onClick={() => setMachine(value)}>{value === 'All' ? name : `${orderLabel(value)} · ${name}`}</button>)}
            <span className={`${tw('mail-label')} ml-2`}>Stage</span>
            <Select className={tw('toolbar-select')} aria-label="Filter by stage" value={stage} onChange={(event) => setStage(event.target.value as Stage | 'All')}><option value="All">All stages</option>{STAGES.map((item) => <option key={item}>{item}</option>)}</Select>
          </div>
          {visible.length ? <ul className="m-0 grid list-none gap-2.5 p-0">{visible.map((part) => {
            const stageName = stageOf(part)
            return <li key={part.key} className={tw('vp-part')} data-archived={!!part.archived}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><strong className="text-body text-accent-ink">{part.partNo}</strong><StatusBadge tone={STAGE_TONE[stageName]}>{stageName}</StatusBadge>{part.sourcing === 'Direct' && <StatusBadge tone="purple">Direct order</StatusBadge>}{part.archived && <span className="inline-flex" title={part.archivedAt ? `Archived ${shortDate(part.archivedAt)}` : undefined}><StatusBadge>{part.archiveReason === 'Cancelled' ? 'Archived' : `Archived · ${part.archiveReason ?? 'Re-ordered'}`}</StatusBadge></span>}</div>
                <p className="m-0 mt-1 truncate text-body font-semibold text-ink">{part.partName}</p>
                <p className="m-0 mt-0.5 text-small text-muted">{orderLabel(part.machineCode)} · {part.machineName} · {part.assemblyName} · Qty {part.quantity}</p>
              </div>
              <div className="text-right max-[760px]:text-left"><strong className="block text-head text-ink tabular-nums">{part.quote?.price ? money(part.quote.price) : '—'}</strong><small className="text-small text-muted">{priceNotSet(part) ? <>price not set{(part.receivedDate || part.dueDate || part.quote?.expectedDate) && <> · <OrderDay part={part} /></>}</> : <OrderDay part={part} />}</small></div>
              <PartPipeline part={part} />
              <Link className={tw('table-action')} to={director ? `/director/projects/${part.machineCode}` : `/ppc?part=${part.partId}`} aria-label={`Open ${part.partNo}`} title={director ? 'Open the project' : 'Open the part in PPC'}><ArrowUpRight size={15} /></Link>
            </li>
          })}</ul> : <p className="m-0 rounded-xl bg-surface-soft p-6 text-center text-body text-muted">{parts.length ? 'No parts match these filters.' : 'No part has been sent to this vendor yet. Choose them on a quotation sheet and send an RFQ.'}</p>}
        </>}
        {tab === 'mail' && (data.emails.length ? <EmailHistory emails={data.emails} vendorName={() => vendor.name} /> : <p className="m-0 rounded-xl bg-surface-soft p-6 text-center text-body text-muted">No emails to this vendor yet.</p>)}
        {tab === 'history' && director && <RecordHistory events={data.history} labels={fieldLabels} format={historyValue} empty="Changes to this vendor will appear here." />}
        {tab === 'edit' && director && !vendor.deletedAt && <VendorEditor key={`${vendor.code}:${vendor.revision ?? 0}`} vendor={vendor} vendors={vendors} onSaved={(saved) => { setNotice(`${saved.name} saved. PPC sees the change when its workspace refreshes.`); onChanged?.(saved); setTab('parts'); void load() }} onDelete={() => { setNotice(''); setDeleting(true) }} />}
      </div>
    </section>
    {deleting && <DeleteVendorDialog vendor={vendor} onClose={() => setDeleting(false)} onDeleted={(deleted) => { setDeleting(false); setNotice(`${deleted.name} deleted. Its history is kept under Deleted.`); onChanged?.(deleted); setTab('parts'); void load() }} />}
  </div>
}
