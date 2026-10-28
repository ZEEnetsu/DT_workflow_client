import { CalendarDays, Factory, IndianRupee, Info, LockKeyhole, Mail, MapPin, Phone, ShieldCheck, UserRound, Warehouse, Workflow } from 'lucide-react'
import { modelCodeOf, orderNoLabel } from '../../domain/orders'
import { StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import type { Project } from './api'
import { formatBudget, formatDelivery } from './project-form'

/** Each status's colour wherever the Director sees it. */
export const projectTone = (status: Project['status']) => ({ Draft: 'neutral', Active: 'blue', 'On hold': 'amber', Completed: 'green', Deleted: 'red' } as const)[status]

/** Saved project overview. The creation wizard keeps its own review and publishing checklist. */
export function ProjectDetails({ project }: { project: Project }) {
  const client = project.client
  const internal = client?.kind === 'internal'
  const reachable = !!(client?.email || client?.phone)
  const statusTone = projectTone(project.status)
  const CodeIcon = project.codeLocked ? LockKeyhole : Info

  return <section aria-label="Project details" className={`${tw('surface')} overflow-hidden motion-safe:animate-[project-step-in_320ms_cubic-bezier(.22,1,.36,1)_both]`}>
    <div className="grid gap-y-5 p-5 lg:grid-cols-2 lg:gap-x-0 lg:p-6">
      <section aria-label="Machine and planning" className="grid min-w-0 gap-5 lg:row-span-2 lg:grid-rows-subgrid lg:pr-6">
        <header className="flex min-w-0 items-start gap-3.5">
          <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[#0a21c0] text-white shadow-md shadow-accent/10"><Factory size={24} /></span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><p className="text-[10px] font-extrabold tracking-[.14em] text-accent">MODEL {modelCodeOf(project.code)} · ORDER {orderNoLabel(project.code)}</p><StatusBadge tone={statusTone}>{project.status}</StatusBadge></div>
            <h2 className="mt-2 text-xl font-extrabold leading-snug tracking-tight text-ink [overflow-wrap:anywhere] sm:text-2xl">{project.name}</h2>
          </div>
        </header>
        <div className="min-w-0 space-y-4">
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 rounded-xl bg-surface-soft p-3.5"><dt className="flex items-center gap-2 text-[11px] font-medium text-muted"><CalendarDays size={15} aria-hidden="true" className="shrink-0 text-accent" />Expected delivery</dt><dd className="mt-2 text-[15px] font-bold leading-relaxed text-ink [overflow-wrap:anywhere]">{formatDelivery(project.expectedDeliveryDate)}</dd></div>
            <div className="min-w-0 rounded-xl bg-surface-soft p-3.5"><dt className="flex items-center gap-2 text-[11px] font-medium text-muted"><IndianRupee size={15} aria-hidden="true" className="shrink-0 text-positive-ink" />Estimated budget</dt><dd className="mt-2 text-[15px] font-bold leading-relaxed text-ink [overflow-wrap:anywhere]">{formatBudget(project.estimatedBudget)}</dd></div>
          </dl>
          <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted"><CodeIcon size={14} aria-hidden="true" className="mt-0.5 shrink-0" /><span>{project.codeLocked ? 'Machine code locked · lists imported' : 'Machine code editable until the first committed list import.'}</span></p>
        </div>
      </section>
      <section aria-label="Client and contact" className="grid min-w-0 gap-5 border-t border-line-soft pt-5 lg:row-span-2 lg:grid-rows-subgrid lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
        <header className="flex min-w-0 items-start gap-3.5">
          <span aria-hidden="true" className={`grid size-12 shrink-0 place-items-center rounded-2xl ${internal ? 'bg-purple-soft text-purple-ink' : 'bg-accent/10 text-accent'}`}>{internal ? <Warehouse size={22} /> : <UserRound size={22} />}</span>
          <div className="min-w-0 flex-1"><h3 className="text-[10px] font-extrabold tracking-[.14em] text-accent">CLIENT & CONTACT</h3>{internal
            ? <><p className="mt-2 text-base font-bold leading-snug text-ink">Internal order</p><p className="mt-1 text-xs leading-relaxed text-muted">Built for Denso Tech's own use</p></>
            : <><p className="mt-2 text-base font-bold leading-snug text-ink [overflow-wrap:anywhere]">{client?.name || 'Client name to add'}</p>{client?.company && <p className="mt-1 text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">{client.company}</p>}</>}</div>
        </header>
        {!internal && <dl className="grid min-w-0 content-start gap-x-5 gap-y-4 sm:grid-cols-2">
          {[
            { label: 'Email', value: client?.email, icon: Mail, full: true, optional: false },
            { label: 'Phone', value: client?.phone, icon: Phone, full: false, optional: false },
            { label: 'GST', value: client?.gst, icon: ShieldCheck, full: false, optional: true },
            { label: 'Address', value: client?.address, icon: MapPin, full: true, optional: true },
          ].map(({ label, value, icon: Icon, full, optional }) => <div key={label} className={`min-w-0 ${full ? 'sm:col-span-2' : ''}`}><dt className="flex items-center gap-2 text-[11px] font-medium text-muted"><Icon size={14} aria-hidden="true" className="shrink-0" />{label}</dt><dd className="mt-1.5 whitespace-pre-wrap text-sm font-medium leading-relaxed text-ink-soft [overflow-wrap:anywhere]">{value || (optional || reachable ? '—' : 'To be added')}</dd></div>)}
        </dl>}
      </section>
    </div>
    {project.status === 'Active' && <footer className="flex items-start gap-2.5 border-t border-line-soft bg-accent/5 px-5 py-3 lg:px-6"><Workflow size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-accent" /><p className="text-xs leading-relaxed text-ink-soft">Designer imports the MFG and STD lists from their workspace. PDF and STEP files are attached there separately.</p></footer>}
  </section>
}
