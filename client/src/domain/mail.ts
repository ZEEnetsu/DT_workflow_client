import { keyFromVendorLabel } from './orders'
import type { EmailLine, EmailLog } from './types'

/** Combined and legacy single-part records share the same history/counting rules. */
export const emailPartIds = (email: Pick<EmailLog, 'partId' | 'partIds'>): string[] => email.partIds ?? (email.partId ? [email.partId] : [])

export interface EmailFacts {
  lines: EmailLine[]
  orderTotal?: number
  machineCode?: string
  vendorName?: string
  /** Due date written in the order's header ("Deliver by"). */
  deliverBy?: string
}

/** A purchase order showed prices only when every line had one; otherwise it listed quantities only. */
export const pricedOrder = (facts: Pick<EmailFacts, 'lines'>) => facts.lines.length > 0 && facts.lines.every((line) => !!line.price)

const amount = (text: string | undefined) => {
  const value = Number(String(text ?? '').replace(/[₹,\s]/g, ''))
  return text && text.trim() !== '—' && Number.isFinite(value) ? value : undefined
}
/** "22 October 2026" → "2026-10-22" (the email writes dates out in full). */
const isoDay = (text: string | undefined) => {
  const date = text ? new Date(text) : undefined
  if (!date || Number.isNaN(date.getTime())) return undefined
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/**
 * What an email asked for or ordered, as data. Newer records carry it; older ones are read back from
 * the fixed text layout every RFQ and purchase order is written in. Unknown layouts give no lines.
 */
export function emailFacts(email: Pick<EmailLog, 'body' | 'lines' | 'orderTotal' | 'machineCode' | 'vendorName'>): EmailFacts {
  const text = email.body ?? ''
  const header = /(?:^|\n)(?:PO date|Date): [^\n]*/.exec(text)?.[0] ?? ''
  const part = (name: string) => new RegExp(`${name}: ([^·\\n]+)`).exec(header)?.[1]?.trim()
  const parsed: EmailFacts = {
    lines: [],
    machineCode: part('Machine') ?? keyFromVendorLabel(part('Model')),
    orderTotal: amount(part('Order total')),
    deliverBy: isoDay(part('Deliver by')),
    vendorName: /(?:^|\n)Vendor: ([^\n]+)/.exec(text)?.[1]?.trim(),
  }
  if (!email.lines?.length) {
    const blocks = text.split(/\n(?=\d+\. )/).slice(1)
    for (const block of blocks) {
      const head = /^\d+\. (\S+) · ([^\n]+)/.exec(block)
      if (!head) continue
      const field = (name: string) => new RegExp(`\\n\\s+${name}: ([^·\\n]+)`).exec(block)?.[1]?.trim()
      const quantity = Number(field('Quantity'))
      const price = amount(field('Unit price'))
      parsed.lines.push({
        partNo: head[1], partName: head[2].trim(), assemblyName: field('Assembly'), quantity: Number.isFinite(quantity) ? quantity : 0,
        ...(price !== undefined ? { price: String(price) } : {}), ...(isoDay(field('Required delivery')) ? { expectedDate: isoDay(field('Required delivery')) } : {}),
      })
    }
  }
  return {
    ...parsed,
    lines: email.lines?.length ? email.lines : parsed.lines,
    ...(email.orderTotal !== undefined ? { orderTotal: email.orderTotal } : {}),
    ...(email.machineCode ? { machineCode: email.machineCode } : {}),
    ...(email.vendorName ? { vendorName: email.vendorName } : {}),
  }
}
