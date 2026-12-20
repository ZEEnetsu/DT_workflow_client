# Component specs

The 15 shared components, approved 2026-12-19. Mockup: `artifacts/redesign/components.html` (Midnight, soft corners, compact rows, IBM Plex Sans). What each one replaces is listed in `README.md` under Components.

Names such as `accent` or `todo-soft` are tokens from `tokens.json`. If the mockups differ, `components.html` decides how a component looks, and `README.md` decides the rules.

## Quiet look

In every mockup since 2026-12-19, and in the app since 2026-12-20. It goes before anything below that says otherwise.

- Separate with space first, then with a light tone, then with a thin line in `hair`, which is `line` at 62%. Never put a box inside a box.
- Buttons, fields and cards have `fill` and no edge. An edge appears only for focus and for an error.
- A field in use turns to the colour it lies on, with an `accent-ink` edge. A locked field has no background and a thin line below.
- Sheets, cards and groups of figures have no outer edge. Headings and assembly rows have the same background as the rows, and assembly rows are 46px high.
- Dialogs have 16px corners, drawers 18px and stand 10px from the edge of the window. On a phone they fill it.
- A line above or below a scrolling area appears only when there is more to see.

## Shared by all

- **Text:** body 13px. Labels 13px, weight 600. Help text and table headings 12px in `muted`. Numbers in columns use equal-width digits.
- **Focus:** fields get an `accent-ink` edge and the focus ring. Everything else gets a 2px `accent-ink` outline, 2px away.
- **Disabled:** `sunken` background, `line` edge, `muted` text. Say why in a hint.
- **Popup (one for Picker, Menu, filter and calendar):** `surface`, `line` edge, panel corners, float shadow, up to 420px high. Esc and an outside click close it, and focus goes back to where it came from. On a phone it slides up from the bottom, with 46px rows and a dimmed page behind.
- **Phone, below 640px:** buttons and fields are 44px high, field text is 16px. Small buttons inside a sheet are 36px.
- **Icons:** only from `client/src/shared/ui/icons.tsx` (`<I.search />`, or `I.search` where a component asks for an icon). They are the mockup's set: 16px grid, 1.6 line, round ends, 16px unless a place needs larger. 51 come from `components.html`, 42 were drawn in the same style for actions the mockup does not show. A missing icon is drawn there, never taken from a library. Menu pages use the mockup's icon for each page: plan, flow, cog, quote, cart, truck, part, back, shop, user, sheet, turn, check, fit.
- **Motion:** 120ms for colour, 220ms for movement, 280ms for drawers. Only movement and opacity are animated. Reduced motion switches it off.

## 1 Button

- 36px high, 14px side padding, control corners, 13px weight 600. Small 30px, touch 44px, job floor 64px with 20px text.
- **Main:** `accent` with `accent-on`. One on a page.
- **Plain:** `fill`, no edge. Everything else, also Cancel, Back and Keep in a window.
- **Quiet:** `accent-ink` text only, `fill` on hover. Table rows and Undo.
- **Icon only:** square, `soft`, always with a name and a hint.
- **Approve:** `done-solid`. **Rework:** `fill` with `rework-ink`. **Reject, and the first step of a delete:** `fill` with `problem-ink`. **Final delete and emergency stop:** `problem-solid`.
- **Busy:** the width stays, the label is replaced by a spinner, and it can't be pressed twice.
- The label says what will happen. The message afterwards uses the same word.

## 2 Field

- Label above, box 36px, help or error below. Optional fields say "Optional" beside the label.
- Box: `fill`, no edge, control corners, 10px side padding. Error: `problem-solid` edge and a 12px message in `problem-ink`, linked to the box for screen readers.
- Types: text, number with a unit, price with ₹, quantity with minus and plus, date, time, search, notes with a letter count, password with show and hide, locked.
- In a quantity, a press on the label goes to the number, never to the minus button.
- Date opens our own calendar with quick choices. Typing a date still works.

## 3 Picker

- Looks like a Field with an arrow. The toolbar look has no label above it. The order look is 44px high with number, name and one line of detail.
- Search appears for longer lists. Options can have a line of detail, a signal, a group and a reason why they can't be chosen.
- Arrow keys move, Enter chooses, Esc closes, typing searches. Several choices stay open until Done.

## 4 Choice

- Checkbox and radio 18px, switch 34 by 20px. Touch sizes 24px and 46 by 28px.
- On is `accent`. Cards are for 2 to 4 options that need a line of explanation. The chosen card gets an `accent-ink` edge and `selected` background.

## 5 Menu

- 36px rows, an optional icon and key. Dangerous actions come last, after a line, in `problem-ink`.
- An action that isn't possible stays visible with its reason.

## 6 File

- Upload area with a dashed edge. File row with type, name, version and size, and a thin upload bar. In a sheet cell: the revision as a quiet button, or a dashed "Add".
- The viewer has zoom, page, full screen and close. It fills the screen on a phone, and hides page and zoom when a file can't be opened. Download shows only for people with the download permission. Without it, pages are shown as pictures and the file address never reaches the browser.

## 7 Sheet

