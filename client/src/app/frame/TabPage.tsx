import { Activity, useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { Location } from 'react-router'
import { PanelRight } from 'lucide-react'
import { PageFrameContext, type PageFrame, type Unsaved } from '../../shared/frame/page-frame'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { useRemembered } from './useFrame'

const MIN_SIDE = 320, MIN_PAGE = 440

/**
 * One open page with its details on the right and its status line. In the background it keeps what the user typed,
 * filtered and scrolled to; its timers, requests and shortcuts stop until it is in front again.
 */
export function TabPage({ tab, visible, front, location, order, roomForSide, headSlot, report, children }: {
  tab: string
  visible: boolean
  front: RefObject<string | undefined>
  location: Location
  /** The order or model in the header: a change of it starts the page at the top. */
  order: string
  roomForSide: boolean
  /** Where the header keeps the button for the right side. */
  headSlot: HTMLElement | null
  report: (tab: string, id: string, unsaved: Unsaved | null) => void
  children: ReactNode
}) {
  return <Activity mode={visible ? 'visible' : 'hidden'}>
    <TabBody {...{ tab, visible, front, location, order, roomForSide, headSlot, report }}>{children}</TabBody>
  </Activity>
}

function TabBody({ tab, visible, front, location, order, roomForSide, headSlot, report, children }: Parameters<typeof TabPage>[0]) {
  const main = useRef<HTMLElement>(null)
  const panes = useRef<HTMLDivElement>(null)
  const scroll = useRef(0)
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null)
  const [sideSlot, setSideSlot] = useState<HTMLElement | null>(null)
  const [side, setSide] = useState<{ id: string; label: string } | null>(null)
  const replaced = useRef<{ id: string; close: () => void } | null>(null)
  const openSide = useCallback((id: string, label: string, onReplaced: () => void) => {
    const before = replaced.current
    replaced.current = { id, close: onReplaced }
    setSide({ id, label })
    if (before && before.id !== id) before.close()
    return () => {
      if (replaced.current?.id === id) replaced.current = null
      setSide((current) => current?.id === id ? null : current)
    }
  }, [])
  const [offer, setOffer] = useState<{ what: string; show: () => void } | null>(null)
  const offerSide = useCallback((what: string, show: () => void) => {
    const mine = { what, show }
    setOffer(mine)
    return () => setOffer((current) => current === mine ? null : current)
  }, [])
  const frame = useMemo<PageFrame>(() => ({
    tab, visible, statusSlot, sideSlot, roomForSide, openSide, offerSide,
    isCurrent: () => front.current === tab,
    report: (id, unsaved) => report(tab, id, unsaved),
  }), [tab, visible, statusSlot, sideSlot, roomForSide, openSide, offerSide, front, report])

  useLayoutEffect(() => { if (main.current && scroll.current) main.current.scrollTop = scroll.current }, [])
  useOnChange([location.pathname, order], () => main.current?.scrollTo?.({ top: 0, behavior: 'instant' }))

  const text = `${side ? 'Hide' : 'Show'} ${offer?.what ?? 'the details'}`
  return <PageFrameContext.Provider value={frame}>
    {headSlot && visible && roomForSide && (side || offer) && createPortal(<button type="button" className="fr-btn" aria-expanded={!!side} aria-label={text} title={text}
      onClick={() => side ? replaced.current?.close() : offer?.show()}><PanelRight size={18} aria-hidden="true" /></button>, headSlot)}
    <div className="fr-tabpage">
      <div ref={panes} className="fr-panes" data-side={side ? 'open' : undefined}>
        <main ref={main} className="fr-page" onScroll={(event) => { scroll.current = event.currentTarget.scrollTop }}>{children}</main>
        {side && <Divider panes={panes} />}
        <section ref={setSideSlot} className="fr-side" hidden={!side} aria-label={side?.label ?? 'Details'} />
      </div>
      <footer ref={setStatusSlot} className="fr-stat" aria-label="Status line" />
    </div>
  </PageFrameContext.Provider>
}

/** Changes the width of the right side: with the mouse, by touch or with the arrow keys; a double-click resets it. */
function Divider({ panes }: { panes: RefObject<HTMLDivElement | null> }) {
  const [saved, save] = useRemembered('dt.frame.side', '')
  const [width, setWidth] = useState(Number(saved) || 0)
  const [dragging, setDragging] = useState(false)
  const start = typeof window !== 'undefined' && window.innerWidth < 1440 ? 360 : 400
  const fit = (value: number) => Math.round(Math.max(MIN_SIDE, Math.min((panes.current?.clientWidth || 1200) - MIN_PAGE, value)))
  const apply = (value: number, keep = true) => { const next = value ? fit(value) : 0; setWidth(next); if (keep) save(next ? String(next) : '') }
  useLayoutEffect(() => { panes.current?.style.setProperty('--fr-side', `${fit(width || start)}px`) }, [width])
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }
  const right = () => panes.current?.getBoundingClientRect().right ?? 0
  return <div className="fr-div" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Width of the details"
    aria-valuemin={MIN_SIDE} aria-valuemax={1200} aria-valuenow={width || start} data-drag={dragging || undefined}
    onPointerDown={onPointerDown}
    onPointerMove={(event) => { if (dragging) apply(right() - event.clientX - 4, false) }}
    onPointerUp={(event) => { if (dragging) { setDragging(false); apply(right() - event.clientX - 4) } }}
    onPointerCancel={() => setDragging(false)}
    onDoubleClick={() => apply(0)}
    onKeyDown={(event: KeyboardEvent) => {
      const by = { ArrowLeft: 24, ArrowRight: -24 }[event.key]
      if (by) { event.preventDefault(); apply((width || start) + by) }
    }} />
}
