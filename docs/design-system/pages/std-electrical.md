# Electrical Head STD sheet: what must not break

The Electrical Head's one page, `/electrical`: every STD (standard) part of one machine order, imported from the STD list and kept up to date until Purchase has it. Read from the code on 2026-12-22, before the rebuild.

Code: `features/std/StdWorkspace.tsx` (the shell and the STD list import), `StdSheet.tsx` (the sheet, its dialogs), `StdImportIssues.tsx`, `StdOrderScope.tsx`, `std-flow.ts`, `std-api.ts`.

## Who and why
- Electrical Head (`std:import`), one machine order at a time (the order picker in the header).
- **Main job:** bring the STD list in, check and approve each calculated order quantity, and route every part to a Purchase Person (Major or Minor).

## Shell
- [ ] The order picker in the header. Switching orders with unsaved changes asks first, then drops them.
- [ ] Purchase accounts load on open, on window focus and every 30 s.
- [ ] Error and success messages after every action; the sheet reloads after each.
- [ ] No published order: a clear empty state.

## STD list import
- [ ] Upload STD list (.xlsx) only on an Active order, not while busy, not with unsaved changes.
- [ ] Problems: nothing is imported; every problem pinned to its cell (`StdImportIssues`): tab, header row against the closest layout, then part rows by sheet row.
- [ ] No problems: a review of every row (Row, Part no., Label No., Assembly, Remarks, Description, REQ QTY/MC, IN STOCK, ORDER QTY, Approved by or "Awaiting approval", Action), then Commit import. An APPROVED BY column in the file is read too.
- [ ] The numbered list (template) for this order downloads from `/api/std/orders/{code}/template`.

## Sheet
- [ ] Columns, also in Excel, in this order: Part no., Label No., Description, Model no., REQ QTY/MC, Make, IN STOCK, ORDER QTY, Assembly name, Remarks, Category, Purchase Person, APPROVED BY, ORDER, ORDER DATE, EXPECTED DATE, RECEIVED DATE / INSTOCK CHECK DATE, DELAY DAYS, PRICE PER UNIT(RS.).
- [ ] Rows grouped by assembly, as they come; the group says how many of its parts are on this page.
- [ ] ORDER QTY = REQ QTY/MC × machines − IN STOCK (never below 0), live while editing.
- [ ] Search by part no., label, assembly, remarks, category, description, model no., make and Purchase Person. Filters: Assembly, Category (MECH, ELEC, PNEU), Status (with Pending orders and Not received), Purchase Person.
- [ ] Download as Excel, all filtered rows; blocked while changes are unsaved.
- [ ] Pages of rows.

## Editing in the cells
- [ ] Editable: Label No., Description, Model no., REQ QTY/MC, Make, IN STOCK, Remarks, Category (list), Purchase Person (list).
- [ ] Click selects, Shift+click and drag select down a column, Ctrl+click adds, a click on a heading selects that column on this page. Double-click, Enter or F2 edits; the value fills every selected cell of that column. Escape clears the selection and keeps the drafts.
- [ ] Label No. and Remarks stay editable after a PO; the other part fields lock once a PO is sent or a Minor part was received.
- [ ] Purchase Person: only after the quantity is approved; lists Major and Minor accounts (Major only once a PO is out); the reason shows on the cell when it can't be changed.
- [ ] Unsaved cells are marked; Undo (Ctrl+Z), Discard, Save (Ctrl+S). Save opens a review of every change, before → after; a reason is required for corrections other than stock, Label No., Remarks and Purchase Person; stock-only corrections take an optional reason.
- [ ] Changing REQ QTY/MC or IN STOCK says "Approval resets on save".
- [ ] Leaving the page with unsaved changes warns.

## Rows
- [ ] Approve: a row without an approver has Approve, which shows "a required per machine × m machines − s in stock = n to order" and approves one row. No bulk approve.
- [ ] Edit part (all fields, or only Label No. and Remarks after a PO or Minor receipt; a reason for corrections) and Delete from this order (a reason; not after a PO or Minor receipt). Not with unsaved changes; not on an order that is not Active.
- [ ] Add part: assembly, category, description (optional), model no., make, REQ QTY/MC (0 allowed), IN STOCK, Label No., Remarks.
- [ ] Sheet history: the last 100 changes, who and when, with the reason.
- [ ] No active Purchase account: a message, and the Purchase Person cells say why.

## Built in the new look
2026-12-22, on `main`, left uncommitted for the user's review. Browser-checked on a copy of the data: 6 machine orders, light and dark, desk and phone.

- **Shell.** The page heading and the import panel above the sheet are gone. The sheet line says the order's status and machine count, and "n cells selected" while cells are picked. Upload and import messages and "No active Purchase account" sit above the sheet.
- **Tabs with counts:** All, To approve (Awaiting approval), To route (Awaiting routing), With Purchase (Assigned, Ready for PO, Ordered, Delayed), Delayed, Done (Received, In stock). Search, Filter (Assembly, Category, Status with Pending orders and Not received, Purchase Person) and ⋯ stay as they were.
- **⋯ menu:** Workbook › Upload STD list…; Download › Numbered list; Sheet history; This sheet as Excel. **Add part** is the page's main button. Neither works while sheet changes are unsaved.
- **The sheet.** Part no. is pinned on the left. Rows are grouped by assembly in folding group rows. Description, Model no. and Remarks wrap when they are longer than their column's cap, and nothing is cut short. Status shows as a coloured status. Approve stays in the Approved by cell. Each row's ⋮ menu has Open details, Approve quantity…, Edit part… (or Edit Label No. and Remarks…) and Delete from this order…, and an action that can't be done shows why.
- **Cell editing** works as before: selecting, filling, Undo, Discard, Ctrl+S. The save bar sits in the frame's status line (n unsaved, Undo, Discard, Save (n)). Save opens the **Review STD changes** window: each part's changes before → after, then the reason field with its error shown next to it.
- **Part details** open on the right from the part number: Where it stands (with what to do next), Quantities, Part, and the part's History. Delete…, Edit part… and Approve… are at the foot.
- **Sheet history** is a side panel showing the last 100 changes on the shared timeline. Only the values that changed are shown, with the part number.
- **STD list import** opens a window named after the file. If any cell has a problem, the window lists every problem cell and nothing is imported. Otherwise it shows the rows, "n new · n changed" and **Commit import**.
- **Excel stays identical.** Headings shown in sentence case keep their old Excel names: APPROVED BY, ORDER, ORDER DATE, EXPECTED DATE, RECEIVED DATE / INSTOCK CHECK DATE, DELAY DAYS, PRICE PER UNIT(RS.). The group rows keep "assembly · n parts on this page". This was checked against the old page's download for all 6 orders.
