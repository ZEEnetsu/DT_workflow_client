import { I } from '../shared/ui/icons'
import { Link, Navigate, Route, Routes, useLocation, type Location } from 'react-router'
import { AssemblyPage } from '../features/assembly/AssemblyPage'
import { AllBatchesPage } from '../features/batches/AllBatchesPage'
import { DesignerPage } from '../features/designer/Designer'
import { AccountsPage } from '../features/developer/AccountsPage'
import { DevicesPage } from '../features/developer/DevicesPage'
import { MatrixPage } from '../features/developer/MatrixPage'
import { SecurityLogPage } from '../features/developer/SecurityLogPage'
import { SettingsPage } from '../features/developer/SettingsPage'
import { DirectorPage } from '../features/director/Director'
import { EmployeesPage } from '../features/director/Employees'
import { DirectorMachinesPage } from '../features/director/Machines'
import { PartJourneyPage } from '../features/director/PartJourney'
import { RevisionsPage } from '../features/director/Revisions'
import { DirectorVendorsPage } from '../features/director/Vendors'
import { MachinePlanningPage } from '../features/ppc/MachinePlanning'
import { MachiningPage } from '../features/ppc/Machining'
import { MachinistsPage } from '../features/ppc/Machinists'
import { OperationPlanningPage } from '../features/ppc/OperationRouteSheet'
import { OrderPage } from '../features/ppc/Orders'
import { PpcPage } from '../features/ppc/Ppc'
import { QualityReturnsPage } from '../features/ppc/QualityReturns'
import { QuotationPage } from '../features/ppc/Quotations'
import { ReceivingPage } from '../features/ppc/Receiving'
import { VendorDetailPage, VendorListPage } from '../features/ppc/Vendors'
import { QualityPage } from '../features/quality/QualityPage'
import { RegisterPage } from '../features/register/RegisterPage'
import { StdPurchase } from '../features/std/StdPurchase'
import { StdPurchaseMinor } from '../features/std/StdPurchaseMinor'
import { StdWorkspace } from '../features/std/StdWorkspace'
import { tw } from '../shared/styles/classes'
import { useAuth } from '../state/auth'
import { useDemo } from '../state/store'

function NoPublishedMachine() { return <section className="p-10 text-center"><I.factory size={32} className="mx-auto mb-4 text-muted" /><h1 className="text-head font-semibold">Waiting for a published project</h1><p className="mt-2 text-body text-muted">The Director creates and publishes the machine first. Designer then imports MFG; Electrical Head imports STD.</p></section> }
function AccessDenied() { return <div className="p-8 text-ink"><h1 className="text-title font-semibold">Access denied</h1><p className="mt-2 text-body text-muted">Your account cannot open this workspace.</p></div> }
/** A renamed page: old links (and saved notices) land on the new path with their query and hash intact. */
function MovedTo({ to }: { to: string }) { const { search, hash } = useLocation(); return <Navigate to={{ pathname: to, search, hash }} replace /> }