- **One line on top** (`SheetPage`): tabs on the left; search 200px with the `/` key, Filter, Download and ⋯ on the right. The open tab already names the page, so the title is for screen readers only. A page without tabs shows one quiet line there instead. Below 900px tabs and tools take two lines, below 640px search fills the line and Download shows only its icon.
- A list that is one part of a page uses the same line with its title (`ListHeader`, `.sp-list`).
- Heading row 36px, stays in view. Rows 40px, list rows 46px, `hair` between rows. The Part column is 216px (148px on a phone, without the picture) and stays in view when scrolling sideways.
- **Group rows** (`GroupRow`) are 46px, name in weight 600 and a quiet note, and fold with the arrow. `useFolds` remembers which are folded; Download unfolds every group first, so Excel still gets all rows.
- **Ticked rows:** "3 selected", their actions and Clear selection take the place of the tabs (`picked`).
- **Bottom line:** "1 to 50 of 64 parts", Rows, page numbers with gaps (1 … 5 6 7 … 12) and "Updated 10:42 AM" from the last load. Only the time redraws when a sync brings nothing new.
- Current cell: 2px `accent-ink` edge. Changed cell: small corner mark, weight 600. Error cell: `fill`, a red line and `problem-ink`, with the message in a hint. Locked cell: `muted`, with the reason in a hint.
- Unsaved changes show a bar at the bottom: how many, how many need fixing, Undo, Discard, Review and save.
- States: loading lines, empty with the next step, no match with Clear, failed with Try again.

**The mockup shows only part of the editing. Build all of this, as in `shared/sheet/useSheet.ts` today:**

- Click selects a cell. Double-click, Enter, F2 or typing edits it. Space opens a list.
- Drag, Shift and Ctrl select several cells. Ctrl+A selects all. One edit fills every selected cell of the same kind.
- Arrow keys and Tab skip cells that can't be edited.
- Copy to Excel, paste one value into many cells or a block from Excel, fill down with Ctrl+D, clear with Delete.
- Undo with Ctrl+Z for the last 100 steps. Ctrl+S opens the review.
- Drop a file on a file cell.
- The review asks for a reason **only** when a saved value is overwritten, not for first entries. The mockup always asks. Today's rule is right.
- The review warns when a save clears earlier work or locks a choice.
- A press on a heading sorts: up, down, then back to the normal order. The arrow shows only on the sorted column. Headings of columns that can be edited also have a small menu: sort up, sort down, select the whole column. Decided by the user on 2026-12-19, replacing today's press that selects the column.
- One press on a cell with a list opens the list. A drag selects several and opens the list for all of them on release. Decided by the user on 2026-12-19, replacing the double-click.
- Locked cells show a small lock and say why on hover, press or tap. They are skipped when filling, pasting and moving.
- When more columns follow on the right, a soft shadow shows it.
- A small table inside a window stacks on a phone, with each heading beside its value (`data-stack`).

## 8 Status

- The background of a badge is `fill` for every signal. Only the shape and the word are coloured.
- 15px shape, 7px gap, the word. Quiet for Not active, Under way and Done. Badge for Needs action, On hold, Rework and Problem. Solid at most once on a page, and on the job floor.
- Shapes: ring, diamond with a dot, half-filled circle, two bars, turning arrow, octagon with an exclamation mark, circle with a tick.
- Due and late follow the timing table in `README.md`.
- Tags (High, Direct order, Re-order, Rev B) have only an edge. Urgent is `ink` with `surface` text. Normal priority shows nothing.

## 9 Progress

- Bar 8px in signal colours with 2px gaps, and numbers below. Rework also has stripes. Ring with the number inside. Steps with a day under each, vertical on a phone. Operation boxes.

## 10 App frame

- The Workbench, picked by the user on 2026-12-20. It replaces the old sidebar and top bar. Full description: `pages/app-frame.md`.
- Header 46px, menu 236px or 64px as icons, right side 400px, status line 36px.
- **Search** (Ctrl K or the magnifier): one window, 560px, with groups Pages, Orders, Parts, Vendors. The words may come in any order; names that start with the word come first. Arrow keys and Enter open, Esc closes. Ctrl K does nothing while another window is open.
- **Right side button** (`useSideButton`): only on pages that have details. On Part planning it opens the selected part, else the last one, else the first in view.
- **Order picker** (`OrderPick`): the order or model in the header, a list of 360px with search and a foot link such as View all batches. On a phone it sits in the open-pages list and opens from the bottom.

## 11 Tabs

- Line tabs, 42px, with a 2px `accent-ink` line. A count gets a signal only when someone must act (`CountTabs`). Arrow keys move between tabs.
- The switch is for two or three views of the same thing, such as Sheet and Timeline or Comfortable and Compact. Everywhere else the grey switch was replaced in step 5.

## 12 Window

- Header with title, one line of context and close. Body that scrolls. Footer on `sunken` with a summary on the left and buttons on the right, the main one last.
- Dialog 440, 580, 720 or 880px. Drawer 460px from the right, full height.
- Every details drawer has the same head, body and foot (`DetailsDrawer`).
- A question has no close button, only its two answers.
- On a phone dialogs come up from the bottom, up to 92% high, with wide buttons. Drawers fill the screen.
- Follow the dialog rules in `AGENTS.md`.

## 13 Message

- On the page: `fill` with the coloured shape, what happened, then what to do, and at most one or two quiet buttons.
- Pop-up at the bottom centre for 6 seconds, with Undo only where the server can really undo. Errors stay until closed, as today.
- Hint on hover and on keyboard focus. Nothing important lives only in a hint.

## 14 Page header

- Title 20px weight 700, optional back link, status and one line below. One main button at most.
- Key figures only if someone acts on them. Pressing one filters the page.

## 15 Details

- Label over value in one, two or three columns. Copy button on numbers people reuse.
- History by day: who, what, before and after, why.
