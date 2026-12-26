import type { Part, Vendor, VendorFlow } from '../../domain/types'
import { DirectOrderBadge, money, shortDate } from '../../shared/components/ui'
import { joinChoices, splitChoices, type SheetColumn } from '../../shared/sheet/useSheet'
import { vendorPickerOrder } from '../../domain/vendor-fields'
import { cancelledEarlier, CHOSEN_VENDOR_LOCK, chosenVendor, isDirect, orderProgress, orderQuantity, tidyDirect } from '../../domain/model'
import { VendorInfoButton } from './VendorDetails'

/** The picker's second line: code, city, register types and ratings, skipping what is not recorded. */
export const vendorDetailLine = (vendor: Vendor) => vendor.deletedAt
  ? `${vendor.code} · deleted`
  : [vendor.code, vendor.city, vendor.categories?.join(', '), vendor.qualityRating && `Quality ${vendor.qualityRating}/10`, vendor.deliveryRating && `On-time ${vendor.deliveryRating}/10`].filter(Boolean).join(' · ')

const codesOf = (part: Part) => part.ppc.vendor?.selectedVendorCodes ?? []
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
const dueCode = (part: Part) => direct(part) ? codesOf(part)[0] ?? '' : winnerOf(part)

/** Lowest recorded price among the row's selected vendors. */
export function lowestPrice(part: Part): number | undefined {
  const prices = codesOf(part).filter(Boolean).map((code) => Number(quoteOf(part, code)?.price)).filter((price) => price > 0)
  return prices.length ? Math.min(...prices) : undefined
}

/** The row's quotations, for the Quotes cell and Excel: how many are priced and the lowest, then every vendor. */
export function quoteSummary(part: Part, vendors: Vendor[]) {
  const name = (code: string) => vendors.find((vendor) => vendor.code === code)?.name ?? code
  const codes = codesOf(part).filter(Boolean)
  const priced = codes.filter((code) => Number(quoteOf(part, code)?.price) > 0)
  const lowest = lowestPrice(part)
  const best = priced.find((code) => Number(quoteOf(part, code)?.price) === lowest)
  const every = codes.map((code) => {
    const quote = quoteOf(part, code)
    return `${name(code)} ${quote?.price ? money(quote.price) : 'no price'}${quote?.expectedDate ? ` (${shortDate(quote.expectedDate)})` : ''}`
  }).join('; ')
  return { codes, priced, lowest, best: best && name(best), every }
}

/** A history entry about a quotation's price: it is kept in the part's details, not in a sheet cell. */
export const isQuotePrice = (field: string) => /^Quote .+ price$/.test(field)

