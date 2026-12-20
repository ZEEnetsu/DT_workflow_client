# Part planning: what must not break

The page at `/ppc`, called "Production planning" in the app. Read from the code on 2026-12-19. Use this list to design the page, and again to check it when it is built.

**Status:** Implemented on 2026-12-20 on the branch `redesign/workbench`, waiting for the user's review. Mockup: `artifacts/redesign/part-planning.html`.

**Built differently from the mockup:**

- The status word "Delayed" stays. The user kept all of today's status words.
- The groups of parts can't be folded.
- The Late tab also counts in-house parts whose material is late.
- An open Quality return is always the first next step, on both routes.
- The tabs in the details keep today's names: Earlier orders and Earlier drawings.

Code: `features/ppc/Ppc.tsx`, `next-step.ts`, `columns.tsx`, `PartDrawer.tsx`, `CancelRequest.tsx`, `shared/ui/*` and `shared/sheet/*`.

## Who and why

- PPC only (`parts.planning:write`). Others see the "no access" page.
- **Main job:** choose a route for every part that has a drawing, set its priority for this order, then see what each part needs next.
- It shows one order at a time, the one chosen in the top bar.

## Must keep

### Rows
- [ ] Only MFG parts with a drawing. Parts still waiting for a drawing are only counted.
- [ ] Grouped by assembly, with code, name and number of parts.
- [ ] 50 rows on a page, or 25 or 100. Search and filters work on all rows, not only on the page shown.

### What each row shows

| Today's column | Content | Can edit |
| --- | --- | --- |
| Part no. | Stays in view when scrolling sideways | No |
| Preview | Picture, opens large | No |
| Part name | Stays in view when scrolling sideways | No |
| Assembly | Name | No |
| Priority | Urgent, High or Normal. Marked when PPC changed it, with the Designer's value in the hint | **Yes** |
| Qty | Per machine | No |
| Batch qty | For the whole order | No |
| Material | Text | No |
| Drawing | View PDF, strong when not viewed since the last change, revision, revision waiting, times replaced | No |
| Route | Unassigned, In-house or Vendor | **Yes** |
| Next step | Link to the page where the work continues | No |
| Current status | One of about 20 states, Quality included | No |
| Delivery due | The date, with the agreed date struck through if it moved | No |
| Received on | The date | No |
| Delay | On time or days late | No |
| Quality | OK count and the open return, or pieces short | No |
| Open | Opens the part drawer | No |

### Actions
- [ ] Change priority and route for one or many cells, with everything listed for the Sheet in `components.md`.
- [ ] Review before saving: the changes, automatic updates, overwritten values, what a route change clears, and a reason when needed.
- [ ] Undo, discard with a question, and "N to fix" when something is wrong.
- [ ] Search by number, name, assembly and material.
- [ ] Filter by assembly, priority, route, status and quality, several at once, with counts and chips.
- [ ] Download as Excel: all filtered rows on all pages, assembly rows and part pictures included. Not possible with unsaved changes.
- [ ] Sheet history, with filters for part, person, column and date. A press on a change jumps to its cell.
- [ ] Viewing a PDF records it as seen, only once the page has loaded.

### Next step links
- [ ] In-house: receiving (`/ppc/machining?part=`) and Plan operations (`/ppc/operations?part=`).
- [ ] Open Quality return: the right tab of Quality returns, already searched. Plain text without that permission.
- [ ] Vendor, PO sent: `/ppc/receiving?part=`. Vendor, PO not sent: opens the drawer.
- [ ] Route reset by a new drawing revision: "Rev B, route again".

### Part drawer
- [ ] Order, part, status, batch quantity, material, priority, PDF and revision.
- [ ] Steps with days, for the vendor route and for in-house.
- [ ] Vendor: vendor, PO, price, due, received, delay, quotes while choosing, and a link to the next page.
- [ ] In-house: material, operations with machine, person and live time left (renewed every 20 seconds), and links.
- [ ] Quality: OK count, pieces by state, last inspector, what is open, link to returns.
- [ ] Request cancellation with a reason, and the note that replaces the button once it is sent.
- [ ] Earlier orders, earlier drawings, emails and history.

### Rules that stay exactly as they are
- [ ] The route is locked after a Quality record, a re-order or a chosen vendor. The reason is shown.
- [ ] A completed order or one on hold is read-only, and the page says why.
- [ ] Only the Director cancels. PPC can only ask.
- [ ] A save is refused if somebody changed the part meanwhile, if its machine work has started, or while an email about it is being sent. The message says so, and the changes stay on the screen.
- [ ] Choosing the Designer's own priority follows the Designer again.

### Behind the scenes
- [ ] Other people's changes appear within 30 seconds and when the window is used again, but never while there are unsaved changes.
- [ ] Unsaved changes survive a move to another page in the app. Closing the tab or changing the order warns first.
- [ ] The chosen order is remembered on the device.
- [ ] `/ppc` and `/ppc?part=` stay. Notifications, the vendor page and the menu point to them.
- [ ] The menu counts the parts without a route.

