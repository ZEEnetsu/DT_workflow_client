import { orderLabel } from '../../../shared/domain/orders.js'
import { normalizeState } from '../../workflow/application/models.js'
import { cancelRequestNotices } from '../../workflow/application/cancel-request.js'
import { effectiveDue } from '../../workflow/application/quality.js'
import type { MachineRecord, WorkflowState } from '../../workflow/application/state.js'
import { pausedDays } from '../../workflow/application/order-status.js'
import { partList, plural, type Notice, type NotifyRole, type Severity } from './notice.js'
import { dayLabel, dayOf, daysBetween, istDay } from './time.js'

/** Agreed thresholds, in India calendar days. */
export const THRESHOLDS = {
  /** No price from a vendor this long after its RFQ. */
  quoteAfterRfq: 3,
  /** Winner chosen but the purchase order not sent. */
  orderAfterWinner: 2,
  /** Vendor delivery or raw material this long past its expected date. */
  lateDelivery: 1,
  /** Director is reminded this many days before the project's delivery date. */
  projectDueSoon: 3,
  /** Designer work still open this long after the project was published. */
  designAfterPublish: 3,
  /** A received lot still without a Quality verdict. */
  inspectAfterDelivery: 1,
  /** Part of the quantity ordered, the rest still not on any purchase order (working days since the latest order). */
  stillToOrder: 2,
}

interface VendorFlow {
  sourcing?: 'RFQ' | 'Direct'; rfqSentTo?: Record<string, string>; quotes?: { vendorCode: string; price?: string; expectedDate?: string }[]
  winningVendorCode?: string; winnerChosenAt?: string; orderSentAt?: string; deliveryStatus?: string; revisedDate?: string; orderQty?: number
}
interface MaterialFlow { status?: string; expectedDate?: string }

/**
 * A combined RFQ or order email, or a cancellation notice to a vendor, that failed or whose delivery is uncertain.
 * Status 'attachments': an RFQ or order that went out while a follow-up with the rest of its files did not.
 */
export interface DispatchInfo {
  id: string; machineCode: string; kind: 'RFQ' | 'ORDER' | 'CANCEL' | 'WITHDRAW' | 'REVISION'; vendorName: string; status: string; parts: number; poNumber?: string
}

/**
 * PPC retries RFQ and order emails with Send all pending. A cancellation notice already took effect, so the
 * Director (on the order page) and PPC (on Receiving) both hear that the vendor was not told yet.
 */
