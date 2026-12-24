# Sign in: what must not break

The page at `/login` that every staff account sees before the workspace opens. Read from the code on 2026-12-24, before the rebuild.

Code: `features/auth/Login.tsx`, styles in `styles/login.css`, tokens `--login-*` in `styles/index.css`. The device check and forced password change use `AuthCard.tsx` on the same backdrop; the Terms and Privacy pages use the backdrop too.

## Who and why
- Every staff login, on any device the Developer approved. Logins are made by the Developer; the login ID is the employee's EMP Id.
- **Main job:** sign in with Employee ID and password, then open the person's first workspace.

## Must not break
- [ ] Signed in already: goes straight to the first workspace.
- [ ] Fields: Employee ID (`autocomplete="username"`, placeholder "e.g. EMP-014") and Password (`#login-password`, named by "Password" only, `autocomplete="current-password"`). Neither is spell-checked or auto-capitalised.
- [ ] The eye shows and hides the password without sending the form; the password is hidden again on every send.
- [ ] A refused sign-in shows the server's words in a message above the button (`role="alert"`). A device that lost its approval hands over to the device check.
- [ ] `?switch` shows "Switch account"; `?signed-out` shows "You have signed out successfully."
- [ ] Links to the Terms of Service and Privacy Policy.

## Design (approved 2026-12-24, implemented)
- One card (`--login-radius` 20px, 10px inset) on `--login-backdrop` with two soft glows. Desktop: two equal columns, at least 660px tall. Below 1024px the hero becomes a short banner on top.
- **Hero**, the same in both themes: `--login-sky-night` base, a `--login-sky` glow fading through `--login-sky-ink` and `--login-sky-navy`, a `--login-sky-deep` blob top left, a light haze on desktop, a dark fade at the bottom behind the words, and a still film grain over all of it (grey noise, overlay blend, `--login-grain` .34; under the words, so text stays sharp). Brand lockup top left. Bottom left: a glass pill (D P Q A initials, "Every team, one workflow"), "Every part has a history." at `--login-display`, weight 500, and one line of text. Pill and text show from 1024px.
- **Form**, on theme tokens: chevron (desktop), "Welcome back" (26px, 600), one muted line, fields filled with `fill`, no border, 44px (`touch`), focus `accent-ink` border and `--ring`. Main button full width, 44px, `accent` with a top shine and `--login-cta-glow`. Under it: "No login yet? Ask your Developer for one." At the bottom: "One workspace for" and DESIGN PURCHASE PPC QUALITY ASSEMBLY, then the legal line.
- **Checks near the field:** an empty field says so under itself (`aria-invalid`, `aria-describedby`) and gets the focus; nothing is sent. "Caps Lock is on." shows under the password while typing.
- **Motion:** the card rises, the form rows follow 40ms apart, the glow drifts in an 18s loop. Transform and opacity only; none with reduced motion.
- Removed: the grid lines, rings and 3D object in the hero, the "DENSO TECH / ACCESS" and WORKSPACE labels, the field icons, the arrow in the button, and the line "Your workspace and permissions are assigned to your account."
