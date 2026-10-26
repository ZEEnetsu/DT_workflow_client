import { tw } from "../shared/styles/classes";
import { batchLine } from '../domain/batches'
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  Link,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
} from "react-router";
import {
  BadgeCheck,
  Boxes,
  Building2,
  ChevronRight,
  Factory,
  Layers3,
  LayoutGrid,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Route as RouteIcon,
  ShieldCheck,
  Sun,
  Wrench,
  X,
} from "lucide-react";
import { DirectorPage } from "../features/director/Director";
import { PartJourneyPage } from "../features/director/PartJourney";
import { DirectorVendorsPage } from '../features/director/Vendors';
import { MachinistsPage } from '../features/ppc/Machinists';
import { DesignerPage } from "../features/designer/Designer";
import { PpcPage } from "../features/ppc/Ppc";
import { ReceivingPage } from "../features/ppc/Receiving";
import { MachiningPage } from "../features/ppc/Machining";
import { QuotationPage } from "../features/ppc/Quotations";
import { OrderPage } from "../features/ppc/Orders";
import { QualityReturnsPage } from "../features/ppc/QualityReturns";
import { VendorDetailPage, VendorListPage } from "../features/ppc/Vendors";
import { LoginPage } from "../features/auth/Login";
import { LegalPage } from "../features/auth/Legal";
import { AccountMenu } from "../features/auth/AccountMenu";
import { NotificationBell } from "../features/notifications/NotificationBell";
import { MigrationPage } from "../features/setup/Migration";
import { QualityPage } from "../features/quality/QualityPage";
import { AssemblyPage } from "../features/assembly/AssemblyPage";
import { AllBatchesPage } from "../features/batches/AllBatchesPage";
import { istToday } from "../domain/days";
import { ppcNavCounts } from "../domain/ppc-stages";
import { useAuth, type Role } from "../state/auth";
import { MachinePicker } from "../shared/components/MachinePicker";
import { BrandLockup } from "../shared/components/Brand";
import { useScrollEdges } from "../shared/components/useScrollEdges";
import { useDemo } from "../state/store";
import { PpcNav, ppcPageOf } from "./ppc-nav";

const blankRoles: { role: Role; label: string }[] = [
  { role: 'admin', label: 'Admin' }, { role: 'mechanist', label: 'Mechanist' }, { role: 'electrical', label: 'Electrical' },
];
const themeKey = "denso-tech-color-mode";
type Theme = "light" | "dark";

