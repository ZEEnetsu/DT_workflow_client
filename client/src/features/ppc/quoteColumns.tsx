import type { Part, Vendor, VendorFlow } from '../../domain/types'
import { DirectOrderBadge, money, shortDate } from '../../shared/components/ui'
import { Mark, Nil } from '../../shared/ui/Status'
import type { SheetColumn } from '../../shared/sheet/useSheet'
import { vendorPickerOrder } from '../../domain/vendor-fields'
import { cancelledEarlier, CHOSEN_VENDOR_LOCK, chosenVendor, isDirect, tidyDirect } from '../../domain/model'
import { VendorInfoButton } from './VendorDetails'

/** The picker's second line: code, city, register types and ratings, skipping what is not recorded. */
export const vendorDetailLine = (vendor: Vendor) => vendor.deletedAt
  ? `${vendor.code} · deleted`
  : [vendor.code, vendor.city, vendor.categories?.join(', '), vendor.qualityRating && `Quality ${vendor.qualityRating}/10`, vendor.deliveryRating && `On-time ${vendor.deliveryRating}/10`].filter(Boolean).join(' · ')

export const VENDOR_SLOTS = [0, 1, 2, 3, 4]

const codesOf = (part: Part) => part.ppc.vendor?.selectedVendorCodes ?? []
const slotCode = (part: Part, slot: number) => codesOf(part)[slot] ?? ''
const quoteOf = (part: Part, code: string) => part.ppc.vendor?.quotes.find((quote) => quote.vendorCode === code)
const sentTo = (part: Part, code: string) => !!code && !!part.ppc.vendor?.rfqSentTo?.[code]
// Every edit re-derives a direct order's winner, so the sheet shows what the server will save.
const withVendor = (part: Part, patch: Partial<VendorFlow>): Part =>
  part.ppc.vendor ? { ...part, ppc: { ...part.ppc, vendor: tidyDirect({ ...part.ppc.vendor, ...patch }) } } : part
const direct = (part: Part) => isDirect(part.ppc.vendor)
const onVendorRoute = (part: Part) => part.ppc.route === 'Vendor' && !!part.ppc.vendor
const orderLock = (part: Part) => part.ppc.vendor?.orderSentAt ? 'The order has been sent; the winning quotation is final.' : null
// A saved choice of vendor stays until the Director cancels it; pending edits never unlock it.
const chosenLock = (saved: Part) => chosenVendor(saved) ? CHOSEN_VENDOR_LOCK : null
const winnerOf = (part: Part) => part.ppc.vendor?.winningVendorCode ?? ''
/** Whose delivery date the row records: a direct order's one vendor (priced or not), else the RFQ winner. */
const dueCode = (part: Part) => direct(part) ? slotCode(part, 0) : winnerOf(part)

/** Lowest recorded price among the row's selected vendors. */
export function lowestPrice(part: Part): number | undefined {
  const prices = codesOf(part).filter(Boolean).map((code) => Number(quoteOf(part, code)?.price)).filter((price) => price > 0)
  return prices.length ? Math.min(...prices) : undefined
}

/** Fields this page edits, for its sheet history view. */
export const isQuoteField = (field: string) => ['Sourcing', 'RFQ vendors', 'RFQ sent', 'RFQ sent to', 'Winning vendor', 'Order sent'].includes(field) || field.startsWith('Quote ')

/**
 * Quotation sheet columns, in apply order: each slot's vendor before its price, then the winner
 * (which needs prices) before its delivery date. Built from the vendor list in state.
 */
