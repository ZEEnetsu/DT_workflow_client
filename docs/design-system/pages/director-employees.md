# Director: Employees

Part of step 7 of the redesign, rebuilt with the employee directory (2026-12-21). The page is the one place a person is recorded: machinists come from it, and every staff login belongs to one record. It becomes a simple list, as `page=machinists` in `workbench.html`.

## Employees (`/director/employees`)

### Must keep

- [ ] Tabs Active, On hold and Deleted, with counts. Deleted records keep their EMP Id and history and can be restored.
- [ ] Search by EMP Id, name, role, email and phone. Filter by role.
- [ ] Phone and email are links (`tel:`, `mailto:`). The address is shown in full in the details.
- [ ] Add employee (main button), Edit, Put on hold, Make active, Delete with its question, Restore on the Deleted tab. Only with `employees:write`; the server decides.
- [ ] The Add and Edit window: the EMP Id is typed once and read-only after; checks beside each field; a used EMP Id named with its owner; the review of changes; Reset.
- [ ] Details of one person: contact, the record's dates and who made them, and the record's history.
- [ ] Records history: who added, edited, held, deleted or restored whom, with the changes.
- [ ] Messages after saving, and errors that stay until closed.
- [ ] Excel: one row per person, the columns as shown.

### New with the directory

- [ ] First, middle (optional) and last name, with the full name shown live. Phone and email are required, address optional.
- [ ] Role from a fixed list, grouped "Signs in" and "Record only"; its hint says what the login opens. An older typed role that matches nothing shows "Pick a role".
- [ ] "Details missing" on older records without a last name, email or phone; the edit form asks for them.
- [ ] Login column: the login ID with Active or Disabled, "No login" for a sign-in role without one, "Doesn't sign in" for a record-only role.
- [ ] Devices column, view only: the devices assigned to the login. "None" is amber while the device lock is enforced, because that person can't sign in.
- [ ] What saving does to the login, before it is saved: in the edit review and in every hold, delete, make-active and restore question (for example "Their login EMP-014 now opens Quality instead of PPC; they are signed out").
- [ ] For a Machinist: their skills and machines, read only, "set by PPC". Holding, deleting or changing the role of a machinist with machines names them.
- [ ] "Not in directory yet" tab while PPC's older machinists exist: "Add to directory" (the form prefilled, role Machinist) or "Same person as…" (pick a Machinist record, review, save).
- [ ] No one changes their own role or status; the last active Director keeps the role. The server refuses, and the page says so before the question when it can tell.

### What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Page heading and four number cards | Gone. The tab names the page; the bottom line counts people, missing logins and missing details | Same as every rebuilt page |
| EMP Id and Name | One Employee column: the name, the EMP Id below it. Excel keeps both columns | As in the mockup |
| Address column | In the details only | Long text; nobody scans it in a list |
| Role as free text with suggestions | A choice from the fixed role list | The role decides what the login opens |
| Records history below the list | ⋯ beside Download, "Records history", opens a drawer | The list fills the window |
| "View details" in the row menu | A press on the row, or on the name | As the Vendors list |
