# Get quotation (`/ppc/quotations`)

PPC asks up to five vendors for a price, records their replies in the part's details and picks the winner. A direct order skips the
quotations: one vendor, an optional agreed price (without one the PO shows “—” and no total), and its purchase order goes out from the row.

## Must keep

- [ ] Every vendor-route part with a drawing on the selected order, grouped by assembly; the group rows fold and Excel still gets every row ("5071-001 · Main frame · 2 parts").
- [ ] Every column, also in Excel and with the same names: Part no., Preview, Part name, Assembly, Priority, Qty, Batch qty, Drawing (file name only), Sourcing, Vendors, Quotes, Winning quotation · Winner, Winning quotation · Delivery date, Quote status, Email. (Vendors and Quotes replaced the ten "Vendor 1–5" columns on 2026-12-21, on purpose.)
- [ ] Cells edited in place, with the sheet's save, review, undo, keyboard and history. Sourcing RFQ or Direct order; up to five vendors ticked in one Vendors cell (one for a direct order), each kept once its RFQ is out; only priced vendors can win; the delivery date of the winner or of the direct vendor.
- [ ] Prices (and an optional delivery date per vendor) are recorded in the part's details beside the sheet, only from vendors who had the RFQ, with a review and a reason for a correction; the same save, rules and history as the sheet. Not while the row has unsaved sheet edits, the PO is sent or the order is closed.
- [ ] A chosen vendor stays until the Director cancels it. A vendor the Director cancelled on this part before is tagged "Cancelled earlier", in the cell and in the list.
- [ ] The lowest of several prices is marked, in the Quotes cell, the Winner list and the details.
- [ ] Quote status words: Needs vendors, Ready for RFQ, "1 of 2 priced", Choose winner, Winner locked, Direct order, Ready to order, Ordered, and Not ordered on a closed order.
- [ ] Email: Send RFQ (n) and Send PO per row, with the review window first and the unpriced-order check; "Sent to all · date", "Sent date · PO". Disabled with the reason while the mail server is checked, the row has unsaved edits or emails are going out.
- [ ] Send all pending RFQs (n): one combined email per vendor, with the review window, progress while it runs and the result after it (sent, failed vendors, skipped parts and why, settling an uncertain send by checking the mailbox).
- [ ] The mail mode (preview, simulated, test redirect, offline) is always said on the page.
- [ ] Re-order flag ("Re-order · n pcs", with how many it replaces).
- [ ] `?part=` opens the page on the part's delivery date cell. Sheet history jumps to the changed cell.
- [ ] A completed or held order is read-only: every cell locked, no RFQ and no PO.
- [ ] Search by part and assembly; filters Assembly, Priority, Sourcing, Stage, Vendor, Winning vendor.

## What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Heading and "Vendor directory" button | The open tab names the page; Vendor directory is in ⋯ | Same as every rebuilt page |
| Four number cards | Tabs with counts: All, RFQ to send, Awaiting prices, Choose winner, To order, Ordered | The tabs are the work list |
| Part no., Preview, Part name; Open arrow | One Part column; a press on the name opens the details beside the sheet | Same as Production planning |
| Re-order badge beside the name | A quiet line below the status | The name stays readable |
| Column order | Part, Status, Winner, Delivery date, Email, Sourcing, Vendor 1–5 with prices, then Priority, Qty, Batch qty, Assembly, Drawing | The result of the quotation comes first; Excel follows the screen order |
| Five vendor slots with a price each (ten columns) | One Vendors cell (a checklist, up to five) and one Quotes cell ("2 of 3 priced · Lowest ₹300"); prices are entered in the part's details | User, 2026-12-21: a narrower sheet. Excel gets Vendors (names) and Quotes (every vendor with price and date) |
| Winner as a coloured badge | The vendor's name in bold; the status says whether it is ordered | One colour per row, on the status |
| Sheet history button | ⋯ | Same as every rebuilt page |
| "Add date" in an empty Delivery date | Still shown, but Excel gets an empty cell | It is a prompt, not a value |
| Batch email result and progress | Messages at the top of the page | Same look as every message |
