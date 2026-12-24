# App frame: the Workbench

The menu, header and page area around every page. The current app was read on 2026-12-20: `app/App.tsx`, `app/ppc-nav.tsx`, `app/developer-nav.tsx`, `features/auth/AccountMenu.tsx`, `features/notifications/NotificationBell.tsx`.

**Status:** Implemented on 2026-12-20 on the branch `redesign/workbench`, waiting for the user's review. Code: `client/src/app/frame/`, `client/src/shared/frame/`, `client/src/shared/ui/SidePanel.tsx` and `client/src/styles/frame.css`.

**Different from the mockup, decided by the user on 2026-12-20:**

- Menu and header are midnight in the light theme too.
- The right side shows details only. A second page beside the first, and tabs with different orders, are not built.
- The right side is closed at first on every page.
- No "Today" page.

## Must keep

### Menu
- [ ] Each person sees only the pages they have permission for. PPC pages are grouped as Plan, Source, Receive, Quality and Directory.
- [ ] All other menus: Developer, Designer, Electrical Head, Purchase / STD, Purchase Minor, STD orders, Director, Revisions, Vendors, Employees, Machines, Quality, Assembly. Page addresses stay.
- [ ] Counts beside the pages. Vendor - Receiving is red when something is overdue. Quality returns counts every active machine.
- [ ] A vendor profile marks Vendors as the current page. Director is not marked on its directory pages.
- [ ] The logo leads to the person's first page.

### Header
- [ ] Choosing the order, model or STD order. It is not offered on pages that cover every machine: Quality returns, Machine planning and All batches.
- [ ] Notifications only for the roles that get them, with "Needs attention", "Updates", mark all as read, and the hint to add a reminder email. Opening one switches to its order and goes to its page.
- [ ] New notifications within 30 seconds, also in the background, with the sound and the text for screen readers.

### Account menu
- [ ] Name and login. Switch role for a Director only, with a question when changes are not saved, and not while an email is being sent.
- [ ] Reminder email with "Daily summary at 09:00", only for the roles that get notifications. Saving it empty stops the emails.
- [ ] Notification sound for this person on this device. Switching it on plays it once.
- [ ] Log out, with the message when that fails. (Switch account was removed on 2026-12-22.)

### Other
- [ ] Light or dark is remembered on the device.
- [ ] Purchase Minor has no menu, only a header, so light and dark must stay reachable there (they are in the account menu since 2026-12-22).
- [ ] The job floor screen, login, the device request and the legal pages have no frame.
- [ ] Changing page or order starts at the top of the page.

## Decided by the user, 2026-12-20

- The frame is the **Workbench**.
- A menu that opens and shows every page under its heading, for example Receive with Vendor - Receiving and In-house - Receiving.
- Avatar, account menu and settings are in the **header**. Light and Dark are at the **bottom of the menu**.
- The avatar menu has a **switch between compact and spacious view**.
- After the right side is closed there must be **a way to open it again**.
- Scrollbars are **slim and blend in**.

## Layout

| Part | Size | Content |
| --- | --- | --- |
| Header | 46px, phone 52px | Menu button, logo, order, open pages, right side button, search, notifications, avatar |
| Menu, open | 236px | Today, then every page under its heading. Rows 33px. Light and Dark at the bottom |
| Menu, icons | 64px | One icon with a word for each group. A group with one page opens it, the others show a list |
| Page | The rest | `surface`, 14px corner at the top left |
| Right side | 400px, 360px on screens below 1440px, from 320px | Part details or a second page |
| Status line | 36px | Number of parts, page numbers and the time of the last update. With unsaved changes it turns `fill` and holds Undo, Discard, and Review and save |

Menu and header lie on `page`, without lines. The current page in the menu is `surface` with `ink` and weight 600. Only the open page tab joins the page area. A switch above the mockup shows menu and header in dark Midnight, to compare.

### Widths of the window

| Width | Menu | Right side |
| --- | --- | --- |
| From 1280px | Open on the first visit | Beside the page |
| 1001 to 1279px | Icons on the first visit | Beside the page |
| 641 to 1000px | Icons. The menu button opens the full menu over the page | Part details open as a drawer |
| Up to 640px | Hidden. The menu button opens it over the page | Part details open as a drawer. Open pages are a list |

When the menu lies over the page: 280px wide at most, rows 44px, the page behind is dimmed, and Esc or a press outside closes it.