export function dispatchReminder(dispatch: DispatchInfo): Notice[] {
  const uncertain = dispatch.status !== 'failed'
  const base = { kind: 'reminder', type: 'mail-failed', severity: 'danger', machineCode: dispatch.machineCode, dedupeKey: `mail:${dispatch.id}` } as const
  if (dispatch.kind === 'CANCEL' || dispatch.kind === 'WITHDRAW') {
    const document = dispatch.kind === 'CANCEL' ? `Cancellation email${dispatch.poNumber ? ` for ${dispatch.poNumber}` : ''}` : 'RFQ withdrawal email'
    const title = uncertain ? `Check the mailbox: ${document} to ${dispatch.vendorName} may not have gone out` : `${document} to ${dispatch.vendorName} not sent`
    const facts = `${orderLabel(dispatch.machineCode)} · ${plural(dispatch.parts, 'part')}. The cancellation took effect; the vendor has not been told yet.`
    return [
      { ...base, role: 'director', title, link: `/director/projects/${dispatch.machineCode}`, body: `${facts} ${uncertain ? 'Check the Sent folder, then record the result under Vendor orders.' : 'Retry under Vendor orders.'}` },
      { ...base, role: 'ppc', title, link: '/ppc/receiving', body: `${facts} ${uncertain ? 'The Director checks the sending mailbox before it is resent.' : 'Retry from the Cancelled tab.'}` },
    ]
  }
  if (dispatch.kind === 'REVISION') {
    const document = `Revised drawing${dispatch.poNumber ? ` for ${dispatch.poNumber}` : ''}`
    const title = uncertain ? `Check the mailbox: ${document} to ${dispatch.vendorName} may not have gone out` : `${document} to ${dispatch.vendorName} not sent`
    const facts = `${orderLabel(dispatch.machineCode)}. The new drawing is in use here; the vendor still has the old one.`
    return (['director', 'ppc'] as const).map((role) => ({
      ...base, role, title, link: role === 'director' ? '/director/revisions?tab=decided' : '/ppc/receiving',
      body: `${facts} ${role === 'ppc' ? 'The Director sends it again from Revisions.' : uncertain ? 'Check the Sent folder, then record the result under Revisions.' : 'Retry under Revisions.'}`,
    }))
  }
  const document = dispatch.kind === 'RFQ' ? 'RFQ' : `Purchase order${dispatch.poNumber ? ` ${dispatch.poNumber}` : ''}`
  // The RFQ or PO went out; a follow-up email in its thread with the rest of the files did not.
  if (dispatch.status === 'attachments') return [{
    ...base, role: 'ppc', severity: 'warning',
    title: `Files for the ${dispatch.kind === 'RFQ' ? 'RFQ' : document.replace('Purchase order', 'purchase order')} to ${dispatch.vendorName} not all sent`,
    body: `${orderLabel(dispatch.machineCode)} · ${plural(dispatch.parts, 'part')}. The ${dispatch.kind === 'RFQ' ? 'RFQ' : 'purchase order'} went out, but an email with its remaining drawing files did not. Send them with Send all pending ${dispatch.kind === 'RFQ' ? 'RFQs' : 'orders'}.`,
    link: dispatch.kind === 'RFQ' ? '/ppc/quotations' : '/ppc/orders',
  }]
  return [{
    ...base, role: 'ppc',
    title: uncertain ? `Check the mailbox: ${document} to ${dispatch.vendorName} may not have gone out` : `${document} email to ${dispatch.vendorName} failed`,
    body: `${orderLabel(dispatch.machineCode)} · ${plural(dispatch.parts, 'part')}. ${uncertain ? 'Check the Sent folder before resending.' : `Retry with Send all pending ${dispatch.kind === 'RFQ' ? 'RFQs' : 'orders'}.`}`,
    link: dispatch.kind === 'RFQ' ? '/ppc/quotations' : '/ppc/orders',
  }]
}

interface Group { role: NotifyRole; type: string; severity: Severity; link: string; machine: MachineRecord; partNos: string[]; day: string; render: (parts: string, day: string) => { title: string; body: string } }

