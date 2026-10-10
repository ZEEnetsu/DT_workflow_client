import { useEffect, useRef, useState } from 'react'
import { HardHat, Plus, Trash2, UserMinus, X } from 'lucide-react'
import type { Machinist } from '../../domain/types'
import { BusyIcon, Field, PageHeading, RecordHistory, SearchBox, shortDate } from '../../shared/components/ui'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { tw } from '../../shared/styles/classes'
import { useDemo } from '../../state/store'
import { addMachinist, listMachinists, removeMachinist, type MachinistRoster } from './machinists-api'

const fieldClass = 'w-full rounded-xl bg-input px-3 py-2.5 text-sm text-ink outline outline-1 outline-line focus:outline-accent'
const dialogClass = 'fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-[480px] overflow-auto rounded-2xl bg-surface p-5 text-ink shadow-xl backdrop:bg-black/55 md:p-6'
const labels = { name: 'Name', employeeId: 'Employee ID', status: 'Status' }

function useModal(onClose: () => void, busy: boolean) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return { ref: dialog, onCancel: (event: React.SyntheticEvent) => { event.preventDefault(); if (!busy) onClose() } }
}

function AddMachinistDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (machinist: Machinist) => void }) {
  const [name, setName] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  return <dialog {...modal} aria-labelledby="add-machinist-title" className={dialogClass}>
    <div className="mb-6 flex items-start justify-between gap-4"><div><span className="text-xs font-bold uppercase tracking-widest text-accent">Machinist roster</span><h2 id="add-machinist-title" className="mt-2 text-xl font-bold">Add machinist</h2><p className="mt-2 text-sm text-muted">They can be assigned to in-house parts once raw material is received.</p></div><button type="button" className={tw('icon-button')} aria-label="Close add machinist" disabled={busy} onClick={onClose}><X size={18} /></button></div>
    <form onSubmit={async (event) => { event.preventDefault(); if (busy) return; setBusy(true); setError(''); try { onAdded(await addMachinist(name, employeeId)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not add machinist.') } finally { setBusy(false) } }}>
      <fieldset disabled={busy} className="grid gap-4">
        <Field label="Name"><input className={fieldClass} required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="Employee ID"><input className={fieldClass} required maxLength={40} value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} /></Field>
      </fieldset>
      {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
      <div className="mt-6 flex justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={tw('button button-primary')} disabled={busy}><BusyIcon busy={busy} icon={Plus} />{busy ? 'Adding…' : 'Add machinist'}</button></div>
    </form>
  </dialog>
}

function RemoveMachinistDialog({ machinist, assigned, onClose, onRemoved }: { machinist: Machinist; assigned: number; onClose: () => void; onRemoved: (machinist: Machinist) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  return <dialog {...modal} aria-labelledby="remove-machinist-title" className={dialogClass}>
    <h2 id="remove-machinist-title" className="text-xl font-bold">Remove {machinist.name}?</h2>
    <p className="mt-3 text-sm leading-relaxed text-muted">{machinist.employeeId} can no longer be assigned to new work.{assigned ? ` The ${assigned} ${assigned === 1 ? 'part' : 'parts'} already assigned keep this name, marked as removed.` : ''} The history is kept.</p>
    {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <div className="mt-6 flex justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="button" className={`${tw('button status-red')} border-transparent`} disabled={busy} onClick={async () => { setBusy(true); setError(''); try { onRemoved(await removeMachinist(machinist)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not remove machinist.') } finally { setBusy(false) } }}><BusyIcon busy={busy} icon={UserMinus} />{busy ? 'Removing…' : 'Remove machinist'}</button></div>
  </dialog>
}

/** PPC's machinist roster: who can be assigned in-house work. Removing someone keeps their assignments and history. */
export function MachinistsPage() {
  const { state, refresh } = useDemo()
  const [data, setData] = useState<MachinistRoster>({ machinists: [], history: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<Machinist | null>(null)
  const [view, setView] = useState<'active' | 'removed'>('active')
  const [search, setSearch] = useState('')
  const reload = async () => { setData(await listMachinists()) }
  useEffect(() => { let live = true; listMachinists().then((value) => { if (live) setData(value) }).catch((failure) => { if (live) setError(failure.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [])
  // The workspace carries the roster for the PPC sheet, so refresh it too.
  const changed = (message: string) => { setAdding(false); setRemoving(null); setNotice(message); void Promise.all([reload(), refresh()]).catch((failure) => setError(failure.message)) }
  const assignedTo = (name: string) => state.parts.filter((part) => part.ppc.material?.assignedMachinist === name).length
  const counts = { active: data.machinists.filter((person) => !person.removedAt).length, removed: data.machinists.filter((person) => person.removedAt).length }
  const visible = data.machinists.filter((person) => (view === 'removed') === !!person.removedAt && `${person.employeeId} ${person.name}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name))
  const nameOf = (id: string) => data.machinists.find((person) => person.id === id)?.name ?? 'Machinist'
  const history = data.history.map((event) => ({ ...event, reason: `${event.reason} · ${nameOf(event.machinistId)}` }))
  return <>
    <PageHeading eyebrow="PPC / MACHINISTS" title="Machinists" description="The people PPC can assign in-house parts to, with their employee IDs." aside={<button type="button" className={tw('button button-primary')} onClick={() => { setNotice(''); setAdding(true) }}><Plus size={16} />Add machinist</button>} />
    {error && <p role="alert" className="mb-4 rounded-xl bg-danger-soft p-4 text-sm text-danger-ink">{error}</p>}
    {notice && <p role="status" className="mb-4 rounded-xl bg-positive-soft p-4 text-sm text-positive-ink">{notice}</p>}
    {loading ? <p role="status" className="p-6 text-muted">Loading machinists…</p> : <>
      <section className={`${tw('surface')} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-4 p-5">
          <h2 className="flex items-center gap-2 font-bold"><HardHat size={18} />{counts.active} on the roster</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className={tw('segmented')} role="tablist" aria-label="Machinist status">{(['active', 'removed'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={view === item} onClick={() => setView(item)}>{item === 'active' ? 'Active' : 'Removed'} <span>{counts[item]}</span></button>)}</div>
            <SearchBox value={search} onChange={setSearch} placeholder="Search name or employee ID" />
          </div>
        </div>
        <ScrollableTable><table className={tw('data-table vendor-table')}><thead><tr><th className={tw('sticky-col sticky-head')}>Employee ID</th><th>Name</th><th>{view === 'removed' ? 'Removed' : 'Added'}</th><th className={tw('number-col')}>Assigned parts</th>{view === 'active' && <th className={tw('action-col')}>Action</th>}</tr></thead><tbody>{visible.map((person) => <tr key={person.id}>
          <td className={tw('sticky-col sticky-body')}><span className={tw('part-code')}>{person.employeeId}</span></td>
          <td><strong>{person.name}</strong></td>
          <td>{person.removedAt ? `${shortDate(person.removedAt)} · ${person.removedBy ?? ''}` : `${shortDate(person.addedAt)} · ${person.addedBy}`}</td>
          <td className={tw('number-col')}>{assignedTo(person.name)}</td>
          {view === 'active' && <td className={tw('action-col')}><button type="button" className={tw('table-action')} aria-label={`Remove ${person.name}`} title={`Remove ${person.name}`} onClick={() => { setNotice(''); setRemoving(person) }}><Trash2 size={15} /></button></td>}
        </tr>)}</tbody></table></ScrollableTable>
        {!visible.length && <p className="p-8 text-center text-sm text-muted">{search ? 'No matching machinists.' : view === 'removed' ? 'No removed machinists.' : 'Add machinists so PPC can assign in-house parts to them.'}</p>}
      </section>
      <section className={`${tw('surface')} mt-5 p-5 md:p-6`}><h2 className="mb-4 font-bold">Roster history</h2><RecordHistory events={history} labels={labels} empty="Added and removed machinists will appear here." /></section>
    </>}
    {adding && <AddMachinistDialog onClose={() => setAdding(false)} onAdded={(person) => changed(`${person.name} added. They can now be assigned on the PPC sheet.`)} />}
    {removing && <RemoveMachinistDialog machinist={removing} assigned={assignedTo(removing.name)} onClose={() => setRemoving(null)} onRemoved={(person) => changed(`${person.name} removed. Existing assignments are kept.`)} />}
  </>
}
