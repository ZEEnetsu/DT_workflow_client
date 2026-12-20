import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { Building2, Factory, Package } from 'lucide-react'
import { modelCodeOf } from '../../domain/orders'
import { ppcStatus } from '../../domain/ppc-stages'
import type { Batch, Vendor } from '../../domain/types'
import { listProjects, type Project } from '../../features/director/api'
import { listVendors } from '../../features/director/vendors-api'
import { useStdOrder } from '../../features/std/StdOrderScope'
import { getBatches } from '../../lib/batches-api'
import { batchCode, batchNote } from '../../shared/components/BatchPicker'
import { useAuth } from '../../state/auth'
import { useDemo } from '../../state/store'
import { FindWindow, type FindGroup, type Finding } from './Find'
import type { MenuCounts, MenuGroup } from './menu'

/** Pages that show the order of the header; on the others a found order opens Production planning. */
const ORDER_PAGES = ['/ppc', '/ppc/operations', '/ppc/quotations', '/ppc/orders', '/ppc/receiving', '/ppc/machining']

/** What this account may open anyway, found by typing: its pages, orders, the parts of the open order and vendors. */
export function FindAnything({ menu, counts, page, open, onClose }: {
  menu: readonly MenuGroup[]
  counts: MenuCounts
  /** The page in front. */
  page?: string
  open: (page: string) => void
  onClose: () => void
}) {
  const { has } = useAuth()
  const { state, selectMachine } = useDemo()
  const std = useStdOrder()
  const navigate = useNavigate()
  const pages = menu.flatMap((group) => group.pages)
  const planner = has('parts.planning:write'), designer = has('parts.design:write'), director = has('projects:read')
  const floor = pages.find((item) => item.to === page && ['/quality', '/assembly'].includes(item.to)) ?? pages.find((item) => ['/quality', '/assembly'].includes(item.to))
  const vendorPage = pages.find((item) => item.to.endsWith('/vendors'))?.to

  // What the app doesn't hold already comes from the lists those pages load as well.
  const [more, setMore] = useState<{ projects?: Project[]; batches?: Batch[]; vendors?: readonly Vendor[]; missing: string[] } | null>(null)
  useEffect(() => {
    let gone = false
    const missing: string[] = []
    const get = <T,>(wanted: unknown, name: string, load: () => Promise<T>) => wanted ? load().catch(() => { missing.push(name); return undefined }) : undefined
    void Promise.all([
      get(director, 'orders', () => listProjects().then((result) => result.projects)),
      get(floor && !planner, 'orders', getBatches),
      get(vendorPage && !planner, 'vendors', () => listVendors().then((result) => result.vendors)),
    ]).then(([projects, batches, vendors]) => { if (!gone) setMore({ projects, batches, vendors, missing: [...new Set(missing)] }) })
    return () => { gone = true }
  }, [])

  const pick = (code: string, at: readonly string[], to: string) => { if (selectMachine(code) && !at.includes(page ?? '')) open(to) }
  const orders: Finding[] = planner ? state.machines.map((batch) => ({ key: batch.code, label: `${batchCode(batch)} ${batch.name}`, line: `${batchNote(batch)}${batch.status === 'Active' ? '' : `, ${batch.status}`}`, icon: Factory, go: () => pick(batch.code, ORDER_PAGES, '/ppc') }))
    : designer ? (state.models ?? state.machines).map((model) => ({ key: model.code, label: `${modelCodeOf(model.code)} ${model.name}`, line: model.status, icon: Factory, go: () => pick(model.code, ['/designer'], '/designer') }))
    : director ? (more?.projects ?? []).filter((project) => project.status !== 'Deleted').map((project) => ({ key: project.code, label: `${project.code} ${project.name}`, line: [project.client?.kind === 'internal' ? 'Internal' : project.client?.company, project.status].filter(Boolean).join(', '), icon: Factory, go: () => navigate(`/director/projects/${encodeURIComponent(project.code)}`) }))
    : has('std:read') ? std.orders.map((order) => ({ key: order.code, label: `${order.code} ${order.name}`, line: order.status, icon: Factory, go: () => {
      std.select(order.code)
      const here = pages.some((item) => item.to === page && item.to !== vendorPage)
      if (!here) open(pages[0].to)
    } }))
    : floor ? (more?.batches ?? []).filter((batch) => batch.status !== 'Completed').map((batch) => ({ key: batch.code, label: `${batchCode(batch)} ${batch.name}`, line: batchNote(batch), icon: Factory, go: () => navigate(floor.to, { state: { pickBatch: batch.code } }) }))
    : []
  const parts: Finding[] = planner ? state.parts.filter((part) => part.machineCode === state.selectedMachineCode && part.kind === 'MFG' && part.drawing)
    .map((part) => ({ key: part.id, label: part.partName, line: `${part.partNo}, ${ppcStatus(part).label}`, icon: Package, go: () => navigate(`/ppc?part=${encodeURIComponent(part.id)}`) })) : []
  const vendors: Finding[] = vendorPage ? (planner ? state.vendors : more?.vendors ?? []).filter((vendor) => !vendor.deletedAt)
    .map((vendor) => ({ key: vendor.code, label: vendor.name, line: vendor.code, icon: Building2, go: () => navigate(`${vendorPage}/${encodeURIComponent(vendor.code)}`) })) : []

  const groups: FindGroup[] = [
    { label: 'Pages', brief: true, most: 8, items: menu.flatMap((group) => group.pages.map((item) => ({ key: item.to, label: item.label, line: group.label === item.label ? undefined : group.label, icon: item.icon, count: item.count && counts[item.count], go: () => open(item.to) }))) },
    { label: 'Parts of this order', most: 5, atFirst: 0, items: parts },
    { label: 'Vendors', most: 3, atFirst: 0, items: vendors },
    { label: designer ? 'Models' : 'Orders', most: 5, atFirst: 3, items: orders },
  ]
  return <FindWindow groups={groups} busy={!more} missing={more?.missing} onClose={onClose} />
}