## Behaviour

- **Menu button:** switches between the whole menu and icons. The hint says what will happen.
- **Search** in the header, Ctrl K: pages of the menu, orders, the parts of the open order and vendors, only where the role may read them, and only from what the app already loads. Built 2026-12-21.
- **Right side button** in the header, beside search: "Show part details" or "Hide part details". It brings back what was open last, also a second page. It is hidden on pages without parts.
- A press on a **part name** opens the right side too. The sheet stays where it was.
- **Part details** follow the selected row. On Purchase orders they follow the open PO.
- **Pages with their own details.** Machine planning shows the job, and the Director's Overview shows the parts behind a chart. There the right side is closed at first, a press on a row or chart opens it, and each page remembers it. The button says what it opens, such as "Show job details". Without room beside the page the same content opens as a drawer. New pages use this and don't build their own side panel.
- **Second page:** "Open on the right" on every menu entry, then swap left and right, choose another page, or go back to part details.
- **Divider:** drag, arrow keys, or double-click for the normal width.
- **Open pages:** one tab for each page, with the order number when several orders are open. An amber dot means changes not saved. Closing such a tab asks first.
- **Avatar menu:** name and role, Compact view, Notification sound, Reminder email, Switch role, Switch account, Log out. (Regrouped on 2026-12-22, see below.)

### Compact and spacious view

On means compact, and compact is the normal view. The switch changes space only, never text size or content.

| | Compact | Spacious |
| --- | --- | --- |
| Sheet row | 40px | 54px |
| Sheet heading | 36px | 48px |
| Assembly row | 46px | 60px |
| Menu row | 33px | 40px |
| Status line | 36px | 44px |
| Rows on a 1366 x 768 screen | 12 | 9 |

### Scrollbars

A thin line in the page's own grey, without a track or arrows. Its colour is `ink` at 14% at rest, 24% when the mouse is over the area, and 42% when it is on the line. The area is 10px wide and the line 4px, or 6px under the mouse, so it is still easy to catch. In a sheet it starts below the headings and after the Part column.

## To settle before building

- **Light or dark menu.** The theme was approved with a dark sidebar. The Workbench shows a light menu first.
- **Open pages and the second page are new behaviour, not only a new look.** Today the app holds one chosen order and one page at a time. Two pages side by side, or tabs with different orders, need each page to know its own order, and the shortcuts must work only in the page in use. Ask the user whether this comes with the first build or later.
- Menu open or icons, and compact or spacious, should be remembered for each person on the device, like the sound. The mockup does not remember them.
- The menus for Designer, Electrical Head, Purchase, Purchase Minor, Assembly and Developer are not in the mockup yet. It shows PPC, Director and Quality.
- Whether the new "Today" page stays for PPC and Quality. The Director has the Overview instead.
- The order in the header has no effect on the Overview and Machine planning, because both cover all orders. The app hides it on Machine planning today.

## Checked

In Chrome with dummy data, light and dark, from 390px to 1920px: no page overflow and no weak contrast. The menu, light and dark, the view switch, the right side, the divider, open pages, unsaved changes and the keyboard work.

## Decided by the user, 2026-12-22

- **Account menu as a grouped panel.** Head: avatar in the role colour, the name, and one line under it with the role: "Director", or "Director as Purchase Major" while the Director works as another role; other logins their roles ("PPC", "Quality and Assembly"). No role chips and no login ID line since 2026-12-24 (the login ID is the head's tooltip). **Working as** (Director only): the current role, then a radio list of the roles. **Preferences:** Reminder email, Notification sound, **Theme Light / Dark**, **Rows Compact / Spacious**. Then **Log out** in red.
- **Switch account is removed.** Log out leads to the same sign-in.
- **Light and Dark move into the account menu.** The bottom of the side menu shows a **clock** instead (`app/frame/FrameClock.tsx`). Made slim the same day at the user's request ("Rolling digits + bar"): one row, no box, "2:05 pm · Tue 22 Dec" with IST at the right, and a 2px hairline under it that fills across the minute in the accent colour. A digit that changes rolls up into its slot; the colon blinks softly. With the menu as icons: the time and a short bar. Transform and opacity only; with reduced motion nothing moves and the bar is hidden. The bar is moved to the real second when it starts (the phone drawer opens later than the clock is made), and the time refreshes when the tab comes back.
