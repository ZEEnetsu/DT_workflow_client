import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, type Location } from 'react-router'
import { ChevronDown, Menu, Moon, Search, Sun, X } from 'lucide-react'
import { AccountMenu } from '../../features/auth/AccountMenu'
import { NotificationBell } from '../../features/notifications/NotificationBell'
import { ChevronMark } from '../../shared/components/Brand'
import type { MenuCounts, MenuGroup, MenuPage } from './menu'
import type { Tab } from './tabs'
import { TabPage } from './TabPage'
import { useRemembered, useWidth, type useTabs } from './useFrame'
import { AnyUnsavedContext } from '../../shared/frame/page-frame'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'

export type Theme = 'light' | 'dark'
/** The order or model picker of the page in front, and what it has chosen. */
export interface Picker { node: ReactNode; chosen: string }

const countOf = (page: MenuPage, counts: MenuCounts) => page.count ? counts[page.count] : 0

function Count({ value, alert }: { value: number; alert?: boolean }) {
  if (!value) return null
  return <b className="fr-nb" data-alert={alert || undefined} aria-label={`${value} waiting`}>{value}</b>
}

/** Light or dark, as one switch where the menu is folded or absent. */
function ThemeSwitch({ theme, onToggle, label }: { theme: Theme; onToggle: (origin: HTMLElement) => void; label?: boolean }) {
  const dark = theme === 'dark'
  const Icon = dark ? Sun : Moon
  return <button type="button" role="switch" aria-checked={dark} aria-label="Dark mode" title={`Switch to ${dark ? 'light' : 'dark'} mode`}
    className={label ? 'fr-ic' : 'fr-btn'} onClick={(event) => onToggle(event.currentTarget)}>
    <Icon size={18} aria-hidden="true" />{label && <span>{dark ? 'Light' : 'Dark'}</span>}
  </button>
}

