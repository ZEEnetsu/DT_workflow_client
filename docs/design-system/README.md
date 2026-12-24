# Denso Workflow design system

The single source for the redesign and re-theme. Any session that builds a redesigned screen works from this folder.

**Status:** being built since 2026-12-20, on the git branch `redesign/workbench`. The user approved the plan for the whole app: foundation first, then one role after the other, with a review by the user after each. Built so far: theme, frame, all shared components (step 5 made them match the mockup to the pixel), Part planning and Developer > Devices. Every other page has the new theme, frame, rows, status signs and line tabs, but still its old layout until its role's step. Next: step 6, PPC

## Files

| File | What it holds |
| --- | --- |
| `README.md` | Rules, foundations, safety rules, screens, decision log |
| `components.md` | Specs of the 15 components |
| `pages/` | One file per page: what must not break, then its approved design |
| `tokens.json` | Approved token values only |
| `baseline.json` | The old theme, for comparison. Never build from it |

## Workflow

Every component and page goes through these steps, one at a time. Pages may be restructured, not only restyled.

1. **Instruction.** The user names the component, page or change.
2. **Mockup.** Build it as a standalone HTML file in `artifacts/redesign/`, with dummy data only. No app code changes.
3. **Review.** The user looks at the file and asks for changes. The same file is updated.
4. **Approved.** The user approves the mockup. Record its tokens, spec and decision here.
5. **Implemented.** Change the app code only when the user then says to. Match the approved mockup exactly.

Approving a mockup is not permission to change code. Wait for the instruction.

Status words: Not started, Mockup, Approved, Implemented.

Mockup files use kebab-case names, such as `artifacts/redesign/sidebar.html`. They take every value from CSS variables named as in `tokens.json`, and show light and dark themes, phone and desktop widths, and the main states. The `artifacts/` folder is not in git, so the specs in this folder must be complete enough to build from without the mockup.

## How to use this in another session

1. Read this file, `components.md`, `tokens.json` and the page's file in `pages/` in full.
2. Build only what is marked **Approved** below, and only when the user says to. Open its mockup too.
3. Use token names, never raw values. If a value is missing, ask the user. Do not invent one.
4. Change looks, layout and structure as the spec shows. Keep server rules, permissions and data behaviour, unless a screen spec says otherwise.
5. Check the result against its spec in light and dark themes, at phone and desktop widths.

## How it is kept

