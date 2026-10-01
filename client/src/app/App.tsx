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
  Boxes,
  ChevronDown,
  ClipboardList,
  Factory,
  LayoutGrid,
  ListChecks,
  Moon,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  ReceiptText,
  ShieldCheck,
  Sun,
  Truck,
  X,
} from "lucide-react";
import { DesignerPage } from "../features/designer/Designer";
import { PpcPage } from "../features/ppc/Ppc";
import { QuotationPage } from "../features/ppc/Quotations";
import { OrderPage } from "../features/ppc/Orders";
import { VendorDetailPage, VendorListPage } from "../features/ppc/Vendors";
import { demoUsers } from "../data/demo";
import { MachinePicker } from "../shared/components/MachinePicker";
import { useDemo } from "../state/store";

const futureRoles = [
  "Director",
  "Admin",
  "Mechanist",
  "Quality",
  "Assembly",
  "Electrical",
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

export function App() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [theme, setTheme] = useState<Theme>(savedTheme);
  const contentRef = useRef<HTMLElement>(null);
  const location = useLocation();
  const { state, notice, dismissNotice, resetDemo } = useDemo();
  const isDesigner = location.pathname.startsWith("/designer");
  const user = isDesigner ? demoUsers.designer : demoUsers.ppc;
  const inPpc = location.pathname.startsWith("/ppc");
  const [ppcOpen, setPpcOpen] = useState(inPpc);
  const section = isDesigner
    ? "Designer"
    : location.pathname.includes("/vendors")
      ? "Vendor directory"
      : location.pathname.includes("/quotations")
        ? "Get quotation"
        : location.pathname.includes("/orders")
          ? "Order"
          : "PPC";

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

  return (
    <div
      className={tw("app-shell")}
      data-collapsed={sidebarCollapsed ? "true" : "false"}
    >
      <aside className={tw("sidebar")}>
        <div className={tw("sidebar-brand-row")}>
          <Link
            className={tw("brand")}
            to="/designer"
            aria-label="Denso Tech home"
          >
            <div className={tw("brand-mark")}>
              <span>D</span>
            </div>
            <div className={tw("brand-wordmark")}>
              <strong>
                DENSO<span>TECH</span>
              </strong>
              <small>OPERATIONS</small>
            </div>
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
        <div className={tw("sidebar-project")}>
          <div className={tw("project-icon")}>
            <Factory size={18} />
          </div>
          <div>
            <span>MACHINE</span>
            <strong>{state.selectedMachineCode}</strong>
          </div>
        </div>
        <nav className={tw("sidebar-nav")} aria-label="Primary navigation">
          <div className={tw("nav-label")}>WORKSPACES</div>
          <NavLink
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
          </NavLink>
          <button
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
          </button>
          <div id="ppc-nav" className={tw("nav-sub")} data-open={ppcOpen}>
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
            </div>
          </div>
          <div className={tw("nav-label future-label")}>FUTURE WORKSPACES</div>
          {futureRoles.map((role) => (
            <span
              className={tw("nav-link disabled")}
              key={role}
              title="Planned for a later phase"
            >
              <Boxes size={17} />
              <span>{role}</span>
              <small>SOON</small>
            </span>
          ))}
        </nav>
        <div className={tw("sidebar-bottom")}>
          <div className={tw("sidebar-info")}>
            <ShieldCheck size={18} />
            <div>
              <strong>Traceable changes</strong>
              <span>Every save is logged; overwrites keep a reason.</span>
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
        <header className={tw("topbar")}>
          <div className={tw("topbar-leading")}>
            <MachinePicker />
            <div className={tw("topbar-breadcrumb")}>
              <span>Workspace</span>
              <span className={tw("breadcrumb-slash")}>/</span>
              <strong>{section}</strong>
            </div>
          </div>
          <div className={tw("topbar-actions")}>
            <button
              type="button"
              className={tw("topbar-icon")}
              aria-label="Reset local data"
              title="Reset local data"
              onClick={() => {
                if (
                  window.confirm("Reset all locally saved changes and files?")
                )
                  resetDemo();
              }}
            >
              <RotateCcw size={17} />
            </button>
            <div className={tw("user-divider")} />
            <div className={tw("user-avatar")}>{user.initials}</div>
            <div className={tw("user-detail")}>
              <strong>{user.name}</strong>
              <span>{user.role}</span>
            </div>
          </div>
        </header>
        <main ref={contentRef} className={tw("page-content")}>
          <Routes>
            <Route path="/" element={<Navigate to="/designer" replace />} />
            <Route path="/designer" element={<DesignerPage />} />
            <Route path="/ppc" element={<PpcPage />} />
            <Route path="/ppc/quotations" element={<QuotationPage />} />
            <Route path="/ppc/orders" element={<OrderPage />} />
            <Route path="/ppc/vendors" element={<VendorListPage />} />
            <Route path="/ppc/vendors/:code" element={<VendorDetailPage />} />
            <Route
              path="*"
              element={
                <div className={tw("surface not-found")}>
                  <h1>Page not found</h1>
                  <p>This route does not exist.</p>
                  <Link to="/designer" className={tw("button button-primary")}>
                    Go to Designer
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
