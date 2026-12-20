# Operation planning (`/ppc/operations`)

PPC plans each in-house part's route: up to ten operations, each with its machine and time per part. Edits stay in the
sheet as drafts until Save shows one review; a saved operation moved by its grip saves at once.

## Must keep

- [ ] Every in-house part with a drawing on the selected order.
- [ ] Columns OP1 to the longest route plus its next free place: at least OP5, at most OP10.
- [ ] Each operation edited in its own box, no window on a press: Operation, Machine and Time / part with their labels.
- [ ] Machine choices: active machines of the operation's type, each with its machinist ("VMC-1 · Meera", "· no machinist", "· shared" for quick operations, "Any machine (optional)"). A new operation and a changed type pick the least loaded machine of that type.
- [ ] Time per part as hours:minutes, made tidy on leaving the field (45 → 45:00); a wrong time and a wrong machine show beside their field and block Save. The batch time ("= 2:30 hr", pieces) shows while typing.
- [ ] Drafts: "Edited" or "New" on the box, "Unsaved changes" on the part, "n parts unsaved", "n to fix", Undo, Discard, Save (n) and Ctrl+S. Save opens "Review operation changes" with every change, removed operations and the Quality lot that a new last operation withdraws.
- [ ] Moves: the grip or Alt+← / Alt+→ on a saved operation saves at once with the same step IDs; a conflict puts the operations back and says "Refresh and review it again".
- [ ] Started or finished work is shown, not edited: state, machine, who runs it, time per part, the running countdown, "Worked by" on finished work, a lock. A part with work history keeps its sequence, operations and times; a waiting operation can still change machine and a next operation can be added.
- [ ] A completed or held order is read-only, with its reason.
- [ ] Work state words: Waiting, Running, Paused, On hold, Stopped, Blocked (with its reason), Finished.
- [ ] Search by part, operation and machine; filters Operation, Machine, Work status. Sheet history of the operation fields; Machine planning one press away.

## What moves or goes

| What | Where now | Why |
| --- | --- | --- |
| Heading, "Operation route sheet" title and the parts and "Up to OP10" counts | The open tab names the page; the tabs count the parts | Same as every rebuilt page |
| Machine planning and History buttons | In ⋯ | Not daily actions |
| Work states legend | Gone: every box has the state's shape and word | The box says it |
| Hint "Edit in the cells · Save…" | Quiet line at the bottom, from 640px up | Ctrl+S and Alt+arrows need a keyboard |
| Save, Undo, Discard in the toolbar | The bottom line, as on every sheet that saves | Same as Production planning |
| Cards in fixed colours | Boxes in the signal colours: Waiting plain, Running teal with a rail, Paused, On hold and Stopped grey, Finished green, Blocked amber (PPC's next step), red when a machine or machinist is gone | Colour only where somebody has to look |
| Field order Operation, Machine, Time | Unchanged; the batch time stands beside the time | One line less |
| "(quick)" after an operation name | Second line in the list: "Quick operation, any machine" | The field keeps the whole name |
| Part no. / part name column | One Part column; a press on the name opens the details beside the sheet. Pieces, operations, batch time and "n without time" below | Same as every sheet |
| One flat list | Grouped by assembly; group rows fold | Same as every sheet |
| — | Tabs All, To plan, Planned, In work, Finished, from the saved route, so a draft never moves its row. To plan counts as the menu | Tabs are the work lists |
