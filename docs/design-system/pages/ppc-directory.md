# PPC directory: Vendors and Machinists

Step 6 of the redesign. Both pages become simple lists, as in `workbench.html` (`page=vendors`, `page=machinists`).

## Vendors (`/ppc/vendors`)

### Must keep

- [ ] Every vendor that is not deleted, in the preferred order (rank first). Deleted vendors keep their own page.
- [ ] Search by code, name, city, contact person, work and type. Filter by the vendor fields, with chips.
- [ ] Columns and Excel: Vendor code, Vendor name, Type, Rank, City, Email, Phone, RFQ parts, Orders. RFQ parts and Orders count only the parts of the open order.
- [ ] A press on a row, or on the name, opens the vendor's details window ("View details of …"). It does not leave the page.
- [ ] "Open vendor …" goes to the vendor's own page `/ppc/vendors/:code`, which is unchanged.
- [ ] How many vendors there are, and how many RFQ and order emails the open order sent.

### What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Page heading and "Back to PPC" | Gone. The tab names the page, the menu goes back | Same as every rebuilt page |
| Three number cards | The bottom line: "8 vendors · 7 RFQ emails, 6 order emails for this order" | Nobody acts on them |
| Vendor code and Vendor name | One Vendor column: the name, the code below it. Excel keeps both columns | As in the mockup |
| Arrow at the end | "Open" link | As in the mockup |

## Machinists (`/ppc/machinists`)

### Must keep

- [ ] Tabs Active and Deleted with counts. Search by name, ID, phone and email. Filter by skills.
- [ ] Columns and Excel: Machinist ID, Name, Skills, Machines, Work account, Phone, Email, Added (or Deleted on that tab).
- [ ] Phone and email are links (`tel:`, `mailto:`).
- [ ] Add machinist (main button), Edit, Delete with its question, Restore on the Deleted tab. Only for PPC with the right permission, exactly as today; the server decides.
- [ ] The Add and Edit window: checks beside each field, the review of changes, Reset, and the ID that the server assigns.
- [ ] Deleting tells which parts and machines keep the name, and that Machine planning shows "Machinist is unavailable".
- [ ] Directory history: who added, edited, deleted or restored whom, with the changes.
- [ ] Messages after saving, and errors that stay until closed.

### What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Page heading | Gone. "Add machinist" is the main button on the right of the tools | Same as every rebuilt page |
| Machinist ID, Name, Skills | One Machinist column: the name, then the ID and skills in a quiet line. Excel keeps three columns | As in the mockup |
| Skill and machine chips | Plain words, separated by commas | Quiet look: no box for each word |
| Edit and Delete buttons | The row menu (⋯): Edit, Delete. Deleted tab: Restore | As the Director's Employees page |
| Directory history below the list | ⋯ beside Download, "Directory history", opens a drawer | The list fills the window, so nothing can stand below it |