export function quoteColumns(vendors: Vendor[]): SheetColumn[] {
  // In a cell the chip also opens the vendor's details; dropdown options stay plain. A vendor the Director
  // cancelled on this part before is tagged, in the cell and among the options.
  const vendorChip = (code: string, part?: Part, withDetails = false) => {
    const vendor = vendors.find((item) => item.code === code)
    if (!vendor) return <span className="text-muted">No vendor</span>
    const line = vendorDetailLine(vendor)
    return <span className="ui-vendor">
      <span><strong title={vendor.name}>{vendor.name}</strong>{withDetails && <VendorInfoButton vendor={vendor} />}</span>
      <small title={line}>{line}</small>
      {part && cancelledEarlier(part, code) && <small className="ui-flags"><span data-s="todo">Cancelled earlier</span></small>}
    </span>
  }
  const vendorLabel = (code: string) => {
    const vendor = vendors.find((item) => item.code === code)
    return vendor ? `${vendor.name} (${vendor.code})${vendor.deletedAt ? ' · deleted' : ''}` : code ? code : 'No vendor'
  }

  // RFQ asks up to five vendors for quotations; a direct order goes to one vendor at an agreed price.
  const sourcingColumn: SheetColumn = {
    key: 'sourcing', field: 'Sourcing', label: 'Sourcing', kind: 'select',
    applies: onVendorRoute,
    lockReason: (part, saved) => part.ppc.vendor?.orderSentAt ? 'The order has been sent.' : chosenLock(saved),
    options: () => ['RFQ', 'Direct'],
    optionLabel: (value) => value === 'Direct' ? 'Direct order' : 'RFQ',
    get: (part) => direct(part) ? 'Direct' : 'RFQ',
    set: (part, value) => {
      const flow = part.ppc.vendor
      if (!flow || (value === 'Direct') === direct(part)) return part
      // Direct starts without a vendor, since choosing one locks it; going back to quotations brings back
      // every vendor who already had the RFQ.
      if (value === 'Direct') return withVendor(part, { sourcing: 'Direct', selectedVendorCodes: [], quotes: [] })
      const asked = Object.keys(flow.rfqSentTo ?? {})
      return withVendor(part, { sourcing: undefined, quotes: [], winningVendorCode: undefined, selectedVendorCodes: [...new Set([...asked, ...flow.selectedVendorCodes.filter(Boolean)])] })
    },
    display: (part) => direct(part) ? <DirectOrderBadge /> : <span>RFQ</span>,
  }

  const vendorColumn = (slot: number): SheetColumn => ({
    key: `vendor.${slot}`, field: 'RFQ vendors', label: `Vendor ${slot + 1}`, kind: 'select', className: 'quote-slot',
    applies: onVendorRoute,
    // Each vendor locks once its own RFQ is out; empty and unsent slots stay open. A direct order uses slot 1 only.
    lockReason: (part, saved) => direct(part)
      ? slot > 0 ? 'A direct order uses one vendor.' : orderLock(part) ?? chosenLock(saved)
      : sentTo(part, slotCode(part, slot)) ? `RFQ sent to this vendor on ${shortDate(part.ppc.vendor?.rfqSentTo?.[slotCode(part, slot)])}.` : chosenLock(saved),
    // A vendor can fill only one slot per part; deleted vendors cannot be chosen again.
    // Job-work vendors come first, by the Director's preference rank; nobody is hidden.
    options: (part) => ['', ...vendors.filter((vendor) => !vendor.deletedAt).sort(vendorPickerOrder).map((vendor) => vendor.code).filter((code) => !codesOf(part).some((taken, index) => index !== slot && taken === code))],
    optionLabel: vendorLabel,
    renderOption: (code, part) => vendorChip(code, part),
    get: (part) => slotCode(part, slot),
    // Keeps other slots in place (gaps allowed while editing); the save compacts them.
    set: (part, value) => {
      // Changing a direct order's vendor carries the agreed price and date over to the new vendor.
      if (direct(part)) {
        const next = String(value)
        const quote = part.ppc.vendor?.quotes[0]
        return withVendor(part, { selectedVendorCodes: next ? [next] : [], quotes: next && quote ? [{ ...quote, vendorCode: next }] : [] })
      }
      const codes = Array.from({ length: Math.max(codesOf(part).length, slot + 1) }, (_, index) => codesOf(part)[index] ?? '')
      codes[slot] = String(value)
      while (codes.length && !codes[codes.length - 1]) codes.pop()
      return withVendor(part, { selectedVendorCodes: codes })
    },
    display: (part) => slotCode(part, slot) ? vendorChip(slotCode(part, slot), part, true) : <span className="text-muted" data-export="skip">Select vendor</span>,
  })

  const priceColumn = (slot: number): SheetColumn => ({
    key: `price.${slot}`, label: `Vendor ${slot + 1} unit price`, kind: 'number', className: 'number-col',
    field: (part) => `Quote ${slotCode(part, slot)} price`,
    applies: (part) => onVendorRoute(part) && !!slotCode(part, slot),
    lockReason: (part) => {
      // A direct order's price is optional and may be filled in after its PO went out (quantities only); it is not re-sent.
      if (direct(part)) return null
      if (!sentTo(part, slotCode(part, slot))) return 'Send the RFQ to this vendor first. Prices are recorded from vendor replies.'
      return winnerOf(part) === slotCode(part, slot) ? orderLock(part) : null
    },
    get: (part) => quoteOf(part, slotCode(part, slot))?.price ?? '',
    set: (part, value) => {
      const code = slotCode(part, slot)
      const quotes = part.ppc.vendor?.quotes ?? []
      return withVendor(part, {
        quotes: quoteOf(part, code)
          ? quotes.map((quote) => quote.vendorCode === code ? { ...quote, price: String(value) } : quote)
          : [...quotes, { vendorCode: code, price: String(value), expectedDate: '' }],
      })
    },
    display: (part) => {
      const price = quoteOf(part, slotCode(part, slot))?.price
      if (!price) return <Nil />
      // The lowest of several prices: a done mark, and the word for screen readers only.
      return Number(price) === lowestPrice(part) && codesOf(part).filter(Boolean).length > 1
        ? <span className="ui-best" data-s="done" title="Lowest price"><Mark signal="done" /><span className="sr-only">Lowest: </span>{money(price)}</span>
        : money(price)
    },
  })

  const winnerColumn: SheetColumn = {
    key: 'winner', field: 'Winning vendor', label: 'Winner', kind: 'select', className: 'quote-slot',
    applies: onVendorRoute,
    lockReason: (part, saved) => orderLock(part) ?? chosenLock(saved) ?? (direct(part) ? 'A direct order goes to its chosen vendor; enter the delivery date to order.' : null),
    // Only vendors with a recorded price can win.
    options: (part) => ['', ...codesOf(part).filter((code) => code && quoteOf(part, code)?.price)],
    optionLabel: (code) => code ? vendorLabel(code) : 'No winner yet',
    renderOption: (code, part) => code ? vendorChip(code, part) : <span className="text-muted">No winner yet</span>,
    get: winnerOf,
    set: (part, value) => withVendor(part, { winningVendorCode: String(value) || undefined }),
    display: (part) => winnerOf(part)
      ? <strong className="font-semibold text-ink">{vendors.find((vendor) => vendor.code === winnerOf(part))?.name ?? winnerOf(part)}</strong>
      : <span className="text-muted" data-export="skip">{direct(part) ? 'Choose the vendor' : 'Choose winner'}</span>,
  }

  const deliveryColumn: SheetColumn = {
    key: 'winner.date', label: 'Delivery date', kind: 'date',
    field: (part) => `Quote ${dueCode(part)} delivery`,
    applies: (part) => onVendorRoute(part) && !!dueCode(part),
    lockReason: orderLock,
    get: (part) => quoteOf(part, dueCode(part))?.expectedDate ?? '',
    // A direct order may have no price yet, so its date can start the vendor's quote.
    set: (part, value) => {
      const code = dueCode(part)
      const quotes = part.ppc.vendor?.quotes ?? []
      return withVendor(part, {
        quotes: quoteOf(part, code)
          ? quotes.map((quote) => quote.vendorCode === code ? { ...quote, expectedDate: String(value) } : quote)
          : [...quotes, { vendorCode: code, price: '', expectedDate: String(value) }],
      })
    },
    display: (part) => {
      const date = quoteOf(part, dueCode(part))?.expectedDate
      return date ? shortDate(date) : <span className="text-muted" data-export="skip">Add date</span>
    },
  }

  return [sourcingColumn, ...VENDOR_SLOTS.flatMap((slot) => [vendorColumn(slot), priceColumn(slot)]), winnerColumn, deliveryColumn]
}
