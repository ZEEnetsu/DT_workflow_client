import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** What the frame gives to the page inside one tab. Outside the frame (tests, the job floor) there is none. */
export interface PageFrame {
  tab: string
  /** False while another tab is in front: the page keeps its entries, but its timers and shortcuts are off. */
  visible: boolean
  /** Asked when a page's effects end: is the page leaving (true), or only going to the background (false)? */
  isCurrent: () => boolean
  report: (id: string, unsaved: Unsaved | null) => void
  statusSlot: HTMLElement | null
  sideSlot: HTMLElement | null
  /** Details can stand beside the page: there is room for them. */
  roomForSide: boolean
  /** Only one thing stands there: opening another closes it through `onReplaced`. */
  openSide: (id: string, label: string, onReplaced: () => void) => () => void
  /** Puts a button into the header that opens the page's details, e.g. "part details". */
  offerSide: (what: string, show: () => void) => () => void
}
export interface Unsaved { discard?: () => void }

/** True while any open page has entries that are not saved; read by the account menu before it changes the role. */
export const AnyUnsavedContext = createContext(false)
export const PageFrameContext = createContext<PageFrame | null>(null)
export const usePageFrame = () => useContext(PageFrameContext)

/**
 * Tells the frame that this page has entries that are not saved: its tab gets a dot, and closing it or leaving the
 * app asks first. `discard` drops them when the user closes the tab anyway.
 */
export function useUnsaved(dirty: boolean, discard?: () => void) {
  const frame = usePageFrame()
  const id = useId()
  const latest = useRef({ frame, discard })
  latest.current = { frame, discard }
  useEffect(() => { latest.current.frame?.report(id, dirty ? { discard: () => latest.current.discard?.() } : null) }, [dirty, id])
  useEffect(() => () => { if (latest.current.frame?.isCurrent()) latest.current.frame.report(id, null) }, [id])
}

/** Puts its content into the line at the bottom of the frame; without a frame it stays where it is. */
export function StatusLine({ side = 'start', children }: { /** `note` stands between the two. */ side?: 'start' | 'note' | 'end'; children: ReactNode }) {
  const frame = usePageFrame()
  if (!frame || typeof document === 'undefined') return <>{children}</>
  return frame.statusSlot && frame.visible ? createPortal(<div className="fr-stat-part" data-side={side}>{children}</div>, frame.statusSlot) : null
}
