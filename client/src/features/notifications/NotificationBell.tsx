import { useEffect, useRef, useState } from 'react'
import { modelCodeOf } from '../../domain/orders'
import { Bell } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router'
import { isNotified, markAllNotificationsRead, markNotificationsRead, type NotificationItem } from '../../lib/notifications-api'
import { StatusBadge, shortDateTime } from '../../shared/components/ui'
import { scrollbar, tw } from '../../shared/styles/classes'
import { useAuth } from '../../state/auth'
import { useDemo } from '../../state/store'
import { useOptionalStdOrder } from '../std/StdOrderScope'
import { useNotificationFeed } from './useNotificationFeed'

const tone = (item: NotificationItem) => item.severity === 'danger' ? 'red' : item.severity === 'warning' ? 'amber' : 'blue'
const badge = (item: NotificationItem) => item.kind === 'reminder' ? (item.severity === 'danger' ? 'Overdue' : 'Reminder') : item.severity === 'danger' ? 'Failed' : 'Update'
/** Pages that cover every machine: opening a notice there keeps the machine picker (and unsaved sheet edits) as they are. */
const ALL_MACHINE_PAGES = ['/director', '/ppc/quality-returns', '/quality', '/assembly']
const coversAllMachines = (link: string) => ALL_MACHINE_PAGES.some((page) => link === page || link.startsWith(`${page}/`) || link.startsWith(`${page}?`))

/** Top-bar bell for the operational roles: hand-offs from other roles and reminders about stuck work. */
export function NotificationBell() {
  const { profile } = useAuth()
  const { state, selectModel, selectOrder } = useDemo()
  const stdScope = useOptionalStdOrder()
  const navigate = useNavigate()
  const location = useLocation()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const eligible = isNotified(profile?.activeRole ? [profile.activeRole] : profile?.user.roles)
  // Every 30 seconds (also in the background, for the sound) and whenever the window comes back into view.
  const { data, failed, announcement, refresh, update } = useNotificationFeed(eligible ? profile?.user.id : undefined)
  const error = failed ? 'Could not load notifications. Retrying shortly.' : ''

  useEffect(() => { if (eligible) refresh() }, [profile?.activeRole])

  useEffect(() => { setOpen(false) }, [location.pathname])
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape) }
  }, [open])

  if (!eligible) return null

  const markRead = (ids: string[]) => update((current) => ({
    unread: current.items.filter((item) => !item.read && !ids.includes(item.id)).length,
    items: current.items.map((item) => ids.includes(item.id) ? { ...item, read: true } : item),
  }))
  // Shown at once; then the server's answer (also when the request failed) reaches this and the other tabs.
  const openItem = (item: NotificationItem) => {
    if (!item.read) { markRead([item.id]); void markNotificationsRead([item.id]).catch(() => undefined).then(refresh) }
    setOpen(false)
    // Designer and PPC screens show one machine at a time, so switch to the one the notice is about.
    if (item.machineCode && !coversAllMachines(item.link)) {
      if (item.link.startsWith('/electrical') || item.link.startsWith('/purchase')) { if (stdScope?.orders.some((order) => order.code === item.machineCode)) stdScope.select(item.machineCode) }
      else if (item.link.startsWith('/designer')) { if (state.models?.some((model) => model.code === modelCodeOf(item.machineCode!))) selectModel(modelCodeOf(item.machineCode)) }
      else if (state.machines.some((machine) => machine.code === item.machineCode)) selectOrder(item.machineCode)
    }
    navigate(item.link)
  }
  const readAll = () => {
    markRead(data.items.map((item) => item.id))
    void markAllNotificationsRead().catch(() => undefined).then(refresh)
  }

  const attention = data.items.filter((item) => item.kind === 'reminder')
  const updates = data.items.filter((item) => item.kind === 'update')
  const section = (title: string, items: NotificationItem[]) => items.length > 0 && <div className="pb-1">
    <p className={`${tw('section-kicker')} px-2.5 pt-2 pb-1`}>{title}</p>
    <ul>{items.map((item) => <li key={item.id}>
      <button type="button" onClick={() => openItem(item)} className="flex w-full cursor-pointer gap-2.5 rounded-lg px-2.5 py-2.5 text-left hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]">
        <span aria-hidden="true" className={`mt-1 size-2 shrink-0 rounded-full ${item.read ? 'bg-transparent' : 'bg-accent'}`} />
        <span className="min-w-0 flex-1">
          <strong className={`block text-xs leading-snug ${item.read ? 'font-semibold text-ink-soft' : 'font-bold text-ink'}`}>{item.title}{!item.read && <span className="sr-only"> (unread)</span>}</strong>
          <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">{item.body}</span>
          <span className="mt-1.5 flex items-center gap-2"><StatusBadge tone={tone(item)}>{badge(item)}</StatusBadge><small className="text-[10px] text-muted">{shortDateTime(item.createdAt)}</small></span>
        </span>
      </button>
    </li>)}</ul>
  </div>

  // Not positioned: the panel anchors to the top bar's action group (topbar-actions), so it fits the window on phones.
  return <div ref={root}>
    {/* The sound's counterpart for screen readers. React escapes the text (titles carry vendor names). */}
    <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
    <button ref={trigger} type="button" aria-label={data.unread ? `Notifications, ${data.unread} unread` : 'Notifications'} aria-controls="notification-panel" aria-expanded={open} onClick={() => { setOpen((value) => !value); if (!open) refresh() }} className={`${tw('topbar-icon')} relative`}>
      <Bell size={18} />
      {data.unread > 0 && <span aria-hidden="true" key={data.unread} className="absolute -top-0.5 -right-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[linear-gradient(135deg,#ff6b81,#e5394f)] px-1 text-[10px] leading-none font-bold text-white ring-2 ring-surface motion-safe:animate-success-pop">{data.unread > 99 ? '99+' : data.unread}</span>}
    </button>
    {open && <div id="notification-panel" role="region" aria-label="Notifications" className="absolute top-full right-0 z-50 mt-2 w-[min(20rem,calc(100vw-24px))] rounded-xl bg-surface p-2 text-ink shadow-[var(--shadow-panel)] ring-1 ring-line-soft">
      <div className="flex items-center justify-between gap-3 px-2.5 pt-1.5 pb-2">
        <strong className="text-xs">Notifications</strong>
        {data.unread > 0 && <button type="button" onClick={readAll} className="cursor-pointer rounded text-[11px] font-semibold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]">Mark all read</button>}
      </div>
      <div className="my-1 h-px bg-line-soft" />
      <div className={`max-h-[min(420px,65vh)] overflow-y-auto ${scrollbar}`}>
        {section('Needs attention', attention)}
        {section('Updates', updates)}
        {!data.items.length && !error && <p className="px-2.5 py-6 text-center text-[11px] text-muted">You're all caught up.</p>}
      </div>
      {error && <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-[11px] leading-relaxed text-danger-ink">{error}</p>}
      {!profile?.user.email && <><div className="my-1 h-px bg-line-soft" /><p className="px-2.5 py-1.5 text-[10px] leading-relaxed text-muted">Add a reminder email in the account menu to get a daily summary.</p></>}
    </div>}
  </div>
}
