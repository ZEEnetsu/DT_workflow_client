import { useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import { batchLine } from '../domain/batches'
import { ChangePasswordScreen } from '../features/auth/ChangePassword'
import { LegalPage } from '../features/auth/Legal'
import { LoginPage } from '../features/auth/Login'
import { deviceMode, useDevice } from '../features/device/DeviceContext'
import { useDeviceHeartbeat } from '../features/device/device-session'
import { needsRequest, RequestScreen } from '../features/device/RequestScreen'
import { ShopFloorApp } from '../features/floor/ShopFloorApp'
import { StdOrderPicker, StdOrderProvider, useStdOrder } from '../features/std/StdOrderScope'
import { MachinePicker } from '../shared/components/MachinePicker'
import { useOnChange } from '../shared/hooks/useOnChange'
import { tw } from '../shared/styles/classes'
import { Hints } from '../shared/ui/Hints'
import { Toast } from '../shared/ui/Toast'
import { useAuth } from '../state/auth'
import { countCells, useDemo, type SheetId } from '../state/store'
import { Frame, SinglePageFrame, type Picker, type Theme } from './frame/Frame'
import { FindAnything } from './frame/FindAnything'
import { EXTRA_PAGES, menuFor, pageOf, type MenuGroup } from './frame/menu'
import { useMenuCounts } from './frame/useMenuCounts'
import { useTabs } from './frame/useFrame'
import { Pages } from './pages'

/** Pages whose changes are kept in the store until they are saved. */
const SHEETS: Record<string, SheetId | undefined> = {
  '/designer': 'Designer', '/ppc': 'PPC', '/ppc/receiving': 'PPC', '/ppc/machining': 'PPC', '/ppc/quotations': 'Quotation', '/ppc/operations': 'Operations',
}
const themeKey = 'denso-tech-color-mode'

function savedTheme(): Theme {
  try { return window.localStorage.getItem(themeKey) === 'dark' ? 'dark' : 'light' } catch { return 'light' }
}

type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void) => unknown }

// Legal pages are public: they open the same way before and after sign-in.
export function App() {
  return <><Routes>
    <Route path="/privacy" element={<LegalPage doc="privacy" />} />
    <Route path="/terms" element={<LegalPage doc="terms" />} />
    <Route path="*" element={<SessionApp />} />
  </Routes><Hints /></>
}

function SessionApp() {
  const { status, signOutIntent, profile } = useAuth()
  if (status === 'loading') return <main className="grid min-h-dvh place-items-center bg-page text-ink" role="status">Checking session…</main>
  if (status === 'signed-out') return <Routes><Route path="/login" element={<DeviceGate />} /><Route path="*" element={<Navigate to={signOutIntent === 'switch' ? '/login?switch=1' : signOutIntent === 'logout' ? '/login?signed-out=1' : '/login'} replace />} /></Routes>
  if (profile?.mustChangePassword) return <ChangePasswordScreen />
  // The shop-floor screen is the whole app for its account: no menu, no other pages.
  if (['shopfloor', 'mechanist'].includes(profile?.activeRole ?? profile?.user.roles[0] ?? '')) return <ShopFloorApp />
  return <StdOrderProvider key={profile?.activeRole ?? profile?.user.id}><WorkspaceApp /></StdOrderProvider>
}

/**
 * Before sign-in: while the device lock is enforced, a browser that isn't an approved device gets the request
 * screen, never the login form. The server refuses such a sign-in either way.
 */
function DeviceGate() {
  const { check } = useDevice()
  const [skipFailed, setSkipFailed] = useState(false)
  if (check.status === 'checking') return <main className="grid min-h-dvh place-items-center bg-page text-ink" role="status">Checking this device…</main>
  if (needsRequest(check) || (check.status === 'failed' && !skipFailed)) return <RequestScreen onContinue={() => setSkipFailed(true)} />
  return <LoginPage />
}

