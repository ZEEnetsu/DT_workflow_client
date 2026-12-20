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
  useNavigate,
} from "react-router";
import {
  BadgeCheck,
  Boxes,
  Building2,
  ChevronRight,
  Cog,
  Contact,
  Factory,
  FilePenLine,
  Layers3,
  LayoutGrid,
  Moon,
  PackageCheck,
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
import { StdCancellation } from '../features/std/StdCancellation';
import { DirectorVendorsPage } from '../features/director/Vendors';
import { DirectorMachinesPage } from '../features/director/Machines';
import { EmployeesPage } from '../features/director/Employees';
import { RevisionsPage } from '../features/director/Revisions';
import { RevisionsNavLink } from '../features/director/RevisionsNavLink';
import { MachinistsPage } from '../features/ppc/Machinists';
import { DesignerPage } from "../features/designer/Designer";
import { StdWorkspace } from "../features/std/StdWorkspace";
import { StdPurchase } from "../features/std/StdPurchase";
import { StdPurchaseMinor } from "../features/std/StdPurchaseMinor";
import { StdOrderPicker, StdOrderProvider } from "../features/std/StdOrderScope";
import { PpcPage } from "../features/ppc/Ppc";
import { ReceivingPage } from "../features/ppc/Receiving";
import { MachiningPage } from "../features/ppc/Machining";
import { OperationPlanningPage } from "../features/ppc/OperationRouteSheet";
import { MachinePlanningPage } from "../features/ppc/MachinePlanning";
import { ShopFloorApp } from "../features/floor/ShopFloorApp";
import { QuotationPage } from "../features/ppc/Quotations";
import { OrderPage } from "../features/ppc/Orders";
import { QualityReturnsPage } from "../features/ppc/QualityReturns";
import { VendorDetailPage, VendorListPage } from "../features/ppc/Vendors";
import { LoginPage } from "../features/auth/Login";
import { LegalPage } from "../features/auth/Legal";
import { AccountMenu } from "../features/auth/AccountMenu";
import { NotificationBell } from "../features/notifications/NotificationBell";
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
import { DeveloperNav, developerPageOf } from "./developer-nav";
import { ChangePasswordScreen } from "../features/auth/ChangePassword";
import { deviceMode, useDevice } from "../features/device/DeviceContext";
import { needsRequest, RequestScreen } from "../features/device/RequestScreen";
import { useDeviceHeartbeat } from "../features/device/device-session";
import { DevicesPage } from "../features/developer/DevicesPage";
import { AccountsPage } from "../features/developer/AccountsPage";
import { MatrixPage } from "../features/developer/MatrixPage";
import { SettingsPage } from "../features/developer/SettingsPage";
import { SecurityLogPage } from "../features/developer/SecurityLogPage";

const blankRoles: { role: Role; label: string }[] = [
];
const themeKey = "denso-tech-color-mode";
type Theme = "light" | "dark";

/** Director pages with their own sidebar entry: the Director (projects) entry is not lit on them. */
const DIRECTOR_DIRECTORIES = ['/director/vendors', '/director/machines', '/director/employees', '/director/std-orders', '/director/revisions']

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
  const { status, signOutIntent, profile } = useAuth();
  if (status === 'loading') return <main className="grid min-h-dvh place-items-center bg-page text-ink" role="status">Checking session…</main>;
  if (status === 'signed-out') return <Routes><Route path="/login" element={<DeviceGate />} /><Route path="*" element={<Navigate to={signOutIntent === 'switch' ? '/login?switch=1' : signOutIntent === 'logout' ? '/login?signed-out=1' : '/login'} replace />} /></Routes>;
  if (profile?.mustChangePassword) return <ChangePasswordScreen />;
  // The shop-floor screen is the whole app for its account: no sidebar, no other pages.
  if (['shopfloor', 'mechanist'].includes(profile?.activeRole ?? profile?.user.roles[0] ?? '')) return <ShopFloorApp />;
  return <StdOrderProvider key={profile?.activeRole ?? profile?.user.id}><WorkspaceApp /></StdOrderProvider>;
}

