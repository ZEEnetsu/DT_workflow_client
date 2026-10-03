import { useEffect, useState, type RefObject } from 'react'

export interface ScrollEdges {
  /** More content before the visible part (above, or to the left). */
  start: boolean
  /** More content after the visible part (below, or to the right). */
  end: boolean
}

/** Which ends of a scroll area have hidden content; a pixel of slack absorbs rounding. */
export function scrollEdges(offset: number, visible: number, total: number): ScrollEdges {
  return { start: offset > 1, end: offset + visible < total - 1 }
}

/**
 * Tracks the scroll edges of `ref` for fade overlays. Scrolls vertically, or horizontally
 * while `horizontalQuery` matches (the sidebar becomes a sideways strip on narrow screens).
 */
export function useScrollEdges(ref: RefObject<HTMLElement | null>, horizontalQuery?: string): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>({ start: false, end: false })

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const media = horizontalQuery ? window.matchMedia(horizontalQuery) : null
    const update = () => {
      const next = media?.matches
        ? scrollEdges(element.scrollLeft, element.clientWidth, element.scrollWidth)
        : scrollEdges(element.scrollTop, element.clientHeight, element.scrollHeight)
      setEdges((current) => current.start === next.start && current.end === next.end ? current : next)
    }
    update()
    // Content changes size too (e.g. a menu group opening), so watch the children as well as the box.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(element)
    for (const child of Array.from(element.children)) observer?.observe(child)
    element.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    media?.addEventListener('change', update)
    return () => {
      observer?.disconnect()
      element.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      media?.removeEventListener('change', update)
    }
  }, [ref, horizontalQuery])

  return edges
}