/** Every reminder whose condition holds right now. Each has a stable key, so the job can open and resolve them. */
export function openReminders(saved: WorkflowState, dispatches: readonly DispatchInfo[], now: Date): Notice[] {
  const state = normalizeState(saved)
  const today = istDay(now)
  const age = (value: unknown) => {
    const day = dayOf(value)
    return day === undefined ? undefined : daysBetween(day, today)
  }
  // Our own follow-ups skip the days the Director held or deleted the order; vendor and client dates stay as agreed.
  const workingAge = (value: unknown, machine: MachineRecord) => {
    const day = dayOf(value)
    return day === undefined ? undefined : daysBetween(day, today) - pausedDays(machine, day, today)
  }
  const active = new Map(state.machines.filter((machine) => machine.status === 'Active').map((machine) => [machine.code, machine]))
  const label = (machine: MachineRecord) => `${orderLabel(machine.code)} · ${machine.name}`
  const vendorName = (code: string) => String(state.vendors.find((vendor) => vendor.code === code)?.name ?? code)
  // The audit trail is newest first; parts saved before winnerChosenAt existed fall back to their last change.
  const lastChange = new Map<string, string>()
  for (const event of state.audit) if (typeof event.partId === 'string' && typeof event.at === 'string' && !lastChange.has(event.partId)) lastChange.set(event.partId, event.at)

  const groups = new Map<string, Group>()
  const add = (key: string, partNo: string, day: string, group: Omit<Group, 'partNos' | 'day'>) => {
    const existing = groups.get(key)
    if (existing) { existing.partNos.push(partNo); if (day < existing.day) existing.day = day }
    else groups.set(key, { ...group, partNos: [partNo], day })
  }

  for (const part of state.parts) {
    const machine = active.get(part.machineCode)
    if (!machine || part.kind !== 'MFG') continue
    for (const lot of part.quality?.lots ?? []) {
      if (lot.voidedAt || lot.verdict) continue
      const waited = workingAge(lot.deliveredAt, machine)
      if (waited !== undefined && waited >= THRESHOLDS.inspectAfterDelivery) add(`inspect-overdue:${machine.code}`, part.partNo, dayOf(lot.deliveredAt)!, {
        role: 'quality', type: 'inspect-overdue', severity: 'warning', link: '/quality', machine,
        render: (parts, day) => ({ title: 'Inspection overdue', body: `${label(machine)}: ${parts} received ${dayLabel(day)} and not yet inspected.` }),
      })
    }
    if (part.ppc.route === 'Vendor') {
      const flow = part.ppc.vendor as VendorFlow | undefined
      if (!flow) continue
      // A direct order no longer waits for quotes, even if RFQs went out earlier.
      if (!flow.winningVendorCode && !flow.orderSentAt && flow.sourcing !== 'Direct') {
        for (const [code, sentAt] of Object.entries(flow.rfqSentTo ?? {})) {
          const waited = workingAge(sentAt, machine)
          const quoted = flow.quotes?.some((quote) => quote.vendorCode === code && String(quote.price ?? '').trim())
          if (quoted || waited === undefined || waited < THRESHOLDS.quoteAfterRfq) continue
          const vendor = vendorName(code)
          add(`rfq-no-quote:${machine.code}:${code}`, part.partNo, dayOf(sentAt)!, {
            role: 'ppc', type: 'rfq-no-quote', severity: 'warning', link: '/ppc/quotations', machine,
            render: (parts, day) => ({ title: `No quote from ${vendor} yet`, body: `${label(machine)}: ${parts}. RFQ sent ${dayLabel(day)}.` }),
          })
        }
      }
      if (flow.winningVendorCode && !flow.orderSentAt) {
        const chosenAt = flow.winnerChosenAt ?? lastChange.get(part.id)
        const waited = workingAge(chosenAt, machine)
        if (waited !== undefined && waited >= THRESHOLDS.orderAfterWinner) add(`order-not-sent:${machine.code}`, part.partNo, dayOf(chosenAt)!, {
          role: 'ppc', type: 'order-not-sent', severity: 'warning', link: '/ppc/orders', machine,
          render: (parts, day) => ({ title: 'Purchase orders waiting to be sent', body: `${label(machine)}: ${parts} have a chosen vendor since ${dayLabel(day)} but no order sent.` }),
        })
      }
      // Due on PPC's revised day once the vendor warned of a delay, else the winning quote's day. Every purchase order
      // of the part counts, those split off the live flow (partial ordering) too.
      const portions = (Array.isArray(part.ppc.portions) ? part.ppc.portions : []) as VendorFlow[]
      for (const order of [...portions, flow]) {
        if (!order.orderSentAt || !order.winningVendorCode || order.deliveryStatus === 'Received') continue
        const expected = effectiveDue(order)
        const late = age(expected)
        const vendor = vendorName(order.winningVendorCode)
        if (late !== undefined && late >= THRESHOLDS.lateDelivery) add(`delivery-late:${machine.code}:${order.winningVendorCode}`, part.partNo, expected!, {
          role: 'ppc', type: 'delivery-late', severity: 'danger', link: '/ppc/receiving', machine,
          render: (parts, day) => ({ title: `Delivery overdue from ${vendor}`, body: `${label(machine)}: ${parts} due ${dayLabel(day)} and not yet received.` }),
        })
      }
      // Partial ordering: some pieces are on order and the rest still waits for a vendor.
      if (portions.length && !flow.orderSentAt && !flow.winningVendorCode && (flow.orderQty ?? 0) > 0) {
        const since = portions.map((order) => order.orderSentAt).filter((value): value is string => !!value).sort().pop()
        const waited = workingAge(since, machine)
        const ordered = portions.reduce((total, order) => total + (order.orderQty ?? 0), 0)
        if (waited !== undefined && waited >= THRESHOLDS.stillToOrder) add(`still-to-order:${machine.code}`, `${part.partNo} (${flow.orderQty} of ${ordered + (flow.orderQty ?? 0)})`, dayOf(since)!, {
          role: 'ppc', type: 'still-to-order', severity: 'warning', link: '/ppc/orders', machine,
          render: (parts, day) => ({ title: 'Qty still to order', body: `${label(machine)}: ${parts} still to order. Part of the quantity was ordered ${dayLabel(day)}.` }),
        })
      }
    } else if (part.ppc.route === 'In-house') {
      const material = part.ppc.material as MaterialFlow | undefined
      const late = material?.status === 'Ordered' ? age(material.expectedDate) : undefined
      if (late !== undefined && late >= THRESHOLDS.lateDelivery) add(`material-late:${machine.code}`, part.partNo, dayOf(material!.expectedDate)!, {
        role: 'ppc', type: 'material-late', severity: 'danger', link: '/ppc/machining', machine,
        render: (parts, day) => ({ title: 'Raw material overdue', body: `${label(machine)}: material for ${parts} was expected ${dayLabel(day)} and is not yet received.` }),
      })
    }
  }

  // STD partial ordering: Purchase Major placed a PO for part of a part, and the rest still has no vendor.
  const stdLines = (state.stdLines ?? []).filter((line) => !line.archivedAt && line.purchaseRoute !== 'minor')
  const stdParts = new Map((state.stdCatalog ?? []).map((part) => [part.id, part]))
  for (const line of stdLines) {
    const machine = active.get(line.orderCode)
    if (!machine || line.poSentAt || line.chosenVendorCode || !line.approvedAt || line.orderQty <= 0) continue
    const placed = stdLines.filter((item) => item.orderCode === line.orderCode && item.catalogId === line.catalogId && item.poSentAt)
    if (!placed.length) continue
    const since = placed.map((item) => item.poSentAt!).sort().pop()
    const waited = workingAge(since, machine)
    const ordered = placed.reduce((total, item) => total + item.orderQty, 0)
    const partNo = stdParts.get(line.catalogId)?.partNo ?? line.catalogId
    if (waited !== undefined && waited >= THRESHOLDS.stillToOrder) add(`std-still-to-order:${machine.code}`, `${partNo} (${line.orderQty} of ${ordered + line.orderQty})`, dayOf(since)!, {
      role: 'purchase', type: 'still-to-order', severity: 'warning', link: '/purchase/quotations', machine,
      render: (parts, day) => ({ title: 'STD qty still to order', body: `${label(machine)}: ${parts} still to order. Part of the quantity was ordered ${dayLabel(day)}.` }),
    })
  }

  const reminders: Notice[] = [...groups].map(([dedupeKey, group]) => ({
    role: group.role, kind: 'reminder', type: group.type, severity: group.severity, link: group.link, machineCode: group.machine.code, dedupeKey,
    ...group.render(partList(group.partNos), group.day),
  }))
  // PPC's cancellation requests wait for the Director while the work can still be cancelled.
  reminders.push(...cancelRequestNotices(state))

  // The Designer works on each model's one parts list: one reminder per model, from its first active order.
  for (const model of state.models ?? []) {
    const orders = [...active.values()].filter((order) => order.modelCode === model.code && order.publishedAt).sort((a, b) => String(a.publishedAt).localeCompare(String(b.publishedAt)))
    const first = orders[0]
    const published = first && workingAge(first.publishedAt, first)
    if (!first || published === undefined || published < THRESHOLDS.designAfterPublish) continue
    const parts = (state.designParts ?? []).filter((part) => part.modelCode === model.code)
    const since = dayLabel(dayOf(first.publishedAt)!)
    const name = `Model ${model.code} · ${model.name}`
    if (!parts.length && !Object.keys(state.importedFiles[model.code] ?? {}).length) reminders.push({
      role: 'designer', kind: 'reminder', type: 'import-pending', severity: 'warning', link: '/designer', machineCode: model.code, dedupeKey: `import-pending:${model.code}`,
      title: 'Part lists not imported', body: `${name} was published ${since}. Designer imports MFG; Electrical Head imports STD.`,
    })
    const pending = parts.filter((part) => part.kind === 'MFG' && !part.drawing).length
    if (pending) reminders.push({
      role: 'designer', kind: 'reminder', type: 'drawing-pending', severity: 'warning', link: '/designer', machineCode: model.code, dedupeKey: `drawing-pending:${model.code}`,
      title: 'Drawings pending', body: `${name}: ${plural(pending, 'MFG part')} still ${pending === 1 ? 'needs' : 'need'} a PDF drawing (published ${since}).`,
    })
  }

  for (const machine of active.values()) {
    const importAge = workingAge(machine.publishedAt, machine)
    if (!state.stdImportedOrders?.includes(machine.code) && importAge !== undefined && importAge >= THRESHOLDS.designAfterPublish) reminders.push({
      role: 'electrical', kind: 'reminder', type: 'std-import-pending', severity: 'warning', link: '/electrical',
      machineCode: machine.code, dedupeKey: `std-import-pending:${machine.code}`,
      title: 'STD list not imported', body: `${label(machine)} was published ${dayLabel(dayOf(machine.publishedAt)!)}. Upload its STD list.`,
    })
    const delivery = dayOf(machine.expectedDeliveryDate)
    if (delivery) {
      const left = daysBetween(today, delivery)
      const link = `/director/projects/${machine.code}`
      if (left < 0) reminders.push({
        role: 'director', kind: 'reminder', type: 'project-overdue', severity: 'danger', link, machineCode: machine.code, dedupeKey: `project-overdue:${machine.code}`,
        title: 'Project overdue', body: `${label(machine)} was due ${dayLabel(delivery)} (${plural(-left, 'day')} ago) and is still active.`,
      })
      else if (left <= THRESHOLDS.projectDueSoon) reminders.push({
        role: 'director', kind: 'reminder', type: 'project-due', severity: 'warning', link, machineCode: machine.code, dedupeKey: `project-due:${machine.code}`,
        title: left === 0 ? 'Project due today' : `Project due in ${plural(left, 'day')}`, body: `${label(machine)} · expected delivery ${dayLabel(delivery)}.`,
      })
    }
  }

  // RFQ and order emails of a paused order are not resent until it resumes or is restored, so their reminder waits too.
  // Cancellation notices still go out: the cancellation already took effect.
  const paused = (code: string) => ['On hold', 'Deleted'].includes(state.machines.find((machine) => machine.code === code)?.status ?? '')
  const resendable = (dispatch: DispatchInfo) => dispatch.kind === 'CANCEL' || dispatch.kind === 'WITHDRAW' || dispatch.kind === 'REVISION' || !paused(dispatch.machineCode)
  for (const dispatch of dispatches) if (['failed', 'uncertain'].includes(dispatch.status) && resendable(dispatch)) reminders.push(...dispatchReminder(dispatch))
  return reminders
}
