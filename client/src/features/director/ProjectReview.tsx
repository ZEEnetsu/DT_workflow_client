import { Building2, CalendarDays, Check, Circle, Factory, IndianRupee, Mail, MapPin, Pencil, Phone, Rocket, ShieldCheck, UserRound, Warehouse } from 'lucide-react'
import { tw } from '../../shared/styles/classes'
import type { Project, ProjectFields } from './api'
import { clientFieldKeys, formatBudget, formatDelivery, isInternal, machineFieldKeys, validateProject } from './project-form'

/** `machines` names the order's machines (6-BPM5069 – 8-BPM5069), when known; `existing` is the order being edited. */
export function ProjectReview({ fields, machines, onEdit, existing }: { fields: ProjectFields; machines?: string; onEdit?: (step: number) => void; existing?: Project }) {
  const issues = validateProject(fields, true, { existing })
  const internal = isInternal(fields)
  const client = fields.client
  const reachable = !!(client?.email || client?.phone)
  const who = internal ? 'Internal order' : client?.company || client?.name
  const machineReady = !machineFieldKeys.some((key) => key in issues)
  const clientReady = !clientFieldKeys.some((key) => key in issues)
  const ready = !Object.keys(issues).length
  return <div className="space-y-5">
    <section className={`${tw('surface')} overflow-hidden`} aria-label="Project summary">
      <div className="grid grid-cols-[56px_minmax(0,1fr)] items-start gap-x-4 gap-y-3 bg-accent/5 p-5 sm:grid-cols-[56px_minmax(0,1fr)_auto] sm:p-7">
        <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-accent text-accent-on shadow-lg shadow-accent/10"><Factory size={26} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-small font-extrabold text-accent-ink">MODEL {fields.code || 'CODE TO ADD'} · {fields.machineCount} {fields.machineCount === 1 ? 'MACHINE' : 'MACHINES'}</p>
          <h2 className="mt-2 break-words text-head font-extrabold tracking-tight text-ink sm:text-title">{fields.name || 'Your new model'}</h2>
          {machines && <p className="mt-1 text-small font-semibold text-ink-soft">{machines}</p>}
          {who && <p className="mt-2 flex items-center gap-2 text-small text-muted"><Building2 size={14} className="shrink-0" />{who}</p>}
        </div>
        {onEdit && <button type="button" onClick={() => onEdit(0)} className={`${tw('button button-secondary')} col-start-2 w-fit bg-surface/80 sm:col-start-3`}><Pencil size={13} /> Edit model &amp; order</button>}
      </div>
      <dl className="grid gap-5 p-5 sm:grid-cols-2 sm:p-7">
        <div className="flex items-center gap-4"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink"><CalendarDays size={19} /></span><div><dt className="text-small text-muted">Expected delivery</dt><dd className="mt-1 text-head font-bold text-ink">{formatDelivery(fields.expectedDeliveryDate)}</dd></div></div>
        <div className="flex items-center gap-4"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-positive-soft text-positive-ink"><IndianRupee size={19} /></span><div><dt className="text-small text-muted">Estimated budget</dt><dd className="mt-1 break-all text-head font-bold text-ink">{formatBudget(fields.estimatedBudget)}</dd></div></div>
      </dl>
    </section>
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(280px,1fr)]">
      <section className={`${tw('surface')} p-5 sm:p-7`} aria-label="Client summary">
        <div className="mb-5 flex items-center justify-between gap-3"><h3 className="text-head font-bold text-ink">Client & contact</h3>{onEdit && <button type="button" onClick={() => onEdit(1)} className={tw('button button-secondary')}><Pencil size={13} /> Edit client</button>}</div>
        {internal ? <div className="flex items-center gap-3 rounded-xl bg-surface-soft p-4"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-purple-soft text-purple-ink"><Warehouse size={19} /></span><div className="min-w-0"><p className="text-body font-bold text-ink">Internal order</p><p className="mt-1 text-small text-muted">Built for Denso Tech's own use · no client details</p></div></div> : <>
          <div className="mb-5 flex items-center gap-3 rounded-xl bg-surface-soft p-4"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface text-accent-ink"><UserRound size={19} /></span><div className="min-w-0"><p className="break-words text-body font-bold text-ink">{client?.name || 'Client name to add'}</p>{client?.company && <p className="mt-1 break-words text-small text-muted">{client.company}</p>}</div></div>
          <dl className="space-y-4 text-body">
            {[{ label: 'Email', value: client?.email, icon: Mail }, { label: 'Phone', value: client?.phone, icon: Phone }, { label: 'GST', value: client?.gst, icon: ShieldCheck }, { label: 'Address', value: client?.address, icon: MapPin }].map(({ label, value, icon: Icon }) => <div key={label} className="flex items-start gap-3"><Icon size={16} className="mt-0.5 shrink-0 text-muted" /><div className="min-w-0 flex-1"><dt className="text-small text-muted">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words font-medium text-ink-soft">{value || (label === 'GST' || label === 'Address' ? 'Not provided · optional' : reachable ? '—' : 'Email or phone to add')}</dd></div></div>)}
          </dl>
        </>}
      </section>
      {onEdit && <section className={`${tw('surface')} p-5 sm:p-6`} aria-label="Publishing checklist">
        <span className={`mb-4 inline-flex items-center gap-2 rounded-lg px-3 py-2 text-small font-bold ${ready ? 'bg-positive-soft text-positive-ink' : 'bg-warning-soft text-warning-ink'}`}><Rocket size={15} />{ready ? 'Ready to publish' : 'A few details to finish'}</span>
        <h3 className="text-head font-bold text-ink">Your project, ready for the team</h3>
        <p className="mt-2 text-small leading-relaxed text-muted">Publishing makes this order available to the team. A new model waits for the Designer's lists; an order of an existing model is ready for PPC at once.</p>
        <ul className="mt-5 space-y-4">{[{ label: 'Model & order', detail: 'Model, machines, delivery and budget', done: machineReady, step: 0 }, { label: 'Client & contact', detail: internal ? 'Internal order · no client details' : 'Client name and an email or phone', done: clientReady, step: 1 }].map((item) => <li key={item.step}><button type="button" onClick={() => onEdit(item.step)} className="flex w-full items-start gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-accent-ink"><span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${item.done ? 'bg-positive-soft text-positive-ink' : 'bg-neutral-soft text-muted'}`}>{item.done ? <Check size={12} /> : <Circle size={10} />}</span><span><span className="block text-body font-semibold text-ink">{item.label}</span><span className="mt-1 block text-small text-muted">{item.detail}</span></span></button></li>)}</ul>
        <p className="mt-5 border-t border-line-soft pt-4 text-small leading-relaxed text-muted">{ready ? 'Client contacts and budget stay in the Director workspace.' : 'You can save a draft now and finish the remaining details later.'}</p>
      </section>}
    </div>
  </div>
}
