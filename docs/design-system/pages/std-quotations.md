# STD Get quotation (`/purchase/quotations`)

Purchase asks up to five vendors for a price on each approved STD part, by email or off-system, records their replies in
the part's details and picks the winner with its delivery date. The purchase order then goes out from Purchase orders.

## Must keep

- [ ] Every approved STD part of the selected order routed to this buyer, with an order quantity above zero.
- [ ] Every column, also in Excel and with the same names: Part no., Model no., Description, Label No., Make, Category, Assembly, Order qty, Sourcing, Winning vendor, Delivery date, Stage. (Vendors and Quotes replaced the five "Vendor n / Unit price" columns on 2026-12-21, on purpose.) The Email column stays out of Excel, as the RFQ button column did.
- [ ] Vendors: up to five per part, from the vendor directory and this order's external vendors. A vendor whose RFQ was emailed or recorded off-system stays (locked, with the date). A direct order has no RFQ vendors.
- [ ] Winner: only a vendor who had the RFQ and gave a valid price. It can change until the PO is placed. The winner's delivery date is required before the PO, and Purchase Major's main sheet sends "Add delivery date" here.
- [ ] Sheet edits (vendors, winner, delivery date) are kept per order in this browser tab (`denso-std-quotation-drafts:{user}` in sessionStorage) until saved or discarded, and survive leaving and coming back. Leaving the order with unsaved edits asks first. They save together through `sourcing/batch` after a review.
- [ ] Prices: each emailed vendor's unit price and optional delivery date, entered in the part's details, only after the RFQ is sent, with the money rule shown at the field.
- [ ] Off-system RFQs: recorded without email, vendor name (a new name becomes this order's external vendor), request date (not in the future), optional price and expected date (not before the request date). Recorded ones can be corrected but not removed. With an off-system PO already placed, only corrections; a changed delivery date of the winner then asks for a reason.
- [ ] "Record off-system RFQ" for several parts at once: one vendor (from the list or a new name with optional email, phone, note) and the actual request date. No email is sent.
- [ ] Send RFQ per row and Send all pending RFQs (n): the review window with the vendors still waiting, the per-vendor RFQ wording and its checks, then the batch send. Not while there are unsaved edits, and not on a closed or held order.
- [ ] Vendor emails needing attention (failed, sending, uncertain) with Retry, Sent and Not sent, above the sheet.
- [ ] The mail sender and its mode are said on the page.
- [ ] Category order MECH → ELEC → PNEU and back.
- [ ] Search by part no., model no., description, Label No., make and assembly; filters Assembly, Category, Sourcing, Stage, Vendor.
- [ ] Stage words: Awaiting approval, Needs vendors, Ready for RFQ, Awaiting quotation, Delivery date needed, Ready for PO, Direct order, Ordered.
- [ ] Quotation history: the events about quotations, RFQs, sourcing and direct orders.
- [ ] A held or completed order is read-only.

## What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Heading | The open tab names the page (screen readers keep the heading); the Purchase sheet links stay above it until the Purchase menu step | Same as every rebuilt page |
| Four number cards | Tabs with counts: All, RFQ to send, Awaiting quotation, Date needed, Ready for PO, Ordered | The tabs are the work list |
| Part no., Model no., Description columns | One Part column: the description, then the part and model numbers; a press opens the part's details | Same as every rebuilt sheet; Excel keeps the three columns |
| Five vendor slots with a price each, and the double-click off-system editor | One Vendors cell (a checklist, up to five) and one Quotes cell ("2 of 3 priced · Lowest ₹300"); prices and off-system RFQs are entered in the part's details | User, 2026-12-21: a narrower sheet. Excel gets Vendors (names) and Quotes (every vendor with price and date) |
| Row checkboxes, "Send selected RFQs", "Record off-system RFQ (n)" | Send RFQ per row and Send all stay; recording for several parts is in ⋯ with its own part list | One way to pick parts, inside the window that uses them |
| "Sort Category" list | A press on the Category heading | Same as every sortable column |
| History button and its section below the sheet | ⋯ → Quotation history, in a panel beside the sheet | Same as every rebuilt page |
| Save, Discard and "Save off-system" in the toolbar | The save bar at the bottom: n unsaved · Discard · Save (n), with a review window. The details save their own part | Same as every rebuilt sheet |
| Column order | Part, Stage, Winner, Delivery date, Email, Sourcing, Vendors, Quotes, Order qty, Label No., Make, Category, Assembly | The result first, as on PPC Get quotation; Excel follows the screen order |
