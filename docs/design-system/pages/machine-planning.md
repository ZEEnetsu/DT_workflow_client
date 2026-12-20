# Machine planning

PPC plans which job runs next on each machine. The current app was read on 2026-12-20: `features/ppc/MachinePlanning.tsx`, `MachineRail.tsx`, `SheetView.tsx`, `OpStrip.tsx`, `TimelineView.tsx`, `MachineJobDrawer.tsx`, `SequenceDialog.tsx`, `EmergencyDialog.tsx`, `MachineDialogs.tsx`, `machine-sheet.ts`, `useSequenceDrag.ts`, `work-time.ts`.

**Status:** Built on branch `redesign/workbench` (step 6f), waiting for review. Mockup: `artifacts/redesign/workbench.html`, role PPC, page Machine planning.

**Who uses it:** PPC, with `parts.planning:write`. The machinists work on the job floor screen, which is not part of this page.

## Must keep

### Machines
- [ ] Every machine, grouped by type in the order of the operations. Then "Quick jobs" and "Needs machine", each only when it has work.
- [ ] Each shows its state, number of open jobs, load bar and hours of work. The bar compares with the machine that has the most.
- [ ] The chosen machine is in the page address, the view too. Old links to "waterfall" open the Timeline.
- [ ] Figures of the machine: In queue, Load, OP1, OP2 to OP10, Next arrival. Load is the remaining time plus setup. The number of open operations on all machines is shown too.

### Sheet
- [ ] Columns: part number, part name, pieces, machine name, order, priority, material, where now, OP1 up to OP10. At least five operations, at most ten.
- [ ] Order of rows: on the machine, waiting by planned start, blocked, done.
- [ ] One box for each operation: waiting, running, on hold, stopped, finished, blocked, over time. The box of this machine stands out. A line shows when the next piece arrives here, or that it is blocked.
- [ ] A running box counts down every second. After the planned time it counts up.
- [ ] Where now: where the part is, who works on it, time in the queue, or why it is blocked.

### Timeline
- [ ] 8, 24 or 72 working hours. Nights and closed days take no space.
- [ ] The machine's own schedule on top. For each job: earlier operations, when a piece arrives, the wait, and the time on this machine. Work outside the range shows "Starts in 5:10 hr".

### Filters
- [ ] All, At machine, Arriving soon (2, 4, 8 or 24 hours), Upstream, On hold, Blocked, Overrun, each with its count. On hold also counts jobs whose order is on hold.
- [ ] Machinist, Done, and search in number, name, machine name, order, material and machinist. The search works together with the filter.
- [ ] View, filter, arrival hours, Done and timeline range are remembered in the browser.

### Sequence
- [ ] Only waiting or stopped work on a real machine can move. Work on the machine now stays first, blocked work keeps its place, and quick jobs have no sequence. A row that can't move shakes and says why.
- [ ] Drag with the mouse from anywhere on the row, with a finger only from the grip. Alt and an arrow key does the same.
- [ ] Every move is checked by the server first and then reviewed: the new place, all start times, earlier or later, and when the queue clears now and after.
- [ ] Cancel puts the rows back. Lock sequence saves it. New work still joins by the automatic ranking.
- [ ] "Custom sequence" shows who set it and when. Reset has the same review.
- [ ] With a filter on, the hidden rows keep their place.
- [ ] If somebody else changed the queue, the server refuses. The message shows and the sheet loads again.

### Job details
- [ ] Time left, waited, arrival with the operations before it, or the reason it is blocked.
- [ ] The whole route with machine, people, time for each piece, pieces done, state, and who worked on it.
- [ ] Choose a machine when an operation has none, its machine is out of service, or the type no longer fits. Only active machines of that type, the best one already chosen, "No machine" possible, with a sentence that says what will happen.
- [ ] If the machinist is the problem, the button leads to Machine settings.

### Start and emergency stop
- [ ] Start only when the job is first in the plan, a piece is ready, and machine and machinist are free. The reason is optional.
- [ ] Emergency stop needs the finished pieces and a reason. Not fewer than already recorded, not more than came through the operation before, and never the whole batch.
- [ ] Both are saved in the part history with the PPC name.

### Machine settings and working hours
- [ ] Machinist: only people with the skill, with the other machines they run. Someone who has a job running elsewhere can't take over a running machine. Somebody without the skill who is set already stays visible.
- [ ] Quick machines have no machinist.
- [ ] Setup of 0 to 600 minutes. Out of service is refused while a job runs.
- [ ] The list of changes shows old and new values before saving, and how many jobs the new machinist takes over. Code and type belong to the Director.
- [ ] Working hours: start, end and days, with the hours for a week.

