# Purchase orders (`/ppc/orders`)

PPC sends the purchase order for a chosen quotation, or orders straight from one vendor without quotations, for
one part or many at once. Once sent, a row follows receiving. Every sent PO and RFQ, and asking the Director to
cancel one, is on the PO and RFQ registers: see [vendor-registers.md](vendor-registers.md).

## Must keep

- [ ] Every vendor-route part with a drawing on the selected order, grouped by assembly; the group rows fold and Excel still gets every row.
- [ ] Every column, also in Excel and with the same names: Part no., Preview, Part name, Assembly, Priority, Qty, Batch qty, Drawing (file name only), Vendor (name and email), Unit price, Delivery date, Order status, Order.
- [ ] Order status words: Not ordered, Delivery date needed, Ready to order, Ordered, Partially received, Delayed, Received; Direct order before them in Excel. On a closed order a chosen vendor reads Not ordered.
- [ ] Order: Send order per row with the review window, the unpriced check and the reason when it can't go; Retry after a failed send; Direct order on a row without a chosen vendor; "Sent date · PO".
- [ ] Ticks on rows without a chosen vendor, a tick for all of them, and Direct order for the ticked rows (one vendor, the direct-order window, then one PO batch for just those parts).
- [ ] Send all pending orders (n), with "n ready of m pending" and the reasons for the ones that can't go yet.
- [ ] Delivery date with the agreed day struck through under a revised day, days left or late; "Add delivery date" links to the date cell on Get quotation.
- [ ] Batch email progress and result, the mail mode, Re-order and cancellation flags.
- [ ] A completed or held order: nothing is ordered or sent, no ticks.
- [ ] Search by part and assembly; filters Assembly, Priority, Sourcing, Order status, Vendor.

## What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Heading and "Get quotation" button | The open tab names the page; Get quotation is in ⋯ | Same as every rebuilt page |
| Four number cards | Tabs with counts: To send, Sent, All. It opens on To send, or on All when nothing is left to send | The tabs are the work list |
| Order status and Order columns | One Order cell: the status, then when it went or what to do now | One place for where an order stands. Excel keeps both columns |
| Tick in the Part no. cell | A pinned tick column before the Part column | As in the mockup |
| Direct order button in the toolbar | In the bar that replaces the tabs while rows are ticked: "2 selected · Direct order (2) · Clear selection" | It acts on the ticked rows |
| Part no., Preview, Part name; Open arrow | One Part column; a press on the name opens the details beside the sheet | Same as Production planning |
| Re-order and cancellation badges beside the name | A quiet line in the Order cell | The name stays readable |
| Column order | Part, Order, Vendor, Unit price, Delivery date, Priority, Qty, Batch qty, Assembly, Drawing | Where an order stands comes first; Excel follows the screen order |
| Excel of the whole page | Excel follows the open tab, as on every page with tabs; All gives the old file | What is shown is what is downloaded |
