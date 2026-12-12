import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** A finished drag or keyboard move: the rows' keys in their new order, and the row elements still shifted into it. */
export interface SequenceDrop { moved: string; order: string[]; rows: HTMLElement[] }
interface Options {
  enabled: boolean
  onDrop: (drop: SequenceDrop) => void
  /** A locked row (on the machine now, or blocked) was pressed or moved. */
  onLocked: (row: HTMLElement) => void
}
interface Drag {
  row: HTMLElement; pointer: number; x0: number; y0: number; cx: number; cy: number; lastY: number; started: boolean; tilt: number
  rows: HTMLElement[]; rects: DOMRect[]; index: number; target: number; min: number; max: number; height: number
  scroller: HTMLElement; scroll0: number; layer?: HTMLElement; wrap?: HTMLElement; card?: HTMLElement; frame?: number
}

const EASE = 'cubic-bezier(.2,.8,.2,1)'
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** The element that scrolls the page around the sheet (the app's content pane, else the document). */
function scrollerOf(element: HTMLElement): HTMLElement {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

/** Slides shifted rows back to their places (a cancelled move). */
export function restoreRows(rows: HTMLElement[]) {
  for (const row of rows) { if (row.style.transform) row.style.transition = `transform .4s ${EASE}`; row.style.transform = '' }
  window.setTimeout(() => rows.forEach((row) => { row.style.transition = '' }), 430)
}
/** Drops the shift at once, for a saved move the page is about to redraw in its new order. */
export function clearRows(rows: HTMLElement[]) { for (const row of rows) { row.style.transition = ''; row.style.transform = '' } }
export function shake(row: HTMLElement) {
  row.classList.remove('mp-shake'); void row.offsetWidth; row.classList.add('mp-shake')
  window.setTimeout(() => row.classList.remove('mp-shake'), 450)
}

/**
 * Drag-to-resequence on the rows (`[data-row]`) inside `root`: rows with `[data-drag]` lift as a tilting card, the
 * others slide apart to make room, the page scrolls near its edges, and the card settles into the slot before
 * `onDrop`. A mouse drags from anywhere on a row; touch and pens drag from its grip (`[data-grip]`), so the sheet
 * still scrolls under a finger. `attachKey` names the mounted view, so the listeners move with it.
 */
export function useSequenceDrag(root: RefObject<HTMLElement | null>, options: Options, attachKey: string) {
  const latest = useRef(options)
  latest.current = options
  const drag = useRef<Drag | null>(null)
  const swallowClick = useRef(false)

  useEffect(() => {
    const host = root.current
    if (!host) return
    const rowsOf = () => [...host.querySelectorAll<HTMLElement>('[data-row]')]
    const update = (state: Drag) => {
      const dy = state.cy - state.y0, dx = (state.cx - state.x0) * .12
      state.wrap!.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0)`
      const velocity = state.cy - state.lastY
      state.lastY = state.cy
      state.tilt = Math.max(-2.4, Math.min(2.4, state.tilt * .6 + velocity * .35))
      state.card!.style.setProperty('--tilt', `${state.tilt.toFixed(2)}deg`)
      // The slot under the card, in start-of-drag coordinates so auto-scroll keeps working.
      const centre = state.rects[state.index].top + state.height / 2 + dy + (state.scroller.scrollTop - state.scroll0)
      let target = state.index
      for (let index = state.index - 1; index >= state.min; index--) { const rect = state.rects[index]; if (centre < rect.top + rect.height / 2) target = index; else break }
      for (let index = state.index + 1; index <= state.max; index++) { const rect = state.rects[index]; if (centre > rect.top + rect.height / 2) target = index; else break }
      if (target === state.target) return
      state.target = target
      let source = 0
      state.rows.forEach((row, index) => {
        if (index === state.index) return
        let shift = 0
        if (state.target > state.index && index > state.index && index <= state.target) { shift = -state.height; source += state.rects[index].height }
        else if (state.target < state.index && index >= state.target && index < state.index) { shift = state.height; source -= state.rects[index].height }
        row.style.transform = shift ? `translateY(${shift}px)` : ''
      })
      state.row.style.transform = source ? `translateY(${source}px)` : ''
    }
    const tick = () => {
      const state = drag.current
      if (!state?.started) return
      const edge = 90, y = state.cy, bounds = state.scroller === document.documentElement ? { top: 0, bottom: window.innerHeight } : state.scroller.getBoundingClientRect()
      const speed = y < bounds.top + edge ? -Math.ceil((bounds.top + edge - y) / 6) : y > bounds.bottom - edge ? Math.ceil((y - (bounds.bottom - edge)) / 6) : 0
      if (speed) { state.scroller.scrollBy(0, speed); update(state) }
      else if (Math.abs(state.tilt) > .05) { state.tilt *= .86; state.card!.style.setProperty('--tilt', `${state.tilt.toFixed(2)}deg`) }
      state.frame = requestAnimationFrame(tick)
    }
    const start = (state: Drag) => {
      state.started = true
      state.rows = rowsOf()
      state.index = state.rows.indexOf(state.row)
      state.rects = state.rows.map((row) => row.getBoundingClientRect())
      state.min = state.rows.findIndex((row) => row.hasAttribute('data-drag'))
      let max = state.rows.length - 1
      while (max > 0 && !state.rows[max].hasAttribute('data-drag')) max--
      state.max = max
      state.target = state.index
      const rect = state.rects[state.index]
      state.height = rect.height
      state.scroller = scrollerOf(host)
      state.scroll0 = state.scroller.scrollTop
      // The card is a copy of the row on a layer carrying the view's own classes, so it keeps the view's grid.
      const layer = document.createElement('div')
      layer.className = `mp-draglayer ${host.className}`
      layer.style.cssText = host.style.cssText
      const wrap = document.createElement('div')
      wrap.className = 'mp-dg-wrap'
      wrap.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`
      const card = state.row.cloneNode(true) as HTMLElement
      for (const name of ['data-row', 'data-key', 'data-drag', 'tabindex', 'id', 'aria-label']) card.removeAttribute(name)
      card.setAttribute('aria-hidden', 'true')
      card.classList.remove('is-focus', 'mp-shake')
      card.classList.add('mp-dg-card')
      card.style.cssText = 'width:100%;height:100%;margin:0'
      card.style.setProperty('--s', Math.min(1.03, 1 + 16 / rect.width).toFixed(4))
      wrap.append(card); layer.append(wrap); document.body.append(layer)
      Object.assign(state, { layer, wrap, card })
      state.row.classList.add('mp-drag-src')
      document.body.classList.add('mp-dragging')
      if (!reducedMotion()) for (const row of state.rows) row.style.transition = `transform .32s ${EASE}`
      swallowClick.current = true
      state.frame = requestAnimationFrame(tick)
    }
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || !latest.current.enabled || drag.current) return
      const target = event.target as HTMLElement
      const row = target.closest<HTMLElement>('[data-row]')
      if (!row || !host.contains(row) || target.closest('button, a, input, select, textarea')) return
      if (!row.hasAttribute('data-drag')) { if (target.closest('[data-grip-lock]')) latest.current.onLocked(row); return }
      const onGrip = !!target.closest('[data-grip]')
      if (event.pointerType !== 'mouse' && !onGrip) return
      if (onGrip) event.preventDefault()
      drag.current = { row, pointer: event.pointerId, x0: event.clientX, y0: event.clientY, cx: event.clientX, cy: event.clientY, lastY: event.clientY, started: false, tilt: 0,
        rows: [], rects: [], index: 0, target: 0, min: 0, max: 0, height: 0, scroller: document.documentElement, scroll0: 0 }
    }
    const move = (event: PointerEvent) => {
      const state = drag.current
      if (!state || event.pointerId !== state.pointer) return
      state.cx = event.clientX; state.cy = event.clientY
      if (!state.started) { if (Math.abs(state.cy - state.y0) < 6 && Math.abs(state.cx - state.x0) < 6) return; start(state) }
      event.preventDefault()
      update(state)
    }
    const finish = (event: PointerEvent, cancelled: boolean) => {
      const state = drag.current
      if (!state || event.pointerId !== state.pointer) return
      drag.current = null
      if (!state.started) return
      if (state.frame) cancelAnimationFrame(state.frame)
      const slot = state.row.getBoundingClientRect(), origin = state.rects[state.index]
      state.card!.classList.add('settle')
      state.wrap!.style.transition = `transform .34s ${EASE}`
      state.wrap!.style.transform = `translate3d(0,${(slot.top - origin.top).toFixed(1)}px,0)`
      window.setTimeout(() => {
        state.layer!.remove()
        state.row.classList.remove('mp-drag-src')
        document.body.classList.remove('mp-dragging')
        if (cancelled || state.target === state.index) { restoreRows(state.rows); return }
        const keys = state.rows.map((row) => row.dataset.key ?? '')
        const [moved] = keys.splice(state.index, 1)
        keys.splice(state.target, 0, moved)
        latest.current.onDrop({ moved, order: keys, rows: state.rows })
      }, reducedMotion() ? 0 : 340)
      window.setTimeout(() => { swallowClick.current = false }, 400)
    }
    const up = (event: PointerEvent) => finish(event, false)
    const cancel = (event: PointerEvent) => finish(event, true)
    const click = (event: MouseEvent) => { if (swallowClick.current) { event.preventDefault(); event.stopPropagation() } }
    host.addEventListener('pointerdown', down)
    host.addEventListener('click', click, true)
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    return () => {
      host.removeEventListener('pointerdown', down)
      host.removeEventListener('click', click, true)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      const state = drag.current
      if (state?.started) { if (state.frame) cancelAnimationFrame(state.frame); state.layer?.remove(); document.body.classList.remove('mp-dragging') }
      drag.current = null
    }
    // `attachKey` changes whenever the view element under `root` is replaced.
  }, [root, attachKey])

  /** Alt+↑/↓: the focused row trades places with its neighbour, when both can move. */
  const keyboardMove = useCallback((key: string, direction: -1 | 1) => {
    const host = root.current
    if (!host || !latest.current.enabled || drag.current) return
    const rows = [...host.querySelectorAll<HTMLElement>('[data-row]')]
    const index = rows.findIndex((row) => row.dataset.key === key), row = rows[index], other = rows[index + direction]
    if (!row) return
    if (!row.hasAttribute('data-drag') || !other?.hasAttribute('data-drag')) { latest.current.onLocked(row); return }
    const own = row.getBoundingClientRect().height, theirs = other.getBoundingClientRect().height
    if (!reducedMotion()) for (const item of [row, other]) item.style.transition = `transform .32s ${EASE}`
    row.style.transform = `translateY(${direction * theirs}px)`
    other.style.transform = `translateY(${-direction * own}px)`
    const keys = rows.map((item) => item.dataset.key ?? '')
    keys.splice(index, 1)
    keys.splice(index + direction, 0, key)
    window.setTimeout(() => latest.current.onDrop({ moved: key, order: keys, rows }), reducedMotion() ? 0 : 320)
  }, [root])

  return { keyboardMove }
}

/**
 * Rows glide to their new places when a refresh reorders them. `skip` is set for a change the rows already showed
 * (a saved drag), so they are not animated twice.
 */
export function useRowFlip(root: RefObject<HTMLElement | null>, orderKey: string, skip: RefObject<boolean>) {
  const previous = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const host = root.current
    if (!host) { previous.current = new Map(); return }
    const top = host.getBoundingClientRect().top
    const rows = [...host.querySelectorAll<HTMLElement>('[data-row]')]
    const now = new Map(rows.map((row) => [row.dataset.key ?? '', row.getBoundingClientRect().top - top]))
    if (!skip.current && !reducedMotion()) for (const row of rows) {
      const before = previous.current.get(row.dataset.key ?? ''), after = now.get(row.dataset.key ?? '')
      if (before !== undefined && after !== undefined && Math.abs(before - after) > 1 && typeof row.animate === 'function')
        row.animate([{ transform: `translateY(${before - after}px)` }, { transform: 'translateY(0)' }], { duration: 260, easing: EASE })
    }
    skip.current = false
    previous.current = now
  }, [orderKey])
}