export function Frame({ menu, tabs: state, counts, home, theme, onTheme, picker, order, find, children, outside }: {
  menu: readonly MenuGroup[]
  tabs: ReturnType<typeof useTabs> & { label: (page: string) => MenuPage }
  counts: MenuCounts
  home: string
  theme: Theme
  onTheme: (origin: HTMLElement) => void
  picker?: Picker
  /** The chosen order: a change of it starts the pages at the top. */
  order: string
  /** The window that finds a page, part, order or vendor. */
  find: (close: () => void) => ReactNode
  /** Draws the page for a location; every open page has its own. */
  children: (location: Location) => ReactNode
  /** A page without a tab: an address that moved, or one this account can't open. */
  outside?: ReactNode
}) {
  const { tabs, page, front, isUnsaved, anyUnsaved, losesOnClose, report, open, close, label } = state
  const width = useWidth()
  const [nav, setNav] = useRemembered('dt.frame.menu', typeof window !== 'undefined' && window.innerWidth < 1280 ? 'icons' : 'open')
  const [over, setOver] = useState(false)
  const [closing, setClosing] = useState<string | null>(null)
  const [finding, setFinding] = useState(false)
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null)
  const burger = useRef<HTMLButtonElement>(null)
  const rail = useRef<HTMLElement>(null)
  const full = over || (width === 'desk' && nav === 'open')

  useEffect(() => setOver(false), [page, width])
  useEffect(() => {
    if (!over) return
    rail.current?.querySelector<HTMLElement>('[aria-current="page"], a, button')?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { setOver(false); burger.current?.focus() } }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [over])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      event.preventDefault()
      // A window that is open has to be answered first.
      if (!document.querySelector('dialog[open]')) setFinding(true)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const toggleMenu = () => width === 'desk' ? setNav(nav === 'open' ? 'icons' : 'open') : setOver(!over)
  const ask = (key: string) => losesOnClose(key) ? setClosing(key) : close(key)
  const menuText = width === 'desk' ? (full ? 'Show only icons' : 'Show the whole menu') : full ? 'Close the menu' : 'Open the menu'

  const entry = (item: MenuPage, look: 'row' | 'icon') => {
    const value = countOf(item, counts), current = item.to === page
    // A real link, so it can open in another browser tab; a plain press goes to the open page as it was left.
    return <Link key={item.to} to={item.to} title={look === 'icon' ? item.label : undefined} className={look === 'icon' ? 'fr-ic' : 'fr-nv'} aria-current={current ? 'page' : undefined}
      onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return; event.preventDefault(); open(item.to); setOver(false) }}>
      <item.icon size={look === 'icon' ? 18 : 16} aria-hidden="true" /><span>{item.label}</span><Count value={value} alert={item.alert} />
    </Link>
  }
  const pages = menu.flatMap((group) => group.pages)

  return <div className="fr" data-width={width} data-nav={full ? 'open' : 'icons'} data-over={over || undefined}>
    <header className="fr-top">
      <div className="fr-brand">
        <button ref={burger} type="button" className="fr-btn" aria-label={menuText} title={menuText} aria-expanded={full} aria-controls="app-menu" onClick={toggleMenu}><Menu size={18} aria-hidden="true" /></button>
        {width !== 'phone' && <Link to={home} className="fr-logo" aria-label="Denso Tech home"><ChevronMark /><b>DENSO TECH</b></Link>}
      </div>
      {width === 'phone'
        ? <PhonePages {...{ tabs, page, label, isUnsaved, open, ask, picker }} />
        : <>
          {picker?.node}
          <OpenPages {...{ tabs, page, label, isUnsaved, open, ask }} />
        </>}
      <div className="fr-tools">
        <span ref={setHeadSlot} className="contents" />
        <button type="button" className="fr-btn" aria-label="Find, Ctrl K" title="Find (Ctrl K)" aria-haspopup="dialog" onClick={() => setFinding(true)}><Search size={18} aria-hidden="true" /></button>
        <NotificationBell /><AnyUnsavedContext value={anyUnsaved}><AccountMenu /></AnyUnsavedContext>
      </div>
    </header>
    <nav ref={rail} id="app-menu" className="fr-rail" aria-label="Main menu">
      <div className="fr-list">
        {full ? menu.map((group) => <div key={group.key} role="group" aria-label={group.label}>
          <p aria-hidden="true">{group.label}</p>
          {group.pages.map((item) => entry(item, 'row'))}
        </div>)
          : pages.length <= 8 ? pages.map((item) => entry(item, 'icon'))
          : menu.map((group) => group.pages.length === 1 ? entry(group.pages[0], 'icon')
            : <GroupIcon key={group.key} group={group} counts={counts} page={page} open={open} />)}
      </div>
      <div className="fr-foot">
        {full ? <div role="radiogroup" aria-label="Light or dark" className="fr-seg">
          {([['light', 'Light', Sun], ['dark', 'Dark', Moon]] as const).map(([value, text, Icon]) => <button key={value} type="button" role="radio" aria-checked={theme === value}
            onClick={(event) => { if (theme !== value) onTheme(event.currentTarget) }}><Icon size={15} aria-hidden="true" />{text}</button>)}
        </div> : <ThemeSwitch theme={theme} onToggle={onTheme} label />}
      </div>
    </nav>
    {over && <button type="button" className="fr-scrim" tabIndex={-1} aria-label="Close the menu" onClick={() => setOver(false)} />}
    <div className="fr-main" inert={over}>
      {tabs.filter((tab) => tab.live).map((tab) => <TabPage key={`${tab.page}:${tab.instance}`} tab={tab.page} visible={tab.page === page} front={front} location={tab.location} order={order} roomForSide={width === 'desk'} headSlot={headSlot} report={report}>
        {children(tab.location)}
      </TabPage>)}
      {!page && <main className="fr-page">{outside}</main>}
    </div>
    {finding && find(() => setFinding(false))}
    {closing && <DiscardDialog name={label(closing).label} onKeep={() => setClosing(null)} onDiscard={() => { setClosing(null); close(closing) }} />}
  </div>
}

interface PagesProps { tabs: readonly Tab[]; page?: string; label: (page: string) => MenuPage; isUnsaved: (page: string) => boolean; open: (page: string) => void; ask: (page: string) => void }
const Dot = () => <i className="fr-dot" role="img" aria-label="Changes not saved" />

function OpenPages({ tabs, page, label, isUnsaved, open, ask }: PagesProps) {
  const row = useRef<HTMLElement>(null)
  useEffect(() => { row.current?.querySelector('[aria-current="page"]')?.parentElement?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }, [page, tabs.length])
  return <nav ref={row} className="fr-tabs" aria-label="Open pages">
    {tabs.map((tab) => {
      const name = label(tab.page).label, on = tab.page === page
      return <span key={tab.page} className="fr-tab" data-on={on || undefined} onAuxClick={(event) => { if (event.button === 1 && tabs.length > 1) { event.preventDefault(); ask(tab.page) } }}>
        <button type="button" aria-current={on ? 'page' : undefined} onClick={() => { if (!on) open(tab.page) }}>{isUnsaved(tab.page) && <Dot />}<span>{name}</span></button>
        {tabs.length > 1 && <button type="button" className="fr-x" aria-label={`Close ${name}`} onClick={() => ask(tab.page)}><X size={14} aria-hidden="true" /></button>}
      </span>
    })}
  </nav>
}

