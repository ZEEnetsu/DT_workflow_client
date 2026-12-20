# PPC: Quality returns

Step 6 of the redesign. The page becomes a list like the mockup's `page=ret`: one row for each return, the main action in the row, and everything on the old card in the details on the right.

## Must keep

- [ ] Returns of every active order. A completed order's returns stay off. No order picker.
- [ ] Tabs To confirm, Rework, Re-orders and Closed, with counts. To confirm and Re-orders are loud when they hold something.
- [ ] Links keep working: `?tab=rework` opens that tab, `?q=` fills the search (PPC part details link here).
- [ ] Search by part number, name, order, assembly, vendor and every PO the return shows. Filters Order, Assembly, Vendor, Defect, and Status on Rework and Re-orders.
- [ ] How many pieces Quality returned, how many are out for rework or back with Quality, how many are to be replaced.
- [ ] **To confirm:** vendor and PO, round and source, pieces, Quality's counts, who inspected and when, the findings with defects, remark and photos (photos open in the viewer), the day received. Confirm verdict opens the same window: what happens to the pieces, the return day for rework, "No email is sent".
- [ ] **Rework:** Rework or Remake, from which round, vendor and PO or in-house, At vendor (In machining) and Received, Delayed after the day due back. Mark Received, Move back with a reason. Expected back, revised day with the first one struck through, received day, days left or late. "Back with Quality as round N". Set expected return date, Revise date. Since when, confirmed by whom.
- [ ] **Re-orders:** new vendor and PO, the four steps, where it stands (Delayed · PO · pcs), pieces waiting and pieces short, each rejected round with its findings. Links to Get quotation, Purchase orders and Vendor - Receiving that first switch to the part's order, and do not when the user keeps unsaved sheet edits. Start re-order (n).
- [ ] **Closed:** vendor and PO, Quality's counts, what happened to each returned piece, the findings, confirmed by whom and when. No actions.
- [ ] A return that changed meanwhile closes its window with a message. A refused save (409) reloads the page. One action at a time.
- [ ] Refresh.

## What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Heading and Refresh button | Gone. Refresh is in ⋯; the time of the last load is in the bottom line | Same as every rebuilt page |
| Four number cards | The tab counts. The piece numbers stand in the bottom line | Nobody acts on them |
| A grid of large cards | One row for each return: Part, Order, Vendor, what Quality found or where it stands, dates. A press on the row or the part's name opens everything from the card on the right | As in the mockup; more returns fit on the screen |
| Buttons on the card | The main action stands in the row: Confirm, Set date, Start re-order. All the others are in the details | One action for each row |
| Stamp with a seal | Three numbers (OK, Rework, Reject) and "Inspected by … · time" | Quiet look |
| Coloured step circles | The step list of the details, with the shapes of the seven signals | Same as Production planning's details |
| New | Download (Excel of the list on screen) | Every sheet has it |