- The user's instruction decides. A proposal stays out of `tokens.json` until the user approves it.
- Each approval updates three things together: the token or spec, its status, and the decision log.
- A changed decision replaces the old value. The log keeps the history.
- Tokens have three layers: `primitive` (raw values), `semantic` (meaning, per theme), `component` (one component's use). Components use semantic tokens, never primitives.

## Safety rules

The redesign must not disturb the working app. These rules apply to every session.

**Before designing a page**

1. Write its list in `pages/`: who uses it, every action, rule, shortcut, link and hidden behaviour. Start from the code, not from memory.
2. Nothing on that list is removed, merged or moved unless the user agrees to that item.

**Before writing redesign code**

3. The user's unfinished work is committed first, when they say so. The redesign goes on its own branch, never straight to the live site.
4. Run all tests before and after. On 2026-12-19 the client had 555 passing tests. The server tests were not run.

**While building**

5. Looks and layout only. Server rules, permissions, saved data, emails and page addresses stay as they are. If a page needs one of them changed, stop and ask.
6. One step at a time: the theme first, then one component, then one page. Each step works on its own and can be undone on its own.
7. Part planning is the first page. The others wait until it is accepted.
8. Excel must not lose a column because the screen did. Today the download reads the visible table.
9. Keep the `data-` markers that the keyboard, Excel, jump links and tests use. If a test fails because the layout moved, check that the behaviour still works before changing the test. Never delete a test to make it pass.

**Before it goes live**

10. Go through the page's list item by item, in light and dark, on a phone and a desktop, with a real account of each role that uses it.
11. Try it on a copy first, not on the live data. Back up before the update, and know how to go back.

## Foundations

| Area | Status |
| --- | --- |
| Status and action system | Approved: below, and `artifacts/redesign/status-system.html` |
| Main theme: Midnight | Approved: `tokens.json`, and `artifacts/redesign/main-theme.html`. It was approved with a dark sidebar. The Workbench shows a light menu, with a dark one to compare. Which one stays is open |
| Accent | Approved: Midnight. `accent` fills the main button, `accent-ink` is for links, focus and selection |
| Text | Approved: IBM Plex Sans, six sizes (12, 13, 14, 16, 20, 26). Chakra Petch only in the logo |
| Fills | Decided: one grey, see below. `fill` and `fill-2` in `tokens.json` |
| Quiet look: space first, then a light tone, then a thin line, never a box in a box | In all mockups, waiting for approval. See "Quiet look" in `components.md` |
| Corners and rows | Approved as shown: soft corners (5, 7, 10px), compact 40px rows. Each person can switch to a spacious view with 54px rows |
| Scrollbars | Slim and blended in, waiting for approval: `pages/app-frame.md` |
| Borders and shadows | Approved: thin lines divide a page. Only things that float have a shadow |
| Motion | Approved: see `components.md` |
| Spacing | No separate scale. Use the sizes in `components.md` |
| Icons | Line icons, 16px, 1.6px stroke, as in the mockups. The icon set is not decided |
| Status words | Not decided. Keep today's words and ask page by page |

### One grey

Decided by the user on 2026-12-19. Colour appears only where it means something.

| What | Background |
| --- | --- |
| Everything filled, at rest: buttons, fields, pickers, cards, chips, avatar, messages, every status | `fill` |
| The same thing with the mouse over it | `fill-2` |
| Selected: a cell, a row, the open order, a chosen option | `selected` or `accent-soft`. Nothing else is light blue |
| Main buttons | `accent`, or the solid signal colour for Approve and final Delete |

- A status never uses a see-through version of its own colour. Only its shape and words are coloured.
- `fill` is a solid colour, not a see-through one. Otherwise it turns into a second grey on a grey area.
- Dark headers and menus keep their own hover tone, because a light grey does not work there.

### Signals

| Signal | Token | Meaning | Look |
| --- | --- | --- | --- |
| Not active | `idle` | Nothing to do yet, or closed on purpose. Also cancelled, withdrawn, deleted | Quiet |
| Needs action | `todo` | Waiting for the person looking at it | Badge |
| Under way | `active` | Moving, or waiting for someone else | Quiet |
| On hold | `hold` | Paused on purpose, can resume | Badge |
| Rework | `rework` | Sent back, being repaired or replaced | Badge |
| Problem | `problem` | Rejected, blocked, short | Badge |
| Done | `done` | Approved, received, finished | Quiet |

- Pick by meaning, not by colour. If none fits, ask.
- A badge is the shape and the word on `fill`. In a sheet most statuses have no background, and only Problem keeps it.
- Never colour alone: always the shape and a word.
- The same part can be Needs action for one role and Under way for another.
- One status in a row, the one that matters now. The rest goes in the drawer.
- The accent means "you can press it" and is never a status.
- Route, part type, team and internal orders get no colour.

### Time

Time is separate from status. Late never replaces the status.

| When | Shows |
| --- | --- |
| More than 3 days left | The date, no colour |
| 1 to 3 days left | "Due in 2 days" or "Due tomorrow", `todo-ink` |
| The due day | "Due today", `todo-ink` |
| 1 or 2 days late | "1 day late", `todo` badge |
| More than 2 days late | "3 days late", `problem` badge. The red is bright on purpose, so it is noticed first |
| Arrived on time | "Received 12 Dec", no colour |
| Arrived late | "Received 12 Dec, 2 days late", no colour |
| Reports about lateness | On time as `done`, late as `problem` |

## Components

**Agenda: as few components as possible.** The app has many near-copies of the same control. The redesign replaces them with 15 shared components. Every session that changes app code follows these rules:

1. **Use one of the 15.** A page never builds its own button, field, dropdown, table, dialog, tab or message.
2. **Add an option, not a component.** If something is missing, add an option to the closest component, and ask the user first. A new component needs the user's approval.
3. **Remove the copies.** When a component is built, move every use listed under "Replaces" to it and delete the old code and styles in the same change. Old and new must not live side by side.
4. **Same part inside, same code.** The popup, the calendar, the label with hint and error, and the close button are each written once and shared.
5. **Page-only pieces stay with the page.** The machine timeline, the operation boxes, the Director's charts, the assembly grid and the job floor blocks are used once, so they are designed with their pages. They still use these components and tokens inside.

Status of all 15: **Implemented** 2026-12-20 (design approved 2026-12-19), waiting for the user's review. Specs: `components.md`. Mockup: `artifacts/redesign/components.html`.

The code is in `client/src/shared/ui/`, with the styles in `styles/ui.css` and `styles/controls.css`. `Dropdown`, `Filters`, `ActionMenu` and `PdfViewer` are in `client/src/shared/components/`. Every window in the app already uses them.

These older copies are still there and go when their page is rebuilt:

- `MachineSwitcher` in Machine planning has its own popup. `BatchPicker`, `ModelPicker` and `StdOrderPicker` use the shared `OrderPick` since step 5.
- Pages not rebuilt yet still use `StatCard`, `PageHeading`, `ListHeader` or `ScrollableTable`. `client/src/app/old-parts.test.ts` lists them by step and fails when a rebuilt page uses one again.
- `MachineJobDrawer` and `InspectionDrawer` have their own layout.
- `OfflineField` in `StdOfflineEdit.tsx` uses the plain browser date field.
- The larger upload area comes with Design control.
- The job floor still has text below 12px.

| # | Component | Options it covers | Replaces in `client/src` |
| --- | --- | --- | --- |
| 1 | Button | Main, plain, quiet, approve, rework, reject; with icon, icon only, with menu; busy, saved, disabled; four sizes | `button-*` and `icon-button` recipes, `SaveButton`, `RowButton`, `PartOpenButton`, `q-touch`, `q-step-btn`, `asm-cell-btn`, `mp-btn`, `sf-btn` |
| 2 | Field | Text, number, price, notes, search, quantity with minus and plus, date, time, password; hint, error, locked | `Field`, `FieldError`, `fieldClass`, `SearchBox`, the six other search inputs, `NumberField`, `TimeField`, `Stepper`, `Qty`, plain browser date and time inputs |
| 3 | Picker | One choice, many choices, with search, with groups; orders, models, machines, vendors, machinists | Plain browser `select` (30), `DropdownMenu`, `BatchPicker`, `ModelPicker`, `MachineSwitcher`, `OrderSwitcher`, `StdOrderPicker`, vendor search in `StdDirectDialog` |
| 4 | Choice | Checkbox, radio, switch, choice cards | Plain checkboxes and radios, `ThemeSwitch`, `SoundSwitch`, `SkillChips`, `AccountTicks` |
| 5 | Menu | Row actions, account menu, button menu | `ActionMenu`, `AccountMenu`, `RowActions`, `sf-menu` |
| 6 | File | Upload area, file row, sheet cell, photos, viewer | `InlineFileCell`, `FileSlot`, `AttachmentButton`, `PartPreview`, `FilePreviewDialog`, `PdfViewer`, `PhotoThumb`, `DrawingVersions` |
| 7 | Sheet | Toolbar, search, filter, sort, groups, tick rows, edit in cell, save bar with review, page numbers, loading, empty | Tables in 32 files, `ScrollableTable`, `ListHeader`, `SheetCell`, `SheetHeader`, `SheetSaveActions`, `SaveSheetDialog`, `FiltersButton`, `FilterChips`, `Pagination`, `DownloadSheetButton` |
| 8 | Status | Seven signals, due and late, tags, counts | `StatusBadge`, `PriorityBadge`, `DueChip`, `DelayBadge`, `StdDelayBadge`, `DueDay`, `DirectOrderBadge`, `ReorderBadge`, `RevBadge`, `ModeBadge`, every `*-chip` and `*-pill` recipe |
| 9 | Progress | Bar, ring, steps, operations | `ProgressRail`, `PieceBar`, `PieceStack`, `OkRing`, `KitStack`, `StepChip`, `PlanStrip`, `OpStrip`, `RatingGauge` |
| 10 | App frame | The Workbench: menu open or as icons, header with open pages, right side, status line, notifications, account | Shell in `App.tsx`, `PpcNav`, `DeveloperNav`, `NotificationBell` |
| 11 | Tabs | Page tabs with counts, view switch | 17 separate tab lists, both `QueueTabs`, `ViewTabs`, `DensityToggle` |
| 12 | Window | Dialog, side drawer, confirm | 47 dialogs built on `dialogClass`, `Drawer`, every `Confirm*` dialog, `FloorDialog` |
| 13 | Message | Page message, pop-up with undo, hover hint, empty, loading | `PersistentMessage`, the toasts in `App.tsx`, `MachinePlanning` and `ShopFloorApp`, `ModeNotice`, `PauseBanner`, all `*-empty` recipes, loading blocks |
| 14 | Page header | Title, back, status, one main button, key figures | `PageHeading`, `StatCard` |
| 15 | Details | Label and value lists, vendor and person, history | `Section`, `Detail`, `Identity`, `PersonCard`, `HistoryTimeline`, `PartHistory`, `RecordHistory`, `SheetHistoryPanel` |

## Screens

The user approved on 2026-12-20 that every page is restructured **without a mockup first**. Before a page is built, its must-not-break list is written in `pages/`.

Older mockups are in **`artifacts/redesign/workbench.html`**, the one file with the picked frame.

- **App frame:** `pages/app-frame.md`, status **Implemented**, waiting for the user's review. Mockup in `artifacts/redesign/workbench.html`. `app-frames.html` stays as the record of all four frames and gets no new pages.
- **Director's Overview:** `pages/director-overview.md`, status **Approved**, in `artifacts/redesign/workbench.html`.
- **Machine planning:** `pages/machine-planning.md`, status **Approved**, in `artifacts/redesign/workbench.html`.
- **Part planning:** `pages/part-planning.md`, status **Implemented**, waiting for the user's review. Mockup in `artifacts/redesign/part-planning.html`, with the old frame around it.
- **Director's Employees:** `pages/director-employees.md`, status **Implemented**, waiting for the user's review. No mockup (approved 2026-12-20). PPC's Machinists (`pages/ppc-directory.md`) now sets skills only.
- **Get quotation, PPC and Purchase STD:** `pages/quotations.md` and `pages/std-quotations.md`, status **Implemented**, waiting for the user's review. One Vendors checklist and one Quotes cell per part; prices (and STD off-system RFQs) are recorded in the part's details. The STD page moved to the new look ahead of the Purchase step; its Purchase links above the sheet wait for that step.
- **Design control (Designer):** `pages/designer.md`, status **Implemented**, waiting for the user's review. No mockup. Tabs with counts, ⋯ for history, template and samples; Request revision, Withdraw request and Delete from an order are in the part's details; files upload in their cells with motion. The Electrical STD sheet waits for its own turn.
- **Sign in:** `pages/login.md`, status **Implemented**, waiting for the user's review. No mockup (approved in chat on 2026-12-24 from two reference pictures). A card with an inset hero in the accent's blue ramp (`#8cc3fc`, the same in both themes) and a quiet form: filled fields, a raised accent button, empty-field and Caps Lock notes under the fields.
- **Electrical Head STD sheet:** `pages/std-electrical.md`, status **Implemented**, waiting for the user's review. No mockup. Tabs with counts (All, To approve, To route, With Purchase, Delayed, Done), ⋯ for Upload STD list, Numbered list and Sheet history, Add part as the main button, a ⋮ menu per row, part details on the right, and the import review in a window. Excel unchanged.
- **PO register and RFQ register (PPC, Director, Purchase):** `pages/vendor-registers.md`, status **Implemented**, waiting for the user's review. No mockup. One row per PO or RFQ, details beside the sheet. PPC asks the Director to cancel MFG work; Purchase cancels STD work itself. The Director's STD orders page is gone.

Each page file records: who uses it, the main job, what must not break, what moves or is removed, then layout, states and mockup file.

| Area | Screens |
| --- | --- |
| Shell | App frame, login, notifications |
| Director | Overview (new), projects, project detail, part journey, PO register, RFQ register, vendors, machines, revisions, employees |
| Designer | Part sheet |
| Electrical | STD import |
| Purchase | Main, quotations, orders, receiving, vendors, minor purchase |
| PPC | Planning sheet, operations, machines, quotations, orders, receiving, machining, quality returns, vendors, machinists |
| Quality | Inspection sheet |
| Assembly | Assembly |
| Shared | All batches |
| Shop floor | Job floor touch screen |
| Developer | Devices, accounts, matrix, settings, security log |

## Removed clutter

Every item that is cut is listed here with the place it was removed from, so it is not added back.

- **Every page:** the small capitals line above the title. The menu and header show it.
- **Part planning:** the four number cards (tabs with counts now), the Open column (press the part's name), the Assembly column (group row, or beside the number when sorted), the Quality column (second line in Current status), and "Replaced 0 times".

## Starting point

Measured in `client/src` on 2026-12-19, before any change:

- 33 different pixel font sizes. Of 827 uses, 411 are below 12px.
- 774 shared class recipes in `classes.ts`.
- Corner sizes are mixed: five common steps plus one-off values.
- In the light theme, muted text on white has a contrast of 3.35:1. Small text needs 4.5:1. Warning, danger and neutral badges are also below 4.5:1. The dark theme passes on every pair checked.
- Machine planning and the shop floor have their own stylesheets and extra colours.

## Decision log

| Date | Decision |
| --- | --- |
| 2026-12-19 | Redesign and re-theme the whole app, and cut the clutter. Design only in this session, no app code. Keep tokens and the design system up to date alongside, so other sessions can build the exact result. |
| 2026-12-19 | Every component and page is redesigned and may be restructured. Each one is first an HTML mockup with dummy data in `artifacts/redesign/`. App code changes only after the user approves the mockup and says to implement it. |
| 2026-12-19 | Under way, including a running machine, is a green-leaning teal. Green stays for finished or approved. |
| 2026-12-19 | Late is an amber warning for 1 or 2 days and turns red after 2 days. |
| 2026-12-19 | Merged status words are not decided. Keep today's words when building, and ask the user page by page. |
| 2026-12-19 | The accent blue is not decided. It is replaced when the base theme is locked, so every accent use must read the accent tokens. |
| 2026-12-19 | Midnight with a dark sidebar is the theme, in light and dark. This replaces the open question about the accent blue. Approved together with the status system and all 15 components, with soft corners, compact rows and IBM Plex Sans as shown in the mockup. |
| 2026-12-19 | "Due in 3 days" is already amber, as on the status page. The component mockup started at 2 days and was corrected. |
| 2026-12-19 | The redesign must not disturb the current workflow. The safety rules above apply, and Part planning is the first page. |
| 2026-12-19 | Part planning: Delivery due, Received on and Delay stay three columns, and Qty per machine must be in the sheet. |
| 2026-12-19 | Sheet, everywhere: a press on a heading sorts and a small heading menu selects the column. One press on a cell opens its list, and dragging still selects several. |
| 2026-12-19 | Keep the number of components as low as possible. The first list of 39 is merged into 15 shared components, and near-copies are deleted when each one is built. See the agenda under Components. |
| 2026-12-19 | The first app frame was not good enough and the components felt boxy. Four different frames were made, and every mockup got a quieter look with fewer boxes. |
| 2026-12-19 | Everything filled uses one single grey, just below the hover grey. A status uses that same grey as its background, and only its shape and words are coloured. This replaces the seven status tints. `status-system.html` and `main-theme.html` still show the old tints. |
| 2026-12-20 | The app frame is the Workbench. It replaces the old sidebar and top bar. The menu opens to show every page under its heading, account and settings are in the header, and Light and Dark are at the bottom of the menu. |
| 2026-12-20 | The avatar menu has a switch between compact and spacious view. Compact is the normal one. |
| 2026-12-20 | The right side can always be opened again, with a button in the header or by pressing a part's name. |
| 2026-12-20 | Scrollbars are slim and blend in, without a track. |
| 2026-12-20 | The red of Problem is brighter, so late work is noticed sooner. Light: words `#cc0a22`, solid `#d3222f`. Dark: words `#ff8a82`, solid `#ff6f68`. The background stays the one grey, and 1 or 2 days late stays amber. |
| 2026-12-20 | The Director starts on one Overview page with interactive charts: orders against the plan, where days are lost, vendors, machines and quality. No money for now. |
| 2026-12-20 | The Overview shows only two charts for now: orders against the plan, and progress over time. Under them are the things that need the Director and the parts due next week. The other four charts are parked in `pages/director-overview.md`. |
| 2026-12-20 | Machine planning keeps every function of today's page. Its visual parts are rebuilt in the new theme, and everything else uses the shared components. |
| 2026-12-20 | The redesign is built in the app now, on the branch `redesign/workbench`. One commit for each step, nothing pushed and nothing on the live site until the user says so. |
| 2026-12-20 | Foundation first, then role by role: PPC, Director, Designer and Electrical, Purchase, Quality and Assembly, Developer and shared pages, job floor and login. The user reviews after each. |
| 2026-12-20 | Every page is restructured. No mockups first, the user reviews the real page. |
| 2026-12-20 | Menu and header are midnight (navy) in the light theme too. |
| 2026-12-20 | Open pages stay as tabs, one page shows at a time, and the order in the header applies to all tabs. Two pages side by side and tabs with different orders are not in this build. |
| 2026-12-20 | The right side is closed at first. A press on a part's name opens it, then it follows the selected row. |
| 2026-12-20 | The Director's Overview is the only new page. No "Today" page for PPC and Quality. |
| 2026-12-20 | Today's status words stay. "Delayed" is not renamed to "Ordered". |
| 2026-12-20 | All shared components are finished and used across the app before the next pages are rebuilt, after the user asked about the other components. |
| 2026-12-20 | Cancel, Back and Keep in a window are plain grey buttons, as in `components.html`. `components.md` said quiet and was corrected. |
| 2026-12-21 | The app must look exactly like `workbench.html` and `components.html`. Each step is measured side by side with the mockup at the same window size. |
| 2026-12-21 | Pages are rebuilt role by role, with a review after each: 6 PPC, 7 Director, 8 Designer and Electrical, 9 Purchase, 10 Quality and Assembly, 11 Developer and shared, 12 job floor and login. |
| 2026-12-21 | PPC Purchase orders becomes one sheet like Part planning, with tabs To send, Sent, All. |
| 2026-12-21 | Search in the header (Ctrl K) finds pages, orders, parts of the open order and vendors where the role may read them, from data the page already loads. No server change. |
| 2026-12-21 | Line tabs with counts replace the grey switch on every page. The switch stays only for two or three views of the same thing, such as Sheet and Timeline. |
| 2026-12-21 | Every icon in the app comes from the mockup's icon set (user, after approving step 5). `shared/ui/icons.tsx` holds 93 icons in place of 157 from `lucide-react`; a test keeps `lucide-react` out. The package itself is removed in the clean-up at the end. |
| 2026-12-21 | Excel stays as it was: step 5 changed no column or value. Where the screen text changed, `data-export-value` keeps the old text, such as "THIS DEVICE" and the assembly rows. |
| 2026-12-21 | One employee directory on the Director's panel records every person. Machinists are employees with the role Machinist; PPC sets only their skills. Each staff login belongs to one employee, uses the EMP Id as its login ID and takes its name, email and one role from the record; the Developer creates and links logins. Developer accounts and the Job floor screen stay outside the directory. The Employees and Machinists Excel columns change on purpose. |
| 2026-12-21 | Get quotation, on PPC and Purchase STD: up to five vendors are ticked in one Vendors cell (a checklist; vendors who had the RFQ stay), the winner is chosen from the priced vendors, and each vendor's price and optional delivery date are recorded and saved in the part's details on the right. STD off-system RFQs are recorded there too, and for several parts at once from ⋯. The STD page takes the new look now. Excel: the five "Vendor n" columns become Vendors and Quotes on purpose; every other column keeps its name. |
| 2026-12-21 | Design control (Designer) on the shared sheet: tabs All parts, Needs drawing, Has drawing and At Director replace the number cards; sheet history, the MFG template and the sample workbooks move into ⋯. Everything that goes to the Director (Request revision, Withdraw request, Delete from an order) is in the part's details on the right; a locked Drawing cell only says "Locked · details" or "Rev n at Director" and opens them. Files stay in the cells: a drop target lights up, a chosen file waits with "Uploads on Save", and during Save each file shows waiting, uploading, stored or not stored, in its cell and in the save window. The workbook import review opens as a window. Excel keeps every column. |
| 2026-12-21 | History reads as a structured timeline everywhere it is shown (part details, Sheet history, record histories): one entry per save with who, role, time and reason, and one row per field tagged Added, Changed or Cleared. Design control's header keeps only Search, Filter, ⋯ and Add part; uploading the MFG list and every download (this sheet, template, samples) move into grouped ⋯ items. Request revision shows each file as current → new. Excel keeps every column. |
| 2026-12-22 | Menu and header: white-grey (#e9ecf0) with dark text in light, black in dark; the page and the open tab stay on the surface colour. The accent stays indigo. The shop-floor bar keeps its navy. |
| 2026-12-22 | Account menu regrouped (head, Working as, Preferences with Theme and Rows, Log out); Switch account removed; Light/Dark moved into it and the bottom of the side menu shows an India-time clock. Purchase Major in the new look: no page buttons or sender line, Main sheet / Purchase orders / Receiving with tabs and counts, Search, Filter, ⋯ and their main button; Receiving records arrivals and due dates in small windows. Excel keeps every column. |
| 2026-12-22 | Electrical Head STD sheet in the new look: tabs by what the Head does next, ⋯ with Upload STD list, Numbered list and Sheet history, Add part as the main button, Edit and Delete in each row's ⋮ menu and in the part details on the right, long text wraps (never cut), the STD list import reviewed in a window. Screen headings in sentence case; Excel keeps its old column names and rows. |
| 2026-12-24 | One message style: the outcome of an action (saved, sent, failed) shows only in the pop-up at the bottom of the window, up to three at a time; good news leaves after six seconds, a problem stays until closed. The bars on top of pages are gone with `PersistentMessage`. Problems inside a window stay next to its fields, and a page that could not load says so in its place with Try again. |
| 2026-12-24 | Every new purchase order needs a unit price, on PPC and Purchase STD: recorded on Get quotation (an RFQ quote or a direct order's agreed price) or typed in the Direct order window. "Send without prices" and the STD PO review's price box are gone; the server refuses an unpriced PO. A part waiting for its price says so where its PO would go: PPC Purchase orders shows "Add unit price" in the Unit price column, Purchase Major shows "Unit price needed" / "Add unit price", both leading to Get quotation. A PO already sent without prices can still get its price recorded. This replaces "Direct price optional" of 2026-10-22. |
| 2026-12-24 | Purchase Major names an STD part by its Model no. everywhere (Description · Part no. under it) and lists parts in Model no. order; the Part column chooser is gone. STD vendor emails name no assembly and no machine model. Excel keeps its columns. |
| 2026-12-24 | Design control: the Preview column is wide enough for the picture and its Replace button, and a file's Replace and Delete are always-visible icon buttons on the one grey (they were muted and the picture's Replace hid under Part name). |
| 2026-12-24 | Account menu head: under the name only the role, "Director" or "Director as {role}" while working as another role (other logins: their roles); the "Director · Working as …" chips line is gone. The Director's role list stays as it was. The Electrical Head STD sheet keeps its separate Part no., Description and Model no. columns, in Part no. order: they are edited in their cells, which one merged Part cell would lose (user: "leave it"). |
| 2026-12-24 | Sign in rebuilt: one card with an inset hero (the accent's blue ramp from `#09152c` to `#8cc3fc`, the same in light and dark) and the form on the right; the light theme keeps the navy `accent` button. New values for this page only: card radius 20px and a display size for the hero headline (`component.login` in `tokens.json`). Empty fields are named under themselves instead of the browser bubble. |
| 2026-12-24 | PPC direct orders: the unit price is optional again (user). The Direct order window marks it optional and its confirm step names the parts without one ("The PO shows “—” for its price and no order total"); Get quotation's agreed price field says the same; the PO review says which parts go unpriced. The server sends such a PO with "—" and no total. An RFQ winner still needs its quoted price, and Purchase STD still needs a price on every PO. This reverses the PPC half of the earlier 2026-12-24 row. |