function WorkspaceApp() {
  const { profile, has } = useAuth()
  const { check } = useDevice()
  useDeviceHeartbeat(deviceMode(check), true)
  const location = useLocation()
  const navigate = useNavigate()
  const previousRole = useRef(profile?.activeRole)
  useEffect(() => {
    const role = profile?.activeRole
    if (!role || previousRole.current === role) return
    previousRole.current = role
    const workspace = profile?.workspaces[0]
    if (workspace && !location.pathname.startsWith(`/${role}`)) navigate(workspace.path, { replace: true })
  }, [profile?.activeRole, profile?.workspaces, location.pathname, navigate])
  const { ready, loadError, refresh, notices, dismissNotice } = useDemo()
  const [theme, setTheme] = useState<Theme>(savedTheme)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { window.localStorage.setItem(themeKey, theme) } catch { /* Browser storage is optional. */ }
  }, [theme])

  // The new theme spreads in a circle from the switch where the browser supports view transitions.
  const toggleTheme = (origin: HTMLElement) => {
    const next: Theme = theme === 'light' ? 'dark' : 'light'
    const apply = () => {
      document.documentElement.dataset.theme = next
      flushSync(() => setTheme(next))
    }
    const transitions = document as ViewTransitionDocument
    if (!transitions.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(); return }
    const rect = origin.getBoundingClientRect()
    const root = document.documentElement.style
    root.setProperty('--theme-x', `${rect.left + rect.width / 2}px`)
    root.setProperty('--theme-y', `${rect.top + rect.height / 2}px`)
    transitions.startViewTransition(apply)
  }

  if ((has('parts.design:write') || has('parts.planning:write')) && !ready) return <main className="grid min-h-dvh place-items-center bg-page p-5 text-ink" role="status">{loadError
    ? <div className="max-w-lg rounded-2xl bg-surface p-6 shadow-[var(--float)]"><h1 className="text-head font-semibold">Workspace unavailable</h1><p className="mt-2 text-body text-problem-ink">{loadError}</p><button className={`${tw('button button-primary')} mt-4`} onClick={() => void refresh().catch(() => undefined)}>Retry</button></div>
    : 'Loading workspace…'}</main>

  const home = profile?.workspaces[0]?.path ?? `/${profile?.activeRole ?? profile?.user.roles[0] ?? ''}`
  const menu = menuFor(has, !!profile?.user.roles.includes('developer'))
  // One page needs no menu and no tabs.
  const single = menu.length === 1 && menu[0].key === 'minor'
  return <>
    {single
      ? <SinglePageFrame title="Purchase Minor" home={home} theme={theme} onTheme={toggleTheme}><Pages home={home} location={location} /></SinglePageFrame>
      : <Workbench {...{ menu, home, theme }} owner={`${profile?.user.id}.${profile?.activeRole ?? ''}`} onTheme={toggleTheme} />}
    {notices.length > 0 && <div className="ui-toasts">{notices.map((item) => <Toast key={item.id} signal={item.kind === 'error' ? 'problem' : 'done'} onClose={() => dismissNotice(item.id)}>{item.text}</Toast>)}</div>}
  </>
}

function Workbench({ menu, home, owner, theme, onTheme }: { menu: MenuGroup[]; home: string; owner: string; theme: Theme; onTheme: (origin: HTMLElement) => void }) {
  const { has } = useAuth()
  const { state, scope, drafts, clearPatches } = useDemo()
  const std = useStdOrder()
  const location = useLocation()
  const counts = useMenuCounts(has)
  const extra = has('parts:read') || has('quality:read') || has('assembly:read') ? EXTRA_PAGES : []
  const pages = [...menu.flatMap((group) => group.pages), ...extra]
  const tabs = useTabs(pages, owner, home, (page) => {
    const sheet = SHEETS[page]
    return sheet && countCells(drafts[sheet].patches) > 0 ? { id: sheet, discard: () => clearPatches(sheet) } : undefined
  })
  useOnChange([std.discardNonce], () => tabs.forget((page) => page === '/electrical' || page.startsWith('/purchase/')))

  const path = location.pathname
  // Quality returns and Machine planning cover every order, and "All batches" is the full list, so the picker steps aside there.
  const everyOrder = path === '/ppc/quality-returns' || path.startsWith('/ppc/machines') || path === '/batches'
  const onStdPage = path === '/electrical' || (path.startsWith('/purchase/') && !path.startsWith('/purchase/vendors'))
  const batch = state.machines.find((machine) => machine.code === state.selectedMachineCode)
  const stdOrder = std.orders.find((order) => order.code === std.code)
  let picker: Picker | undefined
  if (has('std:read') && onStdPage) picker = { node: <StdOrderPicker />, chosen: stdOrder ? `${stdOrder.code} ${stdOrder.name}` : 'No order' }
  else if ((has('parts.design:write') || has('parts.planning:write')) && !everyOrder) picker = {
    node: <MachinePicker />,
    chosen: !batch ? state.selectedMachineCode || 'No order' : scope === 'model' ? `${batch.code} ${batch.name}` : `${batch.firstSerial ?? batch.code} ${batchLine(batch).name}`,
  }
  const draw = (at: typeof location): ReactNode => <Pages home={home} location={at} />

  return <Frame {...{ menu, counts, home, theme, onTheme, picker }} tabs={{ ...tabs, label: (page) => pageOf(pages, page)! }} order={`${state.selectedMachineCode}|${std.code}`} outside={draw(location)}
    find={(close) => <FindAnything {...{ menu, counts }} page={tabs.page} open={tabs.open} onClose={close} />}>{draw}</Frame>
}
