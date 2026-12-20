import { useState } from 'react'
import { ArrowRight, Clock3, CornerDownRight, History } from 'lucide-react'
import { readableChanges, type ReadableChange, type ValueKind } from '../../domain/history'
import { activityForPart } from '../../domain/model'
import type { AppState, Part } from '../../domain/types'
import { tw } from '../styles/classes'
import { initials, StatusBadge, type RecordEvent } from './ui'

type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple'
const TONES: Record<string, Tone> = {
  Unassigned: 'neutral', 'In-house': 'green', Vendor: 'purple', RFQ: 'blue', 'Direct order': 'purple',
  // Delivered and In transit stay for history saved before receiving.
  'Not ordered': 'amber', Ordered: 'blue', 'In transit': 'blue', Delayed: 'red', Delivered: 'green',
  Needed: 'amber', Received: 'green', Urgent: 'red', High: 'amber', Normal: 'neutral',
}

/** One value in a history row, shown the way it appears elsewhere: chips for statuses and vendors, ₹ for money. */
export function HistoryValue({ value, kind, side }: { value: string; kind: ValueKind; side: 'before' | 'after' }) {
  if (value === '—') return <span className={tw('change-empty')}>{side === 'before' ? 'empty' : 'cleared'}</span>
  if (kind === 'status') return <StatusBadge tone={TONES[value] ?? 'neutral'}>{value}</StatusBadge>
  if (kind === 'vendors') return <span className="inline-flex flex-wrap gap-1">{value.split(', ').map((name) => <span key={name} className={tw('change-chip')}>{name}</span>)}</span>
  if (kind === 'long') return <span className={`${tw(`change-value-${side}`)} line-clamp-2 max-w-[38ch]`} title={value}>{value}</span>
  return <span className={`${tw(`change-value-${side}`)} ${kind === 'money' ? 'tabular-nums' : ''}`}>{value}</span>
}

/**
 * Before → after for one field. With `onJump` the row is a button that finds the cell in the sheet.
 * `part` labels the row when one save touched several parts.
 */
export function HistoryChangeRow({ change, part, onJump }: { change: ReadableChange; part?: string; onJump?: () => void }) {
  const content = <>
    <span className={tw('change-where')}>{part && <span className={tw('change-part')}>{part}</span>}<span className={tw('change-field')}>{change.label}</span></span>
    <span className={tw('change-values')}>
      <HistoryValue value={change.before} kind={change.kind} side="before" />
      <ArrowRight size={13} className="shrink-0 text-muted" aria-label="changed to" />
      <HistoryValue value={change.after} kind={change.kind} side="after" />
    </span>
    {change.note && <span className={tw('change-note')}><CornerDownRight size={12} />“{change.note}”</span>}
  </>
  return onJump
    ? <button type="button" className={`${tw('change-row')} ${tw('change-row-jump')}`} onClick={onJump} title="Show this cell in the sheet">{content}</button>
    : <div className={tw('change-row')}>{content}</div>
}

/** Rows for one save, folded after a few so a large Save all stays scannable. */
export function HistoryChangeList({ rows, fold = 5 }: { rows: { key: string; change: ReadableChange; part?: string; onJump?: () => void }[]; fold?: number }) {
  const [open, setOpen] = useState(false)
  const shown = open ? rows : rows.slice(0, fold)
  return <div className={tw('change-list')}>
    {shown.map((row) => <HistoryChangeRow key={row.key} change={row.change} part={row.part} onJump={row.onJump} />)}
    {rows.length > fold && <button type="button" className={`${tw('text-link')} self-start pt-1`} aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? 'Show fewer' : `Show ${rows.length - fold} more ${rows.length - fold === 1 ? 'change' : 'changes'}`}</button>}
  </div>
}

/** "Today", "Yesterday" or the date, for grouping history by day in the viewer's time zone. */
export function dayLabel(iso: string, now = new Date()) {
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const diff = Math.round((day(now) - day(new Date(iso))) / 86400000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(iso))
}

export const timeOf = (iso: string) => new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

const ROLE_TONES: Record<string, string> = { PPC: 'role-ppc', Designer: 'role-designer', Director: 'role-director', Quality: 'role-quality', Assembly: 'role-assembly' }
/** Role colours for avatars, so each role's entries are told apart at a glance. */
export const roleTone = (role?: string) => ROLE_TONES[role ?? ''] ?? 'role-system'

/** System reasons written by the mail actions ("ORDER sent", "RFQ simulated sent") in plain words. */
export const readableReason = (reason: string) => reason
  .replace(/^ORDER /, 'Purchase order ').replace(/^RFQ /, 'RFQ ')
  .replace(/ simulated sent$/, ' emailed (simulated)').replace(/ sent$/, ' emailed')
  .replace(/ confirmed sent after mailbox review$/, ' confirmed sent after a mailbox check')