/** Phones: the open pages as a list behind their number, with the order picker on top. */
function PhonePages({ tabs, page, label, isUnsaved, open, ask, picker }: PagesProps & { picker?: Picker }) {
  const [shown, setShown] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useDismiss(root, shown, () => setShown(false))
  useEffect(() => setShown(false), [page, picker?.chosen])
  const name = page ? label(page).label : 'Open pages'
  return <div ref={root} className="fr-pages">
    <button type="button" className="fr-open" aria-expanded={shown} aria-haspopup="dialog" aria-label={`${tabs.length} open pages. Now ${name}`} onClick={() => setShown(!shown)}>
      <span className="fr-n">{tabs.length}</span><span className="min-w-0"><b>{name}</b>{picker && <small>{picker.chosen}</small>}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {shown && <div className="fr-pop" role="dialog" aria-label="Open pages">
      {picker && <div className="fr-pop-order">{picker.node}</div>}
      <p>Open pages</p>
      {tabs.map((tab) => { const item = label(tab.page); return <div key={tab.page} className="fr-pop-row">
        <button type="button" aria-current={tab.page === page ? 'page' : undefined} onClick={() => { if (tab.page === page) setShown(false); else open(tab.page) }}><item.icon size={16} aria-hidden="true" /><span>{item.label}</span>{isUnsaved(tab.page) && <Dot />}</button>
        {tabs.length > 1 && <button type="button" className="fr-x" aria-label={`Close ${item.label}`} onClick={() => ask(tab.page)}><X size={16} aria-hidden="true" /></button>}
      </div> })}
    </div>}
  </div>
}

/** A heading of the folded menu: an icon that opens its pages beside it. */
function GroupIcon({ group, counts, page, open }: { group: MenuGroup; counts: MenuCounts; page?: string; open: (page: string) => void }) {
  const [top, setTop] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useDismiss(root, top !== null, () => { setTop(null); root.current?.querySelector('button')?.focus() })
  const total = group.pages.reduce((sum, item) => sum + countOf(item, counts), 0)
  const alert = group.pages.some((item) => item.alert && countOf(item, counts) > 0)
  return <div ref={root}>
    <button type="button" className="fr-ic" aria-haspopup="menu" aria-expanded={top !== null} aria-current={group.pages.some((item) => item.to === page) ? 'true' : undefined}
      onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setTop(top === null ? Math.min(box.top, window.innerHeight - group.pages.length * 40 - 60) : null) }}>
      <group.icon size={18} aria-hidden="true" /><span>{group.label}</span><Count value={total} alert={alert} />
    </button>
    {top !== null && <div className="fr-fly" role="menu" aria-label={group.label} style={{ top }} onKeyDown={(event) => {
      const by = { ArrowDown: 1, ArrowUp: -1 }[event.key]
      if (!by) return
      event.preventDefault()
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      items[(items.indexOf(document.activeElement as HTMLElement) + by + items.length) % items.length]?.focus()
    }}>
      <p aria-hidden="true">{group.label}</p>
      {group.pages.map((item, index) => <button key={item.to} type="button" role="menuitem" autoFocus={index === 0} aria-current={item.to === page ? 'page' : undefined} onClick={() => { setTop(null); open(item.to) }}>
        <item.icon size={16} aria-hidden="true" /><span>{item.label}</span><Count value={countOf(item, counts)} alert={item.alert} />
      </button>)}
    </div>}
  </div>
}

/** Closes a popup on a press outside it or on Escape. */
function useDismiss(root: React.RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open) return
    // The order's list lies in the top layer, outside of this popup.
    const outside = (event: PointerEvent) => { const target = event.target as Element; if (!root.current?.contains(target) && !target.closest?.('.ui-pop')) latest.current() }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); latest.current() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open, root])
}

function DiscardDialog({ name, onKeep, onDiscard }: { name: string; onKeep: () => void; onDiscard: () => void }) {
  const keep = useRef<HTMLButtonElement>(null)
  return <Window id="discard" question="todo" title={`Close ${name} without saving?`} initialFocus={keep} onClose={onKeep}
    actions={<><Button ref={keep} onClick={onKeep}>Keep it open</Button><Button kind="reject" onClick={onDiscard}>Discard and close</Button></>}>
    <p>This page has changes that are not saved. Closing it removes them.</p>
  </Window>
}

/** Purchase Minor has one page, so it gets the header only. */
export function SinglePageFrame({ title, home, theme, onTheme, children }: { title: string; home: string; theme: Theme; onTheme: (origin: HTMLElement) => void; children: ReactNode }) {
  return <div className="fr" data-single>
    <header className="fr-top">
      <div className="fr-brand"><Link to={home} className="fr-logo" aria-label="Denso Tech home"><ChevronMark /><b>DENSO TECH</b></Link></div>
      <strong className="fr-title">{title}</strong>
      <div className="fr-tools"><ThemeSwitch theme={theme} onToggle={onTheme} /><NotificationBell /><AccountMenu /></div>
    </header>
    <div className="fr-main"><div className="fr-tabpage"><div className="fr-panes"><main className="fr-page">{children}</main></div></div></div>
  </div>
}
