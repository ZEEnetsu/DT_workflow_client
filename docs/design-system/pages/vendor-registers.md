# PO register and RFQ register

Every purchase order, and every RFQ, as one sheet: one row per document (vendor + PO number, or vendor + order for
an RFQ) with its parts. A press on a row opens its details beside the sheet, and cancelling vendor work starts there.
Built 2026-12-24 (user: "make a separate page for PO and RFQ … with drawer similar like part details drawer … where
they can request to cancel any PO/RFQ. Only for STD purchase no need to request director for cancellation").

| Role | PO register | RFQ register | Lists | Cancels how |
| --- | --- | --- | --- | --- |
| PPC (Source stage, after Purchase orders) | `/ppc/po-register` | `/ppc/rfq-register` | MFG | Asks the Director (reason required) |
| Director (Orders group) | `/director/po-register` | `/director/rfq-register` | MFG | Approves or declines PPC's request; cancels any open document directly (reason optional, internal) |
| Purchase Major (after Purchase orders) | `/purchase/po-register` | `/purchase/rfq-register` | STD lines this account may buy | Cancels or withdraws directly, no Director (reason required) |

Code: `client/src/features/register/` (RegisterPage, RegisterDrawer, CancelWindow, register-api); server
`vendor-register.ts` (MFG), `std-cancel.ts` (STD), `cancel-request.ts` (PPC requests).

## Layout

- `SheetPage` with `CountTabs`, search, Filter (Vendor, Order, Status, Sent: Emailed / Off-system) and Download.
- PO tabs: Open · Requested (MFG) · Delayed · Received (also Closed) · Cancelled · All.
- RFQ tabs: Open · Requested (MFG) · Closed · Withdrawn · All.
- PO columns: PO no. · Vendor · Order · Parts · Qty (with received) · Order date · Due · Status.
- RFQ columns: Vendor · Order · Parts · Qty · Sent on · Quotes ("n of N priced") · Status.
- Under the name: flags Off-system, Cancellation requested / Withdrawal requested, Email to check.
- Rows sort asked-about first, then Delayed, then newest. Content-sized columns.
- `?doc=<id>` opens a document (the Director's notice links here). The header's details button opens the first row.

## Details

- Head: "PO PO-26-00007" (or "Off-system PO · vendor", "RFQ · vendor"), with vendor · order and the status.
- PPC's open requests as notes: what, for which parts, the reason, who and when.
- Facts: vendor, order (with its state when not Active), PO no., date, due, quantity, quotes, email or off-system.
- Parts: one compact block for one part, rows for more (Model no. first for STD), each with its stage.
- Cancelled / Withdrawn: by, when, reason, note to the vendor, email state (MFG: Retry / It was sent / Not sent).
- Foot:
  - PPC: **Request cancellation…** / **Request withdrawal…**, only while the order is Active.
  - Director: **Decline request** and **Approve cancellation** while PPC asks, and **Cancel PO…** / **Withdraw RFQ…**.
  - Purchase: **Cancel PO…** / **Withdraw RFQ…**, needs `std:cancel`.

## Windows

One `CancelWindow` for all three. It has:

- the parts checklist (open ones ticked, or only the asked-about ones when approving; received parts locked);
- a Reason field;
- a "Note to vendor" with the live email preview, unless the document is off-system;
- what else happens;
- "n of N parts chosen".

Decline has a short confirm window.

## Must not break

- [ ] The Director's Vendor orders panel on the order page: cancel, approve, decline, emails, retry, reconcile.
- [ ] The PPC part drawer's single-part request (chosen vendor or PO).
- [ ] An MFG cancel releases the PO number, and an unsent combined email is superseded.
- [ ] An STD cancellation takes effect only once its email went out. An uncertain email holds the document ("Email to check") until Purchase records It was sent / Not sent; no other cancel until then.
- [ ] A cancelled STD PO line goes back to Electrical Head for stock and approval.
- [ ] Held orders: the Director may still cancel; PPC can't ask.
- [ ] The STD reason stays inside; only the optional note reaches the vendor.
