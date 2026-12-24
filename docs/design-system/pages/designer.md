# Design control: what must not break

The Designer's page at `/designer`, called "Design control" in the app. Read from the code on 2026-12-21. Use this list to design the page, and again to check it when it is built.

**Status:** Implemented on 2026-12-21 on the branch `redesign/workbench`, waiting for the user's review. No mockup.

Code: `features/designer/Designer.tsx`, `DesignerPartPanel.tsx`, `columns.tsx`, `InlineFileCell.tsx`, `designer-list.ts`, `design-sheet-rules.ts`, `ImportReview.tsx`, `AddPartDialog.tsx`, `DeletePartDialog.tsx`, `RevisionRequestDialog.tsx`, and `shared/sheet/*`.

## Who and why

- The Designer only (`parts.design:write`). Others see the "no access" page.
- **Main job:** keep the MFG list of the model right, and attach each part's drawing PDF, STEP and DXF so PPC can plan it.
- It shows one model at a time, the one chosen in the top bar.

## Must keep

### Rows
- [ ] Every MFG part of the model, with or without a drawing.
- [ ] Grouped by assembly, with code, name and number of parts.
- [ ] 50 rows on a page, or 25 or 100. Search and filters work on all rows, not only on the page shown.

### What each row shows

| Column | Content | Can edit |
| --- | --- | --- |
| Part no. | Stays in view when scrolling sideways | **Yes** |
| Preview | Picture, opens large. A dropped PNG or JPG replaces it | **Yes** |
| Part name | Stays in view when scrolling sideways (not on phones) | **Yes** |
| Assembly name | Text | **Yes** |
| Priority | Urgent, High or Normal | **Yes** |
| Qty / machine | Number | **Yes** |
| Material, Hardening, Surface treatment, Drawn by | Text | **Yes** |
| Drawing PDF | The file by name, Rev n, "Rev n pending" while the Director decides | **Yes**, until locked |
| Other files | STEP, then the optional DXF, stacked in one cell | **Yes**, until locked |

### Sheet
- [ ] Everything listed for the Sheet in `components.md`: select, fill many cells, undo, discard with a question, "N to fix".
- [ ] Review before saving, with a reason when a saved value is overwritten or a file replaced or deleted.
- [ ] Files: choose or drop on the cell. The name, size and content checks run as soon as a file is chosen, so a bad file never waits in the sheet. STEP and DXF dropped on Other files go to the right slot by extension.
- [ ] Files upload first on Save, one by one with the part's revision. A failed upload keeps the files stored before it, reloads and says what was saved; Save again retries the rest.
- [ ] A chosen file can be dropped again without calling the server. A saved file is deleted on Save, with a reason.
- [ ] Sheet history, with filters. A press on a change jumps to its cell, DXF included.

### Rules that stay exactly as they are
- [ ] `designSheetIssues`: the same checks as the workbook import.
- [ ] `dataLockReason` locks the data cells of a part, with its reason.
- [ ] The drawing and CAD files are locked once an RFQ or PO is out (`drawingLock`) or while a revision waits. The reason is shown.
- [ ] An empty STEP or DXF slot opened by an approved revision (`lateCadUpload`) can still be filled once.

### Import and new parts
- [ ] Upload MFG list: the import review, with a reason in words before corrections are committed.
- [ ] Download the MFG template, and the sample workbooks of 5069 and 5070.
- [ ] Add part: the next number suggested, the import rules beside each field; the new row is revealed.
- [ ] Delete from an order: only the eligible order copies, reviewed first. Not possible while the sheet has unsaved changes.

### Revisions
- [ ] Request revision (to the Director) while the drawing is locked: new PDF, STEP and DXF, and a reason.
- [ ] The waiting request: its Rev, reason, who and when. Withdraw it in two steps, which deletes its files.
- [ ] The orders using the drawing, each with its stage.
- [ ] The drawings it replaced, each opening as it was.

