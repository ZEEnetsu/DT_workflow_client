import type { MachineRecord, WorkflowState } from '../../workflow/application/state.js'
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
  /** A delivered lot still without a Quality verdict. */
  inspectAfterDelivery: 1,
}

interface VendorFlow {
  sourcing?: 'RFQ' | 'Direct'; rfqSentTo?: Record<string, string>; quotes?: { vendorCode: string; price?: string; expectedDate?: string }[]
  winningVendorCode?: string; winnerChosenAt?: string; orderSentAt?: string; deliveryStatus?: string
}
interface MaterialFlow { status?: string; expectedDate?: string }

/** A combined RFQ or order email that failed, or whose delivery is uncertain. */
export interface DispatchInfo {
  id: string; machineCode: string; kind: 'RFQ' | 'ORDER'; vendorName: string; status: string; parts: number; poNumber?: string
}

export function dispatchReminder(dispatch: DispatchInfo): Notice {
  const document = dispatch.kind === 'RFQ' ? 'RFQ' : `Purchase order${dispatch.poNumber ? ` ${dispatch.poNumber}` : ''}`
  const uncertain = dispatch.status !== 'failed'
  return {
    role: 'ppc', kind: 'reminder', type: 'mail-failed', severity: 'danger', machineCode: dispatch.machineCode, dedupeKey: `mail:${dispatch.id}`,
    title: uncertain ? `Check the mailbox: ${document} to ${dispatch.vendorName} may not have gone out` : `${document} email to ${dispatch.vendorName} failed`,
    body: `Machine ${dispatch.machineCode} · ${plural(dispatch.parts, 'part')}. ${uncertain ? 'Check the Sent folder before resending.' : `Retry with Send all pending ${dispatch.kind === 'RFQ' ? 'RFQs' : 'orders'}.`}`,
    link: dispatch.kind === 'RFQ' ? '/ppc/quotations' : '/ppc/orders',
  }
}

interface Group { role: NotifyRole; type: string; severity: Severity; link: string; machine: MachineRecord; partNos: string[]; day: string; render: (parts: string, day: string) => { title: string; body: string } }

/** Every reminder whose condition holds right now. Each has a stable key, so the job can open and resolve them. */
export function openReminders(state: WorkflowState, dispatches: readonly DispatchInfo[], now: Date): Notice[] {
  const today = istDay(now)
  const age = (value: unknown) => {
    const day = dayOf(value)
    return day === undefined ? undefined : daysBetween(day, today)
  }
  const active = new Map(state.machines.filter((machine) => machine.status === 'Active').map((machine) => [machine.code, machine]))
  const label = (machine: MachineRecord) => `${machine.code} · ${machine.name}`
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
      const waited = age(lot.deliveredAt)
      if (waited !== undefined && waited >= THRESHOLDS.inspectAfterDelivery) add(`inspect-overdue:${machine.code}`, part.partNo, dayOf(lot.deliveredAt)!, {
        role: 'quality', type: 'inspect-overdue', severity: 'warning', link: '/quality', machine,
        render: (parts, day) => ({ title: 'Inspection overdue', body: `${label(machine)}: ${parts} delivered ${dayLabel(day)} and not yet inspected.` }),
      })
    }
    if (part.ppc.route === 'Vendor') {
      const flow = part.ppc.vendor as VendorFlow | undefined
      if (!flow) continue
      // A direct order no longer waits for quotes, even if RFQs went out earlier.
      if (!flow.winningVendorCode && !flow.orderSentAt && flow.sourcing !== 'Direct') {
        for (const [code, sentAt] of Object.entries(flow.rfqSentTo ?? {})) {
          const waited = age(sentAt)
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
        const waited = age(chosenAt)
        if (waited !== undefined && waited >= THRESHOLDS.orderAfterWinner) add(`order-not-sent:${machine.code}`, part.partNo, dayOf(chosenAt)!, {
          role: 'ppc', type: 'order-not-sent', severity: 'warning', link: '/ppc/orders', machine,
          render: (parts, day) => ({ title: 'Purchase orders waiting to be sent', body: `${label(machine)}: ${parts} have a chosen vendor since ${dayLabel(day)} but no order sent.` }),
        })
      }
      if (flow.orderSentAt && flow.winningVendorCode && flow.deliveryStatus !== 'Delivered') {
        const expected = flow.quotes?.find((quote) => quote.vendorCode === flow.winningVendorCode)?.expectedDate
        const late = age(expected)
        const vendor = vendorName(flow.winningVendorCode)
        if (late !== undefined && late >= THRESHOLDS.lateDelivery) add(`delivery-late:${machine.code}:${flow.winningVendorCode}`, part.partNo, dayOf(expected)!, {
          role: 'ppc', type: 'delivery-late', severity: 'danger', link: '/ppc/orders', machine,
          render: (parts, day) => ({ title: `Delivery overdue from ${vendor}`, body: `${label(machine)}: ${parts} due ${dayLabel(day)} and not yet delivered.` }),
        })
      }
    } else if (part.ppc.route === 'In-house') {
      const material = part.ppc.material as MaterialFlow | undefined
      const late = material?.status === 'Ordered' ? age(material.expectedDate) : undefined
      if (late !== undefined && late >= THRESHOLDS.lateDelivery) add(`material-late:${machine.code}`, part.partNo, dayOf(material!.expectedDate)!, {
        role: 'ppc', type: 'material-late', severity: 'danger', link: '/ppc', machine,
        render: (parts, day) => ({ title: 'Raw material overdue', body: `${label(machine)}: material for ${parts} was expected ${dayLabel(day)} and is not yet received.` }),
      })
    }
  }

  const reminders: Notice[] = [...groups].map(([dedupeKey, group]) => ({
    role: group.role, kind: 'reminder', type: group.type, severity: group.severity, link: group.link, machineCode: group.machine.code, dedupeKey,
    ...group.render(partList(group.partNos), group.day),
  }))

  for (const machine of active.values()) {
    const published = age(machine.publishedAt)
    if (published !== undefined && published >= THRESHOLDS.designAfterPublish) {
      const parts = state.parts.filter((part) => part.machineCode === machine.code)
      const since = dayLabel(dayOf(machine.publishedAt)!)
      if (!parts.length && !Object.keys(state.importedFiles[machine.code] ?? {}).length) reminders.push({
        role: 'designer', kind: 'reminder', type: 'import-pending', severity: 'warning', link: '/designer', machineCode: machine.code, dedupeKey: `import-pending:${machine.code}`,
        title: 'Part lists not imported', body: `${label(machine)} was published ${since}. Import the MFG and STD part lists.`,
      })
      const pending = parts.filter((part) => part.kind === 'MFG' && !part.drawing).length
      if (pending) reminders.push({
        role: 'designer', kind: 'reminder', type: 'drawing-pending', severity: 'warning', link: '/designer', machineCode: machine.code, dedupeKey: `drawing-pending:${machine.code}`,
        title: 'Drawings pending', body: `${label(machine)}: ${plural(pending, 'MFG part')} still ${pending === 1 ? 'needs' : 'need'} a PDF drawing (published ${since}).`,
      })
    }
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

  for (const dispatch of dispatches) if (['failed', 'uncertain'].includes(dispatch.status)) reminders.push(dispatchReminder(dispatch))
  return reminders
}
