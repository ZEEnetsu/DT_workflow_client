# Purchase Major: what must not break

The Purchase role's STD pages: Main sheet (`/purchase/main`), Purchase orders (`/purchase/orders`) and Receiving (`/purchase/receiving`). Get quotation has its own list in `std-quotations.md`. Read from the code on 2026-12-22, before the rebuild.

Code: `features/std/StdPurchase.tsx` (the shell), `StdMajorMain.tsx`, `StdOrders.tsx`, `StdReceiving.tsx`, `StdCells.tsx` (the edit cells), `StdPartCell.tsx` (the Part column: Model no. first, and the Model no. order), `StdOfflineEdit.tsx` (draft types and checks), `StdDirectDialog.tsx`, `StdMailReview.tsx`, `StdRfqTerms.tsx` (RFQ remarks), `StdExternalVendorDialog.tsx`, `std-flow.ts`.

## Who and why
- Purchase Major (`std:purchase`), working on the STD parts the Electrical Head approved and routed to them, one machine order at a time (the order picker in the header).
- **Main job:** see where every STD part of the order stands, order the parts that are ready, and record what arrives.

## Shell
- [ ] The order picker in the header; switching orders clears drafts and selections.
- [ ] Mail problems shown when the mail server is not ready (`mailNotice`).
- [ ] Vendor emails needing attention: failed (Retry email, with the saved terms) and uncertain (Sent / Not sent, after checking the named mailbox).
- [ ] Mail review before any RFQ or PO email (`StdMailReview`): PO terms per vendor; an RFQ only has optional remarks per vendor. No price is typed there: a PO part without a recorded unit price shows "No price" and the send waits until it is recorded on Get quotation (or in the Direct order).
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
- [ ] Columns, also in Excel, in this order: Part (Part no., Model no., Description), Order status (with "Off-system" under it), Vendor, Unit price ₹, Delivery date, PO no., Placed date, Delay days, Sourcing, Order qty, Label No., Make, Category, Assembly. The Order column (row action) stays out of Excel.
- [ ] Send all pending orders (winner and delivery date saved), one combined email per vendor, after the mail review. Send PO per row.
- [ ] Direct order for ticked rows or one row (`StdDirectDialog`), only before a winner is chosen. Every part needs its unit price and its own delivery date; "Same date for every part" fills them all.
- [ ] Every PO needs a unit price: emailed POs, direct orders and off-system PO records (the server refuses a PO without one).
- [ ] Off-system PO: tick rows and "Record off-system PO (n)", double-click a cell of the row, or the details panel. The row's cells then edit like Get quotation: Vendor ▾ (Hardware and this order's vendors, or a typed name for this order only), Unit price ₹ (required), Delivery date (not before placed), PO no. (optional), Placed date (not in the future). Problems show under each cell. Discard, or Save (n) through a review window without email; a reason only when a recorded delivery date changes. "Edit off-system PO" corrects one, also after receipt.
- [ ] Record price on a direct order sent with quantities only, without resending the PO.
- [ ] Nothing can be sent or edited on an order that is not Active.
- [ ] Download blocked while off-system edits are unsaved.
- [ ] Search by part, PO and vendor. Filters: Assembly, Category, Sourcing, Order status, Vendor. Category order.

## Receiving
- [ ] Rows: lines with a PO sent, grouped by PO (off-system POs apart, even with the same reference); delayed POs first.
- [ ] Queues Open (default), Delayed, Received, All, with counts.
- [ ] Columns, also in Excel, in this order: Part (Part no., Model no., Description), Status, Expected date, Revised date, Delay days, Received qty ("x of y" on screen, the number in Excel), Received date, Order date, Order qty, Category, Assembly. The Arrival column stays out of Excel.
- [ ] Record each arrival separately: quantity up to what is left, and the received date (today by default).
- [ ] Revise due dates in the Revised date cell ("5 days later" under it); Save (n) at the foot opens a review ("21 Nov 2026 → 26 Nov 2026 · 5 days later" per part) with one required reason, saved through `expected/batch`. The vendor is not emailed.
- [ ] Unsaved entries count as unsaved changes when the order is switched.
- [ ] Search by part, PO and vendor. Filters: Vendor, Status, Assembly, Category. Category order.

## Built in the new look
2026-12-22, commits Purchase 1–6 on `redesign/workbench`.

