# Get quotation (`/ppc/quotations`)

PPC asks up to five vendors for a price, records their replies and picks the winner. A direct order skips the
quotations: one vendor at an agreed price, and its purchase order goes out from the row.

## Must keep

- [ ] Every vendor-route part with a drawing on the selected order, grouped by assembly; the group rows fold and Excel still gets every row ("5071-001 · Main frame · 2 parts").
- [ ] Every column, also in Excel and with the same names: Part no., Preview, Part name, Assembly, Priority, Qty, Batch qty, Drawing (file name only), Sourcing, Vendor 1–5 · Vendor, Vendor 1–5 · Unit price ₹, Winning quotation · Winner, Winning quotation · Delivery date, Quote status, Email.
- [ ] Cells edited in place, with the sheet's save, review, undo, keyboard and history. Sourcing RFQ or Direct order; a vendor per slot, each locked once its RFQ is out; prices only from vendors who had the RFQ; only priced vendors can win; the delivery date of the winner or of the direct vendor.
- [ ] A chosen vendor stays until the Director cancels it. A vendor the Director cancelled on this part before is tagged "Cancelled earlier", in the cell and in the list.
- [ ] The lowest of several prices is marked.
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
| Two-row heading (Vendor 1 over Vendor and Unit price ₹) | One row: Vendor 1, Unit price ₹ | One 36px heading as in the mockup. Excel keeps "Vendor 1 · Vendor" and "Vendor 1 · Unit price ₹" |
| Winner as a coloured badge | The vendor's name in bold; the status says whether it is ordered | One colour per row, on the status |
| Sheet history button | ⋯ | Same as every rebuilt page |
| "Add date" in an empty Delivery date | Still shown, but Excel gets an empty cell | It is a prompt, not a value |
| Batch email result and progress | Messages at the top of the page | Same look as every message |
