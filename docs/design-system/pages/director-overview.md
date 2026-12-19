# Overview of the Director

The first page after login for the Director: how every order is doing, and why. It replaces "Today" from the frame mockup for this role. The app has no such page today, so nothing is taken away. Orders, Revisions and all other Director pages stay.

**Status:** Mockup, waiting for approval. In `artifacts/redesign/workbench.html`: role Director. Nothing may be built yet.

## Decided by the user, 2026-12-20

- One Overview page with charts for analysis, not static pictures.
- **Only two charts for now:** orders against the plan, and progress over time. The other four are parked, see below.
- **Under the charts comes what the page had before them:** the things that need the Director, and the parts due next week. Without the list of open orders, because the first chart already shows them.
- **No money for now.**

## Layout

1. **Filters**, one row: orders (several, open ones only), route, and 4 weeks, 3 months or 6 months back.
2. **Two charts.**
3. **Two blocks** under them, in the same grid, so their edges line up with the charts.

From 1040px of page width, two stand beside each other, 7 and 5 of 12 columns. Below that everything is one column in the order of the table. No boxes around them. At 1440 × 900 the page fits without scrolling.

| Part | Form | Question |
| --- | --- | --- |
| Orders against the plan | One bar for each open order, parts by stage, and a line where it should be today. Beside it the likely finish and the due date | Which order will be late |
| Progress over time | Finished parts by week, the plan dashed, the forecast dotted | Are we catching up |
| "3 things need you" | A list. Each entry has its signal, what it is, one line of detail, and its action on the right, such as "Decide". A press opens its page. On a phone only the arrow of the action stays | What waits for me |
| "11 parts due next week" | One bar for each day, Monday to Saturday, with its number inside | What must be ready next week |

## Behaviour

- **Every title is a finding in words**, such as "2 of 4 open orders will finish late at this speed". It changes with the filters, and names the order if only one is chosen. Below it stands what the chart shows.
- **Mouse over a mark**, or arrow keys, show its numbers.
- **A press opens the parts behind it** in the right side, worst first. On a tablet and phone it is a drawer. The chart that was pressed stays where it is on the screen, as far as the page can scroll. A part opens its steps with real and planned days.
- **"Show only this order"** in the parts list filters the whole page. "Clear all" or the order filter gives it back.
- **Order and route change both charts and the parts due next week.** The period changes only progress over time. The things that need you never change with a filter.
- **A press on a day** lists exactly the parts of its bar. A day without parts has no bar and can't be pressed.
- **Show as table** on both charts. The week needs none, its numbers already stand in the bars.
- Keyboard: one Tab stop for each chart and for the week, arrow keys between the marks, ↑ ↓ to the next order, Enter opens the parts, Esc hides the numbers.
- If no part matches, one message with "Clear all filters" takes the place of the charts and the week. The things that need you stay.

## How it is calculated

The charts and the week count the same parts, those of the open orders, so chart, table and parts list always agree.

| Value | Rule |
| --- | --- |
| Stages | Finished, At Quality, Being made, Being ordered, Not started |
| Should be finished by today | Parts whose planned finish is today or earlier |
| Likely finish | Work left, divided by the work finished each week over the last 4 weeks. Work is the planned days of each step. Finished parts are not used for this, because they come late in an order and would make every young order look lost |
| Parts due next week | Unfinished parts whose planned finish is Monday to Saturday of next week. A part planned for the Sunday before counts for Monday. Parts that should already be finished are not counted, the second chart shows them |

These rules are proposals. The user has not confirmed them.

## Colours

Checked with the `dataviz` validator on the surface of each theme.

| Use | Light | Dark |
| --- | --- | --- |
| Finished, At Quality, Being made, Being ordered | `#123f7a` `#1f66b8` `#4f8fd8` `#8fb8ea` | `#b9d8fd` `#79aeea` `#4a80c2` `#2f5687` |
| Not started | `fill-2` | `fill-2` |
| Line of the finished parts | `accent-ink` | `accent-ink` |
| Bars of the week | `fill`, mouse over `fill-2`, pressed `accent-soft` | the same |
| Plan and limits | `ink`, dashed line `muted` | the same |

Red words are used only for what the title is about. They join `tokens.json` after approval.

Marks: bars 22px with 4px round ends, 2px between parts of a bar, lines 2.5px, the dot of today with a 2px ring in the surface colour. Day bars are 20 to 80px high. One axis for each chart.

Components used: Picker, Tabs, Button, Status, Window, Message. The charts are drawn by the page itself, without a library. If a second page needs one, ask the user whether Chart becomes a component.

## To settle before building

The page only reads, and needs **no new permission** for now. The Director can already read the journey of every order, the drawing changes and the cancel requests.

- Both charts and the week can be counted from `GET /projects/:code/journey`, which gives the steps of one order with due days and delay. All open orders together need a new read on the server, because asking for each order is slow. That is a server change, so ask the user first.
- The journey leaves out reasons, machinists and prices on purpose. The new read must do the same.
- Progress over time needs the day each part was finished. Check that old orders have it.
- Days on hold don't count as late. The journey already moves the due days.
- What "things need you" holds: late orders, drawing changes and cancel requests in the mockup. Ask whether something is missing.

## Parked charts

Made and checked on 2026-12-20, then taken off the page by the user for now. **Don't build them.** Their design stays here, and their code stays in the source of the mockup, so they can come back.

| Chart | Form | Question |
| --- | --- | --- |
| Where days are lost | Real days for each step, with a mark for the planned days | Which step to fix first |
| Vendors | One row each. A dot for each day early or late, bigger for more deliveries | Late by habit, or late once |
| Machines | Booked hours against available hours, next week or 2 weeks, the busiest 6 first | Which machine is the bottleneck |
| Quality | Inspected pieces by week: OK, rework, rejected | Is quality getting better |

With them come back: finished orders in the order filter, because these charts look back, and a chip for each chosen vendor, step or machine.

| Value | Rule, not confirmed |
| --- | --- |
| Days lost | Average real days minus average planned days for a part. Rework is spread over all inspected parts. The title names the step with the most days lost in total |
| Late by habit | At least half of the deliveries late, and more than 1 day late on average |
| Bottleneck | More booked hours than working hours in the period |
| Better or worse | Share of pieces not OK, second half of the period against the first |

| Use | Light | Dark |
| --- | --- | --- |
| Bars of days and hours, deliveries on time | `#1f66b8` | `#79aeea` |
| Pieces that are OK | `fill-2` | `fill-2` |
| Delivery 1 or 2 days late | `todo-solid` | `todo-solid` |
| Delivery more than 2 days late, rejected | `#d3222f` | `#e0514c` |
| Rework | `#8944ae` | `#a866cf` |

They need more from the server, and partly new permissions:

| Chart | Today |
| --- | --- |
| Days lost | Raw material, Machining and Rework are not steps of the journey. It stops at drawing, quotation, vendor, PO, received and quality |
| Vendors | `GET /vendors/:code/profile` for one vendor. A list for all vendors is new |
| Machines | `GET /machine-plan` needs `parts.planning:write`, which the Director does not have. A read without the right to plan is new |
| Quality | `GET /quality/board` needs `quality:read`, which the Director does not have. Numbers by week are new |

## Checked

In Chrome on 2026-12-20 with dummy data: 122 checks, covering layout, filters, numbers, keyboard, parts list and empty page. No page overflow and no weak contrast in light and dark, compact and spacious, from 390 to 1920px.
