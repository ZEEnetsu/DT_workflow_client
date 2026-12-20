import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { ArrowLeft, ArrowUpRight, Layers3, RefreshCw } from 'lucide-react'
import { batchLine, compareBatches, matchesBatch } from '../../domain/batches'
import type { Batch } from '../../domain/types'
import { getBatches } from '../../lib/batches-api'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ListHeader } from '../../shared/components/ListHeader'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { PageHeading, SearchBox, StatusBadge } from '../../shared/components/ui'
import { safeBack } from '../../shared/hooks/usePickedBatch'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { useAuth } from '../../state/auth'

const clientOf = (batch: Batch) => batch.internal ? 'Internal' : batch.company ?? ''
const batchFilterFields: FilterField<Batch>[] = [
  { key: 'model', label: 'Model', values: (batch) => batchLine(batch).model },
  { key: 'client', label: 'Client', values: clientOf },
  { key: 'status', label: 'Status', values: (batch) => batch.status, order: ['Active', 'On hold', 'Completed'] },
]

/**
 * "View all batches": every batch the pickers can show, newest first. A row picks that batch and goes back to
 * the page the picker was on (`?back=`), where `usePickedBatch` selects it.
 */
export function AllBatchesPage() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const back = safeBack(params.get('back'), profile?.workspaces[0]?.path ?? '/')
  // Quality and Assembly work on active batches only (and see those on hold, read-only).
  const activeOnly = /^\/(quality|assembly)(?:[/?#]|$)/.test(back)
  const batches = useLiveQuery(getBatches)
  const [search, setSearch] = useState('')
  const all = useMemo(() => (batches.data ?? []).filter((batch) => !activeOnly || batch.status !== 'Completed').sort(compareBatches), [batches.data, activeOnly])
  const searched = useMemo(() => all.filter((batch) => matchesBatch(batch, search)), [all, search])
  const filters = useListFilters(batchFilterFields, searched)
  const visible = filters.apply(searched)
  const pick = (code: string) => navigate(back, { state: { pickBatch: code } })

  return <>
    <PageHeading eyebrow="WORKSPACE / BATCHES" title="All batches" aside={<Link className={tw('button button-secondary')} to={back}><ArrowLeft size={15} aria-hidden="true" />Back</Link>} />
    <section className={tw('surface table-surface')} aria-label="All batches">
      <ListHeader title="Batches" count={all.length} download={{ name: 'Batches' }}
        actions={<button type="button" className={tw('button button-secondary')} disabled={batches.loading} onClick={() => void batches.refresh()}><RefreshCw size={14} aria-hidden="true" className={batches.loading ? 'animate-spin motion-reduce:animate-none' : ''} />Refresh</button>}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search batches" />} filters={filters}
        meta={<span><b>{visible.length}</b> of {all.length} batches</span>} />
      <PersistentMessage scope="batches-error" text={batches.error} className={tw('inline-error')} />
      {!batches.data && !batches.error ? <div role="status" className={tw('empty-table')}>Loading batches…</div>
        : !visible.length ? <div className="grid place-items-center px-3 py-14 text-center">
          <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-accent/10 text-accent-ink"><Layers3 size={26} aria-hidden="true" /></span>
          <h2 className="text-head font-bold text-ink">{all.length ? 'No matching batches' : 'No batches yet'}</h2>
          {all.length > 0 && <button type="button" className={`${tw('text-link')} mt-3`} onClick={() => { setSearch(''); filters.clear() }}>Clear search and filters</button>}
        </div>
        : <ScrollableTable><table className={tw('data-table')}>
          <thead><tr><th className={tw('sticky-col sticky-head')}>First serial</th><th>Model</th><th>Machine name</th><th className={tw('number-col')}>Machines</th><th>Client</th><th>Status</th><th className={tw('action-col')} data-export="skip">Pick</th></tr></thead>
          <tbody>{visible.map((batch) => {
            const line = batchLine(batch)
            return <tr key={batch.code} className={`${tw('part-row')} cursor-pointer`} onClick={() => pick(batch.code)}>
              <td className={tw('sticky-col sticky-body')}><span className={tw('batch-serial')}>{line.serial}</span></td>
              <td><span className={tw('part-code')}>{line.model}</span><span className="ml-1.5 text-small font-semibold text-muted">#{line.orderNo}</span></td>
              <td><strong className="text-ink">{batch.name}</strong></td>
              <td className={tw('number-col quantity-cell')}>{line.count}</td>
              <td>{batch.internal ? <StatusBadge tone="purple">Internal</StatusBadge> : batch.company ? <span className="text-ink">{batch.company}</span> : <span className={tw('muted-cell')}>—</span>}</td>
              <td><StatusBadge tone={batch.status === 'Active' ? 'blue' : batch.status === 'On hold' ? 'amber' : 'green'}>{batch.status}</StatusBadge></td>
              <td className={tw('action-col')}><button type="button" className={tw('table-action')} aria-label={`Pick batch ${line.text}`} onClick={(event) => { event.stopPropagation(); pick(batch.code) }}><ArrowUpRight size={15} aria-hidden="true" /></button></td>
            </tr>
          })}</tbody>
        </table></ScrollableTable>}
    </section>
  </>
}