function savedTheme(): Theme {
  try {
    return window.localStorage.getItem(themeKey) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

/** Light/dark switch: the knob slides and the sun and moon swap inside it. */
function ThemeSwitch({
  theme,
  onToggle,
  className = "",
}: {
  theme: Theme;
  onToggle: (origin: HTMLElement) => void;
  className?: string;
}) {
  const dark = theme === "dark";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      title={`Switch to ${dark ? "light" : "dark"} mode`}
      className={`${tw("theme-toggle")} ${className}`}
      onClick={(event) => onToggle(event.currentTarget)}
    >
      <span className={tw("theme-label")}>Dark mode</span>
      <span className={tw("theme-track")} data-on={dark} aria-hidden="true">
        <span className={tw("theme-knob")}>
          <Sun size={10} strokeWidth={2.6} className={tw("theme-icon theme-icon-sun")} />
          <Moon size={10} strokeWidth={2.6} className={tw("theme-icon theme-icon-moon")} />
        </span>
      </span>
    </button>
  );
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => unknown;
};

// Legal pages are public: they open the same way before and after sign-in.
export function App() {
  return <Routes>
    <Route path="/privacy" element={<LegalPage doc="privacy" />} />
    <Route path="/terms" element={<LegalPage doc="terms" />} />
    <Route path="*" element={<SessionApp />} />
  </Routes>;
}

function SessionApp() {
  const { status, signOutIntent } = useAuth();
  if (status === 'loading') return <main className="grid min-h-dvh place-items-center bg-page text-ink" role="status">Checking session…</main>;
  if (status === 'signed-out') return <Routes><Route path="/login" element={<LoginPage />} /><Route path="*" element={<Navigate to={signOutIntent === 'switch' ? '/login?switch=1' : signOutIntent === 'logout' ? '/login?signed-out=1' : '/login'} replace />} /></Routes>;
  return <WorkspaceApp />;
}

function NoPublishedMachine() { return <section className={tw('surface') + ' p-10 text-center'}><Factory size={32} className="mx-auto mb-4 text-accent" /><h1 className="text-xl font-bold">Waiting for a published project</h1><p className="mt-3 text-sm text-muted">The Director creates and publishes the machine first. Designer can then import its MFG and STD lists.</p></section> }

function BlankWorkspace() { return <div className="min-h-full" aria-label="Empty workspace" /> }
/** A renamed page: old links (and saved notices) land on the new path with their query and hash intact. */
function MovedTo({ to }: { to: string }) { const { search, hash } = useLocation(); return <Navigate to={{ pathname: to, search, hash }} replace /> }

function WorkspaceApp() {
  const { profile, has } = useAuth();
  const canDesigner = has('parts.design:write');
  const canPpc = has('parts.planning:write');
  const initialPath = profile?.workspaces[0]?.path ?? `/${profile?.user.roles[0] ?? 'admin'}`;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [theme, setTheme] = useState<Theme>(savedTheme);
  const contentRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  // The nav scrolls sideways below 850 px (see the sidebar-nav recipe).
  const navEdges = useScrollEdges(navRef, "(max-width: 850px)");
  const location = useLocation();
  const { state, ready, loadError, refresh, notice, dismissNotice, scope } = useDemo();
  const isDesigner = location.pathname.startsWith("/designer");
  const inPpc = location.pathname.startsWith("/ppc");
  const [ppcOpen, setPpcOpen] = useState(inPpc);
  const blankSection = blankRoles.find(({ role }) => location.pathname === `/${role}`)?.label;
  const ppcPage = inPpc ? ppcPageOf(location.pathname) : undefined;
  const onBatches = location.pathname === "/batches";
  const section = location.pathname.startsWith("/director") ? "Director" : location.pathname.startsWith("/quality") ? "Quality" : location.pathname === "/assembly" ? "Assembly" : onBatches ? "Batches" : blankSection ?? (location.pathname === '/setup/migrate' ? 'Browser migration' : isDesigner
    ? "Designer"
    : ppcPage?.item.label ?? "Production planning");

  // Breadcrumb: Workspace › role area › (PPC stage ›) page, with the page's own sidebar icon.
  const area = inPpc ? "PPC" : isDesigner ? "Designer" : location.pathname.startsWith("/director") ? "Director" : undefined;
  const crumb = location.pathname.startsWith("/director/vendors") ? "Vendor directory" : /^\/director\/projects\/[^/]+\/journey$/.test(location.pathname) ? "Part journey" : section;
  const SectionIcon = ppcPage?.item.icon ?? { "Vendor directory": Building2, "Part journey": RouteIcon, Designer: LayoutGrid, Director: Factory, Quality: BadgeCheck, Assembly: Wrench, Batches: Layers3 }[crumb] ?? ShieldCheck;
  // Quality returns covers every active machine, and "View all batches" is the full list, so the picker steps aside there.
  const allMachines = location.pathname === "/ppc/quality-returns" || onBatches;
  const showPicker = (canDesigner || canPpc) && !allMachines;
  const selectedBatch = state.machines.find((machine) => machine.code === state.selectedMachineCode);
  // The bar sits on the page colour; once the page scrolls it gains an edge so content slides under cleanly.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => setScrolled(false), [location.pathname]);

  const machineParts = state.parts.filter(
    (part) => part.machineCode === state.selectedMachineCode,
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(themeKey, theme);
    } catch {
      /* Browser storage is optional. */
    }
  }, [theme]);
  useLayoutEffect(() => {
    contentRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname, state.selectedMachineCode]);
  useEffect(() => {
    if (inPpc) setPpcOpen(true);
  }, [inPpc]);
  // In the sideways phone menu the current page's link scrolls into view.
  useEffect(() => {
    if (!window.matchMedia?.("(max-width: 850px)").matches) return;
    navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [location.pathname]);

  // The new theme spreads in a circle from the switch where the browser supports view transitions.
  const toggleTheme = (origin: HTMLElement) => {
    const next: Theme = theme === "light" ? "dark" : "light";
    const apply = () => {
      document.documentElement.dataset.theme = next;
      flushSync(() => setTheme(next));
    };
    const transitions = document as ViewTransitionDocument;
    if (
      !transitions.startViewTransition ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      apply();
      return;
    }
    const rect = origin.getBoundingClientRect();
    const root = document.documentElement.style;
    root.setProperty("--theme-x", `${rect.left + rect.width / 2}px`);
    root.setProperty("--theme-y", `${rect.top + rect.height / 2}px`);
    transitions.startViewTransition(apply);
  };
  // What waits at each PPC stage (Quality returns counts every active machine).
  const ppcCounts = ppcNavCounts(state, istToday());
  // An account whose only workspace is PPC gets the stages straight in the sidebar, without a PPC group to open.
  const otherWorkspaces = canDesigner || has('projects:read') || has('vendors:create') || has('quality:read') || has('assembly:read') || has('legacy:migrate')
    || blankRoles.some(({ role }) => profile?.user.roles.includes(role));
  const ppcFlat = canPpc && !otherWorkspaces;

  if ((canDesigner || canPpc) && !ready) return <main className="grid min-h-dvh place-items-center bg-page p-5 text-ink" role="status">{loadError ? <div className="max-w-lg rounded-2xl bg-surface p-6 shadow-sm"><h1 className="text-xl font-semibold">Workspace unavailable</h1><p className="mt-2 text-sm text-danger-ink">{loadError}</p><button className="mt-4 rounded-xl bg-accent px-4 py-2 text-white" onClick={() => void refresh().catch(() => undefined)}>Retry</button></div> : 'Loading workspace…'}</main>;
  return (
    <div
      className={tw("app-shell")}
      data-collapsed={sidebarCollapsed ? "true" : "false"}
    >
      <aside className={tw("sidebar")}>
        <div className={tw("sidebar-brand-row")}>
          <Link
            className={tw("brand")}
            to={initialPath}
            aria-label="Denso Tech home"
          >
            <BrandLockup />
          </Link>
          <ThemeSwitch
            theme={theme}
            onToggle={toggleTheme}
            className={tw("mobile-theme")}
          />
          <button
            type="button"
            className={tw("sidebar-toggle")}
            aria-label={
              sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
            }
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setSidebarCollapsed((value) => !value)}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen size={18} />
            ) : (
              <PanelLeftClose size={18} />
            )}
          </button>
        </div>
        {(canDesigner || canPpc) && <div className={tw("sidebar-project")}>
          <div className={tw("project-icon")}>
            <Factory size={18} />
          </div>
          <div>
            <span>{scope === 'model' ? 'MODEL' : 'BATCH'}</span>
            <strong title={selectedBatch && scope !== 'model' ? batchLine(selectedBatch).text : undefined}>{!state.selectedMachineCode ? '—' : scope === 'model' || !selectedBatch ? state.selectedMachineCode : batchLine(selectedBatch).text}</strong>
          </div>
        </div>}
        <div
          className={tw("sidebar-nav-frame")}
          data-machine={canDesigner || canPpc}
          data-start={navEdges.start}
          data-end={navEdges.end}
        >
        <nav
          ref={navRef}
          className={tw("sidebar-nav")}
          aria-label="Primary navigation"
        >
          {!ppcFlat && <div className={tw("nav-label")}>WORKSPACES</div>}
          {canDesigner && <NavLink
            to="/designer"
            title="Designer"
            className={({ isActive }) =>
              tw(`nav-link ${isActive ? "active" : ""}`)
            }
          >
            <LayoutGrid size={18} />
            <span>Designer</span>
            <span className={tw("nav-count")}>
              {
                machineParts.filter(
                  (part) => part.kind === "MFG" && !part.drawing,
                ).length
              }
            </span>
          </NavLink>}
          {canPpc && <PpcNav flat={ppcFlat} open={ppcOpen} active={inPpc} counts={ppcCounts} has={has} onToggle={() => setPpcOpen((value) => !value)} pathname={location.pathname} userId={profile?.user.id} collapsed={sidebarCollapsed} />}
          {has('projects:read') && <NavLink to="/director" title="Director" className={({ isActive }) => tw(`nav-link ${isActive && !location.pathname.startsWith('/director/vendors') ? 'active' : ''}`)}><Factory size={17} /><span>Director</span></NavLink>}
          {has('vendors:create') && <NavLink to="/director/vendors" title="Vendors" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Building2 size={17} /><span>Vendors</span></NavLink>}
          {has('quality:read') && <NavLink to="/quality" title="Quality" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><BadgeCheck size={17} /><span>Quality</span></NavLink>}
          {has('assembly:read') && <NavLink to="/assembly" title="Assembly" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Wrench size={17} /><span>Assembly</span></NavLink>}
          {blankRoles.filter(({ role }) => profile?.user.roles.includes(role)).map(({ role, label }) => (
            <NavLink
              className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}
              key={role}
              to={`/${role}`}
              title={label}
            >
              <Boxes size={17} />
              <span>{label}</span>
            </NavLink>
          ))}
          {has('legacy:migrate') && <NavLink to="/setup/migrate" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><ShieldCheck size={17} /><span>Import browser records</span></NavLink>}
        </nav>
          <span className={tw("nav-fade nav-fade-start")} aria-hidden="true" />
          <span className={tw("nav-fade nav-fade-end")} aria-hidden="true" />
        </div>
        <div className={tw("sidebar-bottom")}>
          <div className={tw("sidebar-info")}>
            <ShieldCheck size={18} />
            <div>
              <strong>Traceable changes</strong>
              <span>Every saved change keeps its history.</span>
            </div>
          </div>
        </div>
        <ThemeSwitch
          theme={theme}
          onToggle={toggleTheme}
          className={tw("desktop-theme")}
        />
      </aside>
      <div className={tw("main-frame")}>
        <header className={tw("topbar")} data-scrolled={scrolled}>
          <div className={tw("topbar-leading")}>
            {showPicker && <MachinePicker />}
            <nav className={tw("topbar-breadcrumb")} aria-label="Breadcrumb" data-picker={showPicker}>
              <span className={tw("crumb-icon")} aria-hidden="true"><SectionIcon size={15} /></span>
              <span className={tw("crumb-text crumb-mid")}>Workspace</span>
              {area && area !== crumb && <><ChevronRight size={14} className={tw("breadcrumb-slash crumb-mid")} aria-hidden="true" /><span className={tw("crumb-text crumb-mid")}>{area}</span></>}
              {ppcPage && <><ChevronRight size={14} className={tw("breadcrumb-slash crumb-mid")} aria-hidden="true" /><span className={tw("crumb-text crumb-mid")}>{ppcPage.stage.label}</span></>}
              <ChevronRight size={14} className={tw("breadcrumb-slash crumb-mid")} aria-hidden="true" />
              <strong aria-current="page">{crumb}</strong>
            </nav>
          </div>
          <div className={tw("topbar-actions")}>
            <NotificationBell />
            <span data-divider className={tw("user-divider")} aria-hidden="true" />
            <AccountMenu />
          </div>
        </header>
        <main ref={contentRef} className={tw("page-content")} onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 4)}>
          <Routes>
            <Route path="/" element={<Navigate to={initialPath} replace />} />
            <Route path="/login" element={<Navigate to={initialPath} replace />} />
            <Route path="/director/*" element={has('projects:read') ? <DirectorPage /> : <AccessDenied />} />
            <Route path="/director/vendors" element={has('vendors:create') ? <DirectorVendorsPage /> : <AccessDenied />} />
            <Route path="/director/vendors/:code" element={has('vendors:create') ? <DirectorVendorsPage /> : <AccessDenied />} />
            <Route path="/director/projects/:code" element={has('projects:read') ? <DirectorPage /> : <AccessDenied />} />
            <Route path="/director/projects/:code/edit" element={has('projects:read') ? <DirectorPage /> : <AccessDenied />} />
            <Route path="/director/projects/:code/journey" element={has('projects:read') ? <PartJourneyPage /> : <AccessDenied />} />
            <Route path="/designer" element={canDesigner ? (state.machines.length ? <DesignerPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc" element={canPpc ? (state.machines.length ? <PpcPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/quotations" element={canPpc ? (state.machines.length ? <QuotationPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/orders" element={canPpc ? (state.machines.length ? <OrderPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/receiving" element={canPpc ? (state.machines.length ? <ReceivingPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/deliveries" element={<MovedTo to="/ppc/receiving" />} />
            <Route path="/ppc/machining" element={canPpc ? (state.machines.length ? <MachiningPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/quality-returns" element={has('quality.returns:write') ? (state.machines.length ? <QualityReturnsPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/vendors" element={canPpc ? <VendorListPage /> : <AccessDenied />} />
            <Route path="/ppc/vendors/:code" element={canPpc ? <VendorDetailPage /> : <AccessDenied />} />
            <Route path="/ppc/machinists" element={has('machinists:read') ? <MachinistsPage /> : <AccessDenied />} />
            <Route path="/quality" element={has('quality:read') ? <QualityPage /> : <AccessDenied />} />
            <Route path="/assembly" element={has('assembly:read') ? <AssemblyPage /> : <AccessDenied />} />
            <Route path="/batches" element={has('parts:read') || has('quality:read') || has('assembly:read') ? <AllBatchesPage /> : <AccessDenied />} />
            {blankRoles.map(({ role }) => <Route key={role} path={`/${role}`} element={profile?.user.roles.includes(role) ? <BlankWorkspace /> : <AccessDenied />} />)}
            <Route path="/setup/migrate" element={has('legacy:migrate') ? <MigrationPage /> : <AccessDenied />} />
            <Route
              path="*"
              element={
                <div className={tw("surface not-found")}>
                  <h1>Page not found</h1>
                  <p>This route does not exist.</p>
                  <Link to={initialPath} className={tw("button button-primary")}>
                    Go to workspace
                  </Link>
                </div>
              }
            />
          </Routes>
        </main>
      </div>
      {notice && (
        <div
          className={tw(
            `toast ${notice.kind === "error" ? "toast-error" : ""}`,
          )}
          role="status"
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={dismissNotice}
            aria-label="Dismiss message"
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

function AccessDenied() { return <div className="rounded-2xl bg-surface p-8 text-ink"><h1 className="text-2xl font-semibold">Access denied</h1><p className="mt-2 text-muted">Your account cannot open this workspace.</p></div> }