- **Shell.** The page buttons, Vendor directory button and the "Purchase sender" line are gone; the side menu lists the pages. Add external vendor… is in ⋯ on Get quotation and Purchase orders. Vendor emails that need attention are a message and a list above the sheet (Retry email, Not sent, Sent). Mail not ready stays a message.
- **Main sheet.** Tabs with counts: All, To quote, To order, On order, Delayed, Received. Search, Filter, ⋯ with This sheet as Excel. One Part column (Excel still gets Part no., Model no., Description). The rows stay flat, not grouped by assembly, so Excel keeps its rows. Category order comes from the Category column title (default → MECH-first → PNEU-first). A press on Part no. opens the details on the right: Where it stands, Quantities, Part, and "Open {next step}" when the role can act. Minor rows are view only.
- **Purchase orders.** Tabs: To send, Not ready, Ordered, Received, All. Main button Send all pending orders (n) with the same rule. Ticked rows show Direct order (n) and Record off-system PO (n). Off-system edits keep the double-click cells; a save bar shows Discard and Save all (n). The hint is one line above the tabs. ⋯ has This sheet as Excel and Add external vendor….
- **Receiving.** Queues: Open, Delayed, Due in 3 days, Received, All. Each PO is a folding group row (vendor, x of y pcs received, Delayed); delayed POs first. The two inline columns became two row actions with small windows: **Record arrival** (quantity, default the rest; date, today, not in the future; "a of b received after this") and **Change due date** (new date, reason required, "18 Dec → 8 Jan · 21 days later"). Both are also in the details on the right. Same API calls; the unsaved-changes guard on this page is gone because nothing is edited in the sheet any more.

## 2026-12-23 changes (user review of the new look)
- **Part column chooser.** The ▾ on every Part heading (Main, Get quotation, Purchase orders, Receiving) picks what shows first: Description (default), Part no., Model no. or Label No. The other values sit under it. The choice is remembered per person in this browser (`denso-std-part-headline:{user}`) and also titles the details panel. Excel still gets Part no., Model no., Description.
- **Purchase orders.** The result comes first (status, vendor, price, delivery date, action), then the PO record, then the part's facts. "Expected date" is now **Delivery date**. A row shows plain values until it becomes an off-system draft; the draft cells are the same as on Get quotation (`StdCells.tsx`), and the bottom save bar and review replace the double-click boxes and `StdOfflineReview`. "Correct record" is now **Edit off-system PO**. The page got the details panel the other sheets have (Order and Part facts, with the row's action in its footer). "Record price" stays only for POs already sent with quantities only.
- **Receiving.** Where the part stands comes first. The "Change due date" window is gone: the date is picked in its cell and saved from the foot with one reason. Record arrival keeps its window. Leaving the order with unsaved dates asks first again.
- **Mail.** The seven RFQ terms are replaced by one optional Remarks box per vendor email (up to 500 characters, quoted as written in the email). The PO review asks a price for any part without one.

## 2026-12-24 changes (user review, screenshots ss2 and ss3)
- **Model no. is the part's identity.** On every Purchase Major sheet (Main, Get quotation, Purchase orders, Receiving) the Part column shows the Model no. in bold, with "Description · Part no." under it; a part without a Model no. shows its Description, with the Part no. under it. The ▾ chooser of 2026-12-23 is gone (user: "make model number as main identity"). The details title, the review windows, Record arrival, the Direct order and the cancel window of the PO and RFQ registers name parts the same way. aria-labels keep the Part no., which is unique.
- **Model no. order.** Rows start in Model no. order A–Z (numbers read as numbers, parts without a Model no. last); a press on the Part heading turns it round, a press on another heading sorts by that one. Receiving keeps its PO groups (late first) and sorts inside each PO. No merging of parts with the same Model no. (user: "it was my mistake, leave it"). Excel keeps its columns Part no., Model no., Description; only the row order follows the Model no.
- **Every PO needs a price, recorded before the PO.** The price is recorded on Get quotation (the quote, or a direct order's agreed price in the part's details) or typed in the Direct order window. The PO review no longer takes a price: a part without one shows "No price" and the send waits. On Purchase orders such a row says "Add unit price on Get quotation" instead of Send PO; on the Main sheet it is "Unit price needed" with "Add unit price" to Get quotation (the major overview says `needs: 'date' | 'price'`, and `readyForPo` now also needs the price). The server refuses it as before.
- **Vendor emails.** STD RFQs, POs and cancellation notices no longer name the assembly or the machine model. The RFQ heads with its date; each item shows the Part no. small, the Model No. in bold, then Description · Make; items are in Model no. order.
- **Messages.** The result of an action shows in the pop-up at the bottom (good news leaves by itself, a problem stays until closed), no longer as bars on top of the page. Only a sheet that could not load says so on the page, with Try again.
- **PO and RFQ registers (2026-12-24).** `/purchase/po-register` and `/purchase/rfq-register` list every STD PO and RFQ; Purchase cancels or withdraws there directly, without the Director. The Director's STD orders page is gone. See [vendor-registers.md](vendor-registers.md).
