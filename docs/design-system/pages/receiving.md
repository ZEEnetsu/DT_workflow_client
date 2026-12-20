# PPC: Vendor - Receiving and In-house - Receiving

Step 6 of the redesign. Both pages are sheets like Production planning: tabs on the left, the shared Part column, group rows that fold, the part's details on the right.

## Vendor - Receiving (`/ppc/receiving`)

### Must keep

- [ ] Tabs Open, Delayed, Due in 3 days, Received, All and Cancelled, with counts. Delayed is loud; Cancelled is loud when a cancellation email failed.
- [ ] Grouped by purchase order: vendor, PO number, pieces received of ordered, the due day or the range of its lines, and how late. Delayed orders first.
- [ ] Every column, also in Excel: Part no., Preview, Part name (with "Re-order · n pcs" and "Cancellation requested"), Drawing, Assembly, Priority, Qty, Batch qty, Order date, Due date, Status, Received / PO, Leftover returned, Receiving date, Quality.
- [ ] Due date and Leftover returned are edited in the cell, as on the PPC sheet; Status follows the arrivals. Save, review and history stay the sheet's.
- [ ] Add arrival, or Arrival history once everything came; blocked while the row has unsaved edits, or when the order is completed.
- [ ] A completed order is read-only; on hold, deliveries are still recorded. The page says so.
- [ ] `?part=` opens the right tab and page, marks the row and scrolls to it.
- [ ] Cancelled: PO, part, vendor, quantity, day, who, reason, email state, Retry for a failed email.
- [ ] Search by part, PO and vendor; filters Vendor, Status, Assembly.

### What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Heading, "Purchase orders" button, Sheet history button | Gone; both are in ⋯ | Same as every rebuilt page |
| Four number cards | The tab counts | Nobody acts on them |
| Part no., Preview, Part name | One Part column; a press on the name opens the details | Same as Production planning |
| Re-order and cancellation badges beside the name | A quiet line below the status | The name stays readable |
| Column order | Status, Due date, Received / PO first; the order's details after | Where a part stands comes first, as in the mockup |
| Add arrival in the Received / PO cell | The last column of the row | One action for each row. Excel no longer has "Add arrival" in the Received / PO cell |
| Open arrow | Gone: the part's name opens the details | Same as Production planning |

## In-house - Receiving (`/ppc/machining`)

### Must keep

- [ ] Tabs To order, Awaiting material, Late material, Received and All, with counts. To order and Late material are loud.
- [ ] Grouped by assembly; the group rows fold. Excel gets every row.
- [ ] Every column, also in Excel: Part no., Preview, Part name, Drawing, Priority, Qty, Batch qty, Material, Material supplier, Material price, Material ordered, Material expected (with days left or late), Material status, Status, Quality.
- [ ] The five material columns are edited in the cell; save, review and history stay the sheet's.
- [ ] `?part=` marks the row and scrolls to it. A completed order is read-only, and the page says so.
- [ ] Search by part and supplier; filters Assembly, Material status, Priority.

### What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Heading "inhouse - receiving" | The tab says In-house - Receiving, as the menu does | One name for the page |
| Four number cards | The tab counts | Nobody acts on them |
| Part no., Preview, Part name; Open arrow | One Part column; a press on the name opens the details | Same as Production planning |
| Column order | Status and Material status first, then the material's days, supplier and price | Where a part stands comes first |
| Sheet history button | ⋯ | Same as every rebuilt page |