/**
 * Before sign-in: while the device lock is enforced, a browser that isn't an approved device gets the request
 * screen, never the login form. The server refuses such a sign-in either way.
 */
function DeviceGate() {
  const { check } = useDevice();
  const [skipFailed, setSkipFailed] = useState(false);
  if (check.status === 'checking') return <main className="grid min-h-dvh place-items-center bg-page text-ink" role="status">Checking this device…</main>;
  if (needsRequest(check) || (check.status === 'failed' && !skipFailed)) return <RequestScreen onContinue={() => setSkipFailed(true)} />;
  return <LoginPage />;
}

function NoPublishedMachine() { return <section className={tw('surface') + ' p-10 text-center'}><Factory size={32} className="mx-auto mb-4 text-accent-ink" /><h1 className="text-head font-bold">Waiting for a published project</h1><p className="mt-3 text-body text-muted">The Director creates and publishes the machine first. Designer then imports MFG; Electrical Head imports STD.</p></section> }

function BlankWorkspace() { return <div className="min-h-full" aria-label="Empty workspace" /> }
/** A renamed page: old links (and saved notices) land on the new path with their query and hash intact. */
function MovedTo({ to }: { to: string }) { const { search, hash } = useLocation(); return <Navigate to={{ pathname: to, search, hash }} replace /> }

