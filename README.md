# Denso Tech workflow prototype

Frontend-only Designer and PPC workspaces for a custom machine manufacturer. The prototype uses React, TypeScript, Tailwind CSS, Vite, and browser storage. Its UI uses Manrope and a light-gray, near-black, and cobalt palette.

## Run locally

```bash
pnpm install
pnpm dev
```

Open the URL printed by Vite. The app starts at `/designer`; `/ppc`, `/ppc/vendors`, and `/ppc/vendors/:code` are also available. Run `pnpm test` for workflow tests and `pnpm build` for the production bundle.

## Try the workflow

1. Use the searchable machine menu in the top bar to switch among four machines marked **Active** or **Completed**. The sidebar button collapses or expands navigation. Designer and PPC parts are grouped by assembly, with part numbers in `machine-assembly-part` format, such as `5069-001-001`.
2. In Designer, switch between MFG, STD, and the assembly-grouped Merged list. Edit a row with a reason; the history shows old and new values. For MFG rows, use **Upload PDF** and **Upload STEP** directly in the table, add a reason, and save. The controls then show **View PDF** or **View STEP**, with a replacement option. STEP viewing shows a source-text preview and download; 3D geometry needs CAD software.
3. MFG parts with a drawing appear in PPC for the selected machine. Open a row and save an **In-house** or **Vendor** route with a reason.
4. For **In-house**, enter raw-material details and update its status. Mechanist assignment unlocks when material is **Received**.
5. For **Vendor**, select up to five vendors and save the row. Use **Simulate RFQ**, enter quotations, select a winning quote, save the row, then use **Simulate order email**. Open email history on the part or vendor profile to inspect the recorded messages.

The Excel upload control records the chosen filename for the current machine and adds three prepared sample rows; it does **not** read workbook contents. PDF and STEP files chosen for a part are saved in the browser's IndexedDB and can be reopened after refresh. Part records, machine selection, actions, and edit history use local storage. Existing version 1 browser data is migrated on load, retaining its part IDs, files, and history. **Reset local data** in the top bar restores the starting state and removes locally attached files.

This prototype has no backend, login, stock ledger, real email delivery, Cloudinary or Google Drive integration. Director, Admin, Mechanist, Quality, Assembly, and Electrical are navigation placeholders only. Browser storage is local to the current browser profile and origin; clearing site data removes local changes.

## Source layout and styling

```text
src/
  app/                 app shell, routes, route tests
  features/designer/   Designer list, row editing, file controls
  features/ppc/        production planning and vendor screens
  shared/components/   shared tables, cards, machine picker
  shared/styles/       reusable Tailwind utility class recipes
  domain/              part types, grouping, workflow rules, tests
  data/                local sample data
  state/               React state and persistence orchestration
  lib/                 browser file and state storage
  styles/index.css     Tailwind entry, theme tokens, animation keyframes
  main.tsx             application entry
```

Components render Tailwind utilities from `src/shared/styles/classes.ts`; there are no component selectors or `@apply` rules. `src/styles/index.css` contains only the Tailwind import, light and dark theme tokens, and particle keyframes. The theme toggle stores the selected mode in browser storage without changing part audit history.
