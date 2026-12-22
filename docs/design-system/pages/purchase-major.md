# Purchase Major: what must not break

The Purchase role's STD pages: Main sheet (`/purchase/main`), Purchase orders (`/purchase/orders`) and Receiving (`/purchase/receiving`). Get quotation has its own list in `std-quotations.md`. Read from the code on 2026-12-22, before the rebuild.

Code: `features/std/StdPurchase.tsx` (the shell), `StdMajorMain.tsx`, `StdOrders.tsx`, `StdReceiving.tsx`, `StdOfflineEdit.tsx`, `StdDirectDialog.tsx`, `StdMailReview.tsx`, `StdExternalVendorDialog.tsx`, `std-flow.ts`.

## Who and why
- Purchase Major (`std:purchase`), working on the STD parts the Electrical Head approved and routed to them, one machine order at a time (the order picker in the header).
- **Main job:** see where every STD part of the order stands, order the parts that are ready, and record what arrives.

## Shell
- [ ] The order picker in the header; switching orders clears drafts and selections.
- [ ] Mail problems shown when the mail server is not ready (`mailNotice`).
- [ ] Vendor emails needing attention: failed (Retry email, with the saved terms) and uncertain (Sent / Not sent, after checking the named mailbox).
- [ ] Mail review before any RFQ or PO email (`StdMailReview`), with terms per vendor.
- [ ] External vendor for this order only (`StdExternalVendorDialog`).
- [ ] Error and success messages after every action; the sheet reloads after each.
- [ ] No published order: a clear empty state.

## Main sheet
- [ ] Every STD line of the order: Purchase Major, Purchase Minor (view only) and unrouted rows.
- [ ] Columns, also in Excel, in this order: Part no., Model no., Description, Label No., Make, Category, Assembly, Remarks, REQ QTY/MC, IN STOCK, ORDER QTY, Approved by, Purchase Person, Route, Vendor, Next step, Current status, Delivery due, Received on, Received qty, Delay.
- [ ] Next step links to the page that does it, only on rows this person can act on (`canAct`).
- [ ] "Delivery date needed" when a winner has no date.
- [ ] Search by part, label, description, model, make, assembly, Purchase Person and vendor. Filters: Route, Current status, Assembly, Category, Vendor, Purchase Person. Category order.
- [ ] Download as Excel, all filtered rows.

## Purchase orders
- [ ] Rows: lines with an order quantity.
- [ ] Columns, also in Excel: Part no., Model no., Description, Label No., Make, Category, Assembly, Order qty, Sourcing, Vendor, Unit price ₹, Placed date, Expected date, Delay days, Status, PO reference (with "Off-system" under the status).
- [ ] Send all pending orders (winner and delivery date saved), one combined email per vendor, after the mail review. Send PO per row.
- [ ] Direct order for ticked rows or one row (`StdDirectDialog`), only before a winner is chosen.
- [ ] Off-system PO: tick rows and "Record off-system PO", or double-click Vendor, Unit price, Placed date or Expected date. Discard, or Save all through a review (`StdOfflineReview`) without email; a reason when a recorded due date changes. Correct record on an off-system PO.
- [ ] Record price on a direct order sent with quantities only, without resending the PO.
- [ ] Nothing can be sent or edited on an order that is not Active.
- [ ] Download blocked while off-system edits are unsaved.
- [ ] Search by part, PO and vendor. Filters: Assembly, Category, Sourcing, Order status, Vendor. Category order.

## Receiving
- [ ] Rows: lines with a PO sent, grouped by PO (off-system POs apart, even with the same reference); delayed POs first.
- [ ] Queues Open (default), Delayed, Received, All, with counts.
- [ ] Columns, also in Excel: Part no., Model no., Description, Category, Assembly, Order qty, Received qty, Order date, Expected date, Revised date, Delay days, Received date, Status.
- [ ] Record each arrival separately: quantity up to what is left, and the received date (today by default).
- [ ] Revise the due date with a reason.
- [ ] Unsaved entries count as unsaved changes when the order is switched.
- [ ] Search by part, PO and vendor. Filters: Vendor, Status, Assembly, Category. Category order.

## Built in the new look
(Filled in when built.)
