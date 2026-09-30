import { tw } from "../shared/styles/classes";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  ClipboardList,
  Factory,
  LayoutGrid,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  ShieldCheck,
  Sun,
  Truck,
  X,
} from "lucide-react";
import { DesignerPage } from "../features/designer/Designer";
import { PpcPage } from "../features/ppc/Ppc";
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

function ThemeControl({
  theme,
  onToggle,
  className = "",
}: {
  theme: Theme;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`${tw("theme-toggle")} ${className}`}
      onClick={onToggle}
      aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
      aria-pressed={theme === "dark"}
      title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
    >
      {theme === "light" ? <Moon size={17} /> : <Sun size={17} />}
      <span>{theme === "light" ? "Dark mode" : "Light mode"}</span>
    </button>
  );
}

export function App() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [theme, setTheme] = useState<Theme>(savedTheme);
  const contentRef = useRef<HTMLElement>(null);
  const location = useLocation();
  const { state, notice, dismissNotice, resetDemo } = useDemo();
  const isDesigner = location.pathname.startsWith("/designer");
  const user = isDesigner ? demoUsers.designer : demoUsers.ppc;
  const section = isDesigner
    ? "Designer"
    : location.pathname.includes("/vendors")
      ? "Vendor directory"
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
          <ThemeControl
            theme={theme}
            onToggle={() =>
              setTheme((value) => (value === "light" ? "dark" : "light"))
            }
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
          <NavLink
            to="/ppc"
            end
            title="PPC"
            className={({ isActive }) =>
              tw(`nav-link ${isActive ? "active" : ""}`)
            }
          >
            <ClipboardList size={18} />
            <span>PPC</span>
            <span className={tw("nav-count")}>
              {
                machineParts.filter(
                  (part) =>
                    part.kind === "MFG" &&
                    part.drawing &&
                    part.ppc.route === "Unassigned",
                ).length
              }
            </span>
          </NavLink>
          <NavLink
            to="/ppc/vendors"
            title="Vendors"
            className={({ isActive }) =>
              tw(`nav-link ${isActive ? "active" : ""}`)
            }
          >
            <Truck size={18} />
            <span>Vendors</span>
          </NavLink>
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
              <span>Every saved edit keeps a reason.</span>
            </div>
          </div>
        </div>
        <ThemeControl
          theme={theme}
          onToggle={() =>
            setTheme((value) => (value === "light" ? "dark" : "light"))
          }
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
