import { partList, plural, type Notice } from './notice.js'

interface Machine { code: string; name: string }
const label = (machine: Machine) => `${machine.code} · ${machine.name}`

/** Hand-offs: something one role did that is now another role's work. */
export const handoffs = {
  projectPublished: (machine: Machine, actor: string): Notice[] => [{
    role: 'designer', kind: 'update', type: 'project-published', severity: 'info', link: '/designer', machineCode: machine.code,
    title: `New project ${label(machine)}`, body: `Published by ${actor}. Import the MFG and STD part lists.`,
  }],

  projectCompleted: (machine: Machine, actor: string): Notice[] => (['designer', 'ppc'] as const).map((role) => ({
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

  /** One notice per machine per day for Quality; each delivery refreshes the list and marks it unread again. */
  partsDelivered: (machine: Machine, partNos: string[], day: string): Notice => ({
    role: 'quality', kind: 'update', type: 'parts-delivered', severity: 'info', link: '/quality', machineCode: machine.code, dedupeKey: `parts-delivered:${machine.code}:${day}`,
    title: `Parts delivered on ${label(machine)}`, body: `${partList(partNos)} delivered today and ready for inspection.`,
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

  /** Every piece of every MFG part of the assembly is approved. */
  assemblyReady: (machine: Machine, assembly: { code: string; name: string }, day: string): Notice => ({
    role: 'assembly', kind: 'update', type: 'assembly-ready', severity: 'info', link: '/assembly', machineCode: machine.code, dedupeKey: `assembly-ready:${machine.code}:${assembly.code}:${day}`,
    title: `Assembly ${assembly.code} ready on ${label(machine)}`, body: `Every MFG part of ${assembly.code} · ${assembly.name} is approved by Quality.`,
  }),

  /** Assembly sent approved pieces back to Quality. */
  assemblyIssue: (machine: Machine, partNos: string[], actor: string, day: string): Notice => ({
    role: 'quality', kind: 'update', type: 'assembly-issue', severity: 'warning', link: '/quality', machineCode: machine.code, dedupeKey: `assembly-issue:${machine.code}:${day}`,
    title: `Assembly raised an issue on ${label(machine)}`, body: `${actor} sent pieces of ${partList(partNos)} back for inspection.`,
  }),

  /** A single-part send leaves no dispatch record to retry, so the failure is reported once. */
  sendFailed: (kind: 'RFQ' | 'ORDER', machineCode: string, partNo: string, vendors: string[], error: string): Notice => ({
    role: 'ppc', kind: 'update', type: 'mail-failed', severity: 'danger', link: kind === 'RFQ' ? '/ppc/quotations' : '/ppc/orders', machineCode,
    title: `${kind === 'RFQ' ? 'RFQ' : 'Purchase order'} email for ${partNo} failed`, body: `Not sent to ${vendors.join(', ')}: ${error}`,
  }),
}
