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

Since the employee directory (2026-12-21), machinists are the employees with the role Machinist in the Director's Employees page. PPC sets only their skills.

### Must keep

- [ ] Tabs Active and Inactive with counts. Inactive: on hold, deleted, or given another role in the employee directory, with the reason. Search by name, ID, phone and email. Filter by skills.
- [ ] Columns and Excel: Machinist ID (the EMP Id; MCH-… for an older entry), Name, Skills, Machines, Phone, Email, Status.
- [ ] Phone and email are links (`tel:`, `mailto:`).
- [ ] Edit skills in the row menu, only for PPC with `machinists:write`; the server decides. Not offered for an inactive machinist, with the reason.
- [ ] The Edit skills window: at least one skill, the error beside the ticks, the skills added and taken away in the foot, Reset.
- [ ] "Not in directory yet" on an older entry until the Director moves it into the employee directory; it keeps working meanwhile.
- [ ] Skills history: who changed whose skills, and the older directory's changes.
- [ ] Messages after saving, and errors that stay until closed.

### What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Page heading | Gone. The tab names the page | Same as every rebuilt page |
| Machinist ID, Name, Skills | One Machinist column: the name, then the ID and skills in a quiet line. Excel keeps three columns | As in the mockup |
| Skill and machine chips | Plain words, separated by commas | Quiet look: no box for each word |
| Add machinist, Edit, Delete, Restore | The Director's Employees page. PPC keeps Edit skills | One place records a person |
| Work account column and Mechanist login ID | Gone | Machinists don't sign in; the Job floor screen login is shared |
| Added / Deleted column | Status, with the date for an inactive one | The directory keeps the dates |
| Directory history below the list | ⋯ beside Download, "Skills history", opens a drawer | The list fills the window, so nothing can stand below it |
