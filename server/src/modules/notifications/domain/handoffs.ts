import { createHash } from 'node:crypto'
import { orderLabel } from '../../../shared/domain/orders.js'
import { partList, plural, type Notice } from './notice.js'

/** An order of a model (`code` is the order key: 5069, 5069-2), or with `model` the model itself. */
interface Machine { code: string; name: string; model?: boolean }
/** A short, fixed-length key part for a list of any length. */
const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16)
const label = (machine: Machine) => machine.model ? `Model ${machine.code} · ${machine.name}` : `${orderLabel(machine.code)} · ${machine.name}`

/** Hand-offs: something one role did that is now another role's work. */
export const handoffs = {
  /** A new model waits for the Designer's lists; a new order of a model that has them is ready for PPC to plan. */
  projectPublished: (machine: Machine, actor: string, partsListed = false): Notice[] => [partsListed ? {
    role: 'ppc', kind: 'update', type: 'project-published', severity: 'info', link: '/ppc', machineCode: machine.code,
    title: `New order ${label(machine)}`, body: `Published by ${actor}. Its parts list is in place: plan the MFG parts.`,
  } : {
    role: 'designer', kind: 'update', type: 'project-published', severity: 'info', link: '/designer', machineCode: machine.code,
    title: `New project ${label(machine)}`, body: `Published by ${actor}. Designer imports MFG; Electrical Head imports STD.`,
  }, {
    role: 'electrical', kind: 'update', type: 'std-import-requested', severity: 'info', link: '/electrical', machineCode: machine.code,
    title: `STD list needed for ${label(machine)}`, body: `${actor} published this order. Upload its STD list and verify the calculated quantities.`,
  }],

  /** The Designer hears only when the model has no open order left. */
  projectCompleted: (machine: Machine, actor: string, lastOpen = true): Notice[] => (lastOpen ? ['designer', 'ppc'] as const : ['ppc'] as const).map((role) => ({
    role, kind: 'update', type: 'project-completed', severity: 'info', link: role === 'ppc' ? '/ppc' : '/designer', machineCode: machine.code,
    title: `Project ${label(machine)} completed`, body: `Marked completed by ${actor}. No further work is expected on it.`,
  })),

  partsImported: (machine: Machine, kind: 'MFG' | 'STD', actor: string, added: number, updated: number): Notice[] => {
    const counts = [added && `${added} new`, updated && `${updated} updated`].filter(Boolean).join(', ')
    const director: Notice = {
      role: 'director', kind: 'update', type: 'parts-imported', severity: 'info', link: `/director/projects/${machine.code}`, machineCode: machine.code,
      title: `${kind} part list imported for ${label(machine)}`, body: `${actor} imported ${plural(added + updated, 'part')} (${counts}).`,
    }
    // PPC plans MFG parts only, and each one once its drawing arrives.
    return kind === 'MFG' ? [director, {
      role: 'ppc', kind: 'update', type: 'parts-imported', severity: 'info', link: '/ppc', machineCode: machine.code,
      title: `MFG part list imported for ${label(machine)}`, body: `${actor} imported ${plural(added + updated, 'part')} (${counts}). Parts become ready to plan as drawings arrive.`,
    }] : [director]
  },

  /** Parts added by hand, one notice per machine per day for the other role, listing today's additions. */
  partsAdded: (machine: Machine, role: 'designer' | 'director', actor: string, partNos: string[], day: string): Notice => ({
    role, kind: 'update', type: 'parts-added', severity: 'info', machineCode: machine.code, dedupeKey: `parts-added:${machine.code}:${day}`,
    link: role === 'designer' ? '/designer' : `/director/projects/${machine.code}`,
    title: `Parts added to ${label(machine)}`,
    body: `${actor} added ${partList(partNos)}.${role === 'designer' ? ' Attach PDF drawings to the MFG parts.' : ''}`,
  }),

  /** One notice per machine per day; each upload refreshes the count and marks it unread again. */
  drawingsReady: (machine: Machine, count: number, day: string): Notice => ({
    role: 'ppc', kind: 'update', type: 'drawings-ready', severity: 'info', link: '/ppc', machineCode: machine.code, dedupeKey: `drawings:${machine.code}:${day}`,
    title: `Drawings ready on ${label(machine)}`, body: `${plural(count, 'part')} received a PDF drawing today and can be planned.`,
  }),

  orderSent: (machine: Machine, vendorName: string, poNumber: string | undefined, parts: number, actor: string): Notice => ({
    role: 'director', kind: 'update', type: 'order-sent', severity: 'info', link: `/director/projects/${machine.code}`, machineCode: machine.code,
    title: `Purchase order ${poNumber ? `${poNumber} ` : ''}sent to ${vendorName}`, body: `${label(machine)}: ${plural(parts, 'part')} ordered by ${actor}.`,
  }),

  /** One notice per machine per day for Quality; each receipt refreshes the list and marks it unread again. */
  partsDelivered: (machine: Machine, partNos: string[], day: string): Notice => ({
    role: 'quality', kind: 'update', type: 'parts-delivered', severity: 'info', link: '/quality', machineCode: machine.code, dedupeKey: `parts-delivered:${machine.code}:${day}`,
    title: `Parts received on ${label(machine)}`, body: `${partList(partNos)} received today and ready for inspection.`,
  }),

  machiningFinished: (machine: Machine, partNos: string[], day: string): Notice => ({
    role: 'quality', kind: 'update', type: 'parts-delivered', severity: 'info', link: '/quality', machineCode: machine.code, dedupeKey: `machining-finished:${machine.code}:${day}`,
    title: `Machining complete on ${label(machine)}`, body: `${partList(partNos)} finished in-house machining and is ready for inspection.`,
  }),

  /** Rework or reject pieces that PPC must confirm; refreshed per machine per day. */
  qualityReturn: (machine: Machine, partNos: string[], day: string): Notice => ({
    role: 'ppc', kind: 'update', type: 'quality-return', severity: 'warning', link: '/ppc/quality-returns', machineCode: machine.code, dedupeKey: `quality-return:${machine.code}:${day}`,
    title: `Quality returns on ${label(machine)}`, body: `Quality marked rework or reject pieces on ${partList(partNos)}. Confirm the follow-up.`,
  }),

  /** Pieces Quality approved today; Assembly can collect them. */
  partsApproved: (machine: Machine, partNos: string[], day: string): Notice => ({
    role: 'assembly', kind: 'update', type: 'parts-approved', severity: 'info', link: '/assembly', machineCode: machine.code, dedupeKey: `parts-approved:${machine.code}:${day}`,
    title: `Parts approved on ${label(machine)}`, body: `Quality approved pieces of ${partList(partNos)} today.`,
  }),

  /** A complete kit of OK pieces no build holds yet: a machine can start the assembly. */
  assemblyReady: (machine: Machine, assembly: { code: string; name: string }, free: number, units: number, day: string): Notice => ({
    role: 'assembly', kind: 'update', type: 'assembly-ready', severity: 'info', link: '/assembly', machineCode: machine.code, dedupeKey: `assembly-ready:${machine.code}:${assembly.code}:${day}`,
    title: `Assembly ${assembly.code} ready on ${label(machine)}`,
    body: units === 1 ? `Every MFG part of ${assembly.code} · ${assembly.name} is approved by Quality.` : `${plural(free, 'kit')} of ${assembly.code} · ${assembly.name} approved by Quality and ready to build.`,
  }),

  /** Assembly sent approved pieces back to Quality. */
  assemblyIssue: (machine: Machine, partNos: string[], actor: string, day: string): Notice => ({
    role: 'quality', kind: 'update', type: 'assembly-issue', severity: 'warning', link: '/quality', machineCode: machine.code, dedupeKey: `assembly-issue:${machine.code}:${day}`,
    title: `Assembly raised an issue on ${label(machine)}`, body: `${actor} sent pieces of ${partList(partNos)} back for inspection.`,
  }),

  /**
   * The Designer changed parts whose RFQ or purchase order already went out. The notice lists that change's parts;
   * the same parts changed again on the same day refresh it rather than adding another.
   */
  orderedPartsChanged: (machine: Machine, partNos: string[], actor: string, day: string): Notice => ({
    role: 'ppc', kind: 'update', type: 'design-changed', severity: 'warning', link: '/ppc', machineCode: machine.code, dedupeKey: `design-changed:${machine.code}:${day}:${digest([...new Set(partNos)].sort().join(','))}`,
    title: `Design changed on ordered parts of ${label(machine)}`, body: `${actor} changed ${partList(partNos)} after the RFQ or purchase order went out. Check the quantity and drawing with the vendor.`,
  }),

  /**
   * PPC asks the Director to cancel a purchase order or a chosen vendor, or to withdraw one vendor's RFQ, for
   * the parts asked about together. Open while any of them can still be cancelled: the reminder job rebuilds
   * it and resolves it after that.
   */
  cancelRequested: (machine: Machine, ask: { key: string; link: string; kind: 'PO' | 'Winner' | 'RFQ'; vendorName: string; poNumber?: string; partNos: string[] }, request: { by: string; reason: string }): Notice => ({
    role: 'director', kind: 'reminder', type: 'cancel-requested', severity: 'warning', link: ask.link, machineCode: machine.code, dedupeKey: ask.key,
    title: ask.kind === 'RFQ' ? `RFQ withdrawal requested: ${ask.vendorName}` : ask.kind === 'PO' ? `Cancellation requested: ${ask.poNumber ?? 'purchase order'} · ${ask.vendorName}` : `Cancellation requested: ${ask.partNos.length === 1 ? ask.partNos[0] : partList(ask.partNos)} from ${ask.vendorName}`,
    body: `${label(machine)}${ask.kind === 'Winner' ? '' : ` · ${partList(ask.partNos)}`}. ${request.by} asks: ${request.reason}`,
  }),

  /** The Director changed how many machines an order builds: PPC's quantities follow, Assembly gets or loses columns. */
  machinesChanged: (machine: Machine, before: number, after: number, shortParts: number, actor: string): Notice[] => (['ppc', 'assembly'] as const).map((role) => ({
    role, kind: 'update', type: 'machines-changed', severity: role === 'ppc' && shortParts > 0 ? 'warning' : 'info', link: role === 'ppc' ? '/ppc/receiving' : '/assembly', machineCode: machine.code,
    title: `${label(machine)} now builds ${plural(after, 'machine')}`,
    body: role === 'ppc'
      ? `${actor} changed the order from ${before} to ${after}. Required quantities follow${shortParts ? `; ${plural(shortParts, 'part')} already ordered ${shortParts === 1 ? 'is' : 'are'} short and need${shortParts === 1 ? 's' : ''} a re-order once received` : ''}.`
      : `${actor} changed the order from ${before} to ${after} machines.`,
  })),

  /**
   * The Director cancelled vendor work: a purchase order ('PO'), a chosen vendor ('Winner') or one vendor's RFQ ('RFQ').
   * PPC re-sources and reads the internal reason; Quality and Assembly only learn the parts come later
   * (no PO number or price, and Assembly not the vendor either).
   */
  orderCancelled: (machine: Machine, cancel: { kind: 'PO' | 'Winner' | 'RFQ'; vendorName: string; poNumber?: string; partNos: string[]; reason: string; actor: string }): Notice[] => {
    const parts = partList(cancel.partNos)
    const what = cancel.kind === 'PO' ? `Purchase order ${cancel.poNumber ? `${cancel.poNumber} ` : ''}to ${cancel.vendorName} cancelled` : cancel.kind === 'Winner' ? `${cancel.vendorName} no longer chosen` : `RFQ to ${cancel.vendorName} withdrawn`
    const next = cancel.kind === 'RFQ' ? 'Other quotations continue.' : 'Start a fresh RFQ, direct order or in-house route.'
    const later = cancel.kind === 'RFQ' ? 'one quotation request was withdrawn; sourcing continues' : 'their vendor order was cancelled and PPC sources them again, so expect them later'
    return [
      { role: 'ppc', kind: 'update', type: 'order-cancelled', severity: 'warning', link: '/ppc/quotations', machineCode: machine.code, title: `${what} on ${label(machine)}`, body: `${cancel.actor} cancelled ${parts}.${cancel.reason ? ` Reason: ${cancel.reason}.` : ''} ${next}` },
      { role: 'quality', kind: 'update', type: 'order-cancelled', severity: 'info', link: '/quality', machineCode: machine.code, title: `Vendor order changed on ${label(machine)}`, body: `${parts} from ${cancel.vendorName}: ${later}.` },
      { role: 'assembly', kind: 'update', type: 'order-cancelled', severity: 'info', link: '/assembly', machineCode: machine.code, title: `Vendor order changed on ${label(machine)}`, body: `${parts}: ${later}.` },
    ]
  },

  /** The Designer asks to change a locked drawing; open until the Director decides or the Designer withdraws it. */
  revisionRequested: (model: Machine, request: { id: string; partNo: string; partName: string; rev: number; reason: string; requestedBy: string }): Notice => ({
    role: 'director', kind: 'update', type: 'revision-requested', severity: 'warning', link: `/director/revisions?request=${request.id}`, machineCode: model.code, dedupeKey: `revision-requested:${request.id}`,
    title: `Revision requested: ${request.partNo} · Rev ${request.rev}`, body: `${label(model)} · ${request.partName}. ${request.requestedBy}: ${request.reason}`,
  }),

  revisionApproved: (model: Machine, request: { partNo: string; rev: number; decidedBy?: string }, openSlots: readonly string[]): Notice => ({
    role: 'designer', kind: 'update', type: 'revision-approved', severity: openSlots.length ? 'warning' : 'info', link: '/designer', machineCode: model.code,
    title: `Rev ${request.rev} of ${request.partNo} approved`,
    body: `${label(model)}. ${request.decidedBy} approved the new drawing.${openSlots.length ? ` ${openSlots.join(' and ')} ${openSlots.length === 1 ? 'is' : 'are'} open for upload.` : ''}`,
  }),

  revisionRejected: (model: Machine, request: { partNo: string; rev: number; decidedBy?: string; decisionReason?: string }): Notice => ({
    role: 'designer', kind: 'update', type: 'revision-rejected', severity: 'warning', link: '/designer', machineCode: model.code,
    title: `Rev ${request.rev} of ${request.partNo} rejected`, body: `${label(model)}. ${request.decidedBy}: ${request.decisionReason}. The current drawing stays in use.`,
  }),

  /** An approved revision on one order: PPC always hears, Quality when pieces were received or made. */
  drawingRevised: (machine: Machine, revision: { partNo: string; rev: number; outcome: 'record' | 'reorder'; withPieces: boolean; piecesWithdrawn: boolean; reason: string; actor: string }): Notice[] => {
    const reorder = revision.outcome === 'reorder'
    const title = `${revision.partNo} revised to Rev ${revision.rev}`
    const notices: Notice[] = [{
      role: 'ppc', kind: 'update', type: 'drawing-revised', severity: reorder ? 'warning' : 'info', link: '/ppc', machineCode: machine.code, title: reorder ? `${title}: route it again` : title,
      body: `${label(machine)}. ${revision.actor} approved the new drawing (${revision.reason}). ${reorder ? 'Its earlier order and pieces are closed; choose In-house or Vendor for the full quantity.' : 'Orders and pieces stay as they are.'}`,
    }]
    if (revision.withPieces) notices.push({
      role: 'quality', kind: 'update', type: 'drawing-revised', severity: revision.piecesWithdrawn ? 'warning' : 'info', link: '/quality', machineCode: machine.code, title: revision.piecesWithdrawn ? `${revision.partNo}: pieces obsolete` : title,
      body: `${label(machine)}. ${revision.piecesWithdrawn ? `Pieces made to the old drawing are withdrawn; new ones to Rev ${revision.rev} will follow.` : `Inspect to Rev ${revision.rev} from now on.`}`,
    })
    return notices
  },

  /** The Director kept the order PPC asked to cancel. */
  cancelRequestDeclined: (machine: Machine, partNos: string[], actor: string, kind: 'PO' | 'Winner' | 'RFQ' = 'PO'): Notice => ({
    role: 'ppc', kind: 'update', type: 'cancel-request-declined', severity: 'info', link: kind === 'RFQ' ? '/ppc/rfq-register' : kind === 'PO' ? '/ppc/po-register' : '/ppc/orders', machineCode: machine.code,
    title: kind === 'RFQ' ? 'RFQ withdrawal declined' : 'Cancellation request declined', body: `${label(machine)}: ${actor} kept the ${kind === 'RFQ' ? 'RFQ' : 'vendor order'} for ${partList(partNos)}.`,
  }),

  /**
   * The Director paused or deleted an order, or brought it back. Teams hear only about orders they could see: PPC
   * every published one, Quality and Assembly those on their boards, the Designer when a model's order leaves or returns.
   * A hold's reason is shared; a delete's stays with the Director.
   */
  orderPaused: (machine: Machine, action: 'hold' | 'resume' | 'delete' | 'restore', actor: string, stage: 'Draft' | 'Active' | 'On hold' | 'Completed', holdReason?: string): Notice[] => {
    if (stage === 'Draft') return []
    const roles = [...(action === 'delete' || action === 'restore' ? ['designer'] as const : []), 'ppc' as const, ...(stage === 'Completed' ? [] : ['quality', 'assembly'] as const)]
    const stillHeld = action === 'restore' && stage === 'On hold'
    return roles.map((role) => ({
      role, kind: 'update', type: `order-${action}`, severity: action === 'hold' || action === 'delete' ? 'warning' : 'info', link: `/${role}`, machineCode: machine.code,
      title: { hold: `${label(machine)} is on hold`, resume: `${label(machine)} resumed`, delete: `${label(machine)} deleted`, restore: `${label(machine)} restored` }[action],
      body: {
        hold: `${actor} put this order on hold: ${holdReason}. Its parts are read-only until it resumes${role === 'ppc' ? '; deliveries can still be marked Received' : ''}.`,
        resume: `${actor} resumed this order. Work carries on where it left off.`,
        delete: `${actor} deleted this order, so it no longer appears in your lists.`,
        restore: `${actor} restored this order. ${stillHeld ? `It is still on hold: ${holdReason}.` : 'Work carries on where it left off.'}`,
      }[action],
    }))
  },

  /** A single-part send leaves no dispatch record to retry, so the failure is reported once. */
  sendFailed: (kind: 'RFQ' | 'ORDER', machineCode: string, partNo: string, vendors: string[], error: string): Notice => ({
    role: 'ppc', kind: 'update', type: 'mail-failed', severity: 'danger', link: kind === 'RFQ' ? '/ppc/quotations' : '/ppc/orders', machineCode,
    title: `${kind === 'RFQ' ? 'RFQ' : 'Purchase order'} email for ${partNo} failed`, body: `Not sent to ${vendors.join(', ')}: ${error}`,
  }),
}
