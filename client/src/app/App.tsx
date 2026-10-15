import { tw } from "../shared/styles/classes";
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
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Factory,
  HardHat,
  LayoutGrid,
  ListChecks,
  Moon,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  ShieldCheck,
  Sun,
  Truck,
  X,
} from "lucide-react";
import { DirectorPage } from "../features/director/Director";
import { DirectorVendorsPage } from '../features/director/Vendors';
import { MachinistsPage } from '../features/ppc/Machinists';
import { DesignerPage } from "../features/designer/Designer";
import { PpcPage } from "../features/ppc/Ppc";
import { QuotationPage } from "../features/ppc/Quotations";
import { OrderPage } from "../features/ppc/Orders";
import { VendorDetailPage, VendorListPage } from "../features/ppc/Vendors";
import { LoginPage } from "../features/auth/Login";
import { LegalPage } from "../features/auth/Legal";
import { AccountMenu } from "../features/auth/AccountMenu";
import { NotificationBell } from "../features/notifications/NotificationBell";
import { MigrationPage } from "../features/setup/Migration";
import { QualityPage } from "../features/quality/QualityPage";
import { useAuth, type Role } from "../state/auth";
import { MachinePicker } from "../shared/components/MachinePicker";
import { BrandLockup } from "../shared/components/Brand";
import { useScrollEdges } from "../shared/components/useScrollEdges";
import { useDemo } from "../state/store";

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
  const { state, ready, loadError, refresh, notice, dismissNotice } = useDemo();
  const isDesigner = location.pathname.startsWith("/designer");
  const inPpc = location.pathname.startsWith("/ppc");
  const [ppcOpen, setPpcOpen] = useState(inPpc);
  const blankSection = blankRoles.find(({ role }) => location.pathname === `/${role}`)?.label;
  const isAssembly = profile?.user.roles.includes('assembly') ?? false;
  const section = location.pathname.startsWith("/director") ? "Director" : location.pathname.startsWith("/quality") ? "Quality" : location.pathname === "/assembly" ? "Assembly" : blankSection ?? (location.pathname === '/setup/migrate' ? 'Browser migration' : isDesigner
    ? "Designer"
    : location.pathname.includes("/vendors")
      ? "Vendor directory"
      : location.pathname.includes("/machinists")
      ? "Machinists"
      : location.pathname.includes("/quotations")
        ? "Get quotation"
        : location.pathname.includes("/orders")
          ? "Order"
          : "PPC");

  // Breadcrumb: Workspace › role area › page, with the page's own sidebar icon.
  const area = inPpc ? "PPC" : isDesigner ? "Designer" : location.pathname.startsWith("/director") ? "Director" : undefined;
  const crumb = location.pathname.startsWith("/director/vendors") ? "Vendor directory" : section === "PPC" ? "Production planning" : section;
  const SectionIcon = { "Get quotation": ReceiptText, Order: PackageCheck, "Vendor directory": Truck, Machinists: HardHat, "Production planning": ListChecks, Designer: LayoutGrid, Director: Factory, Quality: BadgeCheck, Assembly: Boxes }[crumb] ?? ShieldCheck;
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
  const unrouted = machineParts.filter(
    (part) =>
      part.kind === "MFG" && part.drawing && part.ppc.route === "Unassigned",
  ).length;
  // Vendor parts still needing an RFQ: no vendors chosen yet, or a chosen vendor not yet emailed.
  const awaitingRfq = machineParts.filter((part) => {
    const flow = part.ppc.vendor;
    return (
      part.kind === "MFG" &&
      !!part.drawing &&
      part.ppc.route === "Vendor" &&
      !!flow &&
      !flow.winningVendorCode &&
      flow.sourcing !== "Direct" &&
      (!flow.selectedVendorCodes.length ||
        flow.selectedVendorCodes.some((code) => !flow.rfqSentTo?.[code]))
    );
  }).length;
  const ordersToSend = machineParts.filter(
    (part) =>
      part.kind === "MFG" &&
      part.drawing &&
      part.ppc.route === "Vendor" &&
      part.ppc.vendor?.winningVendorCode &&
      !part.ppc.vendor.orderSentAt,
  ).length;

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
            <span>MACHINE</span>
            <strong>{state.selectedMachineCode}</strong>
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
          <div className={tw("nav-label")}>WORKSPACES</div>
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
          {canPpc && <button
            type="button"
            className={tw(`nav-link nav-group ${inPpc ? "nav-group-active" : ""}`)}
            aria-expanded={ppcOpen}
            aria-controls="ppc-nav"
            title="PPC"
            onClick={() => setPpcOpen((value) => !value)}
          >
            <ClipboardList size={18} />
            <span>PPC</span>
            <ChevronDown size={15} className={tw("nav-chevron")} />
          </button>}
          {canPpc && <div id="ppc-nav" className={tw("nav-sub")} data-open={ppcOpen}>
            <div>
              <NavLink
                to="/ppc"
                end
                title="Production planning"
                className={({ isActive }) =>
                  tw(`nav-link nav-sublink ${isActive ? "active" : ""}`)
                }
              >
                <ListChecks size={16} />
                <span>Production planning</span>
                <span className={tw("nav-count")}>{unrouted}</span>
              </NavLink>
              <NavLink
                to="/ppc/quotations"
                title="Get quotation"
                className={({ isActive }) =>
                  tw(`nav-link nav-sublink ${isActive ? "active" : ""}`)
                }
              >
                <ReceiptText size={16} />
                <span>Get quotation</span>
                <span className={tw("nav-count")}>{awaitingRfq}</span>
              </NavLink>
              <NavLink
                to="/ppc/orders"
                title="Order"
                className={({ isActive }) =>
                  tw(`nav-link nav-sublink ${isActive ? "active" : ""}`)
                }
              >
                <PackageCheck size={16} />
                <span>Order</span>
                <span className={tw("nav-count")}>{ordersToSend}</span>
              </NavLink>
              <NavLink
                to="/ppc/vendors"
                title="Vendors"
                className={({ isActive }) =>
                  tw(`nav-link nav-sublink ${isActive ? "active" : ""}`)
                }
              >
                <Truck size={16} />
                <span>Vendors</span>
              </NavLink>
              {has('machinists:read') && <NavLink
                to="/ppc/machinists"
                title="Machinists"
                className={({ isActive }) =>
                  tw(`nav-link nav-sublink ${isActive ? "active" : ""}`)
                }
              >
                <HardHat size={16} />
                <span>Machinists</span>
              </NavLink>}
            </div>
          </div>}
          {has('projects:read') && <NavLink to="/director" title="Director" className={({ isActive }) => tw(`nav-link ${isActive && !location.pathname.startsWith('/director/vendors') ? 'active' : ''}`)}><Factory size={17} /><span>Director</span></NavLink>}
          {has('vendors:create') && <NavLink to="/director/vendors" title="Vendors" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Truck size={17} /><span>Vendors</span></NavLink>}
          {has('quality:read') && <NavLink to="/quality" title="Quality" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><BadgeCheck size={17} /><span>Quality</span></NavLink>}
          {isAssembly && <NavLink to="/assembly" title="Assembly" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}><Boxes size={17} /><span>Assembly</span></NavLink>}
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
            {(canDesigner || canPpc) && <MachinePicker />}
            <nav className={tw("topbar-breadcrumb")} aria-label="Breadcrumb">
              <span className={tw("crumb-icon")} aria-hidden="true"><SectionIcon size={15} /></span>
              <span>Workspace</span>
              {area && area !== crumb && <><ChevronRight size={14} className={tw("breadcrumb-slash")} aria-hidden="true" /><span>{area}</span></>}
              <ChevronRight size={14} className={tw("breadcrumb-slash")} aria-hidden="true" />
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
            <Route path="/designer" element={canDesigner ? (state.machines.length ? <DesignerPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc" element={canPpc ? (state.machines.length ? <PpcPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/quotations" element={canPpc ? (state.machines.length ? <QuotationPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/orders" element={canPpc ? (state.machines.length ? <OrderPage /> : <NoPublishedMachine />) : <AccessDenied />} />
            <Route path="/ppc/vendors" element={canPpc ? <VendorListPage /> : <AccessDenied />} />
            <Route path="/ppc/vendors/:code" element={canPpc ? <VendorDetailPage /> : <AccessDenied />} />
            <Route path="/ppc/machinists" element={has('machinists:read') ? <MachinistsPage /> : <AccessDenied />} />
            <Route path="/quality" element={has('quality:read') ? <QualityPage /> : <AccessDenied />} />
            {/* The Assembly board arrives in a later phase; until then the role keeps an empty page. */}
            <Route path="/assembly" element={isAssembly ? <BlankWorkspace /> : <AccessDenied />} />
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