### The rest
- [ ] "No open orders on this model: changes apply to future orders only."
- [ ] The file the list was imported from.
- [ ] Search by number, name, assembly and material. 11 filters: Assembly, Priority, Material, Hardening, Surface treatment, Drawn by, Drawing PDF, STEP file, DXF file, Preview (Type only on the merged list).
- [ ] Download as Excel: all filtered rows on all pages, assembly rows and pictures included. Not possible with unsaved changes. Columns: Part no., Preview, Part name, Assembly name, Priority, Qty / machine, Material, Hardening, Surface treatment, Drawn by, Drawing PDF, Other files.

## Built in the new look
- `SheetPage`: tabs All parts · Needs drawing · Has drawing · At Director, with counts, in the place of the three number cards.
- Header: tabs, then only Search, Filter, ⋯ and **Add part** (main button, `I.partAdd`: a part with a plus).
- ⋯ menu, in groups (`ActionItem.group`): **Workbook** · Upload MFG list… — **Download** · This sheet as Excel (blocked with unsaved changes), MFG template, Sample · 5069, Sample · 5070 — then Sheet history. `SheetPage downloadIn="more"` puts the sheet download in ⋯ instead of the bar.
- Part history and Sheet history (shared `HistoryTimeline`): day headings, one entry per save on a rail with initials in the role colour, name, role, "n changes" and time; the reason in its own block; a box of change rows, each with its field, a tag Added / Changed / Cleared, and the values (old struck through → new).
- Request revision window: **In use now · Rev n** (current files and the orders using them, with stage), **Files for Rev n+1** (one row per file: current name → the new file, Required or Optional, Choose / Change / Remove, drop on the row) and **Reason for the Director** with a count. The footer reads "Rev n → Rev n+1 · k new files".
- `SheetTable` with `GroupRow` (folding) and `SheetState`. Part no., Preview and Part name stay pinned.
- The Part no. cell has an "Open … details" button. The details panel (`DesignerPartPanel`) holds everything that goes to the Director: Request revision, Withdraw request, Delete from an order.
- A locked Drawing cell says "Locked · details" (or "Rev n at Director") and opens the panel; the request button left the cell.
- The workbook import review opens as a window (`ImportReview`), with the rows to fix or the rows to import, and the reason beside the commit.
- Part no. is 176 px wide so its lock and the details button fit; on phones only Part no. stays pinned.
- Uploads stay in the cells, with motion: a drop target that lights up, a chosen file that rises in and pulses "Uploads on Save", and each file's own state while saving (waiting, uploading, saved, failed).

## 2026-12-24 change (user screenshot ss1)
- The picture's Replace button was cut off by the pinned Part name column (Preview was 72px for a 40px picture plus the button). Preview is now 104px and Part name starts at 280px; on phones nothing is pinned, as before, and Preview is 112px there: the picture is 48px wide on phones (only the picture: `mfg-pin-preview` now widens the first button, not every button) and Replace 36px.
- Replace and Delete of every file, and the empty picture's upload, are icon buttons that are always visible: accent icon (Delete: grey, red on hover) on the one grey, 28px (36px on phones), with a focus ring. They stay icon-only with their labels and titles.


## 2026-12-24 file name rule (user request)
- A part's PDF drawing, STEP and DXF file must be named after the part: the name starts with its part number, then anything after a break (`5059-001-001.pdf`, `5059-001-001 Rev B.pdf`, `5059-001-001_BASE PLATE.pdf`). `5059-001-0012.pdf` and `base plate.pdf` are refused; the part name is not checked. Part pictures keep any name.
- It applies to sheet uploads, drops and the revision request. The browser refuses the file at once, in the cell or the window, with "The file name must start with the part number …, e.g. ….pdf". The server enforces it too (`partFileNameIssue` in file-checks.ts). The upload button's tooltip says "Name starts with <part no.>".
- Files already saved under other names stay as they are.
