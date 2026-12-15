import { useEffect, useState } from 'react'
import { Cog, Pencil, Plus, UserX, Wrench, Zap } from 'lucide-react'
import { OPERATION_TYPES } from '../../domain/operations'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ListHeader } from '../../shared/components/ListHeader'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { PageHeading, SearchBox, shortDate, StatCard, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { MachineDialog } from '../machines/MachineDialog'
import { listShopMachines, type ShopMachineEntry } from '../machines/machines-api'

const filterFields: FilterField<ShopMachineEntry>[] = [{ key: 'type', label: 'Type', values: (machine) => [machine.type], order: OPERATION_TYPES }]
const typeRank = (type: string) => (OPERATION_TYPES as readonly string[]).indexOf(type)

/** Who runs a machine, as the Director sees it: PPC chooses the person in Machine settings. */
function Runner({ machine }: { machine: ShopMachineEntry }) {
  if (machine.quick) return <span className={tw('muted-cell')}>Shared · whoever is free</span>
  if (!machine.machinist) return <StatusBadge tone="amber">No machinist yet</StatusBadge>
  return <span className="flex min-w-0 flex-col"><strong className="truncate text-ink">{machine.machinist.name}</strong><span className="text-[11px] text-muted">{machine.machinist.code}{machine.machinist.removed ? ' · removed from the directory' : ''}</span></span>
}

/**
 * The Director's machine directory: every physical machine, who runs it and how much open work it has. Only the
 * Director adds a machine or changes its code, type or setup time; PPC picks the machinist and marks availability.
 */
export function DirectorMachinesPage() {
  const [machines, setMachines] = useState<ShopMachineEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<ShopMachineEntry | 'new' | null>(null)
  const [view, setView] = useState<'Active' | 'Out of service'>('Active')
  const [search, setSearch] = useState('')
  useEffect(() => {
    let live = true
    listShopMachines().then((result) => { if (live) setMachines(result.machines) }).catch((failure) => { if (live) setError(failure.message) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [])
  const counts = { Active: machines.filter((machine) => machine.status === 'Active').length, 'Out of service': machines.filter((machine) => machine.status !== 'Active').length }
  const query = search.trim().toLowerCase()
  const inView = machines.filter((machine) => machine.status === view && (!query || [machine.code, machine.type, machine.machinist?.name, machine.machinist?.code].join(' ').toLowerCase().includes(query)))
  const filters = useListFilters(filterFields, inView)
  const visible = filters.apply(inView).sort((a, b) => typeRank(a.type) - typeRank(b.type) || a.code.localeCompare(b.code, undefined, { numeric: true }))
  const unstaffed = machines.filter((machine) => !machine.quick && machine.status === 'Active' && !machine.machinist).length
  const open = machines.reduce((sum, machine) => sum + machine.openOperations, 0)
  const saved = (list: ShopMachineEntry[], id: string) => {
    const machine = list.find((item) => item.id === id)
    setMachines(list); setNotice(machine ? `${machine.code} ${editing === 'new' ? 'added' : 'saved'}.${editing === 'new' && !machine.quick ? ' PPC picks its machinist in Machine settings.' : ''}` : 'Machine saved.')
    if (machine) setView(machine.status)
    setEditing(null)
  }
  return <>
    <PageHeading eyebrow="DIRECTOR / MACHINES" title="Machine directory" aside={<button type="button" className={tw('button button-primary')} onClick={() => { setNotice(''); setEditing('new') }}><Plus size={16} />Add machine</button>} />
    <PersistentMessage scope="director-machines-error" text={error} onDismiss={() => setError('')} className="mb-4 rounded-xl bg-danger-soft p-4 text-sm text-danger-ink" />
    <PersistentMessage scope="director-machines-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-sm text-positive-ink" />
    {loading ? <p role="status" className="p-6 text-muted">Loading machines…</p> : <>
      <div className={tw('stat-grid')}>
        <StatCard icon={<Cog size={18} />} label="Machines" value={machines.length} detail={`${counts.Active} active · ${machines.filter((machine) => machine.quick).length} quick`} />
        <StatCard icon={<UserX size={18} />} label="Without a machinist" value={unstaffed} detail={unstaffed ? 'PPC picks them in Machine settings' : 'Every planned machine is staffed'} tone={unstaffed ? 'amber' : 'green'} />
        <StatCard icon={<Wrench size={18} />} label="Out of service" value={counts['Out of service']} detail="Marked by PPC" tone={counts['Out of service'] ? 'red' : 'green'} />
        <StatCard icon={<Zap size={18} />} label="Open operations" value={open} detail="Routed to a machine, not finished" tone="purple" />
      </div>
      <section className={tw('surface table-surface')}>
        <ListHeader
          title="Machines"
          count={counts[view]}
          download={{ name: view === 'Active' ? 'Machines' : 'Machines out of service' }}
          tabs={<div className={tw('segmented')} role="tablist" aria-label="Machine availability">{(['Active', 'Out of service'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={view === item} onClick={() => setView(item)}>{item} <span>{counts[item]}</span></button>)}</div>}
          search={<SearchBox value={search} onChange={setSearch} placeholder="Search code, type or machinist" />}
          filters={filters}
        />
        <ScrollableTable><table className={tw('data-table vendor-table')}><thead><tr><th className={tw('sticky-col sticky-head')}>Code</th><th>Type</th><th>Machinist</th><th>Setup</th><th>Open operations</th><th>Status</th><th>Updated</th><th className={tw('action-col')} data-export="skip">Edit</th></tr></thead><tbody>{visible.map((machine) => <tr key={machine.id}>
          <td className={tw('sticky-col sticky-body')}><span className={tw('part-code')}>{machine.code}</span></td>
          <td><span className="flex flex-wrap items-center gap-1.5"><b className="text-ink">{machine.type}</b>{machine.quick && <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-accent-ink">Quick</span>}</span></td>
          <td data-export-value={machine.quick ? 'Shared' : machine.machinist?.name ?? 'None'}><Runner machine={machine} /></td>
          <td className="tabular-nums">{machine.setupMinutes} min</td>
          <td className="tabular-nums">{machine.openOperations || <span className={tw('muted-cell')}>0</span>}</td>
          <td><StatusBadge tone={machine.status === 'Active' ? 'green' : 'red'}>{machine.status}</StatusBadge></td>
          <td>{shortDate(machine.updatedAt ?? machine.createdAt)} · {machine.updatedBy ?? machine.createdBy}</td>
          <td className={tw('action-col')} data-export="skip"><button type="button" className={tw('table-action')} aria-label={`Edit ${machine.code}`} title={`Edit ${machine.code}`} onClick={() => { setNotice(''); setEditing(machine) }}><Pencil size={15} /></button></td>
        </tr>)}</tbody></table></ScrollableTable>
        {!visible.length && <p className="p-8 text-center text-sm text-muted">{query || filters.active ? 'No matching machines.' : view === 'Active' ? 'No machines yet. Add the first one.' : 'No machine is out of service.'}</p>}
      </section>
    </>}
    {editing && <MachineDialog machine={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={saved} />}
  </>
}
