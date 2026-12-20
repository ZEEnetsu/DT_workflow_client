import { useEffect, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode, type Ref, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'

const GAP = 6
const EDGE = 8
const MAX_HEIGHT = 420
const phone = () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 640px)').matches
const stop = (event: SyntheticEvent) => event.stopPropagation()

/** A tap beside an open list only closes it on a phone: the click that follows must not press what lies below. */
function swallowNextClick() {
  const swallow = (event: Event) => { event.preventDefault(); event.stopPropagation() }
  document.addEventListener('click', swallow, { capture: true, once: true })
  window.setTimeout(() => document.removeEventListener('click', swallow, true), 400)
}

/**
 * The one floating surface: lists, menus, filters and the calendar. It stands below its anchor, or above it when there
 * is more room, follows it while the page scrolls and closes once the anchor leaves the window. On a phone it comes up
 * from the bottom. It lies in the browser's top layer, so neither a dialog nor a scroll box clips it.
 */
export function Popup({ anchor, onClose, align = 'start', width, anchorCloses = false, children, className = '', ref, ...props }: {
  anchor: HTMLElement | null
  onClose: () => void
  align?: 'start' | 'end'
  /** At least this wide; by default as wide as its anchor. `fit` takes the width of the content. */
  width?: number | 'fit'
  /** A press on the anchor counts as a press outside, for anchors that don't open and close the popup themselves. */
  anchorCloses?: boolean
  children: ReactNode
  ref?: Ref<HTMLDivElement>
} & Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'style'>) {
  const node = useRef<HTMLDivElement | null>(null)
  const widest = useRef(0)
  const close = useRef(onClose)
  close.current = onClose

  // Placed directly, before the browser paints, so the focus can go in at once. False once the anchor is off screen.
  const measure = () => {
    const box = node.current
    if (!anchor || !box) return false
    const rect = anchor.getBoundingClientRect()
    const view = { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight }
    if (rect.bottom < 0 || rect.top > view.height || rect.right < 0 || rect.left > view.width) return false
    const set = (next: Partial<CSSStyleDeclaration>) => Object.assign(box.style, { left: '', top: '', bottom: '', minWidth: '', maxHeight: '' }, next)
    if (phone()) { set({}); return true }
    const px = (value: number) => `${Math.round(value)}px`
    // A list never gets narrower while it is searched.
    const least = width === 'fit' ? 0 : Math.max(width ?? 0, rect.width)
    widest.current = Math.min(Math.max(widest.current, box.offsetWidth, least), view.width - EDGE * 2)
    const below = view.height - rect.bottom - GAP - EDGE, above = rect.top - GAP - EDGE
    const up = below < Math.min(MAX_HEIGHT, box.scrollHeight) && above > below
    const left = align === 'end' ? rect.right - widest.current : rect.left
    set({
      minWidth: px(widest.current), maxHeight: px(Math.max(140, Math.min(MAX_HEIGHT, up ? above : below))),
      left: px(Math.max(EDGE, Math.min(left, view.width - widest.current - EDGE))),
      ...(up ? { top: 'auto', bottom: px(view.height - rect.top + GAP) } : { top: px(rect.bottom + GAP), bottom: 'auto' }),
    })
    return true
  }
  useLayoutEffect(() => {
    const box = node.current
    if (box && 'showPopover' in box) { box.setAttribute('popover', 'manual'); try { box.showPopover() } catch { /* Already open. */ } }
  }, [anchor])
  // After every change of the content, e.g. while searching.
  useLayoutEffect(() => { if (anchor && !measure()) close.current() })

  useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target as Node
      if (node.current?.contains(target) || (!anchorCloses && anchor?.contains(target))) return
      if (phone()) swallowNextClick()
      close.current()
    }
    const follow = (event: Event) => { if (!(event.target instanceof Node && node.current?.contains(event.target)) && !measure()) close.current() }
    document.addEventListener('mousedown', outside)
    window.addEventListener('scroll', follow, true)
    window.addEventListener('resize', follow)
    return () => {
      document.removeEventListener('mousedown', outside)
      window.removeEventListener('scroll', follow, true)
      window.removeEventListener('resize', follow)
    }
  })

  if (!anchor) return null
  // Events of a portal still bubble through React to the anchor's parents (a sheet cell, a row), so they stop here.
  return createPortal(<div {...props} className={`ui-pop ${className}`}
    ref={(element) => { node.current = element; if (typeof ref === 'function') ref(element); else if (ref) ref.current = element }}
    onMouseDown={stop} onPointerDown={stop} onClick={stop} onDoubleClick={stop} onKeyDown={(event) => { props.onKeyDown?.(event); event.stopPropagation() }}>
    {children}
  </div>, anchor.closest('dialog') ?? document.body)
}