### Other
- [ ] New data every 20 seconds, but never during a drag, a review or an open window.
- [ ] Shortcuts: ← → machine, ↑ ↓ row, Enter details, Alt ↑ ↓ sequence, 1 and 2 views, / search.
- [ ] Messages for loading, no machines, no work, and nothing found.
- [ ] Server errors stay inside the window that caused them.

## Design

| Part | Design |
| --- | --- |
| Machines | One band without boxes. Light blue slides to the chosen machine. Arrows appear at the sides when there are more |
| Head | Machine, state and machinist, the five figures, Sheet or Timeline, Machine settings, and icons for Working hours, Refresh, and Colours and shortcuts |
| Filters | Tabs with counts. Blocked and Overrun turn red when they are not 0. "Within 4 hours" appears only with Arriving soon |
| Row | 68px, 84px in the spacious view. Part, pieces and number in one column |
| Job details | The right side of the Workbench. Closed at first, because the sheet needs the width. A press on a row opens it, ↑ ↓ go to the next job, Esc closes it. On a tablet and phone it is a drawer |

### Operation boxes

| State | Look |
| --- | --- |
| Waiting | Thin line, hours planned |
| Running | Teal, gets shorter every second, with moving stripes |
| Over time | Red "+12m", pulses slowly |
| On hold | Slate with two bars |
| Stopped | Amber line |
| Finished | `fill` with a green tick, hours worked |
| Blocked | Red hatching and red words. Hatching means nothing else |
| This machine | Blue ring |

### Movement

Rows slide in when the machine or view changes. A dragged row lifts and the others make way. After locking, the row flashes once. Dashes move along the line between two boxes. Only position and opacity are animated, and everything stops with reduced motion.

### Widths

Below 1180px of page width Machine settings is an icon. From 641 to 980px Machine name and Material are hidden, and the job details show them. Up to 640px every job is a card.

### Colours of this page

| Name | Light and dark |
| --- | --- |
| Running | `active-solid` at 30%, in dark 36%, on `surface` |
| On hold | `hold-solid` at 22%, in dark 26%, on `surface` |
| Blocked | Stripes of `problem-solid` at 22% and 7%, in dark 26% and 10%, on `surface` |

They are solid colours. They are an exception to the one grey, because here the boxes are the chart.

Components used: Button, Field, Picker, Choice, Tabs, Status, Window, Message, Page header, Details. Only the machine band, the operation boxes, the timeline and the drag belong to this page.

## Changes for the user to approve

| Change | Why |
| --- | --- |
| Part number, name and pieces in one column | As in Production planning, and the operations get more room |
| Rows 68px instead of about 100px | About 5 more jobs on a screen |
| Hatching only means blocked | Today it also marks this machine's operation |
| Colours and shortcuts behind one button | They take a whole line today |
| "On VMC-1 now" and "Next, VMC-1 idle" moved into Where now | They said the same thing twice |
| The machinist filter shows only when the sheet has more than one machinist | One machine has one machinist |
| Job details beside the sheet instead of a drawer over it | The sheet stays usable |

The day and week view of all machines from the first frame mockup is gone. The app has no such view.

## Built (step 6f)

- The status words, server texts and the plan stay as they were: start times come from the server, the page calculates none.
- Machines: a shape and word for each state (Running, Running over its estimate, On hold, Ready for its next job, Idle, Not available) in place of the coloured dots.
- Head: the machine as a heading with its state and machinist, the five figures as a list, then Sheet or Timeline, Machine settings and the three icons. "OP2–OP10" reads "OP2 to OP10".
- Sheet: one Part column (name, then number and pieces), rows 68px, the boxes of the mockup. The tag "On CNC-1 now" over the first row is gone; Where now says "Running here".
- Timeline: eight columns for every range (by the hour, by 3 hours, by 9 hours) with the clock time under each, instead of 12 columns of 2 or 6 hours. The machine's lane names each job by part name. A job running past its estimate shows "12m over time" in place of its slot. The grip sits in the Part column, so it stays in view when the sheet scrolls sideways.
- Job details beside the sheet (`SidePanel`), a drawer without the Workbench frame.
- Colours and shortcuts open a small window with a sample of every box.
- The bottom line: shown, on all machines, working hours, setup, ranking, and "Updated".

## Checked in the app

Chrome at 1366px in light and dark and at 390px in dark, in the throwaway database: Sheet, Timeline, job details and the legend window, without sideways page scrolling. `MachinePlanning.test.tsx` and `machine-sheet.test.ts` cover the columns, tabs and counts, figures, Timeline ranges, moves and their review, and locked work.

## Checked in the mockup

98 checks in Chrome on 2026-12-20, covering this list except the server rules, which a mockup can't have: the refusal when somebody else changed the queue, saved history, permissions, and remembering the view.