/** Fields this page edits, for its sheet history view. */
export const isQuoteField = (field: string) => ['Sourcing', 'RFQ vendors', 'RFQ sent', 'RFQ sent to', 'Winning vendor', 'PO quantity', 'Order sent'].includes(field) || field.startsWith('Quote ')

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

  // The RFQ vendors in one cell, ticked in a list: up to five, or one for a direct order. Vendors who already had
  // the RFQ stay. Job-work vendors come first, by the Director's preference rank; deleted vendors can't be added.
  const vendorsColumn: SheetColumn = {
    key: 'vendors', field: 'RFQ vendors', label: 'Vendors', kind: 'select', className: 'quote-slot',
    applies: onVendorRoute,
    multiple: {
      max: (part) => direct(part) ? 1 : 5, noun: 'vendors',
      locked: (part, code) => !direct(part) && sentTo(part, code) ? `RFQ sent ${shortDate(part.ppc.vendor?.rfqSentTo?.[code])}` : null,
    },
    lockReason: (part, saved) => orderLock(part) ?? chosenLock(saved)
      ?? (!direct(part) && codesOf(part).filter(Boolean).length >= 5 && codesOf(part).every((code) => sentTo(part, code)) ? 'All five vendors have the RFQ, the most one part can have.' : null),
    options: () => vendors.filter((vendor) => !vendor.deletedAt).sort(vendorPickerOrder).map((vendor) => vendor.code),
    optionLabel: vendorLabel,
    renderOption: (code, part) => code ? vendorChip(code, part) : <span className="text-muted">No vendor</span>,
    get: (part) => joinChoices(codesOf(part).filter(Boolean)),
    set: (part, value) => {
      const codes = splitChoices(String(value ?? ''))
      // Changing a direct order's vendor carries the agreed price and date over to the new vendor.
      if (direct(part)) {
        const next = codes[0] ?? ''
        const quote = part.ppc.vendor?.quotes[0]
        return withVendor(part, { selectedVendorCodes: next ? [next] : [], quotes: next && quote ? [{ ...quote, vendorCode: next }] : [] })
      }
      return withVendor(part, { selectedVendorCodes: codes, quotes: (part.ppc.vendor?.quotes ?? []).filter((quote) => codes.includes(quote.vendorCode)) })
    },
    display: (part) => {
      const codes = codesOf(part).filter(Boolean)
      if (!codes.length) return <span className="text-muted" data-export="skip">{direct(part) ? 'Choose the vendor' : 'Choose vendors'}</span>
      const names = codes.map((code) => vendors.find((vendor) => vendor.code === code)?.name ?? code)
      const sent = codes.filter((code) => sentTo(part, code)).length
      return <span className="ui-vendor" data-export-value={names.join('; ')}>
        <span><strong title={names.join(', ')}>{names.slice(0, 2).join(', ')}{names.length > 2 && ` +${names.length - 2} more`}</strong>{codes.length === 1 && vendors.find((vendor) => vendor.code === codes[0]) && <VendorInfoButton vendor={vendors.find((vendor) => vendor.code === codes[0])!} />}</span>
        {!direct(part) && <small>{sent === codes.length ? `RFQ sent to ${sent === 1 ? 'the vendor' : `all ${sent}`}` : `${sent} of ${codes.length} RFQs sent`}</small>}
        {codes.some((code) => cancelledEarlier(part, code)) && <small className="ui-flags"><span data-s="todo">{`Cancelled earlier: ${codes.filter((code) => cancelledEarlier(part, code)).map((code) => vendors.find((vendor) => vendor.code === code)?.name ?? code).join(', ')}`}</span></small>}
      </span>
    },
  }

  const winnerColumn: SheetColumn = {
    key: 'winner', field: 'Winning vendor', label: 'Winner', kind: 'select', className: 'quote-slot',
    applies: onVendorRoute,
    lockReason: (part, saved) => orderLock(part) ?? chosenLock(saved) ?? (direct(part) ? 'A direct order goes to its chosen vendor; enter the delivery date to order.' : null),
    // Only vendors with a recorded price can win.
    options: (part) => ['', ...codesOf(part).filter((code) => code && quoteOf(part, code)?.price)],
    optionLabel: (code) => code ? vendorLabel(code) : 'No winner yet',
    renderOption: (code, part) => {
      if (!code) return <span className="text-muted">No winner yet</span>
      const price = quoteOf(part, code)?.price
      const best = Number(price) === lowestPrice(part) && codesOf(part).filter(Boolean).length > 1
      return <span className="ui-vendor"><span><strong>{vendors.find((vendor) => vendor.code === code)?.name ?? code}</strong></span><small>{price ? money(price) : 'No price'}{best && ' · lowest'}</small></span>
    },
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

  // Partial ordering: the next purchase order may ask for part of what is still to order (the rest stays to order,
  // for this vendor or another) or more (spare). Blank orders all of it.
  const poQtyColumn: SheetColumn = {
    key: 'poQty', field: 'PO quantity', label: 'Order now', kind: 'number', className: 'number-col', editorInputMode: 'numeric', editorPlaceholder: 'All',
    applies: onVendorRoute,
    lockReason: orderLock,
    get: (part) => part.ppc.vendor?.poQty === undefined ? '' : String(part.ppc.vendor.poQty),
    set: (part, value) => {
      const text = String(value ?? '').trim()
      return withVendor(part, { poQty: text === '' ? undefined : Number(text) })
    },
    display: (part) => poQtyDisplay(part),
  }

  return [sourcingColumn, vendorsColumn, winnerColumn, poQtyColumn, deliveryColumn]
}

/** "All 100", or "60 of 100" with what stays to order or comes spare; earlier orders of the part under it. */
export function poQtyDisplay(part: Part) {
  const flow = part.ppc.vendor
  if (!flow) return null
  const progress = orderProgress(part)
  const ordered = progress.split && progress.ordered ? <small>{progress.ordered} on order earlier</small> : null
  if (flow.orderSentAt) return <span className="ui-vendor"><span>{orderQuantity(part)}</span>{ordered}</span>
  const toOrder = orderQuantity(part), qty = flow.poQty
  if (qty === undefined) return <span className="ui-vendor" data-export-value={String(toOrder)}><span>All {toOrder}</span>{ordered}</span>
  const rest = toOrder - qty
  return <span className="ui-vendor" data-export-value={String(qty)}>
    <span><strong>{qty}</strong> of {toOrder}</span>
    <small>{rest > 0 ? `${rest} stay to order` : rest < 0 ? `${-rest} spare` : 'All of it'}</small>
    {ordered}
  </span>
}