/** Every page of the signed-in app. Each open tab draws the page of its own location. */
export function Pages({ home, location }: { home: string; location: Location }) {
  const { profile, has } = useAuth()
  const { state } = useDemo()
  const canPpc = has('parts.planning:write')
  const published = state.machines.length > 0
  return <Routes location={location}>
    <Route path="/" element={<Navigate to={home} replace />} />
    <Route path="/login" element={<Navigate to={home} replace />} />
    <Route path="/director/*" element={has('projects:read') ? <DirectorPage /> : <AccessDenied />} />
    <Route path="/director/vendors" element={has('vendors:delete') ? <DirectorVendorsPage /> : <AccessDenied />} />
    <Route path="/director/vendors/:code" element={has('vendors:delete') ? <DirectorVendorsPage /> : <AccessDenied />} />
    <Route path="/director/machines" element={has('shopmachines:write') ? <DirectorMachinesPage /> : <AccessDenied />} />
    <Route path="/director/revisions" element={has('revisions:decide') ? <RevisionsPage /> : <AccessDenied />} />
    <Route path="/director/po-register" element={has('orders:cancel') ? <RegisterPage kind="PO" role="director" /> : <AccessDenied />} />
    <Route path="/director/rfq-register" element={has('orders:cancel') ? <RegisterPage kind="RFQ" role="director" /> : <AccessDenied />} />
    <Route path="/director/employees" element={has('employees:read') ? <EmployeesPage /> : <AccessDenied />} />
    <Route path="/director/projects/:code" element={has('projects:read') ? <DirectorPage /> : <AccessDenied />} />
    <Route path="/director/projects/:code/edit" element={has('projects:read') ? <DirectorPage /> : <AccessDenied />} />
    <Route path="/director/projects/:code/journey" element={has('projects:read') ? <PartJourneyPage /> : <AccessDenied />} />
    <Route path="/designer" element={has('parts.design:write') ? (published ? <DesignerPage /> : <NoPublishedMachine />) : <AccessDenied />} />
    <Route path="/electrical" element={has('std:import') ? <StdWorkspace /> : <AccessDenied />} />
    <Route path="/purchase" element={has('std:purchase') ? <Navigate to="/purchase/main" replace /> : <AccessDenied />} />
    <Route path="/purchase/main" element={has('std:purchase') ? <StdPurchase page="main" /> : <AccessDenied />} />
    <Route path="/purchase/quotations" element={has('std:purchase') ? <StdPurchase page="quotations" /> : <AccessDenied />} />
    <Route path="/purchase/orders" element={has('std:purchase') ? <StdPurchase page="orders" /> : <AccessDenied />} />
    <Route path="/purchase/po-register" element={has('std:purchase') ? <RegisterPage kind="PO" role="purchase" /> : <AccessDenied />} />
    <Route path="/purchase/rfq-register" element={has('std:purchase') ? <RegisterPage kind="RFQ" role="purchase" /> : <AccessDenied />} />
    <Route path="/purchase/receiving" element={has('std:purchase') ? <StdPurchase page="receiving" /> : <AccessDenied />} />
    <Route path="/purchase/vendors" element={has('std:purchase') && has('vendors:read') ? <DirectorVendorsPage mode="purchase" /> : <AccessDenied />} />
    <Route path="/purchase/vendors/:code" element={has('std:purchase') && has('vendors:read') ? <DirectorVendorsPage mode="purchase" /> : <AccessDenied />} />
    <Route path="/purchase-minor" element={has('std:minor:receive') ? <StdPurchaseMinor /> : <AccessDenied />} />
    <Route path="/ppc" element={canPpc ? (published ? <PpcPage /> : <NoPublishedMachine />) : <AccessDenied />} />
    <Route path="/ppc/operations" element={canPpc ? (published ? <OperationPlanningPage /> : <NoPublishedMachine />) : <AccessDenied />} />
    <Route path="/ppc/machinist-plan" element={<MovedTo to="/ppc/machines" />} />
    <Route path="/ppc/machines" element={canPpc ? <MachinePlanningPage /> : <AccessDenied />} />
    <Route path="/ppc/machines/:id" element={canPpc ? <MachinePlanningPage /> : <AccessDenied />} />
    <Route path="/ppc/quotations" element={canPpc ? (published ? <QuotationPage /> : <NoPublishedMachine />) : <AccessDenied />} />
    <Route path="/ppc/orders" element={canPpc ? (published ? <OrderPage /> : <NoPublishedMachine />) : <AccessDenied />} />
    <Route path="/ppc/po-register" element={canPpc ? <RegisterPage kind="PO" role="ppc" /> : <AccessDenied />} />
    <Route path="/ppc/rfq-register" element={canPpc ? <RegisterPage kind="RFQ" role="ppc" /> : <AccessDenied />} />
    <Route path="/ppc/receiving" element={canPpc ? (published ? <ReceivingPage /> : <NoPublishedMachine />) : <AccessDenied />} />
    <Route path="/ppc/deliveries" element={<MovedTo to="/ppc/receiving" />} />
    <Route path="/ppc/machining" element={canPpc ? (published ? <MachiningPage /> : <NoPublishedMachine />) : <AccessDenied />} />
    <Route path="/ppc/quality-returns" element={has('quality.returns:write') ? (published ? <QualityReturnsPage /> : <NoPublishedMachine />) : <AccessDenied />} />
    <Route path="/ppc/vendors" element={canPpc ? <VendorListPage /> : <AccessDenied />} />
    <Route path="/ppc/vendors/:code" element={canPpc ? <VendorDetailPage /> : <AccessDenied />} />
    <Route path="/ppc/machinists" element={has('machinists:read') ? <MachinistsPage /> : <AccessDenied />} />
    <Route path="/quality" element={has('quality:read') ? <QualityPage /> : <AccessDenied />} />
    <Route path="/assembly" element={has('assembly:read') ? <AssemblyPage /> : <AccessDenied />} />
    <Route path="/batches" element={has('parts:read') || has('quality:read') || has('assembly:read') ? <AllBatchesPage /> : <AccessDenied />} />
    <Route path="/developer" element={profile?.user.roles.includes('developer') ? <Navigate to="/developer/devices" replace /> : <AccessDenied />} />
    {/* The Admin workspace became the Developer panel. */}
    <Route path="/admin" element={<MovedTo to="/developer" />} />
    <Route path="/developer/devices" element={has('devices:manage') ? <DevicesPage /> : <AccessDenied />} />
    <Route path="/developer/accounts" element={has('users:read') ? <AccountsPage /> : <AccessDenied />} />
    <Route path="/developer/matrix" element={has('devices:manage') ? <MatrixPage /> : <AccessDenied />} />
    <Route path="/developer/settings" element={has('security:read') ? <SettingsPage /> : <AccessDenied />} />
    <Route path="/developer/log" element={has('security:read') ? <SecurityLogPage /> : <AccessDenied />} />
    <Route path="*" element={<div className={tw('not-found')}>
      <h1>Page not found</h1>
      <p>This route does not exist.</p>
      <Link to={home} className={tw('button button-primary')}>Go to workspace</Link>
    </div>} />
  </Routes>
}
