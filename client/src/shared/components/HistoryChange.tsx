import { useState } from 'react'
import { I } from '../ui/icons'
import { readableChanges, type ReadableChange, type ValueKind } from '../../domain/history'
import { activityForPart } from '../../domain/model'
import type { AppState, Part } from '../../domain/types'
import { tw } from '../styles/classes'
import type { RecordEvent } from './ui'

/** What one change did: a first value, a new value for an old one, or a value taken away. */
export type ChangeType = 'added' | 'changed' | 'cleared'
export const changeType = (change: Pick<ReadableChange, 'before' | 'after'>): ChangeType =>
  change.before === '—' ? 'added' : change.after === '—' ? 'cleared' : 'changed'
const TYPE_WORD: Record<ChangeType, string> = { added: 'Added', changed: 'Changed', cleared: 'Cleared' }

/** One value in a history row, in plain words: only the new value is strong, an old one is struck through. */
export function HistoryValue({ value, kind, side }: { value: string; kind: ValueKind; side: 'before' | 'after' }) {
  if (value === '—') return <span className="hs-none">{side === 'before' ? 'empty' : 'cleared'}</span>
  const Tag = side === 'before' ? 's' : 'b'
  return <Tag className={`hs-${side}${kind === 'long' ? ' hs-long' : ''}`} title={kind === 'long' ? value : undefined}>
    {kind === 'file' && <I.file size={13} aria-hidden="true" />}<span>{value}</span>
  </Tag>
}

/**
 * One field's change: its name and what kind of change on the first line, the values below. With `onJump` the row is
 * a button that finds the cell in the sheet. `part` labels the row when one save touched several parts.
 */
export function HistoryChangeRow({ change, part, onJump }: { change: ReadableChange; part?: string; onJump?: () => void }) {
  const type = changeType(change)
  const content = <>
    <span className="hs-field">
      {part && <b className="hs-part">{part}</b>}
      <span className="hs-label">{change.label}</span>
      <span className="hs-type" data-type={type}>{TYPE_WORD[type]}</span>
    </span>
    <span className="hs-values" data-type={type}>
      {type !== 'added' && <HistoryValue value={change.before} kind={change.kind} side="before" />}
      {type === 'changed' && <I.move size={13} aria-label="changed to" />}
      {type !== 'cleared' && <HistoryValue value={change.after} kind={change.kind} side="after" />}
    </span>
    {change.note && <span className="hs-note">“{change.note}”</span>}
  </>
  return onJump
    ? <button type="button" className="hs-row" onClick={onJump} title="Show this cell in the sheet">{content}</button>
    : <div className="hs-row">{content}</div>
}

/** Rows for one save, folded after a few so a large Save all stays scannable. */
export function HistoryChangeList({ rows, fold = 5 }: { rows: { key: string; change: ReadableChange; part?: string; onJump?: () => void }[]; fold?: number }) {
  const [open, setOpen] = useState(false)
  const shown = open ? rows : rows.slice(0, fold)
  return <div className="hs-rows">
    {shown.map((row, index) => <HistoryChangeRow key={`${row.key}-${index}`} change={row.change} part={row.part} onJump={row.onJump} />)}
    {rows.length > fold && <button type="button" className="hs-more" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? 'Show fewer' : `Show ${rows.length - fold} more ${rows.length - fold === 1 ? 'change' : 'changes'}`}</button>}
  </div>
}

/** "Priya Nair" → "PN": the avatar of a history entry. */
export const initialsOf = (name: string) => name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join('') || '?'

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
}

/** History as a day-by-day timeline: who saved, why, and each field's before → after. */
export function HistoryTimeline({ entries, scroll = true }: { entries: TimelineEntry[]; scroll?: boolean }) {
  const days = entries.reduce<{ label: string; entries: TimelineEntry[] }[]>((groups, entry) => {
    const label = dayLabel(entry.at)
    if (groups.at(-1)?.label === label) groups.at(-1)!.entries.push(entry)
    else groups.push({ label, entries: [entry] })
    return groups
  }, [])
  const timeline = <div className="hs">{days.map((group) => <section key={group.label} aria-label={group.label}>
    <h3>{group.label}</h3>
    <ol>{group.entries.map((entry) => {
      const count = entry.rows.length
      return <li key={entry.id} className="hs-entry">
        <span className={`hs-avatar ${tw(roleTone(entry.role))}`} aria-hidden="true">{initialsOf(entry.actor)}</span>
        <div className="hs-body">
          <p className="hs-who">
            <strong>{entry.actor}</strong>
            {entry.role && <span className="hs-role">{entry.role}</span>}
            {(count > 1 || entry.context) && <span className="hs-count">{count} {count === 1 ? 'change' : 'changes'}{entry.context ? ` ${entry.context}` : ''}</span>}
            <time dateTime={entry.at}>{timeOf(entry.at)}</time>
          </p>
          {entry.reason && <p className="hs-why"><small>Reason</small><span>{readableReason(entry.reason)}</span></p>}
          <HistoryChangeList rows={entry.rows} />
        </div>
      </li>
    })}</ol>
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
  const timeline = entries.length ? <HistoryTimeline entries={entries} scroll={!bare} /> : <div className={tw('empty-history')}><I.clock size={18} /> No changes recorded yet. The first saved edit will appear here.</div>
  if (bare) return timeline
  return <div className={tw('history-block')}>
    <div className={tw('section-label')}><I.history size={15} /> Change history <span className={tw('count-chip')}>{entries.length}</span></div>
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
    id: event.id, actor: event.actor, role: event.role, at: event.at, reason: event.reason,
    rows: event.changes.map((change) => ({ key: change.field, change: { field: change.field, label: labels[change.field] ?? change.field, kind: 'text' as const, before: change.before === null || change.before === undefined ? '—' : shown(change.field, change.before), after: shown(change.field, change.after) } })),
  }))} />
}