export interface TimelineEntry {
  id: string; actor: string; role?: string; at: string; reason: string
  rows: { key: string; change: ReadableChange; part?: string; onJump?: () => void }[]
  /** Short context after the change count, e.g. "on 3 parts". */
  context?: string
  /** Shown instead of the reason when there is none. */
  noReason?: string
}

/** History as a day-by-day timeline: who saved, why, and each field's before → after. */
export function HistoryTimeline({ entries, scroll = true }: { entries: TimelineEntry[]; scroll?: boolean }) {
  const days = entries.reduce<{ label: string; entries: TimelineEntry[] }[]>((groups, entry) => {
    const label = dayLabel(entry.at)
    if (groups.at(-1)?.label === label) groups.at(-1)!.entries.push(entry)
    else groups.push({ label, entries: [entry] })
    return groups
  }, [])
  const timeline = <div className={tw('tl')}>{days.map((group) => <section key={group.label} aria-label={group.label} className="flex flex-col gap-4">
    <h3 className={tw('tl-day')}>{group.label}</h3>
    {group.entries.map((entry) => <article className={tw('tl-entry')} key={entry.id}>
      <div className={`${tw('tl-avatar')} ${tw(roleTone(entry.role))}`} aria-hidden="true">{initials(entry.actor)}</div>
      <div className={tw('tl-card')}>
        <div className={tw('tl-head')}><strong>{entry.actor}</strong>{entry.role && <span className={`${tw('role-chip')} ${tw(roleTone(entry.role))}`}>{entry.role}</span>}<span className="text-muted">· {entry.rows.length} {entry.rows.length === 1 ? 'change' : 'changes'}{entry.context ? ` ${entry.context}` : ''}</span><time dateTime={entry.at} title={new Date(entry.at).toLocaleString('en-IN')}>{timeOf(entry.at)}</time></div>
        {entry.reason ? <p className={tw('tl-reason')}>{readableReason(entry.reason)}</p> : <p className={tw('tl-reason-none')}>{entry.noReason ?? (entry.rows.some((row) => row.change.note) ? 'Reasons given per cell' : 'First entries or workflow progress · no reason needed')}</p>}
        <HistoryChangeList rows={entry.rows} />
      </div>
    </article>)}
  </section>)}</div>
  return scroll ? <div className={tw('tl-scroll')}>{timeline}</div> : timeline
}

/** One part's saves that changed something, newest first, each as plain-word rows. */
export const partHistoryEntries = (state: AppState, part: Part) => activityForPart(state, part.id)
  .map((event) => ({ ...event, rows: readableChanges(event, state).map((change) => ({ key: change.field, change })) }))
  .filter((entry) => entry.rows.length)

/** Everything saved on one part, newest first, in plain words; `bare` leaves out the heading (a tab names it). */
export function PartHistory({ state, part, bare = false }: { state: AppState; part: Part; bare?: boolean }) {
  const entries = partHistoryEntries(state, part)
  const timeline = entries.length ? <HistoryTimeline entries={entries} /> : <div className={tw('empty-history')}><Clock3 size={18} /> No changes recorded yet. The first saved edit will appear here.</div>
  if (bare) return timeline
  return <div className={tw('history-block')}>
    <div className={tw('section-label')}><History size={15} /> Change history <span className={tw('count-chip')}>{entries.length}</span></div>
    {timeline}
  </div>
}

/**
 * Change log for a directory record (vendor, machinist): what changed, who changed it, in which role
 * and when. `format` turns a stored value into words, e.g. a rating into "8/10".
 */
export function RecordHistory({ events, labels, empty, format }: { events: RecordEvent[]; labels: Record<string, string>; empty: string; format?: (field: string, value: unknown) => string }) {
  const shown = (field: string, value: unknown) => {
    const text = format ? format(field, value) : value === null || value === undefined ? '' : String(value)
    return text.trim() ? text : '—'
  }
  if (!events.length) return <p className="text-body text-muted">{empty}</p>
  return <HistoryTimeline scroll={false} entries={events.map((event) => ({
    id: event.id, actor: event.actor, role: event.role, at: event.at, reason: event.reason, noReason: '',
    rows: event.changes.map((change) => ({ key: change.field, change: { field: change.field, label: labels[change.field] ?? change.field, kind: 'text' as const, before: change.before === null || change.before === undefined ? '—' : shown(change.field, change.before), after: shown(change.field, change.after) } })),
  }))} />
}