function WorkspaceApp() {
  const { profile, has } = useAuth();
  const canDesigner = has('parts.design:write');
  const canPpc = has('parts.planning:write');
  const canStd = has('std:read');
  const initialPath = profile?.workspaces[0]?.path ?? `/${profile?.activeRole ?? profile?.user.roles[0] ?? ''}`;
  const isDeveloper = !!profile?.user.roles.includes('developer');
  const { check } = useDevice();
  useDeviceHeartbeat(deviceMode(check), true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [theme, setTheme] = useState<Theme>(savedTheme);
  const contentRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  // The nav scrolls sideways below 850 px (see the sidebar-nav recipe).
  const navEdges = useScrollEdges(navRef, "(max-width: 850px)");
  const location = useLocation();
  const inMinor = location.pathname.startsWith('/purchase-minor') && has('std:minor:receive');
  const navigate = useNavigate();
  const previousRole = useRef(profile?.activeRole);
  useEffect(() => {
    const role = profile?.activeRole
    if (!role || previousRole.current === role) return
    previousRole.current = role
    const workspace = profile?.workspaces[0]
    if (workspace && !location.pathname.startsWith(`/${role}`)) navigate(workspace.path, { replace: true })
  }, [profile?.activeRole, profile?.workspaces, location.pathname, navigate]);
  const { state, ready, loadError, refresh, notice, dismissNotice, scope } = useDemo();
  const isDesigner = location.pathname.startsWith("/designer");
  const inPpc = location.pathname.startsWith("/ppc");
  const [ppcOpen, setPpcOpen] = useState(inPpc);
  const blankSection = blankRoles.find(({ role }) => location.pathname === `/${role}`)?.label;
  const ppcPage = inPpc ? ppcPageOf(location.pathname) : undefined;
  const onBatches = location.pathname === "/batches";
  const developerPage = developerPageOf(location.pathname);
  const section = location.pathname.startsWith('/electrical') ? 'Electrical Head' : location.pathname.startsWith('/purchase-minor') ? 'Purchase Minor' : location.pathname.startsWith('/purchase') ? 'Purchase Major' : location.pathname.startsWith("/director") ? "Director" : location.pathname.startsWith("/quality") ? "Quality" : location.pathname === "/assembly" ? "Assembly" : onBatches ? "Batches" : blankSection ?? developerPage?.label ?? (isDesigner
    ? "Designer"
    : ppcPage?.item.label ?? "Production planning");

  // Breadcrumb: Workspace › role area › (PPC stage ›) page, with the page's own sidebar icon.
  const area = inPpc ? "PPC" : isDesigner ? "Designer" : location.pathname.startsWith("/director") ? "Director" : developerPage ? "Developer" : undefined;
  const crumb = location.pathname.startsWith("/director/vendors") || location.pathname.startsWith("/purchase/vendors") ? "Vendor directory" : location.pathname.startsWith("/director/machines") ? "Machine directory" : location.pathname.startsWith("/director/employees") ? "Employee records" : location.pathname.startsWith("/director/revisions") ? "Revisions" : /^\/director\/projects\/[^/]+\/journey$/.test(location.pathname) ? "Part journey" : section;
  const SectionIcon = ppcPage?.item.icon ?? developerPage?.icon ?? { "Vendor directory": Building2, "Machine directory": Cog, "Employee records": Contact, Revisions: FilePenLine, "Part journey": RouteIcon, Designer: LayoutGrid, Director: Factory, Quality: BadgeCheck, Assembly: Wrench, Batches: Layers3 }[crumb] ?? ShieldCheck;
  // Quality returns covers every active machine, and "View all batches" is the full list, so the picker steps aside there.
  const allMachines = location.pathname === "/ppc/quality-returns" || location.pathname.startsWith('/ppc/machines') || onBatches;
  const onStdPage = location.pathname === '/electrical' || (location.pathname.startsWith('/purchase/') && !location.pathname.startsWith('/purchase/vendors'));
  const showStdPicker = canStd && onStdPage;
  const showPicker = ((canDesigner || canPpc) && !allMachines) || showStdPicker;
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
  const otherWorkspaces = canDesigner || canStd || has('projects:read') || has('vendors:create') || has('quality:read') || has('assembly:read')
    || blankRoles.some(({ role }) => profile?.activeRole ? profile.activeRole === role : profile?.user.roles.includes(role));
  const ppcFlat = canPpc && !otherWorkspaces;

  if ((canDesigner || canPpc) && !ready) return <main className="grid min-h-dvh place-items-center bg-page p-5 text-ink" role="status">{loadError ? <div className="max-w-lg rounded-2xl bg-surface p-6 shadow-sm"><h1 className="text-head font-semibold">Workspace unavailable</h1><p className="mt-2 text-body text-danger-ink">{loadError}</p><button className="mt-4 rounded-xl bg-accent px-4 py-2 text-accent-on" onClick={() => void refresh().catch(() => undefined)}>Retry</button></div> : 'Loading workspace…'}</main>;
  return (
    <div
      className={`${tw("app-shell")} ${inMinor ? '!grid-cols-[minmax(0,1fr)]' : ''}`}
      data-collapsed={sidebarCollapsed ? "true" : "false"}
    >
      {!inMinor && <aside className={tw("sidebar")}>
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
          {!ppcFlat && <div className={tw("nav-label")}>{isDeveloper ? "DEVELOPER" : "WORKSPACES"}</div>}
          {isDeveloper && <DeveloperNav has={has} />}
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
          {has('std:import') && <NavLink to="/electrical" title="Electrical Head" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Boxes size={17} /><span>Electrical Head</span></NavLink>}
          {has('std:purchase') && <><div className={tw('nav-label')}>PURCHASE / STD</div><NavLink to="/purchase/main" title="Main sheet" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><LayoutGrid size={17} /><span>Main sheet</span></NavLink><NavLink to="/purchase/quotations" title="Get quotation" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Boxes size={17} /><span>Get quotation</span></NavLink><NavLink to="/purchase/orders" title="Purchase orders" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Boxes size={17} /><span>Purchase orders</span></NavLink><NavLink to="/purchase/receiving" title="Receiving" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Boxes size={17} /><span>Receiving</span></NavLink><NavLink to="/purchase/vendors" title="Vendor directory" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Building2 size={17} /><span>Vendor directory</span></NavLink></>}
          {has('std:minor:receive') && <NavLink to="/purchase-minor" title="Purchase Minor" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><PackageCheck size={17} /><span>Purchase Minor</span></NavLink>}
          {has('std:cancel') && <NavLink to="/director/std-orders" title="STD orders" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Boxes size={17} /><span>STD orders</span></NavLink>}
          {has('projects:read') && <NavLink to="/director" title="Director" className={({ isActive }) => tw(`nav-link ${isActive && !DIRECTOR_DIRECTORIES.some((path) => location.pathname.startsWith(path)) ? 'active' : ''}`)}><Factory size={17} /><span>Director</span></NavLink>}
          {has('revisions:decide') && <RevisionsNavLink />}
          {has('vendors:delete') && <NavLink to="/director/vendors" title="Vendors" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Building2 size={17} /><span>Vendors</span></NavLink>}
          {has('employees:read') && <NavLink to="/director/employees" title="Employees" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Contact size={17} /><span>Employees</span></NavLink>}
          {has('shopmachines:write') && <NavLink to="/director/machines" title="Machines" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Cog size={17} /><span>Machines</span></NavLink>}
          {has('quality:read') && <NavLink to="/quality" title="Quality" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><BadgeCheck size={17} /><span>Quality</span></NavLink>}
          {has('assembly:read') && <NavLink to="/assembly" title="Assembly" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Wrench size={17} /><span>Assembly</span></NavLink>}
          {blankRoles.filter(({ role }) => profile?.activeRole ? profile.activeRole === role : profile?.user.roles.includes(role)).map(({ role, label }) => (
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
      </aside>}
      <div className={tw("main-frame")}>
        <header className={tw("topbar")} data-scrolled={scrolled}>
          <div className={tw("topbar-leading")}>
            {inMinor ? <><Link to="/purchase-minor" className="shrink-0 text-body font-extrabold text-ink">Denso Tech</Link><span className="truncate text-body font-semibold text-muted">Purchase Minor</span>{has('std:purchase') && <Link to="/purchase/main" className="shrink-0 text-small font-semibold text-accent-ink">Major</Link>}</> : showStdPicker ? <StdOrderPicker /> : showPicker && <MachinePicker />}
            {!inMinor && <>
            <nav className={tw("topbar-breadcrumb")} aria-label="Breadcrumb" data-picker={showPicker}>
              <span className={tw("crumb-icon")} aria-hidden="true"><SectionIcon size={15} /></span>
              <span className={tw("crumb-text crumb-mid")}>Workspace</span>
              {area && area !== crumb && <><ChevronRight size={14} className={tw("breadcrumb-slash crumb-mid")} aria-hidden="true" /><span className={tw("crumb-text crumb-mid")}>{area}</span></>}
              {ppcPage && <><ChevronRight size={14} className={tw("breadcrumb-slash crumb-mid")} aria-hidden="true" /><span className={tw("crumb-text crumb-mid")}>{ppcPage.stage.label}</span></>}
              <ChevronRight size={14} className={tw("breadcrumb-slash crumb-mid")} aria-hidden="true" />
              <strong aria-current="page">{crumb}</strong>
            </nav>
            </>}
          </div>
          <div className={tw("topbar-actions")}>
            {inMinor && <ThemeSwitch theme={theme} onToggle={toggleTheme} />}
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
            <Route path="/director/std-orders" element={has('std:cancel') ? <StdCancellation /> : <AccessDenied />} />
            <Route path="/director/vendors" element={has('vendors:delete') ? <DirectorVendorsPage /> : <AccessDenied />} />
            <Route path="/director/vendors/:code" element={has('vendors:delete') ? <DirectorVendorsPage /> : <AccessDenied />} />
            <Route path="/director/machines" element={has('shopmachines:write') ? <DirectorMachinesPage /> : <AccessDenied />} />
            <Route path="/director/revisions" element={has('revisions:decide') ? <RevisionsPage /> : <AccessDenied />} />
            <Route path="/director/employees" element={has('employees:read') ? <EmployeesPage /> : <AccessDenied />} />
            <Route path="/director/projects/:code" element={has('projects:read') ? <DirectorPage /> : <AccessDenied />} />
            <Route path="/director/projects/:code/edit" element={has('projects:read') ? <DirectorPage /> : <AccessDenied />} />
            <Route path="/director/projects/:code/journey" element={has('projects:read') ? <PartJourneyPage /> : <AccessDenied />} />
            <Route path="/designer" element={canDesigner ? (state.machines.length ? <DesignerPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/electrical" element={has('std:import') ? <StdWorkspace /> : <AccessDenied />} />
            <Route path="/purchase" element={has('std:purchase') ? <Navigate to="/purchase/main" replace /> : <AccessDenied />} />
            <Route path="/purchase/main" element={has('std:purchase') ? <StdPurchase page="main" /> : <AccessDenied />} />
            <Route path="/purchase/quotations" element={has('std:purchase') ? <StdPurchase page="quotations" /> : <AccessDenied />} />
            <Route path="/purchase/orders" element={has('std:purchase') ? <StdPurchase page="orders" /> : <AccessDenied />} />
            <Route path="/purchase/receiving" element={has('std:purchase') ? <StdPurchase page="receiving" /> : <AccessDenied />} />
            <Route path="/purchase/vendors" element={has('std:purchase') && has('vendors:read') ? <DirectorVendorsPage mode="purchase" /> : <AccessDenied />} />
            <Route path="/purchase/vendors/:code" element={has('std:purchase') && has('vendors:read') ? <DirectorVendorsPage mode="purchase" /> : <AccessDenied />} />
            <Route path="/purchase-minor" element={has('std:minor:receive') ? <StdPurchaseMinor /> : <AccessDenied />} />
            <Route path="/ppc" element={canPpc ? (state.machines.length ? <PpcPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/operations" element={canPpc ? (state.machines.length ? <OperationPlanningPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/machinist-plan" element={<MovedTo to="/ppc/machines" />} />
            <Route path="/ppc/machines" element={canPpc ? <MachinePlanningPage /> : <AccessDenied />} />
            <Route path="/ppc/machines/:id" element={canPpc ? <MachinePlanningPage /> : <AccessDenied />} />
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
            {blankRoles.map(({ role }) => <Route key={role} path={`/${role}`} element={(profile?.activeRole ? profile.activeRole === role : profile?.user.roles.includes(role)) ? <BlankWorkspace /> : <AccessDenied />} />)}
            <Route path="/developer" element={isDeveloper ? <Navigate to="/developer/devices" replace /> : <AccessDenied />} />
            {/* The Admin workspace became the Developer panel. */}
            <Route path="/admin" element={<MovedTo to="/developer" />} />
            <Route path="/developer/devices" element={has('devices:manage') ? <DevicesPage /> : <AccessDenied />} />
            <Route path="/developer/accounts" element={has('users:read') ? <AccountsPage /> : <AccessDenied />} />
            <Route path="/developer/matrix" element={has('devices:manage') ? <MatrixPage /> : <AccessDenied />} />
            <Route path="/developer/settings" element={has('security:read') ? <SettingsPage /> : <AccessDenied />} />
            <Route path="/developer/log" element={has('security:read') ? <SecurityLogPage /> : <AccessDenied />} />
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
          role={notice.kind === 'error' ? 'alert' : 'status'}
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

function AccessDenied() { return <div className="rounded-2xl bg-surface p-8 text-ink"><h1 className="text-title font-semibold">Access denied</h1><p className="mt-2 text-muted">Your account cannot open this workspace.</p></div> }