### Traps for whoever builds it
- Excel reads the table on the screen. If columns are merged or hidden, Excel loses them too, so it needs its own column list first.
- `data-cell`, `data-row-editor` and `data-export` are used by the keyboard, history jumps, Excel and the tests.
- `Receiving.test.tsx` opens this page and looks up drawer text and cells. Orders, receiving, operations and quotations share the same sheet code, so a change to the Sheet reaches all of them.

## Problems seen today

- 17 columns, at least 1840px wide, so PPC scrolls sideways on most screens.
- The same fact appears several times: status, next step, Quality and delay often say one thing in four places.
- The four number cards can't be pressed, and three of them repeat what the filter shows.
- "Replaced 0 times" is on almost every row.
- "Delayed" hides whether the part was ordered or not.
- Editing needs a double-click and nothing shows that the cell can be edited. On a phone this is hard to find.
- From the code, not tested: the vendor page links to a part without choosing its order. If another order is selected, the drawer probably stays closed. This is a bug to fix separately, not part of the redesign.

## Decided by the user, 2026-12-19

- Delivery due, Received on and Delay stay **three separate columns**.
- Qty per machine is **mandatory** in the sheet, next to Batch qty.
- A press on a column heading **sorts**. Selecting the whole column is in a small menu in the Route and Priority headings.
- **One press opens the list** for Route and Priority. Dragging over several cells stays, and opens the list for all of them when the mouse is released.

## What moved, merged or went

| | What | Why |
| --- | --- | --- |
| Merge | Preview, Part no. and Part name into one Part column | Three pinned columns become one. Excel keeps them separate |
| Merge | Quality count into Current status, as a small second line. The switch above the page shows it as its own column, to compare | One place for how the part is doing |
| Move | Assembly name to the group row only. When sorted by a column there are no groups, so it stands beside the part number | The group row already says it |
| Move | Order of columns: Part, Route, Priority, Current status, Next step, Per machine, Batch qty, Delivery due, Received on, Delay, Material, Drawing | The two columns PPC edits come first, and Delay fits on a 1440px screen without scrolling |
| Move | Sheet history and Vendor directory into the page menu | Not daily actions. Vendors is also in the sidebar |
| Change | The four number cards into tabs with counts: All parts, Needs route, Late, In-house, Vendor. Parts waiting for a drawing are one line under the title | Each one can be pressed |
| Change | Open a part by pressing its name, instead of an Open column | Saves a column |
| Change | "Delayed" as a status becomes "Ordered", and the Delay column says how late | Both facts stay visible |
| Change | Next step is strong only when PPC has to do something | The work stands out |
| Change | A moved date shows "was 28 Dec" below it, instead of a struck-through date | Easier to read |
| Change | Drawer tabs "Earlier orders" and "Earlier drawings" become Orders and Drawings, with the current one on top | Five tabs fit |
| Remove | "Replaced 0 times". Shown only from 1 | Nothing to tell |
| Remove | The small "PPC / PLAN / order" line above the title | The top bar shows it |

Material stays in the sheet.

## Layout

- The page fills the window. Only the sheet scrolls, so tabs, page numbers and the save bar stay in view.
- Widths: about 1420px for all columns. On a 1440px screen Material and Drawing are reached by scrolling, and a soft shadow on the right shows that there is more. On 1920px everything fits.
- The save bar appears below the page numbers only while there are changes. "N cells selected" takes the place of "1 to 50 of 64 parts", so nothing moves.
- Sorting: first press up, second press down, third press back to assemblies.
- Assembly rows fold with their arrow. Download unfolds them first, so Excel keeps every part, and the assembly rows read as before ("5070-001 · Main frame · 3 parts").
- The side button in the header opens the selected part, the last one opened, or the first one in view. A link with `?part=` opens that part once and is then dropped from the address.
- Phone: Part column 148px without the picture. Lists and filters open from the bottom, the drawer fills the screen, rows are 48px high. One tap opens a list, and a tap on a locked cell says why it is locked. Page numbers are hidden while cells are selected.

## States in the mockup

Working day, order on hold, order completed, save refused, no parts yet, loading, no match for search or filters, changes not saved, discard question, reason missing, request to cancel sent.

## Keyboard

Arrows move, Shift + arrows select, Enter, Space or F2 open the list, Tab goes to the next cell, Ctrl+A all, Ctrl+D fill down, Ctrl+C and Ctrl+V with Excel, Ctrl+Z undo, Ctrl+S review, Esc clears the selection, / goes to search. Locked cells are skipped.

## Checked

In Chrome with dummy data: no page overflow and no weak contrast at 1440px and 390px, light and dark, in every state and window. Editing, drag, keyboard, copy and paste, undo, review, refused save, sorting, filters, history jumps and touch work. **Not in the mockup:** other people's changes arriving, the time left counting down, the real Excel file and the warning when the tab closes on a real order. They are on the list above and must be kept.
